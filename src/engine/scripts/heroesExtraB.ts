import { MAX_HAND_SIZE, isHeroLegalForLobby } from '../constants';
import {
  computeEffectiveStats,
  createMinionInstance,
  getMinionDef,
  getMinionRaces,
  hasTribe,
} from '../enchantments';
import { getHumanOpponent } from '../match';
import { drawMinionFromPool, isMinionLegalForLobby, isSpellLegalForLobby, returnMinionToPool, returnShopToPools } from '../pool';
import { applyTavernBuffsToMinion, buildDiscoverMinionOptions, sellMinion } from '../recruit';
import { nextFloat, nextInt, pickRandom, sampleWithoutReplacement } from '../rng';
import {
  applyDarkGiftToMinion,
  attachDarkGiftsToOptions,
  enqueueDarkmoonPrizeChoice,
  openTimewarpSession,
} from '../timewarped';
import {
  advanceDenathriusQuest,
  applyDenathriusQuestPick,
  enqueueDenathriusQuestChoice,
  runDenathriusRewardStartOfTurn,
} from '../quests';
import type { ActiveCatalog, ChoiceOption } from '../types';
import { addPermBuff, findAnyMinionByUid, findMinionByUid } from './helpers';
import type { HeroScript, RecruitContext } from './registry';

function cardNameByIdB(catalog: ActiveCatalog, cardId: string): string {
  return getMinionDef(catalog, cardId)?.name ?? cardId;
}

function pickPoolMinionB(
  ctx: RecruitContext,
  maxTier: number,
  tribe?: string,
  exactTier?: number,
): string | null {
  const pool = ctx.catalog.minions.filter((m) => {
    if (exactTier !== undefined ? m.techLevel !== exactTier : m.techLevel > maxTier) return false;
    if (!isMinionLegalForLobby(m, ctx.state.activeTribes)) return false;
    if (tribe && !m.races.includes(tribe) && !m.races.includes('ALL')) return false;
    return true;
  });
  const chosen = pickRandom(ctx.rng, pool);
  if (chosen) return chosen.id;
  if (tribe) {
    const fallback = ctx.catalog.minions.filter(
      (m) => isMinionLegalForLobby(m, ctx.state.activeTribes) && (exactTier !== undefined ? m.techLevel === exactTier : m.techLevel <= maxTier),
    );
    return pickRandom(ctx.rng, fallback)?.id ?? null;
  }
  return null;
}

