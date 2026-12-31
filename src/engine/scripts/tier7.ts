import { computeEffectiveStats, getMinionKeywords, getMinionRaces, getMinionTechLevel, hasTribe } from '../enchantments';
import { isMinionLegalForLobby } from '../pool';
import { pickRandom } from '../rng';
import { addPermBuff, buffTavernCurrent, buffTavernPermanent, findMinionByUid, scale } from './helpers';
import type { MinionScript } from './registry';

/**
 * All 12 Official Patch 37.2 Tier 7 Minions
 */
export const TIER7_SCRIPTS: Record<string, MinionScript> = {
  BG25_034: { // 杉德尔船长 (9/9 PIRATE) 战吼：使一个等级6或以下的友方随从变为金色。（金色：2个）
    id: 'BG25_034',
    needsTarget: 'friendly_non_golden_le6',
    onBattlecry: (ctx, self, targetUid) => {
      const makeGolden = (target: import('../types').MinionInstance) => {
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
      };
      const first =
        (targetUid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => !m.isGolden && getMinionTechLevel(m, ctx.catalog) <= 6);
      if (first && !first.isGolden && getMinionTechLevel(first, ctx.catalog) <= 6) {
        makeGolden(first);
      }
      if (self.isGolden) {
        const extra = ctx.player.board.find(
          (m) => m.uid !== first?.uid && !m.isGolden && getMinionTechLevel(m, ctx.catalog) <= 6,
        );
        if (extra) makeGolden(extra);
      }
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
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6 && isMinionLegalForLobby(m, ctx.state.activeTribes));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
    onAttack: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6 && isMinionLegalForLobby(m, ctx.activeTribes));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6 && isMinionLegalForLobby(m, ctx.activeTribes));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 6 && isMinionLegalForLobby(m, ctx.state.activeTribes));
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
  BG27_017: { // 黑曜石掠夺者 (11/11 DRAGON) 进击：对目标及一个相邻的随从造成等同于本随从攻击力的伤害。（金色：所有相邻随从）
    id: 'BG27_017',
    isRally: true,
    onAttack: (ctx, self, target) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const oppSide = ctx.side === 'A' ? 'B' : 'A';
      const dmg = st.attack;
      ctx.dealDamageToMinion(oppSide, target, dmg, ctx.side, self, false);
      const idx = ctx.enemyBoard.indexOf(target);
      const adj = [ctx.enemyBoard[idx - 1], ctx.enemyBoard[idx + 1]].filter(Boolean);
      if (self.isGolden) {
        for (const a of adj) ctx.dealDamageToMinion(oppSide, a, dmg, ctx.side, self, false);
      } else {
        const pick = pickRandom(ctx.rng, adj);
        if (pick) ctx.dealDamageToMinion(oppSide, pick, dmg, ctx.side, self, false);
      }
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
    onCastSpellInCombat: (ctx, self) => {
      const b = scale(3, self.isGolden);
      for (const m of ctx.friendlyBoard) ctx.addCombatBuff(ctx.side, m, b, b, '惧之煞');
      ctx.buffOldGodInCombat(ctx.side, b, b, '惧之煞');
    },
  },
  BG34_322: { // 坚韧的科多兽 (15/30 BEAST) 在战斗中，在你召唤一个不同的随从后，使其获得本随从的双倍最大属性值。（金色：三倍；每场战斗限3次。）
    id: 'BG34_322',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.uid === self.uid) return;
      const used = Number(self.customData.kodoUsed ?? 0);
      if (used >= 3) return;
      self.customData.kodoUsed = used + 1;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 3 : 2;
      ctx.addCombatBuff(ctx.side, summoned, st.attack * mult, st.maxHealth * mult, '坚韧的科多兽');
    },
  },
  BG31_999: { // 缝合回收者 (16/4 UNDEAD) 战斗开始时：消灭本随从左边的随从（另一只缝合回收者除外）。（金色：消灭相邻的随从。）亡语：召唤被消灭随从的完全相同的复制。
    id: 'BG31_999',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.indexOf(self);
      if (idx < 0) return;
      const targets: import('../types').MinionInstance[] = [];
      if (idx > 0) targets.push(ctx.friendlyBoard[idx - 1]);
      if (self.isGolden && idx < ctx.friendlyBoard.length - 1) targets.push(ctx.friendlyBoard[idx + 1]);
      const stitched: import('../types').StitchedSnapshotItem[] = [];
      for (const adj of targets) {
        if (!adj || adj.cardId === 'BG31_999' || adj.markedForDeath) continue;
        // Snapshot raw base + enchantments (NOT dynamic global auras like Undead Army / Goldrinn) so resummoning never double-counts auras
        const snapAtk =
          adj.baseAttack +
          adj.permanentEnchantments.reduce((s, e) => s + e.attack, 0) +
          adj.combatEnchantments.reduce((s, e) => s + e.attack, 0);
        const snapHp =
          adj.baseHealth +
          adj.permanentEnchantments.reduce((s, e) => s + e.health, 0) +
          adj.combatEnchantments.reduce((s, e) => s + e.health, 0);
        const kws = getMinionKeywords(adj);
        const safeCustom: Record<string, number | string | boolean> = {};
        for (const [k, v] of Object.entries(adj.customData ?? {})) {
          if (k === 'killedByUid' || k === 'killedBySide' || k === 'stitchedList') continue;
          safeCustom[k] = v;
        }
        stitched.push({
          cardId: adj.cardId,
          isGolden: adj.isGolden,
          atk: Math.max(0, snapAtk),
          hp: Math.max(1, snapHp),
          kws,
          races: adj.racesOverride ? [...adj.racesOverride] : undefined,
          dsLayers: adj.divineShieldLayers,
          rebornFull: adj.rebornFullHealth,
          magneticAttachments: adj.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords] })),
          customData: Object.keys(safeCustom).length > 0 ? safeCustom : undefined,
          nameOverride: adj.nameOverride,
          textOverride: adj.textOverride,
        });
        adj.markedForDeath = true;
        ctx.emit('DEATH', `缝合回收者吞噬了相邻随从并准备亡语重召`, { side: ctx.side, actorUid: self.uid, targetUid: adj.uid });
      }
      if (stitched.length > 0) {
        self.customData.stitchedList = JSON.stringify(stitched);
      }
    },
    onDeathrattle: (ctx, self, idx) => {
      if (typeof self.customData.stitchedList !== 'string') return;
      let list: import('../types').StitchedSnapshotItem[] = [];
      try {
        list = JSON.parse(self.customData.stitchedList);
      } catch {
        return;
      }
      list.forEach((item, i) => {
        if (!item || item.cardId === 'BG31_999') return;
        ctx.summonAt(ctx.side, item.cardId, idx + i, item.isGolden, {
          baseAttack: item.atk,
          baseHealth: item.hp,
          baseKeywords: [...item.kws],
          racesOverride: item.races ? [...item.races] : undefined,
          divineShieldLayers: item.dsLayers,
          rebornFullHealth: item.rebornFull,
          magneticAttachments: item.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords] })),
          customData: item.customData ? { ...item.customData } : {},
          nameOverride: item.nameOverride,
          textOverride: item.textOverride,
        });
      });
    },
  },
  BG34_950: { // 石器时代顽石 (10/10 ELEMENTAL) 发动（0）：使你在本回合中购买的下一个随从获得+30/+30并使其属性值翻倍。（金色：改为三倍）
    id: 'BG34_950',
    activateCost: 0,
    onActivate: (ctx, self) => {
      ctx.player.persistentData.nextBoughtMinionStoneStacks =
        Number(ctx.player.persistentData.nextBoughtMinionStoneStacks ?? 0) + 1;
      if (self.isGolden) {
        ctx.player.persistentData.nextBoughtMinionStoneGolden = true;
      }
      ctx.log(`石器时代顽石：你本回合购买的下一个随从将获得 +30/+30 并${self.isGolden ? '变为三倍' : '翻倍'}！`);
      return true;
    },
  },
  BG34_320: { // 最后的生物 (8/8 ALL) 进击：使每个类型的各一个友方随从永久获得+8/+8并提升此效果。（金色：触发两次）
    id: 'BG34_320',
    isRally: true,
    onAttack: (ctx, self) => {
      const repeats = self.isGolden ? 2 : 1;
      for (let r = 0; r < repeats; r++) {
        const val = 8 + Number(self.customData.lastCreatureExtra ?? 0);
        const seen = new Set<string>();
        for (const ally of ctx.friendlyBoard) {
          const races = getMinionRaces(ally, ctx.catalog);
          const match = races.find((race) => race !== 'NEUTRAL' && !seen.has(race));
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
        self.customData.lastCreatureExtra = Number(self.customData.lastCreatureExtra ?? 0) + 8;
        if (self.originUid) {
          ctx.addPermanentDelta(ctx.side, {
            originUid: self.originUid,
            addAttack: 0,
            addHealth: 0,
            sourceName: '最后的生物',
            customDataDelta: { lastCreatureExtra: 8 },
          });
        }
      }
      void hasTribe;
    },
  },
};
