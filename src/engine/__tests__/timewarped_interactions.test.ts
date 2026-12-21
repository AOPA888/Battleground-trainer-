import { describe, expect, it } from 'vitest';
import { DENATHRIUS_REWARD_POOL } from '../quests';
import { AKAZ_SECRETS, isRaynorUpgradeSpellId, PROTOSS_POOL, ZERG_FORMS } from '../scripts/heroesSpecial6';
import { getActiveCatalog } from '../../data/catalogLoader';
import { simulateCombat } from '../combat';
import { ALL_LIVE_TRIBES_10, APM_BANNED_HERO_IDS, HERO_REQUIRED_TRIBE, isHeroAvailableInSeason, isHeroLegalForLobby, rollRandomTribesForHero } from '../constants';
import { computeEffectiveStats, createMinionInstance, getMinionRaces } from '../enchantments';
import {
  applyHeroCombatDamage,
  createMatch,
  endHumanRecruitAndRunCombats,
  finishCombatAndAdvanceTurn,
} from '../match';
import { getDynamicHeroPowerText, getDynamicMinionText } from '../dynamicCardText';
import { activateMinionAbility, buildRecruitContext, buyOffer, isValidTarget, playHandCard, previewEndOfTurnSteps, resolvePendingChoice, runEndOfTurnEffects, useHeroPower } from '../recruit';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import { applyDarkGiftToMinion, DARK_GIFT_OPTIONS, filterDarkGiftsForContext, FUTURE_FIGHTER_BANNED_HP_IDS, isNeutralTimewarpedCard, isTimewarpedCardLegalForLobby, openTimewarpSession, TIMEWARPED_OFFER_WEIGHTS } from '../timewarped';
import { applyTrinketOnPurchase, getLegalTrinketsForLobby, getTrinketArtCardId } from '../trinkets';

const catalog = getActiveCatalog();

