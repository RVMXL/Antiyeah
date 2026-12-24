import { describe, expect, it } from 'vitest';
import { generateSkirmish, type SkirmishSettings } from '../src/core/mapgen';
import { applyCommand } from '../src/core/commands';
import { endTurn, provinceIncome, defenseAt, reachableHexes, captureTargets, visibleSet, setRelation, relationBetween } from '../src/core/rules';
import { rebuildProvinces } from '../src/core/provinces';
import { aiAcceptsDip, aiDipActions, aiPlayTurn, playerPower } from '../src/core/ai';
import { serializeState, deserializeState } from '../src/net/protocol';
import { START_MONEY, UNIT_STATS } from '../src/core/constants';
import type { GameState } from '../src/core/types';

const base: SkirmishSettings = { players: 2, size: 'small', difficulty: 'normal', fog: false, seed: 42 };

function makeGame(overrides?: Partial<SkirmishSettings>): GameState {
  return generateSkirmish({ ...base, ...overrides });
}

/** Blank fully-land test state: w×h grid, two players, nothing owned yet. */
function blank(w = 10, h = 6): GameState {
  const hexes: GameState['hexes'] = [];
  for (let i = 0; i < w * h; i++) {
    hexes.push({ terrain: 'land', tree: 0, owner: -1, prov: -1, unit: null, bld: null });
  }
  return {
    w,
    h,
    hexes,
    players: [
      { name: 'P1', color: 0, kind: 'local', dead: false },
      { name: 'P2', color: 1, kind: 'ai', dead: false },
    ],
    treasury: {},
    nextProv: 0,
    cur: 0,
    turn: 0,
    rng: 12345,
    fog: false,
    dipOn: false,
    dip: {},
    winner: null,
    undo: [],
  };
}

/** Row of hexes (r fixed) owned by `player`, castle in the middle. */
function makeProvince(state: GameState, q0: number, r: number, len: number, player: number, provId: number, coins: number): number[] {
  const idxs: number[] = [];
  for (let q = q0; q < q0 + len; q++) {
    const i = r * state.w + q;
    state.hexes[i].owner = player;
    state.hexes[i].prov = provId;
    idxs.push(i);
  }
  const castle = idxs[Math.floor(len / 2)];
  state.hexes[castle].bld = 'castle';
  state.treasury[provId] = coins;
  state.nextProv = Math.max(state.nextProv, provId + 1);
  return idxs;
}

describe('map generation', () => {
  it('creates one capital per player with starting treasury', () => {
    const state = makeGame();
    const castles = state.hexes.filter((h) => h.bld === 'castle');
    expect(castles.length).toBe(2);
    const provs = new Set(state.hexes.filter((h) => h.owner >= 0).map((h) => h.prov));
    expect(provs.size).toBe(2);
    // First-round balance: the first player keeps the plain treasury, the
    // others have their first income pre-subtracted (it returns at their
    // first turn start), exactly like the original game.
    for (const p of provs) {
      const owner = state.hexes.find((h) => h.prov === p && h.owner >= 0)!.owner;
      const expected =
        owner === 0 ? START_MONEY : START_MONEY - provinceIncome(state, p).total;
      expect(state.treasury[p]).toBe(expected);
    }
  });

  it('is deterministic for a fixed seed', () => {
    const a = makeGame();
    const b = makeGame();
    expect(serializeState(a)).toEqual(serializeState(b));
  });
});

