import { MAX_BOARD_SIZE } from '../constants';
import { computeEffectiveStats, getDistinctTribeCount, getMinionRaces, hasKeyword, hasTribe } from '../enchantments';
import { buildDiscoverMinionOptions, buildDiscoverSpellOptions } from '../recruit';
import { pickRandom } from '../rng';
import { addPermBuff, buffAllFriendly, findAnyMinionByUid, scale } from './helpers';
import type { MinionScript } from './registry';

/**
 * Milestone 1 - Neutral & ALL-type core minions (Patch 37.2 live pool)
 * Excluded: BGDUO* (Duos only)
 */
export const NEUTRAL_SCRIPTS: Record<string, MinionScript> = {
  // T6 ALL: 守门融合怪 (6/6) 每当你对本随从施放一个法术，本随从施放乱放的茶具。
  BG36_640: {
    id: 'BG36_640',
    onTargetedBySpell: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG28_888', undefined, true);
      }
    },
  },
  // T1: 聚集的奴隶主 (2/3) 使命：填满你的战队，即可使你的随从永久获得+2/+1。
  BG37_400: {
    id: 'BG37_400',
    onMissionCheck: (ctx, self) => {
      if (self.missionCompleted) return;
      if (ctx.player.board.length >= MAX_BOARD_SIZE) {
        self.missionCompleted = true;
        buffAllFriendly(ctx, ctx.player, scale(2, self.isGolden), scale(1, self.isGolden), '聚集的奴隶主');
        ctx.log('使命完成：聚集的奴隶主强化了全体随从！');
      }
    },
  },
  // T2: 旅游大奖得主 (2/2) 使命：一旦本随从在战斗中存活，获取一份三连奖励。
  BG30_103: {
    id: 'BG30_103',
    onStartOfTurn: (ctx, self) => {
      if (self.missionCompleted || !self.customData.survivedCheckArmed) return;
      if (Number(self.customData.survivedLastCombat ?? 0) > 0) {
        self.missionCompleted = true;
        self.customData.survivedLastCombat = 0;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addCardToHand(ctx.player, {
            uid: ctx.nextUid('tr'),
            kind: 'TRIPLE_REWARD',
            cardId: 'TRIPLE_REWARD',
            cost: 0,
            discoverTier: Math.min(6, ctx.player.tavernTier + 1),
            nameOverride: '三连奖励',
            textOverride: `发现一个等级 ${Math.min(6, ctx.player.tavernTier + 1)} 的随从。`,
          }, { allowOverflow: true });
        }
      }
    },
    onEndOfCombat: (ctx, self) => {
      if (self.missionCompleted || !self.originUid) return;
      if (ctx.friendlyBoard.includes(self)) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '旅游大奖得主',
          customDataDelta: { survivedLastCombat: 1 },
        });
      }
    },
    onSelfPlayed: (_ctx, self) => {
      self.customData.survivedCheckArmed = true;
    },
  },
  // T2: 迷诱咒术师 (3/4) 发动（2）：偷取酒馆中攻击力最高的随从牌。
  BG36_354: {
    id: 'BG36_354',
    activateCost: 2,
    onActivate: (ctx, self) => {
      if (ctx.player.hand.length >= 10) return false;
      const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      if (mOffers.length === 0) return false;
      mOffers.sort((a, b) => {
        const aa = a.minion ? computeEffectiveStats(a.minion, ctx.player, [], false, ctx.catalog).attack : 0;
        const ba = b.minion ? computeEffectiveStats(b.minion, ctx.player, [], false, ctx.catalog).attack : 0;
        return ba - aa;
      });
      const stolenList = mOffers.slice(0, scale(1, self.isGolden));
      for (const stolen of stolenList) {
        if (ctx.player.hand.length >= 10) break;
        const sIdx = ctx.player.shop.indexOf(stolen);
        if (sIdx >= 0) ctx.player.shop.splice(sIdx, 1);
        if (stolen.minion) {
          ctx.addCardToHand(ctx.player, {
            uid: ctx.nextUid('hs'),
            kind: 'MINION',
            cardId: stolen.cardId,
            cost: 0,
            minion: stolen.minion,
          });
          ctx.checkAndResolveTriple(ctx.player, stolen.cardId);
        }
      }
      return true;
    },
  },
  // T2: 耐心的侦查员 (1/1) 出售时：发现一个等级1的随从。（每回合都会提升！）
  BG24_715: {
    id: 'BG24_715',
    onEndOfTurn: (_ctx, self) => {
      self.customData.scoutTier = Math.min(6, Number(self.customData.scoutTier ?? 1) + 1);
    },
    onSell: (ctx, self) => {
      const tier = Math.min(6, Number(self.customData.scoutTier ?? 1));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `耐心的侦查员：发现一个等级 ${tier} 的随从`,
            options: opts,
            effectKey: 'DISCOVER_MINION_KEEP',
          });
        }
      }
    },
  },
  // T2: 着魔的工匠 (3/3) 使命：购买5张牌，即可发现一个等级4的随从。
  BG37_001: {
    id: 'BG37_001',
    onMissionCheck: (ctx, self, event, amount) => {
      if (self.missionCompleted || event !== 'BUY_MINION') return;
      self.missionProgress += amount;
      if (self.missionProgress >= 5) {
        self.missionCompleted = true;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 4, 3, undefined, 4);
          if (opts.length > 0) {
            ctx.enqueueChoice(ctx.player, {
              kind: 'DISCOVER_MINION',
              title: '着魔的工匠：发现一个等级 4 的随从',
              options: opts,
              effectKey: 'DISCOVER_MINION_KEEP',
            });
          }
        }
      }
    },
  },
  // T3: 钢铁场地管理员 (2/2) 战吼：获取2张强固。
  BG27_000: {
    id: 'BG27_000',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(2, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_503');
    },
  },
  // T3: 新锐植物学家 (4/5) 抉择：本局酒馆法术额外+2攻；或+2血。
  BG32_237: {
    id: 'BG32_237',
    onSelfPlayed: (ctx, self) => {
      const b = scale(2, self.isGolden);
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '新锐植物学家：强化本局酒馆法术',
        sourceCardId: self.cardId,
        sourceName: '新锐植物学家',
        options: [
          { id: 'bot_atk', kind: 'CUSTOM', label: `额外 +${b} 攻击力`, description: '在本局对战中，你的酒馆法术使随从额外获得攻击力。' },
          { id: 'bot_hp', kind: 'CUSTOM', label: `额外 +${b} 生命值`, description: '在本局对战中，你的酒馆法术使随从额外获得生命值。' },
        ],
        effectKey: 'BG32_237_CHOOSE',
        effectData: { bonus: b },
      });
    },
  },
  // T3: 致命的孢子 (1/1) 烈毒
  BGS_131: {
    id: 'BGS_131',
  },
  // T4: 海礁探险者 (3/3) 战吼：发现你尚未控制的一个类型的一张随从牌。
  BG23_016: {
    id: 'BG23_016',
    onBattlecry: (ctx, self) => {
      const owned = new Set<string>();
      for (const m of ctx.player.board) {
        for (const r of getMinionRaces(m, ctx.catalog)) owned.add(r);
      }
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.races.some((r) => r !== 'NEUTRAL' && r !== 'ALL' && !owned.has(r)),
        );
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '海礁探险者：发现尚未控制类型的随从',
            options: opts,
            effectKey: 'DISCOVER_MINION_KEEP',
          });
        }
      }
    },
  },
  // T4: 蓝壳始祖龟 (3/6) 如果你输掉了上一场战斗，出售获得5枚铸币。（在 recruit.ts sellMinion 生效）
  BG24_018: {
    id: 'BG24_018',
  },
  // T4: 砰砰箱 (5/10) 嘲讽。战斗开始时：对所有其他随从造成3点伤害。（金色：触发两次）
  BG36_620: {
    id: 'BG36_620',
    onStartOfCombat: (ctx, self) => {
      const oppSide = ctx.side === 'A' ? 'B' : 'A';
      const times = scale(1, self.isGolden);
      for (let t = 0; t < times; t++) {
        for (const m of ctx.friendlyBoard.slice()) {
          if (m.uid === self.uid) continue;
          ctx.dealDamageToMinion(ctx.side, m, 3, ctx.side, self, false);
        }
        for (const m of ctx.enemyBoard.slice()) {
          ctx.dealDamageToMinion(oppSide, m, 3, ctx.side, self, false);
        }
      }
    },
  },
  // T4: 辛多雷直射手 (3/4) 圣盾。风怒。进击：移除目标的嘲讽、复生和坚韧。
  BG25_016: {
    id: 'BG25_016',
    onAttack: (_ctx, _self, target) => {
      target.baseKeywords = target.baseKeywords.filter((k) => k !== 'TAUNT' && k !== 'REBORN' && k !== 'RESILIENT');
      target.tempKeywordsUntilNextTurn = target.tempKeywordsUntilNextTurn.filter((k) => k !== 'TAUNT' && k !== 'REBORN' && k !== 'RESILIENT');
      for (const e of target.permanentEnchantments) {
        if (e.keywords) e.keywords = e.keywords.filter((k) => k !== 'TAUNT' && k !== 'REBORN' && k !== 'RESILIENT');
      }
      for (const e of target.combatEnchantments) {
        if (e.keywords) e.keywords = e.keywords.filter((k) => k !== 'TAUNT' && k !== 'REBORN' && k !== 'RESILIENT');
      }
      target.rebornUsed = true;
    },
  },
  // T4: 英勇的逆袭者 (1/10) 潜行。进击：获得目标的攻击力。
  BG34_604: {
    id: 'BG34_604',
    onAttack: (ctx, self, target) => {
      const tgtStats = computeEffectiveStats(target, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog);
      const gain = tgtStats.attack * scale(1, self.isGolden);
      if (gain > 0) ctx.addCombatBuff(ctx.side, self, gain, 0, '英勇的逆袭者');
    },
  },
  // T5: 布莱恩·铜须 (2/4) 你的战吼会触发两次。
  BG_LOE_077: {
    id: 'BG_LOE_077',
  },
  // T5: 达卡莱附魔师 (1/5) 你的回合结束效果会触发两次。
  BG26_ICC_901: {
    id: 'BG26_ICC_901',
  },
  // T5: 多面乐师 (8/6) 回合结束时：使每个类型的各一个友方随从获得+4/+3并提升此效果。（Q1/Q2：*Extra 增量模型）
  BG37_318: {
    id: 'BG37_318',
    onEndOfTurn: (ctx, self) => {
      const baseA = scale(4, self.isGolden);
      const baseH = scale(3, self.isGolden);
      const curA = baseA + Number(self.customData.musicianExtraAtk ?? 0);
      const curH = baseH + Number(self.customData.musicianExtraHp ?? 0);
      const seen = new Set<string>();
      for (const m of ctx.player.board) {
        const races = getMinionRaces(m, ctx.catalog);
        const match = races.find((r) => r !== 'NEUTRAL' && (r === 'ALL' || !seen.has(r)));
        if (match) {
          if (match !== 'ALL') seen.add(match);
          addPermBuff(ctx, m, curA, curH, '多面乐师');
        }
      }
      self.customData.musicianExtraAtk = Number(self.customData.musicianExtraAtk ?? 0) + baseA;
      self.customData.musicianExtraHp = Number(self.customData.musicianExtraHp ?? 0) + baseH;
    },
  },
  // T5: 竞技表演者 (3/4) 战吼：发现一张酒馆法术牌。
  BG28_550: {
    id: 'BG28_550',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverSpellOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3);
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_SPELL',
            title: '竞技表演者：发现一张酒馆法术牌',
            options: opts,
            effectKey: 'DISCOVER_SPELL_KEEP',
          });
        }
      }
    },
  },
  // T3: 变装盗墓贼 (4/4 中立，仅亡灵局) 战吼：消灭一个友方亡灵以获取一张它的原始版复制。
  BG28_303: {
    id: 'BG28_303',
    needsTarget: 'friendly_undead',
    onBattlecry: (ctx, _self, targetUid) => {
      const target = targetUid
        ? ctx.player.board.find((m) => m.uid === targetUid && hasTribe(m, 'UNDEAD', ctx.catalog))
        : null;
      if (!target) return;
      const ok = ctx.destroyFriendlyMinionInRecruit(ctx.player, target.uid, '变装盗墓贼');
      if (!ok) return;
      for (let i = 0; i < scale(1, _self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, target.cardId, target.isGolden);
      }
    },
  },
  // T5: 护猪牧人 (5/5 中立，仅野猪人局) 战吼：获取一张鲜血宝石。该宝石还能使野猪人获得圣盾。
  BG33_888: {
    id: 'BG33_888',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, 'BG20_GEM_DivineShield');
      }
    },
  },
  // T5: 坎格尔的学徒 (3/6) 亡语：召唤你本场战斗中最先死亡的2个机械的原始版复制。
  BGS_012: {
    id: 'BGS_012',
    onDeathrattle: (ctx, self, idx) => {
      const raw = String(ctx.friendlyPlayer.persistentData._deadMechsJson ?? '[]');
      let dead: Array<{ cardId: string; isGolden: boolean }> = [];
      try {
        dead = JSON.parse(raw);
      } catch {
        dead = [];
      }
      const n = scale(2, self.isGolden);
      for (let i = 0; i < Math.min(n, dead.length); i++) {
        ctx.summonAt(ctx.side, dead[i].cardId, idx + i, dead[i].isGolden);
      }
    },
  },
  // T5: 莽神火车王 (6/2) 亡语：消灭击杀本随从的随从。
  BG23_318: {
    id: 'BG23_318',
    onDeathrattle: (ctx, self) => {
      const killerUid = String(self.customData.killedByUid ?? '');
      const killerSide = String(self.customData.killedBySide ?? '');
      if (!killerUid) return;
      const list = killerSide === 'A' ? (ctx.side === 'A' ? ctx.friendlyBoard : ctx.enemyBoard) : (ctx.side === 'B' ? ctx.friendlyBoard : ctx.enemyBoard);
      const killer = list.find((m) => m.uid === killerUid);
      if (killer) {
        killer.markedForDeath = true;
        ctx.emit('VENOM_KILL', '莽神火车王消灭了击杀者！', { actorUid: self.uid, targetUid: killer.uid });
      }
    },
  },
  // T5: 神殿守卫 (6/8) 发动（0）：直到下回合，使另一个随从获得2个随机额外关键词。
  BG37_312: {
    id: 'BG37_312',
    activateCost: 0,
    needsTarget: 'any_other_minion',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findAnyMinionByUid(ctx.player, targetUid) : null) ??
        pickRandom(ctx.rng, ctx.player.board.filter((m) => m.uid !== self.uid));
      if (!target || target.uid === self.uid) return false;
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        ctx.grantRandomBonusKeyword(ctx.player, target, true, '神殿守卫');
      }
      return true;
    },
  },
  // T4 Darkmoon Prize Minion: 全视长者 (1/1) 战斗开始时：获得你最左边随从的攻击力和你最右边随从的生命值。
  BG33_300: {
    id: 'BG33_300',
    onStartOfCombat: (ctx, self) => {
      if (ctx.friendlyBoard.length === 0) return;
      const leftmost = ctx.friendlyBoard[0];
      const rightmost = ctx.friendlyBoard[ctx.friendlyBoard.length - 1];
      const leftStats = computeEffectiveStats(leftmost, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const rightStats = computeEffectiveStats(rightmost, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = scale(1, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, leftStats.attack * mult, rightStats.maxHealth * mult, '全视长者');
    },
  },
  // T5: 提图斯·瑞文戴尔 (1/7) 你的亡语额外触发一次。
  BG25_354: {
    id: 'BG25_354',
  },
  // T6: 巴琳达·斯通赫尔斯 (6/6) 你的以友方随从为目标的法术会施放两次。
  BG35_883: {
    id: 'BG35_883',
  },
  // T6: 螳螂妖女皇 (5/5) 烈毒。战斗开始时：你每有一个随从类型，获得+5/+5和一个随机额外关键词。（金色：双倍）
  BG22_402: {
    id: 'BG22_402',
    onStartOfCombat: (ctx, self) => {
      const tribes = getDistinctTribeCount(ctx.friendlyBoard, ctx.catalog);
      if (tribes <= 0) return;
      const mult = scale(1, self.isGolden);
      const b = 5 * mult * tribes;
      ctx.addCombatBuff(ctx.side, self, b, b, '螳螂妖女皇');
      for (let i = 0; i < tribes * mult; i++) {
        ctx.grantRandomBonusKeywordInCombat(ctx.side, self, '螳螂妖女皇');
      }
      void hasKeyword;
    },
  },
};

export function resolveNeutralChoice(
  ctx: Parameters<NonNullable<MinionScript['onBattlecry']>>[0],
  effectKey: string,
  optionId: string,
  effectData?: Record<string, number | string | boolean>,
): boolean {
  if (effectKey !== 'BG32_237_CHOOSE') return false;
  const b = Number(effectData?.bonus ?? 2);
  if (optionId === 'bot_atk') {
    ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + b;
  } else {
    ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + b;
  }
  return true;
}
