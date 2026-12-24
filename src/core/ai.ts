import { UNIT_STATS, BUILDING_STATS, type Difficulty } from './constants';
import {
  canAttack,
  captureTargets,
  dipReady,
  moveZone,
  neighbors,
  provinceHexes,
  provinceIncome,
  distance,
  farmPrice,
  relationBetween,
} from './rules';
import type { Command, GameState, UnitType } from './types';

/**
 * Heuristic AI in the spirit of the original: grab neutral land with cheap
 * units, grow the economy with farms, guard the border with towers, merge
 * units into stronger ones and strike weakly defended enemy hexes.
 * Returns a list of commands; the caller applies them one by one. Invalid
 * plans (stale after earlier commands) are simply rejected by applyCommand.
 */
export function aiPlayTurn(state: GameState, player: number, difficulty: Difficulty): Command[] {
  const cmds: Command[] = [];
  const spent: Record<number, number> = {};
  const spentIn = (prov: number): number => spent[prov] ?? 0;
  const spend = (prov: number, amount: number): void => {
    spent[prov] = spentIn(prov) + amount;
  };

  const provs = new Set<number>();
  for (const hex of state.hexes) {
    if (hex.owner === player) provs.add(hex.prov);
  }
  // Hexes already claimed by a planned capture-recruit this turn.
  const planned = new Set<number>();

  for (const prov of provs) {
    const hexList = provinceHexes(state, prov);
    if (hexList.length === 0) continue;

    const unitSpots = hexList.filter(
      (h) => !state.hexes[h].unit && !state.hexes[h].tree && !state.hexes[h].bld,
    );
    const emptyHexes = unitSpots.filter((h) => !state.hexes[h].bld);

    const income = provinceIncome(state, prov).total;
    const budget = (state.treasury[prov] ?? 0) + income;

    // --- economy: farms (easy bots skip) ---
    if (difficulty !== 'easy') {
      let farms = hexList.filter((h) => state.hexes[h].bld === 'farm').length;
      let guard = 0;
      while (guard++ < 12) {
        const price = farmPrice(farms);
        const reserve = difficulty === 'hard' ? 20 : 35;
        if (budget - spentIn(prov) - price < reserve) break;
        const spot = pickFarmSpot(state, hexList);
        if (spot === null) break;
        cmds.push({ t: 'build', at: spot, bld: 'farm' });
        spend(prov, price);
        farms++;
      }
    }

    // --- defense: towers on threatened border hexes ---
    if (difficulty === 'hard' || (difficulty === 'normal' && state.turn >= 3)) {
      for (const h of emptyHexes) {
        if (state.hexes[h].bld) continue;
        const threats = neighbors(state, h).filter((n) => {
          const nh = state.hexes[n];
          return nh.owner >= 0 && nh.owner !== player && !!nh.unit;
        }).length;
        if (threats >= 1 && budget - spentIn(prov) - BUILDING_STATS.strong.cost > 30) {
          cmds.push({ t: 'build', at: h, bld: 'strong' });
          spend(prov, BUILDING_STATS.strong.cost);
          break;
        }
      }
      for (const h of emptyHexes) {
        if (state.hexes[h].bld) continue;
        const enemiesNear = neighbors(state, h).filter((n) => {
          const nh = state.hexes[n];
          return nh.owner >= 0 && nh.owner !== player;
        }).length;
        if (enemiesNear >= 3 && budget - spentIn(prov) - BUILDING_STATS.tower.cost > 25) {
          cmds.push({ t: 'build', at: h, bld: 'tower' });
          spend(prov, BUILDING_STATS.tower.cost);
          break;
        }
      }
    }

    // --- recruitment ---
    const wantUnits = difficulty === 'easy' ? 1 : 3;
    const ownSpots = [...unitSpots];
    for (let i = 0; i < wantUnits; i++) {
      const unit: UnitType =
        difficulty === 'easy' || (state.turn < 3 && i === 0) ? 'peasant' : pickRecruitType(state, prov);
      const price = UNIT_STATS[unit].cost;
      if (budget - spentIn(prov) - price < 0) break;
      let spot: number | undefined = ownSpots.shift();
      if (spot === undefined) {
        // The province has no free hex: drop the fresh unit straight onto a
        // capturable border hex — the original "unit built by attack".
        spot = pickCaptureRecruitSpot(state, prov, player, UNIT_STATS[unit].power, planned);
        if (spot === undefined) break;
      }
      planned.add(spot);
      cmds.push({ t: 'recruit', at: spot, unit });
      spend(prov, price);
    }
  }

  // --- unit actions, best first ---
  interface Plan {
    cmd: Command;
    score: number;
  }
  const plans: Plan[] = [];
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (hex.owner !== player || !hex.unit) continue;
    for (const t of captureTargets(state, i)) {
      const th = state.hexes[t];
      let score: number;
      if (th.owner < 0) {
        score = 10 + (th.tree ? 1 : 0);
      } else if (th.bld === 'castle') {
        score = 120;
      } else if (th.bld) {
        score = 30;
      } else if (th.unit) {
        score = 40 + UNIT_STATS[th.unit.type].cost / 10;
      } else {
        score = 20;
      }
      score -= distance(state, i, t) * 0.1;
      plans.push({ cmd: { t: 'capture', from: i, to: t }, score });
    }
    if (difficulty === 'hard') {
      for (const n of neighbors(state, i)) {
        const nh = state.hexes[n];
        if (nh.owner === player && nh.tree && !nh.unit && (state.treasury[nh.prov] ?? 0) < 15) {
          plans.push({ cmd: { t: 'chop', from: i, to: n }, score: 5 });
        }
      }
    }
  }

  // --- merges (normal + hard): strengthen units on the front line ---
  if (difficulty !== 'easy') {
    const unitHexes: number[] = [];
    for (let i = 0; i < state.hexes.length; i++) {
      const hex = state.hexes[i];
      if (hex.owner === player && hex.unit && !hex.unit.moved) unitHexes.push(i);
    }
    for (const a of unitHexes) {
      const ua = state.hexes[a].unit;
      if (!ua) continue;
      for (const b of unitHexes) {
        if (a === b) continue;
        const ub = state.hexes[b].unit;
        if (!ub || ub.moved) continue;
        const sum = UNIT_STATS[ua.type].cost + UNIT_STATS[ub.type].cost;
        if (sum > 40) continue;
        if (!moveZone(state, a).own.has(b)) continue;
        const targetType: UnitType = sum >= 40 ? 'knight' : sum >= 30 ? 'baron' : sum >= 20 ? 'spearman' : 'peasant';
        const enemyNear = neighbors(state, b).some((n) => {
          const nh = state.hexes[n];
          return nh.owner >= 0 && nh.owner !== player;
        });
        if (enemyNear && UNIT_STATS[targetType].power > UNIT_STATS[ub.type].power) {
          plans.push({ cmd: { t: 'merge', from: a, to: b }, score: 60 });
          break;
        }
      }
    }
  }

  plans.sort((x, y) => y.score - x.score);
  for (const p of plans) {
    if (difficulty === 'easy' && p.score < 100 && Math.random() < 0.5) continue;
    cmds.push(p.cmd);
  }

  cmds.push({ t: 'end' });
  return cmds;
}

