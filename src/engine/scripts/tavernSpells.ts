import { MAX_HAND_SIZE, TAVERN_MINION_SLOTS, isHeroLegalForMidgameDiscover } from '../constants';
import { computeEffectiveStats, getEffectiveHeroId, getFriendlyTargetSpellMultiplier, getMinionName, getMinionRaces, getMinionTechLevel, hasKeyword, hasTribe } from '../enchantments';
import { isMinionLegalForLobby, isSpellLegalForLobby, returnMinionToPool, returnShopToPools } from '../pool';
import { buildDiscoverMinionOptions, buildDiscoverSpellOptions } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import { enqueueDarkmoonPrizeChoice, isTimewarpedCardLegalForLobby } from '../timewarped';
import type { ChoiceOption, Keyword } from '../types';
import {
  addPermBuff,
  buffAllFriendly,
  buffTavernCurrent,
  buffTavernPermanent,
  findAnyMinionByUid,
  findMinionByUid,
  getSpellStatBonus,
  pickElementalInvocationId,
} from './helpers';
import type { RecruitContext, SpellScript } from './registry';

function buffWithSpellBonus(
  ctx: RecruitContext,
  target: NonNullable<ReturnType<typeof findAnyMinionByUid>>,
  atk: number,
  hp: number,
  sourceName: string,
  kws?: Array<'TAUNT' | 'DIVINE_SHIELD' | 'WINDFURY' | 'REBORN' | 'RESILIENT'>,
  tempKw?: 'TAUNT' | 'DIVINE_SHIELD' | 'WINDFURY' | 'REBORN',
): void {
  const bonus = getSpellStatBonus(ctx.player);
  addPermBuff(ctx, target, atk + bonus.attack, hp + bonus.health, sourceName, kws);
  if (tempKw) {
    ctx.addBonusKeywordToMinion(ctx.player, target, tempKw, true, sourceName);
  }
}

/**
 * Milestone 1 - Core Tavern Spells (Patch 37.2 live pool)
 * Excluded: Duos-only & M2-tribe-exclusive spells (Undead/Dragon/Murloc/Naga/Quilboar)
 */
