import {
  BONUS_KEYWORD_POOL,
  COLORFUL_WHELP_SET,
  MAX_BOARD_SIZE,
  MAX_HAND_SIZE,
  MINION_BUY_COST,
  MINION_SELL_VALUE,
  NON_TRIPLABLE_CARD_IDS,
  REFRESH_BASE_COST,
  TAVERN_MINION_SLOTS,
  TAVERN_UPGRADE_BASE_COST,
} from './constants';
import {
  computeEffectiveStats,
  createMinionInstance,
  getBattlecryMultiplier,
  getDeathrattleMultiplier,
  getEffectiveHeroId,
  getBountyMultiplier,
  getEndOfTurnMultiplier,
  getFriendlyTargetSpellMultiplier,
  getMinionDef,
  getMinionName,
  getMinionRaces,
  getMinionTechLevel,
  hasKeyword,
  hasTribe,
  lookupSpellDef,
} from './enchantments';
import {
  drawMinionFromPool,
  drawSpellFromPool,
  getLegalTier7Minions,
  isMinionLegalForLobby,
  isSpellLegalForLobby,
  returnMinionToPool,
  returnShopToPools,
  returnSpellToPool,
  takeSpecificMinionFromPool,
} from './pool';
import { nextInt, pickRandom, sampleWithoutReplacement } from './rng';
import { addPermBuff, DEMON_FEED_CARD_ID, pickRandomBountyId, pickRandomMissingBonusKeyword, popNextRefreshDemonFeeds } from './scripts/helpers';
import type { CardScriptRegistry, RecruitContext } from './scripts/registry';
import {
  advanceDenathriusQuest,
  runDenathriusRewardEndOfTurn,
  runDenathriusRewardOnBuyMinion,
  runDenathriusRewardOnRefresh,
} from './quests';
import {
  runTrinketsEndOfTurn,
  runTrinketsOnBuy,
  runTrinketsOnCastSpell,
  runTrinketsOnGoldSpent,
  runTrinketsOnPlayMinion,
  runTrinketsOnRefresh,
} from './trinkets';
import type {
  ActionResult,
  ActiveCatalog,
  ChoiceOption,
  GameState,
  HandCard,
  Keyword,
  MinionInstance,
  MissionEventType,
  PlayerState,
  ShopOffer,
  TargetRequirement,
} from './types';

const _eligibleByDrawn = new WeakMap<ChoiceOption[], ChoiceOption[]>();

export function makeUid(state: GameState, prefix = 'u'): string {
  state.uidCounter += 1;
  return `${prefix}_${state.uidCounter}`;
}

export function createDefaultTurnCounters(): PlayerState['turnCounters'] {
  return {
    minionsBought: 0,
    minionsSold: 0,
    spellsCast: 0,
    refreshes: 0,
    selfDamageTaken: 0,
    goldSpent: 0,
    elementalsPlayed: 0,
    piratesBought: 0,
    demonsPlayed: 0,
    beastsPlayed: 0,
    mechsPlayed: 0,
    battlecriesTriggered: 0,
    deathrattlesTriggered: 0,
    freeRefreshes: 0,
    attacksMadeLastCombat: 0,
    wonLastCombat: null,
    damageTakenLastCombat: 0,
    nextRefreshFreeCount: 0,
    refreshCostDiscount: 0,
    minionCostDiscount: 0,
    spellCostDiscount: 0,
    spellCostDiscountThisTurn: 0,
  };
}

export function logRecruit(state: GameState, player: PlayerState, textZh: string): void {
  if (player.isHuman) {
    state.recruitLog.push(`[T${state.turn}] ${textZh}`);
    if (state.recruitLog.length > 200) {
      state.recruitLog.splice(0, state.recruitLog.length - 200);
    }
  }
}

export function applyTavernBuffsToMinion(player: PlayerState, minion: MinionInstance, catalog: ActiveCatalog): void {
  let atk = player.tavernBuffAttack;
  let hp = player.tavernBuffHealth;
  const races = getMinionRaces(minion, catalog);
  for (const r of races) {
    if (r === 'ALL') continue;
    atk += Number(player.persistentData[`tavernTribeAtk_${r}`] ?? 0);
    hp += Number(player.persistentData[`tavernTribeHp_${r}`] ?? 0);
  }
  const def = catalog.minionById[minion.cardId];
  if (def && def.techLevel <= 3) {
    atk += Number(player.persistentData.tavernTier3Atk ?? 0);
    hp += Number(player.persistentData.tavernTier3Hp ?? 0);
  }
  if (atk !== 0 || hp !== 0) {
    minion.permanentEnchantments.push({
      id: `tb_${minion.uid}`,
      sourceName: '酒馆强化',
      attack: atk,
      health: hp,
    });
  }
}

