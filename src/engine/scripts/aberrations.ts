import { computeEffectiveStats, hasTribe } from '../enchantments';
import { isMinionLegalForLobby, isSpellLegalForLobby } from '../pool';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffAllFriendly, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

function enqueueDiscardPicker(
  ctx: RecruitContext,
  selfUid: string,
  title: string,
  sourceCardId: string,
  sourceName: string,
  effectKey: string,
  extraData?: Record<string, number | string | boolean>,
): boolean {
  if (ctx.player.hand.length === 0) return false;
  ctx.enqueueChoice(ctx.player, {
    kind: 'DISCARD_HAND',
    title,
    sourceCardId,
    sourceName,
    options: ctx.player.hand.map((hc, i) => ({
      id: `opt_${i}`,
      kind: 'HAND_CARD' as const,
      handUid: hc.uid,
      cardId: hc.cardId,
      label:
        hc.nameOverride ??
        ctx.catalog.minionById[hc.cardId]?.name ??
        ctx.catalog.spellById[hc.cardId]?.name ??
        ctx.catalog.tokenById[hc.cardId]?.name ??
        hc.cardId,
      description: hc.textOverride ?? '点击弃掉这张手牌',
    })),
    effectKey,
    effectData: { selfUid, ...extraData },
  });
  return true;
}

/**
 * Patch 37.2 Solo Aberrations + 3 Old Gods + Tentacle + Growing Ooze
 */