export const HERO_SCRIPTS_EXTRA_B: Record<string, HeroScript> = {
  // 46. 米尔菲丝·法力风暴 (1g, 4本解锁) - 发现一个磁力机械
  TB_BaconShop_HERO_17: {
    id: 'TB_BaconShop_HERO_17',
    heroPowerCost: 1,
    unlockTier: 4,
    onHeroPower: (ctx) => {
      const magMechs = ctx.catalog.minions.filter(
        (m) =>
          m.techLevel <= ctx.player.tavernTier &&
          m.races.includes('MECHANICAL') &&
          m.mechanics.includes('MAGNETIC') &&
          isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const mapOpt = (m: typeof magMechs[number]): ChoiceOption => ({
        id: m.id,
        kind: 'MINION',
        cardId: m.id,
        label: m.name,
        description: m.text,
        techLevel: m.techLevel,
        attack: m.attack,
        health: m.health,
      });
      let opts: ChoiceOption[] = sampleWithoutReplacement(ctx.rng, magMechs, Math.min(3, magMechs.length)).map(mapOpt);
      if (opts.length < 3) {
        const used = new Set(opts.map((o) => o.cardId));
        opts.push(
          ...buildDiscoverMinionOptions(
            ctx.state,
            ctx.catalog,
            ctx.player.tavernTier,
            3 - opts.length,
            (d) => !used.has(d.id) && (d.races.includes('MECHANICAL') || d.races.includes('ALL')),
          ),
        );
      }
      if (opts.length < 3) {
        const used = new Set(opts.map((o) => o.cardId));
        opts.push(
          ...buildDiscoverMinionOptions(
            ctx.state,
            ctx.catalog,
            ctx.player.tavernTier,
            3 - opts.length,
            (d) => !used.has(d.id),
          ),
        );
      }
      if (opts.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '米尔菲丝·法力风暴：发现一个磁力机械',
        sourceCardId: 'TB_BaconShop_HERO_17',
        options: opts,
        allEligibleOptions: magMechs.length > 0 ? magMechs.map(mapOpt) : undefined,
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 47. 米罗克 - 第5回合前往小型时空扭曲
  BG34_HERO_004: {
    id: 'BG34_HERO_004',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 5 && !ctx.player.heroPowerCustomData.mirokDone) {
        ctx.player.heroPowerCustomData.mirokDone = true;
        openTimewarpSession(ctx.state, ctx.player, 'MINOR', ctx.catalog);
        ctx.log('米罗克：第5回合，前往小型时空扭曲！');
      }
    },
  },

  // 48. 摩洛克·福尔摩斯 (0g, 第2回合解锁) - 检视2个随从，猜中对手上一场战斗的随从得酒馆币
  BG23_HERO_303: {
    id: 'BG23_HERO_303',
    heroPowerCost: 0,
    unlockTurn: 2,
    onHeroPower: (ctx) => {
      if (ctx.state.turn < 2) return false;
      const opp = ctx.player.isHuman
        ? getHumanOpponent(ctx.state).opponent
        : pickRandom(ctx.rng, ctx.state.players.filter((p) => p.id !== ctx.player.id && p.eliminatedTurn === null));
      const oppBoard = opp?.lastKnownBoard?.minions ?? [];
      if (oppBoard.length === 0) return false;
      const realCardId = pickRandom(ctx.rng, oppBoard)?.cardId;
      const oppCardIds = new Set(oppBoard.map((m) => m.cardId));
      const decoyPool = ctx.catalog.minions.filter(
        (m) => m.techLevel <= Math.max(1, ctx.player.tavernTier) && !oppCardIds.has(m.id) && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const decoyCardId = pickRandom(ctx.rng, decoyPool)?.id ?? pickPoolMinionB(ctx, ctx.player.tavernTier);
      if (!realCardId || !decoyCardId) return false;
      const opts: ChoiceOption[] = [
        {
          id: 'real',
          kind: 'MINION',
          cardId: realCardId,
          label: cardNameByIdB(ctx.catalog, realCardId),
          description: '猜测这个随从来自下一个对手上一场战斗',
        },
        {
          id: 'decoy',
          kind: 'MINION',
          cardId: decoyCardId,
          label: cardNameByIdB(ctx.catalog, decoyCardId),
          description: '猜测这个随从来自下一个对手上一场战斗',
        },
      ];
      if (nextFloat(ctx.rng) < 0.5) opts.reverse();
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '摩洛克·福尔摩斯：猜中来自下一个对手的随从',
        sourceCardId: 'BG23_HERO_303',
        options: opts,
        effectKey: 'extra_hero_holmes',
      });
      return true;
    },
  },

  // 49. 诺兹多姆 - 被动：每回合开始获得1次免费刷新
  TB_BaconShop_HERO_57: {
    id: 'TB_BaconShop_HERO_57',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      ctx.player.turnCounters.nextRefreshFreeCount += 1;
    },
  },

  // 50. 齐恩瓦拉 - 被动：使用3张元素牌后，升级酒馆所需铸币减少3枚
  TB_BaconShop_HERO_78: {
    id: 'TB_BaconShop_HERO_78',
    isPassive: true,
    onAnyMinionPlayed: (ctx, played) => {
      if (!hasTribe(played, 'ELEMENTAL', ctx.catalog)) return;
      const cnt = Number(ctx.player.heroPowerCustomData.chenEl ?? 0) + 1;
      if (cnt >= 3) {
        ctx.player.heroPowerCustomData.chenEl = 0;
        ctx.player.upgradeCost = Math.max(0, ctx.player.upgradeCost - 3);
        ctx.log('齐恩瓦拉：使用3张元素牌，升级酒馆所需铸币减少（3）枚！');
      } else {
        ctx.player.heroPowerCustomData.chenEl = cnt;
      }
    },
  },

  // 51. 强化机器人 - 被动：酒馆刷新后，随机使其中一个随从获得随机额外关键词，触发两次
  BG24_HERO_204: {
    id: 'BG24_HERO_204',
    isPassive: true,
    onRefresh: (ctx) => {
      const shopMinions = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion).map((o) => o.minion!);
      if (shopMinions.length === 0) return;
      for (let i = 0; i < 2; i++) {
        const pick = pickRandom(ctx.rng, shopMinions);
        if (pick) ctx.grantRandomBonusKeyword(ctx.player, pick, false, '强化机器人');
      }
    },
  },

  // 52. 阮大师 - 被动：每回合开始从2个新英雄技能中选择一个（替换主技能槽，不占用小时空第二技能槽）
  BG20_HERO_202: {
    id: 'BG20_HERO_202',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      ctx.player.nguyenHeroId = null;
      ctx.player.heroPowerUsesLeft = 1;
      ctx.player.heroPowerUsedThisTurn = false;
      // Official Blizzard Master Nguyen banned Hero Power pool:
      // Excludes self, multi-turn stacking/counter heroes (incl. Dinotamer Brann TB_BaconShop_HERO_43),
      // start-of-game / specific-turn one-time heroes, and banned scaling heroes (Cariel, VanCleef).
      const excluded = new Set([
        'BG20_HERO_202',        // 阮大师自身
        'TB_BaconShop_HERO_43', // 恐龙大师布莱恩（铜须：跨回合累计买战吼，官方禁出）
        'TB_BaconShop_HERO_64', // 尤朵拉船长
        'BG20_HERO_283',        // 狂风之翼
        'TB_BaconShop_HERO_11', // 炎魔之王拉格纳罗斯
        'TB_BaconShop_HERO_90', // 希拉斯·暗月
        'TB_BaconShop_HERO_59', // 阿兰娜·逐星
        'TB_BaconShop_HERO_29', // 克苏恩
        'TB_BaconShop_HERO_78', // 齐恩瓦拉
        'TB_BaconShop_HERO_60', // 凯尔萨斯·逐日者
        'BG20_HERO_102',        // 萨鲁法尔大王
        'TB_BaconShop_HERO_68', // 天空上尉库拉格
        'BG21_HERO_020',        // 厨师曲奇
        'BG22_HERO_007',        // 艾萨拉女王（已移除）
        'BG23_HERO_304',        // 瓦丝琪女士（已移除）
        'BG23_HERO_201',        // 厄祖玛特
        'TB_BaconShop_HERO_37', // 加拉克苏斯大王
        'TB_BaconShop_HERO_94', // 提克特斯
        'BG36_HERO_105',        // 梦魇之王萨维斯
        'BG22_HERO_200',        // 伊妮·积雷
        'BG21_HERO_000',        // 凯瑞尔·罗姆
        'TB_BaconShop_HERO_01', // 艾德温·范克里夫
        'BG26_HERO_104',        // 摇滚教父沃恩
        'BG28_HERO_400',        // 蛇眼
        'TB_BaconShop_HERO_70', // 比格沃斯先生
        // Start-of-game / specific-turn one-time heroes
        'TB_BaconShop_HERO_33', // 馆长
        'TB_BaconShop_HERO_93', // 恩佐斯
        'BG31_HERO_801',        // 吉姆·雷诺
        'BG31_HERO_811',        // 刀锋女王凯瑞甘
        'TB_BaconShop_HERO_34', // 帕奇维克
        'TB_BaconShop_HERO_40', // 芬利·莫格顿爵士
        'BG22_HERO_201',        // 费林大使
        'BG24_HERO_100',        // 德纳修斯大帝
        'BG27_HERO_801',        // 风暴之王托里姆
        'BG31_HERO_802',        // 阿塔尼斯
        'BG36_HERO_101',        // 特莱斯塔斯
        'TB_BaconShop_HERO_16', // 挂机的阿凯
        'BG35_HERO_001',        // 吉恩，狼人国王
        'BG30_HERO_304',        // 经理马林
        'BG34_HERO_004',        // 米罗克
        'BG32_HERO_002',        // 扣子
        'BG34_HERO_000',        // 无限巨龙姆诺兹多
        'BG37_HERO_301',        // 伊特努丝
      ]);
      // Powerful single-use HPs (Reno, Zerek) have lower appearance weight rather than a hard 1x offer cap
      const pool = ctx.catalog.heroes.filter((h) => {
        if (excluded.has(h.id)) return false;
        if (h.id.startsWith('BGDUO_')) return false;
        if (!isHeroLegalForLobby(h.id, ctx.state.activeTribes)) return false;
        const sc = ctx.registry.heroes[h.id];
        if (!sc) return false;
        if (sc.unlockTurn && ctx.state.turn < sc.unlockTurn) return false;
        if (sc.unlockTier && ctx.player.tavernTier < sc.unlockTier) return false;
        if (ctx.player.secondHeroPowerId && h.heroPowerId === ctx.player.secondHeroPowerId) return false;
        return true;
      });
      const rareHps = new Set(['TB_BaconShop_HERO_41', 'BG31_HERO_005']);
      const picks: typeof pool = [];
      const rem = [...pool];
      while (picks.length < Math.min(2, pool.length) && rem.length > 0) {
        const weights = rem.map((h) => (rareHps.has(h.id) ? 0.35 : 1.0));
        const totalW = weights.reduce((a, b) => a + b, 0);
        let roll = (ctx.rng.seed = (Math.imul(ctx.rng.seed, 1664525) + 1013904223) >>> 0) / 4294967296 * totalW;
        let idx = 0;
        for (let i = 0; i < rem.length; i++) {
          roll -= weights[i];
          if (roll <= 0) {
            idx = i;
            break;
          }
        }
        picks.push(rem.splice(idx, 1)[0]);
      }
      if (picks.length > 0) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_HERO_POWER',
          title: '阮大师：本回合从 2 个英雄技能中选择一个',
          sourceCardId: 'BG20_HERO_202',
          options: picks.map((h) => ({
            id: h.id,
            kind: 'HERO_POWER',
            cardId: h.heroPowerId ?? h.id,
            heroId: h.id,
            label: h.heroPowerName,
            sublabel: h.name,
            description: h.heroPowerText,
            cost: h.heroPowerCost,
          })),
          effectKey: 'extra_hero_nguyen_pick',
        });
      }
    },
  },

  // 53. 森林之王塞纳留斯 (3g) - 铸币上限提高1枚
  BG32_HERO_001: {
    id: 'BG32_HERO_001',
    heroPowerCost: 3,
    onHeroPower: (ctx) => {
      ctx.player.bonusMaxGold += 1;
      ctx.log('森林之王塞纳留斯：铸币上限提高 1 枚！');
      return true;
    },
  },

  // 54. 蛇眼 (1g) - 投6面骰获得等量铸币，冷却对应回合数
  BG28_HERO_400: {
    id: 'BG28_HERO_400',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      const roll = nextInt(ctx.rng, 1, 6);
      ctx.player.gold += roll;
      ctx.player.heroPowerCustomData.cooldown = roll;
      ctx.log(`蛇眼：掷出 ${roll} 点！获得 ${roll} 枚铸币（冷却 ${roll} 回合）。`);
      return true;
    },
  },

  // 55. 时光扭曲者克罗米 (0g) - 刷新酒馆，使其变为酒馆法术牌
  BG34_HERO_001: {
    id: 'BG34_HERO_001',
    heroPowerCost: 0,
    onHeroPower: (ctx) => {
      const spells = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      if (spells.length === 0) return false;
      const count = Math.max(4, ctx.player.shop.length || 5);
      returnShopToPools(ctx.state, ctx.player, false);
      ctx.player.shopFrozen = false;
      ctx.player.shop = [];
      for (let i = 0; i < count; i++) {
        const sp = pickRandom(ctx.rng, spells);
        if (!sp) continue;
        ctx.player.shop.push({
          uid: ctx.nextUid('chr'),
          kind: 'SPELL',
          cardId: sp.id,
          cost: sp.cost,
          frozen: false,
        });
      }
      ctx.log('时光扭曲者克罗米：酒馆已全部刷新为酒馆法术牌！');
      return true;
    },
  },

  // 56. 鼠王 (2g) - 发现一张特定类型的随从牌，每回合切换类型
  TB_BaconShop_HERO_12: {
    id: 'TB_BaconShop_HERO_12',
    heroPowerCost: 2,
    onStartOfTurn: (ctx) => {
      const tribes = ctx.state.activeTribes.length > 0 ? ctx.state.activeTribes : ['BEAST', 'DEMON', 'DRAGON', 'MURLOC', 'PIRATE'];
      const prev = String(ctx.player.heroPowerCustomData.ratKingTribe ?? '');
      const candidates = tribes.length > 1 ? tribes.filter((t) => t !== prev) : tribes;
      const picked = pickRandom(ctx.rng, candidates) ?? 'BEAST';
      ctx.player.heroPowerCustomData.ratKingTribe = picked;
    },
    onHeroPower: (ctx) => {
      const tribe = String(ctx.player.heroPowerCustomData.ratKingTribe ?? '');
      const opts = tribe
        ? buildDiscoverMinionOptions(
            ctx.state,
            ctx.catalog,
            ctx.player.tavernTier,
            3,
            (d) => d.races.includes(tribe) || d.races.includes('ALL'),
          )
        : [];
      if (opts.length < 3) {
        const used = new Set(opts.map((o) => o.cardId));
        opts.push(
          ...buildDiscoverMinionOptions(
            ctx.state,
            ctx.catalog,
            ctx.player.tavernTier,
            3 - opts.length,
            (d) => !used.has(d.id),
          ),
        );
      }
      if (opts.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '鼠王：发现一张当前指定类型的随从牌',
        sourceCardId: 'TB_BaconShop_HERO_12',
        options: opts,
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 57. 斯尼德 - 开局拥有2/1伐木机，死亡时召唤手牌中生命值最高的随从并赋予圣盾
  BG21_HERO_030: {
    id: 'BG21_HERO_030',
    isPassive: true,
    onGameInit: (player, catalog) => {
      const shredder = createMinionInstance(`sneed_shred_${player.id}`, catalog, 'BG21_HERO_030t', false);
      player.board.push(shredder);
    },
    onFriendlyDiedInCombat: (ctx, dead) => {
      if (dead.cardId !== 'BG21_HERO_030t') return;
      const handMinions = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion);
      if (handMinions.length === 0) return;
      handMinions.sort(
        (a, b) =>
          computeEffectiveStats(b.minion!, ctx.friendlyPlayer, [], true, ctx.catalog).maxHealth -
          computeEffectiveStats(a.minion!, ctx.friendlyPlayer, [], true, ctx.catalog).maxHealth,
      );
      const summoned = ctx.summonFromHandInCombat(ctx.side, handMinions[0].uid);
      if (summoned) {
        ctx.addCombatBuff(ctx.side, summoned, 0, 0, '斯尼德的新伐木机', ['DIVINE_SHIELD']);
      }
    },
  },

  // 58. 死亡之翼 - 被动：战斗开始时所有随从永久获得+2攻击力
  TB_BaconShop_HERO_52: {
    id: 'TB_BaconShop_HERO_52',
    isPassive: true,
    onStartOfCombat: (ctx) => {
      const enemySide = ctx.side === 'A' ? 'B' : 'A';
      for (const m of ctx.friendlyBoard) {
        ctx.addCombatBuff(ctx.side, m, 2, 0, '死亡之翼');
        if (m.originUid) ctx.addPermanentDelta(ctx.side, { originUid: m.originUid, addAttack: 2, addHealth: 0, sourceName: '死亡之翼' });
      }
      for (const m of ctx.enemyBoard) {
        ctx.addCombatBuff(enemySide, m, 2, 0, '死亡之翼');
        if (m.originUid) ctx.addPermanentDelta(enemySide, { originUid: m.originUid, addAttack: 2, addHealth: 0, sourceName: '死亡之翼' });
      }
    },
  },

  // 59. 塔隆·血魔 (0g) - 选择一个友方随从，战斗开始时消灭并在有空位时重新召唤完全相同复制
  BG25_HERO_103: {
    id: 'BG25_HERO_103',
    heroPowerCost: 0,
    needsTarget: 'friendly_minion',
    onStartOfTurn: (ctx) => {
      delete ctx.player.heroPowerCustomData.teronTargetUid;
    },
    onHeroPower: (ctx, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      ctx.player.heroPowerCustomData.teronTargetUid = t.uid;
      ctx.log(`塔隆·血魔：标记了 ${cardNameByIdB(ctx.catalog, t.cardId)}。`);
      return true;
    },
  },

  // 60. 塔姆辛·罗姆 - 战斗开始时攻击力最低的随从获得亡语：使其他随从获得其属性值
  BG20_HERO_282: {
    id: 'BG20_HERO_282',
    isPassive: true,
    onStartOfCombat: (ctx) => {
      if (ctx.friendlyBoard.length === 0) return;
      const lowest = [...ctx.friendlyBoard].sort(
        (a, b) =>
          computeEffectiveStats(a, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack -
          computeEffectiveStats(b, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack,
      )[0];
      if (lowest) {
        lowest.customData._tamsinDr = true;
        ctx.emit('START_OF_COMBAT', `塔姆辛·罗姆为 ${cardNameByIdB(ctx.catalog, lowest.cardId)} 赋予了护命匣亡语！`, {
          side: ctx.side,
          actorUid: lowest.uid,
        });
      }
    },
    // Note: _tamsinDr resolves inside combat.ts triggerSideDR AFTER innate & summoning Deathrattles
    // (e.g., Skeleton summons) so newly summoned tokens receive the Phylactery buff & Titus scales it!
  },

  // 61. 塔维什·雷矛 (0g) - 移除一个酒馆随从，下场战斗有空位时向敌方发射该随从
  BG22_HERO_000: {
    id: 'BG22_HERO_000',
    heroPowerCost: 0,
    needsTarget: 'shop_minion',
    onHeroPower: (ctx, targetUid) => {
      const idx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (idx < 0) return false;
      const offer = ctx.player.shop.splice(idx, 1)[0];
      if (!offer.minion) return false;
      const st = computeEffectiveStats(offer.minion, ctx.player, ctx.player.board, false, ctx.catalog);
      ctx.player.heroPowerCustomData.tavishCardId = offer.cardId;
      ctx.player.heroPowerCustomData.tavishAtk = st.attack;
      ctx.player.heroPowerCustomData.tavishHp = st.health;
      ctx.log(`塔维什·雷矛：装填了 ${cardNameByIdB(ctx.catalog, offer.cardId)} (${st.attack}/${st.health})！`);
      return true;
    },
    onStartOfCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData._tavishFired = false;
      if (ctx.friendlyPlayer.heroPowerCustomData.tavishCardId && ctx.friendlyBoard.length < 7) {
        HERO_SCRIPTS_EXTRA_B.BG22_HERO_000.onBoardSpaceOpened?.(ctx);
      }
    },
    onBoardSpaceOpened: (ctx) => {
      const cid = String(ctx.friendlyPlayer.heroPowerCustomData.tavishCardId ?? '');
      if (!cid || ctx.friendlyPlayer.persistentData._tavishFired || ctx.friendlyBoard.length >= 7) return;
      ctx.friendlyPlayer.persistentData._tavishFired = true;
      ctx.friendlyPlayer.heroPowerCustomData.tavishCardId = '';
      const atk = Number(ctx.friendlyPlayer.heroPowerCustomData.tavishAtk ?? 2);
      const hp = Math.max(1, Number(ctx.friendlyPlayer.heroPowerCustomData.tavishHp ?? 2));
      const fired = ctx.summonAt(ctx.side, cid, ctx.friendlyBoard.length, false, {
        baseAttack: atk,
        baseHealth: hp,
      });
      const aliveEnemies = ctx.enemyBoard.filter(
        (e) => computeEffectiveStats(e, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health > 0,
      );
      const target = pickRandom(ctx.rng, aliveEnemies);
      if (target) {
        ctx.emit('ATTACK', `塔维什·雷矛发射了 ${cardNameByIdB(ctx.catalog, cid)}！`, {
          side: ctx.side,
          targetUid: target.uid,
          value: atk,
        });
        ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, atk, ctx.side, fired, true);
      }
    },
  },

  // 62. 泰瑟兰·血望者 - 被动：每购买3张酒馆法术，第3张消耗为0
  BG28_HERO_800: {
    id: 'BG28_HERO_800',
    isPassive: true,
    onModifyBuyCost: (player, kind, def) => {
      if (kind !== 'SPELL') return def;
      const cnt = Number(player.heroPowerCustomData.tethysSpells ?? 0);
      return cnt % 3 === 2 ? 0 : def;
    },
    onAnyCardBought: (ctx, kind) => {
      if (kind === 'SPELL') {
        ctx.player.heroPowerCustomData.tethysSpells = Number(ctx.player.heroPowerCustomData.tethysSpells ?? 0) + 1;
      }
    },
  },

  // 63. 特莱斯塔斯，寄生之魂 - 对战开始发现带黑暗之赐的5本随从，第7回合解锁
  BG36_HERO_101: {
    id: 'BG36_HERO_101',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.telestrasDone) {
        ctx.player.heroPowerCustomData.telestrasDone = true;
        // 官方例外：特莱斯塔斯第1回合发现第7回合解锁的5本黑暗之赐，按第7回合档位匹配词条
        const opts = attachDarkGiftsToOptions(
          ctx.rng,
          buildDiscoverMinionOptions(ctx.state, ctx.catalog, 5, 3, undefined, 5),
          { turn: 7, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
        );
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '特莱斯塔斯：发现一张具有黑暗之赐的5本随从（第7回合解锁）',
            sourceCardId: 'BG36_HERO_101',
            options: opts,
            effectKey: 'extra_hero_telestras',
          });
        }
      }
    },
  },

  // 64. 提克特斯 - 被动：每4个回合发现一个暗月奖品（第4/8/12/16+回合分别对应T1/T2/T3/T4）
  TB_BaconShop_HERO_94: {
    id: 'TB_BaconShop_HERO_94',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn % 4 === 0) {
        const tier = Math.min(4, Math.max(1, Math.floor(ctx.state.turn / 4))) as 1 | 2 | 3 | 4;
        enqueueDarkmoonPrizeChoice(ctx, tier);
      }
    },
  },

  // 65. 天空上尉库拉格 (0g, 每局一次) - 获得2枚铸币，每回合+1
  TB_BaconShop_HERO_68: {
    id: 'TB_BaconShop_HERO_68',
    heroPowerCost: 0,
    oneTimePerGame: true,
    onHeroPower: (ctx) => {
      const gain = 2 + Math.max(0, ctx.state.turn - 1);
      ctx.player.gold += gain;
      ctx.log(`天空上尉库拉格：获得 ${gain} 枚铸币！`);
      return true;
    },
  },

  // 66. 吞噬者穆坦努斯 (0g) - 出售一个友方随从，将其属性值吐到另一个友方随从身上
  BG20_HERO_301: {
    id: 'BG20_HERO_301',
    heroPowerCost: 0,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.board.length < 2) return false;
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const stats = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const others = ctx.player.board.filter((m) => m.uid !== t.uid);
      const recipient = pickRandom(ctx.rng, others);
      if (!recipient) return false;
      const sold = sellMinion(ctx.state, ctx.player, t.uid, ctx.catalog, ctx.registry);
      if (!sold.ok) return false;
      addPermBuff(ctx, recipient, stats.attack, stats.health, '吞噬');
      return true;
    },
  },

  // 67. 瓦尔登·晨拥 - 被动：酒馆刷新后，复制等级最高的随从并冻结这两个随从
  BG22_HERO_004: {
    id: 'BG22_HERO_004',
    isPassive: true,
    onRefresh: (ctx) => {
      const minions = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      if (minions.length === 0) return;
      minions.sort(
        (a, b) =>
          (ctx.catalog.minionById[b.cardId]?.techLevel ?? 1) - (ctx.catalog.minionById[a.cardId]?.techLevel ?? 1),
      );
      const top = minions[0];
      top.frozen = true;
      if ((ctx.state.minionPool[top.cardId] ?? 0) <= 0) return;
      ctx.state.minionPool[top.cardId] -= 1;
      const clone = createMinionInstance(ctx.nextUid('varden'), ctx.catalog, top.cardId, false);
      applyTavernBuffsToMinion(ctx.player, clone, ctx.catalog);
      ctx.player.shop.push({
        uid: ctx.nextUid('vs'),
        kind: 'MINION',
        cardId: top.cardId,
        cost: top.cost,
        frozen: true,
        minion: clone,
      });
    },
  },

  // (已移除 瓦丝琪女士 BG23_HERO_304：当前赛季无纳迦)

  // 69. 瓦托格尔女王 - 被动：战斗开始时每个类型各一个友方随从+1/+1（每花10铸币提升）
  TB_BaconShop_HERO_14: {
    id: 'TB_BaconShop_HERO_14',
    isPassive: true,
    onGoldSpent: (ctx, amount) => {
      const total = Number(ctx.player.persistentData.wagGold ?? 0) + amount;
      ctx.player.persistentData.wagGold = total;
    },
    onStartOfCombat: (ctx) => {
      const bonus = 1 + Math.floor(Number(ctx.friendlyPlayer.persistentData.wagGold ?? 0) / 10);
      const seen = new Set<string>();
      for (const m of ctx.friendlyBoard) {
        const races = getMinionRaces(m, ctx.catalog).filter((r) => r !== 'NEUTRAL');
        const newRace = races.find((r) => !seen.has(r));
        if (newRace) {
          seen.add(newRace);
          ctx.addCombatBuff(ctx.side, m, bonus, bonus, '瓦托格尔女王');
        }
      }
    },
  },

  // 70. 亡语者布莱克松 (1g, 每回合两次) - 获取2张鲜血宝石
  BG20_HERO_103: {
    id: 'BG20_HERO_103',
    heroPowerCost: 1,
    usesPerTurn: 2,
    onHeroPower: (ctx) => {
      ctx.addSpellToHand(ctx.player, 'BG20_GEM');
      ctx.addSpellToHand(ctx.player, 'BG20_GEM');
      return true;
    },
  },

  // 71. 沃金 (0g) - 选择一个友方随从，与另一个攻击力最高的友方随从交换攻击力
  BG20_HERO_201: {
    id: 'BG20_HERO_201',
    heroPowerCost: 0,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.board.length < 2) return false;
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const others = ctx.player.board.filter((m) => m.uid !== t.uid);
      others.sort(
        (a, b) =>
          computeEffectiveStats(b, ctx.player, ctx.player.board, false, ctx.catalog).attack -
          computeEffectiveStats(a, ctx.player, ctx.player.board, false, ctx.catalog).attack,
      );
      const partner = others[0];
      if (!partner) return false;
      const a1 = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog).attack;
      const a2 = computeEffectiveStats(partner, ctx.player, ctx.player.board, false, ctx.catalog).attack;
      t.permanentEnchantments.push({ id: ctx.nextUid('vj'), sourceName: '灵魂互换', attack: a2 - a1, health: 0 });
      partner.permanentEnchantments.push({ id: ctx.nextUid('vj'), sourceName: '灵魂互换', attack: a1 - a2, health: 0 });
      ctx.log(`沃金：交换了 ${cardNameByIdB(ctx.catalog, t.cardId)} 与 ${cardNameByIdB(ctx.catalog, partner.cardId)} 的攻击力！`);
      return true;
    },
  },

  // 72. 巫妖巴兹亚尔 (2g) - 偷取酒馆中的一张牌，受到2点伤害
  TB_BaconShop_HERO_25: {
    id: 'TB_BaconShop_HERO_25',
    heroPowerCost: 2,
    needsTarget: 'shop_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.hand.length >= MAX_HAND_SIZE) return false;
      const idx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (idx < 0) return false;
      const offer = ctx.player.shop.splice(idx, 1)[0];
      if (!offer.minion) return false;
      ctx.dealSelfDamage(ctx.player, 2, '巫妖巴兹亚尔');
      ctx.addCardToHand(ctx.player, {
        uid: ctx.nextUid('h'),
        kind: 'MINION',
        cardId: offer.cardId,
        cost: 0,
        minion: offer.minion,
      });
      ctx.checkAndResolveTriple(ctx.player, offer.cardId);
      return true;
    },
  },

  // 73. 无限巨龙姆诺兹多 - 第8回合前往大型时空扭曲
  BG34_HERO_000: {
    id: 'BG34_HERO_000',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 8 && !ctx.player.heroPowerCustomData.murozondDone) {
        ctx.player.heroPowerCustomData.murozondDone = true;
        openTimewarpSession(ctx.state, ctx.player, 'MAJOR', ctx.catalog);
        ctx.log('无限巨龙姆诺兹多：第8回合，前往大型时空扭曲！');
      }
    },
  },

  // 74. 希尔瓦娜斯·风行者 (2g, 第3回合解锁) - 发现上一场战斗死亡的随从的原始版复制
  BG23_HERO_306: {
    id: 'BG23_HERO_306',
    heroPowerCost: 2,
    unlockTurn: 3,
    onStartOfCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData.sylvDeadList = '';
    },
    onFriendlyDiedInCombat: (ctx, dead) => {
      if (dead.isToken) return;
      const list = String(ctx.friendlyPlayer.persistentData.sylvDeadList ?? '')
        .split(',')
        .filter(Boolean);
      if (!list.includes(dead.cardId)) list.push(dead.cardId);
      ctx.friendlyPlayer.persistentData.sylvDeadList = list.join(',');
    },
    onHeroPower: (ctx) => {
      const sylvList = String(ctx.player.persistentData.sylvDeadList ?? '')
        .split(',')
        .filter(Boolean);
      let combatDied: string[] = [];
      const rawJson = ctx.player.persistentData.lastDiedCardIdsJson;
      if (typeof rawJson === 'string' && rawJson.length > 0) {
        try {
          const parsed = JSON.parse(rawJson);
          if (Array.isArray(parsed)) combatDied = parsed.filter((x): x is string => typeof x === 'string');
        } catch {
          combatDied = [];
        }
      }
      const lookupDef = (id: string) =>
        ctx.catalog.minionById[id] ?? ctx.catalog.timewarpedMinionById[id] ?? ctx.catalog.tier7ById[id];
      const ids = [...new Set([...sylvList, ...combatDied])].filter((id) => !!lookupDef(id));
      if (ids.length === 0) return false;
      const picks = sampleWithoutReplacement(ctx.rng, ids, Math.min(3, ids.length));
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '希尔瓦娜斯：发现一个上场战斗阵亡的随从',
        sourceCardId: 'BG23_HERO_306',
        options: picks.map((id) => {
          const def = lookupDef(id);
          return {
            id,
            kind: 'MINION',
            cardId: id,
            label: cardNameByIdB(ctx.catalog, id),
            description: def?.text ?? '',
            techLevel: def?.techLevel,
            attack: def?.attack,
            health: def?.health,
          };
        }),
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 75. 希拉斯·暗月 - 被动：酒馆加入暗月奖券，收集3张获得暗月奖券奖励法术（使用后发现当前等级随从）
  TB_BaconShop_HERO_90: {
    id: 'TB_BaconShop_HERO_90',
    isPassive: true,
    onAnyMinionBought: (ctx, bought) => {
      if (!bought.customData.hasDarkmoonTicket) return;
      bought.customData.hasDarkmoonTicket = false;
      const tickets = Number(ctx.player.heroPowerCustomData.silasTickets ?? 0) + 1;
      if (tickets >= 3) {
        ctx.player.heroPowerCustomData.silasTickets = 0;
        ctx.addCardToHand(ctx.player, {
          uid: ctx.nextUid('dmt'),
          kind: 'CUSTOM_SPELL',
          cardId: 'TB_BaconShop_HERO_90_TicketReward',
          cost: 0,
          nameOverride: '暗月奖券',
          textOverride: '发现一个你当前等级的随从。',
        });
        ctx.log('🎟️ 希拉斯·暗月：集齐 3 张暗月奖券！获得「暗月奖券」法术（已置入手牌）');
      } else {
        ctx.player.heroPowerCustomData.silasTickets = tickets;
        ctx.log(`🎟️ 获得 1 张暗月奖券（${tickets}/3）`);
      }
    },
  },

  // 76. 辛达苟萨 - 被动：随从消耗2枚铸币，回合结束时酒馆自动冻结
  TB_BaconShop_HERO_27: {
    id: 'TB_BaconShop_HERO_27',
    isPassive: true,
    onModifyBuyCost: (_p, kind, def) => (kind === 'MINION' ? 2 : def),
    onEndOfTurn: (ctx) => {
      ctx.player.shopFrozen = true;
      for (const o of ctx.player.shop) o.frozen = true;
    },
  },

  // 77. 亚煞极 (2g) - 战斗开始时召唤并获取一个当前等级的随机随从
  TB_BaconShop_HERO_92: {
    id: 'TB_BaconShop_HERO_92',
    heroPowerCost: 2,
    onHeroPower: (ctx) => {
      ctx.player.heroPowerCustomData.yshaarjReady = true;
      ctx.log('亚煞极：下一场战斗开始时将召唤并获取一个当前等级随从！');
      return true;
    },
    onStartOfCombat: (ctx) => {
      if (!ctx.friendlyPlayer.heroPowerCustomData.yshaarjReady) return;
      ctx.friendlyPlayer.heroPowerCustomData.yshaarjReady = false;
      const tier = ctx.friendlyPlayer.tavernTier;
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === tier && isMinionLegalForLobby(m, ctx.activeTribes));
      const pick = pickRandom(ctx.rng, pool);
      if (!pick) return;
      ctx.summonAt(ctx.side, pick.id, ctx.friendlyBoard.length, false);
      ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.id });
    },
  },

  // 78. 炎魔之王拉格纳罗斯 - 被动：购买12张牌后获得萨弗拉斯（回合结束最左最右+4/+4）
  TB_BaconShop_HERO_11: {
    id: 'TB_BaconShop_HERO_11',
    isPassive: true,
    onAnyCardBought: (ctx) => {
      if (ctx.player.heroPowerCustomData.ragUnlocked) return;
      const cnt = Number(ctx.player.heroPowerCustomData.ragBought ?? 0) + 1;
      ctx.player.heroPowerCustomData.ragBought = cnt;
      if (cnt >= 12) {
        ctx.player.heroPowerCustomData.ragUnlocked = true;
        ctx.log('炎魔之王拉格纳罗斯：已获得萨弗拉斯！每回合结束时最左和最右随从+4/+4！');
      }
    },
    onEndOfTurn: (ctx) => {
      if (!ctx.player.heroPowerCustomData.ragUnlocked || ctx.player.board.length === 0) return;
      const left = ctx.player.board[0];
      const right = ctx.player.board[ctx.player.board.length - 1];
      addPermBuff(ctx, left, 4, 4, '萨弗拉斯');
      if (right.uid !== left.uid) addPermBuff(ctx, right, 4, 4, '萨弗拉斯');
    },
  },

  // 79. 摇滚教父沃恩 - 被动：每3回合结束时获取最左边手牌的原始版复制
  BG26_HERO_104: {
    id: 'BG26_HERO_104',
    isPassive: true,
    onEndOfTurn: (ctx) => {
      if (ctx.state.turn % 3 !== 0 || ctx.player.hand.length === 0) return;
      const left = ctx.player.hand[0];
      if (left.kind === 'MINION') {
        ctx.addMinionToHand(ctx.player, left.cardId, false);
      } else if (left.kind === 'SPELL') {
        ctx.addSpellToHand(ctx.player, left.cardId);
      }
      ctx.log('摇滚教父沃恩：复制了你最左边的手牌！');
    },
  },

  // 80. 伊利丹·怒风 - 被动：战斗开始时最左和最右随从+2/+1并立即发起攻击
  TB_BaconShop_HERO_08: {
    id: 'TB_BaconShop_HERO_08',
    isPassive: true,
    onStartOfCombat: (ctx) => {
      if (ctx.friendlyBoard.length === 0) return;
      const attackers = [ctx.friendlyBoard[0]];
      if (ctx.friendlyBoard.length > 1) attackers.push(ctx.friendlyBoard[ctx.friendlyBoard.length - 1]);
      for (const att of attackers) {
        ctx.addCombatBuff(ctx.side, att, 2, 1, '左膀右臂');
        const aliveEnemies = ctx.enemyBoard.filter(
          (e) => computeEffectiveStats(e, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health > 0,
        );
        const target = pickRandom(ctx.rng, aliveEnemies);
        if (target) {
          const attAtk = computeEffectiveStats(att, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack;
          const defAtk = computeEffectiveStats(target, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).attack;
          ctx.emit('ATTACK', `伊利丹：${cardNameByIdB(ctx.catalog, att.cardId)} 立即发起攻击！`, {
            side: ctx.side,
            actorUid: att.uid,
            targetUid: target.uid,
          });
          ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, attAtk, ctx.side, att, true);
          if (defAtk > 0) {
            ctx.dealDamageToMinion(ctx.side, att, defAtk, ctx.side === 'A' ? 'B' : 'A', target, false);
          }
        }
      }
    },
  },

  // 81. 伊莉斯·逐星 (1g, 每次使用+1g) - 发现一个当前等级的随从
  TB_BaconShop_HERO_42: {
    id: 'TB_BaconShop_HERO_42',
    heroPowerCost: 1,
    getHeroPowerCost: (player, def) =>
      Math.max(0, def + Number(player.heroPowerCustomData.eliseUses ?? 0) - Number(player.heroPowerCustomData.eliseDiscount ?? 0)),
    onHeroPower: (ctx) => {
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        ctx.player.tavernTier,
        3,
        undefined,
        ctx.player.tavernTier,
      );
      if (opts.length === 0) return false;
      ctx.player.heroPowerCustomData.eliseUses = Number(ctx.player.heroPowerCustomData.eliseUses ?? 0) + 1;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: `伊莉斯·逐星：发现一个等级 ${ctx.player.tavernTier} 的随从`,
        sourceCardId: 'TB_BaconShop_HERO_42',
        options: opts,
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 82. 伊妮·积雷 - 被动：9个友方随从死亡后随机获取一张机械牌
  BG22_HERO_200: {
    id: 'BG22_HERO_200',
    isPassive: true,
    onFriendlyDiedInCombat: (ctx) => {
      const cnt = Number(ctx.friendlyPlayer.persistentData.iniDead ?? 0) + 1;
      if (cnt >= 9) {
        ctx.friendlyPlayer.persistentData.iniDead = 0;
        const mechs = ctx.catalog.minions.filter(
          (m) =>
            m.techLevel <= ctx.friendlyPlayer.tavernTier &&
            isMinionLegalForLobby(m, ctx.activeTribes) &&
            (m.races.includes('MECHANICAL') || m.races.includes('ALL')),
        );
        const pick = pickRandom(
          ctx.rng,
          mechs.length > 0
            ? mechs
            : ctx.catalog.minions.filter((m) => m.techLevel <= ctx.friendlyPlayer.tavernTier && isMinionLegalForLobby(m, ctx.activeTribes)),
        );
        if (pick) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.id });
      } else {
        ctx.friendlyPlayer.persistentData.iniDead = cnt;
      }
    },
  },

  // 83. 伊瑟拉 - 被动：每当酒馆刷新时，额外提供一条龙
  TB_BaconShop_HERO_53: {
    id: 'TB_BaconShop_HERO_53',
    isPassive: true,
    onRefresh: (ctx) => {
      const dragDef =
        drawMinionFromPool(
          ctx.state.minionPool,
          ctx.catalog,
          ctx.rng,
          ctx.player.tavernTier,
          (d) => d.races.includes('DRAGON') || d.races.includes('ALL'),
        ) ?? drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, ctx.player.tavernTier);
      if (!dragDef) return;
      const m = createMinionInstance(ctx.nextUid('ys'), ctx.catalog, dragDef.id, false);
      applyTavernBuffsToMinion(ctx.player, m, ctx.catalog);
      ctx.player.shop.push({
        uid: ctx.nextUid('yso'),
        kind: 'MINION',
        cardId: dragDef.id,
        cost: 3,
        frozen: false,
        minion: m,
      });
    },
  },

  // 84. 伊特努丝 - 跳过第1回合前往大型时空扭曲，购买的牌锁定至花费45铸币
  BG37_HERO_301: {
    id: 'BG37_HERO_301',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.eternusDone) {
        ctx.player.heroPowerCustomData.eternusDone = true;
        ctx.player.heroPowerCustomData.eternusSpent = 0;
        ctx.player.gold = 0;
        openTimewarpSession(ctx.state, ctx.player, 'MAJOR', ctx.catalog);
        ctx.log('伊特努丝：跳过第1回合，前往大型时空扭曲！');
      }
    },
    onGoldSpent: (ctx, amount) => {
      if (ctx.player.heroPowerCustomData.eternusUnlocked) return;
      const spent = Number(ctx.player.heroPowerCustomData.eternusSpent ?? 0) + amount;
      ctx.player.heroPowerCustomData.eternusSpent = spent;
      if (spent >= 45) {
        ctx.player.heroPowerCustomData.eternusUnlocked = true;
        for (const hc of ctx.player.hand) {
          if (hc.lockedTurns && hc.lockedTurns > 0) hc.lockedTurns = 0;
        }
        ctx.log('伊特努丝：已花费45枚铸币，时空扭曲卡牌已全部解锁！');
      }
    },
  },

  // 85. 因葛，钢铁颂歌 (0g, 每回合2次) - 奇数回合+等级攻击力，偶数回合+等级生命值
  BG26_HERO_102: {
    id: 'BG26_HERO_102',
    heroPowerCost: 0,
    usesPerTurn: 2,
    needsTarget: 'any_minion',
    onStartOfTurn: (ctx) => {
      ctx.player.heroPowerCustomData.ingeHpMode = ctx.state.turn % 2 === 0;
    },
    onHeroPower: (ctx, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const val = ctx.player.tavernTier;
      if (ctx.state.turn % 2 === 1) {
        addPermBuff(ctx, t, val, 0, '钢铁颂歌');
      } else {
        addPermBuff(ctx, t, 0, val, '钢铁颂歌');
      }
      return true;
    },
  },

  // 86. 永恒者托奇 (1g) - 刷新酒馆，包含2个高一级随从
  TB_BaconShop_HERO_28: {
    id: 'TB_BaconShop_HERO_28',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      ctx.refreshShopInternal(ctx.player, true);
      const hiTier = Math.min(6, ctx.player.tavernTier + 1);
      for (let i = 0; i < 2; i++) {
        const def = drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, hiTier, undefined, hiTier);
        if (!def) continue;
        const m = createMinionInstance(ctx.nextUid('toki'), ctx.catalog, def.id, false);
        applyTavernBuffsToMinion(ctx.player, m, ctx.catalog);
        ctx.player.shop.push({
          uid: ctx.nextUid('tko'),
          kind: 'MINION',
          cardId: def.id,
          cost: 3,
          frozen: false,
          minion: m,
        });
      }
      return true;
    },
  },

  // 87. 尤朵拉船长 (1g) - 挖4次出一个随机金色随从
  TB_BaconShop_HERO_64: {
    id: 'TB_BaconShop_HERO_64',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      const digs = Number(ctx.player.heroPowerCustomData.eudoraDigs ?? 0) + 1;
      if (digs >= 4) {
        ctx.player.heroPowerCustomData.eudoraDigs = 0;
        const cid = pickPoolMinionB(ctx, ctx.player.tavernTier);
        if (cid) {
          ctx.addMinionToHand(ctx.player, cid, true, { checkTriple: false });
          ctx.log(`尤朵拉船长：挖出了金色 ${cardNameByIdB(ctx.catalog, cid)}！`);
        }
      } else {
        ctx.player.heroPowerCustomData.eudoraDigs = digs;
        ctx.log(`尤朵拉船长：挖掘进度 ${digs}/4。`);
      }
      return true;
    },
  },

  // 88. 预言者努波顿 (3g) - 获取上一个施放的酒馆法术复制，每回合减1费
  BG31_HERO_003: {
    id: 'BG31_HERO_003',
    heroPowerCost: 3,
    getHeroPowerCost: (player, def) => Math.max(0, def - Number(player.heroPowerCustomData.nobundoDisc ?? 0)),
    onSpellCast: (ctx, cardId) => {
      if (ctx.catalog.spellById[cardId]) {
        ctx.player.heroPowerCustomData.nobundoLastSpell = cardId;
      }
    },
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn > 1) {
        ctx.player.heroPowerCustomData.nobundoDisc = Number(ctx.player.heroPowerCustomData.nobundoDisc ?? 0) + 1;
      }
    },
    onHeroPower: (ctx) => {
      const last = String(ctx.player.heroPowerCustomData.nobundoLastSpell ?? '');
      if (!last) return false;
      ctx.player.heroPowerCustomData.nobundoDisc = 0;
      ctx.addSpellToHand(ctx.player, last);
      return true;
    },
  },

  // 89. 泽瑞拉 (2g) - 选择酒馆中一个随从，将其属性值变为2/2并置入手牌
  BG20_HERO_101: {
    id: 'BG20_HERO_101',
    heroPowerCost: 2,
    needsTarget: 'shop_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.hand.length >= MAX_HAND_SIZE) return false;
      const idx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (idx < 0) return false;
      const offer = ctx.player.shop.splice(idx, 1)[0];
      if (!offer.minion) return false;
      offer.minion.baseAttack = 2;
      offer.minion.baseHealth = 2;
      offer.minion.permanentEnchantments = [];
      ctx.addCardToHand(ctx.player, {
        uid: ctx.nextUid('h'),
        kind: 'MINION',
        cardId: offer.cardId,
        cost: 0,
        minion: offer.minion,
      });
      ctx.checkAndResolveTriple(ctx.player, offer.cardId);
      return true;
    },
  },

  // 90. 詹迪斯·巴罗夫 (0g) - 将一个非金色友方随从与酒馆中随机随从交换
  TB_BaconShop_HERO_71: {
    id: 'TB_BaconShop_HERO_71',
    heroPowerCost: 0,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      const bIdx = ctx.player.board.findIndex((m) => m.uid === targetUid && !m.isGolden);
      const shopMinions = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      if (bIdx < 0 || shopMinions.length === 0) return false;
      const pickedOffer = pickRandom(ctx.rng, shopMinions)!;
      const sIdx = ctx.player.shop.indexOf(pickedOffer);
      const boardMinion = ctx.player.board[bIdx];
      ctx.player.board[bIdx] = pickedOffer.minion!;
      ctx.player.shop[sIdx] = {
        uid: ctx.nextUid('jan'),
        kind: 'MINION',
        cardId: boardMinion.cardId,
        cost: 3,
        frozen: false,
        minion: boardMinion,
      };
      ctx.checkAndResolveTriple(ctx.player, pickedOffer.cardId);
      return true;
    },
  },

  // 91. 钟表先生克劳沃斯 - 被动：只需2个复制即可三连，改为获取酒馆币（在recruit.ts中处理）
  BG34_HERO_002: {
    id: 'BG34_HERO_002',
    isPassive: true,
  },

  // 92. 德纳修斯大帝 - 悬案疑云：对战开始时从2个任务与奖励中选择一个
  BG24_HERO_100: {
    id: 'BG24_HERO_100',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1) {
        enqueueDenathriusQuestChoice(ctx);
      }
      const pendingDeaths = Number(ctx.player.persistentData.denathriusCombatDeaths ?? 0);
      if (pendingDeaths > 0) {
        ctx.player.persistentData.denathriusCombatDeaths = 0;
        advanceDenathriusQuest(ctx, ctx.player, 'FRIENDLY_DEATH', pendingDeaths);
      }
      const pendingAttacks = Number(ctx.player.persistentData.denathriusCombatAttacks ?? 0);
      if (pendingAttacks > 0) {
        ctx.player.persistentData.denathriusCombatAttacks = 0;
        advanceDenathriusQuest(ctx, ctx.player, 'ATTACK', pendingAttacks);
      }
      runDenathriusRewardStartOfTurn(ctx);
    },
    onFriendlyAttackInCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData.denathriusCombatAttacks =
        Number(ctx.friendlyPlayer.persistentData.denathriusCombatAttacks ?? 0) + 1;
    },
    onFriendlyDiedInCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData.denathriusCombatDeaths =
        Number(ctx.friendlyPlayer.persistentData.denathriusCombatDeaths ?? 0) + 1;
    },
  },
};

