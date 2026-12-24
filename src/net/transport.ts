import { joinRoom } from '@trystero-p2p/mqtt';
import { ListenerSet } from './listeners';
import type { NetMsg } from './protocol';

export interface Transport {
  /** Send a message to all peers (or to one peer id when given). */
  send(msg: NetMsg, to?: string): void;
  onMessage(handler: (msg: NetMsg, from: string) => void): void;
  onPeerJoin(handler: (peerId: string) => void): void;
  onPeerLeave(handler: (peerId: string) => void): void;
  peerIds(): string[];
  leave(): void;
  readonly kind: 'trystero' | 'lan';
}

/* ------------------------------------------------------------------ */
/* Trystero signaling over MQTT: plain WebSocket (WSS) connections to  */
/* public MQTT brokers — no registration, no database and crucially no */
/* BitTorrent tracker traffic that trips VPN anti-torrent filters.     */
/* ------------------------------------------------------------------ */

const APP_ID = 'antiyeah-mp-v1';

/**
 * Public TURN relay. STUN alone cannot pierce carrier-grade NAT (a phone on
 * LTE vs a PC at home): signaling reaches the broker but the peer connection
 * never opens, so the game never shows up in the public list. OpenRelay is a
 * free public relay (metered.ca demo credentials); ICE simply ignores a dead
 * relay and uses it when direct paths fail.
 */
export const TURN_SERVERS = [
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
];

export class TrysteroTransport implements Transport {
  readonly kind = 'trystero' as const;
  // Room and action senders are kept loosely typed: trystero's public typings
  // differ between minor versions, behavior is stable.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private room: any = null;
  private msgHandlers = new ListenerSet<(msg: NetMsg, from: string) => void>();
  private joinHandlers = new ListenerSet<(peerId: string) => void>();
  private leaveHandlers = new ListenerSet<(peerId: string) => void>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sendMsg: any = null;
  private peers = new Map<string, unknown>();

  constructor(roomId: string, onError?: (e: unknown) => void) {
    try {
      const room = joinRoom({ appId: APP_ID, turnConfig: TURN_SERVERS }, roomId);
      this.room = room;
      const msgAction = room.makeAction<string>('msg');
      this.sendMsg = msgAction.send;
      msgAction.onMessage((data, ctx) => {
        try {
          const msg = (typeof data === 'string' ? JSON.parse(data) : data) as NetMsg;
          this.msgHandlers.fire(msg, ctx.peerId);
        } catch {
          /* ignore malformed */
        }
      });
      room.onPeerJoin((ctx) => {
        this.peers.set(ctx.peerId, room.getPeers()[ctx.peerId]);
        this.joinHandlers.fire(ctx.peerId);
      });
      room.onPeerLeave((ctx) => {
        this.peers.delete(ctx.peerId);
        this.leaveHandlers.fire(ctx.peerId);
      });
      for (const pid of Object.keys(room.getPeers())) this.peers.set(pid, room.getPeers()[pid]);
    } catch (e) {
      onError?.(e);
    }
  }

  send(msg: NetMsg, to?: string): void {
    const payload = JSON.stringify(msg);
    if (to !== undefined) void this.sendMsg?.(payload, { target: to });
    else void this.sendMsg?.(payload);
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
  peerIds(): string[] {
    return [...this.peers.keys()];
  }
  leave(): void {
    try {
      this.room?.leave();
    } catch {
      /* ignore */
    }
    this.room = null;
  }
}

/* ------------------------------------------------------------------ */
/* Manual-SDP LAN transport (Radmin VPN / LAN, no signaling at all)    */
/* ------------------------------------------------------------------ */

/**
 * One-to-one transport where the two players copy/paste SDP offers and
 * answers by hand. Works across a LAN or a virtual network (Radmin VPN)
 * without any internet connection: only the data channel is used.
 */
export class LanTransport implements Transport {
  readonly kind = 'lan' as const;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private msgHandlers = new ListenerSet<(msg: NetMsg, from: string) => void>();
  private openHandlers = new ListenerSet<() => void>();
  private buffer: Map<number, string[]> = new Map();
  connected = false;

