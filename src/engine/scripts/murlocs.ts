import { computeEffectiveStats, countDistinctBonusKeywords, getBattlecryMultiplier, getMinionName, hasTribe } from '../enchantments';
import { isMinionLegalForLobby, isSpellLegalForLobby, returnMinionToPool } from '../pool';
import { buildDiscoverMinionOptions, isValidTarget } from '../recruit';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffAllFriendly, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

let _murlocAllScriptsRef: Record<string, MinionScript> = {};
export function setMurlocAllScriptsRef(ref: Record<string, MinionScript>): void {
  _murlocAllScriptsRef = ref;
}

/**
 * Patch 37.2 Solo Murlocs
 */
export const MURLOC_SCRIPTS: Record<string, MinionScript> = {
  // === TIER 1 ===
  BG32_330: { // 好斗的斥候 (3/3) 战斗开始时：如果本随从在你的手牌中，召唤一个它的复制（金色为双倍属性单个复制）。
    id: 'BG32_330',
    onStartOfCombatInHand: (ctx, selfCard) => {
      if (!selfCard.minion) return;
      const st = computeEffectiveStats(selfCard.minion, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = selfCard.minion.isGolden ? 2 : 1;
      ctx.summonAt(ctx.side, selfCard.cardId, ctx.friendlyBoard.length, selfCard.minion.isGolden, {
        baseAttack: st.attack * mult,
        baseHealth: st.maxHealth * mult,
        baseKeywords: st.keywords,
      });
    },
  },
  BG31_149: { // 气泡枪手 (2/2) 战吼：获得一个随机额外关键词。
    id: 'BG31_149',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.grantRandomBonusKeyword(ctx.player, self, false, '气泡枪手');
      }
    },
  },

  // === TIER 2 ===
  BG22_202: { // 塔德 (2/2) 当你出售本随从时，随机获取一张鱼人牌。
    id: 'BG22_202',
    onSell: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => m.races.includes('MURLOC') && m.techLevel <= ctx.player.tavernTier && m.id !== self.cardId,
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },
  BG29_300: { // 巨饿冬鳍鱼人 (2/6) 嘲讽。每当本随从受到伤害，使你手牌中的一张随从牌获得+2/+1。
    id: 'BG29_300',
    onCombatDamaged: (ctx, self) => {
      const handMinions = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion);
      const pick = pickRandom(ctx.rng, handMinions);
      if (pick?.minion) {
        const a = scale(2, self.isGolden);
        const h = scale(1, self.isGolden);
        pick.minion.permanentEnchantments.push({
          id: ctx.nextUid('wf'),
          sourceName: '巨饿冬鳍鱼人',
          attack: a,
          health: h,
        });
        ctx.addPermanentDelta(ctx.side, {
          originUid: pick.uid,
          isHand: true,
          addAttack: a,
          addHealth: h,
          sourceName: '巨饿冬鳍鱼人',
        });
        ctx.emit('BUFF', `巨饿冬鳍鱼人强化了手牌 ${getMinionName(pick.minion, ctx.catalog)}（+${a}/+${h}）`, { side: ctx.side });
      }
    },
  },
  BG32_860: { // 浅鳍秘法师 (3/3) 当你出售本随从时，你的酒馆法术在本局对战中使随从额外获得+1/+1。
    id: 'BG32_860',
    onSell: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + b;
      ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + b;
    },
  },

  // === TIER 3 ===
  BG27_556: { // 凶饿的觅食者 (4/5) 每场战斗中，一旦你有空位，召唤你手牌中攻击力最高的鱼人，其登场仅限本场战斗。（金色2个）
    id: 'BG27_556',
    onBoardSpaceOpened: (ctx, self) => {
      if (self.customData.foragerTriggered) return;
      const murlocs = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion && hasTribe(h.minion, 'MURLOC', ctx.catalog));
      if (murlocs.length === 0) return;
      const sorted = murlocs.slice().sort((a, b) => {
        const aa = computeEffectiveStats(a.minion!, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack;
        const ba = computeEffectiveStats(b.minion!, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack;
        return ba - aa;
      });
      self.customData.foragerTriggered = true;
      for (const hc of sorted.slice(0, scale(1, self.isGolden))) {
        ctx.summonFromHandInCombat(ctx.side, hc.uid);
      }
    },
  },
  BG32_336: { // 戈姆蛴食客 (3/3) 嘲讽。战吼，亡语：获取一张海鲜乱炖。
    id: 'BG32_336',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG32_337');
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG32_337' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG32_337');
    },
  },
  BG37_862: { // 滑滑 (4/3) 发动（0）：选择你手牌中一张使随从获得属性值的酒馆法术牌，使其额外获得+3/+3。
    id: 'BG37_862',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const spCards = ctx.player.hand.filter((h) => h.kind === 'SPELL' && ctx.catalog.spellById[h.cardId]);
      if (spCards.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'PICK_HAND_SPELL',
        title: `滑滑：选择一张手牌酒馆法术强化 +${scale(3, self.isGolden)}/+${scale(3, self.isGolden)}`,
        sourceCardId: 'BG37_862',
        sourceName: '滑滑',
        options: spCards.map((hc, i) => ({
          id: `opt_${i}`,
          kind: 'HAND_CARD' as const,
          handUid: hc.uid,
          cardId: hc.cardId,
          label: hc.nameOverride ?? ctx.catalog.spellById[hc.cardId]?.name ?? hc.cardId,
          description: hc.textOverride ?? ctx.catalog.spellById[hc.cardId]?.text ?? '',
          techLevel: ctx.catalog.spellById[hc.cardId]?.techLevel ?? 1,
        })),
        effectKey: 'BG37_862_BUFF_SPELL',
        effectData: { bonus: scale(3, self.isGolden) },
      });
      return true;
    },
  },

  // === TIER 4 ===
  BG35_143: { // 深水酋长 (3/2) 战吼，亡语：获取一张深水族群。
    id: 'BG35_143',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG35_149');
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG35_149' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG35_149');
    },
  },
  BG37_863: { // 灰雾渗透者 (5/6) 使命：一旦本随从造成15点伤害，获取一张布莱恩的好戏。（在 combat.ts / match.ts 结算）
    id: 'BG37_863',
  },
  BG26_137: { // 裁脍鱼人 (6/6) 当本牌在你手牌中时，在你使用一张鱼人牌后，获得+6/+6。
    id: 'BG26_137',
    onHandMinionPlayed: (ctx, handMinion, played) => {
      if (!hasTribe(played, 'MURLOC', ctx.catalog)) return;
      const b = scale(6, handMinion.isGolden);
      addPermBuff(ctx, handMinion, b, b, '裁脍鱼人');
    },
  },
  BG37_864: { // 豪壮的新兵 (6/6) 战吼：使你手牌中的一张随从牌获得+6/+6。（在本回合中你每施放过一个酒馆法术都会按初始基数+6/+6提升！）
    id: 'BG37_864',
    onBattlecry: (ctx, self) => {
      const handMinions = ctx.player.hand.filter((h) => h.kind === 'MINION' && h.minion);
      const pick = pickRandom(ctx.rng, handMinions);
      if (!pick?.minion) return;
      const bonus = 6 * (1 + ctx.player.turnCounters.spellsCast) * scale(1, self.isGolden);
      addPermBuff(ctx, pick.minion, bonus, bonus, '豪壮的新兵');
    },
  },
  BG32_332: { // 鳛芙的学徒 (4/4) 在你的回合结束时，获得+2/+2和一个随机额外关键词。
    id: 'BG32_332',
    onEndOfTurn: (ctx, self) => {
      const b = scale(2, self.isGolden);
      addPermBuff(ctx, self, b, b, '鳛芙的学徒');
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.grantRandomBonusKeyword(ctx.player, self, false, '鳛芙的学徒');
      }
    },
  },

  // === TIER 5 ===
  BG34_142: { // 狂热变装鱼人 (4/5) 圣盾。战斗开始时：获得你手牌中攻击力最高的随从牌的攻击力。
    id: 'BG34_142',
    onStartOfCombat: (ctx, self) => {
      const handMinions = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion);
      if (handMinions.length === 0) return;
      const bestAtk = Math.max(
        ...handMinions.map((h) => computeEffectiveStats(h.minion!, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack),
      );
      ctx.addCombatBuff(ctx.side, self, bestAtk * scale(1, self.isGolden), 0, '狂热变装鱼人');
    },
  },
  BG36_704: { // 萨满招潮者 (6/9) 每当你对一个鱼人施放法术（不含酒馆里的鱼人；含鲜血宝石），使你手牌中和场上的鱼人获得+3/+4。
    id: 'BG36_704',
    onTargetedBySpell: () => {},
    onCastSpell: (ctx, self, spellId, targetUid) => {
      if (spellId.startsWith('BG20_GEM') || !targetUid) return; // Hand Blood Gems trigger via onBloodGemApplied (no double-trigger!)
      const target = ctx.player.board.find((m) => m.uid === targetUid);
      if (!target || !hasTribe(target, 'MURLOC', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(4, self.isGolden);
      buffAllFriendly(ctx, ctx.player, a, h, '萨满招潮者', (m) => hasTribe(m, 'MURLOC', ctx.catalog));
      for (const hc of ctx.player.hand) {
        if (hc.kind === 'MINION' && hc.minion && hasTribe(hc.minion, 'MURLOC', ctx.catalog)) {
          addPermBuff(ctx, hc.minion, a, h, '萨满招潮者');
        }
      }
    },
    onBloodGemApplied: (ctx, self, recipient) => {
      // Only friendly board Murlocs
      if (!ctx.player.board.some((m) => m.uid === recipient.uid) || !hasTribe(recipient, 'MURLOC', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(4, self.isGolden);
      buffAllFriendly(ctx, ctx.player, a, h, '萨满招潮者', (m) => hasTribe(m, 'MURLOC', ctx.catalog));
      for (const hc of ctx.player.hand) {
        if (hc.kind === 'MINION' && hc.minion && hasTribe(hc.minion, 'MURLOC', ctx.catalog)) {
          addPermBuff(ctx, hc.minion, a, h, '萨满招潮者');
        }
      }
    },
    onBloodGemAppliedInCombat: (ctx, self, recipient) => {
      if (!ctx.friendlyBoard.some((m) => m.uid === recipient.uid) || !hasTribe(recipient, 'MURLOC', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(4, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        if (hasTribe(ally, 'MURLOC', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, ally, a, h, '萨满招潮者');
        }
      }
      for (const hc of ctx.getPlayerHand(ctx.side)) {
        if (hc.kind === 'MINION' && hc.minion && hasTribe(hc.minion, 'MURLOC', ctx.catalog)) {
          hc.minion.permanentEnchantments.push({
            id: ctx.nextUid('st'),
            sourceName: '萨满招潮者',
            attack: a,
            health: h,
          });
          ctx.addPermanentDelta(ctx.side, {
            originUid: hc.uid,
            isHand: true,
            addAttack: a,
            addHealth: h,
            sourceName: '萨满招潮者',
          });
        }
      }
    },
  },
  BGS_020: { // 蛮鱼斥候 (3/2) 战吼：如果你控制着其他鱼人，发现一张鱼人牌。（金色2张）
    id: 'BGS_020',
    onBattlecry: (ctx, self) => {
      const hasOther = ctx.player.board.some((m) => m.uid !== self.uid && hasTribe(m, 'MURLOC', ctx.catalog));
      if (!hasOther) return;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.races.includes('MURLOC') && d.id !== self.cardId,
        );
        if (opts.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '蛮鱼斥候：发现一张鱼人牌',
          sourceCardId: 'BGS_020',
          sourceName: '蛮鱼斥候',
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
    },
  },
  BG37_023: { // 血鳍智者 (6/8) 在你的回合结束时，施放你手牌中最左边的酒馆法术牌的一张复制（尽可能以本随从为目标）。
    id: 'BG37_023',
    onEndOfTurn: (ctx, self) => {
      const sp = ctx.player.hand.find((h) => h.kind === 'SPELL' && ctx.catalog.spellById[h.cardId]);
      if (!sp) return;
      const spSc = ctx.registry.spells[sp.cardId];
      const req = spSc?.needsTarget;
      let targetUid: string | undefined;
      if (req && req !== 'none') {
        if (isValidTarget(ctx.player, req, self.uid, ctx.catalog)) {
          targetUid = self.uid;
        } else {
          targetUid =
            ctx.player.board.find((m) => isValidTarget(ctx.player, req, m.uid, ctx.catalog))?.uid ??
            ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion && isValidTarget(ctx.player, req, o.minion.uid, ctx.catalog))?.minion?.uid;
          if (!targetUid) return;
        }
      }
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, sp.cardId, targetUid, false);
      }
    },
  },
  BG37_022: { // 鳄鱼人园丁 (4/6) 在你使用3张随从牌后，随机获取一张等级3的酒馆法术牌。（还剩3张！）
    id: 'BG37_022',
    onAnyMinionPlayed: (ctx, self) => {
      const cnt = Number(self.customData.playedCnt ?? 0) + 1;
      if (cnt >= 3) {
        self.customData.playedCnt = 0;
        const pool = ctx.catalog.tavernSpells.filter((s) => s.techLevel === 3 && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          const sp = pickRandom(ctx.rng, pool);
          if (sp) ctx.addSpellToHand(ctx.player, sp.id);
        }
      } else {
        self.customData.playedCnt = cnt;
      }
    },
  },
  BG31_148: { // 黑客鱼人 (5/3) 战吼：使你的其他随从获得+3/+2。你的战队中每有一个不同的额外关键词，重复一次。
    id: 'BG31_148',
    onBattlecry: (ctx, self) => {
      const repeat = 1 + countDistinctBonusKeywords(ctx.player.board);
      const a = scale(3, self.isGolden) * repeat;
      const h = scale(2, self.isGolden) * repeat;
      buffAllFriendly(ctx, ctx.player, a, h, '黑客鱼人', (m) => m.uid !== self.uid);
    },
  },

  // === TIER 6 ===
  BG33_893: { // 原始鱼人画家 (3/7) 在你使用一张等级3或以下的牌后，使你的鱼人获得+4/+4。
    id: 'BG33_893',
    onAnyCardPlayed: (ctx, self, _card, tier) => {
      if (tier <= 3) {
        const b = scale(4, self.isGolden);
        buffAllFriendly(ctx, ctx.player, b, b, '原始鱼人画家', (m) => hasTribe(m, 'MURLOC', ctx.catalog));
      }
    },
  },
  BG26_354: { // 合唱鱼人 (6/6) 战斗开始时：获得你手牌中所有随从牌的属性值。
    id: 'BG26_354',
    onStartOfCombat: (ctx, self) => {
      let totA = 0;
      let totH = 0;
      for (const hc of ctx.getPlayerHand(ctx.side)) {
        if (hc.kind === 'MINION' && hc.minion) {
          const st = computeEffectiveStats(hc.minion, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
          totA += st.attack;
          totH += st.maxHealth;
        }
      }
      const mult = scale(1, self.isGolden);
      if (totA > 0 || totH > 0) {
        ctx.addCombatBuff(ctx.side, self, totA * mult, totH * mult, '合唱鱼人');
      }
    },
  },
  BG22_403: { // 小瞎眼 (8/5) 在你的回合结束时，触发相邻随从的战吼（普通各1次，金色各2次）。
    id: 'BG22_403',
    onEndOfTurn: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      if (idx < 0) return;
      const targets = [ctx.player.board[idx - 1], ctx.player.board[idx + 1]].filter(Boolean);
      const repeats = scale(1, self.isGolden) * getBattlecryMultiplier(ctx.player.board, ctx.player);
      for (const t of targets) {
        const bc = _murlocAllScriptsRef[t.cardId]?.onBattlecry;
        if (!bc) continue;
        for (let i = 0; i < repeats; i++) {
          bc(ctx, t, undefined);
        }
      }
    },
  },
};

export function resolveMurlocChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey === 'BG37_862_BUFF_SPELL') {
    const hc = ctx.player.hand.find((h) => h.uid === option.handUid);
    if (hc) {
      const bonus = Number(effectData?.bonus ?? 3);
      hc.spellBonusAtk = (hc.spellBonusAtk ?? 0) + bonus;
      hc.spellBonusHp = (hc.spellBonusHp ?? 0) + bonus;
      ctx.log(`滑滑强化了手牌法术 ${hc.nameOverride ?? hc.cardId}（额外 +${bonus}/+${bonus}）`);
    }
    return true;
  }
  if (effectKey === 'DISCOVER_MINION_KEEP' && allOptions && option.cardId) {
    for (const other of allOptions) {
      if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
        returnMinionToPool(ctx.state, other.cardId, 1);
      }
    }
  }
  return false;
}
