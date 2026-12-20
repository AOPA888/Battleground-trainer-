import { NON_TRIPLABLE_CARD_IDS } from './constants';
import { createMinionInstance, getBattlecryMultiplier, getEffectiveHeroId, getMinionRaces, hasTribe } from './enchantments';
import { nextInt, pickRandom, sampleWithoutReplacement } from './rng';
import { addPermBuff, buffAllFriendly, buffTavernCurrent, buffTavernPermanent, findAnyMinionByUid, findMinionByUid } from './scripts/helpers';
import type { CardScriptRegistry, RecruitContext } from './scripts/registry';
import type {
  ActionResult,
  ActiveCatalog,
  ChoiceOption,
  GameState,
  MinionInstance,
  PlayerState,
  TimewarpOffer,
  TimewarpedCardDef,
} from './types';
import { buildDiscoverMinionOptions, buildRecruitContext, isValidTarget, makeUid } from './recruit';
import { applyTrinketOnPurchase, enqueueTrinketChoice } from './trinkets';

export const DARK_GIFT_OPTIONS: Array<{ id: string; label: string; description: string }> = [
  { id: 'dg_stats', label: '黑暗之赐：+4/+5', description: '获得永久 +4/+5。' },
  { id: 'dg_ds_wf', label: '黑暗之赐：圣盾与风怒', description: '永久获得圣盾与风怒。' },
  { id: 'dg_reborn_full', label: '黑暗之赐：满血复生', description: '永久获得复生，且复生时具有所有生命值。' },
  { id: 'dg_taunt_reborn', label: '黑暗之赐：+2/+2、嘲讽与复生', description: '获得+2/+2、嘲讽与复生。' },
  { id: 'dg_resilient_venom', label: '黑暗之赐：坚韧与烈毒', description: '永久获得坚韧与烈毒。' },
  { id: 'dg_eot_44', label: '黑暗之赐：回合结束+4/+4', description: '获得“回响咆哮”（回合结束时成长）。' },
];

export const DARKMOON_PRIZE_T3_OPTIONS: Array<{ id: string; label: string; description: string }> = [
  { id: 'BGS_Treasures_011', label: '重新训练', description: '发现一个新的英雄技能。' },
  { id: 'BGS_Treasures_015', label: '圣光在售', description: '使一个友方随从获得+10攻击力和圣盾。' },
  { id: 'BGS_Treasures_019', label: '香蕉满手', description: '用香蕉果盘填满你的手牌。' },
  { id: 'BGS_Treasures_020', label: '顶级优选', description: '发现一个高一级的随从（最高等级7）。' },
  { id: 'BGS_Treasures_034', label: '回头客', description: '将一个非金色友方随从移回你的手牌，并使其获得+6/+6。' },
  { id: 'BGS_Treasures_037', label: '金光闪闪', description: '随机使酒馆中的一个随从变为金色。' },
  { id: 'BGS_Treasures_039', label: '夺心护目镜', description: '偷取酒馆中的所有卡牌，然后刷新酒馆。' },
  { id: 'BGS_Treasures_104', label: '底价销售', description: '在本回合中，酒馆法术消耗的铸币减少（1）枚。' },
];

// Official Solo Trinket pools live in ./trinkets.ts (extracted from official Hearthstone DBF).

/**
 * Pre-rolls a distinct Dark Gift for each Discover option so the player can see
 * the exact Dark Gift effect before choosing, and the resolver applies that exact gift.
 */
export function attachDarkGiftsToOptions(rng: GameState['rng'], options: ChoiceOption[]): ChoiceOption[] {
  if (options.length === 0) return options;
  const gifts = sampleWithoutReplacement(rng, DARK_GIFT_OPTIONS, Math.min(options.length, DARK_GIFT_OPTIONS.length));
  return options.map((opt, idx) => {
    const g = gifts[idx % gifts.length] ?? pickRandom(rng, DARK_GIFT_OPTIONS)!;
    return {
      ...opt,
      sublabel: g.label,
      customPayload: {
        ...(opt.customPayload ?? {}),
        darkGiftId: g.id,
        darkGiftLabel: g.label,
        darkGiftDesc: g.description,
      },
    };
  });
}