export function buildRecruitContext(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): RecruitContext {
  const ctx: RecruitContext = {
    state,
    player,
    catalog,
    registry,
    rng: state.rng,
    log: (textZh) => logRecruit(state, player, textZh),
    nextUid: (prefix = 'u') => makeUid(state, prefix),
    createMinion: (cardId, isGolden = false, overrides) =>
      createMinionInstance(makeUid(state, 'm'), catalog, cardId, isGolden, overrides),
    addCardToHand: (p, card, opts) => {
      if (!opts?.allowOverflow && p.hand.length >= MAX_HAND_SIZE) {
        logRecruit(state, p, '手牌已满，无法置入手牌！');
        return false;
      }
      p.hand.push(card);
      // Trigger onCardAddedToHand (佩吉·斯特迪伯 BG25_032 / 时空扭曲佩吉 BG34_Giant_327)
      for (const ally of p.board) {
        registry.minions[ally.cardId]?.onCardAddedToHand?.(ctx, ally);
      }
      return true;
    },
    addMinionToHand: (p, cardId, isGolden = false, opts) => {
      if (!opts?.allowOverflow && p.hand.length >= MAX_HAND_SIZE) {
        logRecruit(state, p, '手牌已满，无法获取随从！');
        return null;
      }
      const sc = registry.minions[cardId];
      const finalGolden = isGolden || !!sc?.alwaysGoldenNoReward;
      const overrides: Partial<MinionInstance> = {
        ...(finalGolden && !sc?.alwaysGoldenNoReward ? { grantsTripleReward: true } : {}),
        ...(cardId === 'BG_LOE_077' && p.persistentData.brannIsMurlocDragon ? { racesOverride: ['MURLOC', 'DRAGON'] } : {}),
        ...opts?.overrides,
      };
      const m = createMinionInstance(makeUid(state, 'm'), catalog, cardId, finalGolden, overrides);
      const card: HandCard = {
        uid: makeUid(state, 'h'),
        kind: 'MINION',
        cardId,
        cost: opts?.cost ?? 0,
        minion: m,
        ...(opts?.lockedTurns !== undefined ? { lockedTurns: opts.lockedTurns } : {}),
        ...(opts?.dieOnPlayTurn !== undefined ? { dieOnPlayTurn: opts.dieOnPlayTurn } : {}),
      };
      ctx.addCardToHand(p, card, { allowOverflow: opts?.allowOverflow });
      if ((opts?.checkTriple ?? true) && !m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(cardId)) {
        ctx.checkAndResolveTriple(p, cardId);
      }
      return m;
    },
    addSpellToHand: (p, cardId, overrides, opts) => {
      const sp = lookupSpellDef(catalog, cardId);
      if (!sp && !overrides?.nameOverride) return false;
      const card: HandCard = {
        uid: makeUid(state, 'hs'),
        kind: 'SPELL',
        cardId,
        cost: 0,
        nameOverride: sp?.name ?? cardId,
        textOverride: sp?.text ?? '',
        ...overrides,
      };
      return ctx.addCardToHand(p, card, { allowOverflow: opts?.allowOverflow });
    },
    summonMinionInRecruit: (p, cardId, isGolden = false, index) => {
      if (p.board.length >= MAX_BOARD_SIZE) {
        for (const ally of p.board.slice()) {
          registry.minions[ally.cardId]?.onRecruitSummonOverflow?.(ctx, ally, cardId);
        }
        return null;
      }
      const m = createMinionInstance(makeUid(state, 'm'), catalog, cardId, isGolden);
      const pos = index !== undefined ? Math.max(0, Math.min(p.board.length, index)) : p.board.length;
      p.board.splice(pos, 0, m);
      if (cardId === 'BG_TTN_401') {
        p.persistentData.astralAutomatonSummoned = Number(p.persistentData.astralAutomatonSummoned ?? 0) + 1;
        m.customData.countedAsSummoned = true;
      }
      for (const ally of p.board.slice()) {
        if (ally.uid === m.uid) continue;
        registry.minions[ally.cardId]?.onFriendlySummonedInRecruit?.(ctx, ally, m);
      }
      if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(cardId)) {
        ctx.checkAndResolveTriple(p, cardId);
      }
      return m;
    },
    dealSelfDamage: (p, amount, sourceName = '自伤') => {
      if (amount <= 0) return false;
      let rewound = false;
      for (const ally of p.board) {
        if (registry.minions[ally.cardId]?.onBeforeHeroDamage?.(ctx, ally, amount)) {
          rewound = true;
        }
      }
      if (!rewound) {
        if (p.armor >= amount) {
          p.armor -= amount;
        } else {
          const rem = amount - p.armor;
          p.armor = 0;
          p.health = Math.max(1, p.health - rem);
        }
        p.turnCounters.selfDamageTaken += amount;
        p.persistentData.totalHeroDamageTaken = Number(p.persistentData.totalHeroDamageTaken ?? 0) + amount;
        logRecruit(state, p, `${sourceName}：英雄受到 ${amount} 点伤害`);
      } else {
        logRecruit(state, p, `${sourceName}：英雄受到 ${amount} 点伤害（被回溯！）`);
      }
      for (const ally of p.board) {
        registry.minions[ally.cardId]?.onAfterHeroDamage?.(ctx, ally, amount, rewound);
      }
      return rewound;
    },
    castSpellEffect: (p, spellCardId, targetUid, isSubCast = false) => {
      const sc = registry.spells[spellCardId];
      if (!sc) return;
      const depth = Number(p.persistentData._spellCastDepth ?? 0);
      if (depth > 8) return;
      if (depth === 0) {
        p.persistentData._pendingRandomCastSpells = '[]';
      }
      p.persistentData._spellCastDepth = depth + 1;
      try {
        const spDef = catalog.spellById[spellCardId];
        const isTavernSpell = !!spDef;
        const spName = spDef?.name ?? catalog.tokenById[spellCardId]?.name ?? spellCardId;
        let repeat = 1;
        if (!isSubCast && sc.isBounty) {
          repeat = Math.max(repeat, getBountyMultiplier(p.board));
        }
        const targetsFriendly =
          Boolean(sc.needsTarget && sc.needsTarget !== 'none' && targetUid && p.board.some((m) => m.uid === targetUid));
        if (!isSubCast && targetsFriendly) {
          repeat = Math.max(repeat, getFriendlyTargetSpellMultiplier(p.board));
        }
        for (let i = 0; i < repeat; i++) {
          sc.onCast(ctx, spellCardId, targetUid, isSubCast || i > 0);
          if (isTavernSpell) {
            p.turnCounters.spellsCast += 1;
            p.persistentData.totalTavernSpellsCast = Number(p.persistentData.totalTavernSpellsCast ?? 0) + 1;
            for (const ally of p.board.slice()) {
              registry.minions[ally.cardId]?.onCastSpell?.(ctx, ally, spellCardId, targetUid);
            }
            runTrinketsOnCastSpell(ctx, true);
            ctx.checkMissions(p, 'CAST_SPELL', 1);
          } else {
            runTrinketsOnCastSpell(ctx, false);
          }
          if (sc.needsTarget && sc.needsTarget !== 'none' && targetUid && !spellCardId.startsWith('BG20_GEM')) {
            const targetMinion = p.board.find((m) => m.uid === targetUid);
            if (targetMinion) {
              registry.minions[targetMinion.cardId]?.onTargetedBySpell?.(ctx, targetMinion, spellCardId);
            }
          }
        }
        if (!isSubCast) {
          logRecruit(state, p, `施放法术：${spName}${repeat > 1 ? `（×${repeat}）` : ''}`);
        }
      } finally {
        p.persistentData._spellCastDepth = depth;
        if (depth === 0) {
          const pendingRaw = p.persistentData._pendingRandomCastSpells;
          if (typeof pendingRaw === 'string' && pendingRaw !== '[]') {
            p.persistentData.lastRandomCastSpells = pendingRaw;
            p.persistentData.randomCastSpellNonce = Number(p.persistentData.randomCastSpellNonce ?? 0) + 1;
          }
          delete p.persistentData._pendingRandomCastSpells;
        }
      }
    },
    enqueueChoice: (p, choice) => {
      const eligible = choice.allEligibleOptions ?? _eligibleByDrawn.get(choice.options);
      p.pendingChoices.push({
        uid: makeUid(state, 'ch'),
        ...choice,
        allEligibleOptions: eligible && state.config.maxCapMode ? eligible : undefined,
      });
    },
    refreshShopInternal: (p, free = false) => {
      returnShopToPools(state, p, false);
      rollShopOffers(state, p, catalog, registry);
      p.shopFrozen = false;
      p.turnCounters.refreshes += 1;
      if (free) p.turnCounters.freeRefreshes += 1;
      for (const ally of p.board.slice()) {
        registry.minions[ally.cardId]?.onRefresh?.(ctx, ally);
      }
      registry.heroes[getEffectiveHeroId(p)]?.onRefresh?.(ctx);
      runTrinketsOnRefresh(ctx);
      runDenathriusRewardOnRefresh(ctx);
      ctx.checkMissions(p, 'REFRESH', 1);
    },
    addBonusKeywordToMinion: (p, minion, kw, untilNextTurn = false, sourceName = '关键词') => {
      if (untilNextTurn) {
        if (!minion.tempKeywordsUntilNextTurn.includes(kw)) {
          minion.tempKeywordsUntilNextTurn.push(kw);
        }
      } else {
        addPermBuff(ctx, minion, 0, 0, sourceName, [kw]);
      }
      for (const ally of p.board.slice()) {
        registry.minions[ally.cardId]?.onFriendlyBonusKeywordGained?.(ctx, ally, minion, kw);
      }
    },
    grantRandomBonusKeyword: (p, minion, untilNextTurn = false, sourceName = '额外关键词') => {
      const kw = pickRandomMissingBonusKeyword(state.rng, minion);
      if (!kw) return null;
      ctx.addBonusKeywordToMinion(p, minion, kw, untilNextTurn, sourceName);
      return kw;
    },
    consumeTavernMinion: (p, consumer, pickMode = 'random', withKeywords = false, sourceName = '吞食') => {
      const minionOffers = p.shop.filter((o) => o.kind === 'MINION' && o.minion);
      if (minionOffers.length === 0) return false;
      let chosen: ShopOffer | undefined;
      if (pickMode === 'highest_hp') {
        chosen = minionOffers.slice().sort((a, b) => {
          const ah = (a.minion?.baseHealth ?? 0) + (a.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
          const bh = (b.minion?.baseHealth ?? 0) + (b.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
          return bh - ah;
        })[0];
      } else if (pickMode === 'highest_atk') {
        chosen = minionOffers.slice().sort((a, b) => {
          const aa = (a.minion?.baseAttack ?? 0) + (a.minion?.permanentEnchantments.reduce((s, e) => s + e.attack, 0) ?? 0);
          const ba = (b.minion?.baseAttack ?? 0) + (b.minion?.permanentEnchantments.reduce((s, e) => s + e.attack, 0) ?? 0);
          return ba - aa;
        })[0];
      } else {
        chosen = pickRandom(state.rng, minionOffers);
      }
      if (!chosen || !chosen.minion) return false;
      const idx = p.shop.indexOf(chosen);
      if (idx >= 0) p.shop.splice(idx, 1);
      const eaten = chosen.minion;
      const atk = eaten.baseAttack + eaten.permanentEnchantments.reduce((s, e) => s + e.attack, 0);
      const hp = eaten.baseHealth + eaten.permanentEnchantments.reduce((s, e) => s + e.health, 0);
      const kws: Keyword[] = [];
      if (withKeywords) {
        const bonusSet = new Set<Keyword>(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'VENOMOUS', 'REBORN', 'RESILIENT', 'STEALTH']);
        const allEatenKws = new Set<Keyword>(eaten.baseKeywords);
        for (const enc of eaten.permanentEnchantments) {
          if (enc.keywords) for (const k of enc.keywords) allEatenKws.add(k);
        }
        for (const kw of eaten.tempKeywordsUntilNextTurn ?? []) allEatenKws.add(kw);
        for (const kw of allEatenKws) {
          if (bonusSet.has(kw) && !hasKeyword(consumer, kw)) kws.push(kw);
        }
      }
      addPermBuff(ctx, consumer, atk, hp, sourceName, kws.length ? kws : undefined);
      for (const ally of p.board.slice()) {
        registry.minions[ally.cardId]?.onAnyMinionConsumed?.(ctx, ally, atk, hp);
      }
      if (!eaten.isToken) returnMinionToPool(state, eaten.cardId, eaten.isGolden ? 3 : 1);
      logRecruit(state, p, `${getMinionName(consumer, catalog)} 吞食了 ${getMinionName(eaten, catalog)}（+${atk}/+${hp}）`);
      return true;
    },
    applyBloodGem: (p, target, count = 1, opts) => {
      const depth = Number(p.persistentData._gemDepth ?? 0);
      if (depth > 6) return;
      p.persistentData._gemDepth = depth + 1;
      try {
        const atk = 1 + Number(p.persistentData.bloodGemBonusAtk ?? 0);
        const hp = 1 + Number(p.persistentData.bloodGemBonusHp ?? 0);
        const isQuil = hasTribe(target, 'QUILBOAR', catalog);
        const kwList = opts?.keyword && isQuil ? [opts.keyword] : undefined;
        for (let i = 0; i < count; i++) {
          addPermBuff(ctx, target, atk, hp, opts?.sourceName ?? '鲜血宝石', kwList, 'BG20_GEM');
          target.customData.bloodGemsApplied = Number(target.customData.bloodGemsApplied ?? 0) + 1;
          if (kwList) {
            for (const ally of p.board.slice()) {
              registry.minions[ally.cardId]?.onFriendlyBonusKeywordGained?.(ctx, ally, target, kwList[0]);
            }
          }
          // Per user confirmation (Q4): minion-applied Blood Gems ALSO trigger onTargetedBySpell (女巫/枭兽)!
          registry.minions[target.cardId]?.onTargetedBySpell?.(ctx, target, 'BG20_GEM');
          for (const ally of p.board.slice()) {
            registry.minions[ally.cardId]?.onBloodGemApplied?.(ctx, ally, target);
          }
        }
      } finally {
        p.persistentData._gemDepth = depth;
      }
    },
    buffOldGod: (p, atk, hp, sourceName = '神明') => {
      if (!p.persistentData.oldGodId) return;
      p.persistentData.oldGodAtk = Math.max(1, Number(p.persistentData.oldGodAtk ?? 1) + atk);
      p.persistentData.oldGodHp = Math.max(1, Number(p.persistentData.oldGodHp ?? 1) + hp);
      logRecruit(state, p, `${sourceName}：神明获得 +${atk}/+${hp}（当前 ${p.persistentData.oldGodAtk}/${p.persistentData.oldGodHp}）`);
    },
    discardHandCard: (p, handUid, alsoAdjacent = false) => {
      const idx = p.hand.findIndex((h) => h.uid === handUid);
      if (idx < 0) return 0;
      const indices = new Set<number>([idx]);
      if (alsoAdjacent) {
        if (idx > 0) indices.add(idx - 1);
        if (idx < p.hand.length - 1) indices.add(idx + 1);
      }
      const sorted = [...indices].sort((a, b) => b - a);
      const removed: HandCard[] = [];
      for (const i of sorted) {
        const [c] = p.hand.splice(i, 1);
        if (c) removed.push(c);
      }
      for (const dc of removed) {
        p.persistentData.totalCardsDiscarded = Number(p.persistentData.totalCardsDiscarded ?? 0) + 1;
        // Return discarded non-token minion back to pool
        if (dc.kind === 'MINION' && dc.minion && !dc.minion.isToken) {
          returnMinionToPool(state, dc.minion.cardId, dc.minion.isGolden ? 3 : 1);
        }
        // Special discard triggers
        if (dc.cardId === 'BG36_305') {
          // 成长软泥怪 (BG36_305)
          const oa = Number(p.persistentData.oozeBonusAtk ?? 2);
          const oh = Number(p.persistentData.oozeBonusHp ?? 1);
          const mult = dc.minion?.isGolden ? 2 : 1;
          for (const m of p.board) {
            addPermBuff(ctx, m, oa * mult, oh * mult, '成长软泥怪');
          }
          ctx.buffOldGod(p, oa * mult, oh * mult, '成长软泥怪');
          p.persistentData.oozeBonusAtk = oa + 2;
          p.persistentData.oozeBonusHp = oh + 1;
        } else if (dc.cardId === 'BG36_303') {
          // 腐蚀的铸币 (BG36_303)
          p.bonusMaxGold += 2;
          logRecruit(state, p, '弃掉腐蚀的铸币：铸币上限 +2！');
        }
        for (const ally of p.board.slice()) {
          registry.minions[ally.cardId]?.onCardDiscarded?.(ctx, ally, dc);
        }
      }
      return removed.length;
    },
    destroyFriendlyMinionInRecruit: (p, targetUid, sourceName = '消灭') => {
      const idx = p.board.findIndex((m) => m.uid === targetUid);
      if (idx < 0) return false;
      const hadReborn = hasKeyword(p.board[idx], 'REBORN');
      const [dead] = p.board.splice(idx, 1);
      logRecruit(state, p, `${sourceName}：消灭了 ${getMinionName(dead, catalog)}`);
      ctx.checkMissions(p, 'FRIENDLY_DEATH', 1);
      for (const ally of p.board.slice()) {
        registry.minions[ally.cardId]?.onFriendlyMinionDiedInRecruit?.(ctx, ally, dead);
      }
      const drMult = getDeathrattleMultiplier(p.board);
      const sc = registry.minions[dead.cardId];
      const extraDrIds: string[] = [];
      if (typeof dead.customData.copiedDeathrattleCardIdsJson === 'string') {
        try {
          const parsed = JSON.parse(dead.customData.copiedDeathrattleCardIdsJson);
          if (Array.isArray(parsed)) extraDrIds.push(...parsed.map(String));
        } catch {
          // ignore malformed
        }
      } else if (typeof dead.customData.copiedDeathrattleCardId === 'string' && dead.customData.copiedDeathrattleCardId) {
        extraDrIds.push(dead.customData.copiedDeathrattleCardId);
      }
      const skelStacks = Number(dead.customData.extraSkeletonDeathrattles ?? 0);
      const elemStacks = Number(dead.customData.extraElemDeathrattles ?? 0);
      const nightmareStacks = Number(dead.customData.nightmareStacks ?? 0);
      const nightmareGoldenStacks = Number(dead.customData.nightmareGoldenStacks ?? 0);
      const coinDR = !!dead.customData.extraCoinDeathrattle;
      const dgGolemancy = !!dead.customData.dgGolemancy;
      const magDRs = (dead.magneticAttachments ?? []).filter((att) => !!registry.minions[att.cardId]?.onOutOfCombatDeathrattle);
      const hasAnyOutDr = !!(
        sc?.onOutOfCombatDeathrattle ||
        magDRs.length > 0 ||
        extraDrIds.length > 0 ||
        skelStacks > 0 ||
        elemStacks > 0 ||
        nightmareStacks > 0 ||
        nightmareGoldenStacks > 0 ||
        coinDR ||
        dgGolemancy ||
        dead.customData.dgFreshPerspective ||
        dead.customData.dgMysticEssence
      );
      for (let rep = 0; rep < drMult; rep++) {
        if (hasAnyOutDr) {
          p.persistentData.totalDeathrattlesTriggered = Number(p.persistentData.totalDeathrattlesTriggered ?? 0) + 1;
        }
        if (sc?.onOutOfCombatDeathrattle) {
          sc.onOutOfCombatDeathrattle(ctx, dead, idx);
        }
        for (const att of magDRs) {
          const attProxy: MinionInstance = { ...dead, cardId: att.cardId, isGolden: att.isGolden };
          registry.minions[att.cardId]?.onOutOfCombatDeathrattle?.(ctx, attProxy, idx);
        }
        for (const drCid of extraDrIds) {
          registry.minions[drCid]?.onOutOfCombatDeathrattle?.(ctx, dead, idx);
        }
        for (let i = 0; i < skelStacks; i++) {
          ctx.summonMinionInRecruit(p, 'BG_ICC_026t', false, idx);
        }
        for (let i = 0; i < elemStacks; i++) {
          const e = ctx.summonMinionInRecruit(p, 'BG22_HERO_001p_t1t', false, idx + i);
          if (e) {
            e.nameOverride = '元素';
            e.baseAttack = 1;
            e.baseHealth = 1;
            e.racesOverride = ['ELEMENTAL'];
          }
        }
        for (let i = 0; i < nightmareStacks; i++) {
          ctx.summonMinionInRecruit(p, 'BG37_Giant_822', false, idx + i);
        }
        for (let i = 0; i < nightmareGoldenStacks; i++) {
          ctx.summonMinionInRecruit(p, 'BG37_Giant_822', true, idx + nightmareStacks + i);
        }
        if (dgGolemancy) {
          const g = ctx.summonMinionInRecruit(p, 'BG_ICC_026t', false, idx);
          if (g) {
            const dStats = computeEffectiveStats(dead, p, p.board, false, catalog);
            g.nameOverride = '魔像';
            g.baseAttack = Math.max(1, dStats.attack);
            g.baseHealth = Math.max(1, dStats.maxHealth);
          }
        }
        if (coinDR) {
          ctx.addSpellToHand(p, 'BG28_810');
        }
        if (dead.customData.dgFreshPerspective) {
          p.turnCounters.nextRefreshFreeCount += 2;
        }
        if (dead.customData.dgMysticEssence) {
          const sp = pickRandom(ctx.rng, catalog.tavernSpells.filter((s) => s.techLevel <= p.tavernTier && isSpellLegalForLobby(s.id, state.activeTribes)));
          if (sp) ctx.addSpellToHand(p, sp.id);
        }
        if (hasAnyOutDr) {
          for (const ally of p.board.slice()) {
            registry.minions[ally.cardId]?.onDeathrattleTriggeredInRecruit?.(ctx, ally, dead);
          }
        }
      }

      // Official rule: Deathrattle resolves before Reborn. In Recruit phase, Reborn respawns WITHOUT REBORN!
      if (hadReborn && p.board.length < MAX_BOARD_SIZE) {
        const rebornMinion = createMinionInstance(makeUid(state, 'rbr'), catalog, dead.cardId, dead.isGolden, {
          rebornUsed: true,
          isToken: dead.isToken,
          nameOverride: dead.nameOverride,
          racesOverride: dead.racesOverride ? [...dead.racesOverride] : undefined,
        });
        // Strip REBORN permanently so combat.ts:62 (c.rebornUsed = false) does not re-enable it next combat
        rebornMinion.rebornUsed = true;
        rebornMinion.baseKeywords = rebornMinion.baseKeywords.filter((k) => k !== 'REBORN');
        if (dead.rebornFullHealth) {
          rebornMinion.baseAttack = dead.baseAttack;
          rebornMinion.baseHealth = dead.baseHealth;
          rebornMinion.permanentEnchantments = dead.permanentEnchantments.map((e) => ({
            ...e,
            keywords: e.keywords ? e.keywords.filter((k) => k !== 'REBORN') : undefined,
          }));
          rebornMinion.magneticAttachments = dead.magneticAttachments?.map((a) => ({
            ...a,
            keywords: a.keywords.filter((k) => k !== 'REBORN'),
          }));
          rebornMinion.customData = { ...dead.customData };
          rebornMinion.divineShieldLayers = dead.divineShieldLayers && dead.divineShieldLayers > 0 ? dead.divineShieldLayers : undefined;
          rebornMinion.baseKeywords = dead.baseKeywords.filter((k) => k !== 'REBORN');
          rebornMinion.tempKeywordsUntilNextTurn = dead.tempKeywordsUntilNextTurn.filter((k) => k !== 'REBORN');
          rebornMinion.rebornFullHealth = false;
          rebornMinion.rebornUsed = true;
        } else if (dead.magneticAttachments) {
          for (const att of dead.magneticAttachments) {
            if (!att.isMirroredCopy) {
              returnMinionToPool(state, att.cardId, att.isGolden ? 3 : 1);
            }
          }
        }
        const insertPos = Math.min(p.board.length, idx);
        p.board.splice(insertPos, 0, rebornMinion);
        if (rebornMinion.cardId === 'BG_TTN_401') {
          p.persistentData.astralAutomatonSummoned = Number(p.persistentData.astralAutomatonSummoned ?? 0) + 1;
          rebornMinion.customData.countedAsSummoned = true;
        }
        for (const ally of p.board.slice()) {
          if (ally.uid === rebornMinion.uid) continue;
          registry.minions[ally.cardId]?.onFriendlySummonedInRecruit?.(ctx, ally, rebornMinion);
        }
        logRecruit(state, p, `${getMinionName(rebornMinion, catalog)} 触发复生回到战场！`);
        if (!rebornMinion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(rebornMinion.cardId)) {
          ctx.checkAndResolveTriple(p, rebornMinion.cardId);
        }
      } else {
        if (!dead.isToken) {
          returnMinionToPool(state, dead.cardId, dead.isGolden ? 3 : 1);
        }
        if (dead.magneticAttachments) {
          for (const att of dead.magneticAttachments) {
            if (!att.isMirroredCopy) {
              returnMinionToPool(state, att.cardId, att.isGolden ? 3 : 1);
            }
          }
        }
      }
      return true;
    },
    triggerMinionEndOfTurn: (p, target) => {
      const sc = registry.minions[target.cardId];
      const mult = getEndOfTurnMultiplier(p.board, p);
      if (sc?.onEndOfTurn) {
        for (let i = 0; i < mult; i++) {
          sc.onEndOfTurn(ctx, target);
        }
      }
      if (target.magneticAttachments && target.magneticAttachments.length > 0) {
        for (const att of target.magneticAttachments) {
          const attSc = registry.minions[att.cardId];
          if (attSc?.onEndOfTurn) {
            const attProxy: MinionInstance = { ...target, cardId: att.cardId, isGolden: att.isGolden };
            for (let i = 0; i < mult; i++) {
              attSc.onEndOfTurn(ctx, attProxy);
            }
          }
        }
      }
      const stacks = Number(target.customData.echoingRoarStacks ?? 0);
      if (stacks > 0) {
        for (let i = 0; i < mult; i++) {
          addPermBuff(ctx, target, 3 * stacks, 3 * stacks, '回响咆哮');
        }
      }
      const dsStacks = Number(target.customData.dragonStormStacks ?? 0);
      if (dsStacks > 0) {
        for (let i = 0; i < mult; i++) {
          addPermBuff(ctx, target, 2 * dsStacks, 2 * dsStacks, '巨龙风暴');
        }
      }
      const gruulStacks = Number(target.customData.gruulMightStacks ?? 0);
      if (gruulStacks > 0) {
        for (let i = 0; i < mult; i++) {
          addPermBuff(ctx, target, 4 * gruulStacks, 4 * gruulStacks, '格鲁尔的威力');
        }
      }
      // Dark Gift EoT triggers (稳健成长 / 同类亲和 / 不断复制 / 磁性极化 / 吼声回荡)
      const dgEotA = Number(target.customData.dgEotAtk ?? 0);
      const dgEotH = Number(target.customData.dgEotHp ?? 0);
      if (dgEotA > 0 || dgEotH > 0) {
        for (let i = 0; i < mult; i++) addPermBuff(ctx, target, dgEotA, dgEotH, '黑暗之赐·稳健成长');
      }
      if (target.customData.dgAffinity) {
        const nextTick = Number(target.customData.dgAffinity) + 1;
        target.customData.dgAffinity = nextTick;
        if (nextTick % 2 === 1) {
          const races = getMinionRaces(target, catalog).filter((r) => r !== 'NEUTRAL' && r !== 'ALL');
          const pool = catalog.minions.filter((c) => c.techLevel <= p.tavernTier && isMinionLegalForLobby(c, state.activeTribes) && (races.length === 0 || c.races.some((r) => races.includes(r))));
          for (let i = 0; i < mult; i++) {
            const pick = pickRandom(ctx.rng, pool);
            if (pick) ctx.addMinionToHand(p, pick.id, false);
          }
        }
      }
      if (target.customData.dgReplication) {
        const nextTick = Number(target.customData.dgReplication) + 1;
        target.customData.dgReplication = nextTick;
        if (nextTick % 2 === 1) {
          for (let i = 0; i < mult; i++) ctx.addMinionToHand(p, target.cardId, false);
        }
      }
      if (target.customData.dgPolarization) {
        const legalMagMechs = catalog.minions.filter(
          (c) =>
            c.techLevel <= p.tavernTier &&
            isMinionLegalForLobby(c, state.activeTribes) &&
            c.races.includes('MECHANICAL') &&
            c.mechanics.includes('MAGNETIC'),
        );
        const legalMechs =
          legalMagMechs.length > 0
            ? legalMagMechs
            : catalog.minions.filter(
                (c) => c.techLevel <= p.tavernTier && isMinionLegalForLobby(c, state.activeTribes) && c.races.includes('MECHANICAL'),
              );
        const mechs = legalMechs.length > 0
          ? legalMechs
          : catalog.minions.filter((c) => c.techLevel <= p.tavernTier && c.races.includes('MECHANICAL'));
        for (let i = 0; i < mult; i++) {
          const pick = pickRandom(ctx.rng, mechs);
          if (pick) addPermBuff(ctx, target, pick.attack, pick.health, '黑暗之赐·磁性极化');
        }
      }
      if (target.customData.dgEchoingVoice && sc?.onBattlecry) {
        const bcMult = getBattlecryMultiplier(p.board, p);
        for (let i = 0; i < mult * bcMult; i++) {
          sc.onBattlecry(ctx, target);
        }
      }
    },
    checkMissions: (p, event: MissionEventType, amount = 1) => {
      for (const ally of p.board.slice()) {
        if (ally.missionCompleted) continue;
        registry.minions[ally.cardId]?.onMissionCheck?.(ctx, ally, event, amount);
      }
      advanceDenathriusQuest(ctx, p, event, amount);
    },
    checkAndResolveTriple: (p, cardId) => {
      if (NON_TRIPLABLE_CARD_IDS.has(cardId)) return false;
      const sc = registry.minions[cardId];
      if (sc?.alwaysGoldenNoReward) return false;
      const isDoubleSpeed = getEffectiveHeroId(p) === 'BG34_HERO_002' || p.secondHeroPowerId === 'BG34_HERO_002p'; // 克劳沃斯之力: 2 copies triple -> Coin
      const hasPilferedLamps = p.persistentData.denathriusRewardId === 'BG24_Reward_350';
      const req = isDoubleSpeed || hasPilferedLamps ? 2 : 3;
      const isColorfulWhelp = COLORFUL_WHELP_SET.has(cardId);
      const matchesTriple = (cid: string) => (isColorfulWhelp ? COLORFUL_WHELP_SET.has(cid) : cid === cardId);
      const isNormalTriple = () => {
        const boardMatches = p.board.filter((m) => matchesTriple(m.cardId) && !m.isGolden);
        const handMatches = p.hand.filter(
          (h) => h.kind === 'MINION' && h.minion && !(h.lockedTurns && h.lockedTurns > 0) && matchesTriple(h.minion.cardId) && !h.minion.isGolden,
        );
        return boardMatches.length + handMatches.length >= req;
      };
      if (!isNormalTriple()) return false;

      let resolved = false;
      while (isNormalTriple()) {
        const collected: MinionInstance[] = [];
        const takeFromBoard: number[] = [];
        for (let i = 0; i < p.board.length && collected.length < req; i++) {
          const m = p.board[i];
          if (matchesTriple(m.cardId) && !m.isGolden) {
            collected.push(m);
            takeFromBoard.push(i);
          }
        }
        for (let i = takeFromBoard.length - 1; i >= 0; i--) {
          p.board.splice(takeFromBoard[i], 1);
        }
        const takeFromHand: number[] = [];
        for (let i = 0; i < p.hand.length && collected.length < req; i++) {
          const h = p.hand[i];
          if (h.kind === 'MINION' && h.minion && !(h.lockedTurns && h.lockedTurns > 0) && matchesTriple(h.minion.cardId) && !h.minion.isGolden) {
            collected.push(h.minion);
            takeFromHand.push(i);
          }
        }
        for (let i = takeFromHand.length - 1; i >= 0; i--) {
          p.hand.splice(takeFromHand[i], 1);
        }
        // Prune stale queued Timewarped Zerus choices for consumed copies
        const consumedUids = new Set(collected.map((c) => c.uid));
        p.pendingChoices = p.pendingChoices.filter(
          (ch) => !(ch.effectKey === 'TW_ZEUS_TRANSFORM' && consumedUids.has(String(ch.effectData?.zerusUid ?? ''))),
        );

        const golden = createMinionInstance(makeUid(state, 'mg'), catalog, cardId, true, {
          grantsTripleReward: !isDoubleSpeed,
        });
        if (isDoubleSpeed) {
          golden.customData.twDoubleSpeedCoin = true;
        }
        // Preserve Timewarped Zerus base stat delta (e.g. 6/6 into smaller minion) & shifting marker
        if (cardId !== 'BG34_Giant_671') {
          const baseDef = getMinionDef(catalog, cardId);
          for (const c of collected) {
            if (c.customData.isTimewarpedZerus) {
              const dAtk = c.baseAttack - (baseDef?.attack ?? 0);
              const dHp = c.baseHealth - (baseDef?.health ?? 1);
              if (dAtk !== 0 || dHp !== 0) {
                golden.permanentEnchantments.push({
                  id: makeUid(state, 'enc'),
                  sourceName: '时空扭曲泽鲁斯',
                  attack: dAtk,
                  health: dHp,
                });
              }
            }
          }
        }
        if (cardId === 'BG34_Giant_671' || collected.every((c) => Boolean(c.customData.isTimewarpedZerus))) {
          golden.customData.isTimewarpedZerus = true;
        }
        // Combine ALL permanent enchantments, magnetic attachments, customData & mission state (Q1/Q2)!
        const allAttachments: NonNullable<MinionInstance['magneticAttachments']> = [];
        for (const c of collected) {
          for (const e of c.permanentEnchantments) {
            golden.permanentEnchantments.push({ ...e, keywords: e.keywords ? [...e.keywords] : undefined });
          }
          if (c.magneticAttachments) allAttachments.push(...c.magneticAttachments);
        }
        if (allAttachments.length > 0) golden.magneticAttachments = allAttachments;

        // 1) Additive customData keys (self-scaling *Extra & external enchantment stacks)
        const SUM_KEYS = [
          'tichExtra',
          'fireforgedExtra',
          'netherExtraAtk',
          'netherExtraHp',
          'hammerExtra',
          'musicianExtraAtk',
          'musicianExtraHp',
          'prophetExtra',
          'echoingRoarStacks',
          'dragonStormStacks',
          'gruulMightStacks',
          'extraSkeletonDeathrattles',
          'bloodGemsApplied',
          'darylHats',
          'winnersBreadPending',
        ];
        for (const k of SUM_KEYS) {
          const total = collected.reduce((s, c) => s + Number(c.customData[k] ?? 0), 0);
          if (total > 0) golden.customData[k] = total;
        }

        // 2) Max-progress customData keys (Patient Scout tier, goldSpent / play counters)
        if (collected.some((c) => c.customData.scoutTier !== undefined)) {
          const maxScout = Math.max(1, ...collected.map((c) => Number(c.customData.scoutTier ?? 1)));
          if (maxScout > 1 || collected.some((c) => 'scoutTier' in c.customData)) {
            golden.customData.scoutTier = maxScout;
          }
        }
        for (const k of ['goldSpent', 'elCnt', 'playedCnt']) {
          const best = Math.max(0, ...collected.map((c) => Number(c.customData[k] ?? 0)));
          if (best > 0) golden.customData[k] = best;
        }
        // 2b) Preserve Dark Gifts, racesOverride, divineShieldLayers, rebornFullHealth, temp keywords & taught/crew JSON arrays
        for (const arrKey of ['taughtSpellIdsJson', 'nellyCrewJson']) {
          const merged: string[] = [];
          for (const c of collected) {
            const raw = c.customData[arrKey];
            if (typeof raw === 'string' && raw.length > 0) {
              try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) merged.push(...parsed.map(String).filter(Boolean));
              } catch {
                // ignore malformed JSON
              }
            }
          }
          if (merged.length > 0) golden.customData[arrKey] = JSON.stringify(merged);
        }
        for (const c of collected) {
          if (c.racesOverride && !golden.racesOverride) golden.racesOverride = [...c.racesOverride];
          if (c.divineShieldLayers) golden.divineShieldLayers = Math.max(golden.divineShieldLayers ?? 0, c.divineShieldLayers);
          if (c.rebornFullHealth) golden.rebornFullHealth = true;
          if (c.tempKeywordsUntilNextTurn && c.tempKeywordsUntilNextTurn.length > 0) {
            const merged = new Set([...(golden.tempKeywordsUntilNextTurn ?? []), ...c.tempKeywordsUntilNextTurn]);
            golden.tempKeywordsUntilNextTurn = [...merged];
          }
          for (const [ck, cv] of Object.entries(c.customData)) {
            if ((ck.startsWith('dg') || ck.startsWith('darkGift')) && cv !== undefined) {
              if (golden.customData[ck] === undefined) golden.customData[ck] = cv;
            }
          }
        }

        // 3) Mission progress & completion (incomplete wins so golden can still earn doubled reward!)
        const allDone = collected.every((c) => c.missionCompleted);
        if (allDone) {
          golden.missionCompleted = true;
          golden.missionProgress = Math.max(0, ...collected.map((c) => c.missionProgress));
        } else {
          golden.missionCompleted = false;
          golden.missionProgress = Math.max(
            0,
            ...collected.filter((c) => !c.missionCompleted).map((c) => c.missionProgress),
          );
          if (collected.some((c) => c.customData.survivedCheckArmed)) {
            golden.customData.survivedCheckArmed = true;
          }
        }

        // Put golden card directly into hand (guaranteed even if hand was at 10 before removing copies)
        p.hand.push({
          uid: makeUid(state, 'hg'),
          kind: 'MINION',
          cardId,
          cost: 0,
          minion: golden,
        });
        p.triplesCount += 1;
        resolved = true;
        logRecruit(state, p, `★ 达成三连！合成金色 ${getMinionName(golden, catalog)}`);
      }
      return resolved;
    },
  };
  return ctx;
}

