import { computeEffectiveStats, createMinionInstance, getBattlecryMultiplier, getMinionName, hasTribe } from '../enchantments';
import { getHumanOpponent } from '../match';
import { isMinionLegalForLobby, returnMinionToPool, returnShopToPools } from '../pool';
import { applyTavernBuffsToMinion, buildDiscoverMinionOptions, isValidTarget, makeUid } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import type { ChoiceOption } from '../types';
import { addPermBuff, buffTavernCurrent, buffTavernPermanent, findAnyMinionByUid, findMinionByUid, findShopMinionByUid } from './helpers';
import type { HeroScript, RecruitContext } from './registry';

let _minionScriptsRef: Record<string, import('./registry').MinionScript> = {};
export function setHeroMinionScriptsRef(ref: Record<string, import('./registry').MinionScript>): void {
  _minionScriptsRef = ref;
}

/**
 * Milestone 1 - 22 Iconic Active Battlegrounds Heroes (Patch 37.2 live armor & Hero Powers)
 */
export const HERO_SCRIPTS: Record<string, HeroScript> = {
  // 1. 萨鲁法尔大王 - 被动：酒馆随从+1/+1，每买3个提升
  BG20_HERO_102: {
    id: 'BG20_HERO_102',
    isPassive: true,
    onGameInit: (player) => {
      player.tavernBuffAttack += 1;
      player.tavernBuffHealth += 1;
      player.heroPowerCustomData.buyCnt = 0;
    },
    onAnyMinionBought: (ctx) => {
      const cnt = Number(ctx.player.heroPowerCustomData.buyCnt ?? 0) + 1;
      if (cnt >= 3) {
        ctx.player.heroPowerCustomData.buyCnt = 0;
        buffTavernPermanent(ctx.player, 1, 1);
        buffTavernCurrent(ctx, ctx.player, 1, 1, '为了部落！');
      } else {
        ctx.player.heroPowerCustomData.buyCnt = cnt;
      }
    },
  },
  // 2. 米尔豪斯·法力风暴 - 买随从2g，刷新2g，升本+1g
  TB_BaconShop_HERO_49: {
    id: 'TB_BaconShop_HERO_49',
    isPassive: true,
    onModifyBuyCost: (_p, kind, def) => (kind === 'MINION' ? 2 : def),
    onModifyRefreshCost: () => 2,
    onModifyUpgradeCost: (_p, def) => def + 1,
  },
  // 3. 沙德沃克 (0g 第3回合解锁) - 触发友方随从战吼
  TB_BaconShop_HERO_23: {
    id: 'TB_BaconShop_HERO_23',
    heroPowerCost: 0,
    unlockTurn: 3,
    needsTarget: 'friendly_battlecry',
    onHeroPower: (ctx, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const sc = _minionScriptsRef[t.cardId];
      if (!sc?.onBattlecry) return false;
      const mult = getBattlecryMultiplier(ctx.player.board, ctx.player);
      let bcTarget: string | undefined;
      if (sc.needsTarget && sc.needsTarget !== 'none') {
        const cands = [
          ...ctx.player.board.map((m) => m.uid),
          ...ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion).map((o) => o.minion!.uid),
        ].filter((uid) => isValidTarget(ctx.player, sc.needsTarget, uid, ctx.catalog));
        bcTarget = pickRandom(ctx.rng, cands);
      }
      for (let i = 0; i < mult; i++) {
        sc.onBattlecry(ctx, t, bcTarget);
      }
      ctx.player.turnCounters.battlecriesTriggered += mult;
      ctx.player.persistentData.totalBattlecriesTriggered =
        Number(ctx.player.persistentData.totalBattlecriesTriggered ?? 0) + mult;
      for (const ally of ctx.player.board.slice()) {
        if (ally.cardId === 'BGS_041') {
          const b = (ally.isGolden ? 6 : 3) * mult;
          for (const d of ctx.player.board) {
            if (hasTribe(d, 'DRAGON', ctx.catalog)) {
              addPermBuff(ctx, d, b, b, '奥术守护者卡雷苟斯');
            }
          }
        }
      }
      return true;
    },
  },
  // 4. 苔丝·格雷迈恩 (1g) - 刷新酒馆为上个对手战队原始复制
  TB_BaconShop_HERO_50: {
    id: 'TB_BaconShop_HERO_50',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      const lastId = ctx.player.lastOpponentId;
      const lastOpp = ctx.state.players.find((p) => p.id === lastId);
      const board = lastOpp?.lastKnownBoard?.minions;
      if (!board || board.length === 0) return false;
      returnShopToPools(ctx.state, ctx.player, false);
      ctx.player.shopFrozen = false;
      ctx.player.shop = board.slice(0, 7).map((bm) => {
        const m = createMinionInstance(ctx.nextUid('tm'), ctx.catalog, bm.cardId, false);
        const msc = _minionScriptsRef[bm.cardId];
        if (msc?.alwaysGoldenNoReward) m.isGolden = true;
        applyTavernBuffsToMinion(ctx.player, m, ctx.catalog);
        const baseCost = msc?.customBuyCost ?? 3;
        return {
          uid: ctx.nextUid('tess'),
          kind: 'MINION' as const,
          cardId: bm.cardId,
          cost: baseCost,
          frozen: false,
          minion: m,
        };
      });
      for (const ally of ctx.player.board.slice()) {
        _minionScriptsRef[ally.cardId]?.onRefresh?.(ctx, ally);
      }
      return true;
    },
  },
  // 5. 迦拉克隆 (1g) - 选择酒馆中的一个随从，另选一个更高等级的随从将其替换。
  TB_BaconShop_HERO_02: {
    id: 'TB_BaconShop_HERO_02',
    heroPowerCost: 1,
    needsTarget: 'shop_minion',
    onHeroPower: (ctx, targetUid) => {
      const cur = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (!cur) return false;
      const def = ctx.catalog.minionById[cur.cardId];
      const nextTier = Math.min(6, (def?.techLevel ?? 1) + 1);
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, nextTier, 3, undefined, nextTier);
      if (opts.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: `迦拉克隆的贪婪：发现一个等级 ${nextTier} 的随从替换`,
        sourceCardId: 'TB_BaconShop_HERO_02',
        sourceName: '迦拉克隆的贪婪',
        options: opts,
        effectKey: 'HERO_GALAKROND_REPLACE',
        effectData: {
          offerUid: cur.uid,
          oldCardId: cur.cardId,
          oldIsGolden: cur.minion?.isGolden ? 1 : 0,
          wasFrozen: cur.frozen ? 1 : 0,
        },
      });
      return true;
    },
  },
  // 6. 雷诺·杰克逊 (0g 每局1次，10甲) - 使友方随从变金色（含时空扭曲随从）
  TB_BaconShop_HERO_41: {
    id: 'TB_BaconShop_HERO_41',
    heroPowerCost: 0,
    oneTimePerGame: true,
    needsTarget: 'friendly_non_golden_minion',
    onHeroPower: (ctx, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t || t.isGolden) return false;
      const def =
        ctx.catalog.minionById[t.cardId] ??
        ctx.catalog.timewarpedMinionById[t.cardId] ??
        ctx.catalog.tier7ById[t.cardId] ??
        ctx.catalog.tokenById[t.cardId];
      t.isGolden = true;
      t.customData.activatedThisTurn = false;
      if (def) {
        t.baseAttack = def.goldenAttack ?? (def.attack ?? t.baseAttack) * 2;
        t.baseHealth = def.goldenHealth ?? (def.health ?? t.baseHealth) * 2;
      } else {
        t.baseAttack *= 2;
        t.baseHealth *= 2;
      }
      ctx.log(`要发财了！${getMinionName(t, ctx.catalog)} 变为金色！`);
      return true;
    },
  },
  // 7. 尤格-萨隆 (第3回合起回合开始随机施放酒馆法术 — Patch 37.2.1: 排除剧烈生长 BG37_901)
  TB_BaconShop_HERO_35: {
    id: 'TB_BaconShop_HERO_35',
    isPassive: true,
    unlockTurn: 3,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn < 3) return;
      const pool = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && s.id !== 'BG37_901' && (ctx.state.spellPoolMax[s.id] ?? 0) > 0,
      );
      const pick = pickRandom(ctx.rng, pool);
      if (!pick) return;
      const spSc = ctx.registry.spells[pick.id];
      const req = spSc?.needsTarget;
      let targetUid: string | undefined;
      if (req && req !== 'none') {
        const validBoard = ctx.player.board.filter((m) => isValidTarget(ctx.player, req, m.uid, ctx.catalog));
        const validShop = ctx.player.shop
          .filter((o) => o.kind === 'MINION' && o.minion && isValidTarget(ctx.player, req, o.minion.uid, ctx.catalog))
          .map((o) => o.minion!);
        const legal = [...validBoard, ...validShop];
        if (legal.length === 0) return;
        targetUid = pickRandom(ctx.rng, legal)?.uid;
      }
      ctx.castSpellEffect(ctx.player, pick.id, targetUid, true);
      ctx.log(`谜之匣随机施放了【${pick.name}】`);
    },
  },
  // 8. 至尊盗王拉法姆 (1g) - 下一场战斗获取消灭的第一个随从原始复制
  TB_BaconShop_HERO_45: {
    id: 'TB_BaconShop_HERO_45',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      ctx.player.heroPowerCustomData.rafaamActive = true;
      return true;
    },
    onEnemyDiedInCombat: (ctx, enemy) => {
      if (!ctx.friendlyPlayer.heroPowerCustomData.rafaamActive) return;
      ctx.friendlyPlayer.heroPowerCustomData.rafaamActive = false;
      if (ctx.catalog.minionById[enemy.cardId]) {
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: enemy.cardId });
      }
    },
  },
  // 9. 舞者达瑞尔 (被动) - 使用随从获得+1/+1帽子，出售传给友方随从
  TB_BaconShop_HERO_36: {
    id: 'TB_BaconShop_HERO_36',
    isPassive: true,
    onAnyMinionPlayed: (ctx, played) => {
      played.customData.darylHats = Number(played.customData.darylHats ?? 0) + 1;
      addPermBuff(ctx, played, 1, 1, '帽子戏法');
    },
    onAnyMinionSold: (ctx, sold) => {
      const hats = Number(sold.customData.darylHats ?? 0);
      if (hats <= 0) return;
      const target = pickRandom(ctx.rng, ctx.player.board);
      if (!target) return;
      target.customData.darylHats = Number(target.customData.darylHats ?? 0) + hats;
      addPermBuff(ctx, target, hats, hats, '帽子戏法传递');
    },
  },
  // 10. 玛里苟斯 (0g 每回合2次) - 随机替换为同级牌
  TB_BaconShop_HERO_58: {
    id: 'TB_BaconShop_HERO_58',
    heroPowerCost: 0,
    usesPerTurn: 2,
    needsTarget: 'shop_or_friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      const fIdx = ctx.player.board.findIndex((m) => m.uid === targetUid);
      if (fIdx >= 0) {
        const cur = ctx.player.board[fIdx];
        const tier = ctx.catalog.minionById[cur.cardId]?.techLevel ?? 1;
        const pick = pickRandom(ctx.rng, ctx.catalog.minions.filter((m) => m.techLevel === tier && m.id !== cur.cardId && isMinionLegalForLobby(m, ctx.state.activeTribes)));
        if (!pick) return false;
        ctx.player.board[fIdx] = createMinionInstance(makeUid(ctx.state, 'ml'), ctx.catalog, pick.id, cur.isGolden);
        return true;
      }
      const sIdx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (sIdx >= 0) {
        const cur = ctx.player.shop[sIdx];
        const tier = ctx.catalog.minionById[cur.cardId]?.techLevel ?? 1;
        const pick = pickRandom(ctx.rng, ctx.catalog.minions.filter((m) => m.techLevel === tier && m.id !== cur.cardId && isMinionLegalForLobby(m, ctx.state.activeTribes)));
        if (!pick) return false;
        ctx.player.shop[sIdx] = {
          uid: ctx.nextUid('ml'),
          kind: 'MINION',
          cardId: pick.id,
          cost: cur.cost,
          frozen: cur.frozen,
          minion: createMinionInstance(ctx.nextUid('mlm'), ctx.catalog, pick.id, false),
        };
        return true;
      }
      return false;
    },
  },
  // 11. 斯卡布斯·刀油 (2g) - 从你下一个对手的战队中发现一个随从的原始版复制。
  BG21_HERO_010: {
    id: 'BG21_HERO_010',
    heroPowerCost: 2,
    onHeroPower: (ctx) => {
      let opponent = null;
      if (ctx.player.isHuman) {
        opponent = getHumanOpponent(ctx.state).opponent;
      } else {
        const pair = ctx.state.pairings.find((p) => p.playerAId === ctx.player.id || p.playerBId === ctx.player.id);
        if (pair) {
          const oppId = pair.playerAId === ctx.player.id ? pair.playerBId : pair.playerAId;
          opponent = ctx.state.players.find((p) => p.id === oppId) ?? null;
        }
      }
      const srcBoard =
        opponent?.lastKnownBoard?.minions?.length
          ? opponent.lastKnownBoard.minions
          : opponent?.board.map((m) => ({ cardId: m.cardId })) ?? [];
      const seen = new Set<string>();
      const validIds: string[] = [];
      for (const bm of srcBoard) {
        if (ctx.catalog.minionById[bm.cardId] && !seen.has(bm.cardId)) {
          seen.add(bm.cardId);
          validIds.push(bm.cardId);
        }
      }
      if (validIds.length === 0) return false;
      const picked = sampleWithoutReplacement(ctx.rng, validIds, Math.min(3, validIds.length));
      const options: ChoiceOption[] = picked.map((cid, i) => {
        const def = ctx.catalog.minionById[cid]!;
        return {
          id: `opt_${i}`,
          kind: 'MINION' as const,
          cardId: def.id,
          label: def.name,
          description: def.text,
          techLevel: def.techLevel,
          attack: def.attack,
          health: def.health,
        };
      });
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '间谍探查：从下个对手战队发现原始版复制',
        sourceCardId: 'BG21_HERO_010',
        sourceName: '间谍探查',
        options,
        effectKey: 'HERO_SCABBS_DISCOVER',
      });
      return true;
    },
  },
  // 12. 格雷布 (被动) - 战斗中召唤随从获得+1/+2和嘲讽
  TB_BaconShop_HERO_95: {
    id: 'TB_BaconShop_HERO_95',
    isPassive: true,
    onFriendlySummonedInCombat: (ctx, summoned) => {
      ctx.addCombatBuff(ctx.side, summoned, 1, 2, '老树新芽', ['TAUNT']);
    },
  },
  // 13. 库尔特鲁斯·陨烬 (被动每回合1次：买3个随从获取原始复制)
  BG20_HERO_280: {
    id: 'BG20_HERO_280',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      ctx.player.heroPowerCustomData.glaiveDone = false;
      ctx.player.heroPowerCustomData.glaiveCnt = 0;
    },
    onAnyMinionBought: (ctx, bought) => {
      if (ctx.player.heroPowerCustomData.glaiveDone) return;
      const cnt = Number(ctx.player.heroPowerCustomData.glaiveCnt ?? 0) + 1;
      if (cnt >= 3) {
        ctx.player.heroPowerCustomData.glaiveDone = true;
        ctx.addMinionToHand(ctx.player, bought.cardId, false);
      } else {
        ctx.player.heroPowerCustomData.glaiveCnt = cnt;
      }
    },
  },
  // 14. 洛卡拉 (被动) - 友方随从消灭敌人后永久+1攻击力
  BG20_HERO_100: {
    id: 'BG20_HERO_100',
    isPassive: true,
    onFriendlyKillInCombat: (ctx, killer) => {
      if (killer.originUid) {
        ctx.addPermanentDelta(ctx.side, { originUid: killer.originUid, addAttack: 1, addHealth: 0, sourceName: '战斗的荣耀' });
      }
      ctx.addCombatBuff(ctx.side, killer, 1, 0, '战斗的荣耀');
    },
  },
  // 15. 钩牙船长 (0g) - 移除友方随从，发现低一级随从
  TB_BaconShop_HERO_67: {
    id: 'TB_BaconShop_HERO_67',
    heroPowerCost: 0,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      const idx = ctx.player.board.findIndex((m) => m.uid === targetUid);
      if (idx < 0) return false;
      const [removed] = ctx.player.board.splice(idx, 1);
      if (!removed.isToken) {
        returnMinionToPool(ctx.state, removed.cardId, removed.isGolden ? 3 : 1);
      }
      const tier = Math.max(1, (ctx.catalog.minionById[removed.cardId]?.techLevel ?? 1) - 1);
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
      if (opts.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: `变废为宝：发现一个等级 ${tier} 的随从`,
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
      }
      return true;
    },
  },
  // 16. 穆克拉 (被动) - 每回合开始获取2张香蕉果盘，其他所有人1张
  TB_BaconShop_HERO_38: {
    id: 'TB_BaconShop_HERO_38',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      ctx.addSpellToHand(ctx.player, 'BG28_897');
      ctx.addSpellToHand(ctx.player, 'BG28_897');
      for (const other of ctx.state.players) {
        if (other.id !== ctx.player.id && other.eliminatedTurn === null) {
          ctx.addSpellToHand(other, 'BG28_897');
        }
      }
    },
  },
  // 17. 奥拉基尔 (被动战前) - 最左侧随从获得风怒、圣盾、嘲讽
  TB_BaconShop_HERO_76: {
    id: 'TB_BaconShop_HERO_76',
    isPassive: true,
    onStartOfCombat: (ctx) => {
      if (ctx.friendlyBoard.length === 0) return;
      ctx.addCombatBuff(ctx.side, ctx.friendlyBoard[0], 0, 0, '随风而行', ['WINDFURY', 'DIVINE_SHIELD', 'TAUNT']);
    },
  },
  // 18. 巫妖王 (0g) - 直到下个回合使一个随从获得复生
  TB_BaconShop_HERO_22: {
    id: 'TB_BaconShop_HERO_22',
    heroPowerCost: 0,
    needsTarget: 'any_minion',
    onHeroPower: (ctx, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      ctx.addBonusKeywordToMinion(ctx.player, t, 'REBORN', true, '复生庇佑');
      return true;
    },
  },
  // 19. 恐龙大师布莱恩 (被动每局1次：买4个战吼获取布莱恩·铜须)
  TB_BaconShop_HERO_43: {
    id: 'TB_BaconShop_HERO_43',
    isPassive: true,
    onAnyMinionBought: (ctx, bought) => {
      if (ctx.player.heroPowerCustomData.brannDone) return;
      const def = ctx.catalog.minionById[bought.cardId];
      if (!def?.mechanics.includes('BATTLECRY')) return;
      const cnt = Number(ctx.player.heroPowerCustomData.bcCnt ?? 0) + 1;
      if (cnt >= 4) {
        ctx.player.heroPowerCustomData.brannDone = true;
        ctx.addMinionToHand(ctx.player, 'BG_LOE_077', false);
      } else {
        ctx.player.heroPowerCustomData.bcCnt = cnt;
      }
    },
  },
  // 20. 凯尔萨斯·逐日者 (被动) - 每购买3个随从获取酒馆币
  TB_BaconShop_HERO_60: {
    id: 'TB_BaconShop_HERO_60',
    isPassive: true,
    onAnyMinionBought: (ctx) => {
      const cnt = Number(ctx.player.heroPowerCustomData.buyCnt ?? 0) + 1;
      if (cnt >= 3) {
        ctx.player.heroPowerCustomData.buyCnt = 0;
        ctx.addSpellToHand(ctx.player, 'BG28_810');
      } else {
        ctx.player.heroPowerCustomData.buyCnt = cnt;
      }
    },
  },
  // 21. 帕奇维克 (被动) - 开局额外30生命值 (Patch 37.2 base health in JSON is already 60)
  TB_BaconShop_HERO_34: {
    id: 'TB_BaconShop_HERO_34',
    isPassive: true,
    onGameInit: (player) => {
      if (player.health <= 30) {
        player.health += 30;
        player.maxHealth += 30;
      }
    },
  },
  // 22. 范达尔·雷矛 (被动第7回合解锁) - 战斗中有空位时最优先召唤生命值最高随从的复制
  BG22_HERO_003: {
    id: 'BG22_HERO_003',
    isPassive: true,
    unlockTurn: 7,
    onStartOfCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData._vanndarTriggered = false;
      if (ctx.turn < 7) return;
      const board = ctx.friendlyBoard;
      if (board.length === 0 || board.length >= 7) return;
      ctx.friendlyPlayer.persistentData._vanndarTriggered = true;
      const best = board.slice().sort((a, b) => {
        const ah = computeEffectiveStats(a, ctx.friendlyPlayer, board, true, ctx.catalog).maxHealth;
        const bh = computeEffectiveStats(b, ctx.friendlyPlayer, board, true, ctx.catalog).maxHealth;
        return bh - ah;
      })[0];
      if (!best) return;
      const st = computeEffectiveStats(best, ctx.friendlyPlayer, board, true, ctx.catalog);
      const clone = ctx.summonAt(ctx.side, best.cardId, board.length, best.isGolden, {
        baseAttack: st.attack,
        baseHealth: st.maxHealth,
        baseKeywords: st.keywords,
      });
      if (clone) {
        const bestName = ctx.catalog.minionById[best.cardId]?.name ?? best.cardId;
        ctx.emit('SUMMON', `雷矛之力：召唤了 ${bestName} (${st.attack}/${st.maxHealth}) 的复制！`, {
          side: ctx.side,
          actorUid: clone.uid,
        });
      }
    },
    onBoardSpaceOpened: (ctx) => {
      if (ctx.turn < 7) return;
      if (ctx.friendlyPlayer.persistentData._vanndarTriggered) return;
      const board = ctx.friendlyBoard;
      if (board.length === 0 || board.length >= 7) return;
      ctx.friendlyPlayer.persistentData._vanndarTriggered = true;
      const best = board.slice().sort((a, b) => {
        const ah = computeEffectiveStats(a, ctx.friendlyPlayer, board, true, ctx.catalog).maxHealth;
        const bh = computeEffectiveStats(b, ctx.friendlyPlayer, board, true, ctx.catalog).maxHealth;
        return bh - ah;
      })[0];
      if (!best) return;
      const st = computeEffectiveStats(best, ctx.friendlyPlayer, board, true, ctx.catalog);
      const clone = ctx.summonAt(ctx.side, best.cardId, board.length, best.isGolden, {
        baseAttack: st.attack,
        baseHealth: st.maxHealth,
        baseKeywords: st.keywords,
      });
      if (clone) {
        const bestName = ctx.catalog.minionById[best.cardId]?.name ?? best.cardId;
        ctx.emit('SUMMON', `雷矛之力：召唤了 ${bestName} (${st.attack}/${st.maxHealth}) 的复制！`, {
          side: ctx.side,
          actorUid: clone.uid,
        });
      }
    },
  },
};

