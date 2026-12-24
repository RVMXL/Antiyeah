import './styles.css';
import { Camera } from './render/camera';
import { EMPTY_HIGHLIGHTS, Renderer, type Highlights } from './render/renderer';
import { Hud, type Placement } from './ui/hud';
import { Menu, loadSettings, randomCode, type MenuCallbacks } from './ui/menu';
import { getLang, t } from './ui/i18n';
import { LocalSession, LobbyRoom, NetSession, type BaseSession, type GameAd, type SessionListener } from './net/session';
import { WSTransport, type Transport } from './net/transport';
import { RelayPool, roomChannel } from './net/nostr';
import { HostCompositeTransport, RelayTransport } from './net/relay';
import { WebRtcPoolTransport } from './net/webrtc';
import { UNIT_STATS, type Difficulty, type MapSize } from './core/constants';
import { moveZone, neighbors, provinceHexes, recruitTargets, relationBetween } from './core/rules';
import type { Command, GameState, UnitType } from './core/types';

interface AppSettings {
  players: number;
  bots: number;
  size: MapSize;
  difficulty: Difficulty;
  fog: boolean;
  color: number;
  dip: boolean;
}

const EMPTY_STATE: GameState = {
  w: 1,
  h: 1,
  hexes: [{ terrain: 'water', tree: 0, owner: -1, prov: -1, unit: null, bld: null }],
  players: [],
  treasury: {},
  nextProv: 0,
  cur: 0,
  turn: 0,
  rng: 0,
  fog: false,
  dipOn: false,
  dip: {},
  winner: null,
  undo: [],
};

/** Persistent per-install identity: lets a disconnected player reclaim their seat. */
function identityToken(): string {
  let tok = localStorage.getItem('antiyeah.token');
  if (!tok) {
    tok = Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('antiyeah.token', tok);
  }
  return tok;
}

class App implements SessionListener, MenuCallbacks {
  private canvas: HTMLCanvasElement;
  private cam = new Camera();
  private renderer: Renderer;
  private hud: Hud;
  private menu: Menu;
  private session: BaseSession | null = null;
  private selected: number | null = null;
  private hover: number | null = null;
  private highlights: Highlights = EMPTY_HIGHLIGHTS;
  private netSession: NetSession | null = null;
  private seenOffers = new Set<number>();
  private lobby: LobbyRoom | null = null;
  private wsTransport: WSTransport | null = null;
  private privateCode = '';
  private lastState: GameState | null = null;
  private lastMapKey = '';

  constructor() {
    window.addEventListener('pagehide', () => {
      const ns = this.netSession;
      if (ns && ns.mode === 'client' && ns.connected) ns.transport?.send({ t: 'bye' });
    });
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new Renderer(this.canvas, this.cam);
    this.hud = new Hud({
      undo: () => this.undo(),
      endTurn: () => this.endTurn(),
      arm: (p) => this.arm(p),
      openMenu: () => this.backToMenu(),
      dipAct: (act, to) => this.dipAct(act, to),
      answerDip: (id, accept) => this.session?.answerDipOffer(id, accept),
    });
    this.menu = new Menu(this);
    this.menu.adsProvider = () => (this.lobby ? this.lobby.list() : []);
    this.menu.wsHostCreate = (s: AppSettings) => this.wsHost(s);
    this.menu.wsJoinSubmit = () => this.wsJoin();

    const resize = (): void => {
      this.renderer.resize();
    };
    window.addEventListener('resize', resize);
    resize();
    this.bindInput();
    this.hud.show(false);

    const roomParam = new URLSearchParams(location.search).get('room');
    if (roomParam) {
      this.menu.openHost('private', roomParam.toUpperCase());
    } else {
      this.menu.open('main');
    }

    requestAnimationFrame(() => this.frame());
  }

  /* ------------------------- rendering loop ------------------------- */

  private frame(): void {
    this.renderer.time = performance.now();
    const st = this.session?.state ?? null;
    this.renderer.render(st ?? EMPTY_STATE, this.session?.myPlayer ?? 0, st ? this.highlights : EMPTY_HIGHLIGHTS, st ? this.hover : null);
    requestAnimationFrame(() => this.frame());
  }

