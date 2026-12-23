import { HEX_DIRS } from './hex';
import type { GameState } from './types';

export interface ProvinceInfo {
  id: number;
  owner: number;
  hexes: number[];
  capital: number | null;
}

/** Group land hexes of the same owner into connected provinces. */
export function provinceComponents(state: GameState): ProvinceInfo[] {
  const comps: ProvinceInfo[] = [];
  const seen = new Array<boolean>(state.hexes.length).fill(false);
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (hex.terrain !== 'land' || hex.owner < 0 || seen[i]) continue;
    const id = comps.length;
    const info: ProvinceInfo = { id, owner: hex.owner, hexes: [], capital: null };
    const stack = [i];
    seen[i] = true;
    while (stack.length > 0) {
      const cur = stack.pop() as number;
      info.hexes.push(cur);
      if (state.hexes[cur].bld === 'castle') info.capital = cur;
      for (const d of HEX_DIRS) {
        const q = (cur % state.w) + d.q;
        const r = Math.floor(cur / state.w) + d.r;
        if (q < 0 || r < 0 || q >= state.w || r >= state.h) continue;
        const n = r * state.w + q;
        const nh = state.hexes[n];
        if (nh.terrain === 'land' && nh.owner === hex.owner && !seen[n]) {
          seen[n] = true;
          stack.push(n);
        }
      }
    }
    comps.push(info);
  }
  return comps;
}

/**
 * After any ownership change, recompute provinces and redistribute treasuries:
 *  - provinces that merged receive the sum of the treasuries of their parts;
 *  - a cut province shares its treasury proportionally to size;
 *  - an extinct province's treasury is discarded (it burned with its capital
 *    or was conquered);
 *  - a part without a capital gets a new one, merged provinces keep only one.
 */
export function rebuildProvinces(state: GameState): void {
  const oldTreasury = state.treasury;
  const oldCastle: Record<number, number> = {};
  for (let i = 0; i < state.hexes.length; i++) {
    const hex = state.hexes[i];
    if (hex.bld === 'castle' && hex.owner >= 0) {
      if (oldCastle[hex.prov] === undefined) oldCastle[hex.prov] = i;
    }
  }

  // Snapshot old membership: for each hex, the old province id.
  const oldProvOf = state.hexes.map((h) => (h.owner >= 0 && h.terrain === 'land' ? h.prov : -1));

  const comps = provinceComponents(state);

  // Assign fresh deterministic province ids in scan order.
  const provMap: Record<number, ProvinceInfo> = {};
  let nextProv = 0;
  const newTreasury: Record<number, number> = {};
  for (const c of comps) {
    const id = nextProv++;
    provMap[id] = c;
    newTreasury[id] = 0;
    c.id = id;
  }

  // Overlap of every new component with every old province.
  const overlap: Record<number, Record<number, number>> = {};
  const oldSize: Record<number, number> = {};
  for (const p of oldProvOf) {
    if (p < 0) continue;
    oldSize[p] = (oldSize[p] ?? 0) + 1;
  }
  for (const c of comps) {
    overlap[c.id] = {};
    for (const h of c.hexes) {
      const op = oldProvOf[h];
      if (op < 0) continue;
      overlap[c.id][op] = (overlap[c.id][op] ?? 0) + 1;
    }
  }

  // Distribute each old treasury across its new parts proportionally.
  // The rounding remainder of an old province goes to its largest new part.
  for (const opStr of Object.keys(oldTreasury)) {
    const op = Number(opStr);
    const total = oldTreasury[op] ?? 0;
    const entries: Array<{ np: number; w: number; share: number }> = [];
    for (const c of comps) {
      const w = overlap[c.id][op] ?? 0;
      if (w > 0) {
        entries.push({ np: c.id, w, share: Math.floor((total * w) / Math.max(1, oldSize[op] ?? 1)) });
      }
    }
    if (entries.length === 0) continue; // extinct province: treasury is lost
    let remainder = total - entries.reduce((acc, e) => acc + e.share, 0);
    entries.sort((a, b) => b.w - a.w || a.np - b.np);
    if (remainder > 0) {
      entries[0].share += remainder;
      remainder = 0;
    }
    for (const e of entries) {
      newTreasury[e.np] = (newTreasury[e.np] ?? 0) + e.share;
    }
  }

  // Write fresh province ids into hexes.
  for (const c of comps) {
    for (const h of c.hexes) state.hexes[h].prov = c.id;
  }
  state.nextProv = nextProv;
  state.treasury = newTreasury;

  // Capital bookkeeping.
  for (const c of comps) {
    const castles = c.hexes.filter((h) => state.hexes[h].bld === 'castle');
    if (castles.length === 0) {
      spawnCapital(state, c);
    } else if (castles.length > 1) {
      // Keep the capital of the largest contributing old province,
      // otherwise the one with the lowest hex index.
      let keep = castles[0];
      let bestScore = -1;
      for (const h of castles) {
        const op = oldProvOf[h];
        const score = (op >= 0 ? oldSize[op] ?? 0 : 0) * 1000 - h;
        if (score > bestScore) {
          bestScore = score;
          keep = h;
        }
      }
      for (const h of castles) {
        if (h !== keep) state.hexes[h].bld = null;
      }
    }
  }
}

/** Deterministically pick a hex for a new capital inside a province. */
function spawnCapital(state: GameState, c: ProvinceInfo): void {
  const countNeighborsIn = (h: number): number => {
    let n = 0;
    for (const d of HEX_DIRS) {
      const q = (h % state.w) + d.q;
      const r = Math.floor(h / state.w) + d.r;
      if (q < 0 || r < 0 || q >= state.w || r >= state.h) continue;
      const nh = state.hexes[r * state.w + q];
      if (nh.terrain === 'land' && nh.owner === c.owner) n++;
    }
    return n;
  };
  const candidatesFree = c.hexes.filter((h) => !state.hexes[h].bld && !state.hexes[h].unit && !state.hexes[h].tree);
  const candidatesNoBld = c.hexes.filter((h) => !state.hexes[h].bld);
  const candidates = candidatesFree.length > 0 ? candidatesFree : candidatesNoBld.length > 0 ? candidatesNoBld : c.hexes;
  let best = candidates[0];
  let bestScore = -1;
  for (const h of candidates) {
    const score = countNeighborsIn(h) * 1000 - h;
    if (score > bestScore) {
      bestScore = score;
      best = h;
    }
  }
  state.hexes[best].bld = 'castle';
  state.hexes[best].tree = 0;
}