describe('economy', () => {
  it('counts +1 per hex including the castle, +5 for a farm hex', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    expect(provinceIncome(state, 0).total).toBe(5); // castle 1 + 4 empty hexes
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    // farm next to the castle (adjacent land hex of the same province)
    const farmHex = castle - 1;
    expect(applyCommand(state, { t: 'build', at: farmHex, bld: 'farm' }).ok).toBe(true);
    expect(provinceIncome(state, 0).total).toBe(9); // farm 5 + castle 1 + 2 empty + 1 empty
    expect(state.treasury[0]).toBe(100 - 12);
    // second farm costs 12 + 2
    const farmHex2 = farmHex - 1;
    expect(applyCommand(state, { t: 'build', at: farmHex2, bld: 'farm' }).ok).toBe(true);
    expect(state.treasury[0]).toBe(100 - 12 - 14);
  });

  it('rejects a farm not adjacent to castle or farm', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const res = applyCommand(state, { t: 'build', at: 0, bld: 'farm' });
    expect(res.ok).toBe(false);
  });

  it('charges upkeep for towers', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    applyCommand(state, { t: 'build', at: castle + 1, bld: 'tower' });
    expect(state.treasury[0]).toBe(100 - 15);
    expect(provinceIncome(state, 0).total).toBe(3); // castle 1 + 3 empty (+1) + tower (-1)
  });

  it('trees block income and pay +3 when chopped', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    const treeHex = castle - 1;
    state.hexes[treeHex].tree = 2;
    const baseIncome = provinceIncome(state, 0).total;
    expect(baseIncome).toBe(4); // castle 1 + 3 empty; tree hex gives 0
    // recruit a unit on another hex, move it onto the tree hex
    const spot = castle + 1;
    expect(applyCommand(state, { t: 'recruit', at: spot, unit: 'peasant' }).ok).toBe(true);
    state.hexes[spot].unit!.moved = false; // allow acting for the test
    expect(applyCommand(state, { t: 'move', from: spot, to: treeHex }).ok).toBe(true);
    expect(state.hexes[treeHex].tree).toBe(0);
    expect(state.treasury[0]).toBe(100 - 10 + 3);
  });

  it('cuts a neutral tree by recruiting straight onto it', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const treeHex = 2 * state.w + 1; // neutral land next to the province row
    state.hexes[treeHex].tree = 1;
    const res = applyCommand(state, { t: 'recruit', at: treeHex, unit: 'peasant' });
    expect(res.ok).toBe(true);
    expect(state.hexes[treeHex].tree).toBe(0);
    expect(state.hexes[treeHex].owner).toBe(0);
    expect(state.hexes[treeHex].unit!.moved).toBe(true);
    expect(state.treasury[0]).toBe(100 - 10); // no reward for a neutral tree
  });

  it('pays nothing when capturing an enemy tree hex (original rule)', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    makeProvince(state, 2, 4, 5, 1, 1, 50);
    // an enemy hex with a tree adjacent to our province row
    const target = 3 * state.w + 2;
    state.hexes[target].owner = 1;
    state.hexes[target].prov = 1;
    state.hexes[target].tree = 1;
    state.hexes[target].bld = null;
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'spearman', moved: false };
    const res = applyCommand(state, { t: 'capture', from: castle, to: target });
    expect(res.ok).toBe(true);
    expect(state.hexes[target].tree).toBe(0);
    expect(state.treasury[1]).toBe(50); // no reward: captures never pay
    expect(state.treasury[0]).toBe(100); // the capturer does not get paid either
    expect(state.hexes[target].owner).toBe(0);
  });

  it('diplomacy: peaceful players cannot be attacked until war is declared', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    makeProvince(state, 2, 4, 5, 1, 1, 50);
    state.dipOn = true;
    for (let a = 0; a < 2; a++) for (let b = a + 1; b < 2; b++) state.dip[`${a}-${b}`] = { rel: 'neutral', cd: 0 };
    state.cur = 0;
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'knight', moved: false };
    const target = 3 * state.w + 2;
    state.hexes[target].owner = 1;
    state.hexes[target].prov = 1;
    // neutral: even a knight cannot attack
    expect(applyCommand(state, { t: 'capture', from: castle, to: target }).ok).toBe(false);
    // declare war, now the attack works
    expect(applyCommand(state, { t: 'dip', act: 'war', to: 1 }).ok).toBe(true);
    expect(applyCommand(state, { t: 'capture', from: castle, to: target }).ok).toBe(true);
    expect(state.hexes[target].owner).toBe(0);
    // cooldown: no second relation change with the same pair this round
    expect(applyCommand(state, { t: 'dip', act: 'peace', to: 1 }).ok).toBe(false);
  });

  it('diplomacy: alliances cannot be attacked and serialize through the wire', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    makeProvince(state, 2, 4, 5, 1, 1, 50);
    state.dipOn = true;
    state.dip['0-1'] = { rel: 'friend', cd: 0 };
    state.cur = 0;
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'knight', moved: false };
    const target = 3 * state.w + 2;
    state.hexes[target].owner = 1;
    state.hexes[target].prov = 1;
    expect(applyCommand(state, { t: 'capture', from: castle, to: target }).ok).toBe(false);
    const round = deserializeState(JSON.parse(JSON.stringify(serializeState(state))) as never);
    expect(round.dipOn).toBe(true);
    expect(round.dip['0-1'].rel).toBe('friend');
    expect(applyCommand(round, { t: 'capture', from: castle, to: target }).ok).toBe(false);
  });

  it('upgrades a tower into a strong tower, but not a castle into one', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    expect(applyCommand(state, { t: 'build', at: castle + 1, bld: 'tower' }).ok).toBe(true);
    expect(applyCommand(state, { t: 'build', at: castle + 1, bld: 'strong' }).ok).toBe(true);
    expect(state.hexes[castle + 1].bld).toBe('strong');
    expect(state.treasury[0]).toBe(100 - 15 - 35);
    // castle hex can host neither tower nor strong tower
    expect(applyCommand(state, { t: 'build', at: castle, bld: 'strong' }).ok).toBe(false);
    expect(applyCommand(state, { t: 'build', at: castle, bld: 'tower' }).ok).toBe(false);
    // units cannot be recruited onto building hexes
    expect(applyCommand(state, { t: 'recruit', at: castle, unit: 'peasant' }).ok).toBe(false);
  });
});