  private onDcMessage(ev: MessageEvent): void {
    const raw = String(ev.data);
    // Chunked frames: {"c":k,"n":total,"d":"..."} ; single messages pass through.
    try {
      const frame = JSON.parse(raw) as { c?: number; n?: number; d?: string } | NetMsg;
      if ('c' in frame && 'n' in frame && 'd' in frame && typeof frame.c === 'number' && typeof frame.n === 'number') {
        const parts = this.buffer.get(frame.c) ?? new Array<string>(frame.n);
        parts[frame.c] = frame.d as string;
        this.buffer.set(frame.c, parts);
        if (parts.filter(Boolean).length === frame.n) {
          this.buffer.delete(frame.c);
          const whole = parts.join('');
          this.msgHandlers.fire(JSON.parse(whole) as NetMsg, 'lan-peer');
        }
        return;
      }
      this.msgHandlers.fire(frame as NetMsg, 'lan-peer');
    } catch {
      /* ignore malformed */
    }
  }

  private wireDc(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.onmessage = (ev) => this.onDcMessage(ev);
    dc.onopen = () => {
      this.connected = true;
      this.openHandlers.fire();
    };
    dc.onclose = () => {
      this.connected = false;
    };
  }

  /** Step 1 for the host: create the offer to copy to the joiner. */
  async createOffer(): Promise<string> {
    this.pc = new RTCPeerConnection();
    const dc = this.pc.createDataChannel('game');
    this.wireDc(dc);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.gathered(this.pc);
    return btoa(JSON.stringify(this.pc.localDescription));
  }

  /** Step 2 for the host: paste the joiner's answer. */
  async acceptAnswer(answerB64: string): Promise<void> {
    if (!this.pc) throw new Error('no offer');
    const desc = JSON.parse(atob(answerB64)) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(desc);
  }

  /** Step 1 for the joiner: paste the host offer, get an answer to copy back. */
  async joinWithOffer(offerB64: string): Promise<string> {
    this.pc = new RTCPeerConnection();
    this.pc.ondatachannel = (ev) => this.wireDc(ev.channel);
    const desc = JSON.parse(atob(offerB64)) as RTCSessionDescriptionInit;
    await this.pc.setRemoteDescription(desc);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this.gathered(this.pc);
    return btoa(JSON.stringify(this.pc.localDescription));
  }

  private gathered(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = (): void => {
        if (pc.iceGatheringState === 'complete') done();
      };
      pc.addEventListener('icegatheringstatechange', check);
      setTimeout(done, 2500); // STUN-less LAN candidates usually arrive fast
    });
  }

  onOpen(handler: () => void): void {
    this.openHandlers.add(handler);
    if (this.connected) handler();
  }

  send(msg: NetMsg): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const raw = JSON.stringify(msg);
    const CHUNK = 8192;
    if (raw.length <= CHUNK) {
      this.dc.send(raw);
      return;
    }
    const n = Math.ceil(raw.length / CHUNK);
    for (let k = 0; k < n; k++) {
      this.dc.send(JSON.stringify({ c: k, n, d: raw.slice(k * CHUNK, (k + 1) * CHUNK) }));
    }
  }

  onMessage(handler: (msg: NetMsg, from: string) => void): void {
    this.msgHandlers.add(handler);
  }
  onPeerJoin(handler: (peerId: string) => void): void {
    this.openHandlers.add(() => handler('lan-peer'));
  }
  onPeerLeave(handler: (peerId: string) => void): void {
    void handler;
  }
  peerIds(): string[] {
    return this.connected ? ['lan-peer'] : [];
  }
  leave(): void {
    try {
      this.dc?.close();
      this.pc?.close();
    } catch {
      /* ignore */
    }
    this.connected = false;
  }
}
