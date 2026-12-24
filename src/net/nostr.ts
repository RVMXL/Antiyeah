/**
 * Minimal Nostr signaling over public relays — our own stack, no external
 * peer library (the previous fork dropped hello messages intermittently and
 * its relay set was unreachable from some networks). Ephemeral events carry
 * a small JSON payload; the room is a tag filter so relays route it without
 * storing anything long-term.
 */
import { ListenerSet } from './listeners';
import { nostrSerialize, schnorrPub, schnorrSign } from './schnorr';
import { sha256Bytes } from './sha256';

export const DEFAULT_RELAYS = [
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://offchain.pub',
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://nostr.wine',
  'wss://relay.nostr.band',
  'wss://nostr-pub.wellorder.net',
];

const EPHEMERAL_KIND = 20104;
const RETRY_MS = 4000;

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Persistent per-browser identity so relay peers can be told apart. */
function loadSecret(): Uint8Array {
  const KEY = 'antiyeah.nostr.secret';
  let s = localStorage.getItem(KEY);
  if (!s || s.length !== 64) {
    const b = new Uint8Array(32);
    crypto.getRandomValues(b);
    s = hex(b);
    localStorage.setItem(KEY, s);
  }
  return new Uint8Array(s.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
}

function signEvent(content: string, channel: string, secret: Uint8Array): NostrEvent {
  const pubkey = hex(schnorrPub(secret));
  const ev: NostrEvent = {
    id: '',
    pubkey,
    created_at: Math.floor(Date.now() / 1000),
    kind: EPHEMERAL_KIND,
    tags: [['x', channel]],
    content,
    sig: '',
  };
  ev.id = hex(sha256Bytes(new TextEncoder().encode(nostrSerialize(pubkey, ev.created_at, ev.kind, ev.tags, content))));
  const aux = new Uint8Array(32);
  crypto.getRandomValues(aux);
  ev.sig = hex(schnorrSign(new Uint8Array(ev.id.match(/.{2}/g)!.map((h) => parseInt(h, 16))), secret, aux));
  return ev;
}

export function roomChannel(appId: string, roomId: string): string {
  return hex(sha256Bytes(new TextEncoder().encode(`${appId}::${roomId}`))).slice(0, 40);
}

/** User-extensible relay list (localStorage, comma-separated). */
export function relayList(): string[] {
  const extra = (localStorage.getItem('antiyeah.nostrRelays') ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith('ws'));
  return [...new Set([...extra, ...DEFAULT_RELAYS])];
}

interface RelaySock {
  ws: WebSocket;
  open: boolean;
}

/**
 * Connects to every relay in the list, publishes signed events to all open
 * sockets and re-emotes incoming room events exactly once per event id.
 */
export class RelayPool {
  private socks: RelaySock[] = [];
  private seen = new Set<string>();
  private secret = loadSecret();
  private reconnectTimer: number | null = null;
  private channel = '';
  private subId = 'antiyeah';
  // Payloads published before any relay socket opened — flushed on first open.
  private outbox: string[] = [];

  readonly onEvent = new ListenerSet<(payload: string, fromPubkey: string) => void>();
  readonly onStatus = new ListenerSet<(open: number, total: number) => void>();

  get myPubkey(): string {
    return hex(schnorrPub(this.secret));
  }

  /** Joins (or re-joins) a channel: (re)connects sockets and subscribes. */
  useChannel(channel: string): void {
    this.channel = channel;
    this.outbox = [];
    this.openSockets();
  }

  private openSockets(): void {
    const urls = relayList();
    this.seen.clear();
    for (const s of this.socks) {
      try {
        s.ws.onopen = s.ws.onclose = s.ws.onerror = s.ws.onmessage = null;
        s.ws.close();
      } catch {
        /* ignore */
      }
    }
    this.socks = [];
    for (const url of urls) {
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        continue;
      }
      const sock: RelaySock = { ws, open: false };
      this.socks.push(sock);
      ws.onopen = () => {
        sock.open = true;
        this.subscribeAll();
        this.flushOutbox();
        this.status();
      };
      ws.onclose = () => {
        sock.open = false;
        this.status();
        this.scheduleReconnect();
      };
      ws.onerror = () => {
        sock.open = false;
        this.status();
      };
      ws.onmessage = (ev) => this.onMessage(ev, sock);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || !this.channel) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      const dead = this.socks.filter((s) => !s.open && s.ws.readyState === WebSocket.CLOSED);
      if (dead.length === 0) return;
      this.openSockets();
    }, RETRY_MS);
  }

  private subscribeAll(): void {
    if (!this.channel) return;
    const req = JSON.stringify(['REQ', this.subId, { kinds: [EPHEMERAL_KIND], '#x': [this.channel], since: Math.floor(Date.now() / 1000) - 5 }]);
    for (const s of this.socks) if (s.open) s.ws.send(req);
  }

  private onMessage(ev: MessageEvent, sock: RelaySock): void {
    let data: unknown;
    try {
      data = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (!Array.isArray(data)) return;
    if (data[0] === 'OK' && data[2] === false) {
      // The relay rejected OUR event (bad sig, auth wall, rate limit). The
      // socket itself is still healthy — keep it open, surface the reason.
      console.warn(`nostr: relay rejected event: ${String(data[3] ?? '')}`.slice(0, 160));
      return;
    }
    if (data[0] !== 'EVENT') return;
    // ["EVENT", subId, event] is the common form; some relays send ["EVENT", event].
    const cand = [data[1], data[2]].find(
      (x) => x && typeof x === 'object' && !Array.isArray(x) && typeof (x as NostrEvent).content === 'string' && typeof (x as NostrEvent).kind === 'number',
    );
    if (!cand) return;
    const raw = cand as unknown as NostrEvent;
    if (raw.kind !== EPHEMERAL_KIND || typeof raw.content !== 'string') return;
    if (!raw.tags?.some((t) => t[0] === 'x' && t[1] === this.channel)) return;
    const key = `${raw.id}|${raw.pubkey}|${raw.created_at}|${raw.content.length}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > 4000) {
      const it = this.seen.values().next();
      if (!it.done) this.seen.delete(it.value);
    }
    if (raw.pubkey === this.myPubkey) return; // relays may echo our own events
    this.onEvent.fire(raw.content, raw.pubkey);
  }

  /** Publishes a JSON payload to the current channel on every open relay. */
  publish(payload: string): void {
    if (!this.channel) return;
    const ev = signEvent(payload, this.channel, this.secret);
    const msg = JSON.stringify(['EVENT', ev]);
    let sent = 0;
    for (const s of this.socks) {
      if (s.open) {
        s.ws.send(msg);
        sent++;
      }
    }
    if (sent === 0 && this.outbox.length < 10) this.outbox.push(msg);
  }

  private flushOutbox(): void {
    if (this.outbox.length === 0) return;
    for (const s of this.socks) {
      if (!s.open) continue;
      for (const msg of this.outbox) s.ws.send(msg);
    }
    this.outbox = [];
  }

  private status(): void {
    this.onStatus.fire(this.socks.filter((s) => s.open).length, this.socks.length);
  }

  relayCount(): { open: number; total: number } {
    return { open: this.socks.filter((s) => s.open).length, total: this.socks.length };
  }

  leave(): void {
    this.channel = '';
    for (const s of this.socks) {
      try {
        s.ws.onclose = null;
        s.ws.close();
      } catch {
        /* ignore */
      }
    }
    this.socks = [];
  }
}
