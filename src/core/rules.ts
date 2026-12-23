import { hexDistance, HEX_DIRS } from './hex';
import { Rng } from './rng';
import { rebuildProvinces } from './provinces';
import type { GameState, Hex, Terrain } from './types';

export function idx(state: GameState, q: number, r: number): number {
  return r * state.w + q;
}

export function qOf(state: GameState, i: number): number {
  return i % state.w;
}

export function rOf(state: GameState, i: number): number {
  return Math.floor(i / state.w);
}

export function neighbors(state: GameState, i: number): number[] {
  const out: number[] = [];
  const q = qOf(state, i);
  const r = rOf(state, i);
  for (const d of HEX_DIRS) {
    const nq = q + d.q;
    const nr = r + d.r;
    if (nq < 0 || nr < 0 || nq >= state.w || nr >= state.h) continue;
    out.push(idx(state, nq, nr));
  }
  return out;
}

export function distance(state: GameState, a: number, b: number): number {
  return hexDistance({ q: qOf(state, a), r: rOf(state, a) }, { q: qOf(state, b), r: rOf(state, b) });
}

/** Income of one hex: empty land +1, tree 0, farm +4, tower upkeep, etc. */
export function hexIncome(hex: Hex): number {
  if (hex.bld) {
    switch (hex.bld) {
      case 'farm':
        return 4;
      case 'tower':
        return -1;
      case 'strong':
        return -6;
      case 'castle':
        return 0;
    }
  }
  if (hex.tree) return 0;
  return 1;
}

export function provinceHexes(state: GameState, provId: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < state.hexes.length; i++) {
    if (state.hexes[i].owner >= 0 && state.hexes[i].prov === provId) out.push(i);
  }
  return out;
}

export interface ProvinceIncome {
  prov: number;
  total: number;
  land: number;
  buildings: number;
  units: number;
}

export function provinceIncome(state: GameState, provId: number): ProvinceIncome {
  let land = 0;
  let buildings = 0;
  let units = 0;
  for (const i of provinceHexes(state, provId)) {
    const hex = state.hexes[i];
    const inc = hexIncome(hex);
    if (inc > 0 || (inc === 0 && !hex.bld)) land += inc;
    else buildings += inc;
    if (hex.unit) {
      switch (hex.unit.type) {
        case 'peasant':
          units += -2;
          break;
        case 'spearman':
          units += -6;
          break;
        case 'baron':
          units += -18;
          break;
        case 'knight':
          units += -36;
          break;
      }
    }
  }
  return { prov: provId, total: land + buildings + units, land, buildings, units };
}

/** Farms already present in a province (drives the dynamic farm price). */
export function farmsInProvince(state: GameState, provId: number): number {
  let n = 0;
  for (const i of provinceHexes(state, provId)) {
    if (state.hexes[i].bld === 'farm') n++;
  }
  return n;
}

export function farmPrice(n: number): number {
  return 12 + 2 * n;
}

/**
 * Max defense an attacker has to beat to capture hex `target`:
 * enemy units and buildings on the target and on all adjacent enemy hexes.
 * Own and neutral hexes never block.
 */
export function defenseAt(state: GameState, target: number, attacker: number): number {
  const unitDef: Record<string, number> = { peasant: 1, spearman: 2, baron: 3, knight: 3 };
  const bldDef: Record<string, number> = { castle: 1, farm: 0, tower: 2, strong: 3 };
  let max = 0;
  const consider = (i: number) => {
    const hex = state.hexes[i];
    if (hex.owner < 0 || hex.owner === attacker) return;
    if (hex.unit) max = Math.max(max, unitDef[hex.unit.type]);
    if (hex.bld) max = Math.max(max, bldDef[hex.bld]);
  };
  consider(target);
  for (const n of neighbors(state, target)) consider(n);
  return max;
}

/**
 * Every hex of the unit's own province within MOVE_RANGE of the unit
 * (range-based "jump" movement, not path-based).
 */
export function reachableHexes(state: GameState, from: number): number[] {
  const hex = state.hexes[from];
  if (!hex.unit) return [];
  const prov = hex.prov;
  const out: number[] = [];
  for (let i = 0; i < state.hexes.length; i++) {
    if (state.hexes[i].prov !== prov || state.hexes[i].owner < 0) continue;
    if (distance(state, from, i) <= 4) out.push(i);
  }
  return out;
}

/** Enemy/neutral land hexes adjacent to own province and within reach. */
export function captureTargets(state: GameState, from: number): number[] {
  const unit = state.hexes[from].unit;
  if (!unit) return [];
  const player = state.hexes[from].owner;
  const reach = new Set(reachableHexes(state, from));
  const targets = new Set<number>();
  for (const b of reach) {
    for (const n of neighbors(state, b)) {
      const hex = state.hexes[n];
      if (hex.terrain !== 'land') continue;
      if (hex.owner === player) continue;
      targets.add(n);
    }
  }
  const out: number[] = [];
  for (const t of targets) {
    const power = unit.type === 'peasant' ? 1 : unit.type === 'spearman' ? 2 : unit.type === 'baron' ? 3 : 4;
    if (power > defenseAt(state, t, player)) out.push(t);
  }
  return out;
}