  /* --------------------------- state events -------------------------- */

  onStateChange(): void {
    const st = this.session?.state;
    if (!st) return;
    // Proposals that can no longer be answered disappear on their own.
    this.session?.pruneDipOffers();
    this.hud.setDipOffers(this.session?.dipOffers ?? []);
    if (st !== this.lastState) {
      this.lastState = st;
    }
    // Sessions may mutate the state object in place; recompute the fog cache
    // on every event regardless of object identity.
    this.renderer.invalidate();
    const mapKey = `${st.w}x${st.h}`;
    if (mapKey !== this.lastMapKey) {
      this.lastMapKey = mapKey;
      this.cam.fit(st.w, st.h, 30);
    }
    this.refreshHighlights();
    this.hud.update(st, this.session?.myPlayer ?? null, this.hotseat());
    this.hud.refreshPanel(st);
    if (st.winner !== null) this.onGameOver();
  }

  onToast(text: string): void {
    this.hud.toast(text);
  }

  onDipOffersChanged(): void {
    const session = this.session;
    const st = session?.state;
    if (!session || !st) return;
    // Toast only the proposals that have just arrived.
    for (const o of session.dipOffers) {
      if (this.seenOffers.has(o.id)) continue;
      this.seenOffers.add(o.id);
      const from = st.players[o.from];
      if (from) this.hud.toast(`${from.name} ${t(o.act === 'peace' ? 'dipOfferPeace' : 'dipOfferFriend')}`);
    }
    this.hud.setDipOffers(session.dipOffers);
    this.hud.update(st, session.myPlayer ?? null, this.hotseat());
  }

  onLobbyChange(): void {
    if (this.netSession) {
      const ns = this.netSession;
      this.menu.setLobbySource(null, {
        seats: ns.seats,
        names: ns.names,
        mySeat: ns.myPlayer ?? 0,
        started: ns.started,
        code: this.privateCode,
        isHost: ns.mode === 'host',
        botSeats: ns.botSeats,
        colors: ns.seatColors,
      });
    }
    if (this.menu.screen === 'lobby') {
      this.menu.render();
    }
    if (this.menu.screen === 'mp-join') {
      this.menu.render();
      this.menu.refreshAds();
    }
  }

  onConnected(): void {
    const ns = this.netSession;
    if (ns && ns.started) {
      this.menu.close();
      this.hud.show(true);
      this.onStateChange();
    }
  }

  onGameOver(): void {
    const st = this.session?.state;
    if (!st) return;
    const showRematch =
      this.session instanceof LocalSession || (this.session instanceof NetSession && this.session.mode === 'host');
    this.hud.showGameOver(st, this.session?.myPlayer ?? null, showRematch, () => this.rematch(), () => this.backToMenu());
  }

  /* ----------------------------- menu ------------------------------ */

  /** Hot seat flag: several humans share this device in turn. */
  private hotseat(): boolean {
    return this.session instanceof LocalSession && (this.session.settings.humans ?? 1) > 1;
  }

  startSkirmish(humans: number, bots: number, size: MapSize, difficulty: Difficulty, fog: boolean, color: number, dip: boolean): void {
    this.teardownSession();
    // `humans` local seats take turns on this device; the rest are bots.
    const session = new LocalSession({
      players: Math.max(1, humans) + Math.max(0, bots),
      humans: Math.max(1, humans),
      size,
      difficulty,
      fog,
      dip,
      myColor: color,
    });
    session.listener = this;
    this.session = session;
    this.enterGame();
  }

  hostPublic(
    name: string,
    players: number,
    bots: number,
    size: MapSize,
    difficulty: Difficulty,
    fog: boolean,
    color: number,
    dip: boolean,
  ): void {
    this.startHost({ name, players, bots, size, difficulty, fog, color, dip }, null);
  }

