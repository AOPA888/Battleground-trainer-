import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { simulateCombat } from '../combat';
import { computeEffectiveStats, createMinionInstance } from '../enchantments';
import {
  createMatch,
  endHumanRecruitAndRunCombats,
  finishCombatAndAdvanceTurn,
  selectHumanHero,
  startRecruitTurn,
} from '../match';
import { activateMinionAbility, buildRecruitContext, makeUid, playHandCard, resolvePendingChoice, runEndOfTurnEffects } from '../recruit';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import { getEligibleZerusPool } from '../timewarped';

function setupMatch(opts?: { seed?: number; activeTribes?: string[]; maxCapMode?: boolean }) {
  const catalog = getActiveCatalog();
  const activeTribes = opts?.activeTribes ?? ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'];
  const state = createMatch(
    {
      seed: opts?.seed ?? 99123,
      heroSelectMode: 'pick4',
      aiDifficulty: 'standard',
      trainingMode: true,
      turnTimerSeconds: null,
      activeTribes,
      maxCapMode: opts?.maxCapMode ?? false,
      keepSeedOnUndo: true,
    },
    catalog,
    M1_SCRIPT_REGISTRY,
  );
  selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
  const human = state.players.find((p) => p.isHuman)!;
  return { state, catalog, human };
}