/** Hexes visible to a player under fog of war (buildings + units sight). */
export function visibleSet(state: GameState, player: number): Set<number> | null {
  if (!state.fog) return null;
  const sightOfBld: Record<string, number> = { castle: 4, farm: 1, tower: 3, strong: 5 };
  const visible = new Set<number>();
  const sources: Array<{ i: number; sight: number }> = [];
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (hex.owner !== player) continue;
    let sight = 0;
    if (hex.unit) sight = Math.max(sight, 1);
    if (hex.bld) sight = Math.max(sight, sightOfBld[hex.bld]);
    if (sight > 0) sources.push({ i, sight });
  }
  for (const s of sources) {
    visible.add(s.i);
    let frontier = [s.i];
    for (let ring = 0; ring < s.sight; ring++) {
      const next: number[] = [];
      for (const f of frontier) {
        for (const n of neighbors(state, f)) {
          if (!visible.has(n)) {
            visible.add(n);
            next.push(n);
          }
        }
      }
      frontier = next;
    }
  }
  return visible;
}

/**
 * Turn start for the current player: reset unit moves, apply income,
 * grow trees, run the bankruptcy check, then eliminate dead players.
 */
export function startTurn(state: GameState): void {
  const rng = new Rng(state.rng);
  const cur = state.cur;

  // 1. All units of the current player may act again.
  for (const hex of state.hexes) {
    if (hex.unit && hex.owner === cur) hex.unit.moved = false;
  }

  // 2. Income for every province of the current player.
  const provs = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner === cur) provs.add(hex.prov);
  }
  for (const p of provs) {
    const inc = provinceIncome(state, p);
    state.treasury[p] = (state.treasury[p] ?? 0) + inc.total;
  }

  // 3. Trees spread: each tree may colonize an adjacent empty land hex.
  const landNearWater = (i: number): boolean => {
    return neighbors(state, i).some((n) => state.hexes[n].terrain === ('water' as Terrain));
  };
  const treeHexes: number[] = [];
  for (let i = 0; i < state.hexes.length; i++) {
    if (state.hexes[i].tree) treeHexes.push(i);
  }
  for (const t of treeHexes) {
    if (!rng.chance(0.25)) continue;
    const spots = neighbors(state, t).filter((n) => {
      const nh = state.hexes[n];
      return nh.terrain === 'land' && !nh.tree && !nh.bld && !nh.unit;
    });
    if (spots.length === 0) continue;
    const spot = rng.pick(spots);
    state.hexes[spot].tree = landNearWater(spot) ? 1 : 2;
  }

  // 4. Bankruptcy: provinces with a negative treasury lose all units,
  //    the units turn into trees.
  for (const p of provs) {
    if ((state.treasury[p] ?? 0) < 0) {
      for (const i of provinceHexes(state, p)) {
        const hex = state.hexes[i];
        if (hex.unit) {
          hex.unit = null;
          if (!hex.bld && !hex.tree) hex.tree = landNearWater(i) ? 1 : 2;
        }
      }
    }
  }

  state.rng = rng.state();

  // 5. Elimination and victory check.
  const alive = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner >= 0) alive.add(hex.owner);
  }
  for (let i = 0; i < state.players.length; i++) {
    state.players[i].dead = !alive.has(i);
  }
  const survivors = state.players.filter((p) => !p.dead);
  if (survivors.length === 1 && state.players.length > 1) {
    state.winner = state.players.indexOf(survivors[0]);
  }
}

/** Advance to the next alive player and run their turn start. */
export function endTurn(state: GameState): void {
  state.undo = [];
  const alive = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner >= 0) alive.add(hex.owner);
  }
  let next = state.cur;
  for (let step = 0; step < state.players.length; step++) {
    next = (next + 1) % state.players.length;
    if (alive.has(next)) break;
  }
  if (next <= state.cur) state.turn++;
  state.cur = next;
  startTurn(state);
}

export function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(stripUndo(state))) as GameState;
}

function stripUndo(state: GameState): GameState {
  const { undo, ...rest } = state;
  void undo;
  return rest as GameState;
}

export function snapshot(state: GameState): void {
  state.undo.push(JSON.stringify(stripUndo(state)));
  if (state.undo.length > 100) state.undo.shift();
}

export function undoLast(state: GameState): boolean {
  const snap = state.undo.pop();
  if (!snap) return false;
  const restored = JSON.parse(snap) as GameState;
  const undo = state.undo;
  Object.assign(state, restored);
  state.undo = undo;
  return true;
}