function feedDemonFromFeedMinion(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  feedMinion: MinionInstance,
): boolean {
  const demons = player.board.filter((m) => hasTribe(m, 'DEMON', catalog));
  if (demons.length === 0) return false;
  const target = pickRandom(state.rng, demons);
  if (!target) return false;

  const atk = feedMinion.baseAttack + feedMinion.permanentEnchantments.reduce((s, e) => s + e.attack, 0);
  const hp = feedMinion.baseHealth + feedMinion.permanentEnchantments.reduce((s, e) => s + e.health, 0);
  const ctx = buildRecruitContext(state, player, catalog, registry);
  addPermBuff(ctx, target, atk, hp, '恶魔饲料');
  for (const ally of player.board.slice()) {
    registry.minions[ally.cardId]?.onAnyMinionConsumed?.(ctx, ally, atk, hp);
  }
  logRecruit(state, player, `恶魔饲料喂给了 ${getMinionName(target, catalog)}（+${atk}/+${hp}）`);
  return true;
}

function refillShopSlotAfterDemonFeed(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  if (player.shop.length >= 7) return;
  const def = drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier);
  if (!def) return;
  const m = createMinionInstance(makeUid(state, 'sm'), catalog, def.id, false);
  const sc = registry.minions[def.id];
  if (sc?.alwaysGoldenNoReward) m.isGolden = true;
  applyTavernBuffsToMinion(player, m, catalog);
  player.shop.push({
    uid: makeUid(state, 'of'),
    kind: 'MINION',
    cardId: def.id,
    cost: sc?.customBuyCost ?? MINION_BUY_COST,
    frozen: false,
    minion: m,
  });
}

export function resolveShopDemonFeeds(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  let guard = 0;
  while (guard < 14) {
    guard += 1;
    if (!player.board.some((m) => hasTribe(m, 'DEMON', catalog))) break;
    const feedIdx = player.shop.findIndex((o) => o.kind === 'MINION' && o.cardId === DEMON_FEED_CARD_ID && o.minion);
    if (feedIdx < 0) break;
    const offer = player.shop[feedIdx];
    if (!offer?.minion) break;
    player.shop.splice(feedIdx, 1);
    feedDemonFromFeedMinion(state, player, catalog, registry, offer.minion);
    refillShopSlotAfterDemonFeed(state, player, catalog, registry);
  }
}

const WISDOMBALL_TECH_IDS = [
  'BG_LOE_077', // 布莱恩·铜须
  'BG25_354', // 提图斯·瑞文戴尔
  'BG26_ICC_901', // 达卡莱附魔师
  'BG23_318', // 莽神火车王
  'BG22_402', // 螳螂妖女皇
  'BG25_016', // 辛多雷直射手
  'BG35_883', // 巴琳达·斯通赫尔斯
  'BG22_403', // 小瞎眼
];