export function resolveExtraHeroChoiceB(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  allOptions?: ChoiceOption[],
): boolean {
  if (effectKey === 'DENATHRIUS_QUEST_PICK') {
    applyDenathriusQuestPick(ctx, option.id);
    return true;
  }
  if (effectKey === 'extra_hero_holmes') {
    if (option.id === 'real') {
      ctx.addSpellToHand(ctx.player, 'BG28_810');
      ctx.log('摩洛克·福尔摩斯：推理正确！获得 1 张酒馆币。');
    } else {
      ctx.log('摩洛克·福尔摩斯：猜错了！');
    }
    return true;
  }
  if (effectKey === 'extra_hero_telestras') {
    if (allOptions) {
      for (const other of allOptions) {
        if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
          returnMinionToPool(ctx.state, other.cardId, 1);
        }
      }
    }
    const cardId = option.cardId ?? option.id;
    const m = ctx.addMinionToHand(ctx.player, cardId, false, { lockedTurns: 6, checkTriple: false });
    if (m) {
      const giftId = typeof option.customPayload?.darkGiftId === 'string' ? option.customPayload.darkGiftId : undefined;
      const label = applyDarkGiftToMinion(ctx, m, giftId);
      ctx.log(`特莱斯塔斯：发现了 ${cardNameByIdB(ctx.catalog, cardId)}（${label}），第7回合解锁！`);
    } else {
      returnMinionToPool(ctx.state, cardId, 1);
    }
    return true;
  }
  return false;
}
