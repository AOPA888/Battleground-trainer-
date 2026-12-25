import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import artIdsRaw from '../../data/art-ids.json';
import { simulateCombat } from '../combat';
import { createMinionInstance } from '../enchantments';
import { createMatch, finishCombatAndAdvanceTurn, reconstructGhostPlayer } from '../match';
import { returnMinionToPool } from '../pool';
import { resolvePendingChoice } from '../recruit';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import type { MatchConfig } from '../types';

const catalog = getActiveCatalog();

function makeTestMatch(activeTribes: string[] = ['BEAST', 'DEMON', 'DRAGON', 'MECHANICAL', 'UNDEAD']) {
  const cfg: MatchConfig = {
    seed: 12345,
    heroSelectMode: 'any',
    preselectedHeroId: 'TB_BaconShop_HERO_49',
    activeTribes,
    aiDifficulty: 'standard',
    trainingMode: false,
    keepSeedOnUndo: false,
    turnTimerSeconds: null,
  };
  return createMatch(cfg, catalog, M1_SCRIPT_REGISTRY);
}

describe('Comprehensive Audit Fixes Regression Suite', () => {
  it('ships a non-empty deduplicated art-ids.json covering all heroes and pool minions', () => {
    const ids = new Set<string>(artIdsRaw as string[]);
    expect(ids.size).toBeGreaterThan(1000);
    for (const h of catalog.heroes) expect(ids.has(h.id)).toBe(true);
    for (const m of catalog.minions) expect(ids.has(m.id)).toBe(true);
  });

  it('closes empty Discover modals cleanly without soft-locking', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    human.pendingChoices.push({
      uid: 'empty_disc',
      kind: 'DISCOVER_MINION',
      title: '空发现',
      options: [],
      effectKey: 'DISCOVER_MINION_KEEP',
    });
    const res = resolvePendingChoice(state, human, '', catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.pendingChoices).toHaveLength(0);
  });

  it('preserves pending trinket choice when player cannot afford it, and allows __SKIP__ only when none are affordable', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    human.gold = 1;
    human.pendingChoices.push({
      uid: 'tr_pick',
      kind: 'CHOOSE_ONE',
      title: '选择饰品',
      effectKey: 'LESSER_TRINKET_PICK',
      options: [
        { id: 't_exp_1', kind: 'CUSTOM', label: '贵饰品1', description: 'test', cost: 4 },
        { id: 't_exp_2', kind: 'CUSTOM', label: '贵饰品2', description: 'test', cost: 3 },
      ],
    });
    const failRes = resolvePendingChoice(state, human, 't_exp_1', catalog, M1_SCRIPT_REGISTRY);
    expect(failRes.ok).toBe(false);
    expect(human.pendingChoices).toHaveLength(1);

    const skipRes = resolvePendingChoice(state, human, '__SKIP__', catalog, M1_SCRIPT_REGISTRY);
    expect(skipRes.ok).toBe(true);
    expect(human.pendingChoices).toHaveLength(0);

    human.gold = 3;
    human.pendingChoices.push({
      uid: 'tr_pick_2',
      kind: 'CHOOSE_ONE',
      title: '选择饰品',
      effectKey: 'LESSER_TRINKET_PICK',
      options: [
        { id: 't_exp_3', kind: 'CUSTOM', label: '贵饰品3', description: 'test', cost: 4 },
        { id: 't_aff', kind: 'CUSTOM', label: '可买饰品', description: 'test', cost: 3 },
      ],
    });
    const badSkip = resolvePendingChoice(state, human, '__SKIP__', catalog, M1_SCRIPT_REGISTRY);
    expect(badSkip.ok).toBe(false);
    expect(human.pendingChoices).toHaveLength(1);
  });

  it('clamps returnMinionToPool so pool never inflates above max', () => {
    const state = makeTestMatch();
    const sampleId = catalog.minions.find((m) => (state.minionPoolMax[m.id] ?? 0) > 0)!.id;
    const max = state.minionPoolMax[sampleId];
    returnMinionToPool(state, sampleId, 999);
    expect(state.minionPool[sampleId]).toBe(max);
  });

  it('reconstructGhostPlayer zeroes all 5 dynamic auras', () => {
    const state = makeTestMatch();
    const p = state.players[1];
    p.board = [];
    p.persistentData = {
      ...p.persistentData,
      undeadArmyAtk: 10,
      undeadArmyHp: 8,
      astralAutomatonSummoned: 6,
      goldrinnAtk: 12,
      goldrinnHp: 12,
      totalHeroDamageTaken: 9,
      totalCardsDiscarded: 7,
    };
    p.lastKnownBoard = {
      turn: 5,
      tribeCounts: { MECHANICAL: 1 },
      primaryTribe: 'MECHANICAL',
      minions: [
        {
          cardId: 'BG_TTN_401',
          name: '星元自动机',
          attack: 20,
          health: 12,
          techLevel: 3,
          isGolden: false,
          keywords: [],
          races: ['MECHANICAL'],
        },
      ],
    };
    const ghost = reconstructGhostPlayer(p, 6, catalog);
    expect(ghost.persistentData.undeadArmyAtk).toBe(0);
    expect(ghost.persistentData.undeadArmyHp).toBe(0);
    expect(ghost.persistentData.astralAutomatonSummoned).toBe(0);
    expect(ghost.persistentData.goldrinnAtk).toBe(0);
    expect(ghost.persistentData.goldrinnHp).toBe(0);
    expect(ghost.persistentData.totalHeroDamageTaken).toBe(0);
    expect(ghost.persistentData.totalCardsDiscarded).toBe(0);
    expect(ghost.board).toHaveLength(1);
  });

  it('copies dead friendly Deathrattles onto N Zoth Fish and triggers them on Fish death', () => {
    const state = makeTestMatch();
    const pA = state.players[0];
    const pB = state.players[1];
    pA.heroId = 'TB_BaconShop_HERO_93';
    pB.heroId = 'TB_BaconShop_HERO_49';
    pA.persistentData = {};
    pB.persistentData = {};

    const drMinion = createMinionInstance('dr_1', catalog, 'BG37_Giant_900', false, {
      baseAttack: 1,
      baseHealth: 1,
    });
    const fish = createMinionInstance('fish_1', catalog, 'TB_BaconShop_HP_105t', false, {
      baseAttack: 2,
      baseHealth: 2,
    });
    pA.board = [drMinion, fish];
    pB.board = [
      createMinionInstance('enemy_1', catalog, 'BG_TTN_401', false, { baseAttack: 20, baseHealth: 20 }),
      createMinionInstance('enemy_2', catalog, 'BG_TTN_401', false, { baseAttack: 20, baseHealth: 20 }),
    ];

    const res = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(99), 8, 8, {
      recordEvents: true,
      activeTribes: state.activeTribes,
    });
    expect(res.events.some((e) => e.textZh.includes('恩佐斯的鱼复制了'))).toBe(true);
    expect(res.events.some((e) => e.textZh.includes('触发 恩佐斯的鱼 复制的亡语'))).toBe(true);
    expect(typeof finishCombatAndAdvanceTurn).toBe('function');
  });
});