  hostPrivate(
    code: string,
    players: number,
    bots: number,
    size: MapSize,
    difficulty: Difficulty,
    fog: boolean,
    color: number,
    dip: boolean,
  ): void {
    this.startHost({ name: 'Antiyeah', players, bots, size, difficulty, fog, color, dip }, code);
  }

  private startHost(
    settings: { name: string; players: number; bots: number; size: MapSize; difficulty: Difficulty; fog: boolean; color: number; dip: boolean },
    privateCode: string | null,
  ): void {
    this.teardownSession();
    const { color, dip, ...lobby } = settings;
    const ns = new NetSession('host', { ...lobby, dip }, this);
    ns.myToken = identityToken();
    ns.myColor = color;
    ns.seatColors[0] = color;
    // The host owns seat 0: its token, its name.
    ns.seatTokens[0] = ns.myToken;
    ns.names[0] = this.userName();
    this.netSession = ns;
    this.session = ns;
    if (privateCode) {
      this.privateCode = privateCode;
      const roomId = `p-${privateCode}`;
      ns.attachGameTransport(this.newHostTransport(roomId), true);
    } else {
      const roomId = `g-${randomCode()}${Date.now().toString(36).slice(-4)}`;
      ns.roomId = roomId;
      ns.attachGameTransport(this.newHostTransport(roomId), true);
      this.lobby = new LobbyRoom(() => this.menu.refreshAds());
      const publish = (): void => {
        const taken = ns.seats.filter((s) => s !== null).length;
        this.lobby?.advertise({ id: roomId, name: settings.name, seats: taken, taken, players: settings.players, dip: dip === true });
      };
      this.publishAd = publish;
      publish();
    }
    ns.transport?.onPeerJoin(() => this.publishAd?.());
    ns.transport?.onPeerLeave(() => this.publishAd?.());
    this.menu.open('lobby');
    this.onLobbyChange();
  }

  /** One RelayPool per room; signaling flows over Nostr, data over WebRTC. */
  private newWebRtcTransport(roomId: string, isHost: boolean): WebRtcPoolTransport {
    const pool = this.newPool(roomId);
    return new WebRtcPoolTransport(pool, roomId, isHost);
  }

  private newPool(roomId: string): RelayPool {
    const pool = new RelayPool();
    pool.useChannel(roomChannel('antiyeah-mp-v1', roomId));
    return pool;
  }

  /**
   * The host listens on both paths at once: WebRTC data channels for peers
   * whose networks allow them, and the Nostr relay room for everyone else
   * (carrier-grade NAT, VPN system proxies, UDP-filtered networks). Every
   * joiner ends up active on exactly one path, so broadcasting over both
   * never duplicates a message.
   */
  private newHostTransport(roomId: string): HostCompositeTransport {
    const pool = this.newPool(roomId);
    const rtc = new WebRtcPoolTransport(pool, roomId, true);
    const relay = new RelayTransport(pool, roomId, true);
    return new HostCompositeTransport(rtc, relay);
  }

  private publishAd: (() => void) | null = null;
  private helloRetry: number | null = null;

  /**
   * The joiner's hello is retried until the welcome comes back: the first
   * data-channel open may race with the host's answer on real networks, and
   * a hello sent into a dying channel used to leave the joiner stuck on the
   * default P1..P8 lobby with no start message ever arriving.
   */
  /**
   * WebRTC first: if the data channel has not opened (and the welcome has
   * not come back) within 12 seconds, the network almost certainly blocks
   * peer-to-peer UDP (carrier-grade NAT, VPN system proxies). The very same
   * Nostr room then carries the game messages over WSS instead.
   */
  private connectJoiner(ns: NetSession, roomId: string): void {
    const pool = this.newPool(roomId);
    const rtc = new WebRtcPoolTransport(pool, roomId, false);
    ns.attachGameTransport(rtc, false);
    void rtc.startOffer();
    rtc.onPeerJoin(() => ns.transport?.send(this.helloMsg()));
    this.startHelloRetry(ns);
    window.setTimeout(() => {
      if (this.netSession !== ns || ns.welcomed || ns.mode !== 'client') return;
      const relay = new RelayTransport(pool, roomId, false);
      ns.attachGameTransport(relay, false);
      this.onToast('relayFallback');
      ns.transport?.send(this.helloMsg());
    }, 12000);
  }

