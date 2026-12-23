export type UnitType = 'peasant' | 'spearman' | 'baron' | 'knight';
export type BuildingType = 'castle' | 'farm' | 'tower' | 'strong';
export type Terrain = 'water' | 'land';
/** 0 = none, 1 = palm (near water), 2 = pine (land). */
export type TreeKind = 0 | 1 | 2;
export type PlayerKind = 'local' | 'remote' | 'ai';

export interface Unit {
  type: UnitType;
  /** true when the unit already acted this turn (cannot move/merge/capture again). */
  moved: boolean;
}

export interface Hex {
  terrain: Terrain;
  tree: TreeKind;
  /** Owning player index, -1 for neutral / nobody. */
  owner: number;
  /** Province id (connected component of one owner's land). */
  prov: number;
  unit: Unit | null;
  bld: BuildingType | null;
}

export interface Player {
  name: string;
  /** Index into PLAYER_COLORS. */
  color: number;
  kind: PlayerKind;
  dead: boolean;
}

export interface GameState {
  w: number;
  h: number;
  hexes: Hex[];
  players: Player[];
  /** province id -> treasury coins */
  treasury: Record<number, number>;
  /** Monotonic counter used to assign fresh province ids. */
  nextProv: number;
  /** Player index whose turn it is. */
  cur: number;
  /** Number of completed full rounds. */
  turn: number;
  /** PRNG state for deterministic replays (tree growth). */
  rng: number;
  fog: boolean;
  winner: number | null;
  /** Diplomacy mode: relations between every pair of players. */
  dipOn: boolean;
  /** "a-b" (a<b) -> relation and cooldown turn (next change allowed at state.turn >= cd). */
  dip: Record<string, { rel: import('./constants').Relation; cd: number }>;
  /** Undo snapshots (JSON strings of the state without the undo stack). */
  undo: string[];
}

export type Command =
  | { t: 'move'; from: number; to: number }
  | { t: 'chop'; from: number; to: number }
  | { t: 'capture'; from: number; to: number }
  | { t: 'merge'; from: number; to: number }
  | { t: 'recruit'; at: number; unit: UnitType }
  | { t: 'build'; at: number; bld: 'farm' | 'tower' | 'strong' }
  | { t: 'dip'; act: 'war' | 'peace' | 'friend'; to: number }
  | { t: 'undo' }
  | { t: 'end' };