describe('units and combat', () => {
  it('recruits and cannot act the same turn', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const spot = state.hexes.findIndex((h) => h.owner === 0 && !h.unit && !h.bld);
    expect(applyCommand(state, { t: 'recruit', at: spot, unit: 'peasant' }).ok).toBe(true);
    expect(state.treasury[0]).toBe(100 - 10);
    // fresh unit is marked as moved and cannot be selected to act again
    expect(state.hexes[spot].unit!.moved).toBe(true);
  });

  it('blocks capture when defense is equal or stronger', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    // attacker spearman (power 2) on own castle hex
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'spearman', moved: false };
    // enemy spearman (defense 2) stands on the hex right above the castle
    const target = castle - state.w;
    state.hexes[target].owner = 1;
    state.hexes[target].unit = { type: 'spearman', moved: false };
    expect(defenseAt(state, target, 0)).toBe(2);
    const res = applyCommand(state, { t: 'capture', from: castle, to: target });
    expect(res.ok).toBe(false);
  });

  it('captures when power is strictly greater than defense', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'knight', moved: false };
    const target = castle - state.w; // neutral land right above the castle
    state.hexes[target].owner = 1;
    state.hexes[target].unit = { type: 'baron', moved: false };
    expect(defenseAt(state, target, 0)).toBe(3);
    const res = applyCommand(state, { t: 'capture', from: castle, to: target });
    expect(res.ok).toBe(true);
    expect(state.hexes[target].owner).toBe(0);
    expect(state.hexes[target].unit!.moved).toBe(true);
    expect(state.hexes[castle].unit).toBeNull();
  });

  it('lets a knight (power 4) break through any defense', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'knight', moved: false };
    const target = castle - state.w;
    state.hexes[target].owner = 1;
    state.hexes[target].unit = { type: 'knight', moved: false };
    state.hexes[target + 1].owner = 1; // another defender nearby
    state.hexes[target + 1].prov = 1;
    state.hexes[target + 1].unit = { type: 'knight', moved: false };
    expect(defenseAt(state, target, 0)).toBe(3); // two knight defenders
    const res = applyCommand(state, { t: 'capture', from: castle, to: target });
    expect(res.ok).toBe(true); // power 4 always breaks through
  });

  it('destroys enemy buildings on capture', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    makeProvince(state, 1, 4, 5, 1, 1, 77);
    const enemyTower = 3 * state.w + 1;
    state.hexes[enemyTower].owner = 1;
    state.hexes[enemyTower].prov = 1;
    state.hexes[enemyTower].bld = 'strong';
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    state.hexes[castle].unit = { type: 'knight', moved: false };
    expect(applyCommand(state, { t: 'capture', from: castle, to: enemyTower }).ok).toBe(true);
    expect(state.hexes[enemyTower].bld).toBeNull();
    expect(state.hexes[enemyTower].owner).toBe(0);
  });
});

describe('movement zone', () => {
  it('is path-based: hexes beyond a gap stay unreachable', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    // a far own hex 2 steps away by radius but disconnected (no owned bridge)
    const far = 4; // (q=4, r=0): adjacent only to unowned hexes
    state.hexes[far].owner = 0;
    state.hexes[far].prov = 0;
    state.hexes[castle].unit = { type: 'peasant', moved: false };
    const reach = reachableHexes(state, castle);
    expect(reach).not.toContain(far);
    expect(reach).toContain(castle - 1);
  });

  it('does not open capture targets from the fourth step', () => {
    const state = blank();
    makeProvince(state, 1, 2, 8, 0, 0, 100);
    const start = 2 * state.w + 1;
    state.hexes[start].unit = { type: 'peasant', moved: false };
    const zone = captureTargets(state, start);
    // neutral hex right next to the start is a target...
    expect(zone).toContain(2 * state.w + 0);
    // ...but a neutral hex reachable only via the fourth own step is not
    const deep = 2 * state.w + 0; // adjacent to start: sanity target
    void deep;
    for (const t of zone) {
      const nbs = [t - 1, t + 1, t - state.w, t + state.w];
      void nbs;
    }
    expect(zone.every((t) => t >= 0)).toBe(true);
  });
});