export function rollShopOffers(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  opts?: { skipRefreshBuffs?: boolean },
): void {
  const rawMinionSlots = TAVERN_MINION_SLOTS[player.tavernTier] ?? 4;
  const extraShopSlots = Number(player.persistentData.extraShopSlots ?? 0);
  const baseMinionSlots = Math.min(
    7,
    Math.max(1, rawMinionSlots - (getEffectiveHeroId(player) === 'TB_BaconShop_HERO_27' ? 1 : 0)) + extraShopSlots,
  );
  const minionSlots = player.persistentData.shopAlways7 ? Math.max(6, baseMinionSlots) : baseMinionSlots;
  const currentMinions = player.shop.filter((o) => o.kind === 'MINION').length;
  const minionsToAdd = Math.max(0, minionSlots - currentMinions);
  const lostCityMaxTier = player.board.reduce((max, m) => (m.cardId === 'BG37_Giant_233' ? Math.max(max, m.isGolden ? 3 : 2) : max), 0);
  const helpfulLeft = Number(player.persistentData.helpfulRefreshesLeft ?? 0);
  const helpfulThisTurn = Boolean(player.persistentData.helpfulRefreshesThisTurn);
  const permWisdomball = Boolean(player.persistentData.permanentWisdomball);
  const guaranteedFirst = Boolean(player.persistentData.helpfulFirstGuaranteed);
  const hasWisdomball = helpfulThisTurn || permWisdomball || helpfulLeft > 0;
  const canTryHelpful = !opts?.skipRefreshBuffs && hasWisdomball && minionsToAdd >= 3;
  // Permanent quest reward triggers ~45% per refresh; active this-turn spell triggers ~70% per refresh
  const triggerChance = helpfulThisTurn || helpfulLeft > 0 ? 70 : 45;
  const triggerHelpful = canTryHelpful && (guaranteedFirst || nextInt(state.rng, 0, 99) < triggerChance);

  if (triggerHelpful) {
    if (helpfulLeft > 0 && !helpfulThisTurn && !permWisdomball) {
      player.persistentData.helpfulRefreshesLeft = helpfulLeft - 1;
    }
    player.persistentData.helpfulFirstGuaranteed = false;

    // Compute majority tribe on board
    const tribeCounts: Record<string, number> = {};
    for (const bm of player.board) {
      for (const r of getMinionRaces(bm, catalog)) {
        if (r !== 'ALL' && r !== 'NEUTRAL') tribeCounts[r] = (tribeCounts[r] ?? 0) + 1;
      }
    }
    const majorityTribe = Object.entries(tribeCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const nonGoldenBoard = player.board.filter((m) => !m.isGolden && Boolean(catalog.minionById[m.cardId]));

    type HelpfulOutcome = {
      id: string;
      title: string;
      subtitle: string;
    };
    const candidates: HelpfulOutcome[] = [
      ...(player.board.length > 0
        ? [{ id: 'COPY_BOARD', title: '复制你的战队', subtitle: '酒馆刷出了你当前场上随从的复制！' }]
        : []),
      { id: 'TECH_UTILITY', title: '一页对策与核心卡', subtitle: '铜须、瑞文、达卡莱、火车王等高价值核心云集！' },
      ...(catalog.tier7Minions.length > 0
        ? [{ id: 'LEGENDARY_T7', title: '传奇降临', subtitle: '酒馆中出现了一张 7 本传奇随从与高星随从！' }]
        : []),
      ...(nonGoldenBoard.length > 0
        ? [{ id: 'ALL_SAME_TRIPLE', title: '全馆相同随从', subtitle: '整页刷出同一张你的随从，轻松碰三连！' }]
        : []),
      { id: 'GOLDEN_SURPRISE', title: '金色惊喜', subtitle: '酒馆中有一个随机随从直接变为金色！' },
      { id: 'DIVINE_SHIELD_SHOP', title: '一页圣盾随从', subtitle: '酒馆全部刷新为具有圣盾的随从！' },
      { id: 'ALL_SPELLS', title: '一页精选酒馆法术', subtitle: '酒馆全部刷新为高阶酒馆法术牌！' },
      ...(majorityTribe
        ? [{ id: 'TRIBE_HIGH_TIER', title: '满馆主力种族核心', subtitle: '酒馆刷满你场上主力种族的高星核心！' }]
        : []),
    ];
    const prevId = String(player.persistentData.lastHelpfulRefreshId ?? '');
    const filtered = candidates.filter((c) => c.id !== prevId);
    const picked = pickRandom(state.rng, filtered.length > 0 ? filtered : candidates) ?? candidates[0];
    const nextNonce = Number(player.persistentData.helpfulRefreshNonce ?? 0) + 1;
    player.persistentData.helpfulRefreshNonce = nextNonce;
    player.persistentData.lastHelpfulRefreshId = picked.id;
    player.persistentData.lastHelpfulRefreshTitle = picked.title;
    player.persistentData.lastHelpfulRefreshSubtitle = picked.subtitle;
    logRecruit(state, player, `🔮 智慧之球：${picked.title} — ${picked.subtitle}`);

    const pushShopMinion = (cardId: string, isGolden = false, extraBuff?: { atk: number; hp: number; ds?: boolean }) => {
      const def = catalog.minionById[cardId] ?? catalog.tier7ById[cardId] ?? catalog.tokenById[cardId];
      if (!def) return;
      const m = createMinionInstance(makeUid(state, 'sm'), catalog, def.id, isGolden);
      const sc = registry.minions[def.id];
      if (sc?.alwaysGoldenNoReward) m.isGolden = true;
      applyTavernBuffsToMinion(player, m, catalog);
      if (extraBuff) {
        m.permanentEnchantments.push({
          id: makeUid(state, 'wb'),
          sourceName: '智慧之球',
          attack: extraBuff.atk,
          health: extraBuff.hp,
          keywords: extraBuff.ds ? ['DIVINE_SHIELD'] : undefined,
        });
      }
      const isSilas = getEffectiveHeroId(player) === 'TB_BaconShop_HERO_90';
      const hasTicket = isSilas && nextInt(state.rng, 0, 99) < 35;
      if (hasTicket) m.customData.hasDarkmoonTicket = true;
      player.shop.push({
        uid: makeUid(state, 'of'),
        kind: 'MINION',
        cardId: def.id,
        cost: sc?.customBuyCost ?? MINION_BUY_COST,
        frozen: false,
        ...(hasTicket ? { hasDarkmoonTicket: true } : {}),
        minion: m,
      });
    };

    if (picked.id === 'COPY_BOARD') {
      for (let i = 0; i < Math.min(minionsToAdd, player.board.length); i++) {
        const src = player.board[i];
        pushShopMinion(src.cardId, false);
      }
      return;
    }
    if (picked.id === 'TECH_UTILITY') {
      const legalTech = WISDOMBALL_TECH_IDS.filter((id) => Boolean(catalog.minionById[id]));
      for (let i = 0; i < minionsToAdd; i++) {
        const cid = legalTech[i % legalTech.length] ?? pickRandom(state.rng, legalTech);
        if (cid) pushShopMinion(cid, false);
      }
      return;
    }
    if (picked.id === 'LEGENDARY_T7') {
      // Official Wondrous Wisdomball: strictly 1 Tier 7 minion + high-tier minions
      const t7Count = 1;
      const t7 = pickRandom(state.rng, getLegalTier7Minions(catalog, state.activeTribes));
      if (t7) pushShopMinion(t7.id, false);
      const hiTier = Math.min(6, player.tavernTier + 1);
      for (let i = t7Count; i < minionsToAdd; i++) {
        const def =
          drawMinionFromPool(state.minionPool, catalog, state.rng, hiTier, undefined, hiTier) ??
          drawMinionFromPool(state.minionPool, catalog, state.rng, hiTier);
        if (def) pushShopMinion(def.id, false);
      }
      return;
    }
    if (picked.id === 'ALL_SAME_TRIPLE' && nonGoldenBoard.length > 0) {
      const target = pickRandom(state.rng, nonGoldenBoard) ?? nonGoldenBoard[0];
      for (let i = 0; i < minionsToAdd; i++) {
        pushShopMinion(target.cardId, false);
      }
      return;
    }
    if (picked.id === 'ALL_SPELLS') {
      const hiSpells = catalog.tavernSpells.filter((s) => s.techLevel <= player.tavernTier && s.techLevel >= Math.max(2, player.tavernTier - 2) && isSpellLegalForLobby(s.id, state.activeTribes));
      const spPool = hiSpells.length > 0 ? hiSpells : catalog.tavernSpells.filter((s) => s.techLevel <= player.tavernTier && isSpellLegalForLobby(s.id, state.activeTribes));
      const totalSpells = Math.min(7, minionsToAdd + 1);
      for (let i = 0; i < totalSpells; i++) {
        const sp = pickRandom(state.rng, spPool);
        if (sp) {
          player.shop.push({ uid: makeUid(state, 'os'), kind: 'SPELL', cardId: sp.id, cost: sp.cost, frozen: false });
        }
      }
      return;
    }
    if (picked.id === 'TRIBE_HIGH_TIER' && majorityTribe) {
      const minT = Math.max(2, player.tavernTier - 2);
      for (let i = 0; i < minionsToAdd; i++) {
        const def =
          drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier, (d) => d.techLevel >= minT && (d.races.includes(majorityTribe) || d.races.includes('ALL'))) ??
          drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier, (d) => d.races.includes(majorityTribe) || d.races.includes('ALL')) ??
          drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier);
        if (def) pushShopMinion(def.id, false);
      }
      return;
    }
    if (picked.id === 'DIVINE_SHIELD_SHOP') {
      // Full page of actual Divine Shield minions!
      const dsPool = catalog.minions.filter(
        (d) => d.techLevel <= player.tavernTier && d.mechanics.includes('DIVINE_SHIELD') && isMinionLegalForLobby(d, state.activeTribes),
      );
      const fallbackDs = dsPool.length > 0 ? dsPool : catalog.minions.filter((d) => d.mechanics.includes('DIVINE_SHIELD') && isMinionLegalForLobby(d, state.activeTribes));
      for (let i = 0; i < minionsToAdd; i++) {
        const def =
          drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier, (d) => d.mechanics.includes('DIVINE_SHIELD')) ??
          pickRandom(state.rng, fallbackDs) ??
          drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier);
        if (!def) break;
        pushShopMinion(def.id, false);
      }
      return;
    }
    // GOLDEN_SURPRISE: strictly 1 random minion in the Tavern turned Golden!
    const goldenSlot = nextInt(state.rng, 0, Math.max(0, minionsToAdd - 1));
    for (let i = 0; i < minionsToAdd; i++) {
      const def = drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier);
      if (!def) break;
      pushShopMinion(def.id, i === goldenSlot);
    }
    return;
  }

  const isSilas = getEffectiveHeroId(player) === 'TB_BaconShop_HERO_90';
  const newlyAddedMinionOffers: ShopOffer[] = [];
  for (let i = 0; i < minionsToAdd; i++) {
    const def = drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier);
    if (!def) break;
    // 时空扭曲失落之城掠夺者 (BG37_Giant_233): T1/T2 (golden: <=T3) minions become Pirate Bounties
    if (lostCityMaxTier > 0 && def.techLevel <= lostCityMaxTier) {
      const bountyId = pickRandomBountyId(state.rng);
      const bDef = catalog.spellById[bountyId] ?? catalog.tokenById[bountyId];
      if (bDef) {
        returnMinionToPool(state, def.id, 1);
        player.shop.push({
          uid: makeUid(state, 'os'),
          kind: 'SPELL',
          cardId: bountyId,
          cost: bDef.cost ?? 2,
          frozen: false,
        });
        continue;
      }
    }
    const m = createMinionInstance(makeUid(state, 'sm'), catalog, def.id, false);
    const sc = registry.minions[def.id];
    if (sc?.alwaysGoldenNoReward) m.isGolden = true;
    applyTavernBuffsToMinion(player, m, catalog);
    const hasTicket = isSilas && nextInt(state.rng, 0, 99) < 35;
    if (hasTicket) m.customData.hasDarkmoonTicket = true;
    const baseBuyCost = sc?.customBuyCost ?? MINION_BUY_COST;
    const newOffer: ShopOffer = {
      uid: makeUid(state, 'of'),
      kind: 'MINION',
      cardId: def.id,
      cost: baseBuyCost,
      frozen: false,
      ...(hasTicket ? { hasDarkmoonTicket: true } : {}),
      minion: m,
    };
    player.shop.push(newOffer);
    newlyAddedMinionOffers.push(newOffer);
  }
  // On Turn 1 for Silas Darkmoon, guarantee at least 1 Darkmoon Ticket in the opening shop
  if (isSilas && state.turn === 1 && newlyAddedMinionOffers.length > 0 && !newlyAddedMinionOffers.some((o) => o.hasDarkmoonTicket)) {
    const picked = pickRandom(state.rng, newlyAddedMinionOffers);
    if (picked?.minion) {
      picked.hasDarkmoonTicket = true;
      picked.minion.customData.hasDarkmoonTicket = true;
    }
  }

  // Apply queued "on refresh, give a random shop minion +X/+Y" buffs (幼体水波 / 爆焰灯神 / 乘借东风)
  if (!opts?.skipRefreshBuffs) {
    const rrAtk = Number(player.persistentData.refreshRandomBuffAtk ?? 0);
    const rrHp = Number(player.persistentData.refreshRandomBuffHp ?? 0);
    if (rrAtk > 0 || rrHp > 0) {
      const mOffers = player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      const pick = pickRandom(state.rng, mOffers);
      if (pick?.minion) {
        pick.minion.permanentEnchantments.push({
          id: makeUid(state, 'enc'),
          sourceName: '刷新强化',
          attack: rrAtk,
          health: rrHp,
        });
      }
    }

    // Apply queued Demon Feeds (`恶魔饲料` BG35_150t) from 实验室助理 / 受困的钟舌恶魔 / 林地亵渎者 / 扭曲的愤怒卫士 / 时空扭曲恐惧卫士 / 时空扭曲实验室助理
    const feedCount = popNextRefreshDemonFeeds(player);
    for (let i = 0; i < feedCount; i++) {
      const feedMinion = createMinionInstance(makeUid(state, 'df'), catalog, DEMON_FEED_CARD_ID, false);
      applyTavernBuffsToMinion(player, feedMinion, catalog);
      const fed = feedDemonFromFeedMinion(state, player, catalog, registry, feedMinion);
      if (!fed) {
        // No friendly Demon on board yet: place 恶魔饲料 directly into the Tavern shop so it waits until a Demon is played (or can be bought/eaten)
        if (player.shop.length < 7) {
          player.shop.push({
            uid: makeUid(state, 'of'),
            kind: 'MINION',
            cardId: DEMON_FEED_CARD_ID,
            cost: MINION_BUY_COST,
            frozen: false,
            minion: feedMinion,
          });
        } else {
          // Replace the last non-frozen regular minion offer to make room for the Demon Feed
          const replaceIdx = [...player.shop].reverse().findIndex(
            (o) => o.kind === 'MINION' && !o.frozen && o.cardId !== DEMON_FEED_CARD_ID,
          );
          if (replaceIdx >= 0) {
            const actualIdx = player.shop.length - 1 - replaceIdx;
            const old = player.shop[actualIdx];
            if (old?.minion && !old.minion.isToken) {
              returnMinionToPool(state, old.minion.cardId, old.minion.isGolden ? 3 : 1);
            }
            player.shop[actualIdx] = {
              uid: makeUid(state, 'of'),
              kind: 'MINION',
              cardId: DEMON_FEED_CARD_ID,
              cost: MINION_BUY_COST,
              frozen: false,
              minion: feedMinion,
            };
          }
        }
      }
    }
  }
  // Also resolve any pre-existing frozen Demon Feeds in the shop if a friendly Demon is now on board
  resolveShopDemonFeeds(state, player, catalog, registry);

  // Ensure 1 Tavern Spell offer (if none already frozen in shop)
  const hasSpell = player.shop.some((o) => o.kind === 'SPELL');
  if (!hasSpell && player.shop.length < 7) {
    const spDef = drawSpellFromPool(state.spellPool, catalog, state.rng, player.tavernTier);
    if (spDef) {
      player.shop.push({
        uid: makeUid(state, 'os'),
        kind: 'SPELL',
        cardId: spDef.id,
        cost: spDef.cost,
        frozen: false,
      });
    }
  }
  // Extra Timewarped Minor shop offers: BG34_Giant_066 (extra spell), BG34_Giant_589 (extra Pirate), BG34_Giant_586 (extra frozen Elemental)
  const extraSpells = player.board.reduce((s, m) => s + (m.cardId === 'BG34_Giant_066' ? (m.isGolden ? 2 : 1) : 0), 0);
  for (let i = 0; i < extraSpells && player.shop.length < 7; i++) {
    const spDef = drawSpellFromPool(state.spellPool, catalog, state.rng, player.tavernTier);
    if (spDef) player.shop.push({ uid: makeUid(state, 'os'), kind: 'SPELL', cardId: spDef.id, cost: spDef.cost, frozen: false });
  }
  const extraPirates = player.board.reduce((s, m) => s + (m.cardId === 'BG34_Giant_589' ? (m.isGolden ? 2 : 1) : 0), 0);
  for (let i = 0; i < extraPirates && player.shop.length < 7; i++) {
    const pDef = drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier, (d) => d.races.includes('PIRATE'));
    if (pDef) {
      const m = createMinionInstance(makeUid(state, 'sm'), catalog, pDef.id, false);
      applyTavernBuffsToMinion(player, m, catalog);
      player.shop.push({ uid: makeUid(state, 'of'), kind: 'MINION', cardId: pDef.id, cost: MINION_BUY_COST, frozen: false, minion: m });
    }
  }
  const extraElem = player.board.reduce((s, m) => s + (m.cardId === 'BG34_Giant_586' ? (m.isGolden ? 2 : 1) : 0), 0);
  for (let i = 0; i < extraElem && player.shop.length < 7; i++) {
    const eDef = drawMinionFromPool(state.minionPool, catalog, state.rng, player.tavernTier, (d) => d.races.includes('ELEMENTAL'));
    if (eDef) {
      const m = createMinionInstance(makeUid(state, 'sm'), catalog, eDef.id, false);
      applyTavernBuffsToMinion(player, m, catalog);
      player.shop.push({ uid: makeUid(state, 'of'), kind: 'MINION', cardId: eDef.id, cost: MINION_BUY_COST, frozen: true, minion: m });
    }
  }
}

export function getOfferEffectiveCost(
  player: PlayerState,
  offer: ShopOffer,
  registry: CardScriptRegistry,
  catalog?: ActiveCatalog,
): number {
  const heroSc = registry.heroes[getEffectiveHeroId(player)];
  let cost = offer.cost;
  if (
    offer.kind === 'MINION' &&
    (player.persistentData.denathriusRewardId === 'BG27_Reward_811' || player.persistentData.friendsFamilyDiscount)
  ) {
    cost = Math.min(cost, 2);
  }
  if (heroSc?.onModifyBuyCost) {
    cost = heroSc.onModifyBuyCost(player, offer.kind, cost);
  }
  if (offer.kind === 'SPELL') {
    if (!registry.spells[offer.cardId]?.buyWithHealth) {
      const spellDisc =
        Number(player.persistentData.nextSpellCostDiscount ?? 0) +
        (player.turnCounters.spellCostDiscount ?? 0) +
        (player.turnCounters.spellCostDiscountThisTurn ?? 0);
      cost -= spellDisc;
    }
    // 时空扭曲前台礼宾 (BG37_Giant_231): stat-buff Tavern Spells cost (1) less per normal (2 golden)
    const spText = catalog?.spellById[offer.cardId]?.text ?? '';
    if (!registry.spells[offer.cardId]?.buyWithHealth && (spText.includes('获得') || spText.includes('+'))) {
      const concierge = player.board.reduce((s, m) => s + (m.cardId === 'BG37_Giant_231' ? (m.isGolden ? 2 : 1) : 0), 0);
      cost -= concierge;
    }
  } else {
    cost -= player.turnCounters.minionCostDiscount ?? 0;
    const isBattlecry =
      !!registry.minions[offer.cardId]?.onBattlecry ||
      !!catalog?.minionById[offer.cardId]?.mechanics.includes('BATTLECRY');
    if (isBattlecry) {
      const bcChargeDisc = Number(player.persistentData.nextBattlecryDiscountCharges ?? 0) > 0 ? 1 : 0;
      const bcDisc =
        Number(player.persistentData.nextBattlecryMinionCostDiscount ?? 0) +
        bcChargeDisc +
        Number(player.turnCounters.battlecryMinionCostDiscount ?? 0);
      const champDisc = player.board.reduce((s, m) => s + (m.cardId === 'BG37_Giant_402' ? (m.isGolden ? 2 : 1) : 0), 0);
      cost -= bcDisc + champDisc;
    }
  }
  return Math.max(0, cost);
}