export function resolveHeroChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey === 'HERO_GALAKROND_REPLACE') {
    if (allOptions) {
      for (const other of allOptions) {
        if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(ctx.state, other.cardId, 1);
        }
      }
    }
    const oldCardId = String(effectData?.oldCardId ?? '');
    const oldIsGolden = Boolean(effectData?.oldIsGolden);
    if (oldCardId && ctx.catalog.minionById[oldCardId]) {
      returnMinionToPool(ctx.state, oldCardId, oldIsGolden ? 3 : 1);
    }
    if (!option.cardId) return true;
    const m = createMinionInstance(ctx.nextUid('gm'), ctx.catalog, option.cardId, false);
    const msc = _minionScriptsRef[option.cardId];
    if (msc?.alwaysGoldenNoReward) m.isGolden = true;
    applyTavernBuffsToMinion(ctx.player, m, ctx.catalog);
    const cost = msc?.customBuyCost ?? 3;
    const offerUid = String(effectData?.offerUid ?? '');
    const nextOffer = {
      uid: ctx.nextUid('gal'),
      kind: 'MINION' as const,
      cardId: option.cardId,
      cost,
      frozen: false,
      minion: m,
    };
    const sIdx = ctx.player.shop.findIndex((o) => o.uid === offerUid);
    if (sIdx >= 0) ctx.player.shop[sIdx] = nextOffer;
    else ctx.player.shop.push(nextOffer);
    ctx.player.shopFrozen = ctx.player.shop.some((o) => o.frozen);
    ctx.log(`迦拉克隆的贪婪：将酒馆随从替换为 ${getMinionName(m, ctx.catalog)}`);
    return true;
  }

  if (effectKey === 'HERO_SCABBS_DISCOVER') {
    if (option.cardId) {
      ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true });
      const def = ctx.catalog.minionById[option.cardId];
      if (def) ctx.log(`间谍探查：发现 ${def.name}`);
    }
    return true;
  }

  return false;
}

void findShopMinionByUid;
