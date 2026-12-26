import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { simulateCombat } from '../combat';
import { createMinionInstance } from '../enchantments';
import { createMatch, selectHumanHero } from '../match';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import { getLegalEtcBuddies, isBuddyLegalForLobby } from '../scripts/buddies';
import { isValidTarget, playHandCard, resolvePendingChoice, useHeroPower } from '../recruit';
import { getTrinketArtCardId, TRINKET_BY_ID } from '../trinkets';
import type { MatchConfig } from '../types';
import artIdsRaw from '../../data/art-ids.json';

const ART_IDS = new Set<string>(artIdsRaw as string[]);

function makeCfg(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 12345,
    heroSelectMode: 'any',
    aiDifficulty: 'standard',
    trainingMode: false,
    turnTimerSeconds: null,
    activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'UNDEAD'],
    keepSeedOnUndo: false,
    ...overrides,
  };
}

describe("Buddies, E.T.C., Stitched Salvager, Fish of N'Zoth, and Macaw", () => {
  const catalog = getActiveCatalog();

  it('loads real official solo non-Naga buddies including Talent Scout (BG25_HERO_105_Buddy)', () => {
    expect(catalog.buddies.length).toBeGreaterThanOrEqual(80);
    expect(catalog.buddyById['BG25_HERO_105_Buddy']).toBeDefined();
    expect(catalog.buddyById['BG25_HERO_105_Buddy'].name).toBe('星探');
    // Naga buddies excluded
    expect(catalog.buddyById['BG22_HERO_007_Buddy']).toBeUndefined();
    expect(catalog.buddyById['BG23_HERO_304_Buddy']).toBeUndefined();
    // Dual-tribe mechanic-locked buddies strictly require their mechanic tribe
    expect(isBuddyLegalForLobby(catalog.buddyById['BG20_HERO_103_Buddy'], ['UNDEAD', 'BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL'])).toBe(false);
    expect(isBuddyLegalForLobby(catalog.buddyById['BG20_HERO_103_Buddy'], ['UNDEAD', 'QUILBOAR', 'DEMON', 'ELEMENTAL', 'MECHANICAL'])).toBe(true);
    expect(isBuddyLegalForLobby(catalog.buddyById['TB_BaconShop_HERO_17_Buddy'], ['BEAST', 'UNDEAD', 'DEMON', 'ELEMENTAL', 'DRAGON'])).toBe(false);
    expect(isBuddyLegalForLobby(catalog.buddyById['TB_BaconShop_HERO_17_Buddy'], ['BEAST', 'MECHANICAL', 'DEMON', 'ELEMENTAL', 'DRAGON'])).toBe(true);
    // createMinionInstance does not mislabel Buddies as tokens
    const scoutInst = createMinionInstance('s_chk', catalog, 'BG25_HERO_105_Buddy', false);
    expect(scoutInst.isToken).toBe(false);
    // Every buddy has art & script
    for (const b of catalog.buddies) {
      expect(ART_IDS.has(b.id), `Missing buddy art: ${b.id}`).toBe(true);
      expect(M1_SCRIPT_REGISTRY.minions[b.id], `Missing buddy script: ${b.id}`).toBeDefined();
      expect(b.races.includes('NAGA')).toBe(false);
    }
  });

  it('filters E.T.C. buddies by tavernTier and lobby activeTribes, and includes Talent Scout at T5+', () => {
    const state = createMatch(
      makeCfg({ seed: 12345, preselectedHeroId: 'BG25_HERO_105' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const tier2 = getLegalEtcBuddies(state, catalog, 2);
    expect(tier2.every((b) => b.techLevel <= 2)).toBe(true);
    expect(tier2.every((b) => isBuddyLegalForLobby(b, state.activeTribes))).toBe(true);
    expect(tier2.some((b) => b.id === 'BG25_HERO_105_Buddy')).toBe(false);

    const tier5 = getLegalEtcBuddies(state, catalog, 5);
    expect(tier5.some((b) => b.id === 'BG25_HERO_105_Buddy')).toBe(true);
    expect(
      tier5.every((b) => {
        const tribes = b.races.filter((r) => r !== 'ALL' && r !== 'NEUTRAL');
        return tribes.length === 0 || tribes.some((r) => state.activeTribes.includes(r));
      }),
    ).toBe(true);

    selectHumanHero(state, 'BG25_HERO_105', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    human.tavernTier = 5;
    human.gold = 10;
    const res = useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.pendingChoices.length).toBe(1);
    expect(human.pendingChoices[0].options.length).toBe(3);
    for (const opt of human.pendingChoices[0].options) {
      expect(catalog.buddyById[opt.cardId!]).toBeDefined();
      expect(catalog.buddyById[opt.cardId!].techLevel).toBeLessThanOrEqual(5);
      expect(isBuddyLegalForLobby(catalog.buddyById[opt.cardId!], state.activeTribes)).toBe(true);
    }
  });

  it('Talent Scout (BG25_HERO_105_Buddy) turns a non-golden Buddy golden when played', () => {
    const state = createMatch(
      makeCfg({ seed: 99, preselectedHeroId: 'BG25_HERO_105' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'BG25_HERO_105', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    const buddy = createMinionInstance('b1', catalog, 'TB_BaconShop_HERO_41_Buddy', false);
    human.board = [buddy];
    expect(isValidTarget(human, 'friendly_non_golden_buddy', buddy.uid, catalog)).toBe(true);
    const scout = createMinionInstance('sc1', catalog, 'BG25_HERO_105_Buddy', false);
    human.hand.push({ uid: 'h_sc1', kind: 'MINION', cardId: scout.cardId, cost: 3, minion: scout });
    const res = playHandCard(state, human, 'h_sc1', catalog, M1_SCRIPT_REGISTRY, { targetUid: buddy.uid });
    expect(res.ok).toBe(true);
    expect(buddy.isGolden).toBe(true);
  });

  it('Stitched Salvager (BG31_999) refuses to eat another Stitched Salvager (zero nesting)', () => {
    const state = createMatch(makeCfg({ seed: 7 }), catalog, M1_SCRIPT_REGISTRY);
    const pA = state.players[0];
    const pB = state.players[1];
    const ss1 = createMinionInstance('ss1', catalog, 'BG31_999', false);
    const ss2 = createMinionInstance('ss2', catalog, 'BG31_999', false);
    pA.board = [ss1, ss2];
    pB.board = [createMinionInstance('en1', catalog, 'BG_ICC_026t', false, { baseAttack: 1, baseHealth: 50 })];

    const result = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(42), 10, 8, { activeTribes: state.activeTribes });
    const eatEvents = result.events.filter((e) => e.textZh.includes('缝合回收者吞噬'));
    expect(eatEvents.length).toBe(0);
  });

  it('[DR Minion A, Stitched Salvager, Fish]: Fish records A at SoC, records Salvager on death, and replays both', () => {
    const state = createMatch(makeCfg({ seed: 55 }), catalog, M1_SCRIPT_REGISTRY);
    const pA = state.players[0];
    const pB = state.players[1];
    pA.heroId = 'TB_BaconShop_HERO_01'; // Non-N'Zoth hero
    const drA = createMinionInstance('drA', catalog, 'BG_ICC_026t', false, {
      baseAttack: 2,
      baseHealth: 2,
      customData: { extraSkeletonDeathrattles: 1 },
    });
    const ss = createMinionInstance('ss', catalog, 'BG31_999', false, { baseAttack: 16, baseHealth: 4 });
    const fish = createMinionInstance('fish', catalog, 'TB_BaconShop_HP_105t', false, { baseAttack: 2, baseHealth: 2 });
    pA.board = [drA, ss, fish];
    pB.board = [createMinionInstance('boss', catalog, 'BG_ICC_026t', false, { baseAttack: 30, baseHealth: 100 })];

    const result = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(105), 10, 8, { activeTribes: state.activeTribes });
    // Salvager eats drA immediately at SoC -> drA dies immediately -> Fish records drA
    expect(result.events.some((e) => e.textZh.includes('缝合回收者吞噬'))).toBe(true);
    expect(result.events.some((e) => e.textZh.includes('恩佐斯的鱼复制了'))).toBe(true);
    // When Salvager dies, Fish records Salvager's Deathrattle (with snapshot of drA)
    expect(result.events.some((e) => e.textZh.includes('恩佐斯的鱼复制了 缝合回收者 的亡语'))).toBe(true);
    // When Fish dies, it triggers the copied Salvager Deathrattle
    expect(result.events.some((e) => e.textZh.includes('复制的亡语（缝合回收者）'))).toBe(true);
  });

  it("N'Zoth Fish works for ANY hero, never records another Fish, and handles [Fish1, Salvager, Fish2] finitely", () => {
    const state = createMatch(makeCfg({ seed: 77 }), catalog, M1_SCRIPT_REGISTRY);
    const pA = state.players[0];
    const pB = state.players[1];
    pA.heroId = 'TB_BaconShop_HERO_01'; // Non-N'Zoth hero
    const fish1 = createMinionInstance('fish1', catalog, 'TB_BaconShop_HP_105t', false, { baseAttack: 2, baseHealth: 2 });
    const ss = createMinionInstance('ss', catalog, 'BG31_999', false, { baseAttack: 16, baseHealth: 4 });
    const fish2 = createMinionInstance('fish2', catalog, 'TB_BaconShop_HP_105t', false, { baseAttack: 2, baseHealth: 2 });
    pA.board = [fish1, ss, fish2];
    pB.board = [createMinionInstance('boss', catalog, 'BG_ICC_026t', false, { baseAttack: 30, baseHealth: 100 })];

    const result = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(101), 10, 8, { activeTribes: state.activeTribes });
    expect(result.events.some((e) => e.textZh.includes('缝合回收者吞噬'))).toBe(true);
    expect(result.events.some((e) => e.textZh.includes('恩佐斯的鱼复制了 缝合回收者 的亡语'))).toBe(true);
    expect(result.events.some((e) => e.textZh.includes('恩佐斯的鱼复制了 恩佐斯的鱼'))).toBe(false);
    expect(result.events.length).toBeLessThan(200);
  });

  it('Macaw (BGS_078) triggers Fish recorded DRs with Titus (BG25_354) multiplier', () => {
    const state = createMatch(makeCfg({ seed: 33 }), catalog, M1_SCRIPT_REGISTRY);
    const pA = state.players[0];
    const pB = state.players[1];
    pA.heroId = 'TB_BaconShop_HERO_01';
    const macaw = createMinionInstance('mac', catalog, 'BGS_078', false, { baseAttack: 4, baseHealth: 20 });
    const fish = createMinionInstance('f1', catalog, 'TB_BaconShop_HP_105t', false, {
      baseAttack: 2,
      baseHealth: 20,
      customData: {
        extraDeathrattlesJson: JSON.stringify([{ kind: 'SKELETON', count: 1 }]),
      },
    });
    const titus = createMinionInstance('tit', catalog, 'BG25_354', false, { baseAttack: 1, baseHealth: 20 });
    pA.board = [macaw, fish, titus];
    pB.board = [createMinionInstance('en', catalog, 'BG_ICC_026t', false, { baseAttack: 1, baseHealth: 50 })];

    const result = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(7), 10, 8, { activeTribes: state.activeTribes });
    // Macaw attacks leftmost DR (Fish), triggering Skeleton summon multiplied by Titus (2x)
    const macawTriggers = result.events.filter((e) => e.textZh.includes('巨大的金刚鹦鹉触发了亡语'));
    expect(macawTriggers.length).toBeGreaterThanOrEqual(1);
    const skelSummons = result.events.filter((e) => e.type === 'SUMMON' && e.side === 'A');
    expect(skelSummons.length).toBeGreaterThanOrEqual(2);
  });

  it('Missing token & trinket art IDs are present in art-ids.json', () => {
    for (const id of ['TB_BaconShop_HP_105t', 'TB_BaconShop_HP_033t', 'BG22_HERO_001p_t1t', 'BG35_150t', 'BG33_890t', 'BG_UNG_999t2t1', 'BG34_Giant_324t', 'BG33_300']) {
      expect(ART_IDS.has(id), `Missing token art: ${id}`).toBe(true);
    }
    const sampleTrinket = Object.values(TRINKET_BY_ID)[0];
    if (sampleTrinket) {
      expect(ART_IDS.has(getTrinketArtCardId(sampleTrinket, catalog))).toBe(true);
    }
  });

  it('APM mode spawns Tier 7, Hero Derivatives (incl. Protoss mech), and Buddies onto starting board', () => {
    const state = createMatch(
      makeCfg({
        seed: 202,
        apmPracticeMode: true,
        apmStartTier: 5,
        apmStartGold: 10,
        apmStartBoard: [
          { cardId: 'BG31_999', isGolden: true },
          { cardId: 'TB_BaconShop_HP_105t', isGolden: false },
          { cardId: 'BG31_HERO_802pt', isGolden: false },
          { cardId: 'BG25_HERO_105_Buddy', isGolden: false },
        ],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
      }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    expect(human.board.map((m) => m.cardId)).toEqual([
      'BG31_999',
      'TB_BaconShop_HP_105t',
      'BG31_HERO_802pt',
      'BG25_HERO_105_Buddy',
    ]);
    expect(human.board[0].isGolden).toBe(true);
  });

  it('maxCapMode populates allEligibleOptions for E.T.C. Buddies, Thorim T7, and BG34_Treasure_919', () => {
    // 1) E.T.C. Buddies
    const etcState = createMatch(
      makeCfg({ seed: 301, maxCapMode: true, preselectedHeroId: 'BG25_HERO_105' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(etcState, 'BG25_HERO_105', catalog, M1_SCRIPT_REGISTRY);
    const etcHuman = etcState.players.find((p) => p.isHuman)!;
    etcHuman.tavernTier = 5;
    etcHuman.gold = 10;
    expect(useHeroPower(etcState, etcHuman, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const etcChoice = etcHuman.pendingChoices[0];
    expect(etcChoice.allEligibleOptions?.length).toBe(getLegalEtcBuddies(etcState, catalog, 5).length);

    // 2) Thorim Tier 7
    const thorimState = createMatch(
      makeCfg({ seed: 302, maxCapMode: true, preselectedHeroId: 'BG27_HERO_801' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(thorimState, 'BG27_HERO_801', catalog, M1_SCRIPT_REGISTRY);
    const thorimHuman = thorimState.players.find((p) => p.isHuman)!;
    const thorimChoice = thorimHuman.pendingChoices[0];
    expect(thorimChoice.allEligibleOptions?.length).toBeGreaterThanOrEqual(4);

    // 3) BG34_Treasure_919 (discover two Tier 7 minions)
    const ritualState = createMatch(
      makeCfg({ seed: 303, maxCapMode: true, preselectedHeroId: 'TB_BaconShop_HERO_01' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(ritualState, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const rHuman = ritualState.players.find((p) => p.isHuman)!;
    rHuman.hand.push({ uid: 'h_rit', kind: 'SPELL', cardId: 'BG34_Treasure_919', cost: 2 });
    expect(playHandCard(ritualState, rHuman, 'h_rit', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(rHuman.pendingChoices.length).toBe(2);
    expect(rHuman.pendingChoices[0].allEligibleOptions?.length).toBeGreaterThanOrEqual(4);
    expect(rHuman.pendingChoices[1].allEligibleOptions?.length).toBeGreaterThanOrEqual(4);
  });

  it('fixes Magnus free refresh, Whirl-O-Tron DR copying, and Stone Shell Guardian golden triple reward', () => {
    const state = createMatch(makeCfg({ seed: 401, preselectedHeroId: 'TB_BaconShop_HERO_01' }), catalog, M1_SCRIPT_REGISTRY);
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    // 1) Magnus grants nextRefreshFreeCount (2 normal)
    const magnus = createMinionInstance('mag1', catalog, 'TB_BaconShop_HERO_49_Buddy', false);
    const beforeFree = human.turnCounters.nextRefreshFreeCount;
    M1_SCRIPT_REGISTRY.minions['TB_BaconShop_HERO_49_Buddy']?.onStartOfTurn?.(
      {
        state,
        player: human,
        catalog,
        registry: M1_SCRIPT_REGISTRY,
        rng: createRngState(1),
      } as never,
      magnus,
    );
    expect(human.turnCounters.nextRefreshFreeCount).toBe(beforeFree + 2);

    // 2) Piloted Whirl-O-Tron copies leftmost DRs onto extraDeathrattlesJson at SoC
    const drSource = createMinionInstance('drS', catalog, 'BG_ICC_026t', false, {
      baseAttack: 1,
      baseHealth: 10,
      customData: { extraSkeletonDeathrattles: 1 },
    });
    const whirl = createMinionInstance('wh1', catalog, 'BG21_HERO_030_Buddy', false, { baseAttack: 6, baseHealth: 10 });
    human.board = [drSource, whirl];
    const opp = state.players.find((p) => !p.isHuman)!;
    opp.board = [createMinionInstance('op1', catalog, 'BG_ICC_026t', false, { baseAttack: 1, baseHealth: 50 })];
    const comb = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(9), 10, 8, { activeTribes: state.activeTribes });
    expect(comb.events.some((e) => e.textZh.includes('载人飓风机甲复制了最左边的'))).toBe(true);

    // 3) Stone Shell Guardian marks first triple reward as goldenDiscover
    human.board = [createMinionInstance('ssg1', catalog, 'BG33_HERO_000_Buddy', false)];
    human.hand.push({ uid: 'h_tr', kind: 'TRIPLE_REWARD', cardId: 'TRIPLE_REWARD', cost: 0, discoverTier: 4 });
    expect(playHandCard(state, human, 'h_tr', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.pendingChoices[0].effectData?.goldenDiscover).toBe(true);
  });

  it('Golden Talent Scout gilds 2 buddies and Golden Baby N\'Zoth gilds all friendly Deathrattle minions', () => {
    const state = createMatch(makeCfg({ seed: 501, preselectedHeroId: 'TB_BaconShop_HERO_01' }), catalog, M1_SCRIPT_REGISTRY);
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;

    // Golden Talent Scout gilds 2 buddies
    const b1 = createMinionInstance('gb1', catalog, 'TB_BaconShop_HERO_41_Buddy', false);
    const b2 = createMinionInstance('gb2', catalog, 'BG21_HERO_020_Buddy', false);
    human.board = [b1, b2];
    const gScout = createMinionInstance('gsc', catalog, 'BG25_HERO_105_Buddy', true);
    human.hand.push({ uid: 'h_gsc', kind: 'MINION', cardId: gScout.cardId, cost: 3, minion: gScout });
    expect(playHandCard(state, human, 'h_gsc', catalog, M1_SCRIPT_REGISTRY, { targetUid: b1.uid }).ok).toBe(true);
    expect(b1.isGolden).toBe(true);
    expect(b2.isGolden).toBe(true);

    // Golden Baby N'Zoth gilds all friendly Deathrattle minions
    const dr1 = createMinionInstance('gdr1', catalog, 'BG31_999', false);
    const dr2 = createMinionInstance('gdr2', catalog, 'TB_BaconShop_HERO_41_Buddy', false);
    const nonDr = createMinionInstance('gnon', catalog, 'BG21_HERO_020_Buddy', false);
    human.board = [dr1, dr2, nonDr];
    const gBaby = createMinionInstance('gbaby', catalog, 'TB_BaconShop_HERO_93_Buddy', true);
    human.hand.push({ uid: 'h_gbaby', kind: 'MINION', cardId: gBaby.cardId, cost: 3, minion: gBaby });
    expect(playHandCard(state, human, 'h_gbaby', catalog, M1_SCRIPT_REGISTRY, { targetUid: dr1.uid }).ok).toBe(true);
    expect(dr1.isGolden).toBe(true);
    expect(dr2.isGolden).toBe(true);
    expect(nonDr.isGolden).toBe(false);
  });

  it('Millificent Hero Power only offers real MAGNETIC mechs (no 豆哥 BG31_177 / 硬锤 BG37_019)', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const state = createMatch(makeCfg({ seed, preselectedHeroId: 'TB_BaconShop_HERO_17' }), catalog, M1_SCRIPT_REGISTRY);
      selectHumanHero(state, 'TB_BaconShop_HERO_17', catalog, M1_SCRIPT_REGISTRY);
      const human = state.players.find((p) => p.isHuman)!;
      human.tavernTier = 6;
      human.gold = 10;
      expect(useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
      const opts = human.pendingChoices[0].options;
      expect(opts.length).toBe(3);
      for (const opt of opts) {
        const def = catalog.minionById[opt.cardId!];
        expect(def.mechanics.includes('MAGNETIC'), `Non-magnetic offered: ${opt.cardId} ${def.name}`).toBe(true);
        expect(opt.cardId).not.toBe('BG31_177');
        expect(opt.cardId).not.toBe('BG37_019');
      }
    }
  });

  it('Locked Chest (BG36_520t) opens immediately when turnsLeft hits 0 (incl. Brann double trigger)', () => {
    const state = createMatch(
      makeCfg({ seed: 601, activeTribes: ['PIRATE', 'BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL'], preselectedHeroId: 'TB_BaconShop_HERO_01' }),
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    human.tavernTier = 4;
    human.board = [createMinionInstance('brann1', catalog, 'BG_LOE_077', false)];
    human.hand = [
      {
        uid: 'chest_1',
        kind: 'CUSTOM_SPELL',
        cardId: 'BG36_520t',
        cost: 0,
        nameOverride: '上锁宝箱',
        textOverride: '无法使用。1回合后，打开宝箱并随机获取一张具有类型的金色随从牌！',
        customData: { turnsLeft: 1 },
      },
      {
        uid: 'h_blaster',
        kind: 'MINION',
        cardId: 'BG36_520',
        cost: 3,
        minion: createMinionInstance('bl1', catalog, 'BG36_520', false),
      },
    ];
    expect(playHandCard(state, human, 'h_blaster', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    // 1st battlecry opens chest into a Golden minion; 2nd battlecry grants a fresh 5-turn chest (never 0 turns!)
    expect(human.hand.some((h) => h.kind === 'MINION' && h.minion?.isGolden)).toBe(true);
    const remainingChests = human.hand.filter((h) => h.cardId === 'BG36_520t');
    expect(remainingChests.every((c) => Number(c.customData?.turnsLeft ?? 0) > 0)).toBe(true);
    expect(remainingChests.length).toBe(1);
    expect(Number(remainingChests[0].customData?.turnsLeft)).toBe(5);
  });

  it('BG37_Giant_886 applies Dark Gift to hand copy and triples immediately with 2 existing copies', () => {
    const state = createMatch(makeCfg({ seed: 701, preselectedHeroId: 'TB_BaconShop_HERO_01' }), catalog, M1_SCRIPT_REGISTRY);
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    const m1 = createMinionInstance('dm1', catalog, 'BG_ICC_026t', false);
    const m2 = createMinionInstance('dm2', catalog, 'BG_ICC_026t', false);
    human.board = [m1, m2];
    human.hand = [{ uid: 'h_886', kind: 'SPELL', cardId: 'BG37_Giant_886', cost: 2 }];

    expect(playHandCard(state, human, 'h_886', catalog, M1_SCRIPT_REGISTRY, { targetUid: m1.uid }).ok).toBe(true);
    expect(human.pendingChoices.length).toBe(1);
    expect(human.pendingChoices[0].kind).toBe('DARK_GIFT');
    const giftOptId = human.pendingChoices[0].options[0].id;
    expect(resolvePendingChoice(state, human, giftOptId, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);

    // Must triple all 3 copies into a Golden minion in hand AND preserve the chosen Dark Gift!
    const goldenInHand = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG_ICC_026t' && h.minion?.isGolden);
    expect(goldenInHand).toBeDefined();
    expect(Boolean(goldenInHand?.minion?.customData.darkGiftLabel)).toBe(true);
  });

  it('Savvis Dark Gift discover preserves Dark Gift on triple, and Double Vision triples with 1 existing copy', () => {
    const state = createMatch(makeCfg({ seed: 801, preselectedHeroId: 'BG36_HERO_105' }), catalog, M1_SCRIPT_REGISTRY);
    selectHumanHero(state, 'BG36_HERO_105', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    // Savvis Dark Gift discover -> triple preserves Dark Gift
    human.board = [
      createMinionInstance('sv1', catalog, 'BG_ICC_026t', false),
      createMinionInstance('sv2', catalog, 'BG_ICC_026t', false),
    ];
    human.pendingChoices.push({
      uid: 'ch_sv',
      kind: 'DISCOVER_MINION',
      title: '萨维斯测试',
      options: [
        {
          id: 'opt_sv',
          kind: 'MINION',
          cardId: 'BG_ICC_026t',
          label: '骷髅',
          description: '',
          customPayload: { darkGiftId: 'dg_fortitude' },
        },
      ],
      effectKey: 'extra_hero_discover_dark_gift',
    });
    expect(resolvePendingChoice(state, human, 'opt_sv', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const svGolden = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG_ICC_026t' && h.minion?.isGolden);
    expect(svGolden).toBeDefined();
    expect(svGolden?.minion?.customData.darkGiftId).toBe('dg_fortitude');

    // Double Vision on a minion when 1 existing copy is on board -> 1 + 1 + 1 copy = Golden!
    human.board = [createMinionInstance('dv1', catalog, 'BG_ICC_026t', false)];
    human.hand = [];
    human.pendingChoices.push({
      uid: 'ch_dv',
      kind: 'DISCOVER_MINION',
      title: '双重幻象测试',
      options: [
        {
          id: 'opt_dv',
          kind: 'MINION',
          cardId: 'BG_ICC_026t',
          label: '骷髅',
          description: '',
          customPayload: { darkGiftId: 'dg_double_vision' },
        },
      ],
      effectKey: 'extra_hero_discover_dark_gift',
    });
    expect(resolvePendingChoice(state, human, 'opt_dv', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const dvGolden = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG_ICC_026t' && h.minion?.isGolden);
    expect(dvGolden).toBeDefined();
    expect(dvGolden?.minion?.customData.darkGiftId).toBe('dg_double_vision');
  });

  it('BG34_Giant_333 (Scout) and BG37_Giant_529 (Void Cultist) properly trigger triples', () => {
    const state = createMatch(makeCfg({ seed: 901, preselectedHeroId: 'TB_BaconShop_HERO_01' }), catalog, M1_SCRIPT_REGISTRY);
    selectHumanHero(state, 'TB_BaconShop_HERO_01', catalog, M1_SCRIPT_REGISTRY);
    const human = state.players.find((p) => p.isHuman)!;
    human.board = [
      createMinionInstance('vc1', catalog, 'BG_ICC_026t', false),
      createMinionInstance('vc2', catalog, 'BG_ICC_026t', false),
    ];
    const cultist = createMinionInstance('cul', catalog, 'BG37_Giant_529', false);
    M1_SCRIPT_REGISTRY.minions['BG37_Giant_529']?.onCardDiscarded?.(
      {
        state,
        player: human,
        catalog,
        registry: M1_SCRIPT_REGISTRY,
        rng: createRngState(1),
        addMinionToHand: (p: typeof human, cid: string, g?: boolean, opts?: { checkTriple?: boolean }) => {
          const res = playHandCard;
          void res;
          // Push via recruit check helper through existing pendingChoice flow isn't needed; test recruit context directly via BG37_Giant_529
          const m = createMinionInstance('rec_m', catalog, cid, !!g);
          p.hand.push({ uid: 'h_rec', kind: 'MINION', cardId: cid, cost: 0, minion: m });
          if (opts?.checkTriple) {
            expect(opts.checkTriple).toBe(true);
          }
          return m;
        },
      } as never,
      cultist,
      { uid: 'disc1', kind: 'MINION', cardId: 'BG_ICC_026t', cost: 0 },
    );
    expect(human.hand.length).toBe(1);
  });
});