export function getRefreshEffectiveCost(player: PlayerState, registry: CardScriptRegistry): number {
  if (player.turnCounters.nextRefreshFreeCount > 0) return 0;
  let cost = REFRESH_BASE_COST;
  const heroSc = registry.heroes[getEffectiveHeroId(player)];
  if (heroSc?.onModifyRefreshCost) cost = heroSc.onModifyRefreshCost(player, cost);
  cost = Math.max(0, cost - player.turnCounters.refreshCostDiscount - Number(player.persistentData.permanentRefreshDiscount ?? 0));
  return cost;
}

export function getUpgradeEffectiveCost(player: PlayerState, registry: CardScriptRegistry): number {
  if (player.tavernTier >= 6) return 0;
  let cost = player.upgradeCost;
  const heroSc = registry.heroes[getEffectiveHeroId(player)];
  if (heroSc?.onModifyUpgradeCost) cost = heroSc.onModifyUpgradeCost(player, cost);
  return Math.max(0, cost);
}

function getModalBlockError(player: PlayerState): string | null {
  if (!player.isHuman) return null;
  if (player.timewarpSession) return '时空扭曲酒馆开启期间无法操作手牌或酒馆';
  if (player.pendingChoices.length > 0) return '请先完成当前发现/抉择后再操作';
  return null;
}

export function buyOffer(
  state: GameState,
  player: PlayerState,
  offerUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const idx = player.shop.findIndex((o) => o.uid === offerUid);
  if (idx < 0) return { ok: false, error: '酒馆中没有该卡牌' };
  const offer = player.shop[idx];
  const spScript = offer.kind === 'SPELL' ? registry.spells[offer.cardId] : undefined;
  const cost = getOfferEffectiveCost(player, offer, registry, catalog);

  if (player.hand.length >= MAX_HAND_SIZE) {
    return { ok: false, error: '手牌已满（上限10张）' };
  }

  const ctx = buildRecruitContext(state, player, catalog, registry);

  // Spell that buys with health (e.g. 拼命发掘 BG28_571)
  let paidWithGold = false;
  if (offer.kind === 'SPELL' && spScript?.buyWithHealth) {
    if (player.health + player.armor <= cost) {
      return { ok: false, error: '生命值不足' };
    }
    ctx.dealSelfDamage(player, cost, '拼命发掘');
  } else {
    if (player.gold < cost) return { ok: false, error: '铸币不足' };
    player.gold -= cost;
    player.turnCounters.goldSpent += cost;
    paidWithGold = true;
  }

  player.shop.splice(idx, 1);
  player.turnCounters.shopBoughtThisTurn = true;

  if (offer.kind === 'MINION') {
    const minion = offer.minion ?? createMinionInstance(makeUid(state, 'm'), catalog, offer.cardId, false);
    // 石头人 (BG34_950): next bought minion gets +30/+30 and stats doubled (golden: tripled) per stack
    const stoneStacks = Number(player.persistentData.nextBoughtMinionStoneStacks ?? 0);
    const stoneGolden = Boolean(player.persistentData.nextBoughtMinionStoneGolden);
    if (stoneStacks > 0) {
      player.persistentData.nextBoughtMinionStoneStacks = 0;
      player.persistentData.nextBoughtMinionStoneGolden = false;
      const bonusMult = stoneGolden ? 2 : 1; // +100% for double, +200% for triple
      for (let s = 0; s < stoneStacks; s++) {
        addPermBuff(ctx, minion, 30, 30, '石头人');
        const curA = minion.baseAttack + minion.permanentEnchantments.reduce((acc, e) => acc + e.attack, 0);
        const curH = minion.baseHealth + minion.permanentEnchantments.reduce((acc, e) => acc + e.health, 0);
        addPermBuff(ctx, minion, curA * bonusMult, curH * bonusMult, stoneGolden ? '石头人（三倍）' : '石头人（翻倍）');
      }
      logRecruit(state, player, `石头人强化生效（×${stoneStacks}${stoneGolden ? '，金色三倍' : ''}）！`);
    }
    const boughtCardId = minion.cardId;
    const minionSc = registry.minions[boughtCardId];
    const isDoubleSpeed = getEffectiveHeroId(player) === 'BG34_HERO_002' || player.secondHeroPowerId === 'BG34_HERO_002p';
    if (minion.isGolden && !minionSc?.alwaysGoldenNoReward) {
      if (isDoubleSpeed) {
        minion.grantsTripleReward = false;
        minion.customData.twDoubleSpeedCoin = true;
      } else {
        minion.grantsTripleReward = true;
      }
      player.triplesCount += 1;
    }
    const handCard: HandCard = {
      uid: makeUid(state, 'h'),
      kind: 'MINION',
      cardId: boughtCardId,
      cost: 0,
      minion,
    };
    ctx.addCardToHand(player, handCard);
    player.turnCounters.minionsBought += 1;
    if (hasTribe(minion, 'PIRATE', catalog)) player.turnCounters.piratesBought += 1;

    // Clear one-shot minion cost discounts if applied
    if (player.turnCounters.minionCostDiscount > 0) player.turnCounters.minionCostDiscount = 0;
    const isBattlecry =
      !!registry.minions[boughtCardId]?.onBattlecry ||
      !!catalog.minionById[boughtCardId]?.mechanics.includes('BATTLECRY');
    if (isBattlecry) {
      player.persistentData.nextBattlecryMinionCostDiscount = 0;
      const charges = Number(player.persistentData.nextBattlecryDiscountCharges ?? 0);
      if (charges > 0) player.persistentData.nextBattlecryDiscountCharges = charges - 1;
      player.turnCounters.battlecryMinionCostDiscount = 0;
    }

    if (minion.isGolden && !minionSc?.alwaysGoldenNoReward) {
      logRecruit(state, player, `★ 购买金色 ${getMinionName(minion, catalog)}（${cost} 铸币，上场时获得三连奖励）`);
    } else {
      logRecruit(state, player, `购买 ${getMinionName(minion, catalog)}（${cost} 铸币）`);
    }

    registry.minions[boughtCardId]?.onBuy?.(ctx, minion);
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onAnyMinionBought?.(ctx, ally, minion, cost);
    }
    const effHeroId = getEffectiveHeroId(player);
    registry.heroes[effHeroId]?.onAnyMinionBought?.(ctx, minion);
    runTrinketsOnBuy(ctx, minion);
    runDenathriusRewardOnBuyMinion(ctx, minion.uid);
    const mTier = catalog.minionById[boughtCardId]?.techLevel ?? 1;
    registry.heroes[effHeroId]?.onAnyCardBought?.(ctx, 'MINION', boughtCardId, mTier);
    ctx.checkMissions(player, 'BUY_MINION', 1);

    if (!minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(boughtCardId)) {
      ctx.checkAndResolveTriple(player, boughtCardId);
    }
    // 自然的平衡 (BG20_HERO_242p): track total levels bought; every 20 -> Triple Reward
    if (player.secondHeroPowerId === 'BG20_HERO_242p') {
      const boughtTier = getMinionTechLevel(minion, catalog);
      const sd = (player.secondHeroPowerCustomData ??= {});
      const total = Number(sd.levelsBought ?? 0) + boughtTier;
      if (total >= 20) {
        sd.levelsBought = total - 20;
        const rTier = Math.min(6, player.tavernTier + 1);
        ctx.addCardToHand(player, {
          uid: makeUid(state, 'tr'),
          kind: 'TRIPLE_REWARD',
          cardId: 'TRIPLE_REWARD',
          cost: 0,
          discoverTier: rTier,
          nameOverride: '三连奖励',
          textOverride: `发现一个等级 ${rTier} 的随从。`,
        }, { allowOverflow: true });
        logRecruit(state, player, '自然的平衡：购买总等级达 20，获得三连奖励！');
      } else {
        sd.levelsBought = total;
      }
    }
  } else {
    // Official rule: purchased Tavern Spell immediately returns to shared Spell Pool!
    returnSpellToPool(state, offer.cardId, 1);
    const spDef = catalog.spellById[offer.cardId];
    if (!spScript?.buyWithHealth) {
      player.persistentData.nextSpellCostDiscount = 0;
      player.turnCounters.spellCostDiscount = 0;
    }
    const handCard: HandCard = {
      uid: makeUid(state, 'hs'),
      kind: 'SPELL',
      cardId: offer.cardId,
      cost: 0,
      nameOverride: spDef?.name,
      textOverride: spDef?.text,
    };
    ctx.addCardToHand(player, handCard);
    logRecruit(state, player, `购买法术 ${spDef?.name ?? offer.cardId}（${cost} 铸币）`);
    // Trigger 自由斗士 (BG37_033, <=2 cost) & 时空扭曲大恶魔 (BG34_PreMadeChamp_011, any bought card)
    for (const ally of player.board.slice()) {
      if (ally.cardId === 'BG34_PreMadeChamp_011') {
        const v = ally.isGolden ? 10 : 5;
        for (const dm of player.board) {
          if (hasTribe(dm, 'DEMON', catalog)) addPermBuff(ctx, dm, v, v, '时空扭曲大恶魔');
        }
      } else if (cost <= 2 && ally.cardId === 'BG37_033') {
        registry.minions[ally.cardId]?.onAnyMinionBought?.(ctx, ally, createMinionInstance('tmp', catalog, offer.cardId), cost);
      }
    }
    // 自然的平衡 (BG20_HERO_242p) also counts bought spells' tier
    if (player.secondHeroPowerId === 'BG20_HERO_242p') {
      const sd = (player.secondHeroPowerCustomData ??= {});
      const total = Number(sd.levelsBought ?? 0) + (spDef?.techLevel ?? 1);
      if (total >= 20) {
        sd.levelsBought = total - 20;
        const rTier = Math.min(6, player.tavernTier + 1);
        ctx.addCardToHand(player, {
          uid: makeUid(state, 'tr'),
          kind: 'TRIPLE_REWARD',
          cardId: 'TRIPLE_REWARD',
          cost: 0,
          discoverTier: rTier,
          nameOverride: '三连奖励',
          textOverride: `发现一个等级 ${rTier} 的随从。`,
        }, { allowOverflow: true });
      } else {
        sd.levelsBought = total;
      }
    }
    registry.heroes[getEffectiveHeroId(player)]?.onAnyCardBought?.(ctx, 'SPELL', offer.cardId, spDef?.techLevel ?? 1);
    ctx.checkMissions(player, 'BUY_MINION', 1);
  }

  // Fire onGoldSpent AFTER purchased card enters hand so hand-full (9->10) blocks generated cards (e.g. Rogers Bounty), never the bought shop card
  if (paidWithGold && cost > 0) {
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    registry.heroes[getEffectiveHeroId(player)]?.onGoldSpent?.(ctx, cost);
    runTrinketsOnGoldSpent(ctx, cost);
    ctx.checkMissions(player, 'SPEND_GOLD', cost);
  }

  return { ok: true };
}

export function sellMinion(
  state: GameState,
  player: PlayerState,
  minionUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const idx = player.board.findIndex((m) => m.uid === minionUid);
  if (idx < 0) return { ok: false, error: '未找到该随从' };
  const [sold] = player.board.splice(idx, 1);
  const ctx = buildRecruitContext(state, player, catalog, registry);

  // Return copies to shared pool: Golden = 3, Normal = 1
  if (!sold.isToken) {
    returnMinionToPool(state, sold.cardId, sold.isGolden ? 3 : 1);
  }
  if (sold.magneticAttachments) {
    for (const att of sold.magneticAttachments) {
      if (!att.isMirroredCopy) {
        returnMinionToPool(state, att.cardId, att.isGolden ? 3 : 1);
      }
    }
  }

  // Gold gain (default 1; 蓝壳始祖龟 BG24_018 = 5 if lost last combat)
  let sellValue = MINION_SELL_VALUE;
  if (sold.cardId === 'BG24_018' && player.turnCounters.wonLastCombat === false) {
    sellValue = sold.isGolden ? 10 : 5;
  }
  player.gold += sellValue;
  player.turnCounters.minionsSold += 1;
  logRecruit(state, player, `出售 ${getMinionName(sold, catalog)}（+${sellValue} 铸币）`);

  registry.minions[sold.cardId]?.onSell?.(ctx, sold);
  for (const ally of player.board.slice()) {
    registry.minions[ally.cardId]?.onAnyMinionSold?.(ctx, ally, sold);
  }
  registry.heroes[getEffectiveHeroId(player)]?.onAnyMinionSold?.(ctx, sold);
  ctx.checkMissions(player, 'SELL_MINION', 1);

  return { ok: true };
}

export function isValidTarget(
  player: PlayerState,
  req: TargetRequirement | undefined,
  targetUid: string | undefined,
  catalog: ActiveCatalog,
): boolean {
  if (!req || req === 'none') return true;
  if (!targetUid) return false;
  const friendly = player.board.find((m) => m.uid === targetUid);
  const shop = player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === targetUid)?.minion;

  switch (req) {
    case 'friendly_minion':
      return !!friendly;
    case 'other_friendly_minion':
      return !!friendly;
    case 'friendly_non_golden_minion':
      return !!friendly && !friendly.isGolden;
    case 'friendly_non_golden_buddy':
      return (
        !!friendly &&
        !friendly.isGolden &&
        (Boolean(catalog.buddyById[friendly.cardId]) || friendly.cardId.includes('_Buddy'))
      );
    case 'friendly_non_golden_le4':
      return !!friendly && !friendly.isGolden && getMinionTechLevel(friendly, catalog) <= 4;
    case 'friendly_non_golden_le6':
      return !!friendly && !friendly.isGolden && getMinionTechLevel(friendly, catalog) <= 6;
    case 'other_friendly_non_golden_murloc':
      return !!friendly && !friendly.isGolden && hasTribe(friendly, 'MURLOC', catalog);
    case 'any_other_non_golden_murloc':
      return (
        (!!friendly && !friendly.isGolden && hasTribe(friendly, 'MURLOC', catalog)) ||
        (!!shop && !shop.isGolden && hasTribe(shop, 'MURLOC', catalog))
      );
    case 'any_non_golden_minion':
      return (!!friendly && !friendly.isGolden) || (!!shop && !shop.isGolden);
    case 'shop_minion':
      return !!shop;
    case 'any_minion':
    case 'any_other_minion':
    case 'shop_or_friendly_minion':
      return !!friendly || !!shop;
    case 'friendly_beast':
      return !!friendly && hasTribe(friendly, 'BEAST', catalog);
    case 'any_beast':
      return (!!friendly && hasTribe(friendly, 'BEAST', catalog)) || (!!shop && hasTribe(shop, 'BEAST', catalog));
    case 'friendly_demon':
      return !!friendly && hasTribe(friendly, 'DEMON', catalog);
    case 'friendly_elemental':
      return !!friendly && hasTribe(friendly, 'ELEMENTAL', catalog);
    case 'friendly_mech':
      return !!friendly && hasTribe(friendly, 'MECHANICAL', catalog);
    case 'friendly_pirate':
      return !!friendly && hasTribe(friendly, 'PIRATE', catalog);
    case 'any_pirate':
      return (!!friendly && hasTribe(friendly, 'PIRATE', catalog)) || (!!shop && hasTribe(shop, 'PIRATE', catalog));
    case 'friendly_dragon':
      return !!friendly && hasTribe(friendly, 'DRAGON', catalog);
    case 'friendly_murloc':
      return !!friendly && hasTribe(friendly, 'MURLOC', catalog);
    case 'friendly_quilboar':
      return !!friendly && hasTribe(friendly, 'QUILBOAR', catalog);
    case 'friendly_undead':
    case 'other_friendly_undead':
      return !!friendly && hasTribe(friendly, 'UNDEAD', catalog);
    case 'any_undead':
    case 'any_other_undead':
      return (!!friendly && hasTribe(friendly, 'UNDEAD', catalog)) || (!!shop && hasTribe(shop, 'UNDEAD', catalog));
    case 'friendly_aberration':
      return !!friendly && hasTribe(friendly, 'ABERRATION', catalog);
    case 'friendly_battlecry': {
      const def = getMinionDef(catalog, friendly?.cardId ?? '');
      return !!friendly && Boolean(def?.mechanics?.includes('BATTLECRY'));
    }
    case 'friendly_without_divine_shield':
      return !!friendly && !hasKeyword(friendly, 'DIVINE_SHIELD');
    case 'friendly_without_reborn':
      return !!friendly && !hasKeyword(friendly, 'REBORN');
    default:
      return true;
  }
}

export function hasAnyValidTarget(
  player: PlayerState,
  req: TargetRequirement | undefined,
  catalog: ActiveCatalog,
): boolean {
  if (!req || req === 'none') return true;
  for (const m of player.board) {
    if (isValidTarget(player, req, m.uid, catalog)) return true;
  }
  for (const o of player.shop) {
    if (o.kind === 'MINION' && o.minion && isValidTarget(player, req, o.minion.uid, catalog)) return true;
  }
  return false;
}

