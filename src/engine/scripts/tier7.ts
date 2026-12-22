import { computeEffectiveStats, getMinionKeywords, getMinionRaces, getMinionTechLevel, hasTribe } from '../enchantments';
import { pickRandom } from '../rng';
import { addPermBuff, buffTavernCurrent, buffTavernPermanent, findMinionByUid, scale } from './helpers';
import type { MinionScript } from './registry';

/**
 * All 12 Official Patch 37.2 Tier 7 Minions
 */
export const TIER7_SCRIPTS: Record<string, MinionScript> = {
  BG25_034: { // 杉德尔船长 (9/9 PIRATE) 战吼：使一个等级6或以下的友方随从变为金色。
    id: 'BG25_034',
    needsTarget: 'friendly_non_golden_le6',
    onBattlecry: (ctx, self, targetUid) => {
      const target =
        (targetUid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => !m.isGolden && getMinionTechLevel(m, ctx.catalog) <= 6);
      if (!target || target.isGolden || getMinionTechLevel(target, ctx.catalog) > 6) return;
      const def = ctx.catalog.minionById[target.cardId] ?? ctx.catalog.timewarpedMinionById[target.cardId];
      target.isGolden = true;
      if (def) {
        target.baseAttack = def.goldenAttack ?? (def.attack ?? target.baseAttack) * 2;
        target.baseHealth = def.goldenHealth ?? (def.health ?? target.baseHealth) * 2;
      } else {
        target.baseAttack *= 2;
        target.baseHealth *= 2;
      }
      target.customData.activatedThisTurn = false;
      ctx.log(`杉德尔船长将 ${def?.name ?? target.cardId} 变为金色！`);
      void self;
    },
  },
  BG27_016: { // 萨格拉斯的勇士 (12/12 DEMON) 战吼，亡语：使酒馆中的随从在本局对战中获得+12/+12。
    id: 'BG27_016',
    onBattlecry: (ctx, self) => {
      const b = scale(12, self.isGolden);
      buffTavernPermanent(ctx.player, b, b);
      buffTavernCurrent(ctx, ctx.player, b, b, '萨格拉斯的勇士');
    },
    onDeathrattle: (ctx, self) => {
      const b = scale(12, self.isGolden);
      ctx.friendlyPlayer.tavernBuffAttack += b;
      ctx.friendlyPlayer.tavernBuffHealth += b;
      ctx.emit('BUFF', `萨格拉斯的勇士使酒馆永久 +${b}/+${b}`, { side: ctx.side, actorUid: self.uid });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const b = scale(12, self.isGolden);
      buffTavernPermanent(ctx.player, b, b);
      buffTavernCurrent(ctx, ctx.player, b, b, '萨格拉斯的勇士');
    },
  },
  BG34_145: { // 未来鱼人 (17/23 MURLOC) 在你的回合结束时，使你手牌中最左边的随从牌获得本随从的属性值。
    id: 'BG34_145',
    onEndOfTurn: (ctx, self) => {
      const leftmost = ctx.player.hand.find((h) => h.kind === 'MINION' && h.minion);
      if (!leftmost?.minion) return;
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      addPermBuff(ctx, leftmost.minion, st.attack * mult, st.maxHealth * mult, '未来鱼人');
    },
  },
  BG34_319: { // 莱，至高守护者 (6/6 NEUTRAL) 战吼，亡语，进击：随机获取一张等级6的随从牌。
    id: 'BG34_319',
    isRally: true,
    onBattlecry: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
    onAttack: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },
  BG36_333: { // 囚牢恶霸 (13/17 QUILBOAR) 进击：召唤一个具有本随从属性值的魔像，并使其率先攻击目标。
    id: 'BG36_333',
    isRally: true,
    onAttack: (ctx, self, target) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const idx = ctx.friendlyBoard.indexOf(self);
      const mult = scale(1, self.isGolden);
      const golem = ctx.summonAt(ctx.side, 'BG_ICC_026t', Math.max(0, idx), false, {
        nameOverride: '牢笼魔像',
        baseAttack: st.attack * mult,
        baseHealth: st.maxHealth * mult,
        racesOverride: ['QUILBOAR'],
      });
      if (golem && target && ctx.enemyBoard.includes(target)) {
        const oppSide = ctx.side === 'A' ? 'B' : 'A';
        const gSt = computeEffectiveStats(golem, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        const tSt = computeEffectiveStats(target, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog);
        ctx.dealDamageToMinion(oppSide, target, gSt.attack, ctx.side, golem, true);
        if (tSt.attack > 0) {
          ctx.dealDamageToMinion(ctx.side, golem, tSt.attack, oppSide, target, false);
        }
      }
    },
  },
  BG27_017: { // 黑曜石掠夺者 (11/11 DRAGON) 进击：对目标及一个相邻的随从造成等同于本随从攻击力的伤害。
    id: 'BG27_017',
    isRally: true,
    onAttack: (ctx, self, target) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const oppSide = ctx.side === 'A' ? 'B' : 'A';
      const dmg = st.attack * scale(1, self.isGolden);
      ctx.dealDamageToMinion(oppSide, target, dmg, ctx.side, self, false);
      const idx = ctx.enemyBoard.indexOf(target);
      const adj = [ctx.enemyBoard[idx - 1], ctx.enemyBoard[idx + 1]].filter(Boolean);
      const pick = pickRandom(ctx.rng, adj);
      if (pick) ctx.dealDamageToMinion(oppSide, pick, dmg, ctx.side, self, false);
    },
  },
  BG26_149: { // 极性B-Box拳手 (5/10 MECHANICAL) 每当你对一个不同的随从磁力吸附时，还会对本随从磁力吸附。（在 recruit.ts 联动）
    id: 'BG26_149',
  },
  BG36_111: { // 惧之煞 (10/13 ABERRATION) 每当你施放一个酒馆法术，使你的随从和神明获得+3/+3。
    id: 'BG36_111',
    onCastSpell: (ctx, self) => {
      const b = scale(3, self.isGolden);
      for (const m of ctx.player.board) addPermBuff(ctx, m, b, b, '惧之煞');
      ctx.buffOldGod(ctx.player, b, b, '惧之煞');
    },
  },
  BG34_322: { // 坚韧的科多兽 (15/30 BEAST) 在战斗中，在你召唤一个不同的随从后，使其获得本随从的双倍最大属性值。（每场战斗限3次。）
    id: 'BG34_322',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.uid === self.uid) return;
      const used = Number(self.customData.kodoUsed ?? 0);
      if (used >= 3) return;
      self.customData.kodoUsed = used + 1;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 4 : 2;
      ctx.addCombatBuff(ctx.side, summoned, st.attack * mult, st.maxHealth * mult, '坚韧的科多兽');
    },
  },
  BG31_999: { // 缝合回收者 (16/4 UNDEAD) 战斗开始时：消灭本随从左边的随从。亡语：召唤被消灭随从的完全相同的复制。
    id: 'BG31_999',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.indexOf(self);
      if (idx <= 0) return;
      const left = ctx.friendlyBoard[idx - 1];
      if (!left || left.cardId === 'BG31_999') return;
      const st = computeEffectiveStats(left, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const kws = getMinionKeywords(left);
      self.customData.stitchedCardId = left.cardId;
      self.customData.stitchedGolden = left.isGolden;
      self.customData.stitchedAtk = st.attack;
      self.customData.stitchedHp = st.maxHealth;
      self.customData.stitchedKws = JSON.stringify(kws);
      if (left.racesOverride) self.customData.stitchedRaces = JSON.stringify(left.racesOverride);
      if (left.divineShieldLayers) self.customData.stitchedDsLayers = left.divineShieldLayers;
      if (left.rebornFullHealth) self.customData.stitchedRebornFull = true;
      left.markedForDeath = true;
      ctx.emit('DEATH', `缝合回收者吞噬了左侧随从并准备亡语重召`, { side: ctx.side, actorUid: self.uid, targetUid: left.uid });
    },
    onDeathrattle: (ctx, self, idx) => {
      const cid = String(self.customData.stitchedCardId ?? '');
      if (!cid) return;
      const copies = scale(1, self.isGolden);
      let kws: import('../types').Keyword[] | undefined;
      if (typeof self.customData.stitchedKws === 'string') {
        try { kws = JSON.parse(self.customData.stitchedKws) as import('../types').Keyword[]; } catch { /* ignore */ }
      }
      let races: string[] | undefined;
      if (typeof self.customData.stitchedRaces === 'string') {
        try { races = JSON.parse(self.customData.stitchedRaces) as string[]; } catch { /* ignore */ }
      }
      for (let i = 0; i < copies; i++) {
        ctx.summonAt(ctx.side, cid, idx + i, Boolean(self.customData.stitchedGolden), {
          baseAttack: Number(self.customData.stitchedAtk ?? 1),
          baseHealth: Number(self.customData.stitchedHp ?? 1),
          baseKeywords: kws,
          racesOverride: races,
          divineShieldLayers: self.customData.stitchedDsLayers ? Number(self.customData.stitchedDsLayers) : undefined,
          rebornFullHealth: self.customData.stitchedRebornFull ? true : undefined,
        });
      }
    },
  },
  BG34_950: { // 石器时代顽石 (10/10 ELEMENTAL) 发动（0）：使你在本回合中购买的下一个随从获得+30/+30并使其属性值翻倍。
    id: 'BG34_950',
    activateCost: 0,
    onActivate: (ctx, self) => {
      ctx.player.persistentData.nextBoughtMinionStoneStacks =
        Number(ctx.player.persistentData.nextBoughtMinionStoneStacks ?? 0) + scale(1, self.isGolden);
      ctx.log('石器时代顽石：你本回合购买的下一个随从将获得 +30/+30 并翻倍！');
      return true;
    },
  },
  BG34_320: { // 最后的生物 (8/8 ALL) 进击：使每个类型的各一个友方随从永久获得+8/+8并提升此效果。
    id: 'BG34_320',
    isRally: true,
    onAttack: (ctx, self) => {
      const base = scale(8, self.isGolden);
      const val = base + Number(self.customData.lastCreatureExtra ?? 0);
      const seen = new Set<string>();
      for (const ally of ctx.friendlyBoard) {
        const races = getMinionRaces(ally, ctx.catalog);
        const match = races.find((r) => r !== 'NEUTRAL' && !seen.has(r));
        if (match) {
          seen.add(match);
          ctx.addCombatBuff(ctx.side, ally, val, val, '最后的生物');
          if (ally.originUid) {
            ctx.addPermanentDelta(ctx.side, {
              originUid: ally.originUid,
              addAttack: val,
              addHealth: val,
              sourceName: '最后的生物',
            });
          }
        }
      }
      self.customData.lastCreatureExtra = Number(self.customData.lastCreatureExtra ?? 0) + base;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '最后的生物',
          customDataDelta: { lastCreatureExtra: base },
        });
      }
      void hasTribe;
    },
  },
};
