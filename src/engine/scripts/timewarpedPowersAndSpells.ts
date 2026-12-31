import { BONUS_KEYWORD_POOL } from '../constants';
import { getEffectiveHeroId, getMinionName, getMinionRaces, hasKeyword, hasTribe } from '../enchantments';
import { getLegalTier7Minions, isMinionLegalForLobby, returnMinionToPool, takeSpecificMinionFromPool } from '../pool';
import { applyTavernBuffsToMinion, buildDiscoverMinionOptions, buildDiscoverSpellOptions } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import {
  applyDarkGiftToMinion,
  attachDarkGiftsToOptions,
  enqueueDarkGiftChoice,
  enqueueDarkmoonPrizeT3Choice,
  isTimewarpedCardLegalForLobby,
} from '../timewarped';
import {
  addPermBuff,
  buffTavernCurrent,
  buffTavernPermanent,
  findAnyMinionByUid,
  findMinionByUid,
} from './helpers';
import type { SpellScript } from './registry';

const HP_SPELL_IDS = [
  'BG34_HeroPowerSpell_003',
  'BG37_HeroPowerSpell_003',
  'BG37_HeroPowerSpell_001',
  'BG34_HeroPowerSpell_005',
  'BG34_HeroPowerSpell_006',
  'BG34_HeroPowerSpell_015',
  'BG37_HeroPowerSpell_004',
  'BG34_HeroPowerSpell_008',
  'BG37_HeroPowerSpell_000',
  'BG34_HeroPowerSpell_017',
  'BG34_HeroPowerSpell_009',
  'BG34_HeroPowerSpell_012',
  'BG37_HeroPowerSpell_005',
  'BG34_HeroPowerSpell_010',
];

/**
 * All 14 Second Hero Power Spells + All 26 Solo Timewarped Spells (10 Minor + 16 Major)
 */
