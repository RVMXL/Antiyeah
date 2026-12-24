import { generateSkirmish, type SkirmishSettings } from '../core/mapgen';
import { applyCommand } from '../core/commands';
import { aiAcceptsDip, aiDipActions, aiPlayTurn, DEFAULT_PERSONA, personaTable, type BotPersona } from '../core/ai';
import { DIP_COOLDOWN, PLAYER_COLORS } from '../core/constants';
import { relationBetween, setRelation } from '../core/rules';
import { serializeState, deserializeState, type LobbySettings, type NetMsg, type GameAd } from './protocol';
import { WSTransport, type Transport } from './transport';
import { RelayPool, roomChannel } from './nostr';
import type { Command, GameState, PlayerKind } from '../core/types';

export interface SessionListener {
  onStateChange(): void;
  onToast(text: string): void;
  onLobbyChange(): void;
  onConnected(): void;
  onGameOver(): void;
  /** The set of pending diplomacy proposals aimed at humans changed. */
  onDipOffersChanged(): void;
}

export type SessionMode = 'local' | 'host' | 'client';

/** A diplomacy proposal (peace / alliance) waiting for a human's answer. */
export interface DipOffer {
  id: number;
  from: number;
  to: number;
  act: 'peace' | 'friend';
}

/** Base class: holds the state and drives AI seats with a small delay. */
export abstract class BaseSession {
  state: GameState | null = null;
  myPlayer: number | null = null;
  abstract mode: SessionMode;
  listener: SessionListener | null = null;
  protected aiTimer: number | null = null;
  protected busy = false;
  /** Per-seat bot personalities; filled when the map is generated. */
  protected botPersonas: BotPersona[] = [];
  /** Proposals waiting for a human answer; they stay until answered or stale. */
  dipOffers: DipOffer[] = [];
  private dipOfferSeq = 0;

  /** Queue an incoming proposal for a human seat and notify the UI. */
  protected pushDipOffer(from: number, to: number, act: 'peace' | 'friend'): void {
    this.dipOffers.push({ id: ++this.dipOfferSeq, from, to, act });
    this.listener?.onDipOffersChanged();
  }

  /** The human answered a queued proposal: apply or relay it. */
  answerDipOffer(id: number, accept: boolean): void {
    const at = this.dipOffers.findIndex((o) => o.id === id);
    if (at < 0) return;
    const offer = this.dipOffers[at] as DipOffer;
    this.dipOffers.splice(at, 1);
    if (this.mode === 'client') {
      // The host holds the authority; the answer travels back to them.
      this.relayDipAnswer(offer, accept);
    } else {
      this.resolveAiDipOffer(offer.from, offer.to, offer.act, accept);
    }
    this.listener?.onDipOffersChanged();
    this.listener?.onStateChange();
  }

  /** Client sessions override this to ship the answer to the host. */
  protected relayDipAnswer(offer: DipOffer, accept: boolean): void {
    void offer;
    void accept;
  }

  /** Drop proposals that can no longer be answered (game over, dead or stale side). */
  pruneDipOffers(): void {
    const st = this.state;
    if (!st) return;
    const alive = (p: number): boolean => Boolean(st.players[p]) && !st.players[p].dead;
    const fits = (o: DipOffer): boolean =>
      st.winner === null && alive(o.from) && alive(o.to) &&
      (o.act === 'peace' ? relationBetween(st, o.from, o.to) === 'enemy' : relationBetween(st, o.from, o.to) === 'neutral');
    const before = this.dipOffers.length;
    this.dipOffers = this.dipOffers.filter(fits);
    if (this.dipOffers.length !== before) this.listener?.onDipOffersChanged();
  }

  isMyTurn(): boolean {
    if (!this.state) return false;
    if (this.state.winner !== null) return false;
    if (this.mode === 'local') {
      // Hot seat: several humans share one device; whoever's seat it is
      // may act now.
      return this.state.players[this.state.cur]?.kind === 'local';
    }
    if (this.myPlayer === null) return false;
    return this.state.cur === this.myPlayer;
  }

  canUndo(): boolean {
    return this.isMyTurn() && (this.state?.undo.length ?? 0) > 0;
  }

  abstract sendCommand(cmd: Command): void;

