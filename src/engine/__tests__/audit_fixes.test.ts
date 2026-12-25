import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import artIdsRaw from '../../data/art-ids.json';
import enCardsRaw from '../../data/en-cards.json';
import { getDynamicHeroPowerText, getDynamicMinionText, getDynamicSpellText } from '../dynamicCardText';
import { MIDGAME_BANNED_HERO_IDS, SECOND_HP_TO_HERO_ID, isHeroLegalForMidgameDiscover } from '../constants';
import { DENATHRIUS_QUEST_POOL, DENATHRIUS_REWARD_POOL } from '../quests';
import { DARK_GIFT_OPTIONS, isTimewarpedCardLegalForLobby } from '../timewarped';
import { TRINKET_BY_ID, rollTrinketOptions } from '../trinkets';
import { locDarkGift } from '../../i18n';
import { simulateCombat } from '../combat';
import { createMinionInstance, hasKeyword } from '../enchantments';
import { createMatch, finishCombatAndAdvanceTurn, reconstructGhostPlayer } from '../match';
import { returnMinionToPool } from '../pool';
import { addPermBuff } from '../scripts/helpers';
import { buildRecruitContext, resolvePendingChoice } from '../recruit';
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

  it('respawns Reborn minions destroyed in Recruit phase without REBORN and preserves pool count', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    const undeadDef = catalog.minions.find((m) => m.races.includes('UNDEAD') && (state.minionPoolMax[m.id] ?? 0) > 0)!;
    const poolBefore = state.minionPool[undeadDef.id];
    const m = createMinionInstance('rb_test_1', catalog, undeadDef.id, false, {
      baseKeywords: ['REBORN'],
    });
    human.board = [m];

    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const ok = rCtx.destroyFriendlyMinionInRecruit(human, m.uid, '噬渊施法者');
    expect(ok).toBe(true);
    expect(human.board).toHaveLength(1);
    expect(human.board[0].cardId).toBe(undeadDef.id);
    expect(human.board[0].uid).not.toBe(m.uid);
    expect(hasKeyword(human.board[0], 'REBORN')).toBe(false);
    expect(human.board[0].rebornUsed).toBe(true);
    expect(state.minionPool[undeadDef.id]).toBe(poolBefore);

    // Ensure REBORN does NOT re-enable when entering subsequent combat
    const opp = state.players[1];
    opp.board = [createMinionInstance('opp_rb', catalog, 'BG_TTN_401', false, { baseAttack: 99, baseHealth: 99 })];
    const combRes = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(77), 6, 8, {
      recordEvents: true,
      activeTribes: state.activeTribes,
    });
    expect(combRes.events.some((e) => e.type === 'REBORN' && e.side === 'A')).toBe(false);
  });

  it('preserves permanent enchantments on rebornFullHealth in Recruit while stripping REBORN', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    const undeadDef = catalog.minions.find((m) => m.races.includes('UNDEAD') && (state.minionPoolMax[m.id] ?? 0) > 0)!;
    const m = createMinionInstance('rbf_test_1', catalog, undeadDef.id, false, {
      baseKeywords: ['TAUNT'],
      rebornFullHealth: true,
    });
    m.permanentEnchantments.push({
      id: 'enc_rb_1',
      sourceName: '测试附魔',
      attack: 10,
      health: 12,
      keywords: ['REBORN'],
    });
    human.board = [m];

    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    rCtx.destroyFriendlyMinionInRecruit(human, m.uid, '变装盗墓贼');
    expect(human.board).toHaveLength(1);
    const resp = human.board[0];
    expect(hasKeyword(resp, 'REBORN')).toBe(false);
    expect(resp.rebornFullHealth).toBe(false);
    expect(resp.permanentEnchantments.some((e) => e.attack === 10 && e.health === 12)).toBe(true);
  });

  it('does not overflow board on Recruit Reborn when board is full after Deathrattles', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    const undeadDef = catalog.minions.find((m) => m.races.includes('UNDEAD') && (state.minionPoolMax[m.id] ?? 0) > 0)!;
    const fillerId = catalog.minions.find((m) => m.id !== undeadDef.id)!.id;
    state.minionPool[undeadDef.id] = Math.max(0, state.minionPoolMax[undeadDef.id] - 1);
    const poolBefore = state.minionPool[undeadDef.id];
    const target = createMinionInstance('rb_full_t', catalog, undeadDef.id, false, {
      baseKeywords: ['REBORN'],
      customData: { extraSkeletonDeathrattles: 1 },
    });
    human.board = [
      target,
      ...Array.from({ length: 6 }, (_, i) => createMinionInstance(`fill_${i}`, catalog, fillerId, false)),
    ];

    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    rCtx.destroyFriendlyMinionInRecruit(human, target.uid, '墓地潜伏者');
    expect(human.board).toHaveLength(7);
    expect(human.board.some((m) => m.cardId === undeadDef.id)).toBe(false);
    expect(state.minionPool[undeadDef.id]).toBe(poolBefore + 1);
  });

  it('triggers magnetic out-of-combat deathrattle and Recruit death/DR listeners (BG32_172, BG37_042, BG37_876, BG34_Giant_609)', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    const mechHost = createMinionInstance('mh_dr', catalog, 'BG_TTN_401', false, {
      magneticAttachments: [{ cardId: 'BG32_172', isGolden: false, attack: 3, health: 3, keywords: [] }],
    });
    const crawler = createMinionInstance('cr_1', catalog, 'BG37_042', false);
    const shadow = createMinionInstance('sh_1', catalog, 'BG37_876', false);
    const cabra = createMinionInstance('cb_1', catalog, 'BG34_Giant_609', false);
    const drUndead = createMinionInstance('du_1', catalog, 'BG34_Giant_618', false);
    human.board = [mechHost, crawler, shadow, cabra, drUndead];

    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const atkBefore = Number(human.persistentData.undeadArmyAtk ?? 0);
    rCtx.destroyFriendlyMinionInRecruit(human, mechHost.uid, '测试');
    // Magnetic BG32_172 should summon an Astral Automaton (BG_TTN_401)
    expect(human.board.some((m) => m.cardId === 'BG_TTN_401')).toBe(true);
    // BG37_042 should advance mission progress on Recruit death
    expect(crawler.missionProgress).toBe(1);

    const beforeUndead = Number(human.persistentData.undeadArmyAtk ?? atkBefore);
    rCtx.destroyFriendlyMinionInRecruit(human, drUndead.uid, '测试');
    // BG37_876 should boost undeadArmyAtk when DR undead dies in Recruit
    expect(Number(human.persistentData.undeadArmyAtk ?? 0)).toBeGreaterThan(beforeUndead);
    // BG34_Giant_609 should permanently buff survivors (+4/+3)
    expect(cabra.permanentEnchantments.some((e) => e.attack === 4 && e.health === 3)).toBe(true);
  });

  it('fires onFriendlyBonusKeywordGained from addPermBuff and sets divineShieldLayers', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    let kwFired = '';
    const origHook = M1_SCRIPT_REGISTRY.minions.BG37_034?.onFriendlyBonusKeywordGained;
    const priest = createMinionInstance('pr_1', catalog, 'BG37_034', false);
    const target = createMinionInstance('tg_1', catalog, 'BG_TTN_401', false);
    human.board = [priest, target];
    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    if (origHook) {
      M1_SCRIPT_REGISTRY.minions.BG37_034.onFriendlyBonusKeywordGained = (c, s, r, kw) => {
        kwFired = kw;
        origHook(c, s, r, kw);
      };
    }
    try {
      addPermBuff(rCtx, target, 1, 1, '测试圣盾', ['DIVINE_SHIELD']);
      expect(target.divineShieldLayers).toBeGreaterThanOrEqual(1);
      if (origHook) expect(kwFired).toBe('DIVINE_SHIELD');
    } finally {
      if (origHook) M1_SCRIPT_REGISTRY.minions.BG37_034.onFriendlyBonusKeywordGained = origHook;
    }
  });

  it('initializes Thorim, N Zoth, and Malygos properly when discovered via Sir Finley on Turn 1', () => {
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    state.turn = 1;
    human.heroId = 'TB_BaconShop_HERO_40';
    human.primaryHeroPowerHeroId = null;
    human.board = [];
    human.hand = [];
    human.pendingChoices = [];
    human.heroPowerCustomData = { finleyDone: true };

    // 1) Finley picks Thorim (BG27_HERO_801)
    human.pendingChoices.push({
      uid: 'fin_thorim',
      kind: 'DISCOVER_HERO_POWER',
      title: '芬利爵士：发现一个新英雄技能',
      options: [{ id: 'BG27_HERO_801', kind: 'HERO_POWER', heroId: 'BG27_HERO_801', cardId: 'BG27_HERO_801p', label: '选定勇士', description: '' }],
      effectKey: 'EBG_Spell_037_HERO_POWER',
    });
    expect(resolvePendingChoice(state, human, 'BG27_HERO_801', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.primaryHeroPowerHeroId).toBe('BG27_HERO_801');
    expect(human.pendingChoices[0]?.effectKey).toBe('extra_hero_thorim_pick');
    expect(human.pendingChoices[0]?.options.length).toBeGreaterThan(0);

    // Pick first Tier-7 option -> locked in hand, then spend 60g via Thorim onGoldSpent -> unlocks!
    const t7OptId = human.pendingChoices[0].options[0].id;
    expect(resolvePendingChoice(state, human, t7OptId, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const lockedCard = human.hand.find((h) => h.minion?.customData.thorimLocked);
    expect(lockedCard).toBeDefined();
    expect(lockedCard!.lockedTurns).toBe(99);
    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    M1_SCRIPT_REGISTRY.heroes.BG27_HERO_801.onGoldSpent?.(rCtx, 60);
    expect(lockedCard!.lockedTurns).toBe(0);
    expect(lockedCard!.minion?.customData.thorimLocked).toBe(false);

    // 2) Finley picks N'Zoth (TB_BaconShop_HERO_93) -> spawns Fish on board
    human.board = [];
    human.pendingChoices = [{
      uid: 'fin_nzoth',
      kind: 'DISCOVER_HERO_POWER',
      title: '芬利爵士：发现一个新英雄技能',
      options: [{ id: 'TB_BaconShop_HERO_93', kind: 'HERO_POWER', heroId: 'TB_BaconShop_HERO_93', cardId: 'TB_BaconShop_HP_105', label: '恩佐斯化身', description: '' }],
      effectKey: 'EBG_Spell_037_HERO_POWER',
    }];
    expect(resolvePendingChoice(state, human, 'TB_BaconShop_HERO_93', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.board.some((m) => m.cardId === 'TB_BaconShop_HP_105t')).toBe(true);

    // 3) Finley picks Malygos (TB_BaconShop_HERO_58) -> usesPerTurn = 2
    human.pendingChoices = [{
      uid: 'fin_maly',
      kind: 'DISCOVER_HERO_POWER',
      title: '芬利爵士：发现一个新英雄技能',
      options: [{ id: 'TB_BaconShop_HERO_58', kind: 'HERO_POWER', heroId: 'TB_BaconShop_HERO_58', cardId: 'TB_BaconShop_HP_065', label: '奥术变易', description: '' }],
      effectKey: 'EBG_Spell_037_HERO_POWER',
    }];
    expect(resolvePendingChoice(state, human, 'TB_BaconShop_HERO_58', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.heroPowerUsesLeft).toBe(2);
  });

  it('ships complete official enUS translations and clean English dynamic card text', () => {
    const enCards = enCardsRaw as Record<string, { n?: string; t?: string; hpn?: string; hpt?: string }>;
    const assertHasEn = (id: string, kind: string) => {
      const entry = enCards[id];
      expect(entry, `missing enUS entry for ${kind} ${id}`).toBeDefined();
      expect(entry?.n?.trim().length ?? 0, `empty enUS name for ${kind} ${id}`).toBeGreaterThan(0);
    };

    for (const h of catalog.heroes) assertHasEn(h.id, 'hero');
    for (const m of catalog.minions) assertHasEn(m.id, 'minion');
    for (const s of catalog.tavernSpells) assertHasEn(s.id, 'tavernSpell');
    for (const m of catalog.tier7Minions) assertHasEn(m.id, 'tier7');
    for (const c of catalog.timewarpedMinor) assertHasEn(c.id, 'twMinor');
    for (const c of catalog.timewarpedMajor) assertHasEn(c.id, 'twMajor');
    for (const tr of Object.values(TRINKET_BY_ID)) assertHasEn(tr.id, 'trinket');

    const cjk = /[\u4e00-\u9fff]/;
    const state = makeTestMatch();
    const human = state.players.find((p) => p.isHuman)!;
    human.persistentData.bloodGemBonusAtk = 3;
    human.persistentData.bloodGemBonusHp = 2;

    const gemText = getDynamicSpellText('BG20_GEM', human, catalog, enCards.BG20_GEM?.t ?? '', undefined, 'en');
    expect(gemText).toContain('+4/+3');
    expect(cjk.test(gemText)).toBe(false);

    const balladist = createMinionInstance('bal_en', catalog, 'BG26_814', false);
    const balText = getDynamicMinionText(balladist, human, catalog, enCards.BG26_814?.t ?? '', 'en');
    expect(cjk.test(balText)).toBe(false);

    const dgMinion = createMinionInstance('dg_en', catalog, 'BG_TTN_401', false);
    dgMinion.customData.darkGiftLabel = '时空倒转';
    dgMinion.customData.darkGiftDesc = '你的回合结束效果会触发两次。';
    const dgText = getDynamicMinionText(dgMinion, human, catalog, enCards.BG_TTN_401?.t ?? '', 'en');
    expect(cjk.test(dgText)).toBe(false);

    const denText = getDynamicHeroPowerText('BG24_HERO_100', human, enCards.BG24_HERO_100?.hpt ?? '', 'en');
    expect(cjk.test(denText)).toBe(false);

    // All 24 Denathrius quests & rewards must exist in en-cards.json with zero placeholders
    for (const q of DENATHRIUS_QUEST_POOL) assertHasEn(q.id, 'denathriusQuest');
    for (const r of DENATHRIUS_REWARD_POOL) assertHasEn(r.id, 'denathriusReward');
    for (const [id, entry] of Object.entries(enCards)) {
      if (entry.n) expect(entry.n, `dirty name placeholder on ${id}`).not.toMatch(/\[x\]|\{0\}/);
      if (entry.t) expect(entry.t, `dirty text placeholder on ${id}`).not.toMatch(/\[x\]|\{0\}/);
    }

    // All 37 Dark Gifts must have English translations with no CJK residue
    for (const dg of DARK_GIFT_OPTIONS) {
      const tr = locDarkGift(dg.label, dg.description, 'en');
      expect(cjk.test(tr.label), `untranslated dark gift label: ${dg.id} ${dg.label}`).toBe(false);
      expect(cjk.test(tr.desc), `untranslated dark gift desc: ${dg.id} ${dg.description}`).toBe(false);
    }
  });

  it('enforces Second Hero Power and Genn Greymane / mid-game Hero Power pool restrictions', () => {
    const elemLobby = ['ELEMENTAL', 'BEAST', 'DEMON', 'DRAGON', 'MECHANICAL'];
    const abLobby = ['ABERRATION', 'BEAST', 'DEMON', 'DRAGON', 'MECHANICAL'];
    const state = makeTestMatch(elemLobby);
    const human = state.players.find((p) => p.isHuman)!;

    const getSpell = (id: string) => catalog.timewarpedMinor.find((c) => c.id === id)!;
    // Zephrys banned in Elemental lobbies
    expect(isTimewarpedCardLegalForLobby(getSpell('BG34_HeroPowerSpell_012'), elemLobby, false, null, null, 6, human)).toBe(false);
    // Sylvanas banned in Aberration lobbies
    expect(isTimewarpedCardLegalForLobby(getSpell('BG34_HeroPowerSpell_017'), abLobby, false, null, null, 6, human)).toBe(false);
    // Buttons & Murozond banned at Turn >= 8
    expect(isTimewarpedCardLegalForLobby(getSpell('BG37_HeroPowerSpell_003'), elemLobby, false, null, null, 8, human)).toBe(false);
    expect(isTimewarpedCardLegalForLobby(getSpell('BG37_HeroPowerSpell_004'), elemLobby, false, null, null, 8, human)).toBe(false);
    expect(isTimewarpedCardLegalForLobby(getSpell('BG37_HeroPowerSpell_003'), elemLobby, false, null, null, 6, human)).toBe(true);
    // Duplicate of current primary HP banned
    expect(isTimewarpedCardLegalForLobby(getSpell('BG34_HeroPowerSpell_006'), elemLobby, false, 'TB_BaconShop_HP_010', null, 6, human)).toBe(false);
    // Double Time banned with Pilfered Lamps
    human.persistentData.denathriusRewardId = 'BG24_Reward_350';
    expect(isTimewarpedCardLegalForLobby(getSpell('BG37_HeroPowerSpell_001'), elemLobby, false, null, null, 6, human)).toBe(false);
    delete human.persistentData.denathriusRewardId;
    // Revitalizing Light excluded when player already has a second HP
    human.secondHeroPowerId = 'TB_BaconShop_HP_010';
    for (let i = 0; i < 20; i++) {
      const opts = rollTrinketOptions(state, human, catalog, 'LESSER', 4, 0);
      expect(opts.some((o) => o.id === 'BG36_MagicItem_411')).toBe(false);
    }
    human.secondHeroPowerId = null;

    // Mid-game Discover pool bans Start-of-Game, Eternus, Nguyen (for Genn), past-turn heroes, and off-tribe heroes
    for (const banned of MIDGAME_BANNED_HERO_IDS) {
      expect(isHeroLegalForMidgameDiscover(banned, elemLobby, 4, { forGenn: true })).toBe(false);
    }
    expect(isHeroLegalForMidgameDiscover('BG20_HERO_202', elemLobby, 4, { forGenn: true })).toBe(false);
    expect(isHeroLegalForMidgameDiscover('BG30_HERO_304', elemLobby, 5, { forGenn: true })).toBe(false); // Marin deadline 5
    expect(isHeroLegalForMidgameDiscover('TB_BaconShop_HERO_91', elemLobby, 4, { forGenn: true })).toBe(false); // Zephrys in Elem lobby
    expect(isHeroLegalForMidgameDiscover('BG23_HERO_306', abLobby, 4, { forGenn: true })).toBe(false); // Sylvanas in Aberration lobby
    expect(isHeroLegalForMidgameDiscover('BG34_HERO_002', elemLobby, 4, { hasPilferedLamps: true })).toBe(false);

    // Genn Turn-4 two-step discovery: Choice 1 enqueues Choice 2 cleanly without duplicating Choice 1
    state.turn = 4;
    human.heroId = 'BG35_HERO_001';
    human.primaryHeroPowerHeroId = null;
    human.secondHeroPowerId = null;
    human.pendingChoices = [];
    human.heroPowerCustomData = {};
    const rCtx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    M1_SCRIPT_REGISTRY.heroes.BG35_HERO_001.onStartOfTurn?.(rCtx);
    expect(human.pendingChoices).toHaveLength(1);
    const firstOpt = human.pendingChoices[0].options[0];
    expect(resolvePendingChoice(state, human, firstOpt.id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.pendingChoices).toHaveLength(1);
    expect(human.pendingChoices[0].effectKey).toBe('extra_hero_grant_second_hp');
    for (const opt of human.pendingChoices[0].options) {
      expect(SECOND_HP_TO_HERO_ID[opt.id]).not.toBe(firstOpt.heroId);
    }
  });

  it('retains buffed tavishHp when Tavish Stormpike fires a loaded shop minion', () => {
    const state = makeTestMatch();
    const pA = state.players[0];
    const pB = state.players[1];
    pA.heroId = 'BG22_HERO_000';
    pA.board = [];
    pA.heroPowerCustomData = { tavishCardId: 'BG_TTN_401', tavishAtk: 17, tavishHp: 29 };
    pB.board = [createMinionInstance('tb_opp', catalog, 'BG_TTN_401', false, { baseAttack: 1, baseHealth: 1 })];
    const res = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(42), 5, 8, {
      recordEvents: true,
      activeTribes: state.activeTribes,
    });
    const spawnedEv = res.events.find((e) => e.boardA.some((m) => m.cardId === 'BG_TTN_401' && m.maxHealth === 29));
    expect(spawnedEv).toBeDefined();
  });
});
