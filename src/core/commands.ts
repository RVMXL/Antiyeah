import { BUILDING_STATS, COST_TO_UNIT, UNIT_STATS } from './constants';
import { farmPrice, defenseAt, neighbors, reachableHexes, endTurn, undoLast, snapshot, provinceHexes } from './rules';
import { rebuildProvinces } from './provinces';
import type { Command, GameState, UnitType } from './types';

export interface ApplyResult {
  ok: boolean;
  err?: string;
}

/**
 * Validate and apply a command to the game state. Pure state mutation with
 * undo snapshot support: every successful command pushes one snapshot, so a
 * single undo reverts exactly one action. Undo and end-turn snapshots are
 * managed by the caller side: undo pops, end turn clears.
 */
export function applyCommand(state: GameState, cmd: Command, opts?: { noUndo?: boolean }): ApplyResult {
  const trackUndo = !opts?.noUndo && cmd.t !== 'undo' && cmd.t !== 'end';
  if (trackUndo) {
    // Snapshot the pre-action state: one undo reverts exactly one action.
    snapshot(state);
  }
  const res = execCommand(state, cmd, opts);
  if (!res.ok && trackUndo) {
    undoLast(state); // failed commands leave no trace
  }
  return res;
}

function powerOf(type: UnitType): number {
  return UNIT_STATS[type].power;
}

function execCommand(state: GameState, cmd: Command, opts?: { noUndo?: boolean }): ApplyResult {
  switch (cmd.t) {
    case 'move':
      return tryMove(state, cmd.from, cmd.to);
    case 'chop':
      return tryChop(state, cmd.from, cmd.to);
    case 'capture':
      return tryCapture(state, cmd.from, cmd.to);
    case 'merge':
      return tryMerge(state, cmd.from, cmd.to);
    case 'recruit':
      return tryRecruit(state, cmd.at, cmd.unit);
    case 'build':
      return tryBuild(state, cmd.at, cmd.bld);
    case 'undo':
      return { ok: undoLast(state) };
    case 'end':
      endTurn(state);
      return { ok: true };
    default:
      return { ok: false, err: 'unknown command' };
  }
}

function tryMove(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot move' };
  if (dst.owner !== src.owner || dst.prov !== src.prov) return { ok: false, err: 'not own province' };
  // Units may share a hex with the capital, but not with other buildings.
  if (dst.unit || (dst.bld && dst.bld !== 'castle')) return { ok: false, err: 'destination busy' };
  if (reachableHexes(state, from).indexOf(to) < 0) return { ok: false, err: 'out of range' };
  const unit = src.unit;
  src.unit = null;
  dst.unit = { type: unit.type, moved: true };
  if (dst.tree) {
    // Moving onto an own-province tree hex chops it for +3 coins.
    dst.tree = 0;
    state.treasury[src.prov] = (state.treasury[src.prov] ?? 0) + 3;
  }
  return { ok: true };
}

function tryChop(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot act' };
  if (dst.owner !== src.owner || dst.prov !== src.prov) return { ok: false, err: 'not own province' };
  if (!dst.tree || dst.unit) return { ok: false, err: 'no free tree' };
  if (reachableHexes(state, from).indexOf(to) < 0) return { ok: false, err: 'out of range' };
  const unit = src.unit;
  src.unit = null;
  dst.unit = { type: unit.type, moved: true };
  dst.tree = 0;
  state.treasury[src.prov] = (state.treasury[src.prov] ?? 0) + 3;
  return { ok: true };
}

function tryCapture(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot act' };
  if (dst.terrain !== 'land') return { ok: false, err: 'cannot capture water' };
  if (dst.owner === src.owner) return { ok: false, err: 'own hex' };
  const player = src.owner;
  const power = powerOf(src.unit.type);
  if (power <= defenseAt(state, to, player)) return { ok: false, err: 'defense too strong' };
  // The target must be adjacent to an own hex within the unit's reach.
  const reach = new Set(reachableHexes(state, from));
  let adjacent = false;
  for (const b of reach) {
    if (neighbors(state, b).indexOf(to) >= 0) {
      adjacent = true;
      break;
    }
  }
  if (!adjacent) return { ok: false, err: 'target out of reach' };

  const burnedProv = dst.owner >= 0 && dst.bld === 'castle' ? dst.prov : null;
  const moving = src.unit;
  src.unit = null;
  dst.unit = { type: moving.type, moved: true };
  dst.owner = player;
  if (burnedProv !== null) {
    // Capturing a capital destroys it and burns the whole treasury of
    // its province; if the province survives, a new capital spawns.
    dst.bld = null;
    state.treasury[burnedProv] = 0;
  }
  rebuildProvinces(state);
  return { ok: true };
}

function tryMerge(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || !dst.unit) return { ok: false, err: 'two units required' };
  if (src.prov !== dst.prov || src.owner !== dst.owner) return { ok: false, err: 'different provinces' };
  const sum = UNIT_STATS[src.unit.type].cost + UNIT_STATS[dst.unit.type].cost;
  if (sum > 40) return { ok: false, err: 'cost budget exceeded' };
  const targetType = COST_TO_UNIT[sum];
  if (!targetType) return { ok: false, err: 'cannot merge' };
  if (reachableHexes(state, from).indexOf(to) < 0) return { ok: false, err: 'out of range' };
  // Merge Move: the resulting unit keeps its move if the absorbing unit
  // has not acted this turn yet.
  const keepsMove = !dst.unit.moved;
  src.unit = null;
  dst.unit = { type: targetType, moved: !keepsMove };
  return { ok: true };
}

function tryRecruit(state: GameState, at: number, unit: UnitType): ApplyResult {
  const hex = state.hexes[at];
  if (hex.owner < 0) return { ok: false, err: 'not own hex' };
  // Recruit on any free own hex, including the capital hex itself.
  if (hex.unit || hex.tree || (hex.bld && hex.bld !== 'castle')) return { ok: false, err: 'hex busy' };
  const prov = hex.prov;
  const cost = UNIT_STATS[unit].cost;
  if ((state.treasury[prov] ?? 0) < cost) return { ok: false, err: 'not enough coins' };
  state.treasury[prov] -= cost;
  hex.unit = { type: unit, moved: true };
  return { ok: true };
}

function tryBuild(state: GameState, at: number, bld: 'farm' | 'tower' | 'strong'): ApplyResult {
  const hex = state.hexes[at];
  if (hex.owner < 0) return { ok: false, err: 'not own hex' };
  if (hex.unit || hex.bld || hex.tree) return { ok: false, err: 'hex busy' };
  const prov = hex.prov;
  let cost = BUILDING_STATS[bld].cost;
  if (bld === 'farm') {
    cost = farmPrice(farmsCount(state, prov));
    // A farm must be built next to the capital or another farm.
    const okSpot = neighbors(state, at).some((n) => {
      const b = state.hexes[n].bld;
      return b === 'castle' || b === 'farm';
    });
    if (!okSpot) return { ok: false, err: 'farm must be adjacent to castle or farm' };
  }
  if ((state.treasury[prov] ?? 0) < cost) return { ok: false, err: 'not enough coins' };
  state.treasury[prov] -= cost;
  hex.bld = bld;
  return { ok: true };
}

function farmsCount(state: GameState, provId: number): number {
  let n = 0;
  for (const i of provinceHexes(state, provId)) {
    if (state.hexes[i].bld === 'farm') n++;
  }
  return n;
}
