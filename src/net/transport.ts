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
  readonly kind: string;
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

/* ------------------------------------------------------------------ */
/* LAN / Radmin transport: a star topology through the small python    */
/* helper (antiyeah-host.py). The helper is a dumb message pump — it    */
/* assigns connection ids, routes frames between the host browser and  */
/* the joiners, and serves the game page itself, so the joiner only    */
/* opens http://<host-ip>:8765 and presses Join.                       */
/* ------------------------------------------------------------------ */

export class WSTransport implements Transport {
  readonly kind = 'ws' as const;
  private ws: WebSocket;
  private msgHandlers = new ListenerSet<(msg: NetMsg, from: string) => void>();
  private joinHandlers = new ListenerSet<(peerId: string) => void>();
  private leaveHandlers = new ListenerSet<(peerId: string) => void>();
  private roster = new Set<string>();
  private notified = new Set<string>();
  private selfId = '';
  private hostId = '';
  private role: 'host' | 'join';
  connected = false;

  constructor(url: string, role: 'host' | 'join', onError?: (e: unknown) => void) {
    this.role = role;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.connected = true;
      this.ws.send(JSON.stringify({ role }));
    };
    this.ws.onerror = (e) => onError?.(e);
    this.ws.onclose = () => {
      this.connected = false;
      for (const id of [...this.notified]) this.leaveHandlers.fire(id);
      this.notified.clear();
    };
    this.ws.onmessage = (ev) => {
      let frame: { sys?: string; id?: string; host?: string; ids?: string[]; from?: string; to?: string; msg?: unknown };
      try {
        frame = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (frame.sys === 'welcome') {
        this.selfId = frame.id ?? '';
        this.hostId = frame.host ?? '';
        this.applyRoster(frame.ids ?? []);
        return;
      }
      if (frame.sys === 'roster') {
        if (typeof frame.host === 'string' && frame.host) this.hostId = frame.host;
        this.applyRoster(frame.ids ?? []);
        return;
      }
      if (frame.sys === 'host-info') {
        this.hostId = frame.host ?? '';
        return;
      }
      if (frame.msg && typeof frame.from === 'string') {
        try {
          this.msgHandlers.fire(frame.msg as NetMsg, frame.from);
        } catch {
          /* ignore malformed */
        }
      }
    };
  }

  private applyRoster(ids: string[]): void {
    this.roster = new Set(ids);
    for (const id of ids) {
      if (id !== this.selfId && !this.notified.has(id)) {
        this.notified.add(id);
        this.joinHandlers.fire(id);
      }
    }
    for (const id of [...this.notified]) {
      if (!this.roster.has(id)) {
        this.notified.delete(id);
        this.leaveHandlers.fire(id);
      }
    }
  }

  send(msg: NetMsg, to?: string): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ to: to ?? null, msg }));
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
    return [...this.notified];
  }
  hostPeer(): string | null {
    return this.hostId || null;
  }
  get isHostRole(): boolean {
    return this.role === 'host';
  }
  leave(): void {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
    this.connected = false;
  }
}
