import { countDistinctBonusKeywords, getMinionKeywords, hasTribe } from '../enchantments';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { findAnyMinionByUid, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

/**
 * Patch 37.2 Solo Quilboars
 */
export const QUILBOAR_SCRIPTS: Record<string, MinionScript> = {
  // === TIER 1 ===
  BG20_100: { // 剃刀沼泽地卜师 (2/1) 战吼：获取2张鲜血宝石。
    id: 'BG20_100',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(2, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG20_GEM');
    },
  },
  BG33_886: { // 獠牙露营者 (2/3) 进击：本随从对自身使用一张鲜血宝石。
    id: 'BG33_886',
    isRally: true,
    onAttack: (ctx, self) => {
      ctx.applyBloodGemInCombat(ctx.side, self, scale(1, self.isGolden), { sourceName: '獠牙露营者' });
    },
  },

  // === TIER 2 ===
  BG35_432: { // 刺背恶霸 (4/3) 嘲讽。亡语：获取一张鲜血宝石。该宝石还能使野猪人获得嘲讽。
    id: 'BG35_432',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG20_GEM_Taunt' });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, 'BG20_GEM_Taunt');
      }
    },
  },
  BG26_159: { // 暗膘爵士乐手 (2/3) 战吼：在本局对战中，你的鲜血宝石会额外获得+1生命值。
    id: 'BG26_159',
    onBattlecry: (ctx, self) => {
      ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + scale(1, self.isGolden);
    },
  },
  BG20_101: { // 路霸野猪人 (2/5) 进击：获取一张鲜血宝石。
    id: 'BG20_101',
    isRally: true,
    onAttack: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG20_GEM' });
      }
    },
  },

  // === TIER 3 ===
  BG26_160: { // 刺头吹笛人 (5/1) 亡语：在本局对战中，你的鲜血宝石会额外获得+1攻击力。
    id: 'BG26_160',
    onDeathrattle: (ctx, self) => {
      const a = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + a;
      ctx.emit('BUFF', `刺头吹笛人强化鲜血宝石（+${a}攻击）`, { side: ctx.side, actorUid: self.uid });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const a = scale(1, self.isGolden);
      ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + a;
    },
  },
  BG30_123: { // 无畏的食客 (2/4) 抉择：在本局对战中，你的鲜血宝石使随从额外获得+1/+1；或者获取4张鲜血宝石。
    id: 'BG30_123',
    onSelfPlayed: (ctx, self) => {
      const b = scale(1, self.isGolden);
      const n = scale(4, self.isGolden);
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '无畏的食客',
        sourceCardId: 'BG30_123',
        sourceName: '无畏的食客',
        options: [
          { id: 'gem_scale', kind: 'CUSTOM', label: `鲜血宝石永久 +${b}/+${b}`, description: '在本局对战中，你的鲜血宝石使随从额外获得属性值。' },
          { id: 'gem_cards', kind: 'CUSTOM', label: `获取 ${n} 张鲜血宝石`, description: `将 ${n} 张鲜血宝石置入你的手牌。` },
        ],
        effectKey: 'BG30_123_CHOOSE',
        effectData: { bonus: b, count: n },
      });
    },
  },
  BG28_582: { // 重伤的强盗 (3/3) 发动（0）：弃掉一张牌以获取3张鲜血宝石。
    id: 'BG28_582',
    activateCost: 0,
    onActivate: (ctx, self) => {
      if (ctx.player.hand.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCARD_HAND',
        title: `重伤的强盗：选择弃掉 1 张手牌（获取 ${scale(3, self.isGolden)} 张鲜血宝石）`,
        sourceCardId: 'BG28_582',
        sourceName: '重伤的强盗',
        options: ctx.player.hand.map((hc, i) => ({
          id: `opt_${i}`,
          kind: 'HAND_CARD' as const,
          handUid: hc.uid,
          cardId: hc.cardId,
          label: hc.nameOverride ?? ctx.catalog.minionById[hc.cardId]?.name ?? ctx.catalog.spellById[hc.cardId]?.name ?? hc.cardId,
          description: hc.textOverride ?? '点击弃掉这张手牌',
        })),
        effectKey: 'BG28_582_DISCARD',
        effectData: { count: scale(3, self.isGolden) },
      });
      return true;
    },
  },
  BG37_037: { // 顽强的棘刺女巫 (5/6) 使命：一旦对本随从施放8个法术，你的鲜血宝石在本局对战中使随从额外获得+2/+2。
    id: 'BG37_037',
    onTargetedBySpell: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      if (self.missionProgress >= 8) {
        self.missionCompleted = true;
        const b = scale(2, self.isGolden);
        ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + b;
        ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + b;
        ctx.log(`使命完成：顽强的棘刺女巫使鲜血宝石永久 +${b}/+${b}！`);
      }
    },
    onBloodGemAppliedInCombat: (ctx, self, recipient) => {
      if (recipient.uid !== self.uid || self.missionCompleted) return;
      self.missionProgress += 1;
      const done = self.missionProgress >= 8;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '顽强的棘刺女巫',
          addMissionProgress: 1,
          setMissionCompleted: done ? true : undefined,
        });
      }
      if (done) {
        self.missionCompleted = true;
        const b = scale(2, self.isGolden);
        ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + b;
        ctx.friendlyPlayer.persistentData.bloodGemBonusHp = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusHp ?? 0) + b;
      }
    },
  },

  // === TIER 4 ===
  BG28_583: { // 地卜大师鲁古格 (4/6) 圣盾。每当一张鲜血宝石被用于本随从时，本随从对一个不同的友方随从使用一张鲜血宝石。
    id: 'BG28_583',
    onBloodGemApplied: (ctx, self, recipient) => {
      if (recipient.uid !== self.uid) return;
      const others = ctx.player.board.filter((m) => m.uid !== self.uid);
      const pick = pickRandom(ctx.rng, others);
      if (pick) ctx.applyBloodGem(ctx.player, pick, scale(1, self.isGolden), { sourceName: '地卜大师鲁古格' });
    },
    onBloodGemAppliedInCombat: (ctx, self, recipient) => {
      if (recipient.uid !== self.uid) return;
      const others = ctx.friendlyBoard.filter((m) => m.uid !== self.uid);
      const pick = pickRandom(ctx.rng, others);
      if (pick) ctx.applyBloodGemInCombat(ctx.side, pick, scale(1, self.isGolden), { sourceName: '地卜大师鲁古格' });
    },
  },
  BG37_035: { // 无畏的冒险者 (5/5) 发动（1）：本随从对另一个随从使用2张鲜血宝石。（每有一个不同额外关键词提升！）
    id: 'BG37_035',
    activateCost: 1,
    needsTarget: 'any_other_minion',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findAnyMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid);
      if (!target || target.uid === self.uid) return false;
      const count = (2 + countDistinctBonusKeywords(ctx.player.board)) * scale(1, self.isGolden);
      ctx.applyBloodGem(ctx.player, target, count, { sourceName: '无畏的冒险者' });
      return true;
    },
  },
  BG37_038: { // 残暴的刺棘野猪人 (4/7) 在你花掉5枚铸币后，直到下回合，随机获得一个额外关键词。（还剩5枚！）
    id: 'BG37_038',
    onGoldSpent: (ctx, self, amount) => {
      let spent = Number(self.customData.goldSpent ?? 0) + amount;
      while (spent >= 5) {
        spent -= 5;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.grantRandomBonusKeyword(ctx.player, self, true, '残暴的刺棘野猪人');
        }
      }
      self.customData.goldSpent = spent;
    },
  },
  BG20_104: { // 狂棍野猪人 (2/7) 风怒。进击：本随从对你的所有其他随从各使用一张鲜血宝石。
    id: 'BG20_104',
    isRally: true,
    onAttack: (ctx, self) => {
      const c = scale(1, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        if (ally.uid !== self.uid) ctx.applyBloodGemInCombat(ctx.side, ally, c, { sourceName: '狂棍野猪人' });
      }
    },
  },
  BG35_433: { // 赤牙荆棘培育师 (3/7) 在你的回合结束时，获取一张鲜血宝石。该宝石还能使野猪人获得复生。
    id: 'BG35_433',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, 'BG20_GEM_Reborn');
      }
    },
  },

  // === TIER 5 ===
  BG26_867: { // 三只小野猪 (3/3) 亡语：本随从对你的所有野猪人各使用3张鲜血宝石。
    id: 'BG26_867',
    onDeathrattle: (ctx, self) => {
      const c = scale(3, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        if (hasTribe(ally, 'QUILBOAR', ctx.catalog)) {
          ctx.applyBloodGemInCombat(ctx.side, ally, c, { sourceName: '三只小野猪' });
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const c = scale(3, self.isGolden);
      for (const ally of ctx.player.board) {
        if (hasTribe(ally, 'QUILBOAR', ctx.catalog)) {
          ctx.applyBloodGem(ctx.player, ally, c, { sourceName: '三只小野猪' });
        }
      }
    },
  },
  BG33_883: { // 剃刀沼泽织藤者 (4/4) 进击：本随从对自身使用4张永久的鲜血宝石。
    id: 'BG33_883',
    isRally: true,
    onAttack: (ctx, self) => {
      ctx.applyBloodGemInCombat(ctx.side, self, scale(4, self.isGolden), { permanent: true, sourceName: '剃刀沼泽织藤者' });
    },
  },
  BG37_034: { // 虚触大地祭司 (6/7) 每当一个友方随从获得一个额外关键词，本随从对你的其他随从各使用2张鲜血宝石。
    id: 'BG37_034',
    onFriendlyBonusKeywordGained: (ctx, self) => {
      const c = scale(2, self.isGolden);
      for (const ally of ctx.player.board.slice()) {
        if (ally.uid !== self.uid) ctx.applyBloodGem(ctx.player, ally, c, { sourceName: '虚触大地祭司' });
      }
    },
  },
  BG33_885: { // 鲜血精研者 (4/9) 进击：在本局对战中，你的鲜血宝石使随从额外获得+1/+1。
    id: 'BG33_885',
    isRally: true,
    onAttack: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.bloodGemBonusHp = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusHp ?? 0) + b;
      ctx.emit('BUFF', `鲜血精研者强化鲜血宝石（+${b}/+${b}）`, { side: ctx.side, actorUid: self.uid });
    },
  },

  // === TIER 6 ===
  BG35_431: { // 大地之歌萨满祭司 (4/8) 风怒。回合结束时：对其他随从各使用1张鲜血宝石。本随从每有1个额外关键词重复一次。
    id: 'BG35_431',
    onEndOfTurn: (ctx, self) => {
      const bonusSet = new Set(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'MEGA_WINDFURY', 'VENOMOUS', 'POISONOUS', 'REBORN', 'RESILIENT', 'STEALTH']);
      const kwCount = getMinionKeywords(self).filter((k) => bonusSet.has(k)).length;
      const repeat = (1 + kwCount) * scale(1, self.isGolden);
      for (const ally of ctx.player.board.slice()) {
        if (ally.uid !== self.uid) ctx.applyBloodGem(ctx.player, ally, repeat, { sourceName: '大地之歌萨满祭司' });
      }
    },
  },
  BG33_884: { // 血吻督军 (5/5) 每当一个友方进击随从攻击，本随从对你的所有随从各使用3张鲜血宝石。
    id: 'BG33_884',
    onFriendlyRallyAttack: (ctx, self) => {
      const c = scale(3, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        ctx.applyBloodGemInCombat(ctx.side, ally, c, { sourceName: '血吻督军' });
      }
    },
  },
  BG23_017: { // 鲜血勇士 (9/4) 战吼，亡语：在本局对战中，你的鲜血宝石使随从额外获得+1/+1。
    id: 'BG23_017',
    onBattlecry: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + b;
    },
    onDeathrattle: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.bloodGemBonusHp = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusHp ?? 0) + b;
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + b;
    },
  },
};

export function resolveQuilboarChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
): boolean {
  if (effectKey === 'BG30_123_CHOOSE') {
    if (option.id === 'gem_scale') {
      const b = Number(effectData?.bonus ?? 1);
      ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + b;
    } else {
      const n = Number(effectData?.count ?? 4);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG20_GEM');
    }
    return true;
  }
  if (effectKey === 'BG28_582_DISCARD') {
    if (option.handUid) {
      const discarded = ctx.discardHandCard(ctx.player, option.handUid, false);
      if (discarded > 0) {
        const count = Number(effectData?.count ?? 3);
        for (let i = 0; i < count; i++) ctx.addSpellToHand(ctx.player, 'BG20_GEM');
      }
    }
    return true;
  }
  return false;
}