  /** Apply a validated command locally. */
  protected applyLocal(cmd: Command, pushUndo = true): boolean {
    if (!this.state) return false;
    const res = applyCommand(this.state, cmd, { noUndo: !pushUndo });
    if (!res.ok && cmd.t !== 'end') {
      this.listener?.onToast(res.err ?? 'error');
    }
    return res.ok;
  }

  /**
   * One random personality per AI seat, derived deterministically from the
   * generated map so a rematch deals a fresh but reproducible mix.
   */
  protected rollBotPersonas(state: GameState): void {
    const aiSeats: number[] = [];
    state.players.forEach((p, i) => {
      if (p.kind === 'ai') aiSeats.push(i);
    });
    this.botPersonas = personaTable(state.rng, state.players.length, aiSeats);
  }

  /** Kick the AI loop for seats controlled by the AI. */
  protected scheduleAi(seatCheck: (seat: number) => boolean, difficulty: 'easy' | 'normal' | 'hard'): void {
    if (this.aiTimer !== null) return;
    const tick = (): void => {
      this.aiTimer = null;
      const st = this.state;
      if (!st || st.winner !== null) return;
      if (!seatCheck(st.cur)) return;
      const cur = st.cur;
      // Turn-start diplomacy: wars, peace and friendship proposals.
      const persona = this.botPersonas[cur] ?? DEFAULT_PERSONA;
      for (const a of aiDipActions(st, cur, difficulty, persona)) {
        if (a.cmd) {
          this.applyAiCommand(a.cmd, cur);
          this.listener?.onStateChange();
        } else if (a.offer) {
          this.handleAiDipOffer(cur, a.offer.to, a.offer.act);
        }
      }
      const cmds = aiPlayTurn(st, cur, difficulty, persona);
      let i = 0;
      const step = (): void => {
        const s = this.state;
        if (!s || s.cur !== cur || i >= cmds.length) {
          this.aiTimer = window.setTimeout(tick, 250);
          return;
        }
        const cmd = cmds[i++];
        this.applyAiCommand(cmd, cur);
        this.listener?.onStateChange();
        this.aiTimer = window.setTimeout(step, 160);
      };
      this.aiTimer = window.setTimeout(step, 350);
    };
    this.aiTimer = window.setTimeout(tick, 300);
  }

  /** Route an AI proposal to a human player: a queued offer or a net relay. */
  protected handleAiDipOffer(from: number, to: number, act: 'peace' | 'friend'): void {
    if (!this.state) return;
    if (this.state.players[to].kind === 'local') {
      this.pushDipOffer(from, to, act);
    } else {
      this.sendDipOfferToSeat(from, to, act, () => {
        /* the answer arrives as a dipResp message */
      });
    }
  }

  /** Overridden by NetSession: local sessions resolve immediately. */
  protected sendDipOfferToSeat(
    from: number,
    to: number,
    act: 'peace' | 'friend',
    respond: (accept: boolean) => void,
  ): void {
    void from;
    void to;
    void act;
    void respond;
  }

  /** Apply the answer to a pending proposal (host authority). */
  protected resolveAiDipOffer(from: number, to: number, act: 'peace' | 'friend', accept: boolean): void {
    const st = this.state;
    if (!st || !st.dipOn) return;
    if (accept) {
      const rel = relationBetween(st, from, to);
      if (act === 'peace' && rel === 'enemy') setRelation(st, from, to, 'neutral');
      if (act === 'friend' && rel === 'neutral') setRelation(st, from, to, 'friend');
    } else {
      const key = from < to ? `${from}-${to}` : `${to}-${from}`;
      if (st.dip[key]) st.dip[key].cd = st.turn + DIP_COOLDOWN;
    }
    this.listener?.onStateChange();
  }

  protected applyAiCommand(cmd: Command, seat: number): void {
    if (!this.state) return;
    if (this.state.cur !== seat) return;
    const res = applyCommand(this.state, cmd, { noUndo: true });
    if (!res.ok) {
      // Invalid AI plan (e.g. stale target) — skip silently, except end turn
      // which must always succeed.
      if (cmd.t === 'end') applyCommand(this.state, { t: 'end' }, { noUndo: true });
      return;
    }
  }

  protected stopAi(): void {
    if (this.aiTimer !== null) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
    this.busy = false;
  }

