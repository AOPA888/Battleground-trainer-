import { getMinionKeywords, getMinionName, hasKeyword, hasTribe } from '../enchantments';
import { returnMinionToPool } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom } from '../rng';
import type { ChoiceOption, Keyword } from '../types';
import { addPermBuff, buffAllFriendly, findMinionByUid, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

let _allMinionScriptsRef: Record<string, MinionScript> = {};
export function setMechAllScriptsRef(ref: Record<string, MinionScript>): void {
  _allMinionScriptsRef = ref;
}

/**
 * Milestone 1 - Mechs (Patch 37.2 live pool)
 */
export const MECH_SCRIPTS: Record<string, MinionScript> = {
  // T1: 拔线机 (1/1) 圣盾。亡语：召唤一个1/1的微型机器人。
  BG29_611: {
    id: 'BG29_611',
    onDeathrattle: (ctx, self, idx) => {
      ctx.summonAt(ctx.side, 'BG_BOT_312t', idx, self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.summonMinionInRecruit(ctx.player, 'BG_BOT_312t', self.isGolden);
    },
  },
  // T1: 催眠机器人 (2/2) 磁力。在你的回合结束时，获得+1生命值。
  BG26_146: {
    id: 'BG26_146',
    onEndOfTurn: (ctx, self) => {
      addPermBuff(ctx, self, 0, scale(1, self.isGolden), '催眠机器人');
    },
  },
  // T2: 吵吵模组 (2/4) 磁力，圣盾，嘲讽
  BG_BOT_911: {
    id: 'BG_BOT_911',
  },
  // T2: 机械侏儒解译者 (3/1) 每当你使用或磁力吸附一个机械时，使其获得+3/+1。
  BG31_177: {
    id: 'BG31_177',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (hasTribe(played, 'MECHANICAL', ctx.catalog)) {
        addPermBuff(ctx, played, scale(3, self.isGolden), scale(1, self.isGolden), '机械侏儒解译者');
      }
    },
    onMagneticAttached: (ctx, self, host) => {
      addPermBuff(ctx, host, scale(3, self.isGolden), scale(1, self.isGolden), '机械侏儒解译者');
    },
  },
  // T2: 星元自动机 (3/4) 光环：每召唤过一个其他星元自动机，拥有+4/+2。
  BG_TTN_401: {
    id: 'BG_TTN_401',
  },
  // T3: 机器人发射机 (3/1) 圣盾。使命：一旦5个友方随从失去圣盾，随机获取两张磁力机械牌。
  BG37_180: {
    id: 'BG37_180',
    onFriendlyDivineShieldLostInCombat: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      const done = self.missionProgress >= 5;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '机器人发射机',
          addMissionProgress: 1,
          setMissionCompleted: done ? true : undefined,
        });
      }
      if (done) {
        self.missionCompleted = true;
        const magMechs = ctx.catalog.minions.filter(
          (m) => m.races.includes('MECHANICAL') && m.mechanics.includes('MAGNETIC') && m.techLevel <= ctx.friendlyPlayer.tavernTier,
        );
        for (let i = 0; i < scale(2, self.isGolden); i++) {
          const p = pickRandom(ctx.rng, magMechs);
          if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
        }
        ctx.emit('MISSION', '机器人发射机完成使命：获取磁力机械牌！', { side: ctx.side, actorUid: self.uid });
      }
    },
  },
  // T3: 偏折机器人 (3/2) 圣盾。在战斗阶段中，每当你召唤一个机械，便获得+2攻击力和圣盾。
  BGS_071: {
    id: 'BGS_071',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'MECHANICAL', ctx.catalog)) return;
      ctx.addCombatBuff(ctx.side, self, scale(2, self.isGolden), 0, '偏折机器人', ['DIVINE_SHIELD']);
    },
  },
  // T3: 手风琴机器人 (3/3) 磁力。在你的回合开始时，获得1枚铸币。
  BG26_147: {
    id: 'BG26_147',
    onStartOfTurn: (ctx, self) => {
      ctx.player.gold += scale(1, self.isGolden);
    },
  },
  // T3: 义肢假手 (3/1 UNDEAD/MECHANICAL) 磁力，复生
  BG_DEEP_015: {
    id: 'BG_DEEP_015',
  },
  // T3: 自动装配机 (2/2) 磁力。亡语：召唤一个星元自动机。
  BG32_172: {
    id: 'BG32_172',
    onDeathrattle: (ctx, self, idx) => {
      ctx.summonAt(ctx.side, 'BG_TTN_401', idx, self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.summonMinionInRecruit(ctx.player, 'BG_TTN_401', self.isGolden);
    },
  },
  // T4: 废铁残械 (3/4) 战吼：选择一个友方机械，发现一个机械以对其磁力吸附。
  BG29_503: {
    id: 'BG29_503',
    needsTarget: 'friendly_mech',
    onBattlecry: (ctx, self, targetUid) => {
      const host = findMinionByUid(ctx.player, targetUid) ?? ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'MECHANICAL', ctx.catalog));
      if (!host) return;
      const times = scale(1, self.isGolden);
      for (let i = 0; i < times; i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.races.includes('MECHANICAL') && d.mechanics.includes('MAGNETIC'),
        );
        if (opts.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: times > 1
            ? `废铁残械：发现磁力机械吸附至 ${getMinionName(host, ctx.catalog)}（${i + 1}/${times}）`
            : `废铁残械：发现一个磁力机械吸附至 ${getMinionName(host, ctx.catalog)}`,
          sourceCardId: 'BG29_503',
          sourceName: '废铁残械',
          options: opts,
          effectKey: 'BG29_503_DISCOVER',
          effectData: { hostUid: host.uid, isGolden: 0 },
        });
      }
    },
  },
  // T4: 附魔哨卫 (3/5) 磁力。你的酒馆法术使随从额外获得+1/+1。（在 helpers.ts getSpellStatBonus 生效）
  BG35_341: {
    id: 'BG35_341',
  },
  // T4: 救援机器人 (4/1) 嘲讽。战吼，亡语：获取一张维修作业。
  BG36_854: {
    id: 'BG36_854',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG36_624');
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG36_624' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG36_624');
    },
  },
  // T4: 神圣火花机器人 (4/1) 嘲讽。圣盾。亡语：获取一张圣洁庇护。
  BG33_809: {
    id: 'BG33_809',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG33_817' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG33_817');
    },
  },
  // T4: 硬锤英雄 (4/4) 在一个友方随从失去圣盾后，使你的随从获得+1/+1。在你磁力吸附后，提升此效果。（Q1/Q2：*Extra 增量模型）
  BG37_019: {
    id: 'BG37_019',
    onMagneticAttached: (_ctx, self) => {
      const step = scale(1, self.isGolden);
      self.customData.hammerExtra = Number(self.customData.hammerExtra ?? 0) + step;
    },
    onFriendlyDivineShieldLostInCombat: (ctx, self) => {
      const b = scale(1, self.isGolden) + Number(self.customData.hammerExtra ?? 0);
      for (const ally of ctx.friendlyBoard) {
        ctx.addCombatBuff(ctx.side, ally, b, b, '硬锤英雄');
      }
    },
  },
  // T4: 原型构筑机 (2/6) 每场战斗中，一旦你有空位，召唤一个星元自动机，并使其获得本随从的额外关键词。
  BG37_018: {
    id: 'BG37_018',
    onBoardSpaceOpened: (ctx, self) => {
      if (self.customData.protoTriggered) return;
      self.customData.protoTriggered = true;
      const bonusSet = new Set(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'VENOMOUS', 'REBORN', 'RESILIENT']);
      const kws = getMinionKeywords(self).filter((k) => bonusSet.has(k));
      const summoned = ctx.summonAt(ctx.side, 'BG_TTN_401', ctx.friendlyBoard.length, self.isGolden);
      if (summoned && kws.length > 0) {
        ctx.addCombatBuff(ctx.side, summoned, 0, 0, '原型构筑机', kws);
      }
    },
  },
  // T5: 报废废铁回收机 (6/5) 亡语：随机获取一张磁力机械牌。
  BG26_148: {
    id: 'BG26_148',
    onDeathrattle: (ctx, self) => {
      const magMechs = ctx.catalog.minions.filter(
        (m) => m.races.includes('MECHANICAL') && m.mechanics.includes('MAGNETIC') && m.techLevel <= ctx.friendlyPlayer.tavernTier,
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, magMechs);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const magMechs = ctx.catalog.minions.filter(
        (m) => m.races.includes('MECHANICAL') && m.mechanics.includes('MAGNETIC') && m.techLevel <= ctx.player.tavernTier,
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, magMechs);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },
  // T5: 防御机械体 (3/10) 嘲讽。每当本随从被攻击，使一个不同的友方随从获得圣盾。
  BG37_182: {
    id: 'BG37_182',
    onAttacked: (ctx, self) => {
      const candidates = ctx.friendlyBoard.filter((m) => m.uid !== self.uid && !hasKeyword(m, 'DIVINE_SHIELD'));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, candidates);
        if (pick) {
          ctx.addCombatBuff(ctx.side, pick, 0, 0, '防御机械体', ['DIVINE_SHIELD']);
          candidates.splice(candidates.indexOf(pick), 1);
        }
      }
    },
  },
  // T5: 废铁枪骑士 (5/5) 在你磁力吸附一个随从后，使你的随从获得+5/+5。
  BG34_175: {
    id: 'BG34_175',
    onMagneticAttached: (ctx, self) => {
      const b = scale(5, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '废铁枪骑士');
    },
  },
  // T6: 电涌圣洁庇护机 (4/8) 圣盾。在你对本随从施放法术后，施放圣洁庇护。
  BG37_173: {
    id: 'BG37_173',
    onTargetedBySpell: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG33_817', undefined, true);
      }
    },
  },
  // T6: 明光生成机 (6/6) 在一个友方随从失去圣盾后，你的酒馆法术在本局对战中使随从额外获得+2攻击力。
  BG37_178: {
    id: 'BG37_178',
    onFriendlyDivineShieldLostInCombat: (ctx, self) => {
      const a = scale(2, self.isGolden);
      ctx.friendlyPlayer.persistentData.spellBonusAtk = Number(ctx.friendlyPlayer.persistentData.spellBonusAtk ?? 0) + a;
      ctx.emit('BUFF', `明光生成机使酒馆法术永久 +${a} 攻击力`, { side: ctx.side, actorUid: self.uid });
    },
  },
};