export function applyDarkGiftToMinion(ctx: RecruitContext, minion: MinionInstance, giftId?: string): string {
  const picked = giftId
    ? DARK_GIFT_OPTIONS.find((g) => g.id === giftId) ?? pickRandom(ctx.rng, DARK_GIFT_OPTIONS)!
    : pickRandom(ctx.rng, DARK_GIFT_OPTIONS)!;
  switch (picked.id) {
    case 'dg_stats':
      addPermBuff(ctx, minion, 4, 5, '黑暗之赐');
      break;
    case 'dg_ds_wf':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐', ['DIVINE_SHIELD', 'WINDFURY']);
      break;
    case 'dg_reborn_full':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐', ['REBORN']);
      minion.rebornFullHealth = true;
      break;
    case 'dg_taunt_reborn':
      addPermBuff(ctx, minion, 2, 2, '黑暗之赐', ['TAUNT', 'REBORN']);
      break;
    case 'dg_resilient_venom':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐', ['RESILIENT', 'VENOMOUS']);
      break;
    case 'dg_eot_44':
      minion.customData.echoingRoarStacks = Number(minion.customData.echoingRoarStacks ?? 0) + 1;
      break;
  }
  return picked.label;
}

export function isTimewarpedCardLegalForLobby(
  card: TimewarpedCardDef,
  activeTribes: string[],
  hasSecondHeroPower = false,
  currentHeroPowerId?: string | null,
): boolean {
  const tribeSet = new Set(activeTribes);
  // 37.2.1 hotfix: Power of Sylvanas is banned in Aberration lobbies
  if (card.id === 'BG34_HeroPowerSpell_017' && tribeSet.has('ABERRATION')) {
    return false;
  }
  if (card.kind === 'HERO_POWER_SPELL') {
    if (hasSecondHeroPower) return false;
    if (currentHeroPowerId && card.secondHeroPowerId === currentHeroPowerId) return false;
  }
  if (card.assocRaces.length > 0 && !card.assocRaces.some((r) => tribeSet.has(r))) {
    return false;
  }
  if (card.races.length > 0 && !card.races.includes('ALL') && !card.races.some((r) => tribeSet.has(r))) {
    return false;
  }
  return true;
}

export function getFavoredTribesForTimewarp(
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
): string[] {
  const counts: Record<string, number> = {};
  for (const m of player.board) {
    for (const r of getMinionRaces(m, catalog)) {
      if (r !== 'NEUTRAL' && r !== 'ALL') {
        counts[r] = (counts[r] ?? 0) + 1;
      }
    }
  }
  const threshold = tier === 'MAJOR' ? 3 : 2;
  let favored = Object.entries(counts)
    .filter(([, n]) => n >= threshold)
    .map(([r]) => r);
  if (favored.length === 0 && tier === 'MAJOR') {
    favored = Object.entries(counts)
      .filter(([, n]) => n >= 2)
      .map(([r]) => r);
  }
  return favored;
}

const MAJORITY_TRIBE_TIMEWARP_SPELLS = new Set<string>([
  'BG37_Giant_882', // 时空扭曲位面望远镜：发现一张具有黑暗之赐的你多数随从的类型的随从牌
]);

function matchesFavored(card: TimewarpedCardDef, favoredSet: Set<string>): boolean {
  if (favoredSet.size === 0) return false;
  if (MAJORITY_TRIBE_TIMEWARP_SPELLS.has(card.id)) return true;
  if (card.races.includes('ALL')) return true;
  if (card.races.some((r) => favoredSet.has(r))) return true;
  if (card.assocRaces.some((r) => favoredSet.has(r))) return true;
  return false;
}