  private startHelloRetry(ns: NetSession): void {
    if (this.helloRetry !== null) window.clearInterval(this.helloRetry);
    let ticks = 0;
    this.helloRetry = window.setInterval(() => {
      ticks++;
      if (ns.welcomed || ticks > 40 || this.netSession !== ns) {
        window.clearInterval(this.helloRetry!);
        this.helloRetry = null;
        return;
      }
      ns.transport?.send(this.helloMsg());
    }, 2500);
  }

  /** Lobby color pick: the host grants it locally, a client asks the host. */
  lobbyColor(c: number): void {
    const ns = this.netSession;
    if (!ns) return;
    if (ns.mode === 'host') ns.setMyColor(c);
    else ns.requestColor(c);
  }

  joinPublic(ad: GameAd): void {
    this.teardownSession();
    this.lobby?.leave();
    this.lobby = null;
    const saved = loadSettings();
    const ns = new NetSession('client', { players: ad.players, bots: 0, size: 'medium', difficulty: 'normal', fog: false, dip: ad.dip === true }, this);
    ns.myToken = identityToken();
    ns.myColor = saved.color;
    this.netSession = ns;
    this.session = ns;
    this.connectJoiner(ns, ad.id);
    this.menu.open('lobby');
    this.onLobbyChange();
  }

  joinPrivate(code: string): void {
    this.teardownSession();
    const saved = loadSettings();
    const ns = new NetSession('client', { players: 2, bots: 0, size: 'medium', difficulty: 'normal', fog: false, dip: false }, this);
    ns.myToken = identityToken();
    ns.myColor = saved.color;
    this.netSession = ns;
    this.session = ns;
    this.privateCode = code;
    this.connectJoiner(ns, `p-${code}`);
    this.menu.open('lobby');
    this.onLobbyChange();
  }

  private helloMsg(): { t: 'hello'; name: string; token: string; color: number } {
    const ns = this.netSession;
    return { t: 'hello', name: this.userName(), token: ns?.myToken ?? '', color: ns?.myColor ?? 0 };
  }

  refreshLobby(): void {
    this.menu.refreshAds();
  }

  /** Public-games screen opened: keep a lobby listener so ads can arrive. */
  enterPublicLobby(): void {
    if (this.lobby) return;
    this.lobby = new LobbyRoom(() => this.menu.refreshAds());
  }

  startMpGame(): void {
    this.netSession?.startGame();
    this.menu.close();
    this.hud.show(true);
    this.onStateChange();
  }

  leaveMp(): void {
    this.teardownSession();
    this.menu.open('main');
  }

  rematch(): void {
    if (this.session instanceof LocalSession) {
      const s = this.session.settings;
      this.startSkirmish(s.humans ?? 1, Math.max(0, s.players - (s.humans ?? 1)), s.size, s.difficulty, s.fog, s.myColor ?? 0, s.dip === true);
    } else if (this.session instanceof NetSession && this.session.mode === 'host') {
      this.netSession?.startGame();
      this.onStateChange();
    }
  }

  backToMenu(): void {
    this.teardownSession();
    this.hud.show(false);
    this.hud.hideGameOver();
    this.menu.open('main');
  }

  private teardownSession(): void {
    this.session?.leave();
    this.session = null;
    this.netSession = null;
    this.seenOffers.clear();
    this.lobby?.leave();
    this.lobby = null;
    if (this.helloRetry !== null) {
      window.clearInterval(this.helloRetry);
      this.helloRetry = null;
    }
    this.wsTransport?.leave();
    this.wsTransport = null;
    this.publishAd = null;
    this.selected = null;
    this.highlights = EMPTY_HIGHLIGHTS;
    this.lastState = null;
    this.lastMapKey = '';
    this.privateCode = '';
  }

