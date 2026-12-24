import { describe, expect, it } from 'vitest';
import { aiAcceptsDip, aiDipActions, aiPlayTurn, personaRng, personaTable, randomPersona, type DipAction } from '../src/core/ai';
import { generateSkirmish } from '../src/core/mapgen';
import { neighbors } from '../src/core/rules';
import { applyCommand } from '../src/core/commands';
import type { GameState } from '../src/core/types';
import { playerPower } from '../src/core/ai';

describe('bot personas', () => {
  it('covers every axis over many samples', () => {
    const rand = personaRng(42);
    const seen = {
      temper: new Set<string>(),
      expansion: new Set<string>(),
      builds: new Set<string>(),
    };
    for (let i = 0; i < 120; i++) {
      const p = randomPersona(rand);
      seen.temper.add(p.temper);
      seen.expansion.add(p.expansion);
      seen.builds.add(p.builds);
    }
    expect(seen.temper.size).toEqual(3);
    expect(seen.expansion.size).toEqual(3);
    expect(seen.builds.size).toEqual(3);
  });

  it('is deterministic per seed', () => {
    const a = personaTable(12345, 4, [1, 2, 3]);
    const b = personaTable(12345, 4, [1, 2, 3]);
    expect(a).toEqual(b);
    const c = personaTable(999, 4, [1, 2, 3]);
    expect(a).not.toEqual(c);
  });

  it('assigns to AI seats only; humans keep the default', () => {
    const t = personaTable(777, 4, [2, 3]);
    expect(t[0]).toEqual({ temper: 'opportunist', expansion: 'puddle', builds: 'balanced' });
    expect(t[1]).toEqual(t[0]);
    expect(t[2]).not.toEqual(t[0]);
    expect(t[3]).not.toEqual(t[0]);
  });
});

describe('temper changes diplomacy on the same board', () => {
  function blank(w = 14, h = 6): GameState {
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
        { name: 'P3', color: 2, kind: 'ai', dead: false },
      ],
      treasury: {},
      nextProv: 0,
      cur: 0,
      turn: 0,
      rng: 12345,
      fog: false,
      dipOn: true,
      dip: {},
      winner: null,
      undo: [],
    };
  }

  function makeProvince(state: GameState, q0: number, r: number, len: number, player: number, provId: number, coins: number): void {
    for (let q = q0; q < q0 + len; q++) {
      const i = r * state.w + q;
      state.hexes[i].owner = player;
      state.hexes[i].prov = provId;
    }
    state.hexes[(r * state.w + q0 + Math.floor(len / 2))].bld = 'castle';
    state.treasury[provId] = coins;
    state.nextProv = Math.max(state.nextProv, provId + 1);
  }

  it('an aggressor declares a war an opportunist would not', () => {
    // P1 = 20 hexes; P2 and P3 sit right next to it with 24 and 25 hexes —
    // above the opportunist's 0.9 limit, below the aggressor's 1.5.
    const state = blank();
    makeProvince(state, 0, 2, 10, 1, 1, 40); // me: 10 hexes
    makeProvince(state, 10, 2, 12, 2, 2, 40); // rival A: 12 (1.2x)
    makeProvince(state, 1, 0, 12, 0, 0, 40); // rival B: 12 (1.2x, touches ours)
    const agg = aiDipActions(state, 1, 'normal', { temper: 'aggressive', expansion: 'ring', builds: 'balanced' });
    const opp = aiDipActions(state, 1, 'normal', { temper: 'opportunist', expansion: 'puddle', builds: 'balanced' });
    const isWar = (a: DipAction): boolean => a.cmd?.t === 'dip' && a.cmd.act === 'war';
    expect(agg.some(isWar)).toBe(true);
    expect(opp.some(isWar)).toBe(false);
  });

  it('an aggressor never offers friendship, a friend does', () => {
    const state = blank();
    makeProvince(state, 0, 2, 10, 1, 1, 40);
    makeProvince(state, 10, 2, 10, 2, 2, 40); // equal peer
    const agg = aiDipActions(state, 1, 'normal', { temper: 'aggressive', expansion: 'spam', builds: 'towerHeavy' });
    const fr = aiDipActions(state, 1, 'normal', { temper: 'friendly', expansion: 'puddle', builds: 'farmHeavy' });
    const isFriendOffer = (a: DipAction): boolean =>
      a.offer?.act === 'friend' || (a.cmd?.t === 'dip' && a.cmd.act === 'friend');
    expect(agg.some(isFriendOffer)).toBe(false);
    expect(fr.some(isFriendOffer)).toBe(true);
  });

  it('an aggressive bot rejects alliances a friendly bot accepts', () => {
    const state = blank();
    makeProvince(state, 1, 0, 12, 0, 0, 40); // the proposer
    makeProvince(state, 0, 2, 10, 1, 1, 40);
    makeProvince(state, 10, 2, 10, 2, 2, 40);
    expect(aiAcceptsDip(state, 1, 0, 'friend', { temper: 'aggressive', expansion: 'ring', builds: 'balanced' })).toBe(false);
    expect(aiAcceptsDip(state, 1, 0, 'friend', { temper: 'friendly', expansion: 'ring', builds: 'balanced' })).toBe(true);
  });
});