export const TAVERN_SPELL_SCRIPTS: Record<string, SpellScript> = {
  // === TIER 1 ===
  EBG_Spell_014: { // 尖利箭矢 (1g)
    id: 'EBG_Spell_014',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 4, 0, '尖利箭矢');
    },
  },
  BG28_810: { // 酒馆币 (1g)
    id: 'BG28_810',
    onCast: (ctx) => { ctx.player.gold += 1; },
  },
  BG28_503: { // 强固 (1g)
    id: 'BG28_503',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 0, 3, '强固', ['TAUNT']);
    },
  },
  BG28_897: { // 香蕉果盘 (1g)
    id: 'BG28_897',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 2, 2, '香蕉果盘');
    },
  },
  BG28_966: { // 意外之果 (1g)
    id: 'BG28_966',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      buffTavernCurrent(ctx, ctx.player, 1 + b.attack, 2 + b.health, '意外之果');
    },
  },
  BG28_512: { // 附魔链索 (2g)
    id: 'BG28_512',
    onCast: (ctx) => {
      const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      const picked = pickRandom(ctx.rng, mOffers);
      if (!picked || !picked.minion) return;
      ctx.player.shop.splice(ctx.player.shop.indexOf(picked), 1);
      if (picked.minion.isGolden && picked.cardId !== 'BG32_236') {
        picked.minion.grantsTripleReward = true;
        ctx.player.triplesCount += 1;
      }
      ctx.addCardToHand(ctx.player, { uid: ctx.nextUid('hs'), kind: 'MINION', cardId: picked.cardId, cost: 0, minion: picked.minion });
      if (!picked.minion.isGolden) {
        ctx.checkAndResolveTriple(ctx.player, picked.cardId);
      }
    },
  },
  BG28_504: { // 招募新人 (2g)
    id: 'BG28_504',
    onCast: (ctx) => {
      const p = pickRandom(ctx.rng, ctx.catalog.minions.filter((m) => m.techLevel === 1 && isMinionLegalForLobby(m, ctx.state.activeTribes)));
      if (p) ctx.addMinionToHand(ctx.player, p.id, false);
    },
  },
  BG33_101: { // 新生幼苗 (3g)
    id: 'BG33_101',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 1, 3, undefined, 1);
      if (opts.length) ctx.enqueueChoice(ctx.player, { kind: 'DISCOVER_MINION', title: '新生幼苗：发现一个等级 1 的随从', options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
    },
  },

  // === TIER 2 ===
  BG28_827: { // 快速浏览 (1g)
    id: 'BG28_827',
    onCast: (ctx) => { ctx.player.turnCounters.nextRefreshFreeCount += 2; },
  },
  BG37_891: { // 土之祈咒 (1g) - Elemental Invocation
    id: 'BG37_891',
    isElementalInvocation: true,
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const isEl = hasTribe(t, 'ELEMENTAL', ctx.catalog);
      buffWithSpellBonus(ctx, t, 3, 3, '土之祈咒', undefined, isEl ? 'TAUNT' : undefined);
    },
  },
  BG35_951: { // 暴风城之力 (2g)
    id: 'BG35_951',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      for (const m of sampleWithoutReplacement(ctx.rng, ctx.player.board, 4)) {
        addPermBuff(ctx, m, 1 + b.attack, 2 + b.health, '暴风城之力');
      }
    },
  },
  BG36_883: { // 赢家的面包 (2g)
    id: 'BG36_883',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      buffWithSpellBonus(ctx, t, 2, 3, '赢家的面包');
      t.customData.winnersBreadPending = Number(t.customData.winnersBreadPending ?? 0) + 1;
    },
  },
  BG28_518: { // 主厨甄选 (2g)
    id: 'BG28_518',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const rawRaces = getMinionRaces(t, ctx.catalog);
      const isAll = rawRaces.includes('ALL');
      const races = isAll
        ? ctx.state.config.activeTribes
        : rawRaces.filter((r) => r !== 'NEUTRAL' && r !== 'ALL');
      if (races.length === 0) return;
      const pool = ctx.catalog.minions.filter(
        (m) =>
          m.id !== t.cardId &&
          m.techLevel <= ctx.player.tavernTier &&
          isMinionLegalForLobby(m, ctx.state.activeTribes) &&
          m.races.some((r) => races.includes(r)),
      );
      const pick = pickRandom(ctx.rng, pool);
      if (pick) ctx.addMinionToHand(ctx.player, pick.id, false);
    },
  },
  BG28_571: { // 拼命发掘 (3g health)
    id: 'BG28_571',
    buyWithHealth: true,
    onCast: (ctx) => { ctx.player.gold += 1; },
  },
  BG28_805: { // 钻探原油 (3g)
    id: 'BG28_805',
    onCast: (ctx) => { ctx.player.bonusMaxGold += 1; },
  },

  // === TIER 3 ===
  BG28_520: { // 搞怪裤 (1g)
    id: 'BG28_520',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      if (hasKeyword(t, 'TAUNT')) {
        t.baseKeywords = t.baseKeywords.filter((k) => k !== 'TAUNT');
        for (const e of t.permanentEnchantments) {
          if (e.keywords) e.keywords = e.keywords.filter((k) => k !== 'TAUNT');
        }
        buffWithSpellBonus(ctx, t, 1, 2, '搞怪裤');
      } else {
        buffWithSpellBonus(ctx, t, 1, 2, '搞怪裤', ['TAUNT']);
      }
    },
  },
  BG37_892: { // 火之祈咒 (1g)
    id: 'BG37_892',
    isElementalInvocation: true,
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const isEl = hasTribe(t, 'ELEMENTAL', ctx.catalog);
      buffWithSpellBonus(ctx, t, 4, 4, '火之祈咒', undefined, isEl ? 'REBORN' : undefined);
    },
  },
  BG28_800: { // 慎重投资 (1g)
    id: 'BG28_800',
    onCast: (ctx) => {
      ctx.player.persistentData.delayedGainGold = Number(ctx.player.persistentData.delayedGainGold ?? 0) + 2;
    },
  },
  BG30_804: { // 稳健异变 (1g)
    id: 'BG30_804',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const curTier = getMinionTechLevel(t, ctx.catalog);
      const nextTier = Math.min(6, curTier + 1);
      const nextDef = pickRandom(ctx.rng, ctx.catalog.minions.filter((m) => m.techLevel === nextTier && isMinionLegalForLobby(m, ctx.state.activeTribes)));
      if (!nextDef) return;
      const st = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const KNOWN_KWS = new Set<Keyword>([
        'TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'MEGA_WINDFURY', 'VENOMOUS', 'POISONOUS',
        'REBORN', 'RESILIENT', 'STEALTH', 'MAGNETIC', 'CLEAVE', 'CANT_ATTACK',
      ]);
      t.cardId = nextDef.id;
      t.nameOverride = undefined;
      t.racesOverride = undefined;
      t.baseAttack = st.attack;
      t.baseHealth = st.maxHealth;
      t.baseKeywords = nextDef.mechanics.filter((m): m is Keyword => KNOWN_KWS.has(m as Keyword));
      t.permanentEnchantments = [];
      const shopOffer = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === t.uid);
      if (shopOffer) {
        shopOffer.cardId = nextDef.id;
        shopOffer.frozen = false;
        ctx.player.shopFrozen = ctx.player.shop.some((o) => o.frozen);
      }
      const handCard = ctx.player.hand.find((h) => h.kind === 'MINION' && h.minion?.uid === t.uid);
      if (handCard) handCard.cardId = nextDef.id;
    },
  },
  BG28_884: { // 自负 (1g)
    id: 'BG28_884',
    onCast: (ctx) => { ctx.player.persistentData.overconfidenceActive = true; },
  },
  BG33_815: { // 财富悬赏令 (2g)
    id: 'BG33_815',
    isBounty: true,
    onCast: (ctx) => { ctx.player.gold += 2; },
  },
  BG33_812: { // 敌对悬赏令 (2g)
    id: 'BG33_812',
    isBounty: true,
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      for (const m of sampleWithoutReplacement(ctx.rng, ctx.player.board, 4)) {
        addPermBuff(ctx, m, 4 + b.attack, b.health, '敌对悬赏令');
      }
    },
  },
  BG28_886: { // 富足之杖 (2g)
    id: 'BG28_886',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      buffTavernPermanent(ctx.player, 2 + b.attack, 2 + b.health);
      buffTavernCurrent(ctx, ctx.player, 2 + b.attack, 2 + b.health, '富足之杖');
    },
  },
  BG32_337: { // 海鲜乱炖 (2g)
    id: 'BG32_337',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const bonus = new Set(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'VENOMOUS', 'POISONOUS', 'REBORN', 'RESILIENT', 'STEALTH']);
      const seen = new Set<string>();
      for (const m of ctx.player.board) {
        for (const k of [...m.baseKeywords, ...m.tempKeywordsUntilNextTurn]) if (bonus.has(k)) seen.add(k);
        for (const e of m.permanentEnchantments) if (e.keywords) for (const k of e.keywords) if (bonus.has(k)) seen.add(k);
      }
      const repeat = 1 + seen.size;
      for (let i = 0; i < repeat; i++) {
        buffWithSpellBonus(ctx, t, 1, 1, '海鲜乱炖');
      }
    },
  },
  BG28_814: { // 回响咆哮 (2g)
    id: 'BG28_814',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (t) t.customData.echoingRoarStacks = Number(t.customData.echoingRoarStacks ?? 0) + 1;
    },
  },
  BG33_813: { // 谋私悬赏令 (2g)
    id: 'BG33_813',
    isBounty: true,
    onCast: (ctx) => {
      if (ctx.player.board.length > 0) {
        buffWithSpellBonus(ctx, ctx.player.board[0], 6, 6, '谋私悬赏令');
      }
    },
  },
  BG28_168: { // 闪亮的戒指 (2g)
    id: 'BG28_168',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      buffAllFriendly(ctx, ctx.player, 1 + b.attack, 1 + b.health, '闪亮的戒指');
    },
  },
  BG33_811: { // 生命悬赏令 (2g)
    id: 'BG33_811',
    isBounty: true,
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      for (const m of sampleWithoutReplacement(ctx.rng, ctx.player.board, 4)) {
        addPermBuff(ctx, m, b.attack, 4 + b.health, '生命悬赏令');
      }
    },
  },
  BG36_624: { // 维修作业 (2g)
    id: 'BG36_624',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 4, 8, '维修作业');
    },
  },
  BG33_814: { // 友方悬赏令 (2g)
    id: 'BG33_814',
    isBounty: true,
    onCast: (ctx) => {
      const counts: Record<string, number> = {};
      for (const m of ctx.player.board) {
        for (const r of getMinionRaces(m, ctx.catalog)) {
          if (r !== 'NEUTRAL' && r !== 'ALL') counts[r] = (counts[r] ?? 0) + 1;
        }
      }
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
      const pool = ctx.catalog.minions.filter(
        (m) => m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes) && (!top || m.races.includes(top)),
      );
      const pick = pickRandom(ctx.rng, pool);
      if (pick) ctx.addMinionToHand(ctx.player, pick.id, false);
    },
  },
  BG31_881: { // 时间管理 (4g)
    id: 'BG31_881',
    onCast: (ctx) => {
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '时间管理',
        options: [
          { id: 'tm_now', kind: 'CUSTOM', label: '立即：全体随从 +2/+2', description: '立即使你的所有随从获得+2/+2。' },
          { id: 'tm_later', kind: 'CUSTOM', label: '下回合：全体随从 +4/+4', description: '在下回合开始时，使你的所有随从获得+2/+2，触发两次。' },
        ],
        effectKey: 'BG31_881_CHOOSE',
      });
    },
  },
  BG28_521: { // 位面望远镜 (4g)
    id: 'BG28_521',
    onCast: (ctx) => {
      const counts: Record<string, number> = {};
      for (const m of ctx.player.board) {
        for (const r of getMinionRaces(m, ctx.catalog)) {
          if (r !== 'NEUTRAL' && r !== 'ALL') counts[r] = (counts[r] ?? 0) + 1;
        }
      }
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3, (d) => !top || d.races.includes(top));
      if (opts.length) ctx.enqueueChoice(ctx.player, { kind: 'DISCOVER_MINION', title: '位面望远镜：发现随从', options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
    },
  },

  // === TIER 4 ===
  BG35_911: { // 奥术吸收 (1g)
    id: 'BG35_911',
    needsTarget: 'friendly_elemental',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      if (mOffers.length === 0) return;
      const best = mOffers.slice().sort((a, b) => {
        const ah = (a.minion?.baseHealth ?? 0) + (a.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
        const bh = (b.minion?.baseHealth ?? 0) + (b.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
        return bh - ah;
      })[0];
      if (!best?.minion) return;
      const atk = Math.ceil((best.minion.baseAttack + best.minion.permanentEnchantments.reduce((s, e) => s + e.attack, 0)) / 2);
      const hp = Math.ceil((best.minion.baseHealth + best.minion.permanentEnchantments.reduce((s, e) => s + e.health, 0)) / 2);
      buffWithSpellBonus(ctx, t, atk, hp, '奥术吸收');
    },
  },
  BG34_444: { // 乘借东风 (1g)
    id: 'BG34_444',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      ctx.player.persistentData.refreshRandomBuffAtk = Number(ctx.player.persistentData.refreshRandomBuffAtk ?? 0) + 10 + b.attack;
      ctx.player.persistentData.refreshRandomBuffHp = Number(ctx.player.persistentData.refreshRandomBuffHp ?? 0) + 10 + b.health;
    },
  },
  BG37_320: { // 戈德林的祝福 (1g)
    id: 'BG37_320',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      ctx.player.persistentData.goldrinnAtk = Number(ctx.player.persistentData.goldrinnAtk ?? 0) + 2 + b.attack;
      ctx.player.persistentData.goldrinnHp = Number(ctx.player.persistentData.goldrinnHp ?? 0) + 2 + b.health;
    },
  },
  BG37_893: { // 气之祈咒 (1g)
    id: 'BG37_893',
    isElementalInvocation: true,
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const isEl = hasTribe(t, 'ELEMENTAL', ctx.catalog);
      buffWithSpellBonus(ctx, t, 5, 5, '气之祈咒', undefined, isEl ? 'WINDFURY' : undefined);
    },
  },
  BG33_817: { // 圣洁庇护 (1g)
    id: 'BG33_817',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      buffAllFriendly(ctx, ctx.player, 4 + b.attack, 2 + b.health, '圣洁庇护', (m) => hasKeyword(m, 'DIVINE_SHIELD'));
    },
  },
  BG35_912: { // 艾欧娜尔的眷顾 (2g)
    id: 'BG35_912',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const rawRaces = getMinionRaces(t, ctx.catalog);
      const races = rawRaces.includes('ALL')
        ? ctx.state.config.activeTribes
        : rawRaces.filter((r) => r !== 'NEUTRAL' && r !== 'ALL');
      const b = getSpellStatBonus(ctx.player);
      for (const r of races) {
        buffTavernPermanent(ctx.player, 3 + b.attack, 3 + b.health, r);
        buffTavernCurrent(ctx, ctx.player, 3 + b.attack, 3 + b.health, '艾欧娜尔的眷顾', r);
      }
    },
  },
  BG28_825: { // 防御者的仪式 (2g)
    id: 'BG28_825',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 7, 7, '防御者的仪式', ['TAUNT']);
    },
  },
  BG28_888: { // 乱放的茶具 (2g)
    id: 'BG28_888',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      const seen = new Set<string>();
      for (const m of ctx.player.board) {
        const race = getMinionRaces(m, ctx.catalog).find((r) => r !== 'NEUTRAL' && !seen.has(r));
        if (race) {
          seen.add(race);
          addPermBuff(ctx, m, 3 + b.attack, 3 + b.health, '乱放的茶具');
        }
      }
    },
  },
  BG36_884: { // 武器锻造 (2g)
    id: 'BG36_884',
    onCast: (ctx) => {
      for (let i = 0; i < 3; i++) ctx.addSpellToHand(ctx.player, 'EBG_Spell_014');
    },
  },
  BG28_845: { // 自然祝福 (2g)
    id: 'BG28_845',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const races = getMinionRaces(t, ctx.catalog).filter((r) => r !== 'NEUTRAL');
      const b = getSpellStatBonus(ctx.player);
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '自然祝福', (m) =>
        getMinionRaces(m, ctx.catalog).some((r) => races.includes(r)),
      );
    },
  },
  BG36_880: { // 理性癫狂 (3g)
    id: 'BG36_880',
    needsTarget: 'friendly_demon',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      ctx.consumeTavernMinion(ctx.player, t, 'random', true, '理性癫狂');
      ctx.consumeTavernMinion(ctx.player, t, 'random', true, '理性癫狂');
    },
  },
  BG31_819: { // 寒热骤变 (4g)
    id: 'BG31_819',
    onCast: (ctx) => {
      ctx.addMinionToHand(ctx.player, 'BG31_816', false);
      ctx.addMinionToHand(ctx.player, 'BG31_818', false);
    },
  },

  // === TIER 5 ===
  BG37_890: { // 水之祈咒 (1g)
    id: 'BG37_890',
    isElementalInvocation: true,
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const isEl = hasTribe(t, 'ELEMENTAL', ctx.catalog);
      buffWithSpellBonus(ctx, t, 6, 6, '水之祈咒', undefined, isEl ? 'DIVINE_SHIELD' : undefined);
    },
  },
  BG28_849: { // 顶尖好酒 (2g) - 刷新酒馆，使其中的卡牌变为酒馆法术牌（数量=当前酒馆随从位+1，T5=6，T6=7）
    id: 'BG28_849',
    onCast: (ctx) => {
      returnShopToPools(ctx.state, ctx.player, false);
      ctx.player.shopFrozen = false;
      ctx.player.shop = [];
      const spellSlots = Math.min(7, (TAVERN_MINION_SLOTS[ctx.player.tavernTier] ?? 4) + 1);
      const spells = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      for (let i = 0; i < spellSlots; i++) {
        const sp = pickRandom(ctx.rng, spells);
        if (sp) {
          ctx.player.shop.push({
            uid: ctx.nextUid('os'),
            kind: 'SPELL',
            cardId: sp.id,
            cost: sp.cost,
            frozen: false,
          });
        }
      }
      ctx.player.turnCounters.refreshes += 1;
      for (const ally of ctx.player.board.slice()) {
        ctx.registry.minions[ally.cardId]?.onRefresh?.(ctx, ally);
      }
      ctx.registry.heroes[getEffectiveHeroId(ctx.player)]?.onRefresh?.(ctx);
      ctx.log(`顶尖好酒刷新了 ${ctx.player.shop.length} 张酒馆法术牌`);
    },
  },
  BG36_303: { // 腐蚀的铸币 (2g)
    id: 'BG36_303',
    onCast: (ctx) => { ctx.player.gold += 2; },
  },
  BG34_990: { // 黄金狂潮 (2g)
    id: 'BG34_990',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      for (const m of ctx.player.board) {
        const g = m.isGolden ? 3 : 0;
        addPermBuff(ctx, m, 3 + g + b.attack, 3 + g + b.health, '黄金狂潮');
      }
    },
  },
  BG34_889: { // 诺兹多姆的子嗣 (2g)
    id: 'BG34_889',
    onCast: (ctx) => { ctx.player.persistentData.nextCombatDoubleLeftmostAtk = true; },
  },
  BG31_886: { // 森林秘宝 (2g)
    id: 'BG31_886',
    onCast: (ctx) => {
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '森林秘宝',
        options: [
          { id: 'fb_single', kind: 'CUSTOM', label: '单个随从 +12/+12', description: '随机使一个友方随从获得+6/+6，触发两次。' },
          { id: 'fb_board', kind: 'CUSTOM', label: '全体随从 +2/+2', description: '使你的所有随从获得+2/+2。' },
        ],
        effectKey: 'BG31_886_CHOOSE',
      });
    },
  },
  BG37_894: { // 号令元素 (3g)
    id: 'BG37_894',
    onCast: (ctx) => {
      for (const id of ['BG37_891', 'BG37_892', 'BG37_893', 'BG37_890']) {
        ctx.addSpellToHand(ctx.player, id);
      }
      void pickElementalInvocationId;
    },
  },
  BG28_500: { // 护甲储备 (3g)
    id: 'BG28_500',
    onCast: (ctx) => { ctx.player.armor = 5; },
  },
  BG28_GIL_836: { // 猎头招聘 (3g)
    id: 'BG28_GIL_836',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3, (d) => d.mechanics.includes('BATTLECRY'));
      if (opts.length) ctx.enqueueChoice(ctx.player, { kind: 'DISCOVER_MINION', title: '猎头招聘：发现战吼随从', options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
    },
  },
  BG28_573: { // 优势压制 (3g)
    id: 'BG28_573',
    onCast: (ctx) => { ctx.player.persistentData.nextCombatUpperHand = true; },
  },
  BG28_882: { // 预订遗体 (3g)
    id: 'BG28_882',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3, (d) => d.mechanics.includes('DEATHRATTLE'));
      if (opts.length) ctx.enqueueChoice(ctx.player, { kind: 'DISCOVER_MINION', title: '预订遗体：发现亡语随从', options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
    },
  },
  BG28_607: { // 腐化糕点 (4g)
    id: 'BG28_607',
    needsTarget: 'friendly_demon',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      ctx.consumeTavernMinion(ctx.player, t, 'random', false, '腐化糕点');
      ctx.consumeTavernMinion(ctx.player, t, 'random', false, '腐化糕点');
      ctx.consumeTavernMinion(ctx.player, t, 'random', false, '腐化糕点');
    },
  },
  EBG_Spell_032: { // 祈请吞噬者 (4g)
    id: 'EBG_Spell_032',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const st = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const idx = ctx.player.board.indexOf(t);
      if (idx >= 0) ctx.player.board.splice(idx, 1);
      ctx.player.gold += 1;
      const recipient = pickRandom(ctx.rng, ctx.player.board);
      if (recipient) addPermBuff(ctx, recipient, st.attack, st.maxHealth, '祈请吞噬者');
      ctx.log(`祈请吞噬者出售了 ${getMinionName(t, ctx.catalog)} 并传递了属性`);
    },
  },
  BG28_830: { // 点金之触 (5g)
    id: 'BG28_830',
    onCast: (ctx) => {
      const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden);
      const pick = pickRandom(ctx.rng, mOffers);
      if (!pick || !pick.minion) return;
      const def = ctx.catalog.minionById[pick.cardId];
      if (!def) return;
      pick.minion.isGolden = true;
      pick.minion.baseAttack = def.goldenAttack;
      pick.minion.baseHealth = def.goldenHealth;
      if (pick.cardId !== 'BG32_236') {
        pick.minion.grantsTripleReward = true;
      }
      ctx.log(`点金之触使酒馆中的 ${def.name} 变为金色！`);
    },
  },

  // === TIER 6 ===
  BG28_838: { // 完美形象 (1g)
    id: 'BG28_838',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      t.baseAttack = 20;
      t.baseHealth = 20;
      // Preserve permanent keywords and magnetic enchantments; only reset stat modifiers
      t.permanentEnchantments = t.permanentEnchantments
        .filter((e) => (e.keywords && e.keywords.length > 0) || e.sourceName.includes('磁力'))
        .map((e) => ({ ...e, attack: 0, health: 0 }));
    },
  },
  BG28_169: { // 艾泽里特强化 (4g)
    id: 'BG28_169',
    onCast: (ctx) => {
      const b = getSpellStatBonus(ctx.player);
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '艾泽里特强化');
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '艾泽里特强化');
    },
  },
  EBG_Spell_017: { // 大地母亲之眼 (5g) - 点金4本及以下友方随从（含时空扭曲随从及衍生物），发动牌可再次发动
    id: 'EBG_Spell_017',
    needsTarget: 'friendly_non_golden_le4',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t || t.isGolden) return;
      if (getMinionTechLevel(t, ctx.catalog) > 4) return;
      const def = ctx.catalog.minionById[t.cardId] ?? ctx.catalog.timewarpedMinionById[t.cardId];
      t.isGolden = true;
      t.baseAttack = def ? (def.goldenAttack ?? (def.attack ?? t.baseAttack) * 2) : t.baseAttack * 2;
      t.baseHealth = def ? (def.goldenHealth ?? (def.health ?? t.baseHealth) * 2) : t.baseHealth * 2;
      t.customData.activatedThisTurn = false;
    },
  },

  // === BLOOD GEMS (Non-Tavern Spells; still trigger onTargetedBySpell per Q4) ===
  BG20_GEM: { // 鲜血宝石
    id: 'BG20_GEM',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) ctx.applyBloodGem(ctx.player, t, 1, { sourceName: '鲜血宝石' });
    },
  },
  BG20_GEM_Taunt: { // 鲜血宝石（对野猪人附加嘲讽）
    id: 'BG20_GEM_Taunt',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) ctx.applyBloodGem(ctx.player, t, 1, { keyword: 'TAUNT', sourceName: '鲜血宝石（嘲讽）' });
    },
  },
  BG20_GEM_Reborn: { // 鲜血宝石（对野猪人附加复生）
    id: 'BG20_GEM_Reborn',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) ctx.applyBloodGem(ctx.player, t, 1, { keyword: 'REBORN', sourceName: '鲜血宝石（复生）' });
    },
  },
  BG20_GEM_DivineShield: { // 鲜血宝石（对野猪人附加圣盾）
    id: 'BG20_GEM_DivineShield',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) ctx.applyBloodGem(ctx.player, t, 1, { keyword: 'DIVINE_SHIELD', sourceName: '鲜血宝石（圣盾）' });
    },
  },

  // === PATCH 37.2 REMAINING SOLO TAVERN SPELLS & TIER 3 DARKMOON PRIZES ===
  BGS_Treasures_011: { // 重新训练 (等级3暗月奖品：发现一个新的英雄技能)
    id: 'BGS_Treasures_011',
    onCast: (ctx) => {
      const otherHeroes = ctx.catalog.heroes.filter(
        (h) =>
          h.heroPowerName &&
          isHeroLegalForMidgameDiscover(h.id, ctx.state.activeTribes, ctx.state.turn, {
            currentHeroId: ctx.player.heroId,
            effectiveHeroId: getEffectiveHeroId(ctx.player),
            secondHeroPowerId: ctx.player.secondHeroPowerId,
            hasPilferedLamps: ctx.player.persistentData.denathriusRewardId === 'BG24_Reward_350',
          }),
      );
      const picks = sampleWithoutReplacement(ctx.rng, otherHeroes, 3);
      if (picks.length === 0) return;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_HERO_POWER',
        title: '重新训练：发现一个新的英雄技能',
        sourceCardId: 'BGS_Treasures_011',
        sourceName: '重新训练',
        options: picks.map((h, i) => ({
          id: `hp_${i}`,
          kind: 'HERO_POWER' as const,
          heroId: h.id,
          cardId: h.heroPowerId || h.id,
          label: `${h.name}：${h.heroPowerName}`,
          description: h.heroPowerText,
          cost: h.heroPowerCost,
        })),
        effectKey: 'EBG_Spell_037_HERO_POWER',
      });
    },
  },
  BGS_Treasures_015: { // 圣光在售 (等级3暗月奖品：使一个友方随从获得+10攻击力和圣盾)
    id: 'BGS_Treasures_015',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      addPermBuff(ctx, t, 10, 0, '圣光在售', ['DIVINE_SHIELD']);
      ctx.log(`圣光在售：${getMinionName(t, ctx.catalog)} 获得 +10 攻击力和圣盾`);
    },
  },
  BGS_Treasures_019: { // 香蕉满手 (等级3暗月奖品：用香蕉果盘填满你的手牌)
    id: 'BGS_Treasures_019',
    onCast: (ctx) => {
      let added = 0;
      while (ctx.player.hand.length < MAX_HAND_SIZE) {
        if (!ctx.addSpellToHand(ctx.player, 'BG28_897')) break;
        added += 1;
      }
      ctx.log(`香蕉满手：获取了 ${added} 张香蕉果盘`);
    },
  },
  BGS_Treasures_020: { // 顶级优选 (等级3暗月奖品：发现一个高一级的随从（最高等级7）)
    id: 'BGS_Treasures_020',
    onCast: (ctx) => {
      const targetTier = Math.min(7, ctx.player.tavernTier + 1);
      if (targetTier >= 7) {
        const legalT7 = ctx.catalog.tier7Minions.filter(
          (m) => m.races.length === 0 || m.races.includes('ALL') || m.races.some((r) => ctx.state.activeTribes.includes(r)),
        );
        const pool = legalT7.length > 0 ? legalT7 : ctx.catalog.tier7Minions;
        const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picks.length === 0) return;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '顶级优选：发现一个等级 7 的随从',
          sourceCardId: 'BGS_Treasures_020',
          sourceName: '顶级优选',
          options: picks.map((m, i) => ({
            id: `t7_${i}`,
            kind: 'MINION' as const,
            cardId: m.id,
            label: m.name,
            description: m.text,
            techLevel: 7,
            attack: m.attack,
            health: m.health,
          })),
          effectKey: 'DISCOVER_MINION_RAW',
        });
        return;
      }
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, targetTier, 3, undefined, targetTier);
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: `顶级优选：发现一个等级 ${targetTier} 的随从`,
          sourceCardId: 'BGS_Treasures_020',
          sourceName: '顶级优选',
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
    },
  },
  BGS_Treasures_030: { // 布莱恩的好戏 (暗月奖品：本回合战吼触发额外一次)
    id: 'BGS_Treasures_030',
    onCast: (ctx) => {
      ctx.player.turnCounters.bonusBattlecryThisTurn =
        Number(ctx.player.turnCounters.bonusBattlecryThisTurn ?? 0) + 1;
      ctx.log('布莱恩的好戏：本回合你的战吼将额外触发一次！');
    },
  },
  BGS_Treasures_034: { // 回头客 (等级3暗月奖品：将一个非金色友方随从移回你的手牌，并使其获得+6/+6)
    id: 'BGS_Treasures_034',
    needsTarget: 'friendly_non_golden_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t || t.isGolden) return;
      const idx = ctx.player.board.indexOf(t);
      if (idx < 0) return;
      ctx.player.board.splice(idx, 1);
      addPermBuff(ctx, t, 6, 6, '回头客');
      ctx.addCardToHand(
        ctx.player,
        {
          uid: ctx.nextUid('hm'),
          kind: 'MINION',
          cardId: t.cardId,
          cost: 0,
          minion: t,
        },
        { allowOverflow: true },
      );
      ctx.checkAndResolveTriple(ctx.player, t.cardId);
      ctx.log(`回头客：将 ${getMinionName(t, ctx.catalog)} 移回手牌并使其获得 +6/+6`);
    },
  },
  BGS_Treasures_037: { // 金光闪闪 (等级3暗月奖品：随机使酒馆中的一个随从变为金色)
    id: 'BGS_Treasures_037',
    onCast: (ctx) => {
      const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden);
      const pick = pickRandom(ctx.rng, mOffers);
      if (!pick || !pick.minion) return;
      const def = ctx.catalog.minionById[pick.cardId];
      if (!def) return;
      pick.minion.isGolden = true;
      pick.minion.baseAttack = def.goldenAttack;
      pick.minion.baseHealth = def.goldenHealth;
      if (pick.cardId !== 'BG32_236') {
        pick.minion.grantsTripleReward = true;
      }
      ctx.log(`金光闪闪：酒馆中的 ${def.name} 变为金色！`);
    },
  },
  BGS_Treasures_039: { // 夺心护目镜 (等级3暗月奖品：偷取酒馆中的所有卡牌，然后刷新酒馆)
    id: 'BGS_Treasures_039',
    onCast: (ctx) => {
      const offers = ctx.player.shop.splice(0);
      let stolen = 0;
      for (const offer of offers) {
        if (ctx.player.hand.length >= MAX_HAND_SIZE) {
          if (offer.kind === 'MINION') returnMinionToPool(ctx.state, offer.cardId, 1);
          continue;
        }
        if (offer.kind === 'MINION' && offer.minion) {
          ctx.addCardToHand(ctx.player, {
            uid: ctx.nextUid('hm'),
            kind: 'MINION',
            cardId: offer.cardId,
            cost: 0,
            minion: offer.minion,
          });
          if (!offer.minion.isGolden && offer.cardId !== 'BG25_HERO_100pt') {
            ctx.checkAndResolveTriple(ctx.player, offer.cardId);
          }
          stolen += 1;
        } else if (offer.kind === 'SPELL') {
          if (ctx.addSpellToHand(ctx.player, offer.cardId)) stolen += 1;
        }
      }
      ctx.refreshShopInternal(ctx.player, true);
      ctx.log(`夺心护目镜：偷取了酒馆中 ${stolen} 张卡牌并刷新了酒馆`);
    },
  },
  BGS_Treasures_104: { // 底价销售 (等级3暗月奖品：在本回合中，酒馆法术消耗的铸币减少（1）枚)
    id: 'BGS_Treasures_104',
    onCast: (ctx) => {
      ctx.player.turnCounters.spellCostDiscountThisTurn =
        (ctx.player.turnCounters.spellCostDiscountThisTurn ?? 0) + 1;
      ctx.log('底价销售：本回合酒馆法术消耗的铸币减少（1）枚');
    },
  },

  // === TIER 1 DARKMOON PRIZES ===
  BGS_Treasures_001: { // 压袋零钱: 获取2张酒馆币
    id: 'BGS_Treasures_001',
    onCast: (ctx) => {
      ctx.addSpellToHand(ctx.player, 'BG28_810');
      ctx.addSpellToHand(ctx.player, 'BG28_810');
    },
  },
  BGS_Treasures_004: { // 抽卡赠礼: 发现一个等级1的随从
    id: 'BGS_Treasures_004',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 1, 3, undefined, 1);
      if (opts.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '抽卡赠礼：发现一个等级 1 的随从',
          sourceCardId: 'BGS_Treasures_004',
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
    },
  },
  BGS_Treasures_013: { // 珍藏好酒: 使酒馆中的随从在本局对战中获得+1/+1
    id: 'BGS_Treasures_013',
    onCast: (ctx) => {
      buffTavernPermanent(ctx.player, 1, 1);
      buffTavernCurrent(ctx, ctx.player, 1, 1, '珍藏好酒');
    },
  },
  BGS_Treasures_029: { // 摇起来吧: 在本局对战的剩余时间内，在每个回合开始时获得1次免费的刷新
    id: 'BGS_Treasures_029',
    onCast: (ctx) => {
      ctx.player.persistentData.perTurnFreeRefreshes = Number(ctx.player.persistentData.perTurnFreeRefreshes ?? 0) + 1;
      ctx.log('摇起来吧：此后每回合开始获得 1 次免费刷新');
    },
  },
  BGS_Treasures_033: { // 物色新人: 在本局对战中，酒馆额外提供一个具有+2/+2的随从
    id: 'BGS_Treasures_033',
    onCast: (ctx) => {
      ctx.player.persistentData.extraShopSlots = Number(ctx.player.persistentData.extraShopSlots ?? 0) + 1;
      const pool = ctx.catalog.minions.filter((m) => m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes));
      const def = pickRandom(ctx.rng, pool);
      if (def) {
        const m = ctx.createMinion(def.id, false);
        addPermBuff(ctx, m, 2, 2, '物色新人');
        ctx.player.shop.push({
          uid: ctx.nextUid('om'),
          kind: 'MINION',
          cardId: def.id,
          cost: 3,
          frozen: false,
          minion: m,
        });
      }
      ctx.log('物色新人：本局酒馆随从格 +1，并立即补充一个 +2/+2 的随从');
    },
  },
  BGS_Treasures_040: { // 一串香蕉: 获取2张香蕉果盘
    id: 'BGS_Treasures_040',
    onCast: (ctx) => {
      ctx.addSpellToHand(ctx.player, 'BG28_897');
      ctx.addSpellToHand(ctx.player, 'BG28_897');
    },
  },
  BGS_Treasures_100: { // 摊开的秘典: 随机获取一张消耗为（2）或以上的酒馆法术牌
    id: 'BGS_Treasures_100',
    onCast: (ctx) => {
      const cands = ctx.catalog.tavernSpells.filter((s) => s.cost >= 2 && s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
      const pick = pickRandom(ctx.rng, cands.length > 0 ? cands : ctx.catalog.tavernSpells.filter((s) => s.cost >= 2 && isSpellLegalForLobby(s.id, ctx.state.activeTribes)));
      if (pick) ctx.addSpellToHand(ctx.player, pick.id);
    },
  },
  BGS_Treasures_110: { // 化作结晶: 在本局对战中，你的酒馆法术使随从额外获得+1/+1
    id: 'BGS_Treasures_110',
    onCast: (ctx) => {
      ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + 1;
      ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + 1;
    },
  },

  // === TIER 2 DARKMOON PRIZES ===
  BGS_Treasures_006: { // 酒馆异变: 将酒馆中的所有牌替换为高一级的牌
    id: 'BGS_Treasures_006',
    onCast: (ctx) => {
      const nextOffers: typeof ctx.player.shop = [];
      for (const offer of ctx.player.shop) {
        if (offer.kind === 'MINION' && offer.minion) {
          const curTier = getMinionTechLevel(offer.minion, ctx.catalog);
          const targetTier = Math.min(6, curTier + 1);
          const pool = ctx.catalog.minions.filter((m) => m.techLevel === targetTier && isMinionLegalForLobby(m, ctx.state.activeTribes));
          const def = pickRandom(ctx.rng, pool);
          if (def) {
            returnMinionToPool(ctx.state, offer.cardId, 1);
            nextOffers.push({
              uid: ctx.nextUid('om'),
              kind: 'MINION',
              cardId: def.id,
              cost: 3,
              frozen: offer.frozen,
              minion: ctx.createMinion(def.id, false),
            });
            continue;
          }
        } else if (offer.kind === 'SPELL') {
          const curSp = ctx.catalog.spellById[offer.cardId];
          const targetTier = Math.min(6, (curSp?.techLevel ?? 1) + 1);
          const pool = ctx.catalog.tavernSpells.filter(
            (s) => s.techLevel === targetTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
          );
          const sp = pickRandom(ctx.rng, pool);
          if (sp) {
            nextOffers.push({
              uid: ctx.nextUid('os'),
              kind: 'SPELL',
              cardId: sp.id,
              cost: sp.cost,
              frozen: offer.frozen,
            });
            continue;
          }
        }
        nextOffers.push(offer);
      }
      ctx.player.shop = nextOffers;
      ctx.log('酒馆异变：已将酒馆中的所有牌替换为高一级的牌');
    },
  },
  BGS_Treasures_009: { // 格鲁尔的威力: 使一个友方随从获得“在你的回合结束时，获得+4/+4。”
    id: 'BGS_Treasures_009',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (t) t.customData.gruulMightStacks = Number(t.customData.gruulMightStacks ?? 0) + 1;
    },
  },
  BGS_Treasures_010: { // 时光飞贼: 从你上一个对手的战队中发现一个随从
    id: 'BGS_Treasures_010',
    onCast: (ctx) => {
      const lastId = ctx.player.lastOpponentId;
      const opp = lastId && lastId !== '__GHOST__' ? ctx.state.players.find((p) => p.id === lastId) : undefined;
      const oppPool = opp && opp.board.length > 0 ? opp.board : [];
      const picks = sampleWithoutReplacement(ctx.rng, oppPool, Math.min(3, oppPool.length));
      if (picks.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '时光飞贼：从上一个对手的战队中发现一个随从',
          sourceCardId: 'BGS_Treasures_010',
          options: picks.map((m, idx) => ({
            id: `tt_${idx}_${m.cardId}`,
            kind: 'MINION' as const,
            cardId: m.cardId,
            label: getMinionName(m, ctx.catalog),
            description: ctx.catalog.minionById[m.cardId]?.text ?? '',
          })),
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      } else {
        const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3);
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '时光飞贼：发现一个随从',
            sourceCardId: 'BGS_Treasures_010',
            options: opts,
            effectKey: 'DISCOVER_MINION_KEEP',
          });
        }
      }
    },
  },
  BGS_Treasures_012: { // 免费酬宾: 发现一张你当前等级的随从牌
    id: 'BGS_Treasures_012',
    onCast: (ctx) => {
      const tier = ctx.player.tavernTier;
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
      if (opts.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: `免费酬宾：发现一个等级 ${tier} 的随从`,
          sourceCardId: 'BGS_Treasures_012',
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
    },
  },
  BGS_Treasures_014: { // 无穷铸币: 获得1枚铸币。在回合结束时，将本牌移回你的手牌
    id: 'BGS_Treasures_014',
    onCast: (ctx) => {
      ctx.player.gold += 1;
      ctx.player.persistentData.infiniteCoinReturns = Number(ctx.player.persistentData.infiniteCoinReturns ?? 0) + 1;
    },
  },
  BGS_Treasures_018: { // 笼中之鼠: 使一个随从获得+2攻击力，然后使其攻击力翻倍
    id: 'BGS_Treasures_018',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      addPermBuff(ctx, t, 2, 0, '笼中之鼠');
      const cur = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      if (cur.attack > 0) addPermBuff(ctx, t, cur.attack, 0, '笼中之鼠（翻倍）');
    },
  },
  BGS_Treasures_026: { // 护馆保镖: 使一个友方随从获得嘲讽，然后使其生命值翻倍
    id: 'BGS_Treasures_026',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const cur = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      addPermBuff(ctx, t, 0, Math.max(0, cur.maxHealth), '护馆保镖', ['TAUNT']);
    },
  },
  BGS_Treasures_101: { // 魔皇草花枝: 发现一张你当前等级的酒馆法术牌
    id: 'BGS_Treasures_101',
    onCast: (ctx) => {
      const tier = ctx.player.tavernTier;
      const opts = buildDiscoverSpellOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
      const fallback = opts.length > 0 ? opts : buildDiscoverSpellOptions(ctx.state, ctx.catalog, tier, 3);
      if (fallback.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_SPELL',
          title: `魔皇草花枝：发现一张等级 ${tier} 的酒馆法术牌`,
          sourceCardId: 'BGS_Treasures_101',
          options: fallback,
          effectKey: 'DISCOVER_SPELL_KEEP',
        });
      }
    },
  },

  // === TIER 4 DARKMOON PRIZES ===
  BGS_Treasures_016: { // 提高身价: 使一个友方随从变为金色，并将其移回你的手牌
    id: 'BGS_Treasures_016',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const idx = ctx.player.board.findIndex((m) => m.uid === targetUid);
      if (idx < 0) return;
      const [m] = ctx.player.board.splice(idx, 1);
      if (!m.isGolden) {
        const def = ctx.catalog.minionById[m.cardId] ?? ctx.catalog.timewarpedMinionById[m.cardId] ?? ctx.catalog.tier7ById[m.cardId];
        m.isGolden = true;
        m.baseAttack = def ? (def.goldenAttack ?? (def.attack ?? m.baseAttack) * 2) : m.baseAttack * 2;
        m.baseHealth = def ? (def.goldenHealth ?? (def.health ?? m.baseHealth) * 2) : m.baseHealth * 2;
      }
      ctx.player.hand.push({
        uid: ctx.nextUid('hm'),
        kind: 'MINION',
        cardId: m.cardId,
        cost: 0,
        minion: m,
      });
      ctx.log(`提高身价：${getMinionName(m, ctx.catalog)} 变为金色并移回手牌`);
    },
  },
  BGS_Treasures_022: { // 亲友折扣: 在本局对战中，酒馆中随从的铸币消耗为（2）枚
    id: 'BGS_Treasures_022',
    onCast: (ctx) => {
      ctx.player.persistentData.friendsFamilyDiscount = true;
      ctx.log('亲友折扣：本局对战中酒馆随从消耗变为 2 枚铸币');
    },
  },
  BGS_Treasures_023: { // 酒水免单: 获得5次免费的刷新。在每个回合开始时，再获得5次
    id: 'BGS_Treasures_023',
    onCast: (ctx) => {
      ctx.player.turnCounters.nextRefreshFreeCount += 5;
      ctx.player.persistentData.perTurnFreeRefreshes = Number(ctx.player.persistentData.perTurnFreeRefreshes ?? 0) + 5;
      ctx.log('酒水免单：获得 5 次免费刷新，且此后每回合开始再获得 5 次');
    },
  },
  BGS_Treasures_025: { // 再来一轮: 获得12枚铸币
    id: 'BGS_Treasures_025',
    onCast: (ctx) => {
      ctx.player.gold += 12;
    },
  },
  BGS_Treasures_028: { // 爱宠福利: 使一个友方随从获得圣盾，风怒以及+15/+15
    id: 'BGS_Treasures_028',
    needsTarget: 'friendly_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (t) addPermBuff(ctx, t, 15, 15, '爱宠福利', ['DIVINE_SHIELD', 'WINDFURY']);
    },
  },
  BGS_Treasures_032: { // 超级赢家: 从之前每个等级的奖励选项中发现一个暗月奖品
    id: 'BGS_Treasures_032',
    onCast: (ctx) => {
      enqueueDarkmoonPrizeChoice(ctx, 1);
      enqueueDarkmoonPrizeChoice(ctx, 2);
      enqueueDarkmoonPrizeChoice(ctx, 3);
    },
  },
  BGS_Treasures_106: { // 精美金杯: 用随机的酒馆法术填满你的手牌
    id: 'BGS_Treasures_106',
    onCast: (ctx) => {
      const pool = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      let added = 0;
      while (ctx.player.hand.length < MAX_HAND_SIZE) {
        const sp = pickRandom(ctx.rng, pool);
        if (!sp || !ctx.addSpellToHand(ctx.player, sp.id)) break;
        added += 1;
      }
      ctx.log(`精美金杯：获取了 ${added} 张随机酒馆法术`);
    },
  },
  TB_BaconShop_HERO_90_TicketReward: { // 希拉斯·暗月：集齐3张暗月奖券后置入手牌的0费奖励法术
    id: 'TB_BaconShop_HERO_90_TicketReward',
    onCast: (ctx) => {
      const tier = ctx.player.tavernTier;
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
      if (opts.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: `暗月奖券：发现一个等级 ${tier} 的随从`,
          sourceCardId: 'TB_BaconShop_HERO_90_TicketReward',
          sourceName: '暗月奖券',
          options: opts,
          effectKey: 'extra_hero_discover_to_hand',
        });
      }
    },
  },
  BG34_330: { // 搜寻时光 (发现一张当前等级随从，锁定1回合)
    id: 'BG34_330',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3, undefined, ctx.player.tavernTier);
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: `搜寻时光：发现一个等级 ${ctx.player.tavernTier} 的随从（锁定1回合）`,
          sourceCardId: 'BG34_330',
          sourceName: '搜寻时光',
          options: opts,
          effectKey: 'BG34_330_DISCOVER',
        });
      }
    },
  },
  BG37_900: { // 邪恶仪式 (使一个亡灵获得“亡语：召唤一个1/1的骷髅”)
    id: 'BG37_900',
    needsTarget: 'any_undead',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      t.customData.extraSkeletonDeathrattles = Number(t.customData.extraSkeletonDeathrattles ?? 0) + 1;
      ctx.log(`邪恶仪式赋予了 ${getMinionName(t, ctx.catalog)} 亡语：召唤一个1/1的骷髅`);
    },
  },
  BG28_698: { // 查抄宝石 (本牌对一个随从使用3张鲜血宝石，并使其偷取相邻随从的所有鲜血宝石——按当前鲜血宝石数值计算，不偷关键词)
    id: 'BG28_698',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const idx = ctx.player.board.indexOf(t);
      const neighbors = idx >= 0 ? [ctx.player.board[idx - 1], ctx.player.board[idx + 1]].filter(Boolean) : [];
      let stolenCount = 0;
      for (const n of neighbors) {
        const isGemEnch = (e: { sourceCardId?: string; sourceName: string }) =>
          e.sourceCardId === 'BG20_GEM' || e.sourceName.includes('鲜血宝石') || e.sourceName === '剃刀沼泽织藤者';
        n.permanentEnchantments = n.permanentEnchantments.filter((e) => !isGemEnch(e));
        const nGems = Number(n.customData.bloodGemsApplied ?? 0);
        if (nGems > 0) {
          stolenCount += nGems;
          n.customData.bloodGemsApplied = 0;
        }
      }
      if (stolenCount > 0) {
        // Per Q5: recalculate stolen Blood Gems at CURRENT Blood Gem stats (do not steal keywords!)
        const gemAtk = 1 + Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0);
        const gemHp = 1 + Number(ctx.player.persistentData.bloodGemBonusHp ?? 0);
        addPermBuff(ctx, t, gemAtk * stolenCount, gemHp * stolenCount, '查抄宝石（偷取）', undefined, 'BG20_GEM');
        t.customData.bloodGemsApplied = Number(t.customData.bloodGemsApplied ?? 0) + stolenCount;
      }
      ctx.applyBloodGem(ctx.player, t, 3, { sourceName: '查抄宝石' });
    },
  },
  BG34_888: { // 惊扰墓穴 (发现一个亡灵；如果你在本回合打出它，立即消灭它)
    id: 'BG34_888',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        ctx.player.tavernTier,
        3,
        (d) => d.races.includes('UNDEAD'),
      );
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '惊扰墓穴：发现一个亡灵（本回合打出会被消灭）',
          sourceCardId: 'BG34_888',
          sourceName: '惊扰墓穴',
          options: opts,
          effectKey: 'BG34_888_DISCOVER',
        });
      }
    },
  },
  BG37_901: { // 剧烈生长 (4本2费：选择一个随从，随机施放2个酒馆法术，可触发巴琳达并记录动画)
    id: 'BG37_901',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const isFriendly = ctx.player.board.some((m) => m.uid === t.uid);
      const targetName = getMinionName(t, ctx.catalog);
      // Patch 37.2: 剧烈生长不随机施放自身、祈请吞噬者(EBG_Spell_032)、完美形象(BG28_838)，且仅限本局卡池内法术
      const excluded = new Set(['BG37_901', 'EBG_Spell_032', 'BG28_838']);
      const pool = ctx.catalog.tavernSpells.filter((s) => {
        if (excluded.has(s.id) || s.techLevel > ctx.player.tavernTier) return false;
        if ((ctx.state.spellPoolMax[s.id] ?? 0) <= 0) return false;
        const sc = ctx.registry.spells[s.id];
        if (!sc?.needsTarget || sc.needsTarget === 'none') return false;
        if (isFriendly) {
          return sc.needsTarget === 'any_minion' || sc.needsTarget === 'friendly_minion' || sc.needsTarget === 'shop_or_friendly_minion';
        }
        return sc.needsTarget === 'any_minion' || sc.needsTarget === 'shop_minion' || sc.needsTarget === 'shop_or_friendly_minion';
      });
      const subRepeat = isFriendly ? getFriendlyTargetSpellMultiplier(ctx.player.board) : 1;
      for (let i = 0; i < 2; i++) {
        const sp = pickRandom(ctx.rng, pool);
        if (!sp) continue;
        if (typeof ctx.player.persistentData._pendingRandomCastSpells === 'string') {
          try {
            const arr = JSON.parse(ctx.player.persistentData._pendingRandomCastSpells) as Array<Record<string, unknown>>;
            arr.push({
              cardId: sp.id,
              name: sp.name,
              text: sp.text,
              cost: sp.cost,
              targetName,
              repeat: subRepeat,
            });
            ctx.player.persistentData._pendingRandomCastSpells = JSON.stringify(arr);
          } catch {
            // ignore malformed JSON
          }
        }
        ctx.log(`剧烈生长随机施放：${sp.name}${subRepeat > 1 ? `（×${subRepeat}）` : ''} → ${targetName}`);
        ctx.castSpellEffect(ctx.player, sp.id, t.uid, true);
      }
    },
  },
  BG35_149: { // 深水族群 (使一个随从获得+2/+2，使你的所有鱼人获得+2/+2)
    id: 'BG35_149',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (t) buffWithSpellBonus(ctx, t, 2, 2, '深水族群');
      const b = getSpellStatBonus(ctx.player);
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '深水族群', (m) => hasTribe(m, 'MURLOC', ctx.catalog));
    },
  },
  BG28_601: { // 克隆螺号 (随机获取一张鱼人牌及其复制)
    id: 'BG28_601',
    onCast: (ctx) => {
      const pool = ctx.catalog.minions.filter((m) => m.races.includes('MURLOC') && m.techLevel <= ctx.player.tavernTier);
      const pick = pickRandom(ctx.rng, pool);
      if (pick) {
        ctx.addMinionToHand(ctx.player, pick.id, false);
        ctx.addMinionToHand(ctx.player, pick.id, false);
      }
    },
  },
  EBG_Spell_037: { // 身份揭晓 (发现一个新的英雄技能)
    id: 'EBG_Spell_037',
    onCast: (ctx) => {
      const otherHeroes = ctx.catalog.heroes.filter(
        (h) =>
          h.heroPowerName &&
          isHeroLegalForMidgameDiscover(h.id, ctx.state.activeTribes, ctx.state.turn, {
            currentHeroId: ctx.player.heroId,
            effectiveHeroId: getEffectiveHeroId(ctx.player),
            secondHeroPowerId: ctx.player.secondHeroPowerId,
            hasPilferedLamps: ctx.player.persistentData.denathriusRewardId === 'BG24_Reward_350',
          }),
      );
      const picks = sampleWithoutReplacement(ctx.rng, otherHeroes, 3);
      if (picks.length === 0) return;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_HERO_POWER',
        title: '身份揭晓：发现一个新的英雄技能',
        sourceCardId: 'EBG_Spell_037',
        sourceName: '身份揭晓',
        options: picks.map((h, i) => ({
          id: `hp_${i}`,
          kind: 'HERO_POWER' as const,
          heroId: h.id,
          cardId: h.heroPowerId || h.id,
          label: `${h.name}：${h.heroPowerName}`,
          description: h.heroPowerText,
          cost: h.heroPowerCost,
        })),
        effectKey: 'EBG_Spell_037_HERO_POWER',
      });
    },
  },
  EBG_Spell_038: { // 哈缪尔遗失的法杖 (选择一个随从，刷新酒馆使其充满该种族的随从)
    id: 'EBG_Spell_038',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      const rawRaces = getMinionRaces(t, ctx.catalog);
      const races = rawRaces.includes('ALL')
        ? ctx.state.config.activeTribes
        : rawRaces.filter((r) => r !== 'NEUTRAL' && r !== 'ALL');
      const targetRace = rawRaces.includes('ALL') ? pickRandom(ctx.rng, races) : races[0];
      if (!targetRace) return;
      returnShopToPools(ctx.state, ctx.player, false);
      ctx.player.shopFrozen = false;
      ctx.player.shop = [];
      const slots = TAVERN_MINION_SLOTS[ctx.player.tavernTier] ?? 4;
      const pool = ctx.catalog.minions.filter(
        (m) =>
          m.techLevel <= ctx.player.tavernTier &&
          isMinionLegalForLobby(m, ctx.state.activeTribes) &&
          m.races.includes(targetRace),
      );
      for (let i = 0; i < slots; i++) {
        const def = pickRandom(ctx.rng, pool);
        if (!def) break;
        const m = ctx.createMinion(def.id, false);
        ctx.player.shop.push({
          uid: ctx.nextUid('om'),
          kind: 'MINION',
          cardId: def.id,
          cost: 3,
          frozen: false,
          minion: m,
        });
      }
      ctx.player.turnCounters.refreshes += 1;
      for (const ally of ctx.player.board.slice()) {
        ctx.registry.minions[ally.cardId]?.onRefresh?.(ctx, ally);
      }
      ctx.registry.heroes[getEffectiveHeroId(ctx.player)]?.onRefresh?.(ctx);
      ctx.log(`哈缪尔遗失的法杖刷新了 ${ctx.player.shop.length} 个随从`);
    },
  },
  BG37_311: { // 巨龙风暴 (使你的龙获得“在你的回合结束时，获得+2/+2。”)
    id: 'BG37_311',
    onCast: (ctx) => {
      let count = 0;
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'DRAGON', ctx.catalog)) {
          m.customData.dragonStormStacks = Number(m.customData.dragonStormStacks ?? 0) + 1;
          count += 1;
        }
      }
      ctx.log(`巨龙风暴：使 ${count} 条友方龙获得“回合结束时 +2/+2”`);
    },
  },
};

