import { BUILDING_STATS, COST_TO_UNIT, UNIT_STATS } from './constants';
import { canAttack, dipReady, farmPrice, moveZone, neighbors, relationBetween, setRelation, endTurn, undoLast, snapshot, provinceHexes } from './rules';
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

function execCommand(state: GameState, cmd: Command, opts?: { noUndo?: boolean }): ApplyResult {
  void opts;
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
    case 'dip':
      return tryDip(state, cmd.act, cmd.to);
    case 'undo':
      return { ok: undoLast(state) };
    case 'end':
      endTurn(state);
      return { ok: true };
    default:
      return { ok: false, err: 'unknown command' };
  }
}

/**
 * Authoritative diplomatic action of the current player towards `to`.
 * War is declared instantly; peace and friendship arrive here only after the
 * target side accepted the proposal (the callers gate that).
 */
function tryDip(state: GameState, act: 'war' | 'peace' | 'friend', to: number): ApplyResult {
  if (!state.dipOn) return { ok: false, err: 'diplomacy is off' };
  if (to < 0 || to >= state.players.length || to === state.cur) return { ok: false, err: 'bad target' };
  if (state.players[to].dead) return { ok: false, err: 'target is dead' };
  const rel = relationBetween(state, state.cur, to);
  if (!dipReady(state, state.cur, to)) return { ok: false, err: 'diplomacy cooldown' };
  if (act === 'war') {
    if (rel === 'enemy') return { ok: false, err: 'already at war' };
    setRelation(state, state.cur, to, 'enemy');
    return { ok: true };
  }
  if (act === 'peace') {
    if (rel !== 'enemy') return { ok: false, err: 'not at war' };
    setRelation(state, state.cur, to, 'neutral');
    return { ok: true };
  }
  // friendship
  if (rel !== 'neutral') return { ok: false, err: 'relation is not neutral' };
  setRelation(state, state.cur, to, 'friend');
  return { ok: true };
}

/**
 * Tree reward (+3, original TREE_CUT_REWARD). The original pays it only for
 * a peaceful unit entry (own province): the hook `onUnitMoveToHex` runs
 * before the tree is removed and the money goes to the province that owns
 * the hex. Captures are different: `setHexFraction` cleans the hex out with
 * no reward hook at all, so cutting a tree by attacking — even in an enemy
 * province — never pays.
 */
function payTreeReward(state: GameState, provId: number | null): void {
  if (provId === null || provId < 0) return;
  state.treasury[provId] = (state.treasury[provId] ?? 0) + 3;
}

function tryMove(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot move' };
  if (dst.owner !== src.owner || dst.prov !== src.prov) return { ok: false, err: 'not own province' };
  // Units never share a hex with a building (the capital included).
  if (dst.unit || dst.bld) return { ok: false, err: 'destination busy' };
  const zone = moveZone(state, from);
  if (!zone.own.has(to)) return { ok: false, err: 'out of range' };
  const unit = src.unit;
  src.unit = null;
  dst.unit = { type: unit.type, moved: true };
  if (dst.tree) {
    // Entering an own-province tree hex cuts it for a reward.
    dst.tree = 0;
    payTreeReward(state, src.prov);
  }
  return { ok: true };
}

function tryChop(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot act' };
  if (dst.owner !== src.owner || dst.prov !== src.prov) return { ok: false, err: 'not own province' };
  if (!dst.tree || dst.unit || dst.bld) return { ok: false, err: 'no free tree' };
  const zone = moveZone(state, from);
  if (!zone.own.has(to)) return { ok: false, err: 'out of range' };
  const unit = src.unit;
  src.unit = null;
  dst.unit = { type: unit.type, moved: true };
  dst.tree = 0;
  payTreeReward(state, src.prov);
  return { ok: true };
}

/**
 * A unit entering an enemy or neutral hex: the tree is cut with no reward
 * (the original destroys the object while changing the hex owner and never
 * fires the reward hook), enemy buildings are torn down, a captured capital
 * burns its province treasury.
 */
