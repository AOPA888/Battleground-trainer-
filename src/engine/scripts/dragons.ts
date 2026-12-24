import { computeEffectiveStats, hasTribe } from '../enchantments';
import { isSpellLegalForLobby } from '../pool';
import { pickRandom } from '../rng';
import { addPermBuff, buffAllFriendly, findMinionByUid, scale } from './helpers';
import type { MinionScript } from './registry';

const COLORFUL_WHELP_IDS = ['BG34_634t', 'BG34_635t', 'BG34_636t', 'BG34_637t', 'BG34_638t'];

/**
 * Patch 37.2 Solo Dragons + 5 Colorful Whelp tokens
 */
export const DRAGON_SCRIPTS: Record<string, MinionScript> = {
  // === TOKENS: 5 多彩幼龙 ===
  BG34_634t: { // 蓝色多彩幼龙 (4/4): 战吼：随机获取一张消耗2枚铸币的酒馆法术牌。
    id: 'BG34_634t',
    onBattlecry: (ctx, self) => {
      const pool = ctx.catalog.tavernSpells.filter(
        (s) => s.cost === 2 && s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addSpellToHand(ctx.player, p.id);
      }
    },
  },
  BG34_635t: { // 黑色多彩幼龙 (4/6): 战吼：在本局对战中，你的酒馆法术使随从额外获得+1生命值。
    id: 'BG34_635t',
    onBattlecry: (ctx, self) => {
      ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + scale(1, self.isGolden);
    },
  },
  BG34_636t: { // 绿色多彩幼龙 (3/5): 战吼：使你的其他龙获得+1/+3。
    id: 'BG34_636t',
    onBattlecry: (ctx, self) => {
      buffAllFriendly(
        ctx,
        ctx.player,
        scale(1, self.isGolden),
        scale(3, self.isGolden),
        '绿色多彩幼龙',
        (m) => m.uid !== self.uid && hasTribe(m, 'DRAGON', ctx.catalog),
      );
    },
  },
  BG34_637t: { // 青铜多彩幼龙 (5/3): 战吼：使你的其他龙获得+3/+1。
    id: 'BG34_637t',
    onBattlecry: (ctx, self) => {
      buffAllFriendly(
        ctx,
        ctx.player,
        scale(3, self.isGolden),
        scale(1, self.isGolden),
        '青铜多彩幼龙',
        (m) => m.uid !== self.uid && hasTribe(m, 'DRAGON', ctx.catalog),
      );
    },
  },
  BG34_638t: { // 红色多彩幼龙 (6/4): 战吼：在本局对战中，你的酒馆法术使随从额外获得+1攻击力。
    id: 'BG34_638t',
    onBattlecry: (ctx, self) => {
      ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + scale(1, self.isGolden);
    },
  },

  // === TIER 1 ===
  BG28_590: { // 翡翠始祖雏龙 (0/3) 在你的回合结束时，获得+1/+1。
    id: 'BG28_590',
    onEndOfTurn: (ctx, self) => {
      const b = scale(1, self.isGolden);
      addPermBuff(ctx, self, b, b, '翡翠始祖雏龙');
    },
  },
  BG35_814: { // 血色幸存飞龙 (3/3) 使命：一旦本随从的攻击力达到6点，永久获得圣盾。
    id: 'BG35_814',
    onMissionCheck: (ctx, self) => {
      if (self.missionCompleted) return;
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      if (st.attack >= 6) {
        self.missionCompleted = true;
        ctx.addBonusKeywordToMinion(ctx.player, self, 'DIVINE_SHIELD', false, '血色幸存飞龙');
      }
    },
  },

  // === TIER 2 ===
  BG37_009: { // 未来的斗士 (2/2) 在你的回合结束时，使你购买的下一张战吼随从牌的消耗减少（1）枚。（金色：下两张）
    id: 'BG37_009',
    onEndOfTurn: (ctx, self) => {
      if (self.isGolden) {
        ctx.player.persistentData.nextBattlecryDiscountCharges =
          Number(ctx.player.persistentData.nextBattlecryDiscountCharges ?? 0) + 2;
        ctx.log('未来的斗士（金色）：你购买的下两张战吼随从牌消耗各减少 1 枚铸币');
      } else {
        ctx.player.persistentData.nextBattlecryMinionCostDiscount =
          Number(ctx.player.persistentData.nextBattlecryMinionCostDiscount ?? 0) + 1;
        ctx.log('未来的斗士：你购买的下一张战吼随从牌消耗减少 1 枚铸币');
      }
    },
  },
  BG21_015: { // 泰蕾苟萨 (4/4) 本随从可永久保留战斗阶段获得的额外关键词和属性值。（在 combat.ts 实现）
    id: 'BG21_015',
  },
  BG26_963: { // 电音合成师 (3/4) 战吼，战斗开始时：使你的其他龙获得+1/+1。
    id: 'BG26_963',
    onBattlecry: (ctx, self) => {
      const b = scale(1, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '电音合成师', (m) => m.uid !== self.uid && hasTribe(m, 'DRAGON', ctx.catalog));
    },
    onStartOfCombat: (ctx, self) => {
      const b = scale(1, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        if (ally.uid !== self.uid && hasTribe(ally, 'DRAGON', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, ally, b, b, '电音合成师');
        }
      }
    },
  },

  // === TIER 3 ===
  BG31_300: { // 混响幼龙 (2/2) 战吼：对一个友方随从施放回响咆哮。
    id: 'BG31_300',
    needsTarget: 'friendly_minion',
    onBattlecry: (ctx, self, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid) ?? ctx.player.board.find((m) => m.uid !== self.uid);
      if (!t) return;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG28_814', t.uid, false);
      }
    },
  },
  BG24_500: { // 琥珀卫士 (3/2) 嘲讽。战斗开始时：使另一条友方的龙获得+2/+2和圣盾。（金色：两条其他友方的龙）
    id: 'BG24_500',
    onStartOfCombat: (ctx, self) => {
      const cands = ctx.friendlyBoard.filter((m) => m.uid !== self.uid && hasTribe(m, 'DRAGON', ctx.catalog));
      const count = scale(1, self.isGolden);
      for (let i = 0; i < count; i++) {
        const pick = pickRandom(ctx.rng, cands);
        if (pick) {
          ctx.addCombatBuff(ctx.side, pick, 2, 2, '琥珀卫士', ['DIVINE_SHIELD']);
          cands.splice(cands.indexOf(pick), 1);
        }
      }
    },
  },
  BG33_924: { // 蓝色雏龙 (1/5) 进击：在本局对战中，你的酒馆法术使随从额外获得+1生命值。
    id: 'BG33_924',
    isRally: true,
    onAttack: (ctx, self) => {
      const h = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.spellBonusHp = Number(ctx.friendlyPlayer.persistentData.spellBonusHp ?? 0) + h;
      ctx.emit('BUFF', `蓝色雏龙使酒馆法术永久 +${h} 生命值`, { side: ctx.side, actorUid: self.uid });
    },
  },

  // === TIER 4 ===
  BG29_813: { // 执念诗心龙 (2/3) 圣盾。相邻的龙可永久保留战斗阶段获得的额外关键词和属性值。（在 combat.ts 实现）
    id: 'BG29_813',
  },
  BG37_012: { // 暮光截击飞龙 (3/5) 在你的回合结束时，随机获取一张多彩幼龙。
    id: 'BG37_012',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const id = pickRandom(ctx.rng, COLORFUL_WHELP_IDS);
        if (id) ctx.addMinionToHand(ctx.player, id, false);
      }
    },
  },
  BG36_245: { // 符文奥术师 (2/4) 战斗开始时：施放闪亮的戒指，触发两次。
    id: 'BG36_245',
    onStartOfCombat: (ctx, self) => {
      // Per Q1: casts Tavern Spell twice inside combat; board buffs combat-only, tavern/scaling buffs persist!
      ctx.castCombatTavernSpell(ctx.side, 'BG28_168', self.isGolden ? 4 : 2);
    },
  },
  BG37_304: { // 越时坐骑 (4/6) 亡语，进击：获取一张回响咆哮。
    id: 'BG37_304',
    isRally: true,
    onAttack: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_814' });
      }
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_814' });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, 'BG28_814');
      }
    },
  },

  // === TIER 5 ===
  BGS_041: { // 奥术守护者卡雷苟斯 (4/12) 在你触发一个战吼后，使你的龙获得+3/+3。（在 recruit.ts 战吼触发后结算）
    id: 'BGS_041',
  },
  BG32_820: { // 火鳞囤积者 (5/5 NAGA/DRAGON) 战吼，亡语：获取一张闪亮的戒指。
    id: 'BG32_820',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_168');
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_168' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_168');
    },
  },
  BG28_595: { // 生火专家 (8/8) 在你的回合结束时，随机获取2张酒馆法术牌。
    id: 'BG28_595',
    onEndOfTurn: (ctx, self) => {
      const pool = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        const sp = pickRandom(ctx.rng, pool);
        if (sp) ctx.addSpellToHand(ctx.player, sp.id);
      }
    },
  },
  BG24_003: { // 虚空幼龙 (4/12) 在你的回合结束时，使你的龙获得+2/+1并提升此效果。（Q1/Q2：*Extra 增量模型）
    id: 'BG24_003',
    onEndOfTurn: (ctx, self) => {
      const baseA = scale(2, self.isGolden);
      const baseH = scale(1, self.isGolden);
      const atk = baseA + Number(self.customData.netherExtraAtk ?? 0);
      const hp = baseH + Number(self.customData.netherExtraHp ?? 0);
      buffAllFriendly(ctx, ctx.player, atk, hp, '虚空幼龙', (m) =>
        hasTribe(m, 'DRAGON', ctx.catalog),
      );
      self.customData.netherExtraAtk = Number(self.customData.netherExtraAtk ?? 0) + baseA;
      self.customData.netherExtraHp = Number(self.customData.netherExtraHp ?? 0) + baseH;
    },
  },
  BG31_301: { // 高效机师 (5/6) 发动（1）：触发另一个友方随从的回合结束时效果。
    id: 'BG31_301',
    activateCost: 1,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t =
        (targetUid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find(
          (m) =>
            m.uid !== self.uid &&
            (!!ctx.registry.minions[m.cardId]?.onEndOfTurn ||
              ctx.catalog.minionById[m.cardId]?.mechanics.includes('END_OF_TURN_TRIGGER') ||
              Number(m.customData.echoingRoarStacks ?? 0) > 0 ||
              Number(m.customData.dragonStormStacks ?? 0) > 0),
        );
      if (!t || t.uid === self.uid) return false;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.triggerMinionEndOfTurn(ctx.player, t);
      }
      return true;
    },
  },
  BG34_633: { // 龙族看护员 (7/4) 战吼，亡语：随机获取一张多彩幼龙。
    id: 'BG34_633',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const id = pickRandom(ctx.rng, COLORFUL_WHELP_IDS);
        if (id) ctx.addMinionToHand(ctx.player, id, false);
      }
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const id = pickRandom(ctx.rng, COLORFUL_WHELP_IDS);
        if (id) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const id = pickRandom(ctx.rng, COLORFUL_WHELP_IDS);
        if (id) ctx.addMinionToHand(ctx.player, id, false);
      }
    },
  },

  // === TIER 6 ===
  BG32_822: { // 火铸唤魔师 (8/6) 战斗开始时：使你的龙获得+2/+2。在你施放一个酒馆法术后永久提升此效果。（Q1/Q2：*Extra 增量模型）
    id: 'BG32_822',
    onCastSpell: (_ctx, self) => {
      const step = scale(2, self.isGolden);
      self.customData.fireforgedExtra = Number(self.customData.fireforgedExtra ?? 0) + step;
    },
    onStartOfCombat: (ctx, self) => {
      const b = scale(2, self.isGolden) + Number(self.customData.fireforgedExtra ?? 0);
      for (const ally of ctx.friendlyBoard) {
        if (hasTribe(ally, 'DRAGON', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, ally, b, b, '火铸唤魔师');
        }
      }
    },
  },
  BG37_011: { // 鳞甲龙君 (5/7) 发动（2）：施放巨龙风暴。在你使用一张龙牌后，复原此效果。
    id: 'BG37_011',
    activateCost: 2,
    onActivate: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG37_311', undefined, false);
      }
      return true;
    },
    onAnyMinionPlayed: (_ctx, self, played) => {
      // Check Dragon race via persistent fallback
      void played;
      if (self.customData.activatedThisTurn) {
        // Refreshed inside recruit if Dragon played (handled via onAnyCardPlayed below)
      }
    },
    onAnyCardPlayed: (ctx, self, card) => {
      if (card.kind === 'MINION' && card.minion && hasTribe(card.minion, 'DRAGON', ctx.catalog)) {
        self.customData.activatedThisTurn = false;
      }
    },
  },
};