  leave(): void {
    this.stopAi();
  }
}

/** Offline skirmish vs AI. */
export class LocalSession extends BaseSession {
  mode: SessionMode = 'local';
  readonly settings: SkirmishSettings;

  constructor(settings: SkirmishSettings) {
    super();
    this.settings = settings;
    const state = generateSkirmish(settings);
    this.rollBotPersonas(state);
    const humans = Math.max(1, Math.min(settings.humans ?? 1, settings.players));
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].name = i < humans ? `Player ${i + 1}` : `Bot ${i + 1}`;
    }
    this.state = state;
    this.myPlayer = 0;
  }

  sendCommand(cmd: Command): void {
    if (!this.isMyTurn()) {
      this.listener?.onToast('notYourTurn');
      return;
    }
    if (cmd.t === 'dip' && cmd.act !== 'war') {
      // Proposals to a bot need the bot's consent (original diplomacy flow).
      const target = this.state?.players[cmd.to];
      if (target && target.kind === 'ai' && this.state) {
        if (!aiAcceptsDip(this.state, cmd.to, this.myPlayer ?? 0, cmd.act, this.botPersonas[cmd.to] ?? DEFAULT_PERSONA)) {
          this.listener?.onToast('offerRejected');
          return;
        }
      }
    }
    const ok = this.applyLocal(cmd);
    if (ok && cmd.t === 'end') this.stopAi();
    // Hot seat: follow the current seat so fog/highlights match whose turn
    // it is now.
    if (this.state && this.state.players[this.state.cur]?.kind === 'local') {
      this.myPlayer = this.state.cur;
    }
    this.listener?.onStateChange();
    if (this.state?.winner !== null && this.state?.winner !== undefined && cmd.t !== 'undo') {
      this.listener?.onGameOver();
      return;
    }
    this.scheduleAi((seat) => this.state?.players[seat]?.kind === 'ai', this.settings.difficulty);
  }

  leave(): void {
    super.leave();
  }
}

function defaultNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `P${i + 1}`);
}

/**
 * Multiplayer session. Host mode: authoritative, validates commands, runs AI
 * seats. Client mode: sends commands to the host, applies broadcasts.
 */
export class NetSession extends BaseSession {
  mode: SessionMode;
  transport: Transport | null = null;
  lobby: LobbyRoom | null = null;
  settings: LobbySettings;
  seats: Array<string | null> = []; // peerId per seat (null = open / AI)
  /** Seats reserved for bots: joining humans never take them. */
  botSeats: boolean[] = [];
  names: string[] = [];
  /** Chosen palette index per seat (-1 = not chosen yet). */
  seatColors: number[] = [];
  /** Persistent identity token per seat: lets a disconnected player return. */
  seatTokens: Array<string | null> = [];
  /** Pending diplomacy proposals: target seat -> offer. */
  pendingDip = new Map<number, { act: 'peace' | 'friend'; from: number }>();
  connected = false;
  /** Set when the welcome came back — hello retries stop on this. */
  welcomed = false;
  started = false;
  roomId = '';
  myToken = '';
  myColor = -1;

  constructor(mode: 'host' | 'client', settings: LobbySettings, listener: SessionListener) {
    super();
    this.mode = mode;
    this.settings = settings;
    this.listener = listener;
    this.seats = new Array<string | null>(settings.players).fill(null);
    this.seatColors = new Array<number>(settings.players).fill(-1);
    this.seatTokens = new Array<string | null>(settings.players).fill(null);
    if (mode === 'host') {
      // The host owns seat 0; joiners are seated after it.
      this.seats[0] = 'host';
    }
    this.names = defaultNames(settings.players);
    const bots = Math.max(0, Math.min(settings.bots ?? 0, settings.players - 1));
    this.botSeats = new Array<boolean>(settings.players).fill(false);
    for (let i = settings.players - bots; i < settings.players; i++) this.botSeats[i] = true;
  }

  /* ---------------- transport wiring ---------------- */