export function resolveSpellChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  _effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  const b = getSpellStatBonus(ctx.player);
  const optionId = option.id;
  if (effectKey === 'BG31_881_CHOOSE') {
    if (optionId === 'tm_now') {
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '时间管理');
    } else {
      ctx.player.persistentData.delayedTimeManagementStacks =
        Number(ctx.player.persistentData.delayedTimeManagementStacks ?? 0) + 2;
    }
    return true;
  }
  if (effectKey === 'BG31_886_CHOOSE') {
    if (optionId === 'fb_single') {
      const pick = pickRandom(ctx.rng, ctx.player.board);
      if (pick) {
        addPermBuff(ctx, pick, 6 + b.attack, 6 + b.health, '森林秘宝');
        addPermBuff(ctx, pick, 6 + b.attack, 6 + b.health, '森林秘宝');
      }
    } else {
      buffAllFriendly(ctx, ctx.player, 2 + b.attack, 2 + b.health, '森林秘宝');
    }
    return true;
  }
  if (effectKey === 'BG34_330_DISCOVER' && option.cardId) {
    if (allOptions) {
      for (const other of allOptions) {
        if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(ctx.state, other.cardId, 1);
        }
      }
    }
    ctx.addMinionToHand(ctx.player, option.cardId, false, { lockedTurns: 1, checkTriple: true });
    return true;
  }
  if (effectKey === 'BG34_888_DISCOVER' && option.cardId) {
    if (allOptions) {
      for (const other of allOptions) {
        if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(ctx.state, other.cardId, 1);
        }
      }
    }
    ctx.addMinionToHand(ctx.player, option.cardId, false, { dieOnPlayTurn: ctx.state.turn, checkTriple: true });
    return true;
  }
  if (effectKey === 'EBG_Spell_037_HERO_POWER' && option.heroId) {
    const newHero = ctx.catalog.heroById[option.heroId];
    if (newHero) {
      const newHeroScript = ctx.registry.heroes[newHero.id];
      // Keep player.heroId intact (preserve hero portrait/identity, e.g. Sir Finley / 5-drop swap) and only replace primary Hero Power!
      ctx.player.primaryHeroPowerHeroId = newHero.id;
      ctx.player.nguyenHeroId = null;
      ctx.player.heroPowerUsesLeft = newHeroScript?.usesPerTurn ?? 1;
      ctx.player.heroPowerUsedThisTurn = false;
      ctx.player.heroPowerCustomData = {};
      ctx.log(`获得新英雄技能：【${newHero.heroPowerName}】`);
      const SAFE_MIDGAME_INIT_HEROES = new Set([
        'BG20_HERO_102', // 萨鲁法尔大王
        'TB_BaconShop_HERO_01', // 艾德温·范克里夫
        'BG21_HERO_000', // 凯瑞尔·罗姆
        'TB_BaconShop_HERO_75', // 拉卡尼休
      ]);
      if (ctx.state.turn === 1 || SAFE_MIDGAME_INIT_HEROES.has(newHero.id)) {
        const prevTavAtk = ctx.player.tavernBuffAttack;
        const prevTavHp = ctx.player.tavernBuffHealth;
        newHeroScript?.onGameInit?.(ctx.player, ctx.catalog);
        const dAtk = ctx.player.tavernBuffAttack - prevTavAtk;
        const dHp = ctx.player.tavernBuffHealth - prevTavHp;
        if (dAtk > 0 || dHp > 0) {
          buffTavernCurrent(ctx, ctx.player, dAtk, dHp, newHero.heroPowerName);
        }
        if (ctx.state.turn === 1) newHeroScript?.onStartOfTurn?.(ctx);
      } else if (newHero.id === 'BG20_HERO_202') {
        // Swapping into 阮大师 (BG20_HERO_202) mid-game immediately triggers his 2-choice Hero Power selection!
        newHeroScript?.onStartOfTurn?.(ctx);
      }
      // Swapping into 双倍速 (BG34_HERO_002) immediately triples any existing pairs on board or in hand!
      if (newHero.id === 'BG34_HERO_002') {
        const candidateIds = new Set<string>();
        for (const m of ctx.player.board) if (!m.isGolden) candidateIds.add(m.cardId);
        for (const h of ctx.player.hand) if (h.kind === 'MINION' && h.minion && !h.minion.isGolden) candidateIds.add(h.cardId);
        for (const cid of candidateIds) ctx.checkAndResolveTriple(ctx.player, cid);
      }
      // Genn Greymane Turn-4 two-step discovery: enqueue Choice 2 AFTER Choice 1 so it never duplicates Choice 1
      if (_effectData?.triggerGennSecond) {
        const hpSpells = ctx.catalog.timewarpedMinor.filter(
          (c) =>
            c.kind === 'HERO_POWER_SPELL' &&
            c.secondHeroPowerId &&
            isTimewarpedCardLegalForLobby(
              c,
              ctx.state.activeTribes,
              false,
              newHero.heroPowerId,
              ctx.player.secondHeroPowerId,
              ctx.state.turn,
              ctx.player,
            ),
        );
        const picks = sampleWithoutReplacement(ctx.rng, hpSpells, Math.min(3, hpSpells.length));
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_HERO_POWER',
            title: '吉恩·格雷迈恩（2/2）：发现第二项新英雄技能',
            sourceCardId: 'BG35_HERO_001',
            options: picks.map((p) => ({
              id: p.secondHeroPowerId!,
              kind: 'HERO_POWER' as const,
              cardId: p.secondHeroPowerId!,
              label: p.secondHeroPowerName ?? p.name,
              description: p.text,
              cost: ctx.catalog.secondHeroPowerById[p.secondHeroPowerId!]?.cost,
            })),
            effectKey: 'extra_hero_grant_second_hp',
          });
        }
      }
    }
    return true;
  }
  return false;
}
