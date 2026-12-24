/**
 * Own WebRTC layer over Nostr signaling. The joiner always sends the offer
 * and the host answers, so there is no glare to resolve. Non-trickle ICE:
 * every offer/answer carries the complete candidate list, and no candidate
 * messages exist at all — one message per direction is enough to connect.
 */
import { ListenerSet } from './listeners';
import { RelayPool, roomChannel } from './nostr';
import { TURN_SERVERS, type Transport } from './transport';
import type { NetMsg } from './protocol';

const APP_ID = 'antiyeah-mp-v1';
const APP_TAG = 'antiyeah'; // prefix inside payloads, helps reject stray traffic

interface SignalMsg {
  app?: string;
  t: 'offer' | 'answer';
  chan: string;
  from: string;
  to?: string;
  sdp: string;
}

function rtcConfig(): RTCConfiguration {
  return {
    iceServers: [...TURN_SERVERS.map((t) => ({ urls: t.urls, username: t.username, credential: t.credential }))],
    iceCandidatePoolSize: 4,
  };
}

async function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const done = (): void => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(fallback);
      resolve();
    };
    const check = (): void => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const fallback = setTimeout(done, 2500); // some networks never reach "complete"
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
}

/**
 * One Transport spanning several WebRTC data channels: the host holds a map
 * of peers (its peerIds are the signaling pubkeys), a client usually talks to
 * exactly one host. Messages are JSON lines on the 'game' channel.
 */
export class WebRtcPoolTransport implements Transport {
  readonly kind = 'webrtc' as const;
  private pool: RelayPool;
  private chan: string;
  private isHost: boolean;
  private clientHost = '';
  private pcs = new Map<string, RTCPeerConnection>();
  private dcs = new Map<string, RTCDataChannel>();
  private msgHandlers = new ListenerSet<(msg: NetMsg, from: string) => void>();
  private joinHandlers = new ListenerSet<(peerId: string) => void>();
  private leaveHandlers = new ListenerSet<(peerId: string) => void>();
  private statusHandlers = new ListenerSet<() => void>();

  constructor(pool: RelayPool, roomId: string, isHost: boolean) {
    this.pool = pool;
    this.chan = roomChannel(APP_ID, roomId);
    this.isHost = isHost;
    pool.onEvent.add((payload) => this.onSignal(payload));
    pool.onStatus.add(() => {
      this.statusHandlers.fire();
    });
  }

  relayState(): { open: number; total: number } {
    return this.pool.relayCount();
  }

  /* ------------------------- signaling ------------------------- */

  private sendSignal(msg: Omit<SignalMsg, 'app' | 'chan'>): void {
    const full: SignalMsg = { app: APP_TAG, chan: this.chan, ...msg };
    this.pool.publish(JSON.stringify(full));
  }

  private onSignal(payload: string): void {
    let m: SignalMsg;
    try {
      m = JSON.parse(payload) as SignalMsg;
    } catch {
      return;
    }
    if (m.app !== APP_TAG || m.chan !== this.chan) return;
    const from = m.from;
    if (!from) return;
    if (this.isHost) {
      if (m.t === 'offer') void this.answerPeer(from, m.sdp);
    } else if (m.t === 'answer' && m.to === this.pool.myPubkey && this.clientHost === '') {
      // The client's PC is keyed under its own id — the first answer wins.
      void this.acceptAnswer(m.from, m.sdp);
    }
  }

  /* ---------------------- host / client ------------------------ */

  /** Client: start the handshake towards whoever listens on this channel. */
  async startOffer(): Promise<void> {
    // The client keeps its single connection under its OWN id; once the
    // answer arrives the host's id is remembered for addressing (clientHost).
    const from = this.pool.myPubkey;
    const pc = new RTCPeerConnection(rtcConfig());
    this.wire(pc, from);
    const dc = pc.createDataChannel('game');
    this.wireDc(dc, from);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await gathered(pc);
    const offerMsg = JSON.stringify(pc.localDescription);
    this.sendSignal({ t: 'offer', from, sdp: offerMsg });
    // The first offer may land on zero open relay sockets or a lost answer —
    // re-send until the data channel opens (the host re-answers cleanly).
    let attempts = 0;
    const retry = window.setInterval(() => {
      attempts++;
      const dcNow = this.dcs.get(this.pool.myPubkey);
      if ((dcNow && dcNow.readyState === 'open') || attempts > 6) {
        window.clearInterval(retry);
        return;
      }
      this.sendSignal({ t: 'offer', from, sdp: offerMsg });
    }, 6000);
  }