  attachGameTransport(transport: Transport, isHost: boolean): void {
    this.transport = transport;
    transport.onMessage((msg, from) => this.handleMessage(msg, from));
    transport.onPeerJoin((peerId) => {
      if (isHost) {
        // Wait for hello to assign a seat.
        void peerId;
      } else {
        this.connected = true;
        this.listener?.onConnected();
      }
    });
    transport.onPeerLeave((peerId) => this.handleLeave(peerId, isHost));
    this.stopHeartbeat();
    if (!isHost) {
      // Relay events carry no disconnect: the host watches this heartbeat
      // and returns a silent seat to AI.
      this.heartbeat = setInterval(() => transport.send({ t: 'ping' }), 10000) as unknown as number;
    }
  }

  private heartbeat: number | null = null;

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  /** Host: remember who is alive; a silent seat is a left seat. */
  private lastSeen = new Map<string, number>();
  private presenceWatch: number | null = null;

  private startPresenceWatch(): void {
    if (this.presenceWatch !== null) return;
    this.lastSeen.clear();
    this.presenceWatch = setInterval(() => {
      const now = Date.now();
      for (let i = 0; i < this.seats.length; i++) {
        const peer = this.seats[i];
        if (!peer || this.seats[i] === 'host') continue;
        const seen = this.lastSeen.get(peer) ?? 0;
        if (seen > 0 && now - seen > 35000) this.handleLeave(peer, true);
      }
    }, 10000) as unknown as number;
  }

  private stopPresenceWatch(): void {
    if (this.presenceWatch !== null) {
      window.clearInterval(this.presenceWatch);
      this.presenceWatch = null;
    }
    this.lastSeen.clear();
  }

  private handleLeave(peerId: string, isHost: boolean): void {
    if (isHost) {
      const seat = this.seats.indexOf(peerId);
      if (seat >= 0) {
        this.seats[seat] = null;
        this.pendingDip.delete(seat);
        this.names[seat] = defaultNames(this.settings.players)[seat];
        if (this.started && this.state) {
          this.state.players[seat].kind = 'ai';
          this.listener?.onToast('disconnected');
          this.broadcast({
            t: 'state',
            s: serializeState(this.state),
          });
          this.scheduleAi(
            (s) => this.state?.players[s]?.kind === 'ai' && this.seats[s] === null,
            this.settings.difficulty,
          );
        }
        this.listener?.onLobbyChange();
      }
    } else {
      this.connected = false;
      this.transport = null;
      this.listener?.onToast('hostLeft');
      this.stopAi();
      this.listener?.onLobbyChange();
    }
  }

  private handleMessage(msg: NetMsg, from: string): void {
    if (this.mode === 'host') {
      this.handleHostMessage(msg, from);
    } else {
      this.handleClientMessage(msg, from);
    }
  }

