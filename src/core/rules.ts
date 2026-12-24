import { BUILDING_STATS, DIP_COOLDOWN, MOVE_RANGE, UNIT_STATS, type Relation } from './constants';
import { hexDistance, HEX_DIRS } from './hex';
import { Rng } from './rng';
import type { GameState, Hex, Terrain } from './types';

export function idx(state: GameState, q: number, r: number): number {
  return r * state.w + q;
}

/* --------------------------- diplomacy --------------------------- */

function dipKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/** Relation between two players; everyone is neutral until told otherwise. */
export function relationBetween(state: GameState, a: number, b: number): Relation {
  if (a === b) return 'friend';
  return state.dip[dipKey(a, b)]?.rel ?? 'neutral';
}

/** Can `a` change the relation with `b` right now (cooldown gate)? */
export function dipReady(state: GameState, a: number, b: number): boolean {
  const e = state.dip[dipKey(a, b)];
  return !e || state.turn >= e.cd;
}

/** Set the relation of a pair and start a fresh cooldown. */
export function setRelation(state: GameState, a: number, b: number, rel: Relation): void {
  state.dip[dipKey(a, b)] = { rel, cd: state.turn + DIP_COOLDOWN };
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

/**
 * Income of one hex, mirroring the original game: every land hex yields +1,
 * a farm hex yields the farm income plus the base coin (5 in total), trees
 * block income, towers and strong towers are upkeep only.
 */
export function hexIncome(hex: Hex): number {
  if (hex.bld) {
    switch (hex.bld) {
      case 'farm':
        return BUILDING_STATS.farm.income + 1;
      case 'tower':
        return BUILDING_STATS.tower.income;
      case 'strong':
        return BUILDING_STATS.strong.income;
      case 'castle':
        return 1;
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
    if (hex.unit) units += UNIT_STATS[hex.unit.type].upkeep;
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
 * Own and neutral hexes never block (the original counts same-fraction
 * neighbours only).
 */
export function defenseAt(state: GameState, target: number, attacker: number): number {
  let max = 0;
  const consider = (i: number): void => {
    const hex = state.hexes[i];
    if (hex.owner < 0 || hex.owner === attacker) return;
    if (hex.unit) max = Math.max(max, UNIT_STATS[hex.unit.type].defense);
    if (hex.bld) max = Math.max(max, BUILDING_STATS[hex.bld].defense);
  };
  consider(target);
  for (const n of neighbors(state, target)) consider(n);
  return max;
}

/**
 * A unit attacks any hex when its power is 4 (knight); otherwise strictly
 * greater defense. In diplomacy mode a player's hexes can only be attacked
 * while at war — neutral and friendly players are untouchable, neutral land
 * is always fair game (original rule).
 */
export function canAttack(state: GameState, target: number, attacker: number, power: number): boolean {
  if (state.dipOn) {
    const owner = state.hexes[target].owner;
    if (owner >= 0 && owner !== attacker && relationBetween(state, attacker, owner) !== 'enemy') return false;
  }
  if (power === 4) return true;
  return power > defenseAt(state, target, attacker);
}

export interface MoveZone {
  /** Own-province hexes the unit may land on, with the remaining steps. */
  own: Map<number, number>;
  /** Enemy / neutral hexes the unit may capture from this zone. */
  targets: number[];
}

/**
 * Path-based move zone, mirroring the original: the unit walks up to
 * MOVE_RANGE steps through its own province (BFS, not radius) and may step
 * onto any adjacent enemy/neutral hex it can capture. Hexes reached with zero
 * remaining steps are landable but do not open new capture targets.
 */
export function moveZone(state: GameState, from: number): MoveZone {
  const unit = state.hexes[from].unit;
  if (!unit) return { own: new Map(), targets: [] };
  const player = state.hexes[from].owner;
  const prov = state.hexes[from].prov;
  const power = UNIT_STATS[unit.type].power;
  const own = new Map<number, number>([[from, MOVE_RANGE]]);
  const seen = new Set<number>([from]);
  const targets: number[] = [];
  const queue: Array<{ i: number; rem: number }> = [{ i: from, rem: MOVE_RANGE }];
  while (queue.length > 0) {
    const cur = queue.shift() as { i: number; rem: number };
    const hex = state.hexes[cur.i];
    // Captured/attack targets are terminal; hexes with no steps left do not expand.
    if (hex.owner !== player || hex.prov !== prov) continue;
    if (cur.rem === 0) continue;
    for (const n of neighbors(state, cur.i)) {
      if (seen.has(n)) continue;
      const nh = state.hexes[n];
      if (nh.owner === player && nh.prov === prov) {
        seen.add(n);
        own.set(n, cur.rem - 1);
        queue.push({ i: n, rem: cur.rem - 1 });
      } else if (nh.terrain === 'land') {
        seen.add(n);
        if (canAttack(state, n, player, power)) targets.push(n);
      }
    }
  }
  return { own, targets };
}

/** Own-province hexes the unit can reach (path distance). */
export function reachableHexes(state: GameState, from: number): number[] {
  return [...moveZone(state, from).own.keys()];
}

/** Enemy/neutral land hexes the unit can capture from its move zone. */
export function captureTargets(state: GameState, from: number): number[] {
  return moveZone(state, from).targets;
}

/**
 * Own hexes where a unit may be recruited or dropped by a capture-recruit:
 * the whole province for recruiting (any free or tree hex) plus every
 * enemy/neutral hex adjacent to the province that the unit can take.
 */
export function recruitTargets(state: GameState, provId: number, unit: import('./types').UnitType): number[] {
  const power = UNIT_STATS[unit].power;
  const owner = state.hexes.find((h) => h.prov === provId && h.owner >= 0)?.owner ?? -1;
  if (owner < 0) return [];
  const out: number[] = [];
  for (const i of provinceHexes(state, provId)) {
    const hex = state.hexes[i];
    if (hex.bld) continue; // units are never placed on building hexes
    out.push(i);
  }
  const border = new Set<number>();
  for (const i of provinceHexes(state, provId)) {
    for (const n of neighbors(state, i)) {
      const nh = state.hexes[n];
      if (nh.owner === owner || nh.terrain !== 'land') continue;
      if (border.has(n)) continue;
      if (!canAttack(state, n, owner, power)) continue;
      border.add(n);
      out.push(n);
    }
  }
  return out;
}

/** Hexes visible to a player under fog of war (buildings + units sight). */
export function visibleSet(state: GameState, player: number): Set<number> | null {
  if (!state.fog) return null;
  const sightOfBld: Record<string, number> = { castle: 4, farm: 1, tower: 3, strong: 5 };
  const visible = new Set<number>();
  const sources: Array<{ i: number; sight: number }> = [];
  // Like the original: every hex of an allied player lights the map up too.
  const allied = new Set<number>();
  if (state.dipOn) {
    for (let p = 0; p < state.players.length; p++) {
      if (p !== player && !state.players[p].dead && relationBetween(state, player, p) === 'friend') allied.add(p);
    }
  }
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (hex.owner !== player && !allied.has(hex.owner)) continue;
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

function nearWater(state: GameState, i: number): boolean {
  return neighbors(state, i).some((n) => state.hexes[n].terrain === ('water' as Terrain));
}

function growTreeAt(state: GameState, i: number): void {
  state.hexes[i].tree = nearWater(state, i) ? 1 : 2;
}

/**
 * Round-start tree expansion, mirroring the original spawn rules:
 * palms appear near water next to an existing palm (30%),
 * pines inland next to a pine with at least two trees nearby (20%).
 * Any free land hex is eligible — owned or not.
 */
export function expandTrees(state: GameState, rng: Rng): void {
  const land = [] as number[];
  for (let i = 0; i < state.hexes.length; i++) {
    if (state.hexes[i].terrain === 'land') land.push(i);
  }
  for (const i of land) {
    const hex = state.hexes[i];
    if (hex.unit || hex.bld || hex.tree) continue;
    let treeNeighbors = 0;
    let palmNear = false;
    let pineNear = false;
    for (const n of neighbors(state, i)) {
      const nh = state.hexes[n];
      if (nh.tree) {
        treeNeighbors++;
        if (nh.tree === 1) palmNear = true;
        else pineNear = true;
      }
    }
    if (nearWater(state, i) && palmNear && rng.chance(0.3)) {
      hex.tree = 1;
    } else if (pineNear && treeNeighbors >= 2 && rng.chance(0.2)) {
      hex.tree = 2;
    }
  }
}

/**
 * Turn start for the current player, in the original order: round-start tree
 * expansion, income, bankruptcy check (treasury reset to zero, units die),
 * starvation of lone units, then elimination and victory check.
 */
export function startTurn(state: GameState): void {
  const rng = new Rng(state.rng);
  const cur = state.cur;

  // 1. All units of the current player may act again.
  for (const hex of state.hexes) {
    if (hex.unit && hex.owner === cur) hex.unit.moved = false;
  }

  // 2. Trees expand once per round, at the turn start of the first alive player.
  const owners = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner >= 0) owners.add(hex.owner);
  }
  const firstAlive = owners.size > 0 ? Math.min(...owners) : -1;
  if (cur === firstAlive) expandTrees(state, rng);

  // 3. Income for every province of the current player.
  const provs = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner === cur) provs.add(hex.prov);
  }
  for (const p of provs) {
    const inc = provinceIncome(state, p);
    state.treasury[p] = (state.treasury[p] ?? 0) + inc.total;
  }

  // 4. Bankruptcy: a province with a negative treasury is zeroed out and
  //    loses all its units, which turn into trees.
  for (const p of provs) {
    if ((state.treasury[p] ?? 0) < 0) {
      state.treasury[p] = 0;
      for (const i of provinceHexes(state, p)) {
        const hex = state.hexes[i];
        if (hex.unit) {
          hex.unit = null;
          if (!hex.bld && !hex.tree) growTreeAt(state, i);
        }
      }
    }
  }

  // 5. Starvation: a unit standing on a hex with no adjacent hexes of its
  //    own owner dies and turns into a tree.
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (!hex.unit || hex.owner !== cur) continue;
    const friendly = neighbors(state, i).some((n) => state.hexes[n].owner === cur);
    if (!friendly) {
      hex.unit = null;
      if (!hex.bld && !hex.tree) growTreeAt(state, i);
    }
  }

  state.rng = rng.state();

  // 6. Elimination and victory check.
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