  /** Host: answer a joiner's offer (fresh connection per joiner). */
  private async answerPeer(peer: string, sdpJson: string): Promise<void> {
    // A stale half-open attempt is torn down so the new offer gets a clean answer.
    const oldDc = this.dcs.get(peer);
    const oldPc = this.pcs.get(peer);
    if (oldPc) {
      if (oldDc && oldDc.readyState === 'open') return; // already connected
      try {
        oldDc?.close();
        oldPc.close();
      } catch {
        /* ignore */
      }
      this.dcs.delete(peer);
      this.pcs.delete(peer);
    }
    const pc = new RTCPeerConnection(rtcConfig());
    this.wire(pc, peer);
    pc.ondatachannel = (ev) => this.wireDc(ev.channel, peer);
    try {
      const desc = JSON.parse(sdpJson) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(desc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await gathered(pc);
      this.sendSignal({ t: 'answer', from: this.pool.myPubkey, to: peer, sdp: JSON.stringify(pc.localDescription) });
    } catch {
      pc.close();
      this.pcs.delete(peer);
    }
  }

  private async acceptAnswer(hostId: string, sdpJson: string): Promise<void> {
    const pc = this.pcs.get(this.pool.myPubkey);
    if (!pc || pc.signalingState !== 'have-local-offer') return;
    try {
      const desc = JSON.parse(sdpJson) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(desc);
      this.clientHost = hostId;
    } catch {
      /* keep waiting for a clean answer */
    }
  }

  /* ----------------------- data channels ----------------------- */

  private wire(pc: RTCPeerConnection, peer: string): void {
    this.pcs.set(peer, pc);
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) this.dropPeer(peer);
    };
  }

  private wireDc(dc: RTCDataChannel, peer: string): void {
    this.dcs.set(peer, dc);
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as NetMsg;
        // Address messages by the remote side: the host keys by the joiner,
        // the client reports the host it is connected to.
        const from = this.isHost ? peer : this.clientHost ?? peer;
        this.msgHandlers.fire(msg, from);
      } catch {
        /* ignore malformed */
      }
    };
    dc.onopen = () => {
      if (this.isHost) this.joinHandlers.fire(peer);
      else if (this.clientHost) this.joinHandlers.fire(this.clientHost);
    };
    dc.onclose = () => this.dropPeer(peer);
  }

  private dropPeer(peer: string): void {
    const dc = this.dcs.get(peer);
    const pc = this.pcs.get(peer);
    if (this.dcs.has(peer)) {
      this.dcs.delete(peer);
      try {
        dc?.close();
      } catch {
        /* ignore */
      }
      try {
        pc?.close();
      } catch {
        /* ignore */
      }
      this.pcs.delete(peer);
      if (this.isHost) this.leaveHandlers.fire(peer);
      else if (this.clientHost) this.leaveHandlers.fire(this.clientHost);
    }
  }

  /* -------------------------- Transport ------------------------- */

  send(msg: NetMsg, to?: string): void {
    const raw = JSON.stringify(msg);
    if (this.isHost) {
      if (to !== undefined) {
        const dc = this.dcs.get(to);
        if (dc && dc.readyState === 'open') dc.send(raw);
        return;
      }
      for (const dc of this.dcs.values()) {
        if (dc.readyState === 'open') dc.send(raw);
      }
      return;
    }
    // Client: every message goes to its single host connection.
    const dc = this.dcs.get(this.pool.myPubkey);
    if (dc && dc.readyState === 'open') dc.send(raw);
  }

  onMessage(handler: (msg: NetMsg, from: string) => void): void {
    this.msgHandlers.add(handler);
  }
  onPeerJoin(handler: (peerId: string) => void): void {
    this.joinHandlers.add(handler);
  }
  onPeerLeave(handler: (peerId: string) => void): void {
    this.leaveHandlers.add(handler);
  }
  onStatus(handler: () => void): void {
    this.statusHandlers.add(handler);
  }
  peerIds(): string[] {
    if (this.isHost) return [...this.dcs.keys()];
    return this.clientHost ? [this.clientHost] : [];
  }
  connectedCount(): number {
    return [...this.dcs.values()].filter((dc) => dc.readyState === 'open').length;
  }
  leave(): void {
    for (const dc of this.dcs.values()) {
      try {
        dc.close();
      } catch {
        /* ignore */
      }
    }
    for (const pc of this.pcs.values()) {
      try {
        pc.close();
      } catch {
        /* ignore */
      }
    }
    this.dcs.clear();
    this.pcs.clear();
  }
}
