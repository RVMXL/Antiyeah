import { START_MONEY, MAP_SIZES, PLAYER_COLORS, type MapSize, type Difficulty } from './constants';
import { Rng } from './rng';
import { rebuildProvinces } from './provinces';
import { provinceIncome } from './rules';
import type { GameState, Hex, Player, PlayerKind, Terrain } from './types';

export interface SkirmishSettings {
  players: number;
  /** Human seats played on one device in turn (hot seat); the rest are AI. */
  humans?: number;
  size: MapSize;
  difficulty: Difficulty;
  fog: boolean;
  /** Diplomacy mode: everyone starts neutral, attacks need a declared war. */
  dip?: boolean;
  /** Preferred color index of the local (first) player; bots take the rest. */
  myColor?: number;
  seed?: number;
}

function makeHex(terrain: Terrain): Hex {
  return { terrain, tree: 0, owner: -1, prov: -1, unit: null, bld: null };
}

/**
 * Generate a skirmish map: a single connected landmass with lakes,
 * palm groves near the water and pine clusters inland, then place
 * player capitals as far apart as possible.
 */
export function generateSkirmish(settings: SkirmishSettings): GameState {
  const [w, h] = MAP_SIZES[settings.size];
  const seed = settings.seed ?? Math.floor(Math.random() * 0x7fffffff);
  const rng = new Rng(seed);

  const hexes: Hex[] = [];
  for (let i = 0; i < w * h; i++) hexes.push(makeHex('water'));

  // --- landmass: organic growth from a few seeds into one compact island ---
  const inBounds = (q: number, r: number): boolean => q >= 0 && r >= 0 && q < w && r < h;
  const dirs: Array<[number, number]> = [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ];
  const landTarget = Math.floor(w * h * 0.62);
  const seedCount = 3;
  const landIdx: number[] = [];
  for (let b = 0; b < seedCount; b++) {
    const q = rng.range(Math.floor(w / 4), Math.floor((3 * w) / 4) - 1);
    const r = rng.range(Math.floor(h / 4), Math.floor((3 * h) / 4) - 1);
    const i = r * w + q;
    if (hexes[i].terrain === 'water') {
      hexes[i].terrain = 'land';
      landIdx.push(i);
    }
  }
  let guard = 0;
  while (landIdx.length < landTarget && guard++ < w * h * 60) {
    const i = landIdx[rng.int(landIdx.length)];
    const q = i % w;
    const r = Math.floor(i / w);
    const d = dirs[rng.int(6)];
    if (!inBounds(q + d[0], r + d[1])) continue;
    const n = (r + d[1]) * w + q + d[0];
    if (hexes[n].terrain === 'water') {
      hexes[n].terrain = 'land';
      landIdx.push(n);
    }
  }

  // Keep only the largest connected land component (one island).
  const compOf = new Array<number>(w * h).fill(-1);
  const comps: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (hexes[i].terrain !== 'land' || compOf[i] >= 0) continue;
    const id = comps.length;
    let size = 0;
    const stack = [i];
    compOf[i] = id;
    while (stack.length > 0) {
      const cur = stack.pop() as number;
      size++;
      const q = cur % w;
      const r = Math.floor(cur / w);
      const dirs: Array<[number, number]> = [
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
      ];
      for (const [dq, dr] of dirs) {
        const nq = q + dq;
        const nr = r + dr;
        if (!inBounds(nq, nr)) continue;
        const n = nr * w + nq;
        if (hexes[n].terrain === 'land' && compOf[n] < 0) {
          compOf[n] = id;
          stack.push(n);
        }
      }
    }
    comps.push(size);
  }
  const bestComp = comps.indexOf(Math.max(...comps));
  for (let i = 0; i < w * h; i++) {
    if (hexes[i].terrain === 'land' && compOf[i] !== bestComp) hexes[i].terrain = 'water';
  }

  // --- trees ---
  const nearWater = (i: number): boolean => {
    const q = i % w;
    const r = Math.floor(i / w);
    const dirs: Array<[number, number]> = [
      [1, 0],
      [1, -1],
      [0, -1],
      [-1, 0],
      [-1, 1],
      [0, 1],
    ];
    return dirs.some(([dq, dr]) => inBounds(q + dq, r + dr) && hexes[(r + dr) * w + q + dq].terrain === 'water');
  };
  landIdx.length = 0;
  for (let i = 0; i < w * h; i++) if (hexes[i].terrain === 'land') landIdx.push(i);
  // palms along the coast
  for (const i of landIdx) {
    if (nearWater(i) && rng.chance(0.22)) hexes[i].tree = 1;
  }
  // pine clusters inland
  const pineSeeds = Math.max(4, Math.floor(landIdx.length * 0.025));
  const shuffled = rng.shuffled(landIdx.filter((i) => !hexes[i].tree));
  for (let s = 0; s < Math.min(pineSeeds, shuffled.length); s++) {
    const start = shuffled[s];
    const clusterSize = rng.range(2, 7);
    const cluster = [start];
    for (let c = 0; c < clusterSize; c++) {
      const base = cluster[rng.int(cluster.length)];
      const q = base % w;
      const r = Math.floor(base / w);
      const dirs: Array<[number, number]> = [
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
      ];
      const d = dirs[rng.int(6)];
      if (!inBounds(q + d[0], r + d[1])) continue;
      const n = (r + d[1]) * w + q + d[0];
      if (hexes[n].terrain === 'land' && !hexes[n].tree) {
        hexes[n].tree = 2;
        cluster.push(n);
      }
    }
  }

  // --- capitals: greedy max-min spread over land hexes ---
  const free = rng.shuffled(landIdx.filter((i) => !hexes[i].tree));
  const ax = (i: number): { q: number; r: number } => ({ q: i % w, r: Math.floor(i / w) });
  const dist = (a: { q: number; r: number }, b: { q: number; r: number }): number => {
    const dq = a.q - b.q;
    const dr = a.r - b.r;
    return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
  };
  const chosen: Array<{ q: number; r: number }> = [];
  for (let p = 0; p < settings.players; p++) {
    let bestI = -1;
    let bestScore = -1;
    for (const i of free) {
      if (hexes[i].owner >= 0) continue;
      const a = ax(i);
      let minD = Infinity;
      for (const c of chosen) minD = Math.min(minD, dist(a, c));
      const score = chosen.length === 0 ? w + h : minD;
      if (score > bestScore) {
        bestScore = score;
        bestI = i;
      }
    }
    chosen.push(ax(bestI));
    const hex = hexes[bestI];
    hex.owner = p;
    hex.bld = 'castle';
    hex.tree = 0;
    hex.prov = p;
  }

  // --- colors: the local player keeps their pick; bots take distinct others ---
  const pool = rng.shuffled(PLAYER_COLORS.map((_, i) => i).filter((i) => i !== settings.myColor));
  const colorOf = (p: number): number => (p === 0 ? settings.myColor ?? 0 : pool[(p - 1) % pool.length]);

  const players: Player[] = [];
  const humans = Math.max(1, Math.min(settings.humans ?? 1, settings.players));
  for (let p = 0; p < settings.players; p++) {
    players.push({
      name: '',
      color: colorOf(p),
      kind: p < humans ? 'local' : ('ai' as PlayerKind),
      dead: false,
    });
  }

  const treasury: Record<number, number> = {};
  for (let p = 0; p < settings.players; p++) treasury[p] = START_MONEY;

  const dip: Record<string, { rel: 'neutral' | 'friend' | 'enemy'; cd: number }> = {};
  if (settings.dip) {
    for (let a = 0; a < settings.players; a++) {
      for (let b = a + 1; b < settings.players; b++) {
        dip[`${a}-${b}`] = { rel: 'neutral', cd: 0 };
      }
    }
  }

  const state: GameState = {
    w,
    h,
    hexes,
    players,
    treasury,
    nextProv: settings.players,
    cur: 0,
    turn: 0,
    rng: rng.state(),
    fog: settings.fog,
    dipOn: settings.dip === true,
    dip,
    winner: null,
    undo: [],
  };

  // Fresh province ids in scan order + initial provinces.
  rebuildProvinces(state);
  // rebuildProvinces redistributes treasuries (starting money survives:
  // old province ids equal capital owners carry the starting treasury).
  // First-round balance, like the original: nobody earns income on the very
  // first round, so the income of every player except the first is subtracted
  // right away — their first turn start will add it back.
  for (let p = 1; p < settings.players; p++) {
    const capIdx = state.hexes.findIndex((h) => h.owner === p && h.bld === 'castle');
    if (capIdx < 0) continue;
    const prov = state.hexes[capIdx].prov;
    state.treasury[prov] = (state.treasury[prov] ?? START_MONEY) - provinceIncome(state, prov).total;
  }
  return state;
}

export type { Difficulty };
