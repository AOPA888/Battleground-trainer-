import { computeEffectiveStats, getMinionDef, hasKeyword, hasTribe } from '../enchantments';
import { returnMinionToPool } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffAllFriendly, findAnyMinionByUid, findMinionByUid, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

/**
 * Patch 37.2 Solo Undead
 */
export const UNDEAD_SCRIPTS: Record<string, MinionScript> = {
  // === TIER 1 ===
  BG25_001: { // 复活的骑兵 (2/1) 嘲讽，复生
    id: 'BG25_001',
  },
  BG28_300: { // 无害的骨颅 (1/1) 亡语：召唤两个1/1的骷髅。（金色：四个普通骷髅）
    id: 'BG28_300',
    onDeathrattle: (ctx, self, idx) => {
      const count = self.isGolden ? 4 : 2;
      for (let i = 0; i < count; i++) ctx.summonAt(ctx.side, 'BG_ICC_026t', idx + i, false);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const count = self.isGolden ? 4 : 2;
      for (let i = 0; i < count; i++) ctx.summonMinionInRecruit(ctx.player, 'BG_ICC_026t', false);
    },
  },

  // === TIER 2 ===
  BG37_041: { // 巡逻石像鬼 (3/3) 战吼：获取一张邪恶仪式。
    id: 'BG37_041',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG37_900');
    },
  },
  BG25_011: { // 死亡群居蛛魔 (1/4) 战吼：在本局对战中，你的亡灵拥有+1攻击力（无论它们在哪）。
    id: 'BG25_011',
    onBattlecry: (ctx, self) => {
      ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + scale(1, self.isGolden);
    },
  },
  BG25_022: { // 血色骷髅 (2/1) 复生。亡语：使一个友方亡灵获得+1/+2。
    id: 'BG25_022',
    onDeathrattle: (ctx, self) => {
      const cands = ctx.friendlyBoard.filter((m) => hasTribe(m, 'UNDEAD', ctx.catalog));
      const pick = pickRandom(ctx.rng, cands);
      if (pick) ctx.addCombatBuff(ctx.side, pick, scale(1, self.isGolden), scale(2, self.isGolden), '血色骷髅');
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const cands = ctx.player.board.filter((m) => hasTribe(m, 'UNDEAD', ctx.catalog));
      const pick = pickRandom(ctx.rng, cands);
      if (pick) addPermBuff(ctx, pick, scale(1, self.isGolden), scale(2, self.isGolden), '血色骷髅');
    },
  },

  // === TIER 3 ===
  BG37_042: { // 地穴爬行者 (5/6) 使命：一旦15个友方随从死亡，在本局对战中你的亡灵拥有+10攻击力。（还剩15个！）
    id: 'BG37_042',
    onFriendlyMinionDiedInRecruit: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      if (self.missionProgress >= 15) {
        self.missionCompleted = true;
        const b = scale(10, self.isGolden);
        ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + b;
        ctx.log(`使命完成：地穴爬行者使你的亡灵永久拥有 +${b} 攻击力！`);
      }
    },
    onFriendlyMinionDiedInCombat: (ctx, self) => {
      if (self.originUid && !self.missionCompleted) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '地穴爬行者',
          addMissionProgress: 1,
        });
      }
    },
  },
  BG37_870: { // 墓地潜伏者 (5/5) 发动（0）：消灭一个其他友方亡灵以获得2枚铸币。
    id: 'BG37_870',
    activateCost: 0,
    needsTarget: 'other_friendly_undead',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'UNDEAD', ctx.catalog));
      if (!target || target.uid === self.uid || !hasTribe(target, 'UNDEAD', ctx.catalog)) return false;
      const ok = ctx.destroyFriendlyMinionInRecruit(ctx.player, target.uid, '墓地潜伏者');
      if (ok) ctx.player.gold += scale(2, self.isGolden);
      return ok;
    },
  },
  BG25_010: { // 断手被遗忘者 (2/1) 亡语：召唤一只2/1并具有复生的手。（金色：两只普通手）
    id: 'BG25_010',
    onDeathrattle: (ctx, self, idx) => {
      const count = self.isGolden ? 2 : 1;
      for (let i = 0; i < count; i++) ctx.summonAt(ctx.side, 'BG25_010t', idx + i, false);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const count = self.isGolden ? 2 : 1;
      for (let i = 0; i < count; i++) ctx.summonMinionInRecruit(ctx.player, 'BG25_010t', false);
    },
  },
  BG28_309: { // 木乃伊工匠 (5/2) 亡语：使一个不同的友方亡灵获得复生。
    id: 'BG28_309',
    onDeathrattle: (ctx, self) => {
      const cands = ctx.friendlyBoard.filter((m) => m.uid !== self.uid && hasTribe(m, 'UNDEAD', ctx.catalog) && !hasKeyword(m, 'REBORN'));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, cands);
        if (pick) {
          ctx.addCombatBuff(ctx.side, pick, 0, 0, '木乃伊工匠', ['REBORN']);
          cands.splice(cands.indexOf(pick), 1);
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const cands = ctx.player.board.filter((m) => m.uid !== self.uid && hasTribe(m, 'UNDEAD', ctx.catalog) && !hasKeyword(m, 'REBORN'));
      const times = scale(1, self.isGolden);
      for (let i = 0; i < times && cands.length > 0; i++) {
        const pick = pickRandom(ctx.rng, cands);
        if (pick) {
          ctx.addBonusKeywordToMinion(ctx.player, pick, 'REBORN', false, '木乃伊工匠');
          const idx = cands.indexOf(pick);
          if (idx >= 0) cands.splice(idx, 1);
        }
      }
    },
  },

  // === TIER 4 ===
  BG37_110: { // 化骨亡灵 (4/4) 每当你对本随从施放法术，召唤一个1/1的骷髅（每回合限3次。）
    id: 'BG37_110',
    onTargetedBySpell: (ctx, self) => {
      const used = Number(self.customData.boneSpellsThisTurn ?? 0);
      if (used >= 3) return;
      self.customData.boneSpellsThisTurn = used + 1;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.summonMinionInRecruit(ctx.player, 'BG_ICC_026t', false);
      }
    },
  },
  BG32_340: { // 噬渊施法者 (4/5) 战吼：消灭一个友方亡灵以发现一张亡灵牌。
    id: 'BG32_340',
    needsTarget: 'other_friendly_undead',
    onBattlecry: (ctx, self, targetUid) => {
      const target = targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null;
      if (!target || !hasTribe(target, 'UNDEAD', ctx.catalog)) return;
      ctx.destroyFriendlyMinionInRecruit(ctx.player, target.uid, '噬渊施法者');
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3, (d) => d.races.includes('UNDEAD') || d.races.includes('ALL'));
        if (opts.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '噬渊施法者：发现一张亡灵牌',
          sourceCardId: 'BG32_340',
          sourceName: '噬渊施法者',
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
    },
  },
  BG37_871: { // 惊悚管理员 (5/4) 发动（1）：对另一个亡灵施放邪恶仪式。
    id: 'BG37_871',
    activateCost: 1,
    needsTarget: 'any_other_undead',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findAnyMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'UNDEAD', ctx.catalog));
      if (!target || target.uid === self.uid || !hasTribe(target, 'UNDEAD', ctx.catalog)) return false;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG37_900', target.uid, false);
      }
      return true;
    },
  },
  BG34_690: { // 疫病行尸 (6/3) 亡语：你的亡灵拥有+3攻击力。（如果在战斗之外触发，改为+6！）
    id: 'BG34_690',
    onDeathrattle: (ctx, self) => {
      const a = scale(3, self.isGolden);
      ctx.friendlyPlayer.persistentData.undeadArmyAtk = Number(ctx.friendlyPlayer.persistentData.undeadArmyAtk ?? 0) + a;
      ctx.emit('BUFF', `疫病行尸使你的亡灵永久 +${a} 攻击力`, { side: ctx.side, actorUid: self.uid });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const a = scale(6, self.isGolden);
      ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + a;
      ctx.log(`疫病行尸（战斗外）：你的亡灵永久 +${a} 攻击力！`);
    },
  },
  BG37_039: { // 萨隆邪铁巨怪 (4/6) 每当你即将召唤放不下的随从，使你生命值最高的随从获得+12/+12。
    id: 'BG37_039',
    onSummonOverflow: (ctx, self) => {
      const best = ctx.friendlyBoard
        .slice()
        .sort(
          (a, b) =>
            computeEffectiveStats(b, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth -
            computeEffectiveStats(a, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth,
        )[0];
      if (best) {
        const b = scale(12, self.isGolden);
        ctx.addCombatBuff(ctx.side, best, b, b, '萨隆邪铁巨怪');
      }
    },
    onRecruitSummonOverflow: (ctx, self) => {
      const best = ctx.player.board
        .slice()
        .sort(
          (a, b) =>
            computeEffectiveStats(b, ctx.player, ctx.player.board, false, ctx.catalog).maxHealth -
            computeEffectiveStats(a, ctx.player, ctx.player.board, false, ctx.catalog).maxHealth,
        )[0];
      if (best) addPermBuff(ctx, best, scale(12, self.isGolden), scale(12, self.isGolden), '萨隆邪铁巨怪');
    },
  },

  // === TIER 5 ===
  BG34_694: { // 冬拥食尸鬼 (5/3) 亡语：获取一张惊扰墓穴。
    id: 'BG34_694',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG34_888' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG34_888');
    },
  },
  BG37_876: { // 被缚的影魔 (4/8) 每当一个友方亡语随从死亡，你的亡灵在本局对战中拥有+3攻击力。
    id: 'BG37_876',
    onFriendlyMinionDiedInRecruit: (ctx, self, dead) => {
      const def = getMinionDef(ctx.catalog, dead.cardId);
      const hasDR =
        !!def?.mechanics?.includes('DEATHRATTLE') ||
        Number(dead.customData.extraSkeletonDeathrattles ?? 0) > 0 ||
        Number(dead.customData.extraElemDeathrattles ?? 0) > 0 ||
        Number(dead.customData.nightmareStacks ?? 0) > 0 ||
        !!dead.customData.extraCoinDeathrattle;
      if (!hasDR) return;
      const a = scale(3, self.isGolden);
      ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + a;
      ctx.log(`被缚的影魔使你的亡灵永久 +${a} 攻击力`);
    },
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      const def = getMinionDef(ctx.catalog, dead.cardId);
      const hasDR =
        !!def?.mechanics?.includes('DEATHRATTLE') ||
        Number(dead.customData.extraSkeletonDeathrattles ?? 0) > 0 ||
        Number(dead.customData.extraElemDeathrattles ?? 0) > 0 ||
        Number(dead.customData.nightmareStacks ?? 0) > 0 ||
        !!dead.customData.extraCoinDeathrattle;
      if (!hasDR) return;
      const a = scale(3, self.isGolden);
      ctx.friendlyPlayer.persistentData.undeadArmyAtk = Number(ctx.friendlyPlayer.persistentData.undeadArmyAtk ?? 0) + a;
      ctx.emit('BUFF', `被缚的影魔使你的亡灵永久 +${a} 攻击力`, { side: ctx.side, actorUid: self.uid });
    },
  },
  BG30_124: { // 雷鸣憎恶 (2/6) 每当你召唤一个亡灵，永久获得+3/+3。（如果放不下，改为+9/+9！）
    id: 'BG30_124',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'UNDEAD', ctx.catalog)) return;
      const b = scale(3, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, b, b, '雷鸣憎恶');
      if (self.originUid) ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: b, addHealth: b, sourceName: '雷鸣憎恶' });
    },
    onSummonOverflow: (ctx, self, attemptedCardId) => {
      const def = ctx.catalog.minionById[attemptedCardId] ?? ctx.catalog.tokenById[attemptedCardId];
      if (!def || !('races' in def) || !def.races?.includes('UNDEAD')) return;
      const b = scale(9, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, b, b, '雷鸣憎恶（满场）');
      if (self.originUid) ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: b, addHealth: b, sourceName: '雷鸣憎恶' });
    },
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (hasTribe(summoned, 'UNDEAD', ctx.catalog)) {
        const b = scale(3, self.isGolden);
        addPermBuff(ctx, self, b, b, '雷鸣憎恶');
      }
    },
    onRecruitSummonOverflow: (ctx, self, attemptedCardId) => {
      const def = ctx.catalog.minionById[attemptedCardId] ?? ctx.catalog.tokenById[attemptedCardId];
      if (!def || !('races' in def) || !def.races?.includes('UNDEAD')) return;
      const b = scale(9, self.isGolden);
      addPermBuff(ctx, self, b, b, '雷鸣憎恶');
    },
  },

  // === TIER 6 ===
  BG30_129: { // 古墓捣蛋鬼 (4/10) 每当你即将召唤放不下的随从，使你的随从永久获得+3/+2。
    id: 'BG30_129',
    onSummonOverflow: (ctx, self) => {
      const a = scale(3, self.isGolden);
      const h = scale(2, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        ctx.addCombatBuff(ctx.side, ally, a, h, '古墓捣蛋鬼');
        if (ally.originUid) {
          ctx.addPermanentDelta(ctx.side, { originUid: ally.originUid, addAttack: a, addHealth: h, sourceName: '古墓捣蛋鬼' });
        }
      }
    },
    onRecruitSummonOverflow: (ctx, self) => {
      buffAllFriendly(ctx, ctx.player, scale(3, self.isGolden), scale(2, self.isGolden), '古墓捣蛋鬼');
    },
  },
  BG31_835: { // 致命打击者 (8/8) 复仇（4）：随机获取一张亡灵牌。亡语：从你的手牌中召唤它，其登场仅限本场战斗。（金色2张）
    id: 'BG31_835',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => (m.races.includes('UNDEAD') || m.races.includes('ALL')) && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      let list: string[] = [];
      try {
        list = JSON.parse(String(self.customData.lastAvengeUndeadJson ?? '[]'));
      } catch {
        list = [];
      }
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) {
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.id });
          list.push(pick.id);
        }
      }
      self.customData.lastAvengeUndeadJson = JSON.stringify(list);
    },
    onDeathrattle: (ctx, self, idx) => {
      let list: string[] = [];
      try {
        list = JSON.parse(String(self.customData.lastAvengeUndeadJson ?? '[]'));
      } catch {
        list = [];
      }
      list.forEach((cid, i) => {
        if (cid) ctx.summonAt(ctx.side, cid, idx + i, false);
      });
    },
  },
  BG34_692: { // 被遗忘者纺织工 (3/8) 在你施放一个酒馆法术后，你的亡灵在本局对战中拥有+3攻击力。
    id: 'BG34_692',
    onCastSpell: (ctx, self) => {
      ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + scale(3, self.isGolden);
    },
  },
};

export function resolveUndeadChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  _effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey === 'DISCOVER_MINION_KEEP' && allOptions && option.cardId) {
    for (const other of allOptions) {
      if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
        returnMinionToPool(ctx.state, other.cardId, 1);
      }
    }
  }
  return false;
}