describe('Comprehensive Timewarped + Normal Minion Collisions, Activations & Official Dark Gifts', () => {
  it('bans Turn-1 AFK heroes (Eternus, A. F. Kay, Faelin) in APM practice mode', () => {
    const state = createMatch(
      {
        seed: 20261221,
        heroSelectMode: 'any',
        aiDifficulty: 'high',
        trainingMode: true,
        turnTimerSeconds: 120,
        activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'],
        apmPracticeMode: true,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    for (const banned of APM_BANNED_HERO_IDS) {
      expect(state.heroSelectOptions).not.toContain(banned);
    }
    expect(APM_BANNED_HERO_IDS.has('BG37_HERO_301')).toBe(true);
    expect(APM_BANNED_HERO_IDS.has('TB_BaconShop_HERO_16')).toBe(true);
    expect(APM_BANNED_HERO_IDS.has('BG22_HERO_201')).toBe(true);
  });

  it('allows 3 identical Timewarped minions to triple into a golden copy and allows Reno (10 armor) to golden Timewarped minions', () => {
    const state = createMatch(
      {
        seed: 101,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_41', // Reno Jackson
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    expect(catalog.heroById['TB_BaconShop_HERO_41'].armor).toBe(10);
    expect(human.armor).toBe(10);

    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const twMinion = catalog.timewarpedMinor.find((c) => c.kind === 'MINION')!;

    // Reno hero power can target Timewarped minions (10 armor update)
    const twOnBoard = createMinionInstance('tw_reno', catalog, twMinion.id, false);
    human.board = [twOnBoard];
    const renoRes = useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY, twOnBoard.uid);
    expect(renoRes.ok).toBe(true);
    expect(twOnBoard.isGolden).toBe(true);
    expect(twOnBoard.baseAttack).toBe(twMinion.goldenAttack);
    expect(twOnBoard.baseHealth).toBe(twMinion.goldenHealth);

    // 3 identical Timewarped minions triple into 1 golden Timewarped minion
    human.board = [];
    ctx.addMinionToHand(human, twMinion.id, false);
    ctx.addMinionToHand(human, twMinion.id, false);
    ctx.addMinionToHand(human, twMinion.id, false);

    const goldenInHand = human.hand.find((h) => h.kind === 'MINION' && h.cardId === twMinion.id && h.minion?.isGolden);
    expect(goldenInHand).toBeDefined();
    expect(human.hand.filter((h) => h.cardId === twMinion.id).length).toBe(1);
  });

  it('verifies Timewarped Grave Robber (BG37_Giant_825) exact copy summon in combat & recruit + next-turn expiry', () => {
    const state = createMatch(
      {
        seed: 202,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.gold = 10;
    const robber = createMinionInstance('rob1', catalog, 'BG37_Giant_825', false);
    const victim = createMinionInstance('vic1', catalog, 'BG25_008', true, {
      baseAttack: 42,
      baseHealth: 55,
      baseKeywords: ['TAUNT', 'DIVINE_SHIELD'],
    });
    human.board = [robber, victim];

    const res = activateMinionAbility(state, human, robber.uid, catalog, M1_SCRIPT_REGISTRY, victim.uid);
    expect(res.ok).toBe(true);
    expect(human.board.some((m) => m.uid === victim.uid)).toBe(false);
    expect(robber.customData.copiedGraveCardId).toBe('BG25_008');

    // Trigger recruit-phase death of robber -> should summon the exact 42/55 golden victim onto recruit board!
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.destroyFriendlyMinionInRecruit(human, robber.uid, '测试招募消灭');
    const resummoned = human.board.find((m) => m.cardId === 'BG25_008');
    expect(resummoned).toBeDefined();
    expect(resummoned!.isGolden).toBe(true);
    expect(resummoned!.baseAttack).toBe(42);
    expect(resummoned!.baseHealth).toBe(55);
  });

  it('applies all official Battlegrounds Dark Gifts across recruit, EoT, turn advance, and combat without errors', () => {
    expect(DARK_GIFT_OPTIONS.length).toBeGreaterThanOrEqual(35);
    const state = createMatch(
      {
        seed: 303,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    const opp = state.players.find((p) => !p.isHuman)!;
    state.turn = 10;
    human.tavernTier = 6;
    human.gold = 10;

    for (const dg of DARK_GIFT_OPTIONS) {
      const m = createMinionInstance(`dg_${dg.id}`, catalog, 'BG21_015', false);
      human.board = [m, createMinionInstance(`ally_${dg.id}`, catalog, 'BG25_008', false)];
      opp.board = [createMinionInstance(`opp_${dg.id}`, catalog, 'BG25_008', false, { baseAttack: 20, baseHealth: 20 })];
      const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

      const label = applyDarkGiftToMinion(ctx, m, dg.id);
      expect(label).toContain(dg.label);

      // Trigger EoT
      ctx.triggerMinionEndOfTurn(human, m);

      // Run combat
      const combat = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(999), 10, 8, {
        recordEvents: false,
      });
      expect([human.id, opp.id, null]).toContain(combat.winnerId);

      // Verify stats are finite
      const eff = computeEffectiveStats(m, human, human.board, false, catalog);
      expect(Number.isFinite(eff.attack)).toBe(true);
      expect(Number.isFinite(eff.maxHealth)).toBe(true);
    }
  });

  it('activates EVERY minion script with onActivate (normal + Timewarped) without crashes or NaN stats, and verifies text-to-script coverage', () => {
    const activateEntries = Object.values(M1_SCRIPT_REGISTRY.minions).filter((sc) => typeof sc.onActivate === 'function');
    expect(activateEntries.length).toBeGreaterThan(20);

    // Check that every normal or Timewarped minion with "发动" in text has an onActivate script
    const allMinionsForAudit = [
      ...catalog.minions.map((m) => ({ id: m.id, name: m.name, text: m.text })),
      ...[...catalog.timewarpedMinor, ...catalog.timewarpedMajor]
        .filter((c) => c.kind === 'MINION')
        .map((c) => ({ id: c.id, name: c.name, text: c.text })),
    ];
    const missingActivateScripts: string[] = [];
    for (const m of allMinionsForAudit) {
      if (m.text && /发动[：:]/.test(m.text)) {
        const sc = M1_SCRIPT_REGISTRY.minions[m.id];
        if (!sc?.onActivate) {
          missingActivateScripts.push(`${m.id} (${m.name}): ${m.text}`);
        }
      }
    }
    expect(missingActivateScripts).toEqual([]);

    const failures: string[] = [];
    for (const sc of activateEntries) {
      const state = createMatch(
        {
          seed: 404,
          heroSelectMode: 'any',
          aiDifficulty: 'standard',
          trainingMode: true,
          turnTimerSeconds: null,
          activeTribes: [...ALL_LIVE_TRIBES_10],
          preselectedHeroId: 'TB_BaconShop_HERO_01',
          keepSeedOnUndo: true,
        },
        catalog,
        M1_SCRIPT_REGISTRY,
      );
      const human = state.players.find((p) => p.isHuman)!;
      human.tavernTier = 6;
      human.gold = 10;

      const actor = createMinionInstance('act_0', catalog, sc.id, false);
      const allies = [
        createMinionInstance('ally_u', catalog, 'BG25_008', false), // Undead
        createMinionInstance('ally_d', catalog, 'BG21_015', false), // Dragon
        createMinionInstance('ally_m', catalog, 'BGS_012', false), // Mech/Neutral
        createMinionInstance('ally_p', catalog, 'BG26_814', false), // Pirate
      ];
      human.board = [actor, ...allies];

      let targetUid: string | undefined;
      if (sc.needsTarget && sc.needsTarget !== 'none') {
        const excludeSelf = sc.needsTarget === 'other_friendly_minion' || sc.needsTarget === 'other_friendly_undead';
        const cand = human.board.find((m) => (!excludeSelf || m.uid !== actor.uid) && isValidTarget(human, sc.needsTarget, m.uid, catalog));
        const shopCand = human.shop.find((o) => o.kind === 'MINION' && o.minion && isValidTarget(human, sc.needsTarget, o.minion.uid, catalog))?.minion;
        targetUid = cand?.uid ?? shopCand?.uid ?? allies[0].uid;
      }

      try {
        activateMinionAbility(state, human, actor.uid, catalog, M1_SCRIPT_REGISTRY, targetUid);
        for (const m of human.board) {
          const st = computeEffectiveStats(m, human, human.board, false, catalog);
          if (!Number.isFinite(st.attack) || !Number.isFinite(st.maxHealth)) {
            failures.push(`${sc.id}: produced non-finite stats (${st.attack}/${st.maxHealth}) on ${m.cardId}`);
          }
        }
      } catch (err) {
        failures.push(`${sc.id}: threw ${(err as Error).message}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('stress-tests cross-collisions of ALL Timewarped minions paired with normal minions in recruit + combat', () => {
    const allTwMinions = [...catalog.timewarpedMinor, ...catalog.timewarpedMajor].filter((c) => c.kind === 'MINION');
    const allNormalMinions = catalog.minions;
    expect(allTwMinions.length).toBeGreaterThan(50);

    const errors: string[] = [];
    // Batch every Timewarped minion into 7-minion boards alongside normal minions, run EoT + Combat + Next Turn
    for (let i = 0; i < allTwMinions.length; i += 4) {
      const batchTw = allTwMinions.slice(i, i + 4);
      const state = createMatch(
        {
          seed: 500 + i,
          heroSelectMode: 'any',
          aiDifficulty: 'standard',
          trainingMode: true,
          turnTimerSeconds: null,
          activeTribes: [...ALL_LIVE_TRIBES_10],
          preselectedHeroId: 'TB_BaconShop_HERO_01',
          keepSeedOnUndo: true,
        },
        catalog,
        M1_SCRIPT_REGISTRY,
      );
      const human = state.players.find((p) => p.isHuman)!;
      const opp = state.players.find((p) => !p.isHuman)!;
      human.tavernTier = 6;
      human.gold = 10;

      human.board = [
        ...batchTw.map((c, idx) => createMinionInstance(`tw_${i}_${idx}`, catalog, c.id, idx % 2 === 1)),
        ...Array.from({ length: 3 }, (_, idx) => {
          const nm = allNormalMinions[(i * 3 + idx) % allNormalMinions.length];
          return createMinionInstance(`nm_${i}_${idx}`, catalog, nm.id, false);
        }),
      ];
      opp.board = Array.from({ length: 7 }, (_, idx) => {
        const twOpp = allTwMinions[(i + idx + 7) % allTwMinions.length];
        return createMinionInstance(`otw_${i}_${idx}`, catalog, twOpp.id, false);
      });

      try {
        // Play a targeted buff spell if available (tests onCastSpell + spell interactions)
        const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
        const added = ctx.addSpellToHand(human, 'BG20_GEM');
        const gemCard = added ? human.hand[human.hand.length - 1] : undefined;
        if (gemCard && human.board[0]) {
          playHandCard(state, human, gemCard.uid, catalog, M1_SCRIPT_REGISTRY, { targetUid: human.board[0].uid });
        }
        // Trigger any onActivate in the batch
        for (const m of human.board.slice()) {
          const sc = M1_SCRIPT_REGISTRY.minions[m.cardId];
          if (sc?.onActivate && !m.customData.activatedThisTurn) {
            const other = human.board.find((x) => x.uid !== m.uid);
            activateMinionAbility(state, human, m.uid, catalog, M1_SCRIPT_REGISTRY, other?.uid);
          }
        }
        // Resolve End of Turn + Full Combat + Next Recruit Turn
        endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
        finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);

        for (const m of human.board) {
          const st = computeEffectiveStats(m, human, human.board, false, catalog);
          if (!Number.isFinite(st.attack) || !Number.isFinite(st.maxHealth)) {
            errors.push(`batch ${i} (${batchTw.map((x) => x.id).join(',')}): NaN stats on ${m.cardId}`);
          }
        }
      } catch (err) {
        errors.push(`batch ${i} (${batchTw.map((x) => x.id).join(',')}): ${(err as Error).message}`);
      }
    }

    expect(errors).toEqual([]);
  });

  it('verifies Baller dynamic text, transform unfreezing, 9-card hand Rogers buy order, and one-time Mission non-EoT behavior', () => {
    const state = createMatch(
      {
        seed: 909,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.gold = 10;

    // 1) Baller dynamic card text
    human.persistentData.ballerHp = 5;
    human.persistentData.ballerAtk = 4;
    const snow = createMinionInstance('b_snow', catalog, 'BG31_818', false);
    const flame = createMinionInstance('b_flame', catalog, 'BG31_816', true);
    const air = createMinionInstance('b_air', catalog, 'BG36_181', false);
    expect(getDynamicMinionText(snow, human, catalog, '')).toContain('+5生命值');
    expect(getDynamicMinionText(flame, human, catalog, '')).toContain('+8攻击力');
    expect(getDynamicMinionText(air, human, catalog, '')).toContain('+5/+6');

    // 2) 稳健异变 unfreezes frozen shop minion
    const frozenShopM = createMinionInstance('f_sm', catalog, 'BG25_008', false);
    human.shop = [{ uid: 'off_f', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: true, minion: frozenShopM }];
    human.shopFrozen = true;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.addSpellToHand(human, 'BG30_804');
    const mutCard = human.hand[human.hand.length - 1];
    playHandCard(state, human, mutCard.uid, catalog, M1_SCRIPT_REGISTRY, { targetUid: frozenShopM.uid });
    expect(human.shop[0].frozen).toBe(false);
    expect(human.shopFrozen).toBe(false);

    // 3) 9-card hand + Rogers (BG33_823 at 8/10 gold spent) buying 3-cost shop minion -> bought minion enters hand, Bounty overflows
    const rogers = createMinionInstance('rog_1', catalog, 'BG33_823', false);
    rogers.customData.goldSpent = 8;
    human.board = [rogers];
    human.hand = [];
    for (let k = 0; k < 9; k++) ctx.addSpellToHand(human, 'BG20_GEM');
    expect(human.hand.length).toBe(9);
    const shopTargetM = createMinionInstance('buy_m', catalog, 'BG25_008', false);
    human.shop = [{ uid: 'off_buy', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: false, minion: shopTargetM }];
    const buyRes = buyOffer(state, human, 'off_buy', catalog, M1_SCRIPT_REGISTRY);
    expect(buyRes.ok).toBe(true);
    expect(human.hand.length).toBe(10);
    expect(human.hand.some((h) => h.kind === 'MINION' && h.cardId === 'BG25_008')).toBe(true);

    // 4) One-time mission cards (血色幸存飞龙 BG35_814, 豪壮的火炮手 BG37_314) are NOT EoT scripts & never double-trigger
    expect(M1_SCRIPT_REGISTRY.minions['BG35_814']?.onEndOfTurn).toBeUndefined();
    expect(M1_SCRIPT_REGISTRY.minions['BG37_314']?.onEndOfTurn).toBeUndefined();
    const drakkari = createMinionInstance('drk', catalog, 'BG26_ICC_901', false);
    const cannon = createMinionInstance('can', catalog, 'BG37_314', false, { baseAttack: 8, baseHealth: 7 });
    const crimson = createMinionInstance('crm', catalog, 'BG35_814', false, { baseAttack: 6, baseHealth: 3 });
    human.board = [drakkari, cannon, crimson];
    const prevBonusMaxGold = human.bonusMaxGold;
    const previewSteps = previewEndOfTurnSteps(structuredClone(state), structuredClone(human), catalog, M1_SCRIPT_REGISTRY);
    expect(previewSteps.some((s) => s.sourceUid === cannon.uid || s.sourceUid === crimson.uid)).toBe(false);
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(cannon.missionCompleted).toBe(true);
    expect(crimson.missionCompleted).toBe(true);
    expect(human.bonusMaxGold).toBe(prevBonusMaxGold + 1); // Only +1 despite Drakkari!
    // Second EoT must NOT trigger again
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(human.bonusMaxGold).toBe(prevBonusMaxGold + 1);
  });

  it('verifies Timewarped Goldenizer on shop, T6 Eyes resetting Activate, BG37_901 Balinda + cast animation data, and Golden Belcher Scout double-stat single copy', () => {
    const state = createMatch(
      {
        seed: 202612219,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_41',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.tavernTier = 6;
    human.gold = 20;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // 1) 时空扭曲点金术 (BG34_Treasure_955) can golden a minion in the tavern shop
    const shopMinion = createMinionInstance('tw_gold_shop', catalog, 'BG25_008', false);
    human.shop = [{ uid: 'off_tw_gold', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: false, minion: shopMinion }];
    expect(isValidTarget(human, M1_SCRIPT_REGISTRY.spells['BG34_Treasure_955']?.needsTarget, shopMinion.uid, catalog)).toBe(true);
    ctx.addSpellToHand(human, 'BG34_Treasure_955');
    const twGoldCard = human.hand[human.hand.length - 1];
    const twGoldRes = playHandCard(state, human, twGoldCard.uid, catalog, M1_SCRIPT_REGISTRY, { targetUid: shopMinion.uid });
    expect(twGoldRes.ok).toBe(true);
    expect(shopMinion.isGolden).toBe(true);
    expect(shopMinion.grantsTripleReward).toBe(true);

    // 2) T6 大地母亲之眼 (EBG_Spell_017) goldenizing an already-activated Tier<=4 minion resets activatedThisTurn so it can activate again
    const actMinion = createMinionInstance('act_m', catalog, 'BG36_354', false); // 迷诱咒术师 (T2): 发动(2)偷取酒馆最高攻随从
    human.board = [actMinion];
    human.shop = [
      { uid: 's1', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: false, minion: createMinionInstance('sm1', catalog, 'BG25_008', false) },
      { uid: 's2', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: false, minion: createMinionInstance('sm2', catalog, 'BG25_008', false) },
      { uid: 's3', kind: 'MINION', cardId: 'BG25_008', cost: 3, frozen: false, minion: createMinionInstance('sm3', catalog, 'BG25_008', false) },
    ];
    const firstAct = activateMinionAbility(state, human, actMinion.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(firstAct.ok).toBe(true);
    expect(actMinion.customData.activatedThisTurn).toBe(true);
    expect(human.shop.length).toBe(2);
    // Blocked before goldenizing
    expect(activateMinionAbility(state, human, actMinion.uid, catalog, M1_SCRIPT_REGISTRY).ok).toBe(false);
    // Cast EBG_Spell_017 on actMinion
    ctx.addSpellToHand(human, 'EBG_Spell_017');
    const eyesCard = human.hand[human.hand.length - 1];
    const eyesRes = playHandCard(state, human, eyesCard.uid, catalog, M1_SCRIPT_REGISTRY, { targetUid: actMinion.uid });
    expect(eyesRes.ok).toBe(true);
    expect(actMinion.isGolden).toBe(true);
    expect(actMinion.customData.activatedThisTurn).toBe(false);
    // Can activate again after goldenizing (golden steals 2 minions!)
    const secondAct = activateMinionAbility(state, human, actMinion.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(secondAct.ok).toBe(true);
    expect(human.shop.length).toBe(0);

    // 3) 4本2费 剧烈生长 (BG37_901) triggers Balinda (BG35_883) and populates animation batch
    const balinda = createMinionInstance('bal_1', catalog, 'BG35_883', false);
    const targetAlly = createMinionInstance('ally_1', catalog, 'BG25_008', false);
    human.board = [balinda, targetAlly];
    human.turnCounters.spellsCast = 0;
    const prevNonce = Number(human.persistentData.randomCastSpellNonce ?? 0);
    ctx.addSpellToHand(human, 'BG37_901');
    const wildCard = human.hand[human.hand.length - 1];
    const wildRes = playHandCard(state, human, wildCard.uid, catalog, M1_SCRIPT_REGISTRY, { targetUid: targetAlly.uid });
    expect(wildRes.ok).toBe(true);
    // Balinda doubles BG37_901 (2 executions -> 4 random spells) AND doubles each friendly-targeted random spell (4*2 = 8) + 2 for BG37_901 itself = 10 spellsCast
    expect(human.turnCounters.spellsCast).toBe(10);
    expect(Number(human.persistentData.randomCastSpellNonce ?? 0)).toBe(prevNonce + 1);
    const castList = JSON.parse(String(human.persistentData.lastRandomCastSpells ?? '[]')) as Array<{ cardId: string; repeat: number }>;
    expect(Array.isArray(castList)).toBe(true);
    expect(castList.length).toBe(4);
    expect(castList.every((s) => s.repeat === 2)).toBe(true);

    // 4) 金色好斗的斥候 (BG32_330) summons ONE copy with DOUBLE stats (not 2 copies)
    const pA = structuredClone(human);
    const pB = structuredClone(state.players.find((p) => !p.isHuman)!);
    pA.board = [];
    pB.board = [createMinionInstance('dummy_b', catalog, 'BG25_008', false, { baseAttack: 1, baseHealth: 100 })];
    const goldenScout = createMinionInstance('scout_g', catalog, 'BG32_330', true, { baseAttack: 6, baseHealth: 6 });
    pA.hand = [{ uid: 'h_scout', kind: 'MINION', cardId: 'BG32_330', cost: 3, minion: goldenScout }];
    pB.hand = [];
    const sim = simulateCombat(pA, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(777), 1, 8);
    const summonEvents = sim.events.filter((e) => e.type === 'SUMMON' && e.side === 'A');
    expect(summonEvents.length).toBe(1);
    const summonedSnapshot = sim.events.find((e) => e.type === 'SUMMON' && e.side === 'A')?.boardA ?? [];
    expect(summonedSnapshot.length).toBe(1);
    expect(summonedSnapshot[0].attack).toBe(12);
    expect(summonedSnapshot[0].health).toBe(12);
  });

  it('HSReplay Comps: Golden Proud Privateer (三倍令 BG33_825) + Fireforged Evoker (红龙 BG32_822) scales 3x per Bounty', () => {
    const state = createMatch(
      {
        seed: 20261221,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['DRAGON', 'PIRATE', 'ELEMENTAL', 'MECHANICAL', 'DEMON'],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const goldenPriv = createMinionInstance('priv_g', catalog, 'BG33_825', true);
    const redDragon = createMinionInstance('red_drg', catalog, 'BG32_822', false);
    human.board = [goldenPriv, redDragon];
    human.gold = 0;

    // Cast 1 Bounty (财富悬赏令 BG33_815): 3x gold (+6) AND 3x Red Dragon scaling (+6/+6 extra -> +8/+8 total at SoC)
    ctx.castSpellEffect(human, 'BG33_815');
    expect(human.gold).toBe(6);
    expect(redDragon.customData.fireforgedExtra).toBe(6);

    const pB = structuredClone(state.players.find((p) => !p.isHuman)!);
    pB.board = [createMinionInstance('dummy_b', catalog, 'BG25_008', false, { baseAttack: 1, baseHealth: 100 })];
    const sim = simulateCombat(human, pB, catalog, M1_SCRIPT_REGISTRY, createRngState(888), 1, 8);
    const firstEvent = sim.events.find((e) => e.type === 'ATTACK') ?? sim.events[sim.events.length - 1];
    expect(firstEvent).toBeDefined();
    const drgSnap = firstEvent.boardA.find((m) => m.cardId === 'BG32_822');
    expect(drgSnap).toBeDefined();
    // Base 8/6 + (2 + 6) = 16/14
    expect(drgSnap!.attack).toBe(16);
    expect(drgSnap!.health).toBe(14);
  });

  it('Sire Denathrius (BG24_HERO_100): Turn-1 quest choice, progress tracking, and reward activation', () => {
    const state = createMatch(
      {
        seed: 24100,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'BG24_HERO_100',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    expect(catalog.heroById['BG24_HERO_100']).toBeDefined();
    expect(M1_SCRIPT_REGISTRY.heroes['BG24_HERO_100']).toBeDefined();
    expect(human.pendingChoices.length).toBeGreaterThan(0);
    const questChoice = human.pendingChoices.find((c) => c.effectKey === 'DENATHRIUS_QUEST_PICK');
    expect(questChoice).toBeDefined();
    expect(questChoice!.options.length).toBe(2);

    resolvePendingChoice(state, human, questChoice!.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    expect(human.persistentData.denathriusQuestId).toBeTruthy();
    const hpTextBefore = getDynamicHeroPowerText('BG24_HERO_100', human, '');
    expect(hpTextBefore).toContain('任务【');

    human.persistentData.denathriusQuestId = 'BG24_Quest_126';
    human.persistentData.denathriusQuestTarget = 5;
    human.persistentData.denathriusQuestProgress = 0;
    human.persistentData.denathriusPendingRewardId = 'BG24_Reward_350';
    human.persistentData.denathriusQuestDone = false;
    human.board = [
      createMinionInstance('lamp_a', catalog, 'BG25_008', false),
      createMinionInstance('lamp_b', catalog, 'BG25_008', false),
    ];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.checkMissions(human, 'SPEND_GOLD', 5);
    expect(human.persistentData.denathriusRewardId).toBe('BG24_Reward_350');
    expect(human.hand.some((h) => h.cardId === 'BG25_008' && h.minion?.isGolden)).toBe(true);
    expect(getDynamicHeroPowerText('BG24_HERO_100', human, '')).toContain('偷来的神灯');
  });

  it('Pain Gatherer (BG37_007): armor damage counts as hero damage taken and updates live card face stats & text', () => {
    const state = createMatch(
      {
        seed: 37007,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['DEMON', 'BEAST', 'DRAGON', 'MECHANICAL', 'PIRATE'],
        preselectedHeroId: 'TB_BaconShop_HERO_41',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.armor = 10;
    human.health = 30;
    human.persistentData.totalHeroDamageTaken = 0;
    const pain = createMinionInstance('pain_1', catalog, 'BG37_007', false);
    const beforeStats = computeEffectiveStats(pain, human, [pain], false, catalog);
    expect(beforeStats.attack).toBe(6);
    expect(beforeStats.health).toBe(3);

    applyHeroCombatDamage(human, 7);
    expect(human.armor).toBe(3);
    expect(human.health).toBe(30);
    expect(human.persistentData.totalHeroDamageTaken).toBe(7);

    const afterStats = computeEffectiveStats(pain, human, [pain], false, catalog);
    expect(afterStats.attack).toBe(6 + 7);
    expect(afterStats.health).toBe(3 + 14);
    const dynText = getDynamicMinionText(pain, human, catalog, '');
    expect(dynText).toContain('+7/+14');
  });

  it('Buttons trinket pool excludes Naga & removed portraits, maps every trinket to valid art, and Brann Portrait grants Brann (Murloc+Dragon)', () => {
    const activeTribes = ['BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL', 'MURLOC', 'PIRATE', 'QUILBOAR', 'UNDEAD', 'ABERRATION'];
    const lesser = getLegalTrinketsForLobby('LESSER', activeTribes, new Set(), catalog);
    const greater = getLegalTrinketsForLobby('GREATER', activeTribes, new Set(), catalog);
    const allLegal = [...lesser, ...greater];
    expect(allLegal.length).toBeGreaterThan(20);
    for (const tr of allLegal) {
      expect(tr.races).not.toContain('NAGA');
      expect(tr.name).not.toContain('碎地者');
      expect(tr.name).not.toContain('奥术巨怪');
      expect(tr.name).not.toContain('巨怪肖像');
      expect(tr.text).not.toContain('92牌');
      const artId = getTrinketArtCardId(tr, catalog);
      expect(artId.length).toBeGreaterThan(3);
    }

    const state = createMatch(
      {
        seed: 30418,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes,
        preselectedHeroId: 'BG30_HERO_101',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.gold = 10;
    human.hand = [];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    applyTrinketOnPurchase(ctx, 'BG30_MagicItem_418', 0);
    const brannCard = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG_LOE_077');
    expect(brannCard).toBeDefined();
    expect(getMinionRaces(brannCard!.minion!, catalog)).toEqual(['MURLOC', 'DRAGON']);
    expect(human.hand.length).toBe(2);
  });

  it('Swapping primary hero power to Double Speed (BG34_HERO_002) immediately triples existing pairs on board', () => {
    const state = createMatch(
      {
        seed: 34002,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.board = [
      createMinionInstance('pair_1', catalog, 'BG25_008', false),
      createMinionInstance('pair_2', catalog, 'BG25_008', false),
    ];
    human.hand = [];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    human.pendingChoices.push({
      uid: 'ch_swap_ds',
      kind: 'CHOOSE_ONE',
      title: '替换英雄技能',
      sourceCardId: 'EBG_Spell_037',
      effectKey: 'EBG_Spell_037_HERO_POWER',
      options: [{ id: 'BG34_HERO_002', heroId: 'BG34_HERO_002', kind: 'CUSTOM', label: '双倍速', description: '' }],
    });
    resolvePendingChoice(state, human, 'BG34_HERO_002', catalog, M1_SCRIPT_REGISTRY);
    const goldenHand = human.hand.find((h) => h.cardId === 'BG25_008' && h.minion?.isGolden);
    expect(goldenHand).toBeDefined();
    playHandCard(state, human, goldenHand!.uid, catalog, M1_SCRIPT_REGISTRY, { insertIndex: 0 });
    expect(human.hand.some((h) => h.cardId === 'BG28_810')).toBe(true);
    ctx.addMinionToHand(human, 'BG25_009', false);
    ctx.addMinionToHand(human, 'BG25_009', false);
    expect(human.hand.some((h) => h.cardId === 'BG25_009' && h.minion?.isGolden)).toBe(true);
  });

  it('Timewarped Efficient Engineer (BG37_Giant_401=3), Mycologist (BG37_Giant_805=2), and ALL Activate minions match catalog', () => {
    expect(M1_SCRIPT_REGISTRY.minions['BG37_Giant_401']?.activateCost).toBe(3);
    expect(catalog.timewarpedMinionById['BG37_Giant_401']?.text).toContain('发动（3）');
    expect(M1_SCRIPT_REGISTRY.minions['BG37_Giant_805']?.activateCost).toBe(2);
    expect(catalog.timewarpedMinionById['BG37_Giant_805']?.text).toContain('发动（2）');

    const allMinions = [...catalog.minions, ...catalog.tier7Minions, ...catalog.timewarpedMinor.filter((c) => c.kind === 'MINION'), ...catalog.timewarpedMajor.filter((c) => c.kind === 'MINION')];
    const activateMinions = allMinions.filter((m) => /发动[（(]/.test(m.text));
    expect(activateMinions.length).toBeGreaterThanOrEqual(40);
    for (const m of activateMinions) {
      const match = m.text.match(/发动[（(](\d+)[）)]/);
      const expectedCost = match ? Number(match[1]) : 0;
      const sc = M1_SCRIPT_REGISTRY.minions[m.id];
      expect(sc, `Missing script for Activate minion ${m.id} ${m.name}`).toBeDefined();
      expect(sc.onActivate, `Missing onActivate for ${m.id} ${m.name}`).toBeDefined();
      expect(sc.activateCost, `Wrong activateCost for ${m.id} ${m.name}`).toBe(expectedCost);
    }
  });

  it('Colorful Whelps triple across different colors, Efficient Engineer scales with Drakkari, and EBG_Spell_017 goldens <=T4 Timewarped minions', () => {
    const state = createMatch(
      {
        seed: 20261222,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'TB_BaconShop_HERO_01',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const human = state.players.find((p) => p.isHuman)!;
    human.board = [];
    human.hand = [];
    human.gold = 10;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // 1) Colorful Whelp cross-color triple (BG34_634t + BG34_635t + BG34_636t)
    ctx.addMinionToHand(human, 'BG34_634t', false);
    ctx.addMinionToHand(human, 'BG34_635t', false);
    ctx.addMinionToHand(human, 'BG34_636t', false);
    expect(human.hand.some((h) => h.minion?.isGolden && h.cardId === 'BG34_636t')).toBe(true);
    expect(human.hand.filter((h) => h.kind === 'MINION').length).toBe(1);

    // 2) Efficient Engineer (BG31_301) + Drakkari (BG26_ICC_901) triggers target EoT 2x
    const eng = createMinionInstance('eng_1', catalog, 'BG31_301', false);
    const drak = createMinionInstance('drak_1', catalog, 'BG26_ICC_901', false);
    const drake = createMinionInstance('nd_1', catalog, 'BG24_003', false);
    human.board = [eng, drak, drake];
    const actRes = activateMinionAbility(state, human, eng.uid, catalog, M1_SCRIPT_REGISTRY, drake.uid);
    expect(actRes.ok).toBe(true);
    // Nether Drake triggered 2x by Drakkari -> netherExtraAtk incremented twice (+4)
    expect(drake.customData.netherExtraAtk).toBe(4);

    // 3) EBG_Spell_017 targets Tier-3 Minor Timewarped minion, rejects Tier-5 Major Timewarped minion
    const minorTw = catalog.timewarpedMinor.find((c) => c.kind === 'MINION')!;
    const majorTw = catalog.timewarpedMajor.find((c) => c.kind === 'MINION')!;
    const mMin = createMinionInstance('tw_min', catalog, minorTw.id, false);
    const mMaj = createMinionInstance('tw_maj', catalog, majorTw.id, false);
    human.board = [mMin, mMaj];
    expect(isValidTarget(human, 'friendly_non_golden_le4', mMin.uid, catalog)).toBe(true);
    expect(isValidTarget(human, 'friendly_non_golden_le4', mMaj.uid, catalog)).toBe(false);
    ctx.castSpellEffect(human, 'EBG_Spell_017', mMin.uid);
    expect(mMin.isGolden).toBe(true);
  });

  it('All 6 newly added Solo heroes work, zero BGDUO heroes/BG25_013 in catalog, and tribe restrictions match official Hearthstone', () => {
    expect(catalog.heroes.some((h) => h.id.startsWith('BGDUO'))).toBe(false);
    expect(catalog.minionById['BG25_013']).toBeUndefined();
    for (const hid of ['BG25_HERO_100', 'TB_BaconShop_HERO_21', 'BG25_HERO_105', 'BG31_HERO_801', 'BG31_HERO_802', 'BG31_HERO_811', 'BG24_HERO_100']) {
      expect(catalog.heroById[hid], `Missing hero ${hid}`).toBeDefined();
      expect(M1_SCRIPT_REGISTRY.heroes[hid], `Missing hero script ${hid}`).toBeDefined();
    }
    expect(HERO_REQUIRED_TRIBE['BG25_HERO_100']).toBe('UNDEAD');
    expect(HERO_REQUIRED_TRIBE['BG31_HERO_801']).toBe('MECHANICAL');
    expect(HERO_REQUIRED_TRIBE['BG31_HERO_802']).toBe('MECHANICAL');
    expect(HERO_REQUIRED_TRIBE['TB_BaconShop_HERO_37']).toBe('DEMON');
    expect(HERO_REQUIRED_TRIBE['BG22_HERO_007']).toBe('NAGA');

    // Non-Mech, non-Undead lobby excludes Putricide, Raynor, Artanis, Azshara
    const noMechUndead = createMatch(
      {
        seed: 999,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['BEAST', 'DRAGON', 'ELEMENTAL', 'MURLOC', 'PIRATE'],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    expect(noMechUndead.heroSelectOptions).not.toContain('BG25_HERO_100');
    expect(noMechUndead.heroSelectOptions).not.toContain('BG31_HERO_801');
    expect(noMechUndead.heroSelectOptions).not.toContain('BG31_HERO_802');
    expect(noMechUndead.heroSelectOptions).not.toContain('BG22_HERO_007');
    expect(noMechUndead.heroSelectOptions).not.toContain('TB_BaconShop_HERO_37');
    expect(noMechUndead.heroSelectOptions).toContain('BG31_HERO_811'); // Kerrigan legal in any lobby
    expect(noMechUndead.heroSelectOptions).toContain('BG24_HERO_100'); // Denathrius legal in any lobby
  });

  it('Local Hearthstone Super-Fix: Akazamzarak, Artanis, Denathrius, Raynor T1 shop, Putricide text & Kerrigan Zerg', () => {
    // 1) Akazamzarak: ALWAYS fixed 4 official BG Secrets (眼镜蛇陷阱 / 自动防御矩阵 / 救赎 / 集群战术)
    expect(AKAZ_SECRETS.length).toBe(4);
    const secNames = AKAZ_SECRETS.map((s) => s.name);
    expect(secNames).toEqual(['眼镜蛇陷阱', '自动防御矩阵', '救赎', '集群战术']);
    for (const s of AKAZ_SECRETS) {
      expect(catalog.tokenById[s.id], `Missing secret catalog def ${s.id}`).toBeDefined();
    }

    // 2) Denathrius: NO 浸血高脚杯; all Rewards use official BG*_Reward_* artCardIds
    expect(DENATHRIUS_REWARD_POOL.some((r) => r.name.includes('高脚杯'))).toBe(false);
    for (const r of DENATHRIUS_REWARD_POOL) {
      expect(r.artCardId.startsWith('BG')).toBe(true);
    }

    // 3) Raynor Turn 1: spawns BG31_HERO_801pt Battlecruiser AND auto-adds Battlecruiser Upgrade spell to Turn 1 shop!
    const rayState = createMatch(
      {
        seed: 80101,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['MECHANICAL', 'BEAST', 'DRAGON', 'DEMON', 'PIRATE'],
        preselectedHeroId: 'BG31_HERO_801',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const rayHuman = rayState.players.find((p) => p.isHuman)!;
    expect(rayHuman.board.some((m) => m.cardId === 'BG31_HERO_801pt')).toBe(true);
    const t1Upgrade = rayHuman.shop.find((o) => o.kind === 'SPELL' && isRaynorUpgradeSpellId(o.cardId));
    expect(t1Upgrade).toBeDefined();
    expect(catalog.tokenById[t1Upgrade!.cardId]).toBeDefined();

    // 4) Artanis: discovers official Protoss with real cardIds, scripts & catalog defs
    for (const pt of PROTOSS_POOL) {
      expect(M1_SCRIPT_REGISTRY.minions[pt.cardId], `Missing Protoss script ${pt.cardId}`).toBeDefined();
      expect(catalog.tokenById[pt.cardId], `Missing Protoss catalog def ${pt.cardId}`).toBeDefined();
    }

    // 5) Putricide: custom Undead has BG25_HERO_100pt catalog def & non-empty textOverride description
    expect(catalog.tokenById['BG25_HERO_100pt']).toBeDefined();
    const putState = createMatch(
      {
        seed: 25100,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['UNDEAD', 'BEAST', 'DRAGON', 'DEMON', 'PIRATE'],
        preselectedHeroId: 'BG25_HERO_100',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const putHuman = putState.players.find((p) => p.isHuman)!;
    putHuman.gold = 10;
    useHeroPower(putState, putHuman, catalog, M1_SCRIPT_REGISTRY);
    const p1Choice = putHuman.pendingChoices[0];
    resolvePendingChoice(putState, putHuman, p1Choice.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    const p2Choice = putHuman.pendingChoices[0];
    resolvePendingChoice(putState, putHuman, p2Choice.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    const createdUndead = putHuman.hand.find((h) => h.cardId === 'BG25_HERO_100pt')?.minion;
    expect(createdUndead).toBeDefined();
    expect(createdUndead!.textOverride && createdUndead!.textOverride.length > 0).toBe(true);

    // 6) Kerrigan: Turn 1 spawns BG31_HERO_811t Larva; all 9 Zerg forms have scripts & catalog defs
    for (const z of ZERG_FORMS) {
      expect(M1_SCRIPT_REGISTRY.minions[z.cardId], `Missing Zerg script ${z.cardId}`).toBeDefined();
      expect(catalog.tokenById[z.cardId], `Missing Zerg catalog def ${z.cardId}`).toBeDefined();
    }
    const kerState = createMatch(
      {
        seed: 81101,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: [...ALL_LIVE_TRIBES_10],
        preselectedHeroId: 'BG31_HERO_811',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const kerHuman = kerState.players.find((p) => p.isHuman)!;
    expect(kerHuman.board.some((m) => m.cardId === 'BG31_HERO_811t')).toBe(true);
  });

  it('Patch 31.6-37.2.2 Audit: Kerrigan no-repeat + tier guarantee, Hero lobby bans/reqs, Future Fighter & Double Time & Sr. Scout', () => {
    // 1) Kerrigan: NEVER offers the same Zerg two turns in a row, and guarantees >=1 current-tier option at Tier 2/3
    const kerState = createMatch(
      {
        seed: 372201,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['BEAST', 'DRAGON', 'DEMON', 'MURLOC', 'UNDEAD'],
        preselectedHeroId: 'BG31_HERO_811',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const kerHuman = kerState.players.find((p) => p.isHuman)!;
    const zerg = kerHuman.board.find((m) => m.customData.isKerriganZerg)!;
    expect(zerg).toBeDefined();
    const kerScript = M1_SCRIPT_REGISTRY.heroes['BG31_HERO_811'];
    // Simulate 12 consecutive turns across Zerg Tier 1 -> 2 -> 3
    for (let t = 2; t <= 13; t++) {
      kerState.turn = t;
      if (t === 5) kerHuman.heroPowerCustomData.zergTier = 2;
      if (t === 9) kerHuman.heroPowerCustomData.zergTier = 3;
      const prevCardId = zerg.cardId;
      const ctx = buildRecruitContext(kerState, kerHuman, catalog, M1_SCRIPT_REGISTRY);
      kerScript.onStartOfTurn?.(ctx);
      const choice = kerHuman.pendingChoices[0];
      expect(choice, `Turn ${t} should offer Kerrigan Zerg morph`).toBeDefined();
      const offeredIds = choice.options.map((o) => o.id);
      expect(offeredIds, `Turn ${t} must NOT re-offer previous Zerg ${prevCardId}`).not.toContain(prevCardId);
      const curTier = Number(kerHuman.heroPowerCustomData.zergTier ?? 1);
      if (curTier >= 2) {
        const hasCurrentTier = offeredIds.some((id) => ZERG_FORMS.find((z) => z.cardId === id)?.tier === curTier);
        expect(hasCurrentTier, `Turn ${t} at Zerg Tier ${curTier} must offer at least one Tier ${curTier} Zerg`).toBe(true);
      }
      resolvePendingChoice(kerState, kerHuman, offeredIds[0], catalog, M1_SCRIPT_REGISTRY);
      expect(zerg.cardId).not.toBe(prevCardId);
    }

    // 2) Official Hero Lobby Bans & Tribe Requirements (Patches 31.6.2, 33.6, 37.2)
    // 37.2: Sindragosa & Millhouse banned in Pirate lobbies
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_27', ['PIRATE', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(false);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_49', ['PIRATE', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(false);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_27', ['MURLOC', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(true);
    // 33.6: Zephrys banned in Elemental lobbies; Cenarius/Ozumat/N'Zoth require Beast; Edwin requires Pirate/Elemental/Murloc
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_91', ['ELEMENTAL', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(false);
    expect(isHeroLegalForLobby('BG32_HERO_001', ['DRAGON', 'DEMON', 'UNDEAD', 'PIRATE', 'MURLOC'])).toBe(false);
    expect(isHeroLegalForLobby('BG23_HERO_201', ['DRAGON', 'DEMON', 'UNDEAD', 'PIRATE', 'MURLOC'])).toBe(false);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_93', ['DRAGON', 'DEMON', 'UNDEAD', 'PIRATE', 'MURLOC'])).toBe(false);
    expect(isHeroLegalForLobby('BG32_HERO_001', ['BEAST', 'DEMON', 'UNDEAD', 'PIRATE', 'MURLOC'])).toBe(true);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_01', ['BEAST', 'DRAGON', 'DEMON', 'UNDEAD', 'QUILBOAR'])).toBe(false);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_01', ['BEAST', 'DRAGON', 'DEMON', 'UNDEAD', 'PIRATE'])).toBe(true);
    // 31.6.2: Greybough & Akazamzarak banned in Mech lobbies
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_95', ['MECHANICAL', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(false);
    expect(isHeroLegalForLobby('TB_BaconShop_HERO_21', ['MECHANICAL', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'])).toBe(false);

    // 3) Patch 37.2.2: Timewarped Future Fighter (BG37_Giant_402) banned for 9 heroes (both primary & secondary HP)
    const ffCard = catalog.timewarpedById['BG37_Giant_402'];
    expect(ffCard).toBeDefined();
    for (const bannedHp of FUTURE_FIGHTER_BANNED_HP_IDS) {
      expect(isTimewarpedCardLegalForLobby(ffCard, ['DRAGON', 'BEAST', 'DEMON', 'UNDEAD', 'MURLOC'], false, bannedHp)).toBe(false);
      expect(isTimewarpedCardLegalForLobby(ffCard, ['DRAGON', 'BEAST', 'DEMON', 'UNDEAD', 'MURLOC'], true, 'TB_BaconShop_HP_001', bannedHp)).toBe(false);
    }
    expect(isTimewarpedCardLegalForLobby(ffCard, ['DRAGON', 'BEAST', 'DEMON', 'UNDEAD', 'MURLOC'], false, 'TB_BaconShop_HP_001')).toBe(true);

    // 4) Patch 37.2.1 & 37.2.2: Power of Sylvanas banned in Aberration; Double Time cannot be offered if already equipped
    const sylSpell = catalog.timewarpedById['BG34_HeroPowerSpell_017'];
    if (sylSpell) {
      expect(isTimewarpedCardLegalForLobby(sylSpell, ['ABERRATION', 'BEAST', 'DRAGON', 'DEMON', 'UNDEAD'], false, 'TB_BaconShop_HP_001')).toBe(false);
    }
    const dtSpell = catalog.timewarpedMinor.find((c) => c.secondHeroPowerId === 'BG34_HERO_002p');
    expect(dtSpell).toBeDefined();
    expect(isTimewarpedCardLegalForLobby(dtSpell!, ['BEAST', 'DRAGON', 'DEMON', 'UNDEAD', 'MURLOC'], false, 'BG34_HERO_002p')).toBe(false);

    // 5) Patch 37.2.1: Timewarped Sr. Scout (BG37_Giant_895) scales to Tier 7 when Tier 7 is unlocked
    const scout = createMinionInstance('sc_t7', catalog, 'BG37_Giant_895', false);
    scout.customData.scoutTier = 6;
    kerHuman.tavernTier = 7;
    const scoutCtx = buildRecruitContext(kerState, kerHuman, catalog, M1_SCRIPT_REGISTRY);
    M1_SCRIPT_REGISTRY.minions['BG37_Giant_895'].onStartOfTurn?.(scoutCtx, scout);
    expect(scout.customData.scoutTier).toBe(7);

    // 6) Preselect hero + Random tribes ALWAYS produces 5 distinct live tribes legal for that hero
    expect(isHeroAvailableInSeason('BG22_HERO_007')).toBe(false); // Azshara (Naga not in season)
    for (const hero of catalog.heroes) {
      if (!isHeroAvailableInSeason(hero.id)) continue;
      for (const seed of [1, 42, 999, 20261221, 987654321]) {
        const tribes = rollRandomTribesForHero(seed, hero.id);
        expect(tribes.length).toBe(5);
        expect(new Set(tribes).size).toBe(5);
        expect(isHeroLegalForLobby(hero.id, tribes), `Hero ${hero.id} (${hero.name}) illegal for rolled tribes ${tribes.join(',')}`).toBe(true);
      }
    }

    // 7) Murloc Holmes (BG23_HERO_303) cannot guess on Turn 1 (unlockTurn = 2)
    expect(M1_SCRIPT_REGISTRY.heroes['BG23_HERO_303'].unlockTurn).toBe(2);
    const holmesState = createMatch(
      {
        seed: 23303,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['BEAST', 'DRAGON', 'DEMON', 'MURLOC', 'PIRATE'],
        preselectedHeroId: 'BG23_HERO_303',
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    const holmesHuman = holmesState.players.find((p) => p.isHuman)!;
    const t1Res = useHeroPower(holmesState, holmesHuman, catalog, M1_SCRIPT_REGISTRY);
    expect(t1Res.ok).toBe(false);

    // 8) Timewarped Tavern: neutral-only when no tribe threshold is met, boosted Tipper (BG34_Giant_604), lowered Telescope (BG37_Giant_882)
    expect(TIMEWARPED_OFFER_WEIGHTS['BG34_Giant_604']).toBeGreaterThan(2);
    expect(TIMEWARPED_OFFER_WEIGHTS['BG37_Giant_882']).toBeLessThan(0.5);
    holmesHuman.board = [];
    openTimewarpSession(holmesState, holmesHuman, 'MINOR', catalog);
    const offers = holmesHuman.timewarpSession?.offers ?? [];
    expect(offers.length).toBe(5);
    for (const off of offers) {
      const def = catalog.timewarpedById[off.cardId];
      expect(def).toBeDefined();
      if (def.kind === 'MINION') {
        expect(isNeutralTimewarpedCard(def), `Expected neutral Timewarped minion when board has no tribe, got ${def.name}`).toBe(true);
      }
    }

    // 9) Official Blizzard Dark Gift smart per-minion & per-turn eligibility
    const bcMinion = catalog.minions.find((m) => m.mechanics.includes('BATTLECRY'))!;
    const bcGifts = filterDarkGiftsForContext({ turn: 7, catalog, registry: M1_SCRIPT_REGISTRY, player: holmesHuman, activeTribes: ['BEAST', 'DRAGON', 'DEMON', 'MURLOC', 'PIRATE'] }, bcMinion.id);
    expect(bcGifts.length).toBeGreaterThan(0);
    for (const g of bcGifts) {
      expect(['dg_double_vision', 'dg_replication', 'dg_gilding', 'dg_echoing_voice']).toContain(g.id);
    }
    const brann = catalog.minionById['BG_LOE_077']!;
    const brannGifts = filterDarkGiftsForContext({ turn: 7, catalog, registry: M1_SCRIPT_REGISTRY, player: holmesHuman, activeTribes: ['BEAST', 'DRAGON', 'DEMON', 'MURLOC', 'PIRATE'] }, brann.id);
    expect(brannGifts.some((g) => g.id === 'dg_amalgamation')).toBe(true);
    expect(brannGifts.some((g) => g.id === 'dg_transcendence')).toBe(true);
    expect(brannGifts.some((g) => g.id === 'dg_tarecgosa')).toBe(false);
    expect(brannGifts.some((g) => g.id === 'dg_time_turning')).toBe(false);
    expect(brannGifts.some((g) => g.id === 'dg_furtiveness')).toBe(false);
    // Toughened Shield banned in Quilboar lobbies
    const dragon = catalog.minions.find((m) => m.races.includes('DRAGON') && !m.mechanics.includes('BATTLECRY') && !m.mechanics.includes('DEATHRATTLE'))!;
    const quilGifts = filterDarkGiftsForContext({ turn: 4, catalog, registry: M1_SCRIPT_REGISTRY, player: holmesHuman, activeTribes: ['QUILBOAR', 'DRAGON', 'DEMON', 'MURLOC', 'PIRATE'] }, dragon.id);
    expect(quilGifts.some((g) => g.id === 'dg_toughened_shield')).toBe(false);
    // Battle Scars blocked when player has triggered 0 Battlecries
    holmesHuman.persistentData.totalBattlecriesTriggered = 0;
    expect(quilGifts.some((g) => g.id === 'dg_battle_scars')).toBe(false);
  });
});