export const TIMEWARPED_SPELL_SCRIPTS: Record<string, SpellScript> = {
  // === 14 Second Hero Power Spells (Cast on Purchase inside buyTimewarpOffer, also safe if cast from hand) ===
  ...Object.fromEntries(
    HP_SPELL_IDS.map((id) => [
      id,
      {
        id,
        onCast: (ctx) => {
          const def = ctx.catalog.timewarpedById[id];
          if (def?.secondHeroPowerId) {
            ctx.player.secondHeroPowerId = def.secondHeroPowerId;
            ctx.player.secondHeroPowerUsedThisTurn = false;
            ctx.player.secondHeroPowerUsesLeft = 1;
            ctx.player.secondHeroPowerCustomData = {};
          }
        },
      } satisfies SpellScript,
    ]),
  ),

  // === 10 MINOR TIMEWARPED SPELLS ===
  BG34_Treasure_301: { // 时空扭曲豆茎: 发现一张来自大型时空扭曲的消耗为（1）的卡牌，锁入你的手牌1个回合
    id: 'BG34_Treasure_301',
    onCast: (ctx) => {
      const effHeroId = getEffectiveHeroId(ctx.player);
      const curHpId = ctx.catalog.heroById[effHeroId]?.heroPowerId ?? null;
      const pool = ctx.catalog.timewarpedMajor.filter(
        (c) =>
          c.cost === 1 &&
          isTimewarpedCardLegalForLobby(
            c,
            ctx.state.activeTribes,
            Boolean(ctx.player.secondHeroPowerId),
            curHpId,
            ctx.player.secondHeroPowerId,
            ctx.state.turn,
            ctx.player,
          ),
      );
      const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
      if (picks.length === 0) return;
      ctx.enqueueChoice(ctx.player, {
        kind: 'TIMEWARP_DISCOVER',
        title: '时空扭曲豆茎：发现一张大时空 1 费卡（锁定1回合）',
        sourceCardId: 'BG34_Treasure_301',
        sourceName: '时空扭曲豆茎',
        options: picks.map((c, i) => ({
          id: `tw_${i}`,
          kind: c.kind === 'MINION' ? 'MINION' : 'SPELL',
          cardId: c.id,
          label: c.name,
          description: c.text,
          techLevel: c.techLevel,
          attack: c.attack,
          health: c.health,
          cost: c.cost,
        })),
        effectKey: 'TW_DISCOVER_CARD',
        effectData: { lockedTurns: 1 },
      });
    },
  },
  BG34_Treasure_606: { // 时空扭曲超级赢家: 发现一个等级3暗月奖品。每3回合重复一次
    id: 'BG34_Treasure_606',
    onCast: (ctx) => {
      enqueueDarkmoonPrizeT3Choice(ctx);
      ctx.player.persistentData.superWinnerCountdown = 3;
    },
  },
  BG34_Treasure_900: { // 时空扭曲酒馆异变: 获取一张酒馆异变。每回合开始时重复一次
    id: 'BG34_Treasure_900',
    onCast: (ctx) => {
      ctx.player.persistentData.twEvolveEachTurn = Number(ctx.player.persistentData.twEvolveEachTurn ?? 0) + 1;
      // Grant immediate Tavern Evolve spell effect: evolve all shop minions +1 tier
      for (const offer of ctx.player.shop) {
        if (offer.kind === 'MINION' && offer.minion) {
          const curTier = ctx.catalog.minionById[offer.cardId]?.techLevel ?? 1;
          const nextTier = Math.min(6, curTier + 1);
          const pick = pickRandom(
            ctx.rng,
            ctx.catalog.minions.filter((m) => m.techLevel === nextTier && isMinionLegalForLobby(m, ctx.state.activeTribes)),
          );
          if (pick) {
            if (!offer.minion.isToken) returnMinionToPool(ctx.state, offer.cardId, 1);
            takeSpecificMinionFromPool(ctx.state.minionPool, pick.id, 1);
            const fresh = ctx.createMinion(pick.id, false);
            applyTavernBuffsToMinion(ctx.player, fresh, ctx.catalog);
            offer.cardId = pick.id;
            offer.frozen = false;
            offer.minion = fresh;
          }
        }
      }
      ctx.player.shopFrozen = ctx.player.shop.some((o) => o.frozen);
      ctx.log('时空扭曲酒馆异变：本回合酒馆随从全部进化 +1 级（之后每回合开始自动重复）');
    },
  },
  BG34_Treasure_300: { // 时空扭曲投资: 下一次时空扭曲额外+1时光标记
    id: 'BG34_Treasure_300',
    onCast: (ctx) => {
      ctx.player.persistentData.bonusNextTimewarpChronum =
        Number(ctx.player.persistentData.bonusNextTimewarpChronum ?? 0) + 1;
    },
  },
  BG34_Treasure_609: { // 时空扭曲链索: 获取一张附魔链索。每回合开始重复一次
    id: 'BG34_Treasure_609',
    onCast: (ctx) => {
      ctx.addSpellToHand(ctx.player, 'BG28_512');
      ctx.player.persistentData.twLassoEachTurn = Number(ctx.player.persistentData.twLassoEachTurn ?? 0) + 1;
    },
  },
  BG34_Treasure_917: { // 时空扭曲物色新人: 本局酒馆随从+2/+2，酒馆始终有7张牌
    id: 'BG34_Treasure_917',
    onCast: (ctx) => {
      buffTavernPermanent(ctx.player, 2, 2);
      buffTavernCurrent(ctx, ctx.player, 2, 2, '时空扭曲物色新人');
      ctx.player.persistentData.shopAlways7 = true;
    },
  },
  BG37_Giant_880: { // 时空扭曲招财小猪: 获得2枚铸币（每回合都会提升！）
    id: 'BG37_Giant_880',
    onCast: (ctx) => {
      const gold = 2 + Number(ctx.player.persistentData._tempPiggyBonus ?? 0);
      ctx.player.gold += gold;
      ctx.log(`时空扭曲招财小猪：获得 ${gold} 枚铸币！`);
    },
  },
  BG34_Treasure_610: { // 时空扭曲卷轴: 在手牌中每回合随机变成一张小时空2费牌
    id: 'BG34_Treasure_610',
    onCast: (ctx) => {
      const pool = ctx.catalog.timewarpedMinor.filter(
        (c) => c.cost === 2 && c.kind !== 'HERO_POWER_SPELL' && isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, true),
      );
      const pick = pickRandom(ctx.rng, pool);
      if (pick) {
        if (pick.kind === 'MINION') ctx.addMinionToHand(ctx.player, pick.id, false);
        else ctx.addSpellToHand(ctx.player, pick.id);
      }
    },
  },
  BG37_Giant_882: { // 时空扭曲位面望远镜: 发现一张具有黑暗之赐的你多数随从的类型的随从牌
    id: 'BG37_Giant_882',
    onCast: (ctx) => {
      const counts: Record<string, number> = {};
      for (const m of ctx.player.board) {
        for (const r of getMinionRaces(m, ctx.catalog)) {
          if (r !== 'NEUTRAL' && r !== 'ALL') counts[r] = (counts[r] ?? 0) + 1;
        }
      }
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
      const opts = attachDarkGiftsToOptions(
        ctx.rng,
        buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => !top || d.races.includes(top),
        ),
        { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
      );
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '时空扭曲位面望远镜：发现随从（附加黑暗之赐）',
          options: opts,
          effectKey: 'TW_DISCOVER_DARK_GIFT',
        });
      }
    },
  },
  BG34_Treasure_607: { // 时空扭曲招募新人: 获取等级1,2,3随机随从各一张
    id: 'BG34_Treasure_607',
    onCast: (ctx) => {
      for (const tier of [1, 2, 3]) {
        const pick = pickRandom(
          ctx.rng,
          ctx.catalog.minions.filter((m) => m.techLevel === tier && isMinionLegalForLobby(m, ctx.state.activeTribes)),
        );
        if (pick) ctx.addMinionToHand(ctx.player, pick.id, false, { allowOverflow: true });
      }
    },
  },

  // === 16 MAJOR TIMEWARPED SPELLS ===
  BG34_Treasure_934: { // 时空扭曲护甲储备: 获得10点护甲
    id: 'BG34_Treasure_934',
    onCast: (ctx) => { ctx.player.armor += 10; },
  },
  BG34_Treasure_912: { // 时空扭曲香蕉满手: 用香蕉果盘填满手牌。本局酒馆法术额外+3/+3
    id: 'BG34_Treasure_912',
    onCast: (ctx) => {
      ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + 3;
      ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + 3;
      while (ctx.player.hand.length < 10) {
        if (!ctx.addSpellToHand(ctx.player, 'BG28_897')) break;
      }
    },
  },
  BG34_Treasure_940: { // 时空扭曲主厨甄选: 选择一个随从，获取相同类型的4,5,6级随机随从各一张
    id: 'BG34_Treasure_940',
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
      for (const tier of [4, 5, 6]) {
        const pool = ctx.catalog.minions.filter(
          (m) => m.techLevel === tier && isMinionLegalForLobby(m, ctx.state.activeTribes) && m.races.some((r) => races.includes(r)),
        );
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.addMinionToHand(ctx.player, pick.id, false, { allowOverflow: true });
      }
    },
  },
  BG34_Treasure_937: { // 时空扭曲预订遗体: 发现一个等级5或以上的亡语随从并使其获得复生
    id: 'BG34_Treasure_937',
    onCast: (ctx) => {
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        6,
        3,
        (d) => d.techLevel >= 5 && d.mechanics.includes('DEATHRATTLE'),
      );
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '时空扭曲预订遗体：发现高星亡语随从（获得复生）',
          options: opts,
          effectKey: 'TW_DISCOVER_DR_REBORN',
        });
      }
    },
  },
  BG34_Treasure_933: { // 时空扭曲异变: 选择一个随从，变形成为发现的等级6随从，身材变为40/40
    id: 'BG34_Treasure_933',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid) ?? ctx.player.board[0];
      if (!t) return;
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 6, 3, undefined, 6);
      if (opts.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '时空扭曲异变：选择变形目标（40/40）',
          options: opts,
          effectKey: 'TW_EVOLVE_T6',
          effectData: { targetUid: t.uid },
        });
      }
    },
  },
  BG37_Giant_885: { // 时空扭曲梦魇供能: 发现两张具有黑暗之赐的等级6随从牌
    id: 'BG37_Giant_885',
    onCast: (ctx) => {
      for (let i = 0; i < 2; i++) {
        const opts = attachDarkGiftsToOptions(
          ctx.rng,
          buildDiscoverMinionOptions(ctx.state, ctx.catalog, 6, 3, undefined, 6),
          { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
        );
        if (opts.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `时空扭曲梦魇供能：发现等级6随从（黑暗之赐 ${i + 1}/2）`,
            options: opts,
            effectKey: 'TW_DISCOVER_DARK_GIFT',
          });
        }
      }
    },
  },
  BG34_Treasure_955: { // 时空扭曲点金术: 选择一个随从，将其变为金色（可点金酒馆或友方随从）
    id: 'BG34_Treasure_955',
    needsTarget: 'any_non_golden_minion',
    onCast: (ctx, _id, targetUid) => {
      const t =
        findAnyMinionByUid(ctx.player, targetUid) ??
        ctx.player.board.find((m) => !m.isGolden) ??
        ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden)?.minion;
      if (!t || t.isGolden) return;
      const def =
        ctx.catalog.minionById[t.cardId] ??
        ctx.catalog.timewarpedMinionById[t.cardId] ??
        ctx.catalog.tier7ById[t.cardId] ??
        ctx.catalog.tokenById[t.cardId];
      t.isGolden = true;
      t.customData.activatedThisTurn = false;
      if (def) {
        t.baseAttack = def.goldenAttack ?? (def.attack ?? t.baseAttack) * 2;
        t.baseHealth = def.goldenHealth ?? (def.health ?? t.baseHealth) * 2;
      } else {
        t.baseAttack *= 2;
        t.baseHealth *= 2;
      }
      const shopOffer = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === t.uid);
      if (shopOffer && shopOffer.cardId !== 'BG32_236') {
        t.grantsTripleReward = true;
      }
      ctx.log(`时空扭曲点金术使${shopOffer ? '酒馆中的 ' : ''}${getMinionName(t, ctx.catalog)} 变为金色！`);
    },
  },
  BG34_Treasure_903: { // 时空扭曲免费酬宾: 发现3个你当前等级的随从
    id: 'BG34_Treasure_903',
    onCast: (ctx) => {
      for (let i = 0; i < 3; i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          undefined,
          ctx.player.tavernTier,
        );
        if (opts.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `时空扭曲免费酬宾：发现等级 ${ctx.player.tavernTier} 随从（${i + 1}/3）`,
            options: opts,
            effectKey: 'DISCOVER_MINION_KEEP',
          });
        }
      }
    },
  },
  BG34_Treasure_905: { // 时空扭曲笼中之鼠: 使一个随从获得+2/+2，然后属性值翻倍（不吃法术增益）
    id: 'BG34_Treasure_905',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      addPermBuff(ctx, t, 2, 2, '时空扭曲笼中之鼠');
      const curA =
        t.baseAttack +
        t.permanentEnchantments.reduce((s, e) => s + e.attack, 0) +
        t.combatEnchantments.reduce((s, e) => s + e.attack, 0);
      const curH =
        t.baseHealth +
        t.permanentEnchantments.reduce((s, e) => s + e.health, 0) +
        t.combatEnchantments.reduce((s, e) => s + e.health, 0);
      addPermBuff(ctx, t, curA, curH, '时空扭曲笼中之鼠（翻倍）');
    },
  },
  BG34_Treasure_953: { // 时空扭曲的启示: 发现小时空1费和2费随从牌各一张
    id: 'BG34_Treasure_953',
    onCast: (ctx) => {
      for (const c of [1, 2]) {
        const pool = ctx.catalog.timewarpedMinor.filter(
          (x) => x.kind === 'MINION' && x.cost === c && isTimewarpedCardLegalForLobby(x, ctx.state.activeTribes, true),
        );
        const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picks.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'TIMEWARP_DISCOVER',
            title: `时空扭曲的启示：发现小时空 ${c} 费随从`,
            options: picks.map((p, i) => ({
              id: `twr_${c}_${i}`,
              kind: 'MINION' as const,
              cardId: p.id,
              label: p.name,
              description: p.text,
              techLevel: p.techLevel,
              attack: p.attack,
              health: p.health,
            })),
            effectKey: 'TW_DISCOVER_CARD',
          });
        }
      }
    },
  },
  BG37_Giant_886: { // 时空扭曲暴行祭礼: 选择一个随从获取原始版复制并选黑暗之赐
    id: 'BG37_Giant_886',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid) ?? ctx.player.board[0];
      if (!t) return;
      const copy = ctx.addMinionToHand(ctx.player, t.cardId, false, { checkTriple: false, allowOverflow: true });
      if (copy) {
        enqueueDarkGiftChoice(ctx, copy.uid, '时空扭曲暴行祭礼：为复制体选择一项黑暗之赐');
      }
    },
  },
  BG34_Treasure_919: { // 时空扭曲仪式: 发现两个等级7的随从
    id: 'BG34_Treasure_919',
    onCast: (ctx) => {
      const legalT7 = getLegalTier7Minions(ctx.catalog, ctx.state.activeTribes);
      for (let i = 0; i < 2; i++) {
        const picks = sampleWithoutReplacement(ctx.rng, legalT7, Math.min(3, legalT7.length));
        if (picks.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `时空扭曲仪式：发现等级 7 随从（${i + 1}/2）`,
            options: picks.map((d) => ({
              id: `t7_${i}_${d.id}`,
              kind: 'MINION' as const,
              cardId: d.id,
              label: d.name,
              description: d.text,
              techLevel: 7,
              attack: d.attack,
              health: d.health,
            })),
            allEligibleOptions: legalT7.map((d) => ({
              id: `t7_${i}_${d.id}`,
              kind: 'MINION' as const,
              cardId: d.id,
              label: d.name,
              description: d.text,
              techLevel: 7,
              attack: d.attack,
              health: d.health,
            })),
            effectKey: 'TW_DISCOVER_T7',
          });
        }
      }
    },
  },
  BG37_Giant_889: { // 时空扭曲故事: 使一个随从获得每种额外关键词
    id: 'BG37_Giant_889',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return;
      for (const kw of BONUS_KEYWORD_POOL) {
        if (!hasKeyword(t, kw)) {
          ctx.addBonusKeywordToMinion(ctx.player, t, kw, false, '时空扭曲故事');
        }
      }
    },
  },
  BG34_Treasure_932: { // 时空扭曲钻探原油: 铸币上限+4，获得4枚铸币
    id: 'BG34_Treasure_932',
    onCast: (ctx) => {
      ctx.player.bonusMaxGold += 4;
      ctx.player.gold += 4;
    },
  },
  BG34_Treasure_966: { // 时空扭曲窃取: 从上一局战队发现1个随从变为20/20（无历史则从对手/池子发现）
    id: 'BG34_Treasure_966',
    onCast: (ctx) => {
      const prevIds: string[] = [];
      for (const p of ctx.state.players) {
        if (!p.isHuman && p.lastKnownBoard) {
          for (const m of p.lastKnownBoard.minions) prevIds.push(m.cardId);
        }
      }
      const poolIds =
        prevIds.length > 0
          ? [...new Set(prevIds)]
          : ctx.catalog.minions
              .filter((m) => m.techLevel <= 6 && isMinionLegalForLobby(m, ctx.state.activeTribes))
              .map((m) => m.id);
      const picks = sampleWithoutReplacement(ctx.rng, poolIds, 3);
      if (picks.length) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '时空扭曲窃取：发现一个随从（20/20）',
          options: picks.map((id, i) => {
            const d = ctx.catalog.minionById[id] ?? ctx.catalog.timewarpedMinionById[id];
            return {
              id: `steal_${i}`,
              kind: 'MINION' as const,
              cardId: id,
              label: d?.name ?? id,
              description: d?.text ?? '',
              techLevel: d?.techLevel ?? 1,
              attack: 20,
              health: 20,
            };
          }),
          effectKey: 'TW_STEAL_PREV_GAME',
        });
      }
    },
  },
  BG37_Giant_887: { // 时空扭曲智慧之球: 本回合刷新有时为有用的刷新（整回合不限次数）
    id: 'BG37_Giant_887',
    onCast: (ctx) => {
      ctx.player.persistentData.helpfulRefreshesThisTurn = true;
      ctx.player.persistentData.helpfulFirstGuaranteed = true;
      ctx.log('🔮 时空扭曲智慧之球：本回合你的所有刷新均有几率触发原版「有用的刷新」（整回合不限次数）！');
      void buildDiscoverSpellOptions;
      void hasTribe;
    },
  },
  BG34_Giant_324t: { // 时空召唤（塑造法术）: 选择一个随从，将酒馆中的所有随从变形成为原有等级的所选类型的随从
    id: 'BG34_Giant_324t',
    needsTarget: 'any_minion',
    onCast: (ctx, _id, targetUid) => {
      const target = findAnyMinionByUid(ctx.player, targetUid) ?? ctx.player.board[0];
      if (!target) return;
      const races = getMinionRaces(target, ctx.catalog).filter((r) => r !== 'ALL' && r !== 'NEUTRAL');
      const targetRace = races[0] ?? pickRandom(ctx.rng, ctx.state.activeTribes);
      if (!targetRace) return;
      for (const offer of ctx.player.shop) {
        if (offer.kind !== 'MINION' || !offer.minion) continue;
        const tier = ctx.catalog.minionById[offer.cardId]?.techLevel ?? 1;
        const pool = ctx.catalog.minions.filter(
          (m) =>
            m.techLevel === tier &&
            isMinionLegalForLobby(m, ctx.state.activeTribes) &&
            (m.races.includes(targetRace) || m.races.includes('ALL')),
        );
        const pick = pickRandom(ctx.rng, pool);
        if (pick) {
          if (!offer.minion.isToken) returnMinionToPool(ctx.state, offer.cardId, 1);
          takeSpecificMinionFromPool(ctx.state.minionPool, pick.id, 1);
          const fresh = ctx.createMinion(pick.id, false);
          applyTavernBuffsToMinion(ctx.player, fresh, ctx.catalog);
          offer.cardId = pick.id;
          offer.frozen = false;
          offer.minion = fresh;
        }
      }
      ctx.player.shopFrozen = ctx.player.shop.some((o) => o.frozen);
      ctx.log(`时空召唤：将酒馆随从全部变形成为同等级的 ${targetRace} 随从！`);
    },
  },
};