export function getBattlecryTargetRequirement(
  minion: MinionInstance,
  registry: CardScriptRegistry,
): TargetRequirement | undefined {
  const sc = registry.minions[minion.cardId];
  if (sc?.needsTarget && sc.needsTarget !== 'none') return sc.needsTarget;
  if (minion.cardId === 'BG37_Giant_805t' && typeof minion.customData.taughtSpellIdsJson === 'string') {
    try {
      const ids = JSON.parse(minion.customData.taughtSpellIdsJson);
      if (Array.isArray(ids)) {
        for (const spId of ids) {
          const req = registry.spells[String(spId)]?.needsTarget;
          if (req && req !== 'none') return req;
        }
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function playHandCard(
  state: GameState,
  player: PlayerState,
  handCardUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  opts?: { insertIndex?: number; targetUid?: string; magneticHostUid?: string },
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const idx = player.hand.findIndex((h) => h.uid === handCardUid);
  if (idx < 0) return { ok: false, error: '手牌中不存在该卡牌' };
  const card = player.hand[idx];
  const ctx = buildRecruitContext(state, player, catalog, registry);

  if (card.kind === 'TRIPLE_REWARD') {
    player.hand.splice(idx, 1);
    const tier = Math.min(6, card.discoverTier ?? Math.min(6, player.tavernTier + 1));
    const options = buildDiscoverMinionOptions(state, catalog, tier, 3, undefined, tier);
    if (options.length === 0) return { ok: true };
    const stoneShellQuota = player.board.reduce(
      (sum, m) => sum + (m.cardId === 'BG33_HERO_000_Buddy' ? (m.isGolden ? 2 : 1) : 0),
      0,
    );
    const usedThisTurn =
      player.persistentData.stoneShellUsedTurn === state.turn
        ? Number(player.persistentData.stoneShellUsedCount ?? 0)
        : 0;
    const isGoldenDiscover = stoneShellQuota > usedThisTurn;
    if (isGoldenDiscover) {
      player.persistentData.stoneShellUsedTurn = state.turn;
      player.persistentData.stoneShellUsedCount = usedThisTurn + 1;
    }
    ctx.enqueueChoice(player, {
      kind: 'DISCOVER_MINION',
      title: isGoldenDiscover
        ? `石壳守卫·三连奖励：发现一个金色等级 ${tier} 的随从`
        : `三连奖励：发现一个等级 ${tier} 的随从`,
      options,
      effectKey: 'DISCOVER_MINION_KEEP',
      effectData: isGoldenDiscover ? { goldenDiscover: true } : undefined,
    });
    logRecruit(state, player, `开启三连奖励（发现${isGoldenDiscover ? '金色' : ''}等级 ${tier}）`);
    return { ok: true };
  }

  if (card.lockedTurns && card.lockedTurns > 0) {
    if (card.minion?.customData.thorimLocked || (getEffectiveHeroId(player) === 'BG27_HERO_801' && !player.heroPowerCustomData.thorimUnlocked && card.lockedTurns >= 50)) {
      const rem = Math.max(0, 60 - Number(player.heroPowerCustomData.thorimSpent ?? 0));
      return { ok: false, error: `该随从已锁定，还需花费 ${rem} 枚铸币解锁` };
    }
    if (getEffectiveHeroId(player) === 'BG37_HERO_301' && !player.heroPowerCustomData.eternusUnlocked && card.lockedTurns >= 50) {
      const rem = Math.max(0, 45 - Number(player.heroPowerCustomData.eternusSpent ?? 0));
      return { ok: false, error: `该卡牌已锁定，还需花费 ${rem} 枚铸币解锁` };
    }
    return { ok: false, error: `该卡牌已锁定，${card.lockedTurns} 回合后解锁` };
  }

  if (card.kind === 'SPELL' || card.kind === 'CUSTOM_SPELL') {
    const sc = registry.spells[card.cardId];
    if (!sc) return { ok: false, error: '该法术脚本未实现' };
    if (sc.needsTarget && sc.needsTarget !== 'none') {
      if (!hasAnyValidTarget(player, sc.needsTarget, catalog)) {
        return { ok: false, error: '当前没有合法的法术目标' };
      }
      if (!isValidTarget(player, sc.needsTarget, opts?.targetUid, catalog)) {
        return { ok: false, error: '请选择有效的法术目标' };
      }
    }
    player.hand.splice(idx, 1);
    if (card.linkedDiscardGroup) {
      const siblings = player.hand.filter((h) => h.linkedDiscardGroup === card.linkedDiscardGroup);
      for (const s of siblings) ctx.discardHandCard(player, s.uid, false);
    }
    // Apply per-card bonus from 滑滑 (BG37_862) and per-card piggy bonus from 招财小猪 (BG37_Giant_880)
    const prevTA = Number(player.persistentData._tempHandSpellAtk ?? 0);
    const prevTH = Number(player.persistentData._tempHandSpellHp ?? 0);
    const prevPiggy = Number(player.persistentData._tempPiggyBonus ?? 0);
    if (card.spellBonusAtk) player.persistentData._tempHandSpellAtk = prevTA + card.spellBonusAtk;
    if (card.spellBonusHp) player.persistentData._tempHandSpellHp = prevTH + card.spellBonusHp;
    if (card.cardId === 'BG37_Giant_880') {
      player.persistentData._tempPiggyBonus = Number(card.customData?.piggyBonus ?? 0);
    }
    try {
      ctx.castSpellEffect(player, card.cardId, opts?.targetUid, false);
      const customCoinValue = Number(card.customData?.coinValue ?? 0);
      if (card.cardId === 'BG28_810' && customCoinValue > 1) {
        player.gold += customCoinValue - 1;
        logRecruit(state, player, `${card.nameOverride ?? '一袋铸币'}：额外获得 ${customCoinValue - 1} 枚铸币！`);
      }
      // If generated spell explicitly counts as a Tavern Spell (时空扭曲血缚野猪人 BG34_PreMadeChamp_076)
      if (card.customData?.countsAsTavernSpell && !catalog.spellById[card.cardId]) {
        player.turnCounters.spellsCast += 1;
        player.persistentData.totalTavernSpellsCast = Number(player.persistentData.totalTavernSpellsCast ?? 0) + 1;
        for (const ally of player.board.slice()) {
          registry.minions[ally.cardId]?.onCastSpell?.(ctx, ally, card.cardId, opts?.targetUid);
        }
        ctx.checkMissions(player, 'CAST_SPELL', 1);
      }
    } finally {
      player.persistentData._tempHandSpellAtk = prevTA;
      player.persistentData._tempHandSpellHp = prevTH;
      player.persistentData._tempPiggyBonus = prevPiggy;
    }
    player.turnCounters.playedCardsThisTurn = Number(player.turnCounters.playedCardsThisTurn ?? 0) + 1;
    registry.heroes[getEffectiveHeroId(player)]?.onSpellCast?.(ctx, card.cardId);
    const spTier = catalog.spellById[card.cardId]?.techLevel ?? catalog.timewarpedSpellById[card.cardId]?.techLevel ?? 1;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onAnyCardPlayed?.(ctx, ally, card, spTier);
      const dga = Number(ally.customData.dgCardAtk ?? 0);
      const dgh = Number(ally.customData.dgCardHp ?? 0);
      if (dga > 0 || dgh > 0) addPermBuff(ctx, ally, dga, dgh, '黑暗之赐');
    }
    return { ok: true };
  }

  // MINION
  const minion = card.minion ?? createMinionInstance(makeUid(state, 'm'), catalog, card.cardId, false);
  const sc = registry.minions[minion.cardId];

  // Check Magnetic merge (ALLOWED even when board.length === MAX_BOARD_SIZE!)
  // 义肢假手 (BG_DEEP_015) can Magnetize onto MECHANICAL OR UNDEAD!
  const canHostMagnetic = (h: MinionInstance) =>
    hasTribe(h, 'MECHANICAL', catalog) || (minion.cardId === 'BG_DEEP_015' && hasTribe(h, 'UNDEAD', catalog));

  if (hasKeyword(minion, 'MAGNETIC')) {
    let host: MinionInstance | undefined;
    if (opts?.magneticHostUid) {
      host = player.board.find((m) => m.uid === opts.magneticHostUid && canHostMagnetic(m));
    } else if (opts?.insertIndex !== undefined && opts.insertIndex < player.board.length) {
      const rightNeighbor = player.board[opts.insertIndex];
      if (rightNeighbor && canHostMagnetic(rightNeighbor)) {
        host = rightNeighbor;
      }
    }
    if (host) {
      player.hand.splice(idx, 1);
      if (card.linkedDiscardGroup) {
        player.hand = player.hand.filter((h) => h.linkedDiscardGroup !== card.linkedDiscardGroup);
      }
      const totalAtk = minion.baseAttack + minion.permanentEnchantments.reduce((s, e) => s + e.attack, 0);
      const totalHp = minion.baseHealth + minion.permanentEnchantments.reduce((s, e) => s + e.health, 0);
      const kwSet = new Set<Keyword>(minion.baseKeywords.filter((k) => k !== 'MAGNETIC'));
      for (const enc of minion.permanentEnchantments) {
        if (enc.keywords) {
          for (const k of enc.keywords) {
            if (k !== 'MAGNETIC') kwSet.add(k);
          }
        }
      }
      const transferKws = Array.from(kwSet);
      const applyTransferExtras = (target: MinionInstance) => {
        if (transferKws.includes('DIVINE_SHIELD')) {
          target.divineShieldBroken = false;
          target.divineShieldLayers = Math.max(1, target.divineShieldLayers ?? 0, minion.divineShieldLayers ?? 0);
        }
        if (minion.rebornFullHealth) target.rebornFullHealth = true;
        for (const [k, v] of Object.entries(minion.customData)) {
          if (k.startsWith('dg') && v) target.customData[k] = v;
        }
      };
      host.permanentEnchantments.push({
        id: makeUid(state, 'mag'),
        sourceName: `磁力：${getMinionName(minion, catalog)}`,
        sourceCardId: minion.cardId,
        attack: totalAtk,
        health: totalHp,
        keywords: transferKws,
      });
      if (!host.magneticAttachments) host.magneticAttachments = [];
      host.magneticAttachments.push({
        cardId: minion.cardId,
        isGolden: minion.isGolden,
        attack: totalAtk,
        health: totalHp,
        keywords: transferKws,
      });
      if (minion.magneticAttachments && minion.magneticAttachments.length > 0) {
        for (const prevAtt of minion.magneticAttachments) {
          host.magneticAttachments.push({ ...prevAtt, keywords: [...prevAtt.keywords] });
        }
      }
      applyTransferExtras(host);
      for (const kw of transferKws) {
        if ((BONUS_KEYWORD_POOL as readonly string[]).includes(kw)) {
          for (const ally of player.board.slice()) {
            registry.minions[ally.cardId]?.onFriendlyBonusKeywordGained?.(ctx, ally, host, kw);
          }
        }
      }
      if (minion.isGolden) {
        player.persistentData.goldenPlayedCount = Number(player.persistentData.goldenPlayedCount ?? 0) + 1;
      }
      logRecruit(state, player, `磁力融合：${getMinionName(minion, catalog)} → ${getMinionName(host, catalog)}（+${totalAtk}/+${totalHp}）`);

      // Notify Magnetic listeners (机械侏儒解译者 / 废铁枪骑士 / 硬锤英雄 / 时空扭曲解译者 / 时空扭曲战争机兵)
      for (const ally of player.board.slice()) {
        registry.minions[ally.cardId]?.onMagneticAttached?.(ctx, ally, host);
      }
      registry.minions[minion.cardId]?.onMagneticAttached?.(ctx, minion, host);
      // 极性B-Box拳手 (BG26_149): also magnetize onto self if not the host (marked mirrored so pool stays conserved)
      for (const boxer of player.board) {
        if (boxer.cardId === 'BG26_149' && boxer.uid !== host.uid) {
          const copies = boxer.isGolden ? 2 : 1;
          for (let c = 0; c < copies; c++) {
            boxer.permanentEnchantments.push({
              id: makeUid(state, 'mag'),
              sourceName: `极性B-Box拳手：${getMinionName(minion, catalog)}`,
              sourceCardId: minion.cardId,
              attack: totalAtk,
              health: totalHp,
              keywords: transferKws,
            });
            if (!boxer.magneticAttachments) boxer.magneticAttachments = [];
            boxer.magneticAttachments.push({
              cardId: minion.cardId,
              isGolden: minion.isGolden,
              attack: totalAtk,
              health: totalHp,
              keywords: transferKws,
              isMirroredCopy: true,
            });
            applyTransferExtras(boxer);
          }
          for (const kw of transferKws) {
            if ((BONUS_KEYWORD_POOL as readonly string[]).includes(kw)) {
              for (const ally of player.board.slice()) {
                registry.minions[ally.cardId]?.onFriendlyBonusKeywordGained?.(ctx, ally, boxer, kw);
              }
            }
          }
          logRecruit(state, player, `极性B-Box拳手同步磁力吸附（+${totalAtk * copies}/+${totalHp * copies}）！`);
        }
      }
      const isDoubleSpeedMag = getEffectiveHeroId(player) === 'BG34_HERO_002' || player.secondHeroPowerId === 'BG34_HERO_002p';
      if (minion.customData.twDoubleSpeedCoin) {
        minion.customData.twDoubleSpeedCoin = false;
        ctx.addSpellToHand(player, 'BG28_810');
        logRecruit(state, player, '双倍速：获得 1 张酒馆币！');
      } else if (minion.grantsTripleReward) {
        minion.grantsTripleReward = false;
        if (isDoubleSpeedMag) {
          ctx.addSpellToHand(player, 'BG28_810');
          logRecruit(state, player, '双倍速：三连奖励替换为 1 张酒馆币！');
        } else {
          ctx.addCardToHand(player, {
            uid: makeUid(state, 'tr'),
            kind: 'TRIPLE_REWARD',
            cardId: 'TRIPLE_REWARD',
            cost: 0,
            discoverTier: Math.min(6, player.tavernTier + 1),
            nameOverride: '三连奖励',
            textOverride: `发现一个等级 ${Math.min(6, player.tavernTier + 1)} 的随从。`,
          });
        }
      }
      player.turnCounters.mechsPlayed += 1;
      player.turnCounters.playedCardsThisTurn = Number(player.turnCounters.playedCardsThisTurn ?? 0) + 1;
      ctx.checkMissions(player, 'PLAY_MINION', 1);
      return { ok: true };
    }
  }

  if (player.board.length >= MAX_BOARD_SIZE) {
    return { ok: false, error: '场面已满（上限7个随从）' };
  }

  // Place minion onto board
  player.hand.splice(idx, 1);
  if (card.linkedDiscardGroup) {
    const siblings = player.hand.filter((h) => h.linkedDiscardGroup === card.linkedDiscardGroup);
    for (const s of siblings) ctx.discardHandCard(player, s.uid, false);
  }
  const insertIdx =
    opts?.insertIndex !== undefined ? Math.max(0, Math.min(player.board.length, opts.insertIndex)) : player.board.length;
  player.board.splice(insertIdx, 0, minion);

  // Track 星元自动机 summon counter
  if (minion.cardId === 'BG_TTN_401') {
    player.persistentData.astralAutomatonSummoned = Number(player.persistentData.astralAutomatonSummoned ?? 0) + 1;
    minion.customData.countedAsSummoned = true;
  }

  // Track played tribe counts
  if (hasTribe(minion, 'ELEMENTAL', catalog)) {
    player.turnCounters.elementalsPlayed += 1;
    player.persistentData.totalElementalsPlayed = Number(player.persistentData.totalElementalsPlayed ?? 0) + 1;
  }
  if (hasTribe(minion, 'DEMON', catalog)) player.turnCounters.demonsPlayed += 1;
  if (hasTribe(minion, 'BEAST', catalog)) player.turnCounters.beastsPlayed += 1;
  if (hasTribe(minion, 'MECHANICAL', catalog)) player.turnCounters.mechsPlayed += 1;
  player.turnCounters.playedCardsThisTurn = Number(player.turnCounters.playedCardsThisTurn ?? 0) + 1;

  // Notify minions in hand (e.g., 裁脍鱼人 BG26_137)
  for (const hc of player.hand.slice()) {
    if (hc.kind === 'MINION' && hc.minion) {
      registry.minions[hc.minion.cardId]?.onHandMinionPlayed?.(ctx, hc.minion, minion);
    }
  }

  // Track played golden minions match-wide (掠夺大师钩牙 BG36_344)
  if (minion.isGolden) {
    player.persistentData.goldenPlayedCount = Number(player.persistentData.goldenPlayedCount ?? 0) + 1;
  }

  logRecruit(state, player, `上场 ${minion.isGolden ? '金色' : ''}${getMinionName(minion, catalog)}`);

  // Triple Reward card granted when playing a freshly tripled or shop-gilded Golden minion
  const isDoubleSpeedPlay = getEffectiveHeroId(player) === 'BG34_HERO_002' || player.secondHeroPowerId === 'BG34_HERO_002p';
  if (minion.customData.twDoubleSpeedCoin || (isDoubleSpeedPlay && minion.grantsTripleReward)) {
    minion.customData.twDoubleSpeedCoin = false;
    minion.grantsTripleReward = false;
    ctx.addSpellToHand(player, 'BG28_810', undefined, { allowOverflow: true });
    logRecruit(state, player, '双倍速：改为获取一张酒馆币！');
  } else if (minion.grantsTripleReward) {
    minion.grantsTripleReward = false;
    ctx.addCardToHand(player, {
      uid: makeUid(state, 'tr'),
      kind: 'TRIPLE_REWARD',
      cardId: 'TRIPLE_REWARD',
      cost: 0,
      discoverTier: Math.min(6, player.tavernTier + 1),
      nameOverride: '三连奖励',
      textOverride: `发现一个等级 ${Math.min(6, player.tavernTier + 1)} 的随从。`,
    });
  }

  // Self played hook (also carries targetUid for CHOOSE_ONE minions like BG27_084)
  const selfValidTarget =
    sc?.needsTarget && sc.needsTarget !== 'none' && isValidTarget(player, sc.needsTarget, opts?.targetUid, catalog)
      ? opts?.targetUid
      : undefined;
  sc?.onSelfPlayed?.(ctx, minion, selfValidTarget);

  // Summon listeners in Recruit phase (playing a minion from hand also counts as summoning it)
  for (const ally of player.board.slice()) {
    if (ally.uid === minion.uid) continue;
    registry.minions[ally.cardId]?.onFriendlySummonedInRecruit?.(ctx, ally, minion);
  }

  // Battlecry (multiplied by Brann Bronzebeard + 布莱恩的好戏!)
  if (sc?.onBattlecry) {
    const mult = getBattlecryMultiplier(player.board, player);
    const bcTargetReq = getBattlecryTargetRequirement(minion, registry);
    const validTarget =
      bcTargetReq && bcTargetReq !== 'none' && isValidTarget(player, bcTargetReq, opts?.targetUid, catalog)
        ? opts?.targetUid
        : undefined;
    for (let i = 0; i < mult; i++) {
      sc.onBattlecry(ctx, minion, validTarget);
    }
    player.turnCounters.battlecriesTriggered += mult;
    player.persistentData.totalBattlecriesTriggered =
      Number(player.persistentData.totalBattlecriesTriggered ?? 0) + mult;
    // Notify 奥术守护者卡雷苟斯 (BGS_041) & similar on-battlecry listeners
    for (const ally of player.board.slice()) {
      if (ally.cardId === 'BGS_041') {
        const b = (ally.isGolden ? 6 : 3) * mult;
        for (const d of player.board) {
          if (hasTribe(d, 'DRAGON', catalog)) {
            addPermBuff(ctx, d, b, b, '奥术守护者卡雷苟斯');
          }
        }
      }
    }
  }

  // Friendly played listeners (愤怒编织者 / 机械侏儒解译者 / 无羁雷暴 / 原始鱼人画家 / 鳄鱼人园丁 / 鳞甲龙君)
  const mTier = getMinionTechLevel(minion, catalog);
  for (const ally of player.board.slice()) {
    if (ally.uid === minion.uid) continue;
    registry.minions[ally.cardId]?.onAnyMinionPlayed?.(ctx, ally, minion);
    registry.minions[ally.cardId]?.onAnyCardPlayed?.(ctx, ally, card, mTier);
    const dga = Number(ally.customData.dgCardAtk ?? 0);
    const dgh = Number(ally.customData.dgCardHp ?? 0);
    if (dga > 0 || dgh > 0) addPermBuff(ctx, ally, dga, dgh, '黑暗之赐');
  }
  registry.heroes[getEffectiveHeroId(player)]?.onAnyMinionPlayed?.(ctx, minion);
  runTrinketsOnPlayMinion(ctx, minion);
  // If any 恶魔饲料 (BG35_150t) is waiting in the tavern shop and we now have a friendly Demon, feed it and refill the empty slot
  resolveShopDemonFeeds(state, player, catalog, registry);
  ctx.checkMissions(player, 'PLAY_MINION', 1);

  // 惊扰墓穴 (BG34_888): dies immediately if played on the turn discovered
  if (card.dieOnPlayTurn !== undefined && card.dieOnPlayTurn === state.turn) {
    ctx.destroyFriendlyMinionInRecruit(player, minion.uid, '惊扰墓穴');
  }

  return { ok: true };
}

export function reorderBoard(player: PlayerState, fromIndex: number, toIndex: number): ActionResult {
  if (fromIndex < 0 || fromIndex >= player.board.length) return { ok: false, error: '无效源位置' };
  const clampedTo = Math.max(0, Math.min(player.board.length - 1, toIndex));
  if (fromIndex === clampedTo) return { ok: true };
  const [moved] = player.board.splice(fromIndex, 1);
  player.board.splice(clampedTo, 0, moved);
  return { ok: true };
}

export function refreshShop(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const ctx = buildRecruitContext(state, player, catalog, registry);

  // Free refreshes first
  if (player.turnCounters.nextRefreshFreeCount > 0) {
    player.turnCounters.nextRefreshFreeCount -= 1;
    ctx.refreshShopInternal(player, true);
    logRecruit(state, player, '免费刷新酒馆');
    return { ok: true };
  }

  // 舞蹈王子玛克扎尔 (BG26_524): 2 refreshes per turn cost Health instead of Gold!
  const healthRefreshesLeft = Number(player.persistentData.healthRefreshesLeft ?? 0);
  if (healthRefreshesLeft > 0 && player.health + player.armor > 1) {
    player.persistentData.healthRefreshesLeft = healthRefreshesLeft - 1;
    ctx.dealSelfDamage(player, 1, '舞蹈王子玛克扎尔');
    ctx.refreshShopInternal(player, false);
    return { ok: true };
  }

  const cost = getRefreshEffectiveCost(player, registry);
  if (player.gold < cost) return { ok: false, error: '铸币不足' };
  player.gold -= cost;
  player.turnCounters.goldSpent += cost;
  for (const ally of player.board.slice()) {
    registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
  }
  registry.heroes[getEffectiveHeroId(player)]?.onGoldSpent?.(ctx, cost);
  runTrinketsOnGoldSpent(ctx, cost);
  ctx.checkMissions(player, 'SPEND_GOLD', cost);
  ctx.refreshShopInternal(player, cost === 0);
  logRecruit(state, player, `刷新酒馆（${cost} 铸币）`);
  return { ok: true };
}

export function toggleFreezeShop(player: PlayerState): ActionResult {
  const next = !player.shopFrozen;
  player.shopFrozen = next;
  for (const offer of player.shop) {
    offer.frozen = next;
  }
  return { ok: true };
}

export function upgradeTavern(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  if (player.tavernTier >= 6) return { ok: false, error: '已达最高酒馆等级（6级）' };
  const cost = getUpgradeEffectiveCost(player, registry);
  if (player.gold < cost) return { ok: false, error: '铸币不足' };

  const ctx = buildRecruitContext(state, player, catalog, registry);
  player.gold -= cost;
  player.turnCounters.goldSpent += cost;
  for (const ally of player.board.slice()) {
    registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
  }
  const effUpHero = getEffectiveHeroId(player);
  registry.heroes[effUpHero]?.onGoldSpent?.(ctx, cost);
  runTrinketsOnGoldSpent(ctx, cost);
  ctx.checkMissions(player, 'SPEND_GOLD', cost);

  player.tavernTier += 1;
  player.upgradeCost = TAVERN_UPGRADE_BASE_COST[player.tavernTier] ?? 0;
  registry.heroes[effUpHero]?.onTavernUpgrade?.(ctx);
  logRecruit(state, player, `升级酒馆至 ${player.tavernTier} 级（${cost} 铸币）`);
  return { ok: true };
}

export function getHeroPowerEffectiveCost(
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): number {
  const effHeroId = getEffectiveHeroId(player);
  const heroSc = registry.heroes[effHeroId];
  const base = heroSc?.heroPowerCost ?? catalog.heroById[effHeroId]?.heroPowerCost ?? 0;
  if (heroSc?.getHeroPowerCost) {
    return Math.max(0, heroSc.getHeroPowerCost(player, base));
  }
  return Math.max(0, base);
}

export function useHeroPower(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  targetUid?: string,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const effHeroId = getEffectiveHeroId(player);
  const heroSc = registry.heroes[effHeroId];
  if (!heroSc || heroSc.isPassive || !heroSc.onHeroPower) {
    return { ok: false, error: '该英雄技能为被动效果' };
  }
  if (heroSc.unlockTurn && state.turn < heroSc.unlockTurn) {
    return { ok: false, error: `第 ${heroSc.unlockTurn} 回合解锁` };
  }
  if (heroSc.unlockTier && player.tavernTier < heroSc.unlockTier) {
    return { ok: false, error: `酒馆等级 ${heroSc.unlockTier} 解锁` };
  }
  if (heroSc.oneTimePerGame && player.heroPowerCustomData.usedOnce) {
    return { ok: false, error: '每局对战限一次（已使用）' };
  }
  if (Number(player.heroPowerCustomData.cooldown ?? 0) > 0) {
    return { ok: false, error: `技能冷却中（还剩 ${player.heroPowerCustomData.cooldown} 回合）` };
  }
  if (player.heroPowerUsesLeft <= 0) {
    return { ok: false, error: '本回合已使用过英雄技能' };
  }
  const cost = getHeroPowerEffectiveCost(player, catalog, registry);
  if (player.gold < cost) return { ok: false, error: '铸币不足' };
  if (heroSc.needsTarget && heroSc.needsTarget !== 'none' && !isValidTarget(player, heroSc.needsTarget, targetUid, catalog)) {
    return { ok: false, error: '请选择有效的技能目标' };
  }

  const ctx = buildRecruitContext(state, player, catalog, registry);
  const ok = heroSc.onHeroPower(ctx, targetUid);
  if (!ok) return { ok: false, error: '当前无法使用英雄技能' };

  player.gold -= cost;
  if (cost > 0) {
    player.turnCounters.goldSpent += cost;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    registry.heroes[effHeroId]?.onGoldSpent?.(ctx, cost);
    runTrinketsOnGoldSpent(ctx, cost);
    ctx.checkMissions(player, 'SPEND_GOLD', cost);
  }
  player.heroPowerUsesLeft -= 1;
  player.heroPowerUsedThisTurn = true;
  if (heroSc.oneTimePerGame) player.heroPowerCustomData.usedOnce = true;

  // 走失的卡尔 (TB_BaconShop_HERO_15_Buddy): 在你使用你的英雄技能后，使你的圣盾随从获得+2攻击力（金色+4）
  const karls = player.board.filter((m) => m.cardId === 'TB_BaconShop_HERO_15_Buddy');
  for (const karl of karls) {
    const atkBonus = karl.isGolden ? 4 : 2;
    for (const ally of player.board) {
      if (hasKeyword(ally, 'DIVINE_SHIELD')) {
        ally.permanentEnchantments.push({
          id: `karl_${state.turn}_${Math.random().toString(36).slice(2, 6)}`,
          sourceName: '走失的卡尔',
          attack: atkBonus,
          health: 0,
        });
      }
    }
  }

  logRecruit(state, player, `使用英雄技能：${catalog.heroById[effHeroId]?.heroPowerName ?? ''}`);
  return { ok: true };
}

export function activateMinionAbility(
  state: GameState,
  player: PlayerState,
  minionUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  targetUid?: string,
): ActionResult {
  const blocked = getModalBlockError(player);
  if (blocked) return { ok: false, error: blocked };
  const m = player.board.find((x) => x.uid === minionUid);
  if (!m) return { ok: false, error: '未找到该随从' };
  const sc = registry.minions[m.cardId];
  if (!sc?.onActivate) return { ok: false, error: '该随从没有主动发动技能' };
  const cost = sc.activateCost ?? 0;
  if (player.gold < cost) return { ok: false, error: '铸币不足' };
  if (m.customData.activatedThisTurn) return { ok: false, error: '本回合已发动过' };
  if (sc.needsTarget && sc.needsTarget !== 'none' && !isValidTarget(player, sc.needsTarget, targetUid, catalog)) {
    return { ok: false, error: '请选择有效的发动目标' };
  }

  const ctx = buildRecruitContext(state, player, catalog, registry);
  const ok = sc.onActivate(ctx, m, targetUid);
  if (!ok) return { ok: false, error: '当前无法发动' };

  player.gold -= cost;
  if (cost > 0) {
    player.turnCounters.goldSpent += cost;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    registry.heroes[getEffectiveHeroId(player)]?.onGoldSpent?.(ctx, cost);
    runTrinketsOnGoldSpent(ctx, cost);
    ctx.checkMissions(player, 'SPEND_GOLD', cost);
  }
  m.customData.activatedThisTurn = true;
  return { ok: true };
}

export function getEffectiveAvailablePools(
  state: GameState,
  player: PlayerState,
  keepFrozen: boolean,
): { minionPool: Record<string, number>; spellPool: Record<string, number> } {
  const minionPool: Record<string, number> = { ...state.minionPool };
  const spellPool: Record<string, number> = { ...state.spellPool };
  for (const offer of player.shop) {
    if (keepFrozen && offer.frozen) continue;
    if (offer.kind === 'MINION') {
      const max = state.minionPoolMax[offer.cardId] ?? 0;
      if (max > 0) minionPool[offer.cardId] = Math.min(max, (minionPool[offer.cardId] ?? 0) + 1);
    } else if (offer.kind === 'SPELL') {
      const max = state.spellPoolMax[offer.cardId] ?? 0;
      if (max > 0) spellPool[offer.cardId] = Math.min(max, (spellPool[offer.cardId] ?? 0) + 1);
    }
  }
  return { minionPool, spellPool };
}

export function applyCustomShop(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  opts: { mode: 'INITIAL' | 'REFRESH'; minionIds: string[]; spellId?: string | null },
): ActionResult {
  if (!state.config.maxCapMode) {
    return { ok: false, error: '当前不是上限模式' };
  }
  const modalErr = getModalBlockError(player);
  if (modalErr) return { ok: false, error: modalErr };
  const { mode, minionIds, spellId } = opts;
  const maxMinionSlots = TAVERN_MINION_SLOTS[player.tavernTier] ?? 4;

  if (mode === 'INITIAL') {
    if (player.turnCounters.initialShopCustomUsed) {
      return { ok: false, error: '本回合已使用过自选初始酒馆' };
    }
    if (player.turnCounters.shopBoughtThisTurn || player.turnCounters.refreshes > 0) {
      return { ok: false, error: '本回合已购买或刷新过，请使用「自选刷新」' };
    }
  }

  const keepFrozen = mode === 'INITIAL';
  const frozenMinions = keepFrozen ? player.shop.filter((o) => o.frozen && o.kind === 'MINION').length : 0;
  const hasFrozenSpell = keepFrozen && player.shop.some((o) => o.frozen && o.kind === 'SPELL');
  const allowedMinions = Math.max(0, maxMinionSlots - frozenMinions);

  if (minionIds.length > allowedMinions) {
    return { ok: false, error: `当前酒馆最多可选 ${allowedMinions} 个随从` };
  }
  if (spellId && hasFrozenSpell) {
    return { ok: false, error: '本回合已冻结酒馆法术，无法替换法术槽' };
  }

  // Validate against effective pools (returning un-frozen shop cards virtually)
  const eff = getEffectiveAvailablePools(state, player, keepFrozen);
  const reqMinions: Record<string, number> = {};
  for (const id of minionIds) {
    const def = catalog.minionById[id];
    if (!def) return { ok: false, error: `未知随从：${id}` };
    if (def.techLevel > player.tavernTier) {
      return { ok: false, error: `${def.name} 高于当前酒馆等级（${player.tavernTier}）` };
    }
    if ((state.minionPoolMax[id] ?? 0) <= 0) {
      return { ok: false, error: `${def.name} 不在本局激活的 5 种族牌池中` };
    }
    reqMinions[id] = (reqMinions[id] ?? 0) + 1;
    if (reqMinions[id] > (eff.minionPool[id] ?? 0)) {
      return { ok: false, error: `${def.name} 公共牌池剩余不足（余 ${eff.minionPool[id] ?? 0}）` };
    }
  }

  if (spellId) {
    const spDef = catalog.spellById[spellId];
    if (!spDef) return { ok: false, error: `未知法术：${spellId}` };
    if (spDef.techLevel > player.tavernTier) {
      return { ok: false, error: `${spDef.name} 高于当前酒馆等级（${player.tavernTier}）` };
    }
    if ((state.spellPoolMax[spellId] ?? 0) <= 0) {
      return { ok: false, error: `${spDef.name} 不在本局激活的 5 种族法术池中` };
    }
    if ((eff.spellPool[spellId] ?? 0) <= 0) {
      return { ok: false, error: `${spDef.name} 公共法术池剩余不足` };
    }
  }

  const ctx = buildRecruitContext(state, player, catalog, registry);
  let wasFreeRefresh = false;

  if (mode === 'REFRESH') {
    const healthRefreshesLeft = Number(player.persistentData.healthRefreshesLeft ?? 0);
    if (player.turnCounters.nextRefreshFreeCount > 0) {
      player.turnCounters.nextRefreshFreeCount -= 1;
      wasFreeRefresh = true;
    } else if (healthRefreshesLeft > 0 && player.health + player.armor > 1) {
      player.persistentData.healthRefreshesLeft = healthRefreshesLeft - 1;
      ctx.dealSelfDamage(player, 1, '舞蹈王子玛克扎尔');
    } else {
      const cost = getRefreshEffectiveCost(player, registry);
      if (player.gold < cost) return { ok: false, error: '铸币不足' };
      player.gold -= cost;
      if (cost > 0) {
        player.turnCounters.goldSpent += cost;
        for (const ally of player.board.slice()) {
          registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
        }
        registry.heroes[getEffectiveHeroId(player)]?.onGoldSpent?.(ctx, cost);
        runTrinketsOnGoldSpent(ctx, cost);
      }
      ctx.checkMissions(player, 'SPEND_GOLD', cost);
      wasFreeRefresh = cost === 0;
    }
  }

  // Return replaced shop offers to real shared pools
  returnShopToPools(state, player, keepFrozen);
  if (mode === 'REFRESH') {
    player.shopFrozen = false;
  }

  // Place selected minions from real shared pool
  for (const id of minionIds) {
    takeSpecificMinionFromPool(state.minionPool, id, 1);
    const m = createMinionInstance(makeUid(state, 'sm'), catalog, id, false);
    const sc = registry.minions[id];
    if (sc?.alwaysGoldenNoReward) m.isGolden = true;
    applyTavernBuffsToMinion(player, m, catalog);
    const baseBuyCost = sc?.customBuyCost ?? MINION_BUY_COST;
    player.shop.push({
      uid: makeUid(state, 'of'),
      kind: 'MINION',
      cardId: id,
      cost: baseBuyCost,
      frozen: false,
      minion: m,
    });
  }

  // Place selected spell from real shared spell pool
  if (spellId) {
    const spDef = catalog.spellById[spellId]!;
    state.spellPool[spellId] = Math.max(0, (state.spellPool[spellId] ?? 0) - 1);
    player.shop.push({
      uid: makeUid(state, 'os'),
      kind: 'SPELL',
      cardId: spellId,
      cost: spDef.cost,
      frozen: false,
    });
  }

  // Auto-fill remaining slots randomly (skip duplicate refresh buffs for INITIAL mode)
  rollShopOffers(state, player, catalog, registry, { skipRefreshBuffs: mode === 'INITIAL' });

  if (mode === 'INITIAL') {
    player.turnCounters.initialShopCustomUsed = true;
    logRecruit(state, player, `✨ 自选本回合酒馆（指定 ${minionIds.length} 随从${spellId ? ' + 1 法术' : ''}）`);
  } else {
    player.turnCounters.refreshes += 1;
    if (wasFreeRefresh) player.turnCounters.freeRefreshes += 1;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onRefresh?.(ctx, ally);
    }
    registry.heroes[getEffectiveHeroId(player)]?.onRefresh?.(ctx);
    runTrinketsOnRefresh(ctx);
    logRecruit(state, player, `✨ 自选刷新酒馆（指定 ${minionIds.length} 随从${spellId ? ' + 1 法术' : ''}）`);
  }
  return { ok: true };
}

export function resolvePendingChoice(
  state: GameState,
  player: PlayerState,
  optionId: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): ActionResult {
  if (player.pendingChoices.length === 0) return { ok: false, error: '没有待处理的选项' };
  const choice = player.pendingChoices[0];
  if (choice.options.length === 0) {
    player.pendingChoices.shift();
    return { ok: true };
  }

  const isTrinketChoice = choice.effectKey === 'LESSER_TRINKET_PICK' || choice.effectKey === 'MAJOR_TRINKET_PICK';
  if (isTrinketChoice && optionId === '__SKIP__') {
    const anyAffordable = choice.options.some((o) => player.gold >= Math.max(0, Number(o.cost ?? 0)));
    if (anyAffordable) return { ok: false, error: '当前有可购买的饰品，请选择一个' };
    player.pendingChoices.shift();
    return { ok: true };
  }

  let opt = choice.options.find((o) => o.id === optionId);
  let fromEligible = false;
  if (!opt && state.config.maxCapMode && choice.allEligibleOptions) {
    opt = choice.allEligibleOptions.find((o) => o.id === optionId);
    fromEligible = !!opt;
  }
  if (!opt) return { ok: false, error: '无效选项' };

  if (isTrinketChoice) {
    const trCost = Math.max(0, Number(opt.cost ?? 0));
    if (player.gold < trCost) {
      return { ok: false, error: `铸币不足（需要 ${trCost} 枚）` };
    }
  }

  player.pendingChoices.shift();
  const ctx = buildRecruitContext(state, player, catalog, registry);

  // Max-Cap full-pool Discover handling (strict shared-pool conservation!)
  let optionsForResolver: ChoiceOption[] | undefined = choice.options;
  if (fromEligible && opt.kind === 'MINION' && opt.cardId) {
    const matchInDrawn = choice.options.find((o) => o.kind === 'MINION' && o.cardId === opt!.cardId);
    if (matchInDrawn) {
      opt = matchInDrawn;
      fromEligible = false;
    } else if (opt.cardId in state.minionPoolMax) {
      if ((state.minionPool[opt.cardId] ?? 0) <= 0) {
        player.pendingChoices.unshift(choice);
        return { ok: false, error: '该随从在公共牌池中已无剩余' };
      }
      // Return ALL originally drawn options, then take the picked one
      for (const other of choice.options) {
        if (other.cardId && other.kind === 'MINION') {
          returnMinionToPool(state, other.cardId, 1);
        }
      }
      takeSpecificMinionFromPool(state.minionPool, opt.cardId, 1);
      optionsForResolver = undefined;
    } else {
      // Non-pool minions (Timewarped / Tier 7 / Buddies): no shared pool entry to enforce
      optionsForResolver = undefined;
    }
  }

  if (choice.effectKey === 'DISCOVER_MINION_KEEP' && opt.cardId) {
    if (!fromEligible) {
      // Return unchosen options to pool
      for (const other of choice.options) {
        if (other.id !== opt.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(state, other.cardId, 1);
        }
      }
    }
    const asGolden = Boolean(choice.effectData?.goldenDiscover);
    const added = ctx.addMinionToHand(player, opt.cardId, asGolden, { checkTriple: !asGolden });
    if (!added) {
      returnMinionToPool(state, opt.cardId, 1);
    }
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onDiscover?.(ctx, ally);
    }
    return { ok: true };
  }

  if (choice.effectKey === 'DISCOVER_SPELL_KEEP' && opt.cardId) {
    ctx.addSpellToHand(player, opt.cardId, undefined, { allowOverflow: true });
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onDiscover?.(ctx, ally);
    }
    return { ok: true };
  }

  if (registry.resolveChoice) {
    registry.resolveChoice(ctx, choice.effectKey, opt, choice.effectData, optionsForResolver);
    const isRealDiscover = choice.kind === 'DISCOVER_MINION' || choice.kind === 'DISCOVER_SPELL';
    if (isRealDiscover) {
      for (const ally of player.board.slice()) {
        registry.minions[ally.cardId]?.onDiscover?.(ctx, ally);
      }
    }
  }
  return { ok: true };
}