describe('Timewarped Zerus (BG34_Giant_671) & Recent Combats History', () => {
  it('auto-triggers a 2-option transform at start of every turn on board, keeps stats, and has no manual activate button', () => {
    const { state, catalog, human } = setupMatch({ seed: 20261 });
    state.turn = 6;
    const z = createMinionInstance(makeUid(state, 'zer'), catalog, 'BG34_Giant_671', false);
    z.permanentEnchantments.push({
      id: makeUid(state, 'buff'),
      sourceName: '测试增益',
      attack: 10,
      health: 12,
    });
    human.board.push(z);

    expect(M1_SCRIPT_REGISTRY.minions['BG34_Giant_671']?.onActivate).toBeUndefined();
    const actRes = activateMinionAbility(state, human, z.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(actRes.ok).toBe(false);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(state.turn).toBe(7);
    expect(human.pendingChoices.length).toBe(1);
    const ch7 = human.pendingChoices[0];
    expect(ch7.effectKey).toBe('TW_ZEUS_TRANSFORM');
    expect(ch7.options.length).toBe(2);
    expect(ch7.effectData?.isGolden).toBe(false);
    const formA = ch7.options[0].cardId!;
    const res7 = resolvePendingChoice(state, human, ch7.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    expect(res7.ok).toBe(true);
    expect(z.cardId).toBe(formA);
    expect(z.customData.isTimewarpedZerus).toBe(true);
    expect(z.baseAttack).toBe(6);
    expect(z.baseHealth).toBe(6);
    expect(z.permanentEnchantments.reduce((s, e) => s + e.attack, 0)).toBe(10);
    expect(z.permanentEnchantments.reduce((s, e) => s + e.health, 0)).toBe(12);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(state.turn).toBe(8);
    expect(human.pendingChoices.length).toBe(1);
    const ch8 = human.pendingChoices[0];
    expect(ch8.options.every((o) => o.cardId !== formA)).toBe(true);
    const formB = ch8.options[0].cardId!;
    expect(resolvePendingChoice(state, human, ch8.options[0].id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(z.cardId).toBe(formB);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(state.turn).toBe(9);
    expect(human.timewarpSession).not.toBeNull();
    expect(human.pendingChoices.length).toBe(1);
    expect(human.pendingChoices[0].effectKey).toBe('TW_ZEUS_TRANSFORM');
    expect(human.pendingChoices[0].options.every((o) => o.cardId !== formB)).toBe(true);
    expect(resolvePendingChoice(state, human, human.pendingChoices[0].options[0].id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.pendingChoices.length).toBe(0);
    expect(human.timewarpSession).not.toBeNull();
  });

  it('excludes self, Timewarped Sr. Scout (BG37_Giant_895), Mission minions, off-tribe cards, and current form', () => {
    const { state, catalog, human } = setupMatch({
      seed: 20262,
      activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'],
    });
    const pool = getEligibleZerusPool(state, human, catalog, 'BG34_Giant_042');
    expect(pool.length).toBeGreaterThan(2);
    expect(pool.some((c) => c.id === 'BG34_Giant_671')).toBe(false);
    expect(pool.some((c) => c.id === 'BG37_Giant_895')).toBe(false);
    expect(pool.some((c) => c.id === 'BG34_Giant_042')).toBe(false);
    expect(pool.some((c) => c.text.includes('使命'))).toBe(false);
    const activeSet = new Set(state.activeTribes);
    for (const c of pool) {
      if (c.races.length > 0 && !c.races.includes('ALL')) {
        expect(c.races.some((r) => activeSet.has(r))).toBe(true);
      }
      if (c.assocRaces.length > 0) {
        expect(c.assocRaces.some((r) => activeSet.has(r))).toBe(true);
      }
    }
  });

  it('auto-triggers in hand, keeps hand buffs, and continues transforming after being played on board', () => {
    const { state, catalog, human } = setupMatch({ seed: 20263 });
    const z = createMinionInstance(makeUid(state, 'zh'), catalog, 'BG34_Giant_671', false);
    z.permanentEnchantments.push({ id: makeUid(state, 'hb'), sourceName: '手牌增益', attack: 7, health: 9 });
    const hcUid = makeUid(state, 'hc');
    human.hand.push({ uid: hcUid, kind: 'MINION', cardId: 'BG34_Giant_671', cost: 0, minion: z });

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    const ch = human.pendingChoices[0];
    const handForm = ch.options[0].cardId!;
    expect(resolvePendingChoice(state, human, ch.options[0].id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.hand[0].cardId).toBe(handForm);
    expect(human.hand[0].minion?.customData.isTimewarpedZerus).toBe(true);

    expect(playHandCard(state, human, hcUid, catalog, M1_SCRIPT_REGISTRY, { insertIndex: 0 }).ok).toBe(true);
    expect(human.board.find((m) => m.uid === z.uid)?.customData.isTimewarpedZerus).toBe(true);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(human.pendingChoices[0].options.every((o) => o.cardId !== handForm)).toBe(true);
  });

  it('offers Golden Minor Timewarped minions for Golden Zerus while keeping 12/12 + buffs and sets isGolden in effectData', () => {
    const { state, catalog, human } = setupMatch({ seed: 20264 });
    const gz = createMinionInstance(makeUid(state, 'gz'), catalog, 'BG34_Giant_671', true);
    gz.permanentEnchantments.push({ id: makeUid(state, 'gb'), sourceName: '金色测试增益', attack: 5, health: 5 });
    human.board.push(gz);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    const ch = human.pendingChoices[0];
    expect(ch.effectData?.isGolden).toBe(true);
    expect(ch.options.every((o) => o.label.startsWith('金色 '))).toBe(true);
    const pick = ch.options[0].cardId!;
    expect(resolvePendingChoice(state, human, ch.options[0].id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(gz.isGolden).toBe(true);
    expect(gz.cardId).toBe(pick);
    expect(gz.baseAttack).toBe(12);
    expect(gz.baseHealth).toBe(12);
    expect(gz.permanentEnchantments.reduce((s, e) => s + e.attack, 0)).toBe(5);
  });

  it('auto-transforms for AI players without queueing pendingChoices', () => {
    const { state, catalog } = setupMatch({ seed: 20265 });
    const ai = state.players.find((p) => !p.isHuman)!;
    const z = createMinionInstance(makeUid(state, 'aiz'), catalog, 'BG34_Giant_671', false);
    ai.board.push(z);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(ai.pendingChoices.length).toBe(0);
    expect(z.cardId).not.toBe('BG34_Giant_671');
    const prevForm = z.cardId;
    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(ai.pendingChoices.length).toBe(0);
    expect(z.cardId).not.toBe(prevForm);
  });

  it('records last 3 combats (newest first, capped at 3) for all 8 players', () => {
    const { state, catalog } = setupMatch({ seed: 20266 });
    for (let r = 0; r < 4; r++) {
      endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
      if (state.phase === 'COMBAT') finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);
    }
    for (const p of state.players) {
      const hist = p.recentCombats ?? [];
      expect(hist.length).toBeGreaterThanOrEqual(1);
      expect(hist.length).toBeLessThanOrEqual(3);
      if (hist.length >= 2) expect(hist[0].turn).toBeGreaterThan(hist[1].turn);
    }
    const human = state.players.find((p) => p.isHuman)!;
    expect(human.recentCombats?.length).toBe(3);
    expect(human.recentCombats?.[0].turn).toBe(4);
  });
});

describe('Audit Regression Fixes (3-Subagent Audit)', () => {
  it('allows Max-Cap full-pool selection on TW_ZEUS_TRANSFORM and preserves Dark Gifts & BG34_Giant_039 arming', () => {
    const { state, catalog, human } = setupMatch({ seed: 30001, maxCapMode: true });
    const z = createMinionInstance(makeUid(state, 'zer'), catalog, 'BG34_Giant_671', false);
    z.customData.darkGiftId = 'dg_toreths_blessing';
    z.divineShieldLayers = 3;
    z.racesOverride = ['ALL'];
    human.board.push(z);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    const ch = human.pendingChoices[0];
    const targetOpt = ch.allEligibleOptions!.find((o) => o.cardId === 'BG34_Giant_039') ?? ch.allEligibleOptions!.find((o) => !ch.options.some((d) => d.cardId === o.cardId))!;
    const res = resolvePendingChoice(state, human, targetOpt.id, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(z.cardId).toBe(targetOpt.cardId);
    expect(z.divineShieldLayers).toBe(3);
    if (targetOpt.cardId === 'BG34_Giant_039') {
      expect(z.customData.twPrizeArmed).toBe(true);
    }
  });

  it('prunes stale TW_ZEUS_TRANSFORM choice when tripling consumes the second Zerus', () => {
    const { state, catalog, human } = setupMatch({ seed: 30002 });
    human.secondHeroPowerId = 'BG34_HERO_002p'; // 2 copies triple
    const z1 = createMinionInstance(makeUid(state, 'z1'), catalog, 'BG34_Giant_671', false);
    const z2 = createMinionInstance(makeUid(state, 'z2'), catalog, 'BG34_Giant_671', false);
    human.board.push(z1, z2);

    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(human.pendingChoices.length).toBe(2);
    const firstOpt = human.pendingChoices[0].options[0];
    // Force z2 to already be the cardId z1 is transforming into
    z2.cardId = firstOpt.cardId!;
    expect(resolvePendingChoice(state, human, firstOpt.id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    // Triple consumed z1 & z2, so z2's stale pending choice must be pruned!
    expect(human.pendingChoices.length).toBe(0);
    expect(human.hand.some((h) => h.minion?.isGolden && h.cardId === firstOpt.cardId)).toBe(true);
  });

  it('excludes locked hand cards from checkAndResolveTriple until unlocked', () => {
    const { state, catalog, human } = setupMatch({ seed: 30003 });
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const m1 = createMinionInstance(makeUid(state, 'm1'), catalog, 'BG_CFM_315', false);
    const m2 = createMinionInstance(makeUid(state, 'm2'), catalog, 'BG_CFM_315', false);
    const m3 = createMinionInstance(makeUid(state, 'm3'), catalog, 'BG_CFM_315', false);
    human.board.push(m1, m2);
    human.hand.push({ uid: makeUid(state, 'lh'), kind: 'MINION', cardId: 'BG_CFM_315', cost: 0, lockedTurns: 1, minion: m3 });
    expect(ctx.checkAndResolveTriple(human, 'BG_CFM_315')).toBe(false);
    expect(human.board.length).toBe(2);
    expect(human.hand[0].lockedTurns).toBe(1);

    // Next turn unlocks m3 and immediately resolves the triple
    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(human.hand.some((h) => h.minion?.isGolden && h.cardId === 'BG_CFM_315')).toBe(true);
  });

  it('records 0 damage in recentCombats when Ice Block blocks lethal', () => {
    const { state, catalog, human } = setupMatch({ seed: 30004 });
    const oppId = state.pairings.find((pr) => pr.playerAId === human.id || pr.playerBId === human.id)!;
    const opp = state.players.find((p) => p.id === (oppId.playerAId === human.id ? oppId.playerBId : oppId.playerAId))!;
    human.health = 1;
    human.armor = 0;
    human.persistentData.iceBlockActive = true;
    human.board = [];
    const giant = createMinionInstance(makeUid(state, 'g'), catalog, 'BG25_354', true);
    giant.baseAttack = 50;
    giant.baseHealth = 50;
    opp.board = [giant];

    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    expect(human.persistentData.iceBlockActive).toBe(false);
    expect(human.health).toBe(1);
    expect(human.recentCombats?.[0].outcome).toBe('LOSS');
    expect(human.recentCombats?.[0].damage).toBe(0);
    expect(human.turnCounters.damageTakenLastCombat).toBe(0);
  });

  it('does not double-cast untargeted Tavern Spells via Barinda when triggered by BG37_023', () => {
    const { state, catalog, human } = setupMatch({ seed: 30005 });
    const barinda = createMinionInstance(makeUid(state, 'bar'), catalog, 'BG35_883', false);
    const mystic = createMinionInstance(makeUid(state, 'mys'), catalog, 'BG37_023', false);
    human.board.push(barinda, mystic);
    // BG28_805 (慎重投资 / Strike Oil) is untargeted and grants +1 maxGold
    human.bonusMaxGold = 0;
    human.hand.push({ uid: makeUid(state, 'sp'), kind: 'SPELL', cardId: 'BG28_805', cost: 0 });
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(human.bonusMaxGold).toBe(1);
  });

  it('sets missionCompleted=true on real board copy when BG37_037 finishes in combat', () => {
    const { state, catalog, human } = setupMatch({ seed: 30006, activeTribes: ['QUILBOAR', 'BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL'] });
    const opp = state.players.find((p) => !p.isHuman)!;
    const witch = createMinionInstance(makeUid(state, 'tw'), catalog, 'BG37_037', false);
    witch.missionProgress = 7;
    witch.baseHealth = 50;
    const bonker = createMinionInstance(makeUid(state, 'bn'), catalog, 'BG20_104', false);
    bonker.baseAttack = 1;
    bonker.baseHealth = 50;
    human.board = [bonker, witch];
    const dummy = createMinionInstance(makeUid(state, 'du'), catalog, 'BG_CFM_315', false);
    dummy.baseAttack = 1;
    dummy.baseHealth = 50;
    opp.board = [dummy];
    state.pairings = [{ playerAId: human.id, playerBId: opp.id, isGhost: false }];

    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    expect(witch.missionCompleted).toBe(true);
    expect(Number(human.persistentData.bloodGemBonusAtk ?? 0)).toBe(2);
  });

  it('keeps BG34_Giant_677 on board from multiplying other magnetic attachments and lets BG34_Giant_300 rewind self damage', () => {
    const { state, catalog, human } = setupMatch({ seed: 30007 });
    const mechOnBoard = createMinionInstance(makeUid(state, 'm677'), catalog, 'BG34_Giant_677', false);
    const host = createMinionInstance(makeUid(state, 'host'), catalog, 'BG26_146', false);
    host.baseAttack = 2;
    host.baseHealth = 2;
    human.board.push(mechOnBoard, host);

    const mag = createMinionInstance(makeUid(state, 'mag'), catalog, 'BG26_146', false);
    mag.baseAttack = 2;
    mag.baseHealth = 2;
    const magHc = makeUid(state, 'mhc');
    human.hand.push({ uid: magHc, kind: 'MINION', cardId: 'BG26_146', cost: 0, minion: mag });
    expect(playHandCard(state, human, magHc, catalog, M1_SCRIPT_REGISTRY, { magneticHostUid: host.uid }).ok).toBe(true);
    const eff = computeEffectiveStats(host, human, human.board, false, catalog);
    // 2/2 + 2/2 = 4/4 (NOT doubled to 8/8 by BG34_Giant_677 sitting on board!)
    expect(eff.attack).toBe(4);
    expect(eff.maxHealth).toBe(4);

    // BG34_Giant_300 rewinds self damage without losing armor
    const rewinder = createMinionInstance(makeUid(state, 'rw'), catalog, 'BG34_Giant_300', false);
    human.board.push(rewinder);
    human.health = 20;
    human.armor = 5;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const rewound = ctx.dealSelfDamage(human, 3, '测试');
    expect(rewound).toBe(true);
    expect(human.health).toBe(20);
    expect(human.armor).toBe(5);
  });

  it('scales BG37_Giant_880 per card in hand (2 gold on initial Turn 6) and increments bonusMaxGold for Bilgewater Mogul', () => {
    const { state, catalog, human } = setupMatch({ seed: 30008 });
    state.turn = 5;
    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(state.turn).toBe(6);
    human.timewarpSession = null;
    human.pendingChoices = [];
    const piggyUid = makeUid(state, 'pig');
    human.hand.push({ uid: piggyUid, kind: 'SPELL', cardId: 'BG37_Giant_880', cost: 0 });
    const gBefore = human.gold;
    const playRes = playHandCard(state, human, piggyUid, catalog, M1_SCRIPT_REGISTRY);
    expect(playRes.ok, playRes.error).toBe(true);
    expect(human.gold - gBefore).toBe(2);

    const mogul = createMinionInstance(makeUid(state, 'mog'), catalog, 'TB_BaconShop_HERO_10_Buddy', false);
    human.board = [mogul];
    const prevBonus = human.bonusMaxGold;
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(human.bonusMaxGold).toBe(prevBonus + 1);
  });

  it('does not double-count Undead Army aura when Stitched Salvager (BG31_999) resummons an Undead', () => {
    const { state, catalog, human } = setupMatch({ seed: 30009, activeTribes: ['UNDEAD', 'BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL'] });
    const opp = state.players.find((p) => !p.isHuman)!;
    human.persistentData.undeadArmyAtk = 30;
    const undead = createMinionInstance(makeUid(state, 'u'), catalog, 'BG25_008', false);
    undead.baseAttack = 5;
    undead.baseHealth = 5;
    const salvager = createMinionInstance(makeUid(state, 'sv'), catalog, 'BG31_999', false);
    salvager.baseAttack = 1;
    salvager.baseHealth = 1;
    human.board = [undead, salvager];
    const killer = createMinionInstance(makeUid(state, 'kl'), catalog, 'BG_CFM_315', false);
    killer.baseAttack = 50;
    killer.baseHealth = 50;
    opp.board = [killer];

    const res = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(123), 7, 8, { recordEvents: true });
    // After salvager dies & resummons undead, its attack must be 35 (5 base + 30 aura), NEVER 65 (35 base + 30 aura)!
    const summonEvt = res.events.find((e) => e.type === 'SUMMON' && e.boardA.some((m) => m.cardId === 'BG25_008'));
    expect(summonEvt).toBeDefined();
    const resummoned = summonEvt!.boardA.find((m) => m.cardId === 'BG25_008')!;
    expect(resummoned.attack).toBe(35);
  });

  it('triggers onBoardSpaceOpened at Start of Combat when starting with fewer than 7 minions', () => {
    const { state, catalog, human } = setupMatch({ seed: 30010, activeTribes: ['MURLOC', 'BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL'] });
    const opp = state.players.find((p) => !p.isHuman)!;
    const forager = createMinionInstance(makeUid(state, 'fg'), catalog, 'BG27_556', false);
    const murloc = createMinionInstance(makeUid(state, 'mr'), catalog, 'BG22_403', false);
    human.board = [forager];
    human.hand = [{ uid: makeUid(state, 'hm'), kind: 'MINION', cardId: 'BG22_403', cost: 0, minion: murloc }];
    const dummy = createMinionInstance(makeUid(state, 'du'), catalog, 'BG_CFM_315', false);
    dummy.baseAttack = 1;
    dummy.baseHealth = 30;
    opp.board = [dummy];

    const res = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(456), 7, 8, { recordEvents: true });
    expect(res.events.some((e) => e.boardA.some((m) => m.cardId === 'BG22_403'))).toBe(true);
  });
});