  private handleHostMessage(msg: NetMsg, from: string): void {
    this.lastSeen.set(from, Date.now());
    if (msg.t === 'ping') return;
    switch (msg.t) {
      case 'hello': {
        // A returning player with a known token keeps their seat and side —
        // even in the middle of a running game.
        let seat = msg.token ? this.seatTokens.indexOf(msg.token) : -1;
        if (seat < 0) {
          seat = this.seats.indexOf(from);
          if (seat < 0) {
            seat = this.seats.findIndex((s, i) => s === null && !this.botSeats[i]);
            if (seat < 0) {
              // No free human seat: a reserve bot may be displaced by a real player.
              seat = this.seats.findIndex((s) => s === null);
            }
            if (seat < 0) {
              this.transport?.send({ t: 'reject', why: 'roomFull' }, from);
              return;
            }
            this.seatTokens[seat] = msg.token || null;
          }
        }
        this.seats[seat] = from;
        this.names[seat] = msg.name.slice(0, 24) || `P${seat + 1}`;
        this.startPresenceWatch();
        // Grant the preferred color when free, otherwise the first free one.
        if (!this.grantColor(seat, msg.color)) {
          const taken = new Set<number>(this.seatColors.filter((c, i) => i !== seat && c >= 0));
          let c = 0;
          while (c < PLAYER_COLORS.length && taken.has(c)) c++;
          this.seatColors[seat] = c % PLAYER_COLORS.length;
        }
        this.transport?.send(
          { t: 'welcome', seat, settings: this.settings, names: this.names, colors: this.seatColors, tokens: [] },
          from,
        );
        // Everyone sees the refreshed roster (names + colors), not only the
        // player who just joined.
        this.broadcast({ t: 'names', names: this.names, colors: this.seatColors });
        if (this.started && this.state) {
          // The seat was played by AI while away: hand it back.
          this.state.players[seat].kind = 'remote';
          this.transport?.send({ t: 'start', s: serializeState(this.state), names: this.names }, from);
          this.broadcast({ t: 'state', s: serializeState(this.state) });
        }
        this.listener?.onLobbyChange();
        break;
      }
      case 'cmd': {
        if (!this.started || !this.state) return;
        const seat = this.seats.indexOf(from);
        if (seat < 0) return;
        this.applyRemoteCommand(msg.c, seat);
        break;
      }
      case 'bye': {
        // Relay joiners carry no disconnect signal — an explicit goodbye frees
        // the seat (and returns it to AI if the game already started).
        this.handleLeave(from, true);
        break;
      }
      case 'color': {
        // Host authority: a joiner asks for a lobby color.
        const seat = this.seats.indexOf(from);
        if (seat < 0 || msg.c < 0 || msg.c >= PLAYER_COLORS.length) return;
        if (!this.grantColor(seat, msg.c)) {
          this.transport?.send({ t: 'colorTaken', c: msg.c }, from);
          return;
        }
        this.broadcast({ t: 'names', names: this.names, colors: this.seatColors });
        this.listener?.onLobbyChange();
        break;
      }
      case 'dipResp': {
        if (!this.started || !this.state) return;
        const seat = this.seats.indexOf(from);
        if (seat < 0) return;
        const pending = this.pendingDip.get(seat);
        if (!pending || pending.act !== msg.act || pending.from !== msg.from) return;
        this.pendingDip.delete(seat);
        // The resolveAiDipOffer override broadcasts the updated state.
        this.resolveAiDipOffer(pending.from, seat, pending.act, msg.accept);
        break;
      }
      default:
        break;
    }
  }

  private handleClientMessage(msg: NetMsg, from: string): void {
    switch (msg.t) {
      case 'welcome': {
        this.myPlayer = msg.seat;
        this.settings = msg.settings;
        this.names = msg.names;
        this.seatColors = msg.colors;
        this.myColor = msg.colors[msg.seat] ?? -1;
        this.connected = true;
        this.welcomed = true;
        this.listener?.onLobbyChange();
        this.listener?.onConnected();
        break;
      }
      case 'names': {
        this.names = msg.names;
        this.seatColors = msg.colors;
        if (this.myPlayer !== null) this.myColor = msg.colors[this.myPlayer] ?? -1;
        this.listener?.onLobbyChange();
        break;
      }
      case 'colorTaken': {
        this.listener?.onToast('colorTaken');
        break;
      }
      case 'start': {
        this.state = deserializeState(msg.s);
        this.names = msg.names;
        this.started = true;
        this.stopAi();
        this.listener?.onStateChange();
        this.listener?.onConnected();
        break;
      }
      case 'state': {
        this.state = deserializeState(msg.s);
        this.listener?.onStateChange();
        break;
      }
      case 'cmd': {
        if (!this.state) return;
        this.applyLocal(msg.c, msg.c.t !== 'undo');
        if (msg.c.t === 'undo') {
          // Full-state resync comes separately from the host.
        }
        this.listener?.onStateChange();
        if (this.state.winner !== null) this.listener?.onGameOver();
        break;
      }
      case 'dipOffer': {
        // The host relays a proposal to this human seat; it queues in the
        // diplomacy panel and the answer travels back as a dipResp.
        this.pushDipOffer(msg.from, this.myPlayer ?? -1, msg.act);
        break;
      }
      case 'reject': {
        this.listener?.onToast(msg.why);
        break;
      }
      default:
        break;
    }
  }

  /* ---------------- host authority ---------------- */