function tryCapture(state: GameState, from: number, to: number): ApplyResult {
  const src = state.hexes[from];
  const dst = state.hexes[to];
  if (!src.unit || src.unit.moved) return { ok: false, err: 'unit cannot act' };
  if (dst.terrain !== 'land') return { ok: false, err: 'cannot capture water' };
  if (dst.owner === src.owner) return { ok: false, err: 'own hex' };
  const player = src.owner;
  const power = UNIT_STATS[src.unit.type].power;
  if (!canAttack(state, to, player, power)) return { ok: false, err: 'defense too strong' };
  const zone = moveZone(state, from);
  if (zone.targets.indexOf(to) < 0) return { ok: false, err: 'target out of reach' };

  const burnedProv = dst.owner >= 0 && dst.bld === 'castle' ? dst.prov : null;
  const moving = src.unit;
  src.unit = null;
  dst.unit = { type: moving.type, moved: true };
  dst.tree = 0;
  if (burnedProv !== null) {
    // Capturing a capital destroys it and burns the whole treasury of
    // its province; if the province survives, a new capital spawns.
    state.treasury[burnedProv] = 0;
  }
  dst.bld = null;
  dst.owner = player;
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
  const zone = moveZone(state, from);
  if (!zone.own.has(to)) return { ok: false, err: 'out of range' };
  // Merge Move: the resulting unit keeps its move only when BOTH units
  // have not acted this turn yet (original rule).
  const keepsMove = !src.unit.moved && !dst.unit.moved;
  src.unit = null;
  dst.unit = { type: targetType, moved: !keepsMove };
  return { ok: true };
}

/**
 * Recruit a unit. On an own hex it spawns (cutting a tree for a reward) or
 * merges with the standing unit. On an enemy or neutral hex adjacent to the
 * province it captures the hex outright (original "unit built by attack"):
 * the spawned unit counts as moved.
 */
function tryRecruit(state: GameState, at: number, unit: UnitType): ApplyResult {
  const hex = state.hexes[at];
  if (hex.terrain !== 'land') return { ok: false, err: 'land required' };
  const cost = UNIT_STATS[unit].cost;

  if (hex.owner === state.cur) {
    // Own hex: any free hex, tree hex or mergeable unit hex, never a building.
    if (hex.bld) return { ok: false, err: 'hex busy' };
    const prov = hex.prov;
    if ((state.treasury[prov] ?? 0) < cost) return { ok: false, err: 'not enough coins' };
    if (hex.unit) {
      // Merging a freshly recruited unit into the standing one.
      const sum = UNIT_STATS[hex.unit.type].cost + cost;
      const targetType = COST_TO_UNIT[sum];
      if (!targetType) return { ok: false, err: 'cannot merge' };
      state.treasury[prov] -= cost;
      hex.unit = { type: targetType, moved: hex.unit.moved };
      return { ok: true };
    }
    state.treasury[prov] -= cost;
    if (hex.tree) payTreeReward(state, prov);
    hex.tree = 0;
    hex.unit = { type: unit, moved: true };
    return { ok: true };
  }

  // Capture-recruit on an enemy or neutral hex next to the province.
  let prov: number | null = null;
  for (const n of neighbors(state, at)) {
    const nh = state.hexes[n];
    if (nh.owner === state.cur && nh.prov >= 0) {
      prov = nh.prov;
      break;
    }
  }
  if (prov === null) return { ok: false, err: 'not adjacent to your province' };
  const power = UNIT_STATS[unit].power;
  if (!canAttack(state, at, state.cur, power)) return { ok: false, err: 'defense too strong' };
  if ((state.treasury[prov] ?? 0) < cost) return { ok: false, err: 'not enough coins' };
  state.treasury[prov] -= cost;
  const burnedProv = hex.owner >= 0 && hex.bld === 'castle' ? hex.prov : null;
  if (burnedProv !== null) state.treasury[burnedProv] = 0;
  hex.tree = 0;
  hex.bld = null;
  hex.unit = { type: unit, moved: true };
  hex.owner = state.cur;
  rebuildProvinces(state);
  return { ok: true };
}

function tryBuild(state: GameState, at: number, bld: 'farm' | 'tower' | 'strong'): ApplyResult {
  const hex = state.hexes[at];
  if (hex.owner !== state.cur) return { ok: false, err: 'not own hex' };
  const prov = hex.prov;
  const cost = bld === 'farm' ? farmPrice(farmsCount(state, prov)) : BUILDING_STATS[bld].cost;
  if ((state.treasury[prov] ?? 0) < cost) return { ok: false, err: 'not enough coins' };

  if (bld === 'strong') {
    // A strong tower may be built on an empty hex or upgrade an existing tower.
    if (hex.unit || hex.tree) return { ok: false, err: 'hex busy' };
    if (hex.bld && hex.bld !== 'tower') return { ok: false, err: 'hex busy' };
    state.treasury[prov] -= cost;
    hex.bld = 'strong';
    return { ok: true };
  }

  if (hex.unit || hex.bld || hex.tree) return { ok: false, err: 'hex busy' };
  if (bld === 'farm') {
    // A farm must stand next to an own castle or farm (same owner, any province).
    const okSpot = neighbors(state, at).some((n) => {
      const nh = state.hexes[n];
      return nh.owner === state.cur && (nh.bld === 'castle' || nh.bld === 'farm');
    });
    if (!okSpot) return { ok: false, err: 'farm must be adjacent to castle or farm' };
  }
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