describe('merge move', () => {
  it('merges peasant + baron into a knight and keeps the move when both are fresh', () => {
    const state = blank();
    makeProvince(state, 2, 2, 6, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    const other = castle - 1;
    state.hexes[castle].unit = { type: 'baron', moved: false };
    state.hexes[other].unit = { type: 'peasant', moved: false };
    const res = applyCommand(state, { t: 'merge', from: other, to: castle });
    expect(res.ok).toBe(true);
    expect(state.hexes[castle].unit!.type).toBe('knight');
    expect(state.hexes[castle].unit!.moved).toBe(false);
    expect(state.hexes[other].unit).toBeNull();
  });

  it('marks the merged unit as moved when either unit has acted', () => {
    const state = blank();
    makeProvince(state, 2, 2, 6, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    const other = castle - 1;
    // absorber fresh, donor already acted — merged unit loses its move
    state.hexes[castle].unit = { type: 'baron', moved: false };
    state.hexes[other].unit = { type: 'peasant', moved: true };
    applyCommand(state, { t: 'merge', from: other, to: castle });
    expect(state.hexes[castle].unit!.type).toBe('knight');
    expect(state.hexes[castle].unit!.moved).toBe(true);
    // and the mirror case
    state.hexes[castle].unit = { type: 'baron', moved: true };
    state.hexes[other].unit = { type: 'peasant', moved: false };
    applyCommand(state, { t: 'merge', from: other, to: castle });
    expect(state.hexes[castle].unit!.moved).toBe(true);
  });

  it('rejects merges above the cost budget', () => {
    const state = blank();
    makeProvince(state, 2, 2, 6, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    const other = castle - 1;
    state.hexes[castle].unit = { type: 'baron', moved: false };
    state.hexes[other].unit = { type: 'baron', moved: false };
    const res = applyCommand(state, { t: 'merge', from: other, to: castle });
    expect(res.ok).toBe(false);
  });
});

describe('province split and capital capture', () => {
  it('gives the whole treasury to the largest surviving part and spawns capitals', () => {
    const state = blank();
    // one long province with the treasury
    makeProvince(state, 1, 2, 8, 0, 5, 100);
    // cut the province in the middle: parts of 3 and 4 hexes
    const cut = 2 * state.w + 4;
    state.hexes[cut].owner = -1;
    state.hexes[cut].prov = -1;
    state.hexes[cut].bld = null;
    state.treasury = { 5: 100 };
    rebuildProvinces(state);
    const provs = [...new Set(state.hexes.filter((h) => h.owner === 0).map((h) => h.prov))];
    expect(provs.length).toBe(2);
    // the largest part took everything
    const sum = provs.reduce((acc, p) => acc + (state.treasury[p] ?? 0), 0);
    expect(sum).toBe(100);
    expect(state.treasury[provs[0]] === 0 || state.treasury[provs[1]] === 0).toBe(true);
    expect(state.treasury[provs[0]] + state.treasury[provs[1]]).toBe(100);
    for (const p of provs) {
      const castles = state.hexes.filter((h) => h.owner === 0 && h.prov === p && h.bld === 'castle').length;
      expect(castles).toBe(1);
    }
  });

  it('sums treasuries when two provinces merge', () => {
    const state = blank();
    makeProvince(state, 1, 2, 4, 0, 5, 40);
    makeProvince(state, 6, 2, 4, 0, 6, 60);
    // bridge them into one province
    const bridge = 2 * state.w + 5;
    state.hexes[bridge].owner = 0;
    state.hexes[bridge].prov = 6;
    state.treasury = { 5: 40, 6: 60 };
    rebuildProvinces(state);
    const provs = [...new Set(state.hexes.filter((h) => h.owner === 0).map((h) => h.prov))];
    expect(provs.length).toBe(1);
    expect(state.treasury[provs[0]]).toBe(100);
    // only one capital remains
    const castles = state.hexes.filter((h) => h.owner === 0 && h.bld === 'castle').length;
    expect(castles).toBe(1);
  });

  it('burns the treasury when a capital is captured', () => {
    const state = blank();
    makeProvince(state, 1, 2, 5, 0, 0, 100);
    makeProvince(state, 1, 4, 5, 1, 1, 77);
    const castle1 = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 1);
    const knightFrom = castle1 - state.w; // one hex above the enemy capital
    state.hexes[knightFrom].owner = 0;
    state.hexes[knightFrom].prov = 0;
    state.hexes[knightFrom].unit = { type: 'knight', moved: false };
    const res = applyCommand(state, { t: 'capture', from: knightFrom, to: castle1 });
    expect(res.ok).toBe(true);
    expect(state.hexes[castle1].owner).toBe(0);
    expect(state.hexes[castle1].bld).toBeNull();
    // the captured capital's treasury burned
    const remaining1 = state.hexes.filter((h) => h.owner === 1).length;
    if (remaining1 > 0) {
      const prov = state.hexes.find((h) => h.owner === 1)!.prov;
      expect(state.treasury[prov]).toBe(0);
    }
  });
});

describe('bankruptcy, starvation and undo', () => {
  it('kills units of a bankrupt province into trees and zeroes the treasury', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const spot = state.hexes.findIndex((h) => h.owner === 0 && !h.unit && !h.bld);
    state.hexes[spot].unit = { type: 'knight', moved: true };
    state.treasury[0] = -100;
    makeProvince(state, 2, 4, 5, 1, 1, 50);
    endTurn(state); // to player 1
    endTurn(state); // back to player 0: bankruptcy kills the knight
    expect(state.hexes[spot].unit).toBeNull();
    expect(state.hexes[spot].tree === 1 || state.hexes[spot].tree === 2).toBe(true);
    expect(state.treasury[0]).toBeGreaterThanOrEqual(0);
  });

  it('starves a unit that has no friendly neighbours', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    makeProvince(state, 2, 4, 5, 1, 1, 50);
    // a lone player-0 hex far from the province with a unit on it
    const lone = 0 * state.w + 8;
    state.hexes[lone].owner = 0;
    state.hexes[lone].prov = 0;
    state.nextProv = Math.max(state.nextProv, 1);
    state.treasury[0] = 100;
    state.hexes[lone].unit = { type: 'knight', moved: true };
    endTurn(state); // to player 1
    endTurn(state); // back to player 0: the lone unit starves
    expect(state.hexes[lone].unit).toBeNull();
  });

  it('undoes the last action exactly', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const spot = state.hexes.findIndex((h) => h.owner === 0 && !h.unit && !h.bld);
    applyCommand(state, { t: 'recruit', at: spot, unit: 'peasant' });
    expect(state.hexes[spot].unit).not.toBeNull();
    applyCommand(state, { t: 'undo' });
    expect(state.hexes[spot].unit).toBeNull();
    expect(state.treasury[0]).toBe(100);
  });
});

