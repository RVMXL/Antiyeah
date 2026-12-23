import { generateSkirmish, type SkirmishSettings } from '../core/mapgen';
import { applyCommand } from '../core/commands';
import { aiPlayTurn } from '../core/ai';
import { serializeState, deserializeState, type LobbySettings, type NetMsg, type GameAd } from './protocol';
import { LanTransport, TrysteroTransport, type Transport } from './transport';
import { joinRoom } from 'trystero';
import type { Command, GameState, PlayerKind } from '../core/types';

export interface SessionListener {
  onStateChange(): void;
  onToast(text: string): void;
  onLobbyChange(): void;
  onConnected(): void;
  onGameOver(): void;
}

export type SessionMode = 'local' | 'host' | 'client';

/** Base class: holds the state and drives AI seats with a small delay. */
export abstract class BaseSession {
  state: GameState | null = null;
  myPlayer: number | null = null;
  abstract mode: SessionMode;
  listener: SessionListener | null = null;
  protected aiTimer: number | null = null;
  protected busy = false;

  isMyTurn(): boolean {
    if (!this.state) return false;
    if (this.state.winner !== null) return false;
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

  /** Kick the AI loop for seats controlled by the AI. */
  protected scheduleAi(seatCheck: (seat: number) => boolean, difficulty: 'easy' | 'normal' | 'hard'): void {
    if (this.aiTimer !== null) return;
    const tick = (): void => {
      this.aiTimer = null;
      const st = this.state;
      if (!st || st.winner !== null) return;
      if (!seatCheck(st.cur)) return;
      const cur = st.cur;
      const cmds = aiPlayTurn(st, cur, difficulty);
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
    const names = defaultNames(settings.players);
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].name = i === 0 ? names[0] : names[i];
      state.players[i].kind = i === 0 ? 'local' : 'ai';
    }
    this.state = state;
    this.myPlayer = 0;
  }

  sendCommand(cmd: Command): void {
    if (!this.isMyTurn()) {
      this.listener?.onToast('notYourTurn');
      return;
    }
    const ok = this.applyLocal(cmd);
    if (ok && cmd.t === 'end') this.stopAi();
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
  seats: Array<string | null> = []; // peerId per seat (null = AI)
  /** Seats reserved for bots: joining humans never take them. */
  botSeats: boolean[] = [];
  names: string[] = [];
  connected = false;
  started = false;
  roomId = '';

  constructor(mode: 'host' | 'client', settings: LobbySettings, listener: SessionListener) {
    super();
    this.mode = mode;
    this.settings = settings;
    this.listener = listener;
    this.seats = new Array<string | null>(settings.players).fill(null);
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
  }

  private handleLeave(peerId: string, isHost: boolean): void {
    if (isHost) {
      const seat = this.seats.indexOf(peerId);
      if (seat >= 0) {
        this.seats[seat] = null;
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
    switch (msg.t) {
      case 'hello': {
        let seat = this.seats.indexOf(from);
        if (seat < 0) {
          seat = this.seats.findIndex((s, i) => s === null && !this.botSeats[i]);
          if (seat < 0) {
            this.transport?.send({ t: 'reject', why: 'roomFull' }, from);
            return;
          }
          this.seats[seat] = from;
          this.names[seat] = msg.name.slice(0, 24) || `P${seat + 1}`;
        }
        this.transport?.send(
          { t: 'welcome', seat, settings: this.settings, names: this.names },
          from,
        );
        if (this.started && this.state) {
          this.state.players[seat].kind = 'remote';
          this.transport?.send({ t: 'start', s: serializeState(this.state), names: this.names }, from);
          this.transport?.send({ t: 'state', s: serializeState(this.state) }, from);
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
        this.connected = true;
        this.listener?.onLobbyChange();
        this.listener?.onConnected();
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
    };
    const state = generateSkirmish(settings);
    for (let i = 0; i < state.players.length; i++) {
      let kind: PlayerKind = 'ai';
      if (i === 0) kind = 'local';
      else if (this.seats[i] !== null) kind = 'remote';
      state.players[i].kind = kind;
      state.players[i].name = this.botSeats[i] && this.seats[i] === null ? `Bot ${i + 1}` : this.names[i];
    }
    this.state = state;
    this.myPlayer = 0;
    this.started = true;
    this.broadcast({ t: 'start', s: serializeState(state), names: this.names });
    this.listener?.onStateChange();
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private room: any = null;
  private ads = new Map<string, GameAd>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sendAd: any = null;
  private myAd: GameAd | null = null;
  onUpdate: (() => void) | null = null;

  constructor(onUpdate?: () => void) {
    this.onUpdate = onUpdate ?? null;
    const room = joinRoom({ appId: 'antiyeah-mp-v1' }, 'lobby');
    this.room = room;
    const adAction = room.makeAction<string>('adv');
    this.sendAd = adAction.send;
    adAction.onMessage((data, ctx) => {
      try {
        const ad = (typeof data === 'string' ? JSON.parse(data) : data) as GameAd;
        if (ad && typeof ad.id === 'string') {
          this.ads.set(ctx.peerId, ad);
          this.onUpdate?.();
        }
      } catch {
        /* ignore */
      }
    });
    room.onPeerJoin(() => {
      if (this.myAd) void this.sendAd?.(JSON.stringify(this.myAd));
      this.onUpdate?.();
    });
    room.onPeerLeave((ctx) => {
      this.ads.delete(ctx.peerId);
      this.onUpdate?.();
    });
  }

  advertise(ad: GameAd): void {
    this.myAd = ad;
    void this.sendAd?.(JSON.stringify(ad));
  }

  list(): GameAd[] {
    return [...this.ads.values()];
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

export type { GameAd };

/** Open a LAN session pair (host or joiner) using manual SDP exchange. */
export function createTrysteroTransport(roomId: string, onError?: (e: unknown) => void): TrysteroTransport {
  return new TrysteroTransport(roomId, onError);
}
