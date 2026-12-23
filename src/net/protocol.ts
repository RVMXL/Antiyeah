import { BUILDING_ORDER, UNIT_ORDER } from '../core/constants';
import type { BuildingType, Command, GameState, Hex, UnitType } from '../core/types';

/** Compact JSON-safe wire format for the whole game state. */
export interface SerializedState {
  v: 1;
  w: number;
  h: number;
  cur: number;
  turn: number;
  rng: number;
  fog: boolean;
  winner: number | null;
  players: Array<{ name: string; color: number; kind: string; dead: boolean }>;
  /** province id -> coins */
  tr: Record<string, number>;
  nextProv: number;
  /** hexes as tuples: [terrain, tree, owner, prov, unit, moved, bld] */
  hx: number[][];
}

const BLD_IDX: Record<BuildingType, number> = { castle: 1, farm: 2, tower: 3, strong: 4 };
const IDX_BLD: Record<number, BuildingType> = { 1: 'castle', 2: 'farm', 3: 'tower', 4: 'strong' };

function unitIdx(t: UnitType): number {
  return UNIT_ORDER.indexOf(t) + 1;
}
function idxUnit(i: number): UnitType {
  return UNIT_ORDER[i - 1];
}

export function serializeState(state: GameState): SerializedState {
  const hx: number[][] = state.hexes.map((hex: Hex) => [
    hex.terrain === 'land' ? 1 : 0,
    hex.tree,
    hex.owner,
    hex.prov,
    hex.unit ? unitIdx(hex.unit.type) : 0,
    hex.unit && hex.unit.moved ? 1 : 0,
    hex.bld ? BLD_IDX[hex.bld] : 0,
  ]);
  const tr: Record<string, number> = {};
  for (const key of Object.keys(state.treasury)) tr[key] = state.treasury[Number(key)];
  return {
    v: 1,
    w: state.w,
    h: state.h,
    cur: state.cur,
    turn: state.turn,
    rng: state.rng,
    fog: state.fog,
    winner: state.winner,
    players: state.players.map((p) => ({ name: p.name, color: p.color, kind: p.kind, dead: p.dead })),
    tr,
    nextProv: state.nextProv,
    hx,
  };
}

export function deserializeState(s: SerializedState): GameState {
  const hexes: Hex[] = s.hx.map((row) => {
    const hex: Hex = {
      terrain: row[0] === 1 ? 'land' : 'water',
      tree: row[1] as 0 | 1 | 2,
      owner: row[2],
      prov: row[3],
      unit: row[4] > 0 ? { type: idxUnit(row[4]), moved: row[5] === 1 } : null,
      bld: row[6] > 0 ? IDX_BLD[row[6]] : null,
    };
    return hex;
  });
  const treasury: Record<number, number> = {};
  for (const key of Object.keys(s.tr)) treasury[Number(key)] = s.tr[key];
  return {
    w: s.w,
    h: s.h,
    hexes,
    players: s.players.map((p) => ({ name: p.name, color: p.color, kind: p.kind as 'local' | 'remote' | 'ai', dead: p.dead })),
    treasury,
    nextProv: s.nextProv,
    cur: s.cur,
    turn: s.turn,
    rng: s.rng,
    fog: s.fog,
    winner: s.winner,
    undo: [],
  };
}

export interface LobbySettings {
  players: number;
  /** AI seats among the players; the rest are for humans. */
  bots: number;
  size: 'small' | 'medium' | 'large';
  difficulty: 'easy' | 'normal' | 'hard';
  fog: boolean;
}

export type NetMsg =
  | { t: 'hello'; name: string }
  | { t: 'welcome'; seat: number; settings: LobbySettings; names: string[] }
  | { t: 'start'; s: SerializedState; names: string[] }
  | { t: 'state'; s: SerializedState }
  | { t: 'cmd'; c: Command; from: number }
  | { t: 'reject'; why: string };

/** Advertisement of an open public game inside the lobby room. */
export interface GameAd {
  id: string;
  name: string;
  seats: number;
  taken: number;
  players: number;
}