  private userName(): string {
    // The nickname typed in the multiplayer menu travels with every hello.
    const nick = (loadSettings().nick ?? '').trim();
    return nick || (getLang() === 'ru' ? 'Игрок' : 'Player');
  }

  /* ------------------------------ LAN ------------------------------- */

  /**
   * Host a LAN game through the python helper (antiyeah-host.py). The helper
   * relays frames between browsers on the same LAN / Radmin VPN network.
   */
  wsHost(s: AppSettings): void {
    this.teardownSession();
    const { color, dip, ...lobby } = s;
    const ns = new NetSession('host', { ...lobby, dip }, this);
    ns.myToken = identityToken();
    ns.myColor = color;
    ns.seatColors[0] = color;
    // The host owns seat 0: its token, its name.
    ns.seatTokens[0] = ns.myToken;
    ns.names[0] = this.userName();
    this.netSession = ns;
    this.session = ns;
    const wsT = new WSTransport(this.lanHubUrl(), 'host', () => this.hud.toast(t('errorConnect')));
    this.wsTransport = wsT;
    ns.attachGameTransport(wsT, true);
    this.menu.open('lobby');
    this.onLobbyChange();
  }

  /** Join the game hosted on the helper the page was opened from. */
  wsJoin(): void {
    this.teardownSession();
    const saved = loadSettings();
    const ns = new NetSession('client', { players: 2, bots: 0, size: 'medium', difficulty: 'normal', fog: false, dip: false }, this);
    ns.myToken = identityToken();
    ns.myColor = saved.color;
    this.netSession = ns;
    this.session = ns;
    const wsT = new WSTransport(this.lanHubUrl(), 'join', () => this.hud.toast(t('errorConnect')));
    this.wsTransport = wsT;
    ns.attachGameTransport(wsT, false);
    wsT.onPeerJoin((id) => {
      if (id === wsT.hostPeer()) wsT.send(this.helloMsg());
    });
    this.menu.open('lobby');
    this.onLobbyChange();
  }

  /** WS endpoint of the helper that served this page (same origin). */
  private lanHubUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  /* --------------------------- game screen -------------------------- */

  private enterGame(): void {
    this.menu.close();
    this.hud.show(true);
    const st = this.session?.state;
    if (st) {
      this.lastMapKey = `${st.w}x${st.h}`;
      this.cam.fit(st.w, st.h, 30);
    }
    this.onStateChange();
  }

  /* ---------------------------- commands ---------------------------- */

  private guardTurn(): boolean {
    if (!this.session || !this.session.state) return false;
    if (this.session.state.winner !== null) return false;
    if (!this.session.isMyTurn()) {
      this.hud.toast(t('notYourTurn'));
      return false;
    }
    return true;
  }

  private runCommand(cmd: Command): void {
    this.session?.sendCommand(cmd);
  }

  undo(): void {
    if (!this.guardTurn()) return;
    this.runCommand({ t: 'undo' });
  }

  endTurn(): void {
    if (!this.guardTurn()) return;
    this.selected = null;
    this.disarm();
    this.hud.setSelected(null);
    this.runCommand({ t: 'end' });
    this.refreshHighlights();
  }

  /** Diplomatic action of the local player (war is instant, offers need consent). */
  private dipAct(act: 'war' | 'peace' | 'friend', to: number): void {
    if (!this.guardTurn()) return;
    const st = this.session?.state;
    if (!st) return;
    const rel = relationBetween(st, st.cur, to);
    if (act === 'war') {
      this.runCommand({ t: 'dip', act, to });
      this.hud.toast(t('warDeclared'));
    } else if (act === 'peace' && rel === 'enemy') {
      this.runCommand({ t: 'dip', act, to });
    } else if (act === 'friend' && rel === 'neutral') {
      this.runCommand({ t: 'dip', act, to });
    }
    this.onStateChange();
  }

  /* --------------------------- placement mode ------------------------ */

  private armed: Placement | null = null;