export function runEndOfTurnEffects(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  const ctx = buildRecruitContext(state, player, catalog, registry);

  registry.heroes[getEffectiveHeroId(player)]?.onEndOfTurn?.(ctx);
  runTrinketsEndOfTurn(ctx);
  runDenathriusRewardEndOfTurn(ctx);

  for (const m of player.board.slice()) {
    ctx.triggerMinionEndOfTurn(player, m);
  }
  const infCoins = Number(player.persistentData.infiniteCoinReturns ?? 0);
  if (infCoins > 0) {
    player.persistentData.infiniteCoinReturns = 0;
    for (let i = 0; i < infCoins; i++) {
      ctx.addSpellToHand(player, 'BGS_Treasures_014', {
        nameOverride: '无穷铸币',
        textOverride: '获得1枚铸币。在回合结束时，将本牌移回你的手牌。',
      });
    }
  }
  ctx.checkMissions(player, 'END_OF_TURN', 1);
}

export interface EndOfTurnPreviewDelta {
  uid: string;
  dAtk: number;
  dHp: number;
  isGem: boolean;
  isDragon: boolean;
  isMusic: boolean;
}

export interface EndOfTurnPreviewStep {
  sourceUid: string;
  sourceName: string;
  multiplier: number;
  deltas: EndOfTurnPreviewDelta[];
  /** For Young Murk-Eye (BG22_403): adjacent Battlecry minions triggered so UI fires Battlecry VFX directly on them. */
  battlecryTargets?: Array<{ uid: string; label?: string }>;
}

