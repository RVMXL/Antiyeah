import { describe, expect, it } from 'vitest';
import { ListenerSet } from '../src/net/listeners';
import { HostCompositeTransport, RelayTransport } from '../src/net/relay';
import { NetSession } from '../src/net/session';
import type { Transport } from '../src/net/transport';
import type { NetMsg } from '../src/net/protocol';

/** Minimal RelayPool double: two pools wired together deliver each publish. */
class FakePool {
  readonly onEvent = new ListenerSet<(payload: string, from: string) => void>();
  readonly onStatus = new ListenerSet<(open: number, total: number) => void>();
  myPubkey: string;
  peer: FakePool | null = null;
  constructor(pub: string) {
    this.myPubkey = pub;
  }
  publish(payload: string): void {
    this.peer?.onEvent.fire(payload, this.myPubkey);
  }
  relayCount(): { open: number; total: number } {
    return { open: this.peer ? 1 : 0, total: 1 };
  }
}

function wire(a: FakePool, b: FakePool): void {
  a.peer = b;
  b.peer = a;
}

const ROOM = 'room-test';

describe('RelayTransport', () => {
  function pair(): { host: RelayTransport; client: RelayTransport; hostPool: FakePool; clientPool: FakePool } {
    const hostPool = new FakePool('pk-host');
    const clientPool = new FakePool('pk-client');
    wire(hostPool, clientPool);
    const host = new RelayTransport(hostPool as unknown as import('../src/net/nostr').RelayPool, ROOM, true);
    const client = new RelayTransport(clientPool as unknown as import('../src/net/nostr').RelayPool, ROOM, false);
    return { host, client, hostPool, clientPool };
  }

  it('carries a hello to the host and the addressed welcome back', () => {
    const { host, client } = pair();
    const hostGot: Array<{ t: string; from: string }> = [];
    const clientGot: Array<{ t: string; from: string }> = [];
    host.onMessage((msg, from) => hostGot.push({ t: msg.t, from }));
    client.onMessage((msg, from) => clientGot.push({ t: msg.t, from }));
    client.send({ t: 'hello', name: 'sorokdva', token: 'tok', color: 2 } as NetMsg);
    expect(hostGot).toHaveLength(1);
    expect(hostGot[0].t).toEqual('hello');
    expect(hostGot[0].from).toEqual('pk-client');
    host.send({ t: 'welcome', seat: 1, settings: {} as never, names: [], colors: [], tokens: [] } as NetMsg, 'pk-client');
    expect(clientGot).toHaveLength(1);
    expect(clientGot[0].t).toEqual('welcome');
    expect(clientGot[0].from).toEqual('pk-host');
    expect(client.peerIds()).toEqual(['pk-host']);
    expect(host.peerIds()).toEqual(['pk-client']);
  });

  it('dedupes relay echoes of the same event', () => {
    const { host, hostPool } = pair();
    const got: NetMsg[] = [];
    host.onMessage((msg) => got.push(msg));
    const payload = JSON.stringify({ app: 'antiyeah', t: 'game', n: 7, to: 'pk-host', msg: { t: 'cmd', c: { t: 'end' } } });
    // The same event arrives twice: a relay echo and a reconnect replay.
    hostPool.onEvent.fire(payload, 'pk-client');
    hostPool.onEvent.fire(payload, 'pk-client');
    expect(got.length).toEqual(1);
  });

  it('ignores messages addressed to another peer', () => {
    const { host, client } = pair();
    const thirdPool = new FakePool('pk-third');
    thirdPool.peer = host['pool'] as unknown as FakePool;
    void thirdPool;
    const clientGot: NetMsg[] = [];
    client.onMessage((msg) => clientGot.push(msg));
    host.send({ t: 'colorTaken', c: 5 } as NetMsg, 'pk-somebody-else');
    expect(clientGot).toHaveLength(0);
    host.send({ t: 'colorTaken', c: 5 } as NetMsg, 'pk-client');
    expect(clientGot).toHaveLength(1);
  });

  it('aggregates both paths in the host composite without duplicates per path', () => {
    class Counting implements Transport {
      readonly kind = 'count';
      sent: string[] = [];
      constructor(readonly label: string) {}
      send(msg: NetMsg, to?: string): void {
        this.sent.push(`${this.label}:${msg.t}:${to ?? '*'}`);
      }
      onMessage(): void {}
      onPeerJoin(): void {}
      onPeerLeave(): void {}
      peerIds(): string[] {
        return [this.label];
      }
      leave(): void {}
    }
    const a = new Counting('rtc');
    const b = new Counting('relay');
    const comp = new HostCompositeTransport(a, b);
    comp.send({ t: 'names', names: [], colors: [] } as NetMsg);
    comp.send({ t: 'welcome', seat: 1, settings: {} as never, names: [], colors: [], tokens: [] } as NetMsg, 'pk-x');
    expect(a.sent).toEqual(['rtc:names:*', 'rtc:welcome:pk-x']);
    expect(b.sent).toEqual(['relay:names:*', 'relay:welcome:pk-x']);
    expect(comp.peerIds().sort()).toEqual(['relay', 'rtc']);
  });
});

describe('bye over any transport frees the seat', () => {
  function makeHost(): { ns: NetSession; tr: FakeTransport } {
    const ns = new NetSession('host', { players: 2, bots: 0, size: 'medium', difficulty: 'normal', fog: false, dip: false }, {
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
      return ['peerA'];
    }
    leave(): void {}
    deliver(msg: NetMsg, from: string): void {
      this.handler?.(msg, from);
    }
  }

  it('a relay goodbye frees the seat and resets the name', () => {
    const { ns, tr } = makeHost();
    tr.deliver({ t: 'hello', name: 'sorokdva', token: 'tok-c', color: 2 } as NetMsg, 'pk-client');
    expect(ns.names[1]).toEqual('sorokdva');
    tr.deliver({ t: 'bye' } as NetMsg, 'pk-client');
    expect(ns.seats[1]).toBeNull();
    expect(ns.names[1]).toEqual('P2');
  });

  it('an unknown peer saying bye changes nothing', () => {
    const { ns, tr } = makeHost();
    tr.deliver({ t: 'hello', name: 'A', token: 't', color: 0 } as NetMsg, 'pk-a');
    tr.deliver({ t: 'bye' } as NetMsg, 'pk-never-seen');
    expect(ns.seats[1]).toEqual('pk-a');
    expect(ns.names[1]).toEqual('A');
  });
});