describe('builds persona changes the build plan', () => {
  /** Hands a bot a connected 12-hex province with a fixed treasury. */
  function fundedProvince(botPersonaSeed: number, budget: number): ReturnType<typeof generateSkirmish> {
    const state = generateSkirmish({ players: 2, size: 'medium', difficulty: 'hard', fog: false, dip: false, seed: botPersonaSeed });
    const cap = state.hexes.findIndex((hx) => hx.owner === 1 && hx.bld === 'castle');
    const taken: number[] = [cap];
    for (let i = 0; i < state.hexes.length && taken.length < 12; i++) {
      for (const n of neighbors(state, taken[Math.min(taken.length - 1, i)])) {
        const hx = state.hexes[n];
        if (hx.terrain === 'land' && hx.owner < 0 && !taken.includes(n)) {
          hx.owner = 1;
          hx.prov = 1;
          hx.bld = null;
          taken.push(n);
        }
        if (taken.length >= 12) break;
      }
    }
    state.treasury[1] = budget;
    return state;
  }

  it('farm-heavy bots out-build defense-heavy bots on the same land', () => {
    let farmTotal = 0;
    let towerTotal = 0;
    for (let seed = 1; seed < 12; seed++) {
      const a = fundedProvince(seed, 200);
      const farmPlan = aiPlayTurn(a, 1, 'hard', { temper: 'opportunist', expansion: 'puddle', builds: 'farmHeavy' });
      farmTotal += farmPlan.filter((c) => c.t === 'build' && c.bld === 'farm').length;
      const b = fundedProvince(seed, 200);
      const towerPlan = aiPlayTurn(b, 1, 'hard', { temper: 'opportunist', expansion: 'puddle', builds: 'towerHeavy' });
      towerTotal += towerPlan.filter((c) => c.t === 'build' && c.bld === 'farm').length;
    }
    // Farm reserve 12 vs 50: the same budget buys more farms for the farm-first bot.
    expect(farmTotal).toBeGreaterThan(towerTotal);
  });

  it('swarm bots recruit more cheap units', () => {
    const state = fundedProvince(3, 30);
    const spam = aiPlayTurn(state, 1, 'normal', { temper: 'opportunist', expansion: 'spam', builds: 'balanced' });
    const ring = aiPlayTurn(state, 1, 'normal', { temper: 'opportunist', expansion: 'ring', builds: 'balanced' });
    const spamRecruits = spam.filter((c) => c.t === 'recruit').length;
    const ringRecruits = ring.filter((c) => c.t === 'recruit').length;
    expect(spamRecruits).toBeGreaterThan(ringRecruits);
  });
});
