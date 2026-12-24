/**
 * Game transport over the Nostr relay room itself. The same WSS links that
 * already carry signaling carry game messages when WebRTC data channels
 * cannot open (carrier-grade NAT, VPN system proxies, UDP-filtered
 * firewalls). Each message is a signed ephemeral event whose pubkey is the
 * peer id, so seat bookkeeping in NetSession stays identical to the WebRTC
 * path: hello answers, welcome, state broadcast and commands all work
 * unchanged. Addressed messages carry a `to` tag; everyone else ignores them.
 */
import { ListenerSet } from './listeners';
import { RelayPool, roomChannel } from './nostr';
import type { Transport } from './transport';
import type { NetMsg } from './protocol';

const APP_TAG = 'antiyeah';

interface GameEnvelope {
  app: string;
  t: 'game';
  n: number; // per-origin nonce for dedup (identical commands repeat)
  to?: string;
  msg: NetMsg;
}

function isGameEnvelope(x: unknown): x is GameEnvelope {
  return Boolean(x) && typeof x === 'object' && (x as GameEnvelope).app === APP_TAG && (x as GameEnvelope).t === 'game' &&
    (x as GameEnvelope).msg != null && typeof (x as GameEnvelope).msg === 'object';
}

export class RelayTransport implements Transport {
  readonly kind = 'relay' as const;
  private pool: RelayPool;
  private chan: string;
  private isHost: boolean;
  private clientHost = '';
  private knownPeers = new Set<string>();
  private notified = new Set<string>();
  private seen = new Set<string>();
  private nonce = Math.floor(Math.random() * 1e9);
  private announcedClient = false;
  private msgHandlers = new ListenerSet<(msg: NetMsg, from: string) => void>();
  private joinHandlers = new ListenerSet<(peerId: string) => void>();
  private leaveHandlers = new ListenerSet<(peerId: string) => void>();

  constructor(pool: RelayPool, roomId: string, isHost: boolean) {
    this.pool = pool;
    this.chan = roomChannel('antiyeah-mp-v1', roomId);
    this.isHost = isHost;
    pool.onEvent.add((payload, from) => this.onRoom(payload, from));
    // The client announces itself to the host as soon as any relay socket is
    // open, so its hello can travel; the host waits for hellos instead.
    pool.onStatus.add((open) => {
      if (!this.isHost && !this.announcedClient && open > 0) {
        this.announcedClient = true;
        this.joinHandlers.fire(this.chan); // synthetic self-join triggers the hello
      }
    });
    // Sockets may already be open when a fallback transport is created.
    queueMicrotask(() => {
      if (this.announcedClient) return;
      const { open } = pool.relayCount();
      if (open > 0 && !this.isHost) {
        this.announcedClient = true;
        this.joinHandlers.fire(this.chan);
      }
    });
  }

  /** The peer id the host should learn about this client's messages by. */
  myPeerId(): string {
    return this.pool.myPubkey;
  }

  private onRoom(payload: string, from: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (!isGameEnvelope(parsed)) return;
    const wrap = parsed;
    const key = `${from}|${wrap.n}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > 4000) {
      const it = this.seen.values().next();
      if (!it.done) this.seen.delete(it.value);
    }
    if (wrap.to && wrap.to !== this.pool.myPubkey) return; // addressed elsewhere
    if (this.isHost) {
      if (from === this.pool.myPubkey) return;
      if (!this.knownPeers.has(from)) {
        this.knownPeers.add(from);
        if (!this.notified.has(from)) {
          this.notified.add(from);
          this.joinHandlers.fire(from);
        }
      }
      this.msgHandlers.fire(wrap.msg, from);
      return;
    }
    // Client: an addressed reply (welcome, state...) reveals the host id.
    if (wrap.to === this.pool.myPubkey && !this.clientHost) this.clientHost = from;
    this.msgHandlers.fire(wrap.msg, this.clientHost || from);
  }

  send(msg: NetMsg, to?: string): void {
    const wrap: GameEnvelope = { app: APP_TAG, t: 'game', n: ++this.nonce, msg };
    if (to !== undefined) wrap.to = to;
    this.pool.publish(JSON.stringify(wrap));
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
    return this.isHost ? [...this.knownPeers] : this.clientHost ? [this.clientHost] : [];
  }
  leave(): void {
    // Tell the host we are gone: relay events carry no disconnect signal.
    if (!this.isHost) {
      try {
        this.send({ t: 'bye' });
      } catch {
        /* the socket may already be closed */
      }
    }
    this.notified.clear();
    this.knownPeers.clear();
    this.clientHost = '';
  }
}

/**
 * Host-side union of the WebRTC transport (fast path) and the relay
 * transport (fallback path). Every joiner is active on exactly one of the
 * two, so broadcasting over both never duplicates a message; peers, joins
 * and leaves are aggregated for seat bookkeeping and advertising.
 */
export class HostCompositeTransport implements Transport {
  readonly kind = 'composite' as const;
  private parts: Transport[];

  constructor(...parts: Transport[]) {
    this.parts = parts;
  }

  send(msg: NetMsg, to?: string): void {
    for (const t of this.parts) t.send(msg, to);
  }
  onMessage(handler: (msg: NetMsg, from: string) => void): void {
    for (const t of this.parts) t.onMessage(handler);
  }
  onPeerJoin(handler: (peerId: string) => void): void {
    for (const t of this.parts) t.onPeerJoin(handler);
  }
  onPeerLeave(handler: (peerId: string) => void): void {
    for (const t of this.parts) t.onPeerLeave(handler);
  }
  peerIds(): string[] {
    return [...new Set(this.parts.flatMap((t) => t.peerIds()))];
  }
  leave(): void {
    for (const t of this.parts) t.leave();
  }
}
