import type { BuildingType, UnitType } from './types';

export interface UnitStats {
  power: number;
  defense: number;
  cost: number;
  upkeep: number;
}

/**
 * Canonical unit table (power / defense / price / upkeep).
 *  1. Peasant  1 / 1 / 10 / -2
 *  2. Spearman 2 / 2 / 20 / -6
 *  3. Baron    3 / 3 / 30 / -18
 *  4. Knight   4 / 3 / 40 / -36
 */
export const UNIT_STATS: Record<UnitType, UnitStats> = {
  peasant: { power: 1, defense: 1, cost: 10, upkeep: -2 },
  spearman: { power: 2, defense: 2, cost: 20, upkeep: -6 },
  baron: { power: 3, defense: 3, cost: 30, upkeep: -18 },
  knight: { power: 4, defense: 3, cost: 40, upkeep: -36 },
};

export const UNIT_ORDER: UnitType[] = ['peasant', 'spearman', 'baron', 'knight'];

export interface BuildingStats {
  cost: number;
  defense: number;
  /** Positive income, negative upkeep. */
  income: number;
  sight: number;
}

/**
 * Building table. Farm price is dynamic: 12 + 2 * N (N = farms already
 * present in the province), so its static cost here is unused.
 */
export const BUILDING_STATS: Record<BuildingType, BuildingStats> = {
  castle: { cost: 0, defense: 1, income: 0, sight: 4 },
  farm: { cost: 12, defense: 0, income: 4, sight: 1 },
  tower: { cost: 15, defense: 2, income: -1, sight: 3 },
  strong: { cost: 35, defense: 3, income: -6, sight: 5 },
};

export const BUILDING_ORDER: Array<'farm' | 'tower' | 'strong'> = ['farm', 'tower', 'strong'];

export const FARM_BASE_COST = 12;
export const FARM_COST_GROWTH = 2;

/** Every province starts (and every player begins) with this treasury. */
export const START_MONEY = 10;

/** Movement / attack range inside own province. */
export const MOVE_RANGE = 4;

/** Two units may merge when the sum of their costs fits into this budget. */
export const MERGE_COST_MAX = 40;

/** Coins gained when a unit chops a tree. */
export const TREE_CHOP_COIN = 3;

/** Sight radius of a unit under fog of war. */
export const UNIT_SIGHT = 1;

/** Merged unit type by resulting total cost. */
export const COST_TO_UNIT: Record<number, UnitType> = {
  10: 'peasant',
  20: 'spearman',
  30: 'baron',
  40: 'knight',
};

/**
 * Player palette, mirrors the classic Antiyoy colors (the original supports
 * ten playable colors; neutral gray is separate).
 */
export const PLAYER_COLORS: Array<{ base: string; dark: string; light: string }> = [
  { base: '#c62828', dark: '#8e1d1c', light: '#ef5350' }, // red
  { base: '#1565c0', dark: '#0e3f78', light: '#42a5f5' }, // blue
  { base: '#2e7d32', dark: '#1b4d1e', light: '#66bb6a' }, // green
  { base: '#f9a825', dark: '#a06f00', light: '#ffd54f' }, // yellow
  { base: '#00838f', dark: '#004c53', light: '#26c6da' }, // cyan
  { base: '#6a1b9a', dark: '#3d1057', light: '#ab47bc' }, // purple
  { base: '#e65100', dark: '#933500', light: '#ff9e40' }, // orange
  { base: '#ad1457', dark: '#6c0c37', light: '#ec5f99' }, // pink
  { base: '#5d4037', dark: '#3a2621', light: '#8d6e63' }, // brown
  { base: '#827717', dark: '#4f4a09', light: '#bdb44d' }, // olive
];

export const NEUTRAL_COLOR = { base: '#9e9e9e', dark: '#616161', light: '#bdbdbd' };
export const WATER_COLOR = '#2a83c2';
export const WATER_DEEP_COLOR = '#1f66a0';

export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const MAP_SIZES = { small: [24, 18], medium: [34, 26], large: [44, 32] } as const;
export type MapSize = keyof typeof MAP_SIZES;

/** Maximum sides on the map (humans + bots combined). */
export const MAX_SIDES = 8;

/** Turns before the same pair may change their diplomatic relation again. */
export const DIP_COOLDOWN = 4;

/** Diplomatic relation between two players. */
export type Relation = 'neutral' | 'friend' | 'enemy';