  /** Pick a build/recruit row: valid hexes get highlighted, next click places. */
  arm(p: Placement | null): void {
    if (!this.guardTurn()) return;
    this.armed = samePlacement(this.armed, p) ? null : p;
    this.hud.setArmed(this.armed);
    this.refreshHighlights();
    const st = this.session?.state;
    if (st) this.hud.refreshPanel(st);
  }

  private disarm(): void {
    this.armed = null;
    this.hud.setArmed(null);
  }

  private placementTargets(st: GameState, p: Placement): Set<number> {
    const out = new Set<number>();
    if (this.selected === null) return out;
    const hex = st.hexes[this.selected];
    if (hex.owner !== st.cur || hex.prov < 0) return out;
    if (p.kind === 'unit') {
      const cost = UNIT_STATS[p.unit].cost;
      for (const t of recruitTargets(st, hex.prov, p.unit)) {
        const th = st.hexes[t];
        // Only mergeable own unit hexes are valid recruit spots.
        if (th.owner === st.cur && th.unit && UNIT_STATS[th.unit.type].cost + cost > 40) continue;
        out.add(t);
      }
      return out;
    }
    for (const i of provinceHexes(st, hex.prov)) {
      const h = st.hexes[i];
      if (p.bld === 'strong') {
        // A strong tower is built on an empty hex or upgrades a tower.
        if (!h.unit && !h.tree && (!h.bld || h.bld === 'tower')) out.add(i);
      } else if (!h.unit && !h.bld && !h.tree) {
        if (p.bld === 'farm') {
          // A farm must stand next to an own castle or farm.
          let ok = false;
          for (const n of neighbors(st, i)) {
            const nh = st.hexes[n];
            if (nh.owner === st.cur && (nh.bld === 'castle' || nh.bld === 'farm')) {
              ok = true;
              break;
            }
          }
          if (ok) out.add(i);
        } else {
          out.add(i);
        }
      }
    }
    return out;
  }

  /* ---------------------------- selection --------------------------- */

  private refreshHighlights(): void {
    const st = this.session?.state;
    if (!st || this.selected === null || this.selected < 0) {
      this.highlights = EMPTY_HIGHLIGHTS;
      return;
    }
    const hex = st.hexes[this.selected];
    const hl: Highlights = {
      selected: this.selected,
      reach: new Set(),
      capture: new Set(),
      merge: new Set(),
      chop: new Set(),
      build: new Set(),
    };
    if (hex.owner !== st.cur) {
      this.highlights = hl;
      return;
    }
    if (this.armed) {
      // Placement mode: valid spots for the armed build/recruit action.
      hl.build = this.placementTargets(st, this.armed);
    } else if (hex.unit && !hex.unit.moved) {
      const mz = moveZone(st, this.selected);
      for (const r of mz.own.keys()) {
        const rh = st.hexes[r];
        if (rh.unit) {
          const sum = UNIT_STATS[hex.unit.type].cost + UNIT_STATS[rh.unit.type].cost;
          if (sum <= 40) hl.merge.add(r);
        } else if (!rh.bld) {
          if (rh.tree) hl.chop.add(r);
          else hl.reach.add(r);
        }
      }
      for (const c of mz.targets) hl.capture.add(c);
    }
    this.highlights = hl;
  }