function pickRecruitType(state: GameState, prov: number): UnitType {
  const money = state.treasury[prov] ?? 0;
  if (money >= 40) return 'knight';
  if (money >= 30) return 'baron';
  if (money >= 20) return 'spearman';
  return 'peasant';
}

/**
 * A neutral or enemy land hex next to the province where a fresh unit can be
 * dropped by capture-recruit. Neutral land is preferred over enemy hexes.
 */
function pickCaptureRecruitSpot(
  state: GameState,
  prov: number,
  player: number,
  power: number,
  planned: Set<number>,
): number | undefined {
  const candidates: Array<{ i: number; score: number }> = [];
  const seen = new Set<number>();
  for (const h of provinceHexes(state, prov)) {
    for (const n of neighbors(state, h)) {
      if (seen.has(n) || planned.has(n)) continue;
      const nh = state.hexes[n];
      if (nh.terrain !== 'land' || nh.owner === player) continue;
      seen.add(n);
      if (!canAttack(state, n, player, power)) continue;
      candidates.push({ i: n, score: nh.owner < 0 ? 10 : 5 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.length > 0 ? candidates[0].i : undefined;
}

/* ------------------------- diplomacy AI ------------------------- */

/** Rough military potential of a player: how many hexes they hold. */
export function playerPower(state: GameState, p: number): number {
  let n = 0;
  for (const hex of state.hexes) if (hex.owner === p) n++;
  return n;
}

function bordersPlayer(state: GameState, a: number, b: number): boolean {
  for (let i = 0; i < state.hexes.length; i++) {
    if (state.hexes[i].owner !== a) continue;
    for (const n of neighbors(state, i)) {
      if (state.hexes[n].owner === b) return true;
    }
  }
  return false;
}

export interface DipAction {
  /** An authoritative relation change to apply as a command. */
  cmd?: Command;
  /** A proposal aimed at a human player (needs their answer). */
  offer?: { to: number; act: 'peace' | 'friend' };
}

/**
 * Turn-start diplomacy of an AI player, in the spirit of the original
 * DiplomaticAI: propose peace when losing (or fighting on several fronts),
 * befriend strong neutral players, declare war on weaker bordering rivals.
 */
export function aiDipActions(state: GameState, me: number, difficulty: Difficulty): DipAction[] {
  const out: DipAction[] = [];
  if (!state.dipOn) return out;
  const mePower = playerPower(state, me);
  const rivals: number[] = [];
  for (let p = 0; p < state.players.length; p++) {
    if (p !== me && !state.players[p].dead) rivals.push(p);
  }

  let wars = 0;
  for (const r of rivals) {
    if (relationBetween(state, me, r) === 'enemy') wars++;
  }

  // Peace first: being at war with several players or losing the race is a
  // good reason to stop one war.
  for (const r of rivals) {
    if (relationBetween(state, me, r) !== 'enemy' || !dipReady(state, me, r)) continue;
    const rp = playerPower(state, r);
    const otherWars = wars - 1;
    if (rp > mePower * 1.25 || (otherWars >= 2 && rp >= mePower * 0.6)) {
      if (state.players[r].kind === 'ai') {
        if (aiAcceptsDip(state, r, me, 'peace')) {
          out.push({ cmd: { t: 'dip', act: 'peace', to: r } });
          wars--;
        }
      } else {
        out.push({ offer: { to: r, act: 'peace' } });
        wars--;
      }
    }
  }

  // Friendship: pick one strong neutral player (hard AI is more eager).
  if (difficulty !== 'easy' && !out.some((a) => a.offer)) {
    let best = -1;
    let bestPower = 0;
    for (const r of rivals) {
      if (relationBetween(state, me, r) !== 'neutral' || !dipReady(state, me, r)) continue;
      const rp = playerPower(state, r);
      if (rp >= mePower && rp > bestPower) {
        best = r;
        bestPower = rp;
      }
    }
    if (best >= 0) {
      if (state.players[best].kind === 'ai') {
        if (aiAcceptsDip(state, best, me, 'friend')) out.push({ cmd: { t: 'dip', act: 'friend', to: best } });
      } else {
        out.push({ offer: { to: best, act: 'friend' } });
      }
    }
  }

  // War: one new front per turn, against a weaker bordering rival. Easy bots
  // pick only clearly weaker targets, hard bots are bold.
  const limit = difficulty === 'easy' ? 0.65 : difficulty === 'normal' ? 0.9 : 1.2;
  if (wars < 2) {
    let target = -1;
    let bestScore = -Infinity;
    for (const r of rivals) {
      if (relationBetween(state, me, r) !== 'neutral' || !dipReady(state, me, r)) continue;
      if (!bordersPlayer(state, me, r)) continue;
      const rp = playerPower(state, r);
      if (rp > mePower * limit) continue;
      // Prefer richer targets: more land to grab.
      const score = mePower - rp + rp * 0.01;
      if (score > bestScore) {
        bestScore = score;
        target = r;
      }
    }
    if (target >= 0) out.push({ cmd: { t: 'dip', act: 'war', to: target } });
  }

  return out;
}

/** Would the AI player `target` accept a proposal from `from`? */
export function aiAcceptsDip(state: GameState, target: number, from: number, act: 'peace' | 'friend'): boolean {
  const tp = playerPower(state, target);
  const fp = playerPower(state, from);
  if (act === 'peace') {
    // A side that is clearly winning keeps fighting; a struggling one agrees.
    return tp < fp * 1.3;
  }
  if (relationBetween(state, target, from) !== 'neutral') return false;
  // Alliance is for peers, not for much weaker players.
  return fp >= tp * 0.7;
}

function pickFarmSpot(state: GameState, hexList: number[]): number | null {
  const candidates = hexList.filter(
    (h) =>
      !state.hexes[h].unit &&
      !state.hexes[h].bld &&
      !state.hexes[h].tree &&
      neighbors(state, h).some((n) => state.hexes[n].bld === 'castle' || state.hexes[n].bld === 'farm'),
  );
  if (candidates.length === 0) return null;
  return candidates[0];
}