export const ABERRATION_SCRIPTS: Record<string, MinionScript> = {
  // === TOKENS ===
  BGFYM_002t: { id: 'BGFYM_002t' }, // 畸变触手 (1/1)
  BG36_305: { // 成长软泥怪 (2/1, cannot triple; discard trigger handled inside recruit.ts discardHandCard)
    id: 'BG36_305',
    alwaysGoldenNoReward: false,
  },
  BGFYM_000: { id: 'BGFYM_000' }, // 克苏恩 (handled in combat.ts tryWakeOldGod)
  BGFYM_009: { id: 'BGFYM_009' }, // 恩佐斯 (Taunt + re-sleep handled in combat.ts)
  BGFYM_011: { // 亚煞极: 亡语召唤前2个死亡的畸变怪（最大属性值）
    id: 'BGFYM_011',
    onDeathrattle: (ctx, _self, idx) => {
      const raw = typeof ctx.friendlyPlayer.persistentData._deadAberrationsJson === 'string'
        ? ctx.friendlyPlayer.persistentData._deadAberrationsJson
        : '[]';
      try {
        const arr = JSON.parse(raw) as Array<{ cardId: string; isGolden: boolean; baseAttack: number; baseHealth: number }>;
        arr.slice(0, 2).forEach((d, i) => {
          ctx.summonAt(ctx.side, d.cardId, idx + i, d.isGolden, {
            baseAttack: d.baseAttack,
            baseHealth: d.baseHealth,
          });
        });
      } catch {
        // ignore parse issue
      }
    },
  },

  // === TIER 1 ===
  BG36_110: { // 欢悦 (2/3) 战吼：使你的神明获得+2/+1。
    id: 'BG36_110',
    onBattlecry: (ctx, self) => {
      ctx.buffOldGod(ctx.player, scale(2, self.isGolden), scale(1, self.isGolden), '欢悦');
    },
  },
  BG36_098: { // 虚悯者 (3/2) 当你出售本随从时，获取一张1/1的触手。
    id: 'BG36_098',
    onSell: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, 'BGFYM_002t', false, { checkTriple: false });
      }
    },
  },

  // === TIER 2 ===
  BG36_116: { // 孢林卵怪 (2/1) 亡语：召唤一个1/1的触手。使你的随从获得+1攻击力。（金色：两个普通触手，+2攻）
    id: 'BG36_116',
    onDeathrattle: (ctx, self, idx) => {
      const count = self.isGolden ? 2 : 1;
      for (let i = 0; i < count; i++) ctx.summonAt(ctx.side, 'BGFYM_002t', idx + i, false);
      const a = scale(1, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        ctx.addCombatBuff(ctx.side, ally, a, 0, '孢林卵怪');
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const count = self.isGolden ? 2 : 1;
      for (let i = 0; i < count; i++) ctx.summonMinionInRecruit(ctx.player, 'BGFYM_002t', false);
      buffAllFriendly(ctx, ctx.player, scale(1, self.isGolden), 0, '孢林卵怪');
    },
  },
  BG36_100: { // 游荡摧心怪 (1/3) 出售时：随机获取2张酒馆法术牌。施放其中一张时弃掉另一张。（金色两对：获取4张，用2弃2）
    id: 'BG36_100',
    onSell: (ctx, self) => {
      const pool = ctx.catalog.tavernSpells.filter((s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
      const pairs = scale(1, self.isGolden);
      for (let pairIdx = 0; pairIdx < pairs; pairIdx++) {
        const grp = ctx.nextUid('ld');
        for (let i = 0; i < 2; i++) {
          const sp = pickRandom(ctx.rng, pool);
          if (sp) ctx.addSpellToHand(ctx.player, sp.id, { linkedDiscardGroup: grp });
        }
      }
    },
  },
  BG36_099: { // 蚀脑怪 (3/4) 发动（0）：弃掉一张牌以使你的神明获得+2/+2。
    id: 'BG36_099',
    activateCost: 0,
    onActivate: (ctx, self) =>
      enqueueDiscardPicker(ctx, self.uid, '蚀脑怪：弃掉 1 张手牌（神明 +2/+2）', 'BG36_099', '蚀脑怪', 'BG36_099_DISCARD', {
        bonus: scale(2, self.isGolden),
      }),
  },

  // === TIER 3 ===
  BG37_512: { // 无面通灵师 (5/1) 复生。发动（0）：弃掉一张牌，使你最左边的畸变怪获得直到下回合的复生。（金色2个）
    id: 'BG37_512',
    activateCost: 0,
    onActivate: (ctx, self) =>
      enqueueDiscardPicker(ctx, self.uid, `无面通灵师：弃掉 1 张手牌（最左 ${scale(1, self.isGolden)} 个畸变怪复生）`, 'BG37_512', '无面通灵师', 'BG37_512_DISCARD', {
        count: scale(1, self.isGolden),
      }),
  },
  BG36_311: { // 深渊使者 (2/2) 发动（0）：弃一张牌以随机获取一张酒馆法术牌。
    id: 'BG36_311',
    activateCost: 0,
    onActivate: (ctx, self) =>
      enqueueDiscardPicker(ctx, self.uid, '深渊使者：弃掉 1 张手牌（获取随机酒馆法术）', 'BG36_311', '深渊使者', 'BG36_311_DISCARD', {
        count: scale(1, self.isGolden),
      }),
  },
  BG37_050: { // 迸裂眼柄 (1/6) 每当你召唤一个畸变怪，使本随从和你的神明获得+2/+1。
    id: 'BG37_050',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'ABERRATION', ctx.catalog)) return;
      const a = scale(2, self.isGolden);
      const h = scale(1, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, a, h, '迸裂眼柄');
      ctx.buffOldGodInCombat(ctx.side, a, h, '迸裂眼柄');
    },
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'ABERRATION', ctx.catalog)) return;
      const a = scale(2, self.isGolden);
      const h = scale(1, self.isGolden);
      addPermBuff(ctx, self, a, h, '迸裂眼柄');
      ctx.buffOldGod(ctx.player, a, h, '迸裂眼柄');
    },
  },
  BG36_113: { // 飘荡祭品 (2/1) 嘲讽。复生。亡语：使你的神明获得+2/+1。
    id: 'BG36_113',
    onDeathrattle: (ctx, self) => {
      ctx.buffOldGodInCombat(ctx.side, scale(2, self.isGolden), scale(1, self.isGolden), '飘荡祭品');
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.buffOldGod(ctx.player, scale(2, self.isGolden), scale(1, self.isGolden), '飘荡祭品');
    },
  },

  // === TIER 4 ===
  BG36_106: { // 克熙尔割喉者 (4/4) 每当你弃掉一张牌，使本随从和你的神明获得+4/+4。
    id: 'BG36_106',
    onCardDiscarded: (ctx, self) => {
      const b = scale(4, self.isGolden);
      addPermBuff(ctx, self, b, b, '克熙尔割喉者');
      ctx.buffOldGod(ctx.player, b, b, '克熙尔割喉者');
    },
  },
  BG37_054: { // 复仇的布道者 (2/7) 复仇（3）：使你的神明获得+7/+7。
    id: 'BG37_054',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      const b = scale(7, self.isGolden);
      ctx.buffOldGodInCombat(ctx.side, b, b, '复仇的布道者');
    },
  },
  BG37_051: { // 孢林感染者 (6/4) 亡语：召唤两个1/1的触手，并使其获得本随从的攻击力。（金色：四个普通触手）
    id: 'BG37_051',
    onDeathrattle: (ctx, self, idx) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const count = self.isGolden ? 4 : 2;
      for (let i = 0; i < count; i++) {
        ctx.summonAt(ctx.side, 'BGFYM_002t', idx + i, false, {
          baseAttack: 1 + st.attack,
          baseHealth: 1,
        });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const count = self.isGolden ? 4 : 2;
      for (let i = 0; i < count; i++) {
        const s = ctx.summonMinionInRecruit(ctx.player, 'BGFYM_002t', false);
        if (s) addPermBuff(ctx, s, st.attack, 0, '孢林感染者');
      }
    },
  },
  BG36_312: { // 摧心招募者 (6/2) 发动（0）：弃一张牌以随机获取一张畸变怪。
    id: 'BG36_312',
    activateCost: 0,
    onActivate: (ctx, self) =>
      enqueueDiscardPicker(ctx, self.uid, '摧心招募者：弃掉 1 张手牌（获取随机畸变怪）', 'BG36_312', '摧心招募者', 'BG36_312_DISCARD', {
        count: scale(1, self.isGolden),
      }),
  },
  BG36_308: { // 无面行动者 (4/2) 出售时：随机获取2张畸变怪。使用其中一张时弃掉另一张。（金色两对：获取4张，用2弃2）
    id: 'BG36_308',
    onSell: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => (m.races.includes('ABERRATION') || m.races.includes('ALL')) && m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const pairs = scale(1, self.isGolden);
      for (let pairIdx = 0; pairIdx < pairs; pairIdx++) {
        const grp = ctx.nextUid('ld');
        for (let i = 0; i < 2; i++) {
          const p = pickRandom(ctx.rng, pool);
          if (p) {
            const m = ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
            if (m) {
              const hc = ctx.player.hand.find((h) => h.minion?.uid === m.uid);
              if (hc) hc.linkedDiscardGroup = grp;
            }
          }
        }
      }
    },
  },
  BG37_521: { // 粘稠软泥怪 (4/6) 进击：获取一张成长软泥怪。
    id: 'BG37_521',
    isRally: true,
    onAttack: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: 'BG36_305' });
      }
    },
  },

  // === TIER 5 ===
  BG37_514: { // 噩兆软泥怪 (5/3) 战吼，亡语：获取一张成长软泥怪。
    id: 'BG37_514',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, 'BG36_305', false, { checkTriple: false });
      }
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: 'BG36_305' });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, 'BG36_305', false, { checkTriple: false });
      }
    },
  },
  BG37_049: { // 污秽拷问者 (4/9) 每当你召唤一个畸变怪，使其获得+3攻击力。（本局每弃1张牌按初始基数+3攻提升！）
    id: 'BG37_049',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'ABERRATION', ctx.catalog)) return;
      const a = 3 * (1 + Number(ctx.friendlyPlayer.persistentData.totalCardsDiscarded ?? 0)) * scale(1, self.isGolden);
      ctx.addCombatBuff(ctx.side, summoned, a, 0, '污秽拷问者');
    },
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'ABERRATION', ctx.catalog)) return;
      const a = 3 * (1 + Number(ctx.player.persistentData.totalCardsDiscarded ?? 0)) * scale(1, self.isGolden);
      addPermBuff(ctx, summoned, a, 0, '污秽拷问者');
    },
  },
  BG36_097: { // 蛊心魔古厄夏 (3/9) 每当你弃掉一张牌，使你的其他随从获得+4/+4。
    id: 'BG36_097',
    onCardDiscarded: (ctx, self) => {
      const b = scale(4, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '蛊心魔古厄夏', (m) => m.uid !== self.uid);
    },
  },
  BG37_052: { // 蹒跚的暗影魔 (4/8) 发动（0）：弃一张牌以及相邻的牌。每弃掉一张，获得1枚铸币。
    id: 'BG37_052',
    activateCost: 0,
    onActivate: (ctx, self) =>
      enqueueDiscardPicker(ctx, self.uid, '蹒跚的暗影魔：选择手牌（连带弃掉左右相邻牌）', 'BG37_052', '蹒跚的暗影魔', 'BG37_052_DISCARD', {
        mult: scale(1, self.isGolden),
      }),
  },
  BGFYM_005: { // 预言者阿菲拉斯 (3/6) 每当你弃掉一张牌，使你的神明获得+1/+1并提升此效果。（Q1/Q2：*Extra 增量模型）
    id: 'BGFYM_005',
    onCardDiscarded: (ctx, self) => {
      const base = scale(1, self.isGolden);
      const b = base + Number(self.customData.prophetExtra ?? 0);
      ctx.buffOldGod(ctx.player, b, b, '预言者阿菲拉斯');
      self.customData.prophetExtra = Number(self.customData.prophetExtra ?? 0) + base;
    },
  },

  // === TIER 6 ===
  BG37_510: { // 无情的看守 (5/11) 复仇（4）：对生命值最高的敌方随从造成等同于本随从攻击力的伤害。
    id: 'BG37_510',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      const enemy = ctx.enemyBoard
        .slice()
        .sort(
          (a, b) =>
            computeEffectiveStats(b, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health -
            computeEffectiveStats(a, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health,
        )[0];
      if (!enemy) return;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const hits = scale(1, self.isGolden);
      for (let h = 0; h < hits; h++) {
        const curEnemy = ctx.enemyBoard
          .slice()
          .sort(
            (a, b) =>
              computeEffectiveStats(b, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health -
              computeEffectiveStats(a, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health,
          )[0];
        if (!curEnemy) break;
        ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', curEnemy, st.attack, ctx.side, self, false);
      }
    },
  },
  BG36_109: { // 疑之影 (10/10) 每当一张牌被置入你的手牌，使你的神明获得+5/+5。
    id: 'BG36_109',
    onCardAddedToHand: (ctx, self) => {
      const b = scale(5, self.isGolden);
      ctx.buffOldGod(ctx.player, b, b, '疑之影');
    },
    onCardAddedToHandInCombat: (ctx, self) => {
      const b = scale(5, self.isGolden);
      ctx.buffOldGodInCombat(ctx.side, b, b, '疑之影');
    },
  },
};

export function resolveAberrationChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
): boolean {
  if (!option.handUid) return false;
  if (effectKey === 'BG36_099_DISCARD') {
    const n = ctx.discardHandCard(ctx.player, option.handUid, false);
    if (n > 0) {
      const b = Number(effectData?.bonus ?? 2);
      ctx.buffOldGod(ctx.player, b, b, '蚀脑怪');
    }
    return true;
  }
  if (effectKey === 'BG37_512_DISCARD') {
    const n = ctx.discardHandCard(ctx.player, option.handUid, false);
    if (n > 0) {
      const count = Number(effectData?.count ?? 1);
      const leftAbs = ctx.player.board.filter((m) => hasTribe(m, 'ABERRATION', ctx.catalog)).slice(0, count);
      for (const ab of leftAbs) {
        ctx.addBonusKeywordToMinion(ctx.player, ab, 'REBORN', true, '无面通灵师');
      }
    }
    return true;
  }
  if (effectKey === 'BG36_311_DISCARD') {
    const n = ctx.discardHandCard(ctx.player, option.handUid, false);
    if (n > 0) {
      const pool = ctx.catalog.tavernSpells.filter((s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
      for (let i = 0; i < Number(effectData?.count ?? 1); i++) {
        const sp = pickRandom(ctx.rng, pool);
        if (sp) ctx.addSpellToHand(ctx.player, sp.id);
      }
    }
    return true;
  }
  if (effectKey === 'BG36_312_DISCARD') {
    const n = ctx.discardHandCard(ctx.player, option.handUid, false);
    if (n > 0) {
      const pool = ctx.catalog.minions.filter(
        (m) => m.races.includes('ABERRATION') && m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      for (let i = 0; i < Number(effectData?.count ?? 1); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    }
    return true;
  }
  if (effectKey === 'BG37_052_DISCARD') {
    const count = ctx.discardHandCard(ctx.player, option.handUid, true);
    ctx.player.gold += count * Number(effectData?.mult ?? 1);
    return true;
  }
  return false;
}
