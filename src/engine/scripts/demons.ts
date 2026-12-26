import { hasTribe } from '../enchantments';
import { isMinionLegalForLobby, isSpellLegalForLobby, returnMinionToPool } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffAllFriendly, buffTavernCurrent, buffTavernPermanent, queueDemonFeeds, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

/**
 * Milestone 1 - Demons (Patch 37.2 live pool)
 */
export const DEMON_SCRIPTS: Record<string, MinionScript> = {
  // T1: 厄运先知 (2/1 DEMON/NAGA) 战吼：你购买的下一张酒馆法术牌消耗的铸币减少（1）枚。
  BG31_330: {
    id: 'BG31_330',
    onBattlecry: (ctx, self) => {
      const dec = scale(1, self.isGolden);
      ctx.player.persistentData.nextSpellCostDiscount =
        Number(ctx.player.persistentData.nextSpellCostDiscount ?? 0) + dec;
      ctx.log(`厄运先知：你购买的下一张酒馆法术牌消耗减少 ${dec} 枚铸币`);
    },
  },
  // T1: 愤怒编织者 (1/3) 在你使用一张恶魔牌后，对你的英雄造成1点伤害并获得+2/+2。
  BGS_004: {
    id: 'BGS_004',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'DEMON', ctx.catalog)) return;
      ctx.dealSelfDamage(ctx.player, 1, '愤怒编织者');
      const b = scale(2, self.isGolden);
      addPermBuff(ctx, self, b, b, '愤怒编织者');
    },
  },
  // T2: 灵魂回溯者 (4/2) 在你的英雄受到伤害后，回溯该伤害并使本随从获得+2生命值。
  BG26_174: {
    id: 'BG26_174',
    onBeforeHeroDamage: () => true,
    onAfterHeroDamage: (ctx, self, _amount, rewound) => {
      if (rewound) {
        addPermBuff(ctx, self, 0, scale(2, self.isGolden), '灵魂回溯者');
      }
    },
  },
  // T2: 强韧地狱犬 (2/4) 坚韧
  BG37_005: {
    id: 'BG37_005',
  },
  // T2: 实验室助理 (3/4) 战吼：在你的下3次刷新中各添加一个恶魔饲料（金色各添加两个）。
  BG35_150: {
    id: 'BG35_150',
    onBattlecry: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.player, 3, perRefresh);
      ctx.log(`实验室助理：下3次刷新各添加 ${perRefresh} 个恶魔饲料`);
    },
  },
  // T3: 受困的钟舌恶魔 (2/2) 亡语：在你的下3次刷新中各添加一个恶魔饲料（金色各添加两个）。
  BG36_730: {
    id: 'BG36_730',
    onDeathrattle: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.friendlyPlayer, 3, perRefresh);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.player, 3, perRefresh);
      ctx.log(`受困的钟舌恶魔：下3次刷新各添加 ${perRefresh} 个恶魔饲料`);
    },
  },
  // T4: 林地亵渎者 (5/6) 在你的回合结束时，在你的下3次刷新中各添加一个恶魔饲料（金色各添加两个）。
  BG35_151: {
    id: 'BG35_151',
    onEndOfTurn: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.player, 3, perRefresh);
      ctx.log(`林地亵渎者：下3次刷新各添加 ${perRefresh} 个恶魔饲料`);
    },
  },
  // T3: 舞蹈王子玛克扎尔 (4/3) 每回合中，有两次刷新会消耗生命值，而非铸币。
  BG26_524: {
    id: 'BG26_524',
    onSelfPlayed: (ctx, self) => {
      ctx.player.persistentData.healthRefreshesLeft =
        Number(ctx.player.persistentData.healthRefreshesLeft ?? 0) + scale(2, self.isGolden);
    },
  },
  // T3: 小鬼大帝 (3/5) 嘲讽。坚韧。使命：一旦本随从被攻击5次，随机获取一张金色恶魔牌。
  BG37_008: {
    id: 'BG37_008',
    onAttacked: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      const done = self.missionProgress >= 5;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '小鬼大帝',
          addMissionProgress: 1,
          setMissionCompleted: done ? true : undefined,
        });
      }
      if (done) {
        self.missionCompleted = true;
        const count = scale(1, self.isGolden);
        const demons = ctx.catalog.minions.filter(
          (m) => m.races.includes('DEMON') && m.techLevel <= ctx.friendlyPlayer.tavernTier && isMinionLegalForLobby(m, ctx.activeTribes),
        );
        for (let i = 0; i < count; i++) {
          const pick = pickRandom(ctx.rng, demons);
          if (pick) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.id, isGolden: true });
        }
        ctx.emit('MISSION', `小鬼大帝完成使命：获取${count}张金色恶魔牌！`, { side: ctx.side, actorUid: self.uid });
      }
    },
  },
  // T4: 鬼影幻术师 (4/2) 亡语：获取一张理性癫狂。
  BG36_731: {
    id: 'BG36_731',
    onDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG36_880' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG36_880');
    },
  },
  // T4: 灰烬腐蚀者 (8/8) 在你的英雄受到伤害后，回溯该伤害并使酒馆中的随从在本回合中获得+1/+1。
  BG32_873: {
    id: 'BG32_873',
    onBeforeHeroDamage: () => true,
    onAfterHeroDamage: (ctx, self) => {
      const b = scale(1, self.isGolden);
      buffTavernCurrent(ctx, ctx.player, b, b, '灰烬腐蚀者');
    },
  },
  // T4: 魔焰执行者 (4/5 ELEMENTAL/DEMON) 在你的回合结束时，吞食酒馆中生命值最高的随从以获得其属性值。（金色：双倍）
  BG34_500: {
    id: 'BG34_500',
    onEndOfTurn: (ctx, self) => {
      const times = self.isGolden ? 2 : 1;
      for (let i = 0; i < times; i++) {
        ctx.consumeTavernMinion(ctx.player, self, 'highest_hp', false, '魔焰执行者');
      }
    },
  },
  // T4: 奇瑰打击乐手 (4/4) 战吼：发现一张恶魔牌，对你的英雄造成等同于其等级的伤害。
  BG26_525: {
    id: 'BG26_525',
    onBattlecry: (ctx, self) => {
      const times = scale(1, self.isGolden);
      for (let i = 0; i < times; i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.races.includes('DEMON') && d.id !== self.cardId,
        );
        if (opts.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: times > 1
            ? `奇瑰打击乐手：发现一张恶魔牌（${i + 1}/${times}，受到等同其等级的伤害）`
            : '奇瑰打击乐手：发现一张恶魔牌（受到等同其等级的伤害）',
          sourceCardId: 'BG26_525',
          sourceName: '奇瑰打击乐手',
          options: opts,
          effectKey: 'BG26_525_DISCOVER',
        });
      }
    },
  },
  // T4: 痛苦汇集者 (6/3) 在本局对战中，你的英雄每受到过一点伤害，便拥有+1/+2（无论本随从在哪）。
  BG37_007: {
    id: 'BG37_007',
  },
  // T4: 影舞者 (4/3) 嘲讽。亡语：获取一张富足之杖。
  BG32_891: {
    id: 'BG32_891',
    onDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_886' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG28_886');
    },
  },
  // T5: 恶魔干扰者 (4/8) 每当你对本随从施放法术，使酒馆中的随从在本局对战中获得+1/+2。
  BG36_762: {
    id: 'BG36_762',
    onTargetedBySpell: (ctx, self) => {
      const a = scale(1, self.isGolden);
      const h = scale(2, self.isGolden);
      buffTavernPermanent(ctx.player, a, h);
      buffTavernCurrent(ctx, ctx.player, a, h, '恶魔干扰者');
    },
  },
  // T5: 梦境审判官 (5/5) 每当你施放一个酒馆法术，对你的英雄造成1点伤害并使你的恶魔获得+1/+1。
  BG32_892: {
    id: 'BG32_892',
    onCastSpell: (ctx, self) => {
      ctx.dealSelfDamage(ctx.player, 1, '梦境审判官');
      const b = scale(1, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '梦境审判官', (m) => hasTribe(m, 'DEMON', ctx.catalog));
    },
  },
  // T5: 散漫的睡魔 (6/5) 坚韧。每当本随从被攻击时，随机获取一张酒馆法术牌。
  BG37_006: {
    id: 'BG37_006',
    onAttacked: (ctx, self) => {
      const spells = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.friendlyPlayer.tavernTier && isSpellLegalForLobby(s.id, ctx.activeTribes),
      );
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const p = pickRandom(ctx.rng, spells);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: p.id });
      }
    },
  },
  // T5: 虚空幼犬训练师 (5/5) 战吼：在本局对战中，使酒馆中等级3或以下的随从获得+5/+5。
  BG35_152: {
    id: 'BG35_152',
    onBattlecry: (ctx, self) => {
      const b = scale(5, self.isGolden);
      buffTavernPermanent(ctx.player, b, b, undefined, 3);
      for (const offer of ctx.player.shop) {
        if (offer.kind === 'MINION' && offer.minion) {
          const def = ctx.catalog.minionById[offer.cardId];
          if (def && def.techLevel <= 3) addPermBuff(ctx, offer.minion, b, b, '虚空幼犬训练师');
        }
      }
    },
  },
  // T6: 狂蝠恐惧卫士 (6/2) 在你施放一个酒馆法术后，另一个友方恶魔会吞食酒馆中的一个随从以获得其属性值。（金色：双倍）
  BG31_871: {
    id: 'BG31_871',
    onCastSpell: (ctx, self) => {
      const demons = ctx.player.board.filter((m) => m.uid !== self.uid && hasTribe(m, 'DEMON', ctx.catalog));
      const consumer = pickRandom(ctx.rng, demons);
      if (!consumer) return;
      const times = self.isGolden ? 2 : 1;
      for (let i = 0; i < times; i++) {
        ctx.consumeTavernMinion(ctx.player, consumer, 'random', false, '狂蝠恐惧卫士');
      }
    },
  },
  // T6: 扭曲的愤怒卫士 (8/8) 在你出售一个随从后，在你的下一次刷新中添加一个恶魔饲料（金色两个）。
  BG35_155: {
    id: 'BG35_155',
    onAnyMinionSold: (ctx, self) => {
      const count = scale(1, self.isGolden);
      queueDemonFeeds(ctx.player, 1, count);
      ctx.log(`扭曲的愤怒卫士：下一次刷新添加 ${count} 个恶魔饲料`);
    },
  },
  // T6: 提克迪奥斯 (4/8) 在你的英雄受到伤害后，使你的恶魔获得+2/+2。在你的回合结束时，提升此效果。（Q1/Q2：金色基础+额外增量之和，按自身基数成长）
  BG26_523: {
    id: 'BG26_523',
    onAfterHeroDamage: (ctx, self) => {
      const base = scale(2, self.isGolden);
      const bonus = base + Number(self.customData.tichExtra ?? 0);
      buffAllFriendly(ctx, ctx.player, bonus, bonus, '提克迪奥斯', (m) => hasTribe(m, 'DEMON', ctx.catalog));
    },
    onEndOfTurn: (_ctx, self) => {
      const step = scale(2, self.isGolden);
      self.customData.tichExtra = Number(self.customData.tichExtra ?? 0) + step;
    },
  },
  // T6: 邪火咒龙 (8/7 DEMON/DRAGON) 在你的回合结束时，你的酒馆法术在本局对战中使随从额外获得+1/+1。
  BG32_821: {
    id: 'BG32_821',
    onEndOfTurn: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + b;
      ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + b;
      ctx.log(`邪火咒龙强化了酒馆法术（+${b}/+${b}）`);
    },
  },
};

export function resolveDemonChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey !== 'BG26_525_DISCOVER') return false;
  if (allOptions) {
    for (const other of allOptions) {
      if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
        returnMinionToPool(ctx.state, other.cardId, 1);
      }
    }
  }
  if (!option.cardId) return true;
  void effectData;
  ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true });
  const dmg = option.techLevel ?? ctx.catalog.minionById[option.cardId]?.techLevel ?? 1;
  ctx.dealSelfDamage(ctx.player, dmg, '奇瑰打击乐手');
  return true;
}