  /* ------------------------------ input ----------------------------- */

  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number } | null = null;
  private dragged = false;
  private pinchDist = 0;

  private bindInput(): void {
    const canvas = this.canvas;

    canvas.addEventListener('pointerdown', (ev) => {
      canvas.setPointerCapture(ev.pointerId);
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size === 1) {
        this.dragStart = { x: ev.clientX, y: ev.clientY };
        this.dragged = false;
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this.dragged = true;
      }
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!this.pointers.has(ev.pointerId)) {
        this.hover = this.pick(ev);
        return;
      }
      const prev = this.pointers.get(ev.pointerId) as { x: number; y: number };
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size === 1 && this.dragStart) {
        const dx = ev.clientX - this.dragStart.x;
        const dy = ev.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 8) this.dragged = true;
        if (this.dragged) this.cam.pan(ev.clientX - prev.x, ev.clientY - prev.y);
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.pinchDist > 0 && d > 0) {
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          this.cam.zoomAt(midX, midY, d / this.pinchDist);
        }
        this.pinchDist = d;
      }
    });

    const finishPointer = (ev: PointerEvent): void => {
      this.pointers.delete(ev.pointerId);
      if (this.pointers.size === 0 && this.dragStart && !this.dragged) {
        this.onClick(ev);
      }
      if (this.pointers.size < 2) this.pinchDist = 0;
      if (this.pointers.size === 0) this.dragStart = null;
    };
    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
    });

    canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const rect = canvas.getBoundingClientRect();
        this.cam.zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY < 0 ? 1.12 : 0.89);
      },
      { passive: false },
    );

    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      this.deselect();
    });

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        this.deselect();
      } else if (ev.key.toLowerCase() === 'u') {
        this.undo();
      } else if (ev.key === 'Enter') {
        this.endTurn();
      }
    });
  }

  private deselect(): void {
    this.disarm();
    this.selected = null;
    this.hud.setSelected(null);
    this.refreshHighlights();
  }

  private pick(ev: MouseEvent | PointerEvent): number {
    const st = this.session?.state;
    if (!st) return -1;
    const rect = this.canvas.getBoundingClientRect();
    return this.renderer.pickHex(st, ev.clientX - rect.left, ev.clientY - rect.top);
  }

  private onClick(ev: MouseEvent | PointerEvent): void {
    const st = this.session?.state;
    if (!st || st.winner !== null) return;
    const i = this.pick(ev);
    if (i < 0) return;
    if (!this.session?.isMyTurn()) return;

    // Execute the armed build/recruit action on a highlighted hex.
    if (this.armed && this.highlights.build.has(i)) {
      const a = this.armed;
      this.disarm();
      if (a.kind === 'unit') this.runCommand({ t: 'recruit', at: i, unit: a.unit });
      else this.runCommand({ t: 'build', at: i, bld: a.bld });
      this.refreshHighlights();
      const cur = this.session?.state;
      if (cur) this.hud.refreshPanel(cur);
      return;
    }
    // Clicking outside the placement targets cancels the placement.
    if (this.armed) this.disarm();

    // Act with the selected unit first.
    if (this.selected !== null && this.selected !== i) {
      const src = st.hexes[this.selected];
      if (src.unit && src.owner === st.cur && !src.unit.moved) {
        const from = this.selected;
        if (this.highlights.capture.has(i)) {
          this.deselect();
          this.runCommand({ t: 'capture', from, to: i });
          return;
        }
        if (this.highlights.merge.has(i)) {
          this.deselect();
          this.runCommand({ t: 'merge', from, to: i });
          return;
        }
        if (this.highlights.chop.has(i)) {
          this.deselect();
          this.runCommand({ t: 'chop', from, to: i });
          return;
        }
        const dst = st.hexes[i];
        if (this.highlights.reach.has(i) && !dst.unit && !dst.bld) {
          this.deselect();
          this.runCommand({ t: 'move', from, to: i });
          return;
        }
      }
    }

    // Otherwise select a hex: own hexes open the province panel, foreign
    // player hexes open the diplomacy panel (war declaration).
    const hex = st.hexes[i];
    if (hex.owner === st.cur || (hex.owner >= 0 && st.dipOn)) {
      this.selected = i;
      this.hud.setSelected(i);
    } else {
      this.deselect();
      return;
    }
    this.refreshHighlights();
    this.hud.update(st, this.session?.myPlayer ?? null, this.hotseat());
    this.hud.refreshPanel(st);
  }
}

const app = new App();
void app;

function samePlacement(a: Placement | null, b: Placement | null): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'build' && b.kind === 'build') return a.bld === b.bld;
  if (a.kind === 'unit' && b.kind === 'unit') return a.unit === b.unit;
  return false;
}

// Read-only debug/testing hook (used by e2e checks and power users).
(window as unknown as { __antiyeah: unknown }).__antiyeah = {
  get app() {
    return app;
  },
  net: { RelayPool, roomChannel },
};
