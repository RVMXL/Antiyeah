import { describe, expect, it } from 'vitest';
import { NetSession } from '../src/net/session';
import type { Transport } from '../src/net/transport';
import type { NetMsg } from '../src/net/protocol';

/** Records sends and lets tests inject messages "from" fake peers. */
class FakeTransport implements Transport {
  readonly kind = 'fake';
  sent: Array<{ msg: NetMsg; to?: string }> = [];
  private handler: ((msg: NetMsg, from: string) => void) | null = null;

  send(msg: NetMsg, to?: string): void {
    this.sent.push({ msg, to });
  }
  onMessage(handler: (msg: NetMsg, from: string) => void): void {
    this.handler = handler;
  }
  onPeerJoin(): void {}
  onPeerLeave(): void {}
  peerIds(): string[] {
    return ['peerA', 'peerB'];
  }
  leave(): void {}

  deliver(msg: NetMsg, from: string): void {
    this.handler?.(msg, from);
  }
  welcomeTo(peer: string): { seat: number } | null {
    const found = this.sent.find((s) => s.msg.t === 'welcome' && s.to === peer) as
      | { msg: { seat: number } }
      | undefined;
    return found ? found.msg : null;
  }
}

describe('host seating', () => {
  function makeHost(players: number, bots: number): { ns: NetSession; tr: FakeTransport } {
    const ns = new NetSession('host', { players, bots, size: 'medium', difficulty: 'normal', fog: false, dip: false }, {
      onStateChange: () => {},
      onToast: () => {},
      onLobbyChange: () => {},
      onConnected: () => {},
      onGameOver: () => {},
      onDipOffersChanged: () => {},
    });
    ns.myToken = 'host-token';
    ns.names[0] = 'HostNick';
    const tr = new FakeTransport();
    ns.attachGameTransport(tr, true);
    return { ns, tr };
  }

  const hello = (name: string, color: number): NetMsg => ({ t: 'hello', name, token: 'tok-' + name, color } as NetMsg);

  it('keeps seat 0 for the host and seats the joiner on seat 1', () => {
    const { ns, tr } = makeHost(2, 1);
    expect(ns.seats[0]).toEqual('host');
    tr.deliver(hello('Guest', 3), 'peerA');
    const w = tr.welcomeTo('peerA');
    expect(w?.seat).toEqual(1);
    expect(ns.names[1]).toEqual('Guest');
    // seat 0 keeps the host identity and is NOT overwritten by the guest
    expect(ns.names[0]).toEqual('HostNick');
    expect(ns.seats[0]).toEqual('host');
  });

  it('lets the first joiner displace a reserve bot, and rejects further joiners', () => {
    const { ns, tr } = makeHost(2, 1);
    tr.deliver(hello('A', 0), 'peerA');
    // the reserve bot seat (1) is taken by a real player
    expect(tr.welcomeTo('peerA')?.seat).toEqual(1);
    expect(ns.names[1]).toEqual('A');
    // seat 0 is the host — no one may take it
    expect(ns.seats[0]).toEqual('host');
    // the room is now genuinely full: reject, not a seat
    tr.deliver(hello('B', 1), 'peerB');
    expect(tr.welcomeTo('peerB')).toEqual(null);
    const rejects = tr.sent.filter((s) => s.msg.t === 'reject');
    expect(rejects.length).toEqual(1);
  });

  it('starts a two-human game: local host, remote guest, no AI seat', () => {
    const { ns, tr } = makeHost(2, 1);
    tr.deliver(hello('Guest', 3), 'peerA');
    ns.startGame();
    const kinds = ns.state!.players.map((p) => p.kind);
    expect(kinds[0]).toEqual('local');
    expect(kinds[1]).toEqual('remote');
    expect(ns.state!.players.some((p) => p.kind === 'ai')).toBe(false);
    expect(ns.state!.players[1].name).toEqual('Guest');
    expect(ns.state!.players[0].name).toEqual('HostNick');
  });

  it('fills an unfilled seat with AI when the guest never joins', () => {
    const { ns } = makeHost(2, 1);
    ns.startGame();
    expect(ns.state!.players[0].kind).toEqual('local');
    expect(ns.state!.players[1].kind).toEqual('ai');
  });
});