export function openTimewarpSession(
  state: GameState,
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
): void {
  const baseChronum = 2;
  const bonus = Number(player.persistentData.bonusNextTimewarpChronum ?? 0);
  player.persistentData.bonusNextTimewarpChronum = 0;
  const chronum = baseChronum + bonus;

  const hasSecondHP = !!player.secondHeroPowerId;
  const currentHpId = catalog.heroById[getEffectiveHeroId(player)]?.heroPowerId;
  const sourcePool = tier === 'MINOR' ? catalog.timewarpedMinor : catalog.timewarpedMajor;
  const hasAnyTribalMinion = player.board.some((m) =>
    getMinionRaces(m, catalog).some((r) => r !== 'INVALID' && r !== 'NEUTRAL'),
  );
  const legalPool = sourcePool.filter((c) => {
    if (!isTimewarpedCardLegalForLobby(c, state.activeTribes, hasSecondHP, currentHpId)) return false;
    // Official rule: Planar Telescope requires at least 1 minion with a type on board
    if (c.id === 'BG37_Giant_882' && !hasAnyTribalMinion) return false;
    return true;
  });

  const favoredTribes = getFavoredTribesForTimewarp(player, tier, catalog);
  const favoredSet = new Set(favoredTribes);

  const pickFrom = (pool: TimewarpedCardDef[], exclude: Set<string>): TimewarpedCardDef | null => {
    const avail = pool.filter((c) => !exclude.has(c.id));
    if (avail.length === 0) return null;
    const fav = avail.filter((c) => matchesFavored(c, favoredSet));
    const useFav = fav.length > 0 && (nextInt(state.rng, 0, 9) < 8 || avail.length === fav.length);
    return pickRandom(state.rng, useFav ? fav : avail) ?? null;
  };

  // Official rules: EXACTLY 5 cards = 3 MINIONS + 2 NON-MINIONS, 3 cost=1 + 2 cost>=2
  // Minor ALWAYS includes 1 Second Hero Power spell if player doesn't have a 2nd HP yet.
  const selected: TimewarpedCardDef[] = [];
  const usedIds = new Set<string>();
  const legalMinions = legalPool.filter((c) => c.kind === 'MINION');
  const legalSpells = legalPool.filter((c) => c.kind === 'SPELL');
  const legalHPs = legalPool.filter((c) => c.kind === 'HERO_POWER_SPELL');

  let needCost1 = 3;
  let needCost2Plus = 2;

  // Step 1: guarantee 1 Second Hero Power in Minor if missing
  if (tier === 'MINOR' && !hasSecondHP && legalHPs.length > 0) {
    const hpPick = pickFrom(legalHPs, usedIds);
    if (hpPick) {
      selected.push(hpPick);
      usedIds.add(hpPick.id);
      if (hpPick.cost === 1) needCost1--;
      else needCost2Plus--;
    }
  }

  // Step 2: fill non-minions up to 2 total
  while (selected.filter((c) => c.kind !== 'MINION').length < 2) {
    const want2 = needCost2Plus > 0 && (needCost1 <= 0 || nextInt(state.rng, 0, 9) < 6);
    const preferred = legalSpells.filter((c) => (want2 ? c.cost >= 2 : c.cost === 1));
    const pick =
      pickFrom(preferred, usedIds) ??
      pickFrom(legalSpells, usedIds) ??
      pickFrom(legalHPs, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
    if (pick.cost === 1) needCost1 = Math.max(0, needCost1 - 1);
    else needCost2Plus = Math.max(0, needCost2Plus - 1);
  }

  // Step 3: fill minions up to 3 total respecting remaining 1c / 2+c quotas
  while (selected.filter((c) => c.kind === 'MINION').length < 3) {
    const want1 = needCost1 > 0;
    const preferred = legalMinions.filter((c) => (want1 ? c.cost === 1 : c.cost >= 2));
    const pick = pickFrom(preferred, usedIds) ?? pickFrom(legalMinions, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
    if (pick.cost === 1) needCost1 = Math.max(0, needCost1 - 1);
    else needCost2Plus = Math.max(0, needCost2Plus - 1);
  }

  // Fallback fill to 5 if somehow short
  while (selected.length < 5) {
    const pick = pickFrom(legalPool, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
  }

  const offers: TimewarpOffer[] = selected.map((c) => ({
    uid: makeUid(state, 'tw'),
    cardId: c.id,
    cost: c.cost,
    purchased: false,
  }));

  player.timewarpSession = {
    tier,
    chronum,
    maxChronum: chronum,
    offers,
    favoredTribes,
  };
}

export function closeTimewarpSession(player: PlayerState): ActionResult {
  player.timewarpSession = null;
  return { ok: true };
}

export function buyTimewarpOffer(
  state: GameState,
  player: PlayerState,
  targetIdOrOfferUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  opts?: { fromFullPool?: boolean },
): ActionResult {
  const session = player.timewarpSession;
  if (!session) return { ok: false, error: '当前不在时空扭曲酒馆中' };

  let cardDef: TimewarpedCardDef | undefined;
  let offerRef: TimewarpOffer | undefined;
  let cost = 1;

  if (opts?.fromFullPool) {
    if (!state.config.maxCapMode) {
      return { ok: false, error: '仅上限模式支持全池自选时空牌' };
    }
    cardDef = catalog.timewarpedById[targetIdOrOfferUid];
    if (!cardDef) return { ok: false, error: '未知的时空扭曲卡牌' };
    const expectedTier = session.tier;
    if (cardDef.timewarpTier !== expectedTier) {
      return { ok: false, error: '只能选择当前时空阶层的卡牌' };
    }
    const currentHpId = catalog.heroById[getEffectiveHeroId(player)]?.heroPowerId;
    if (!isTimewarpedCardLegalForLobby(cardDef, state.activeTribes, !!player.secondHeroPowerId, currentHpId)) {
      return { ok: false, error: '该卡牌在本局禁用、与当前英雄技能重复或不属于当前 5 种族' };
    }
    cost = cardDef.cost;
  } else {
    offerRef = session.offers.find((o) => o.uid === targetIdOrOfferUid);
    if (!offerRef) return { ok: false, error: '时空货架中未找到该卡牌' };
    if (offerRef.purchased) return { ok: false, error: '该卡牌已购买' };
    cardDef = catalog.timewarpedById[offerRef.cardId];
    if (!cardDef) return { ok: false, error: '未知的时空扭曲卡牌' };
    cost = offerRef.cost;
  }

  if (session.chronum < cost) {
    return { ok: false, error: `时光标记不足（需要 ${cost}，当前剩余 ${session.chronum}）` };
  }

  session.chronum -= cost;
  if (offerRef) offerRef.purchased = true;

  const ctx = buildRecruitContext(state, player, catalog, registry);

  if (cardDef.kind === 'HERO_POWER_SPELL') {
    const hpId = cardDef.secondHeroPowerId;
    if (hpId) {
      player.secondHeroPowerId = hpId;
      player.secondHeroPowerUsedThisTurn = false;
      player.secondHeroPowerUsesLeft = 1;
      player.secondHeroPowerCustomData = {};
      if (hpId === 'BG34_HERO_000p') {
        player.persistentData.murozondMajorTurn = 8;
      } else if (hpId === 'BG32_HERO_002p') {
        player.persistentData.buttonsTrinketTurn = 8;
      } else if (hpId === 'BG20_HERO_242p') {
        player.secondHeroPowerCustomData.levelsLeft = 20;
      } else if (hpId === 'TB_BaconShop_HP_102') {
        player.secondHeroPowerCustomData.wishesLeft = 3;
      } else if (hpId === 'BG34_HERO_002p') {
        // 双倍速生效：立即检查场上与手牌中已有的对子并合成金色随从！
        const candidateIds = new Set<string>();
        for (const m of player.board) {
          if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) candidateIds.add(m.cardId);
        }
        for (const h of player.hand) {
          if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) {
            candidateIds.add(h.cardId);
          }
        }
        for (const cid of candidateIds) {
          ctx.checkAndResolveTriple(player, cid);
        }
      }
      ctx.log(`⏳ 获得第二英雄技能：${cardDef.secondHeroPowerName ?? cardDef.name}`);
    }
  } else if (cardDef.kind === 'MINION') {
    const isEternusLocked =
      player.heroId === 'BG37_HERO_301' && state.turn === 1 && !player.heroPowerCustomData.eternusUnlocked;
    // Official rule: Timewarped purchases temporarily bypass the 10-card hand limit!
    ctx.addMinionToHand(player, cardDef.id, false, {
      checkTriple: true,
      allowOverflow: true,
      ...(isEternusLocked ? { lockedTurns: 99 } : {}),
    });
    ctx.log(`⏳ 时空购买随从：${cardDef.name}（-${cost} 时光标记${isEternusLocked ? '，已锁定至花费45铸币' : ''}）`);
  } else {
    const isEternusLocked =
      player.heroId === 'BG37_HERO_301' && state.turn === 1 && !player.heroPowerCustomData.eternusUnlocked;
    // Cast-on-purchase spells vs hand spells
    if (cardDef.id === 'BG34_Treasure_300') {
      player.persistentData.bonusNextTimewarpChronum =
        Number(player.persistentData.bonusNextTimewarpChronum ?? 0) + 1;
      ctx.log('⏳ 时空扭曲投资：下一次时空扭曲额外获得 1 枚时光标记！');
    } else if (cardDef.id === 'BG34_Treasure_934') {
      player.armor += 10;
      ctx.log('⏳ 时空扭曲护甲储备：获得 10 点护甲！');
    } else {
      ctx.addSpellToHand(
        player,
        cardDef.id,
        isEternusLocked ? { lockedTurns: 99 } : undefined,
        { allowOverflow: true },
      );
      ctx.log(`⏳ 时空购买法术：${cardDef.name}（-${cost} 时光标记${isEternusLocked ? '，已锁定至花费45铸币' : ''}）`);
    }
  }

  if (session.chronum <= 0) {
    player.timewarpSession = null;
  }

  return { ok: true };
}

export function runAiTimewarp(
  state: GameState,
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  if (player.isHuman || player.eliminatedTurn !== null) return;
  openTimewarpSession(state, player, tier, catalog);
  const session = player.timewarpSession;
  if (!session) return;

  // Prefer higher-cost or minion offers
  const sorted = session.offers.slice().sort((a, b) => b.cost - a.cost);
  for (const off of sorted) {
    if (!player.timewarpSession) break;
    if (player.timewarpSession.chronum >= off.cost) {
      buyTimewarpOffer(state, player, off.uid, catalog, registry);
    }
  }
  player.timewarpSession = null;
}

export function enqueueMajorTrinketChoice(ctx: RecruitContext): void {
  enqueueTrinketChoice(ctx, 'GREATER', '藏品增生：选择一项大型饰品并购买', 'BG32_HERO_002p', 0);
}

export function enqueueDarkmoonPrizeT3Choice(ctx: RecruitContext): void {
  const picks = sampleWithoutReplacement(ctx.rng, DARKMOON_PRIZE_T3_OPTIONS, 3);
  ctx.enqueueChoice(ctx.player, {
    kind: 'DARKMOON_PRIZE',
    title: '发现一个等级 3 的暗月奖品',
    options: picks.map((p) => ({
      id: p.id,
      kind: 'SPELL' as const,
      cardId: p.id,
      cost: 0,
      label: p.label,
      description: p.description,
    })),
    effectKey: 'DARKMOON_PRIZE_T3',
  });
}

export function enqueueDarkGiftChoice(ctx: RecruitContext, targetUid: string, title = '选择一项黑暗之赐'): void {
  const picks = sampleWithoutReplacement(ctx.rng, DARK_GIFT_OPTIONS, 3);
  ctx.enqueueChoice(ctx.player, {
    kind: 'DARK_GIFT',
    title,
    options: picks.map((g) => ({
      id: g.id,
      kind: 'CUSTOM' as const,
      label: g.label,
      description: g.description,
    })),
    effectKey: 'DARK_GIFT_PICK',
    effectData: { targetUid },
  });
}

export function getSecondHeroPowerEffectiveCost(player: PlayerState, catalog: ActiveCatalog): number {
  const hpId = player.secondHeroPowerId;
  if (!hpId) return 0;
  const def = catalog.secondHeroPowerById[hpId];
  if (!def) return 0;
  if (hpId === 'TB_BaconShop_HP_047') {
    return def.cost + Number(player.secondHeroPowerCustomData?.useCount ?? 0);
  }
  return def.cost;
}

export function useSecondHeroPower(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  targetUid?: string,
): ActionResult {
  if (player.isHuman && player.timewarpSession) {
    return { ok: false, error: '请先完成时空扭曲酒馆选择' };
  }
  if (player.isHuman && player.pendingChoices.length > 0) {
    return { ok: false, error: '请先完成当前发现或抉择' };
  }
  const hpId = player.secondHeroPowerId;
  if (!hpId) return { ok: false, error: '没有第二英雄技能' };
  const def = catalog.secondHeroPowerById[hpId];
  if (!def) return { ok: false, error: '未知的第二英雄技能' };

  const passiveIds = new Set(['TB_BaconShop_HP_086', 'BG32_HERO_002p', 'BG34_HERO_002p', 'BG20_HERO_242p', 'BG34_HERO_000p']);
  if (passiveIds.has(hpId)) return { ok: false, error: '该第二英雄技能为被动效果' };

  if ((player.secondHeroPowerUsesLeft ?? 0) <= 0) {
    return { ok: false, error: '本回合已使用过第二英雄技能' };
  }
  const cd = player.secondHeroPowerCustomData ?? (player.secondHeroPowerCustomData = {});
  if (hpId === 'BG28_HERO_400p' && Number(cd.cooldown ?? 0) > 0) {
    return { ok: false, error: `冷却中，${cd.cooldown} 回合后可用` };
  }
  if (hpId === 'BG31_HERO_005p' && cd.usedOnce) {
    return { ok: false, error: '每局对战限一次（已使用）' };
  }
  if (hpId === 'TB_BaconShop_HP_102' && Number(cd.wishesLeft ?? 3) <= 0) {
    return { ok: false, error: '愿望已全部用尽' };
  }

  const cost = getSecondHeroPowerEffectiveCost(player, catalog);
  if (player.gold < cost) return { ok: false, error: '铸币不足' };

  const ctx = buildRecruitContext(state, player, catalog, registry);
  let ok = false;

  switch (hpId) {
    case 'TB_BaconShop_HP_047': { // 探险者领队: 发现当前等级随从，每次+1费
      const opts = buildDiscoverMinionOptions(state, catalog, player.tavernTier, 3, undefined, player.tavernTier);
      if (opts.length > 0) {
        ctx.enqueueChoice(player, {
          kind: 'DISCOVER_MINION',
          title: `探险者领队：发现一个等级 ${player.tavernTier} 的随从`,
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
        cd.useCount = Number(cd.useCount ?? 0) + 1;
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_010': { // 圣光恩泽: 使一个随从获得圣盾
      const t = findAnyMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        ctx.addBonusKeywordToMinion(player, t, 'DIVINE_SHIELD', false, '圣光恩泽');
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_022': { // 奇诡尖啸: 触发一个友方随从的战吼（享铜须加成与卡雷苟斯联动）
      const t =
        (targetUid ? findMinionByUid(player, targetUid) : null) ??
        player.board.find((m) => !!registry.minions[m.cardId]?.onBattlecry);
      const bc = t ? registry.minions[t.cardId]?.onBattlecry : undefined;
      if (t && bc) {
        const mult = getBattlecryMultiplier(player.board, player);
        for (let i = 0; i < mult; i++) {
          bc(ctx, t, undefined);
          player.turnCounters.battlecriesTriggered += 1;
          player.heroPowerCustomData.bcCnt = Number(player.heroPowerCustomData.bcCnt ?? 0) + 1;
          for (const ally of player.board) {
            if (ally.cardId === 'BGS_041') {
              const g = ally.isGolden ? 2 : 1;
              for (const dr of player.board) {
                if (hasTribe(dr, 'DRAGON', catalog)) addPermBuff(ctx, dr, g, g, '卡雷苟斯');
              }
            }
          }
        }
        ok = true;
      }
      break;
    }
    case 'BG28_HERO_400p': { // 好运当投: 投6面骰获得铸币并进入冷却
      const roll = nextInt(state.rng, 1, 6);
      player.gold += roll;
      cd.cooldown = roll;
      ctx.log(`好运当投：掷出 ${roll} 点，获得 ${roll} 枚铸币（冷却 ${roll} 回合）`);
      ok = true;
      break;
    }
    case 'BG23_HERO_306p': { // 重拾灵魂: 发现上场战斗死亡随从的原始版复制
      const last = player.persistentData.lastDiedCardIdsJson;
      let ids: string[] = [];
      if (typeof last === 'string') {
        try { ids = JSON.parse(last); } catch { ids = []; }
      }
      const unique = [...new Set(ids)].filter((id) => !!(catalog.minionById[id] ?? catalog.timewarpedMinionById[id] ?? catalog.tier7ById[id]));
      if (unique.length > 0) {
        const picks = sampleWithoutReplacement(state.rng, unique, Math.min(3, unique.length));
        ctx.enqueueChoice(player, {
          kind: 'DISCOVER_MINION',
          title: '重拾灵魂：发现一个上场战斗阵亡的随从',
          options: picks.map((id, i) => {
            const d = catalog.minionById[id] ?? catalog.timewarpedMinionById[id] ?? catalog.tier7ById[id];
            return {
              id: `soul_${i}`,
              kind: 'MINION' as const,
              cardId: id,
              label: d?.name ?? id,
              description: d?.text ?? '',
              techLevel: d?.techLevel ?? 1,
              attack: d?.attack ?? 1,
              health: d?.health ?? 1,
            };
          }),
          effectKey: 'DISCOVER_MINION_RAW',
        });
        ok = true;
      }
      break;
    }
    case 'BG25_HERO_103p': { // 飞速复活: 标记一个友方随从战斗开始消灭并空位重召
      const t = findMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        player.heroPowerCustomData.teronTargetUid = t.uid;
        cd.targetUid = t.uid;
        t.customData.teronMarked = true;
        ctx.log('飞速复活：已标记随从，战斗开始时将消灭并于有空位时完整重召');
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_102': { // 三个愿望: 如果你有两个相同非金色可三连随从，找到第三个
      const counts: Record<string, number> = {};
      for (const m of player.board) {
        if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) {
          counts[m.cardId] = (counts[m.cardId] ?? 0) + 1;
        }
      }
      for (const h of player.hand) {
        if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) {
          counts[h.cardId] = (counts[h.cardId] ?? 0) + 1;
        }
      }
      const pairId = Object.entries(counts).find(([, c]) => c >= 2)?.[0];
      if (pairId) {
        ctx.addMinionToHand(player, pairId, false, { checkTriple: true });
        cd.wishesLeft = Number(cd.wishesLeft ?? 3) - 1;
        ctx.log(`三个愿望：找到第三张复制（剩余 ${cd.wishesLeft} 个愿望）`);
        ok = true;
      }
      break;
    }
    case 'BG31_HERO_005p': { // 克隆展览: 限一次复制一个友方随从
      const t = findMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        ctx.summonMinionInRecruit(player, t.cardId, t.isGolden);
        cd.usedOnce = true;
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_024': { // 复生庇佑: 直到下回合获得复生
      const t = findAnyMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        ctx.addBonusKeywordToMinion(player, t, 'REBORN', true, '复生庇佑');
        ok = true;
      }
      break;
    }
  }

  if (!ok) return { ok: false, error: '当前无法使用该第二英雄技能' };
  player.gold -= cost;
  if (cost > 0) {
    player.turnCounters.goldSpent += cost;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    registry.heroes[player.heroId]?.onGoldSpent?.(ctx, cost);
    ctx.checkMissions(player, 'SPEND_GOLD', cost);
  }
  player.secondHeroPowerUsesLeft = (player.secondHeroPowerUsesLeft ?? 1) - 1;
  player.secondHeroPowerUsedThisTurn = true;
  return { ok: true };
}

export function resolveTimewarpChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
): boolean {
  if (effectKey === 'LESSER_TRINKET_PICK' || effectKey === 'MAJOR_TRINKET_PICK') {
    applyTrinketOnPurchase(ctx, option.id, Number(effectData?.discount ?? 0));
    return true;
  }

  if (effectKey === 'DARKMOON_PRIZE_T3') {
    const prizeId = option.cardId ?? option.id;
    ctx.addSpellToHand(
      ctx.player,
      prizeId,
      {
        nameOverride: option.label,
        textOverride: option.description,
      },
      { allowOverflow: true },
    );
    ctx.log(`🎪 获得等级 3 暗月奖品：【${option.label}】`);
    return true;
  }

  if (effectKey === 'DARK_GIFT_PICK') {
    const t = findMinionByUid(ctx.player, String(effectData?.targetUid ?? ''));
    if (t) {
      applyDarkGiftToMinion(ctx, t, option.id);
    }
    return true;
  }

  if (effectKey === 'DISCOVER_MINION_RAW' && option.cardId) {
    ctx.addMinionToHand(ctx.player, option.cardId, Boolean(effectData?.golden), { checkTriple: true });
    return true;
  }

  if (effectKey === 'TW_ZEUS_TRANSFORM' && option.cardId) {
    const z = findMinionByUid(ctx.player, String(effectData?.zerusUid ?? ''));
    if (z) {
      const def = ctx.catalog.timewarpedMinionById[option.cardId];
      if (def) {
        z.cardId = def.id;
        z.customData.zerusTransformedThisTurn = true;
        ctx.log(`时空扭曲泽鲁斯变形成为 ${def.name}（保留全部属性值）`);
      }
    }
    return true;
  }

  if (effectKey === 'TW_DISCOVER_CARD' && option.cardId) {
    const def = ctx.catalog.timewarpedById[option.cardId];
    if (def?.kind === 'MINION') {
      ctx.addMinionToHand(ctx.player, def.id, false, {
        checkTriple: true,
        lockedTurns: effectData?.lockedTurns ? Number(effectData.lockedTurns) : undefined,
        allowOverflow: true,
      });
    } else if (def) {
      ctx.addSpellToHand(ctx.player, def.id, {
        lockedTurns: effectData?.lockedTurns ? Number(effectData.lockedTurns) : undefined,
      }, { allowOverflow: true });
    }
    return true;
  }

  if (effectKey === 'TW_STEAL_PREV_GAME' && option.cardId) {
    const m = ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    if (m) {
      m.baseAttack = 20;
      m.baseHealth = 20;
      m.permanentEnchantments = [];
    }
    return true;
  }

  if (effectKey === 'TW_EVOLVE_T6' && option.cardId) {
    const t = findMinionByUid(ctx.player, String(effectData?.targetUid ?? ''));
    if (t) {
      t.cardId = option.cardId;
      t.baseAttack = 40;
      t.baseHealth = 40;
      t.permanentEnchantments = [];
    }
    return true;
  }

  if (effectKey === 'TW_DISCOVER_DARK_GIFT' && option.cardId) {
    const m = ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    const giftId = typeof option.customPayload?.darkGiftId === 'string' ? option.customPayload.darkGiftId : undefined;
    if (m) applyDarkGiftToMinion(ctx, m, giftId);
    return true;
  }

  if (effectKey === 'TW_DISCOVER_T7' && option.cardId) {
    ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    return true;
  }

  if (effectKey === 'TW_DISCOVER_DR_REBORN' && option.cardId) {
    ctx.addMinionToHand(ctx.player, option.cardId, false, {
      checkTriple: true,
      allowOverflow: true,
      overrides: { baseKeywords: ['REBORN'] },
    });
    return true;
  }

  if (effectKey === 'TW_HOLMES_GUESS' && option.cardId) {
    const targetId = String(effectData?.actualId ?? '');
    if (option.cardId === targetId) {
      ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true });
      ctx.log('时空扭曲福尔摩斯：猜中了！获取一张复制！');
    } else {
      ctx.log('时空扭曲福尔摩斯：猜错了，下次再试');
    }
    return true;
  }

  return false;
}

export function getSecondHeroPowerTargetReq(hpId: string | null | undefined) {
  switch (hpId) {
    case 'TB_BaconShop_HP_010':
    case 'TB_BaconShop_HP_024':
      return 'any_minion' as const;
    case 'TB_BaconShop_HP_022':
    case 'BG25_HERO_103p':
    case 'BG31_HERO_005p':
      return 'friendly_minion' as const;
    default:
      return 'none' as const;
  }
}

export function isTimewarpChoiceValidTarget(player: PlayerState, hpId: string, uid: string, catalog: ActiveCatalog) {
  return isValidTarget(player, getSecondHeroPowerTargetReq(hpId), uid, catalog);
}