  private applyRemoteCommand(cmd: Command, seat: number): void {
    if (!this.state) return;
    if (this.state.winner !== null && cmd.t !== 'undo') return;
    // Diplomacy proposals aimed at a human need the target's consent; ones
    // aimed at a bot need the bot's approval (original flow).
    if (cmd.t === 'dip' && (cmd.act === 'peace' || cmd.act === 'friend')) {
      const target = this.state.players[cmd.to];
      if (!target || target.dead) {
        this.transport?.send({ t: 'reject', why: 'invalid' }, this.seats[seat] ?? '');
        return;
      }
      if (target.kind !== 'ai') {
        if (this.pendingDip.has(cmd.to)) {
          this.transport?.send({ t: 'reject', why: 'offerPending' }, this.seats[seat] ?? '');
          return;
        }
        this.pendingDip.set(cmd.to, { act: cmd.act, from: seat });
        const peer = this.seats[cmd.to];
        if (peer) this.transport?.send({ t: 'dipOffer', act: cmd.act, from: seat }, peer);
        return;
      }
      if (!aiAcceptsDip(this.state, cmd.to, seat, cmd.act, this.botPersonas[cmd.to] ?? DEFAULT_PERSONA)) {
        this.transport?.send({ t: 'reject', why: 'offerRejected' }, this.seats[seat] ?? '');
        return;
      }
    }
    if (cmd.t === 'end' || cmd.t === 'undo' || this.isSeatTurn(seat)) {
      const ok = this.applyLocal(cmd, cmd.t !== 'undo');
      if (ok) {
        this.broadcast({ t: 'cmd', c: cmd, from: seat });
        this.listener?.onStateChange();
        if (this.state.winner !== null) {
          this.broadcast({ t: 'state', s: serializeState(this.state) });
          this.listener?.onGameOver();
          return;
        }
        if (cmd.t === 'undo') {
          // Undo reverts N commands: resync everyone with the full state.
          this.broadcast({ t: 'state', s: serializeState(this.state) });
          return;
        }
        this.scheduleAi(
          (s) => this.state?.players[s]?.kind === 'ai' && this.seats[s] === null,
          this.settings.difficulty,
        );
      } else {
        this.transport?.send({ t: 'reject', why: 'invalid' });
      }
    }
  }

  private isSeatTurn(seat: number): boolean {
    return this.state?.cur === seat;
  }

  broadcast(msg: NetMsg): void {
    this.transport?.send(msg);
  }

  /* ---------------- lobby / lifecycle ---------------- */

  startGame(): void {
    if (this.mode !== 'host' || !this.transport) return;
    const settings: SkirmishSettings = {
      players: this.settings.players,
      size: this.settings.size,
      difficulty: this.settings.difficulty,
      fog: this.settings.fog,
      dip: this.settings.dip,
    };
    const state = generateSkirmish(settings);
    this.rollBotPersonas(state);
    // Humans keep the color they picked in the lobby; bots and unfilled
    // human seats take distinct colors from the rest of the palette.
    const used = new Set<number>();
    for (let i = 0; i < state.players.length; i++) {
      if (this.seats[i] !== null && this.seatColors[i] >= 0) used.add(this.seatColors[i]);
    }
    let next = 0;
    for (let i = 0; i < state.players.length; i++) {
      let kind: PlayerKind = 'ai';
      if (i === 0) kind = 'local';
      else if (this.seats[i] !== null) kind = 'remote';
      state.players[i].kind = kind;
      if (this.seats[i] !== null && this.seatColors[i] >= 0) {
        state.players[i].color = this.seatColors[i];
      } else {
        while (used.has(next) && next < PLAYER_COLORS.length) next++;
        state.players[i].color = next % PLAYER_COLORS.length;
        used.add(state.players[i].color);
      }
      state.players[i].name = this.botSeats[i] && this.seats[i] === null ? `Bot ${i + 1}` : this.names[i];
    }
    this.state = state;
    this.myPlayer = 0;
    this.started = true;
    this.broadcast({ t: 'start', s: serializeState(state), names: this.names });
    this.listener?.onStateChange();
  }

  /** Host authority: after an answer is applied, resync every seat. */
  protected resolveAiDipOffer(
    from: number,
    to: number,
    act: 'peace' | 'friend',
    accept: boolean,
  ): void {
    super.resolveAiDipOffer(from, to, act, accept);
    if (this.started && this.state) this.broadcast({ t: 'state', s: serializeState(this.state) });
  }

  /** Ship a queued proposal's answer back to the host. */
  protected relayDipAnswer(offer: DipOffer, accept: boolean): void {
    this.transport?.send({ t: 'dipResp', act: offer.act, from: offer.from, to: offer.to, accept });
  }

