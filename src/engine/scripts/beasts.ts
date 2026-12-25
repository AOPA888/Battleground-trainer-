import { computeEffectiveStats, getMinionName, hasTribe } from '../enchantments';
import { isMinionLegalForLobby, returnMinionToPool } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffAllFriendly, findAnyMinionByUid, findMinionByUid, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

let _beastAllScriptsRef: Record<string, MinionScript> = {};
export function setBeastAllScriptsRef(ref: Record<string, MinionScript>): void {
  _beastAllScriptsRef = ref;
}

/**
 * Milestone 1 - Beasts (Patch 37.2 live pool)
 * Excluded: BGDUO31_203 (Duos only - 狡捷灵蛇)
 */
export const BEAST_SCRIPTS: Record<string, MinionScript> = {
  // T1: 雄斑虎 (1/1) 战吼：召唤一头1/1的雌斑虎。
  BG_CFM_315: {
    id: 'BG_CFM_315',
    onBattlecry: (ctx, self) => {
      ctx.summonMinionInRecruit(ctx.player, 'BG_CFM_315t', self.isGolden);
    },
  },
  // T1: 魔刃豹 (4/1) 亡语：召唤两只0/1并具有嘲讽的豹宝宝。
  BG26_800: {
    id: 'BG26_800',
    onDeathrattle: (ctx, self, idx) => {
      for (let i = 0; i < 2; i++) {
        ctx.summonAt(ctx.side, 'BG26_800t', idx + i, self.isGolden);
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < 2; i++) {
        ctx.summonMinionInRecruit(ctx.player, 'BG26_800t', self.isGolden);
      }
    },
  },
  // T2: 哼鸣蜂鸟 (1/3) 战斗开始时：在本场战斗的剩余时间内，你的随从拥有+1攻击力。
  BG26_805: {
    id: 'BG26_805',
    onStartOfCombat: (ctx, self) => {
      const atk = scale(1, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        ctx.addCombatBuff(ctx.side, ally, atk, 0, '哼鸣蜂鸟');
      }
    },
  },
  // T2: 年轻的穆克拉 (1/1) 战吼：获取2张香蕉果盘。
  BG37_325: {
    id: 'BG37_325',
    onBattlecry: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG28_897');
    },
  },
  // T2: 下水道老鼠 (3/2) 亡语：召唤一只2/3并具有嘲讽的龟。
  BG19_010: {
    id: 'BG19_010',
    onDeathrattle: (ctx, self, idx) => {
      ctx.summonAt(ctx.side, 'BG19_010t', idx, self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.summonMinionInRecruit(ctx.player, 'BG19_010t', self.isGolden);
    },
  },
  // T3: 财宝鹦鹉 (5/5 BEAST/PIRATE) 使命：一旦本随从造成30点伤害，获取一张点金之触。
  BG36_763: {
    id: 'BG36_763',
  },
  // T3: 飞猴 (4/4) 亡语：获取2张香蕉果盘。
  BG37_326: {
    id: 'BG37_326',
    onDeathrattle: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_897' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG28_897');
    },
  },
  // T3: 机变甲虫 (3/1) 抉择：使一只野兽获得+1/+1和复生；或者+4攻击力和风怒。
  BG27_084: {
    id: 'BG27_084',
    needsTarget: 'any_beast',
    onSelfPlayed: (ctx, self, targetUid) => {
      const target =
        findAnyMinionByUid(ctx.player, targetUid) ??
        ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'BEAST', ctx.catalog)) ??
        ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion && hasTribe(o.minion, 'BEAST', ctx.catalog))?.minion;
      if (!target) return;
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: `机变甲虫：选择强化 ${getMinionName(target, ctx.catalog)}`,
        sourceCardId: self.cardId,
        sourceName: '机变甲虫',
        options: [
          {
            id: 'beetle_reborn',
            kind: 'CUSTOM',
            label: `+${scale(1, self.isGolden)}/+${scale(1, self.isGolden)} 和复生`,
            description: '使该野兽获得属性值和复生。',
          },
          {
            id: 'beetle_windfury',
            kind: 'CUSTOM',
            label: `+${scale(4, self.isGolden)} 攻击力和风怒`,
            description: '使该野兽获得攻击力和风怒。',
          },
        ],
        effectKey: 'BG27_084_CHOOSE',
        effectData: { targetUid: target.uid, isGolden: self.isGolden ? 1 : 0 },
      });
    },
  },
  // T3: 巨狼幼崽 (4/5) 战吼：获取一张戈德林的祝福。
  BG37_322: {
    id: 'BG37_322',
    onBattlecry: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG37_320');
    },
  },
  // T4: 狡诈的变色龙 (9/3) 发动（2）：发现一张亡语随从牌。直到下回合，复制其亡语。
  BG37_321: {
    id: 'BG37_321',
    activateCost: 2,
    onActivate: (ctx, self) => {
      let queued = false;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.mechanics.includes('DEATHRATTLE'),
        );
        if (opts.length === 0) break;
        queued = true;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '狡诈的变色龙：发现亡语随从并复制其亡语（直到下回合）',
          sourceCardId: 'BG37_321',
          sourceName: '狡诈的变色龙',
          options: opts,
          effectKey: 'BG37_321_DISCOVER',
          effectData: { chameleonUid: self.uid },
        });
      }
      return queued;
    },
    onDeathrattle: (ctx, self, idx) => {
      let list: string[] = [];
      if (typeof self.customData.copiedDeathrattleCardIdsJson === 'string') {
        try {
          list = JSON.parse(self.customData.copiedDeathrattleCardIdsJson);
        } catch {
          list = [];
        }
      } else if (typeof self.customData.copiedDeathrattleCardId === 'string') {
        list = [self.customData.copiedDeathrattleCardId];
      }
      for (const copiedId of list) {
        if (!copiedId || copiedId === 'BG37_321') continue;
        _beastAllScriptsRef[copiedId]?.onDeathrattle?.(ctx, self, idx);
      }
    },
  },
  // T4: 巨大的金刚鹦鹉 (4/3) 进击：触发你最左边的亡语（本随从的除外）。
  BGS_078: {
    id: 'BGS_078',
    onAttack: (ctx, self) => {
      const repeat = scale(1, self.isGolden);
      for (let r = 0; r < repeat; r++) {
        // Trigger leftmost friendly minion's deathrattle (excluding self)
        for (let i = 0; i < ctx.friendlyBoard.length; i++) {
          const ally = ctx.friendlyBoard[i];
          if (ally.uid === self.uid) continue;
          const drScript = _beastAllScriptsRef[ally.cardId];
          if (drScript?.onDeathrattle) {
            ctx.emit('DEATHRATTLE', `巨大的金刚鹦鹉触发 ${getMinionName(ally, ctx.catalog)} 的亡语`, { side: ctx.side, actorUid: self.uid, targetUid: ally.uid });
            drScript.onDeathrattle(ctx, ally, i);
            break;
          }
        }
      }
    },
  },
  // T4: 巨硕恐狼 (6/6) 进击：获取一张戈德林的祝福。
  BG37_327: {
    id: 'BG37_327',
    onAttack: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG37_320' });
    },
  },
  // T4: 猎头狮鹫 (3/5) 进击：随机获取一张野兽牌。
  BG36_204: {
    id: 'BG36_204',
    onAttack: (ctx, self) => {
      const beasts = ctx.catalog.minions.filter((m) => m.races.includes('BEAST') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const p = pickRandom(ctx.rng, beasts);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
  },
  // T4: 强大的尤尔查 (4/4) 亡语：召唤一只2/2的猿猴。（每施放一个酒馆法术都会提升！）
  BG37_330: {
    id: 'BG37_330',
    onDeathrattle: (ctx, self, idx) => {
      const spellsCast = Number(ctx.friendlyPlayer.persistentData.totalTavernSpellsCast ?? 0);
      const stat = (2 + spellsCast) * scale(1, self.isGolden);
      ctx.summonAt(ctx.side, 'BG37_330t', idx, self.isGolden, {
        baseAttack: stat,
        baseHealth: stat,
      });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const spellsCast = Number(ctx.player.persistentData.totalTavernSpellsCast ?? 0);
      const stat = (2 + spellsCast) * scale(1, self.isGolden);
      const m = ctx.summonMinionInRecruit(ctx.player, 'BG37_330t', self.isGolden);
      if (m) {
        m.baseAttack = stat;
        m.baseHealth = stat;
      }
    },
  },
  // T4: 香蕉猛猿 (3/6) 在战斗中，在你召唤一只野兽后，使其攻击力翻倍。
  BG26_802: {
    id: 'BG26_802',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'BEAST', ctx.catalog)) return;
      const mult = self.isGolden ? 2 : 1; // Normal doubles (+1x), Golden triples (+2x)
      const st = computeEffectiveStats(summoned, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      ctx.addCombatBuff(ctx.side, summoned, st.attack * mult, 0, '香蕉猛猿');
    },
  },
  // T5: 罗缇，魔暴龙形态 (10/10) 使命：造成40点伤害，随机获取一张高星随从牌。
  BG37_324: {
    id: 'BG37_324',
  },
  // T5: 深潜巨兽 (3/9) 每当你召唤野兽时，使其获得+3攻击力并永久提升此效果。
  BG35_602: {
    id: 'BG35_602',
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'BEAST', ctx.catalog)) return;
      const cur = Number(ctx.player.persistentData.deepBeastBonus ?? 3);
      addPermBuff(ctx, summoned, cur * scale(1, self.isGolden), 0, '深潜巨兽');
      ctx.player.persistentData.deepBeastBonus = cur + 1;
    },
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'BEAST', ctx.catalog)) return;
      const cur = Number(ctx.friendlyPlayer.persistentData.deepBeastBonus ?? 3);
      ctx.addCombatBuff(ctx.side, summoned, cur * scale(1, self.isGolden), 0, '深潜巨兽');
      ctx.friendlyPlayer.persistentData.deepBeastBonus = cur + 1;
    },
  },
  // T5: 蛙鸣魔法师 (3/9) 复仇（3）：你的酒馆法术在本局对战中使随从额外获得+2/+1。
  BG37_323: {
    id: 'BG37_323',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      const a = scale(2, self.isGolden);
      const h = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.spellBonusAtk = Number(ctx.friendlyPlayer.persistentData.spellBonusAtk ?? 0) + a;
      ctx.friendlyPlayer.persistentData.spellBonusHp = Number(ctx.friendlyPlayer.persistentData.spellBonusHp ?? 0) + h;
      ctx.emit('AVENGE', `蛙鸣魔法师强化了酒馆法术（+${a}/+${h}）`, { side: ctx.side, actorUid: self.uid });
    },
  },
  // T5: 下水道老鼠头目 (4/6) 亡语：召唤两只下水道老鼠。
  BG35_604: {
    id: 'BG35_604',
    onDeathrattle: (ctx, self, idx) => {
      for (let i = 0; i < 2; i++) {
        ctx.summonAt(ctx.side, 'BG19_010', idx + i, self.isGolden);
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < 2; i++) {
        ctx.summonMinionInRecruit(ctx.player, 'BG19_010', self.isGolden);
      }
    },
  },
  // T5: 阴森巨蟒 (7/7) 亡语：随机召唤2个亡语随从。
  BGS_008: {
    id: 'BGS_008',
    onDeathrattle: (ctx, self, idx) => {
      const pool = ctx.catalog.minions.filter(
        (m) => m.mechanics.includes('DEATHRATTLE') && m.id !== 'BGS_008' && isMinionLegalForLobby(m, ctx.activeTribes),
      );
      const count = scale(2, self.isGolden);
      for (let i = 0; i < count; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.summonAt(ctx.side, pick.id, idx + i, false);
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => m.mechanics.includes('DEATHRATTLE') && m.id !== 'BGS_008' && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const count = scale(2, self.isGolden);
      for (let i = 0; i < count; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.summonMinionInRecruit(ctx.player, pick.id, false);
      }
    },
  },
  // T6: 巨狼戈德林 (6/6) 亡语：在本局对战中，你的野兽拥有+6/+6（无论它们在哪）。
  BGS_018: {
    id: 'BGS_018',
    onDeathrattle: (ctx, self) => {
      const b = scale(6, self.isGolden);
      // goldrinnAtk/Hp is applied live as an aura in computeEffectiveStats; do not double-buff with addCombatBuff
      ctx.friendlyPlayer.persistentData.goldrinnAtk = Number(ctx.friendlyPlayer.persistentData.goldrinnAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.goldrinnHp = Number(ctx.friendlyPlayer.persistentData.goldrinnHp ?? 0) + b;
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const b = scale(6, self.isGolden);
      ctx.player.persistentData.goldrinnAtk = Number(ctx.player.persistentData.goldrinnAtk ?? 0) + b;
      ctx.player.persistentData.goldrinnHp = Number(ctx.player.persistentData.goldrinnHp ?? 0) + b;
    },
  },
  // T6: 年迈的枭兽 (12/8) 每当你对本随从施放法术，使你的野兽在本局对战中获得+3/+3（无论它们在哪）。
  BG37_328: {
    id: 'BG37_328',
    onTargetedBySpell: (ctx, self) => {
      const b = scale(3, self.isGolden);
      ctx.player.persistentData.goldrinnAtk = Number(ctx.player.persistentData.goldrinnAtk ?? 0) + b;
      ctx.player.persistentData.goldrinnHp = Number(ctx.player.persistentData.goldrinnHp ?? 0) + b;
      buffAllFriendly(ctx, ctx.player, 0, 0, '年迈的枭兽', (m) => hasTribe(m, 'BEAST', ctx.catalog));
      ctx.log(`年迈的枭兽使你的野兽永久获得 +${b}/+${b}`);
    },
  },
};

export function resolveBeastChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey === 'BG27_084_CHOOSE') {
    const target = findAnyMinionByUid(ctx.player, String(effectData?.targetUid ?? ''));
    if (!target) return true;
    const isGolden = Boolean(effectData?.isGolden);
    if (option.id === 'beetle_reborn') {
      addPermBuff(ctx, target, scale(1, isGolden), scale(1, isGolden), '机变甲虫', ['REBORN']);
    } else {
      addPermBuff(ctx, target, scale(4, isGolden), 0, '机变甲虫', ['WINDFURY']);
    }
    return true;
  }
  if (effectKey === 'BG37_321_DISCOVER') {
    if (allOptions) {
      for (const other of allOptions) {
        if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(ctx.state, other.cardId, 1);
        }
      }
    }
    if (!option.cardId) return true;
    ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true });
    const chameleon = findMinionByUid(ctx.player, String(effectData?.chameleonUid ?? ''));
    if (chameleon) {
      let list: string[] = [];
      if (typeof chameleon.customData.copiedDeathrattleCardIdsJson === 'string') {
        try {
          list = JSON.parse(chameleon.customData.copiedDeathrattleCardIdsJson);
        } catch {
          list = [];
        }
      }
      list.push(option.cardId);
      chameleon.customData.copiedDeathrattleCardIdsJson = JSON.stringify(list);
      chameleon.customData.copiedDeathrattleCardId = option.cardId;
      const def = ctx.catalog.minionById[option.cardId];
      ctx.log(`狡诈的变色龙复制了 ${def?.name ?? option.cardId} 的亡语（直到下回合）`);
    }
    return true;
  }
  return false;
}