export function resolveMechChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey !== 'BG29_503_DISCOVER') return false;
  if (allOptions) {
    for (const other of allOptions) {
      if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
        returnMinionToPool(ctx.state, other.cardId, 1);
      }
    }
  }
  if (!option.cardId) return true;
  const def = ctx.catalog.minionById[option.cardId];
  if (!def) return true;
  const host =
    findMinionByUid(ctx.player, String(effectData?.hostUid ?? '')) ??
    ctx.player.board.find((m) => hasTribe(m, 'MECHANICAL', ctx.catalog));
  if (!host) {
    returnMinionToPool(ctx.state, option.cardId, 1);
    return true;
  }
  const isGolden = Boolean(effectData?.isGolden);
  const atk = scale(def.attack, isGolden);
  const hp = scale(def.health, isGolden);
  const KNOWN_KWS = new Set<Keyword>([
    'TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'MEGA_WINDFURY', 'VENOMOUS', 'POISONOUS',
    'REBORN', 'RESILIENT', 'STEALTH', 'CLEAVE',
  ]);
  const transferKws = def.mechanics.filter((m): m is Keyword => KNOWN_KWS.has(m as Keyword));
  addPermBuff(ctx, host, atk, hp, `废铁残械·${def.name}`, transferKws.length ? transferKws : undefined);
  if (!host.magneticAttachments) host.magneticAttachments = [];
  host.magneticAttachments.push({
    cardId: def.id,
    isGolden,
    attack: atk,
    health: hp,
    keywords: transferKws,
  });
  if (transferKws.includes('DIVINE_SHIELD')) host.divineShieldBroken = false;
  for (const ally of ctx.player.board.slice()) {
    _allMinionScriptsRef[ally.cardId]?.onMagneticAttached?.(ctx, ally, host);
  }
  ctx.log(`废铁残械将 ${def.name} 磁力吸附到 ${getMinionName(host, ctx.catalog)}（+${atk}/+${hp}）`);
  return true;
}