  /** Relay an AI proposal to a remote human seat and wait for the answer. */
  protected sendDipOfferToSeat(
    from: number,
    to: number,
    act: 'peace' | 'friend',
    respond: (accept: boolean) => void,
  ): void {
    const peer = this.seats[to];
    if (!peer || this.pendingDip.has(to)) {
      respond(false);
      return;
    }
    void respond; // the answer arrives as a dipResp message
    this.pendingDip.set(to, { act, from });
    this.transport?.send({ t: 'dipOffer', act, from }, peer);
  }

  /**
   * Host-side color grant: succeeds only when the color is not held by
   * another occupied seat. Returns false and leaves the state untouched
   * when the color is already taken.
   */
  private grantColor(seat: number, color: number): boolean {
    if (color < 0 || color >= PLAYER_COLORS.length) return false;
    for (let i = 0; i < this.seatColors.length; i++) {
      if (i !== seat && this.seatColors[i] === color && this.seats[i] !== null) return false;
    }
    this.seatColors[seat] = color;
    if (this.myPlayer === seat) this.myColor = color;
    return true;
  }

  /** Client: ask the host to switch my lobby color (R.E.P.O.-style pick). */
  requestColor(color: number): void {
    this.transport?.send({ t: 'color', c: color });
  }

  /** Host: switch my own lobby color and tell everyone. */
  setMyColor(color: number): void {
    if (this.mode !== 'host') return;
    if (!this.grantColor(this.myPlayer ?? 0, color)) {
      this.listener?.onToast('colorTaken');
      return;
    }
    this.broadcast({ t: 'names', names: this.names, colors: this.seatColors });
    this.listener?.onLobbyChange();
  }

  sendCommand(cmd: Command): void {
    if (!this.state || this.state.winner !== null) return;
    if (this.mode === 'host') {
      if (!this.isMyTurn()) {
        this.listener?.onToast('notYourTurn');
        return;
      }
      this.applyRemoteCommand(cmd, 0);
    } else {
      this.transport?.send({ t: 'cmd', c: cmd, from: this.myPlayer ?? -1 });
    }
  }

  leave(): void {
    super.leave();
    this.stopHeartbeat();
    this.stopPresenceWatch();
    this.transport?.leave();
    this.transport = null;
    this.leaveLobby();
  }

  leaveLobby(): void {
    this.lobby?.leave();
    this.lobby = null;
  }
}

/* ------------------------------------------------------------------ */
/* Lobby room: advertises open public games over a well-known room.    */
/* ------------------------------------------------------------------ */

export class LobbyRoom {
  private pool = new RelayPool();
  private ads = new Map<string, { ad: GameAd; seen: number }>();
  private myAd: GameAd | null = null;
  private timer: number | null = null;
  private update: () => void;

  constructor(onUpdate?: () => void) {
    this.update = onUpdate ?? (() => {});
    this.pool.useChannel(roomChannel('antiyeah-mp-v1', 'lobby'));
    this.pool.onEvent.add((payload) => {
      try {
        const m = JSON.parse(payload) as { t?: string; ad?: GameAd };
        if (m.t !== 'ad' || !m.ad || typeof m.ad.id !== 'string') return;
        this.ads.set(m.ad.id, { ad: m.ad, seen: Date.now() });
        this.update();
      } catch {
        /* ignore malformed */
      }
    });
    // Re-announce periodically and expire stale ads: the seeker may open the
    // list long after the host advertised, and a host that closed its tab
    // must not stay in the list forever.
    this.timer = window.setInterval(() => {
      const now = Date.now();
      for (const [id, entry] of [...this.ads]) {
        if (now - entry.seen > 45000) this.ads.delete(id);
      }
      if (this.myAd) this.pool.publish(JSON.stringify({ t: 'ad', ad: this.myAd }));
      this.update();
    }, 15000);
  }

  advertise(ad: GameAd): void {
    this.myAd = ad;
    this.pool.publish(JSON.stringify({ t: 'ad', ad }));
  }

  list(): GameAd[] {
    return [...this.ads.values()].map((e) => e.ad);
  }

  relayState(): { open: number; total: number } {
    return this.pool.relayCount();
  }

  leave(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.pool.leave();
  }
}

export type { GameAd };
