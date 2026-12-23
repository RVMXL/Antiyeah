import { describe, expect, it } from 'vitest';
import { generateSkirmish, type SkirmishSettings } from '../src/core/mapgen';
import { applyCommand } from '../src/core/commands';
import { endTurn, provinceIncome, defenseAt, reachableHexes, captureTargets } from '../src/core/rules';
import { rebuildProvinces } from '../src/core/provinces';
import { aiPlayTurn } from '../src/core/ai';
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
    for (const p of provs) expect(state.treasury[p]).toBe(START_MONEY);
  });

  it('is deterministic for a fixed seed', () => {
    const a = makeGame();
    const b = makeGame();
    expect(serializeState(a)).toEqual(serializeState(b));
  });
});

describe('economy', () => {
  it('counts +1 for empty hexes and +4 for farms', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    expect(provinceIncome(state, 0).total).toBe(4); // castle free, 4 empty hexes +1
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    // farm next to the castle (adjacent land hex of the same province)
    const farmHex = castle - 1;
    expect(applyCommand(state, { t: 'build', at: farmHex, bld: 'farm' }).ok).toBe(true);
    expect(provinceIncome(state, 0).total).toBe(7); // farm 4 + 3 empty hexes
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
    expect(provinceIncome(state, 0).total).toBe(2); // 3 empty (+1) + tower (-1)
  });

  it('trees block income and pay +3 when chopped', () => {
    const state = blank();
    makeProvince(state, 2, 2, 5, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle');
    const treeHex = castle - 1;
    state.hexes[treeHex].tree = 2;
    const baseIncome = provinceIncome(state, 0).total;
    expect(baseIncome).toBe(3); // tree hex gives 0
    // recruit a unit on another hex, move it onto the tree hex
    const spot = castle + 1;
    expect(applyCommand(state, { t: 'recruit', at: spot, unit: 'peasant' }).ok).toBe(true);
    state.hexes[spot].unit!.moved = false; // allow acting for the test
    expect(applyCommand(state, { t: 'move', from: spot, to: treeHex }).ok).toBe(true);
    expect(state.hexes[treeHex].tree).toBe(0);
    expect(state.treasury[0]).toBe(100 - 10 + 3);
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
});

describe('merge move', () => {
  it('merges peasant + baron into a knight and keeps the move of the absorber', () => {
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

  it('marks the merged unit as moved when the absorber already acted', () => {
    const state = blank();
    makeProvince(state, 2, 2, 6, 0, 0, 100);
    const castle = state.hexes.findIndex((h) => h.bld === 'castle' && h.owner === 0);
    const other = castle - 1;
    state.hexes[castle].unit = { type: 'baron', moved: true };
    state.hexes[other].unit = { type: 'peasant', moved: false };
    applyCommand(state, { t: 'merge', from: other, to: castle });
    expect(state.hexes[castle].unit!.type).toBe('knight');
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
  it('divides the treasury proportionally and spawns a new capital', () => {
    const state = blank();
    // one long province with the treasury
    makeProvince(state, 1, 2, 8, 0, 5, 100);
    const owned = state.hexes.map((h, i) => (h.owner === 0 ? i : -1)).filter((i) => i >= 0);
    // cut the province in the middle
    const mid = owned[Math.floor(owned.length / 2)];
    state.hexes[mid].owner = -1;
    state.hexes[mid].prov = -1;
    state.hexes[mid].bld = null;
    state.treasury = { 5: 100 };
    rebuildProvinces(state);
    const provs = [...new Set(state.hexes.filter((h) => h.owner === 0).map((h) => h.prov))];
    expect(provs.length).toBe(2);
    const sum = provs.reduce((acc, p) => acc + (state.treasury[p] ?? 0), 0);
    expect(sum).toBe(100);
    // proportional: 4 hexes vs 3 hexes (castle hex included)
    expect(state.treasury[provs[0]]).toBeGreaterThan(state.treasury[provs[1]] - 1);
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
    const prov1Parts = [...new Set(state.hexes.filter((h) => h.prov === 1 || (h.owner === 1 && h.prov >= 0)).map((h) => h.prov))];
    void prov1Parts;
    // the captured capital's treasury burned
    const remaining1 = state.hexes.filter((h) => h.owner === 1).length;
    if (remaining1 > 0) {
      const prov = state.hexes.find((h) => h.owner === 1)!.prov;
      expect(state.treasury[prov]).toBe(0);
    }
  });
});

describe('bankruptcy and undo', () => {
  it('kills units of a bankrupt province into trees at turn start', () => {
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