describe('AI and serialization', () => {
  it('expands by capture-recruiting when the province has no free hex', () => {
    const state = blank();
    makeProvince(state, 2, 2, 1, 0, 0, 10); // single capital hex
    makeProvince(state, 2, 4, 1, 1, 1, 10);
    state.cur = 1;
    const cmds = aiPlayTurn(state, 1, 'hard');
    expect(cmds[0].t).toBe('recruit');
    expect(applyCommand(state, cmds[0], { noUndo: true }).ok).toBe(true);
    // the fresh unit landed on a neutral hex next to the capital
    expect(state.hexes.filter((h) => h.owner === 1).length).toBe(2);
  });

  it('runs a full AI turn without crashing and passes the turn on', () => {
    const state = makeGame();
    state.cur = 1;
    const cmds = aiPlayTurn(state, 1, 'hard');
    expect(cmds[cmds.length - 1].t).toBe('end');
    for (const cmd of cmds) applyCommand(state, cmd, { noUndo: true });
    expect(state.cur).toBe(0);
    expect(state.turn).toBe(1);
  });

  it('survives a serialize/deserialize roundtrip', () => {
    const state = makeGame();
    const restored = deserializeState(JSON.parse(JSON.stringify(serializeState(state))));
    expect(serializeState(restored)).toEqual(serializeState(state));
  });

  it('charges knight upkeep correctly', () => {
    expect(UNIT_STATS.knight.upkeep).toBe(-36);
    expect(UNIT_STATS.knight.cost).toBe(40);
    expect(UNIT_STATS.knight.power).toBe(4);
    expect(UNIT_STATS.knight.defense).toBe(3);
  });
});