/**
 * Simulates each minion's end-of-turn trigger one by one on the caller's cloned preview state
 * so the UI can animate lightning bolts, Blood Gem / Dragon / Musician bursts, and +X/+Y popups
 * sequentially per minion (never mutating the real game state).
 */
export function previewEndOfTurnSteps(
  previewState: GameState,
  previewPlayer: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): EndOfTurnPreviewStep[] {
  const ctx = buildRecruitContext(previewState, previewPlayer, catalog, registry);
  const mult = getEndOfTurnMultiplier(previewPlayer.board);
  const steps: EndOfTurnPreviewStep[] = [];

  const captureBefore = () => {
    const map = new Map<string, { atk: number; hp: number; enchCount: number }>();
    for (const bm of previewPlayer.board) {
      const s = computeEffectiveStats(bm, previewPlayer, previewPlayer.board, false, catalog);
      map.set(bm.uid, { atk: s.attack, hp: s.health, enchCount: bm.permanentEnchantments.length });
    }
    return map;
  };

  const collectDeltas = (before: Map<string, { atk: number; hp: number; enchCount: number }>): EndOfTurnPreviewDelta[] => {
    const deltas: EndOfTurnPreviewDelta[] = [];
    for (const bm of previewPlayer.board) {
      const b = before.get(bm.uid);
      if (!b) continue;
      const after = computeEffectiveStats(bm, previewPlayer, previewPlayer.board, false, catalog);
      const dAtk = after.attack - b.atk;
      const dHp = after.health - b.hp;
      if (dAtk === 0 && dHp === 0) continue;
      const newEnches = bm.permanentEnchantments.slice(b.enchCount);
      deltas.push({
        uid: bm.uid,
        dAtk,
        dHp,
        isGem: newEnches.some((e) => e.sourceName.includes('鲜血宝石') || e.sourceName.includes('宝石')),
        isDragon: newEnches.some((e) => e.sourceName.includes('龙') || e.sourceName.includes('咆哮') || e.sourceName.includes('风暴')),
        isMusic: newEnches.some((e) => e.sourceName.includes('乐') || e.sourceName.includes('歌')),
      });
    }
    return deltas;
  };

  for (const m of previewPlayer.board.slice()) {
    const sc = registry.minions[m.cardId];
    const roars = Number(m.customData.echoingRoarStacks ?? 0);
    const storms = Number(m.customData.dragonStormStacks ?? 0);
    if (!sc?.onEndOfTurn && roars <= 0 && storms <= 0) continue;

    if (sc?.onEndOfTurn) {
      const battlecryTargets: Array<{ uid: string; label?: string }> = [];
      if (m.cardId === 'BG22_403') {
        const idx = previewPlayer.board.indexOf(m);
        if (idx >= 0) {
          for (const adj of [previewPlayer.board[idx - 1], previewPlayer.board[idx + 1]]) {
            if (adj && registry.minions[adj.cardId]?.onBattlecry) {
              battlecryTargets.push({ uid: adj.uid, label: getMinionName(adj, catalog) });
            }
          }
        }
      }
      const before = captureBefore();
      try {
        for (let i = 0; i < mult; i++) {
          sc.onEndOfTurn(ctx, m);
        }
      } catch {
        // Preview must never interrupt turn end
      }
      steps.push({
        sourceUid: m.uid,
        sourceName: getMinionName(m, catalog),
        multiplier: mult,
        deltas: collectDeltas(before),
        battlecryTargets: battlecryTargets.length > 0 ? battlecryTargets : undefined,
      });
    }

    if (roars > 0 || storms > 0) {
      const before = captureBefore();
      try {
        for (let i = 0; i < mult; i++) {
          if (roars > 0) addPermBuff(ctx, m, 3 * roars, 3 * roars, '回响咆哮');
          if (storms > 0) addPermBuff(ctx, m, 2 * storms, 2 * storms, '巨龙风暴');
        }
      } catch {
        // Preview must never interrupt turn end
      }
      steps.push({
        sourceUid: m.uid,
        sourceName: getMinionName(m, catalog),
        multiplier: mult,
        deltas: collectDeltas(before),
      });
    }
  }

  return steps;
}

export function buildDiscoverMinionOptions(
  state: GameState,
  catalog: ActiveCatalog,
  maxTier: number,
  count = 3,
  filter?: (def: ActiveCatalog['minions'][number]) => boolean,
  exactTier?: number,
): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  const pickedIds: string[] = [];
  for (let i = 0; i < count; i++) {
    const def = drawMinionFromPool(
      state.minionPool,
      catalog,
      state.rng,
      maxTier,
      (d) => !pickedIds.includes(d.id) && (!filter || filter(d)),
      exactTier,
    );
    if (!def) break;
    pickedIds.push(def.id);
    options.push({
      id: `opt_${i}`,
      kind: 'MINION' as const,
      cardId: def.id,
      label: def.name,
      description: dText(def),
      techLevel: def.techLevel,
      attack: def.attack,
      health: def.health,
    });
  }
  if (state.config.maxCapMode) {
    const eligible = catalog.minions
      .filter((d) => {
        if (exactTier !== undefined ? d.techLevel !== exactTier : d.techLevel > maxTier) return false;
        if (filter && !filter(d)) return false;
        const avail = (state.minionPool[d.id] ?? 0) + (pickedIds.includes(d.id) ? 1 : 0);
        return avail > 0;
      })
      .sort((a, b) => a.techLevel - b.techLevel || a.name.localeCompare(b.name, 'zh-CN'))
      .map((d) => ({
        id: `mc_${d.id}`,
        kind: 'MINION' as const,
        cardId: d.id,
        label: d.name,
        description: dText(d),
        techLevel: d.techLevel,
        attack: d.attack,
        health: d.health,
      }));
    _eligibleByDrawn.set(options, eligible);
  }
  return options;
}

function dText(def: ActiveCatalog['minions'][number]): string {
  return def.text;
}

export function buildDiscoverSpellOptions(
  state: GameState,
  catalog: ActiveCatalog,
  maxTier: number,
  count = 3,
  filter?: (def: ActiveCatalog['tavernSpells'][number]) => boolean,
  exactTier?: number,
): ChoiceOption[] {
  const pool = catalog.tavernSpells.filter((d) => {
    if ((state.spellPoolMax[d.id] ?? 0) <= 0) return false;
    if (exactTier !== undefined ? d.techLevel !== exactTier : d.techLevel > maxTier) return false;
    return !filter || filter(d);
  });
  const picked = sampleWithoutReplacement(state.rng, pool, count);
  const options = picked.map((d, i) => ({
    id: `opt_${i}`,
    kind: 'SPELL' as const,
    cardId: d.id,
    label: d.name,
    description: d.text,
    techLevel: d.techLevel,
    cost: d.cost,
  }));
  if (state.config.maxCapMode) {
    const eligible = pool
      .slice()
      .sort((a, b) => a.techLevel - b.techLevel || a.cost - b.cost || a.name.localeCompare(b.name, 'zh-CN'))
      .map((d) => ({
        id: `mcs_${d.id}`,
        kind: 'SPELL' as const,
        cardId: d.id,
        label: d.name,
        description: d.text,
        techLevel: d.techLevel,
        cost: d.cost,
      }));
    _eligibleByDrawn.set(options, eligible);
  }
  return options;
}