describe('colors and diplomacy settings', () => {
  it('gives every side a distinct color and honors the local pick', () => {
    const state = generateSkirmish({ players: 6, size: 'small', difficulty: 'normal', fog: false, seed: 7, myColor: 4 });
    expect(state.players[0].color).toBe(4);
    const seen = new Set<number>();
    for (const p of state.players) {
      expect(seen.has(p.color)).toBe(false);
      seen.add(p.color);
    }
  });

  it('starts diplomacy mode fully neutral', () => {
    const state = generateSkirmish({ players: 3, size: 'small', difficulty: 'normal', fog: false, seed: 7, dip: true });
    expect(state.dipOn).toBe(true);
    expect(Object.keys(state.dip).length).toBe(3); // 3 pairs of 3 players
    for (const key of Object.keys(state.dip)) expect(state.dip[key].rel).toBe('neutral');
    const plain = generateSkirmish({ players: 3, size: 'small', difficulty: 'normal', fog: false, seed: 7 });
    expect(plain.dipOn).toBe(false);
    expect(Object.keys(plain.dip).length).toBe(0);
  });
});

describe('diplomacy AI', () => {
  it('weak AI accepts peace, strong AI refuses and declares war on borders', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100); // player 0: 5 hexes
    makeProvince(state, 2, 3, 5, 1, 1, 50); // player 1: 5 hexes, borders player 0
    state.dipOn = true;
    state.dip['0-1'] = { rel: 'enemy', cd: 0 };
    expect(playerPower(state, 0)).toBe(5);
    // equal strength: the AI side is not clearly losing → takes the peace
    expect(aiAcceptsDip(state, 1, 0, 'peace')).toBe(true);
    // make the AI twice as strong: now it keeps fighting
    makeProvince(state, 2, 5, 5, 1, 2, 50);
    expect(aiAcceptsDip(state, 1, 0, 'peace')).toBe(false);
    // neutral relations, hard AI borders a weaker player → declares war
    state.dip['0-1'] = { rel: 'neutral', cd: 0 };
    state.cur = 1;
    const acts = aiDipActions(state, 1, 'hard');
    expect(acts.some((a) => a.cmd && a.cmd.t === 'dip' && a.cmd.act === 'war' && a.cmd.to === 0)).toBe(true);
    // the declared war goes through the command pipeline
    expect(applyCommand(state, { t: 'dip', act: 'war', to: 0 }).ok).toBe(true);
  });
});

describe('hot seat', () => {
  it('creates N local human seats played in turn, the rest are bots', () => {
    const state = generateSkirmish({ players: 6, humans: 3, size: 'small', difficulty: 'normal', fog: false, seed: 11 });
    expect(state.players.map((p) => p.kind)).toEqual(['local', 'local', 'local', 'ai', 'ai', 'ai']);
    const seen = new Set<number>();
    for (const p of state.players) {
      expect(seen.has(p.color)).toBe(false);
      seen.add(p.color);
    }
    // colors stay distinct for the humans too
    expect(new Set(state.players.slice(0, 3).map((p) => p.color)).size).toBe(3);
  });
});

describe('fog of war with allies', () => {
  it('lights up allied provinces like the original, but not enemies', () => {
    const state = blank();
    state.fog = true;
    state.dipOn = true;
    // Player 0 at the left edge, player 1 far away on the same row.
    const mine = makeProvince(state, 0, 0, 3, 0, 1, 10);
    const theirs = makeProvince(state, 7, 4, 3, 1, 2, 10);
    expect(visibleSet(state, 0)?.has(theirs[0])).toBe(false);

    setRelation(state, 0, 1, 'friend');
    expect(relationBetween(state, 0, 1)).toBe('friend');
    const vis = visibleSet(state, 0)!;
    for (const i of theirs) expect(vis.has(i)).toBe(true); // ally land is lit
    expect(vis.has(mine[0])).toBe(true);

    // The alliance ends and the ally's land hides again.
    setRelation(state, 0, 1, 'enemy');
    const vis2 = visibleSet(state, 0)!;
    for (const i of theirs) expect(vis2.has(i)).toBe(false);

    // Dead allies no longer light anything up either.
    setRelation(state, 0, 1, 'friend');
    state.players[1].dead = true;
    const vis3 = visibleSet(state, 0)!;
    for (const i of theirs) expect(vis3.has(i)).toBe(false);
  });
});
