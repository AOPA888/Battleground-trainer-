import { MAX_HAND_SIZE, NON_TRIPLABLE_CARD_IDS, isHeroLegalForLobby, isHeroLegalForMidgameDiscover } from '../constants';
import {
  computeEffectiveStats,
  createMinionInstance,
  getEffectiveHeroId,
  getMinionDef,
  getMinionRaces,
  hasTribe,
} from '../enchantments';
import { getLegalTier7Minions, isMinionLegalForLobby, isSpellLegalForLobby, returnMinionToPool, returnSpellToPool } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import { applyDarkGiftToMinion, attachDarkGiftsToOptions } from '../timewarped';
import { applyTrinketOnPurchase, enqueueTrinketChoice } from '../trinkets';
import type { ActiveCatalog, ChoiceOption, CopiedDeathrattleEntry, MinionInstance, StitchedSnapshotItem } from '../types';
import { addPermBuff, buffAllFriendly, buffRandomFriendly, findAnyMinionByUid, findMinionByUid } from './helpers';
import type { HeroScript, MinionScript, RecruitContext } from './registry';

let _nzothFishAllScriptsRef: Record<string, MinionScript> = {};
export function setNzothFishAllScriptsRef(ref: Record<string, MinionScript>): void {
  _nzothFishAllScriptsRef = ref;
}

/**
 * 恩佐斯的鱼 (TB_BaconShop_HP_105t) 作为随从级监听：
 * - 对任意英雄生效（偷到/复制到鱼也能正常记录）
 * - 场上每一条存活的鱼独立记录
 * - 严格禁止记录另一条恩佐斯的鱼的亡语！
 * - 完整记录先天亡语、缝合怪被吃快照、磁力亡语以及邪恶仪式/梦魇/黑暗之赐/硬币/塔姆辛等后天亡语
 */
export const NZOTH_FISH_SCRIPT: MinionScript = {
  id: 'TB_BaconShop_HP_105t',
  onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
    if (dead.uid === self.uid) return;
    if (dead.cardId === 'TB_BaconShop_HP_105t') return; // 严禁鱼记录鱼！
    const selfHp = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).health;
    if (selfHp <= 0 || self.markedForDeath) return;

    const gained: CopiedDeathrattleEntry[] = [];
    const deadStats = computeEffectiveStats(dead, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);

    // 1) Innate card Deathrattle (special handling for Stitched Salvager snapshot)
    if (dead.cardId === 'BG31_999') {
      if (typeof dead.customData.stitchedList === 'string') {
        try {
          const parsed = JSON.parse(dead.customData.stitchedList) as StitchedSnapshotItem[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            const safeSnap = parsed.filter((it) => it && it.cardId !== 'BG31_999');
            if (safeSnap.length > 0) {
              gained.push({ kind: 'CARD', cardId: 'BG31_999', isGolden: dead.isGolden, stitchedList: safeSnap });
            }
          }
        } catch {
          // ignore malformed snapshot
        }
      }
    } else if (_nzothFishAllScriptsRef[dead.cardId]?.onDeathrattle) {
      gained.push({ kind: 'CARD', cardId: dead.cardId, isGolden: dead.isGolden });
    }

    // 2) Magnetic attachment Deathrattles
    for (const att of dead.magneticAttachments ?? []) {
      if (_nzothFishAllScriptsRef[att.cardId]?.onDeathrattle) {
        gained.push({ kind: 'CARD', cardId: att.cardId, isGolden: att.isGolden });
      }
    }

    // 3) Granted Deathrattles (do NOT copy extraDeathrattlesJson to avoid any indirect Fish->Fish chain)
    const skelDRs = Number(dead.customData.extraSkeletonDeathrattles ?? 0);
    if (skelDRs > 0) gained.push({ kind: 'SKELETON', count: skelDRs });
    const elemDRs = Number(dead.customData.extraElemDeathrattles ?? 0);
    if (elemDRs > 0) gained.push({ kind: 'ELEM', count: elemDRs });
    const nmStacks = Number(dead.customData.nightmareStacks ?? 0);
    if (nmStacks > 0) gained.push({ kind: 'NIGHTMARE', count: nmStacks, isGolden: false });
    const nmGoldenStacks = Number(dead.customData.nightmareGoldenStacks ?? 0);
    if (nmGoldenStacks > 0) gained.push({ kind: 'NIGHTMARE', count: nmGoldenStacks, isGolden: true });
    if (dead.customData.extraCoinDeathrattle) gained.push({ kind: 'COIN' });
    if (dead.customData._tamsinDr) gained.push({ kind: 'TAMSIN', atk: Math.max(0, deadStats.attack), hp: Math.max(0, deadStats.maxHealth) });
    if (dead.customData.dgFreshPerspective) gained.push({ kind: 'DG_FRESH' });
    if (dead.customData.dgMysticEssence) gained.push({ kind: 'DG_MYSTIC' });
    if (dead.customData.dgOffensiveSacrifice) gained.push({ kind: 'DG_OFFENSE', atk: Math.max(0, deadStats.attack) });
    if (dead.customData.dgDefensiveSacrifice) gained.push({ kind: 'DG_DEFENSE', hp: Math.max(0, deadStats.maxHealth) });
    if (dead.customData.dgGolemancy) gained.push({ kind: 'DG_GOLEM', atk: Math.max(1, deadStats.attack), hp: Math.max(1, deadStats.maxHealth) });

    if (gained.length === 0) return;

    let list: CopiedDeathrattleEntry[] = [];
    if (typeof self.customData.extraDeathrattlesJson === 'string') {
      try {
        const parsed = JSON.parse(self.customData.extraDeathrattlesJson);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [];
      }
    }
    const copies = self.isGolden ? 2 : 1;
    for (let i = 0; i < copies; i++) {
      for (const entry of gained) list.push(entry);
    }
    self.customData.extraDeathrattlesJson = JSON.stringify(list);
    const deadName = getMinionDef(ctx.catalog, dead.cardId)?.name ?? dead.cardId;
    ctx.emit('DEATHRATTLE', `恩佐斯的鱼复制了 ${deadName} 的亡语！`, { side: ctx.side, actorUid: self.uid });
  },
};

function cardNameById(catalog: ActiveCatalog, cardId: string): string {
  return getMinionDef(catalog, cardId)?.name ?? cardId;
}

function pickPoolMinion(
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

function addTripleRewardToHand(ctx: RecruitContext): void {
  const tier = Math.min(6, ctx.player.tavernTier + 1);
  ctx.addCardToHand(
    ctx.player,
    {
      uid: ctx.nextUid('tr'),
      kind: 'TRIPLE_REWARD',
      cardId: 'TRIPLE_REWARD',
      cost: 0,
      discoverTier: tier,
    },
    { allowOverflow: true },
  );
}

export const HERO_SCRIPTS_EXTRA_A: Record<string, HeroScript> = {
  // 1. 阿莱克丝塔萨 (1g, 4本解锁) - 发现一张龙牌
  TB_BaconShop_HERO_56: {
    id: 'TB_BaconShop_HERO_56',
    heroPowerCost: 1,
    unlockTier: 4,
    onHeroPower: (ctx) => {
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        ctx.player.tavernTier,
        3,
        (d) => d.races.includes('DRAGON') || d.races.includes('ALL'),
      );
      if (opts.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '红龙女王：发现一张龙牌',
        sourceCardId: 'TB_BaconShop_HERO_56',
        options: opts,
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 2. 阿兰娜·逐星 - 被动：14个友方随从攻击后，每回合购买的第一个随从免费
  TB_BaconShop_HERO_59: {
    id: 'TB_BaconShop_HERO_59',
    isPassive: true,
    onFriendlyAttackInCombat: (ctx) => {
      const cur = Number(ctx.friendlyPlayer.persistentData.arannaAtk ?? 0);
      if (cur < 14) {
        ctx.friendlyPlayer.persistentData.arannaAtk = cur + 1;
      }
    },
    onStartOfTurn: (ctx) => {
      ctx.player.heroPowerCustomData.arannaFreeUsed = false;
    },
    onModifyBuyCost: (player, kind, def) => {
      if (kind !== 'MINION') return def;
      const unlocked = Number(player.persistentData.arannaAtk ?? 0) >= 14;
      if (unlocked && !player.heroPowerCustomData.arannaFreeUsed) return 0;
      return def;
    },
    onAnyMinionBought: (ctx) => {
      if (Number(ctx.player.persistentData.arannaAtk ?? 0) >= 14 && !ctx.player.heroPowerCustomData.arannaFreeUsed) {
        ctx.player.heroPowerCustomData.arannaFreeUsed = true;
      }
    },
  },

  // 3. 艾德温·范克里夫 (1g) - 使一个随从获得+2/+2，每买4张牌提升+2/+2
  TB_BaconShop_HERO_01: {
    id: 'TB_BaconShop_HERO_01',
    heroPowerCost: 1,
    needsTarget: 'any_minion',
    onGameInit: (player) => {
      player.heroPowerCustomData.vcBonus = 2;
      player.heroPowerCustomData.vcBought = 0;
    },
    onAnyCardBought: (ctx) => {
      const cnt = Number(ctx.player.heroPowerCustomData.vcBought ?? 0) + 1;
      if (cnt >= 4) {
        ctx.player.heroPowerCustomData.vcBought = 0;
        ctx.player.heroPowerCustomData.vcBonus = Number(ctx.player.heroPowerCustomData.vcBonus ?? 2) + 2;
      } else {
        ctx.player.heroPowerCustomData.vcBought = cnt;
      }
    },
    onHeroPower: (ctx, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const b = Number(ctx.player.heroPowerCustomData.vcBonus ?? 2);
      addPermBuff(ctx, t, b, b, '打磨利刃');
      return true;
    },
  },

  // (已移除 艾萨拉女王 BG22_HERO_007：当前赛季无纳迦)

  // 5. 奥妮克希亚 - 复仇(4)：召唤雏龙并立即攻击，成长+1/+1
  BG22_HERO_305: {
    id: 'BG22_HERO_305',
    isPassive: true,
    onFriendlyDiedInCombat: (ctx) => {
      const cnt = Number(ctx.friendlyPlayer.persistentData._onyxiaDead ?? 0) + 1;
      if (cnt >= 4) {
        ctx.friendlyPlayer.persistentData._onyxiaDead = 0;
        const scale = Number(ctx.friendlyPlayer.persistentData.onyxiaScale ?? 0);
        ctx.friendlyPlayer.persistentData.onyxiaScale = scale + 1;
        const whelp = ctx.summonAt(ctx.side, 'BG22_HERO_305t', ctx.friendlyBoard.length, false);
        if (whelp) {
          if (scale > 0) ctx.addCombatBuff(ctx.side, whelp, scale, scale, '雏龙之母');
          const aliveEnemies = ctx.enemyBoard.filter(
            (e) => computeEffectiveStats(e, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health > 0,
          );
          const target = pickRandom(ctx.rng, aliveEnemies);
          if (target) {
            const defAtk = computeEffectiveStats(target, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).attack;
            ctx.emit('ATTACK', '奥妮克希亚召唤的雏龙立即发起攻击！', {
              side: ctx.side,
              actorUid: whelp.uid,
              targetUid: target.uid,
            });
            ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, 1 + scale, ctx.side, whelp, true);
            if (defAtk > 0) {
              ctx.dealDamageToMinion(ctx.side, whelp, defAtk, ctx.side === 'A' ? 'B' : 'A', target, false);
            }
          }
        }
      } else {
        ctx.friendlyPlayer.persistentData._onyxiaDead = cnt;
      }
    },
  },

  // 6. 巴罗夫领主 (1g) - 猜测获胜玩家，猜中得3张酒馆币
  TB_BaconShop_HERO_72: {
    id: 'TB_BaconShop_HERO_72',
    heroPowerCost: 1,
    onStartOfTurn: (ctx) => {
      if (ctx.player.heroPowerCustomData.barovBet) {
        const pickedId = String(ctx.player.heroPowerCustomData.barovBet);
        ctx.player.heroPowerCustomData.barovBet = '';
        const picked = ctx.state.players.find((p) => p.id === pickedId);
        const won = picked
          ? picked.eliminatedTurn === null && (Boolean(pickRandom(ctx.rng, [true, false])) || picked.tavernTier >= ctx.player.tavernTier)
          : false;
        if (won) {
          for (let i = 0; i < 3; i++) ctx.addSpellToHand(ctx.player, 'BG28_810');
          ctx.log('巴罗夫领主：竞猜成功！获得 3 张酒馆币。');
        } else {
          ctx.log('巴罗夫领主：竞猜落空。');
        }
      }
    },
    onHeroPower: (ctx) => {
      const others = ctx.state.players.filter((p) => p.id !== ctx.player.id && p.eliminatedTurn === null);
      if (others.length < 2) return false;
      const pair = sampleWithoutReplacement(ctx.rng, others, 2);
      const opts: ChoiceOption[] = pair.map((p) => ({
        id: p.id,
        kind: 'CUSTOM',
        cardId: p.heroId,
        label: p.name,
        description: `等级 ${p.tavernTier} · 生命 ${p.health}`,
      }));
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '巴罗夫领主：竞猜下一场获胜的玩家',
        sourceCardId: 'TB_BaconShop_HERO_72',
        options: opts,
        effectKey: 'extra_hero_barov_bet',
      });
      return true;
    },
  },

  // 7. 比格沃斯先生 - 被动：其他英雄死亡后，从其战队发现一个随从（保留附加效果）
  TB_BaconShop_HERO_70: {
    id: 'TB_BaconShop_HERO_70',
    isPassive: true,
    onOtherHeroDied: (ctx, deadPlayer) => {
      const snap = deadPlayer.lastKnownBoard?.minions;
      const source =
        snap && snap.length > 0
          ? snap.map((m) => ({ cardId: m.cardId, isGolden: m.isGolden, attack: m.attack, health: m.health }))
          : deadPlayer.board.map((m) => {
              const st = computeEffectiveStats(m, deadPlayer, deadPlayer.board, false, ctx.catalog);
              return { cardId: m.cardId, isGolden: m.isGolden, attack: st.attack, health: st.health };
            });
      if (source.length === 0) return;
      const picks = sampleWithoutReplacement(ctx.rng, source, Math.min(3, source.length));
      ctx.player.heroPowerCustomData.bigglesPending = JSON.stringify(picks);
      const opts: ChoiceOption[] = picks.map((m, idx) => ({
        id: String(idx),
        kind: 'MINION',
        cardId: m.cardId,
        label: `${m.isGolden ? '金色 ' : ''}${cardNameById(ctx.catalog, m.cardId)}`,
        description: `${m.attack}/${m.health}（保留属性）`,
        attack: m.attack,
        health: m.health,
      }));
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: `比格沃斯先生：从 ${deadPlayer.name} 的战队中发现一个随从`,
        sourceCardId: 'TB_BaconShop_HERO_70',
        options: opts,
        effectKey: 'extra_hero_bigglesworth',
      });
    },
  },

  // 8. 布鲁坎 (0g) - 选择一个元素，战斗开始时唤起
  BG22_HERO_001: {
    id: 'BG22_HERO_001',
    heroPowerCost: 0,
    onHeroPower: (ctx) => {
      const opts: ChoiceOption[] = [
        { id: 'earth', kind: 'CUSTOM', cardId: 'BG22_HERO_001p_t1', label: '大地祈咒', description: '战斗开始时：使4个随机友方随从获得“亡语：召唤一个1/1的元素”。' },
        { id: 'fire', kind: 'CUSTOM', cardId: 'BG22_HERO_001p_t2', label: '火焰祈咒', description: '战斗开始时：使你最左边的随从攻击力翻倍。' },
        { id: 'water', kind: 'CUSTOM', cardId: 'BG22_HERO_001p_t3', label: '水流祈咒', description: '战斗开始时：使你最右边的随从获得圣盾和嘲讽。' },
        { id: 'lightning', kind: 'CUSTOM', cardId: 'BG22_HERO_001p_t4', label: '闪电祈咒', description: '战斗开始时：对5个随机敌方随从造成1点伤害。' },
      ];
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '布鲁坎：选择一个元素祈咒',
        sourceCardId: 'BG22_HERO_001',
        options: opts,
        effectKey: 'extra_hero_brukan',
      });
      return true;
    },
    onStartOfCombat: (ctx) => {
      const elem = String(ctx.friendlyPlayer.heroPowerCustomData.brukanElem ?? '');
      if (!elem || ctx.friendlyBoard.length === 0) return;
      if (elem === 'earth') {
        const targets = sampleWithoutReplacement(ctx.rng, ctx.friendlyBoard, Math.min(4, ctx.friendlyBoard.length));
        for (const t of targets) {
          t.customData.extraElemDeathrattles = Number(t.customData.extraElemDeathrattles ?? 0) + 1;
        }
        ctx.emit('START_OF_COMBAT', `大地祈咒：为 ${targets.length} 个友方随从赋予召唤 1/1 元素的亡语！`, { side: ctx.side });
      } else if (elem === 'fire') {
        const left = ctx.friendlyBoard[0];
        const atk = computeEffectiveStats(left, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack;
        ctx.addCombatBuff(ctx.side, left, atk, 0, '火焰祈咒');
      } else if (elem === 'lightning') {
        const targets = sampleWithoutReplacement(ctx.rng, ctx.enemyBoard, Math.min(5, ctx.enemyBoard.length));
        for (const t of targets) {
          ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', t, 1, ctx.side, null, false);
        }
      } else if (elem === 'water') {
        const right = ctx.friendlyBoard[ctx.friendlyBoard.length - 1];
        ctx.addCombatBuff(ctx.side, right, 0, 0, '水流祈咒', ['DIVINE_SHIELD', 'TAUNT']);
      }
    },
  },

  // 9. 厨师曲奇 (0g) - 投入锅中，集齐3个后从它们的类型中发现随从
  BG21_HERO_020: {
    id: 'BG21_HERO_020',
    heroPowerCost: 0,
    needsTarget: 'any_minion',
    onHeroPower: (ctx, targetUid) => {
      const boardIdx = ctx.player.board.findIndex((m) => m.uid === targetUid);
      let target: MinionInstance | null = null;
      if (boardIdx >= 0) {
        target = ctx.player.board[boardIdx];
        ctx.player.board.splice(boardIdx, 1);
        returnMinionToPool(ctx.state, target.cardId, target.isGolden ? 3 : 1);
      } else {
        const shopIdx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
        if (shopIdx >= 0) {
          target = ctx.player.shop[shopIdx].minion ?? null;
          ctx.player.shop.splice(shopIdx, 1);
          if (target) returnMinionToPool(ctx.state, target.cardId, 1);
        }
      }
      if (!target) return false;
      const races = getMinionRaces(target, ctx.catalog).filter((r) => r !== 'NEUTRAL' && r !== 'INVALID');
      const pot = String(ctx.player.heroPowerCustomData.cookiePot ?? '')
        .split(',')
        .filter(Boolean);
      pot.push(races.length > 0 ? races.join('|') : 'ANY');
      if (pot.length >= 3) {
        ctx.player.heroPowerCustomData.cookiePot = '';
        const chosenRaces = new Set(
          pot.flatMap((entry) => entry.split('|')).filter((r) => r && r !== 'ANY'),
        );
        const opts =
          chosenRaces.size > 0
            ? buildDiscoverMinionOptions(
                ctx.state,
                ctx.catalog,
                ctx.player.tavernTier,
                3,
                (d) => d.races.includes('ALL') || d.races.some((r) => chosenRaces.has(r)),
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
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '厨师曲奇：从大锅中发现一个随从',
            sourceCardId: 'BG21_HERO_020',
            options: opts,
            effectKey: 'extra_hero_discover_to_hand',
          });
        }
      } else {
        ctx.player.heroPowerCustomData.cookiePot = pot.join(',');
      }
      return true;
    },
  },

  // 10. 大头目梵妮莎 (2g) - 发现一个等级1的随从，本回合每买一个随从提升1级
  BG37_HERO_300: {
    id: 'BG37_HERO_300',
    heroPowerCost: 2,
    onHeroPower: (ctx) => {
      const tier = Math.min(6, 1 + (ctx.player.turnCounters.minionsBought ?? 0));
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
      if (opts.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: `大头目梵妮莎：发现一个等级 ${tier} 的随从`,
        sourceCardId: 'BG37_HERO_300',
        options: opts,
        effectKey: 'extra_hero_discover_to_hand',
      });
      return true;
    },
  },

  // 11. 大主教奥萨尔 (0g, 第3回合解锁) - 下一张酒馆法术消耗减少1
  BG31_HERO_006: {
    id: 'BG31_HERO_006',
    heroPowerCost: 0,
    unlockTurn: 3,
    onHeroPower: (ctx) => {
      ctx.player.heroPowerCustomData.artSpellDisc = Number(ctx.player.heroPowerCustomData.artSpellDisc ?? 0) + 1;
      ctx.log('大主教奥萨尔：你购买的下一张酒馆法术牌消耗减少（1）枚铸币。');
      return true;
    },
    onModifyBuyCost: (player, kind, def) => {
      if (kind !== 'SPELL') return def;
      const d = Number(player.heroPowerCustomData.artSpellDisc ?? 0);
      return d > 0 ? Math.max(0, def - 1) : def;
    },
    onAnyCardBought: (ctx, kind) => {
      if (kind === 'SPELL' && Number(ctx.player.heroPowerCustomData.artSpellDisc ?? 0) > 0) {
        ctx.player.heroPowerCustomData.artSpellDisc = Number(ctx.player.heroPowerCustomData.artSpellDisc) - 1;
      }
    },
  },

  // 12. 德雷阿佳丝 (1g) - 弃一张牌随机获取一张畸变怪
  BG36_HERO_000: {
    id: 'BG36_HERO_000',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      if (ctx.player.hand.length === 0) return false;
      const card = pickRandom(ctx.rng, ctx.player.hand);
      if (!card) return false;
      ctx.discardHandCard(ctx.player, card.uid, false);
      const abId = pickPoolMinion(ctx, ctx.player.tavernTier, 'ABERRATION');
      if (abId) ctx.addMinionToHand(ctx.player, abId, false);
      return true;
    },
  },

  // 13. 德雷克塔尔 - 被动(第7回合解锁)：战斗中有空位时召唤攻击力最高随从的复制
  BG22_HERO_002: {
    id: 'BG22_HERO_002',
    isPassive: true,
    unlockTurn: 7,
    onStartOfTurn: (ctx) => {
      ctx.player.persistentData.drekUnlocked = ctx.state.turn >= 7;
    },
    onStartOfCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData._drekDone = false;
      if (ctx.turn >= 7) ctx.friendlyPlayer.persistentData.drekUnlocked = true;
      if (ctx.friendlyPlayer.persistentData.drekUnlocked && ctx.friendlyBoard.length > 0 && ctx.friendlyBoard.length < 7) {
        HERO_SCRIPTS_EXTRA_A.BG22_HERO_002.onBoardSpaceOpened?.(ctx);
      }
    },
    onBoardSpaceOpened: (ctx) => {
      if (ctx.turn < 7 && !ctx.friendlyPlayer.persistentData.drekUnlocked) return;
      if (ctx.friendlyPlayer.persistentData._drekDone) return;
      if (ctx.friendlyBoard.length === 0 || ctx.friendlyBoard.length >= 7) return;
      ctx.friendlyPlayer.persistentData._drekDone = true;
      const best = [...ctx.friendlyBoard].sort(
        (a, b) =>
          computeEffectiveStats(b, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack -
          computeEffectiveStats(a, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).attack,
      )[0];
      if (!best) return;
      const clone = ctx.summonAt(ctx.side, best.cardId, ctx.friendlyBoard.length, best.isGolden, {
        permanentEnchantments: best.permanentEnchantments.map((e) => ({ ...e })),
        combatEnchantments: best.combatEnchantments.map((e) => ({ ...e })),
      });
      if (clone) {
        ctx.emit('SUMMON', `德雷克塔尔召唤了 ${cardNameById(ctx.catalog, best.cardId)} 的复制！`, {
          side: ctx.side,
          actorUid: clone.uid,
        });
      }
    },
  },

  // 14. 典狱长 (1g, 2本解锁) - 消灭一个友方亡灵随机获取一张亡灵牌
  TB_BaconShop_HERO_702: {
    id: 'TB_BaconShop_HERO_702',
    heroPowerCost: 1,
    unlockTier: 2,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const hasAnyUndead = ctx.player.board.some((m) => hasTribe(m, 'UNDEAD', ctx.catalog));
      if (hasAnyUndead && !hasTribe(t, 'UNDEAD', ctx.catalog)) return false;
      if (!ctx.destroyFriendlyMinionInRecruit(ctx.player, t.uid, '典狱长')) return false;
      const undeadId = pickPoolMinion(ctx, ctx.player.tavernTier, 'UNDEAD');
      if (undeadId) ctx.addMinionToHand(ctx.player, undeadId, false);
      return true;
    },
  },

  // 15. 堕落的乔治 (1g) - 使一个随从获得圣盾
  TB_BaconShop_HERO_15: {
    id: 'TB_BaconShop_HERO_15',
    heroPowerCost: 1,
    needsTarget: 'any_minion',
    onHeroPower: (ctx, targetUid) => {
      const t = findAnyMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      addPermBuff(ctx, t, 0, 0, '圣光恩泽', ['DIVINE_SHIELD']);
      return true;
    },
  },

  // 16. 厄祖玛特 - 被动：战斗中有空位时召唤2/2嘲讽触须（每卖1随从+1/+1）
  BG23_HERO_201: {
    id: 'BG23_HERO_201',
    isPassive: true,
    onAnyMinionSold: (ctx) => {
      ctx.player.persistentData.ozumatScale = Number(ctx.player.persistentData.ozumatScale ?? 0) + 1;
    },
    onStartOfCombat: (ctx) => {
      ctx.friendlyPlayer.persistentData._ozumatDone = false;
      if (ctx.friendlyBoard.length < 7) {
        HERO_SCRIPTS_EXTRA_A.BG23_HERO_201.onBoardSpaceOpened?.(ctx);
      }
    },
    onBoardSpaceOpened: (ctx) => {
      if (ctx.friendlyPlayer.persistentData._ozumatDone) return;
      if (ctx.friendlyBoard.length >= 7) return;
      ctx.friendlyPlayer.persistentData._ozumatDone = true;
      const s = Number(ctx.friendlyPlayer.persistentData.ozumatScale ?? 0);
      const tent = ctx.summonAt(ctx.side, 'BG23_HERO_201pt', ctx.friendlyBoard.length, false);
      if (tent) {
        ctx.addCombatBuff(ctx.side, tent, s, s, '触须召唤', ['TAUNT']);
      }
    },
  },

  // 17. 恩佐斯 - 开局拥有2/2恩佐斯的鱼（亡语记录逻辑已下沉至随从脚本 NZOTH_FISH_SCRIPT）
  TB_BaconShop_HERO_93: {
    id: 'TB_BaconShop_HERO_93',
    isPassive: true,
    onGameInit: (player, catalog) => {
      const fish = createMinionInstance(`nzoth_fish_${player.id}`, catalog, 'TB_BaconShop_HP_105t', false);
      player.board.push(fish);
    },
  },

  // 18. 费林大使 - 跳过第1回合，发现6、4、2级随从各一个（锁在手牌）
  BG22_HERO_201: {
    id: 'BG22_HERO_201',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.faelinDone) {
        ctx.player.heroPowerCustomData.faelinDone = true;
        ctx.player.gold = 0;
        for (const [tier, lock] of [[6, 5], [4, 3], [2, 1]] as const) {
          const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
          if (opts.length > 0) {
            ctx.enqueueChoice(ctx.player, {
              kind: 'DISCOVER_MINION',
              title: `费林大使：发现一个等级 ${tier} 的随从（${lock}回合后解锁）`,
              sourceCardId: 'BG22_HERO_201',
              options: opts,
              effectKey: 'extra_hero_discover_locked',
              effectData: { lockedTurns: lock },
            });
          }
        }
      }
    },
  },

  // 19. 芬利·莫格顿爵士 - 对战开始时发现一个新的主英雄技能（不占用小时空第二技能槽）
  TB_BaconShop_HERO_40: {
    id: 'TB_BaconShop_HERO_40',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.finleyDone) {
        ctx.player.heroPowerCustomData.finleyDone = true;
        const pool = ctx.catalog.heroes.filter((h) => {
          if (h.id === 'TB_BaconShop_HERO_40' || h.id === 'BG35_HERO_001') return false;
          return isHeroLegalForLobby(h.id, ctx.state.activeTribes);
        });
        const picks = sampleWithoutReplacement(ctx.rng, pool, Math.min(3, pool.length));
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_HERO_POWER',
            title: '芬利爵士：发现一个新英雄技能',
            sourceCardId: 'TB_BaconShop_HERO_40',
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
            effectKey: 'EBG_Spell_037_HERO_POWER',
          });
        }
      }
    },
  },

  // 20. 风暴之王托里姆 - 对战开始发现7本随从，花掉60铸币解锁
  BG27_HERO_801: {
    id: 'BG27_HERO_801',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.thorimDone) {
        ctx.player.heroPowerCustomData.thorimDone = true;
        ctx.player.heroPowerCustomData.thorimSpent = 0;
        const t7 = getLegalTier7Minions(ctx.catalog, ctx.state.activeTribes);
        const picks = sampleWithoutReplacement(ctx.rng, t7, Math.min(3, t7.length));
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '风暴之王托里姆：发现一个等级7随从（花掉60铸币后解锁）',
            sourceCardId: 'BG27_HERO_801',
            options: picks.map((m) => ({
              id: m.id,
              kind: 'MINION',
              cardId: m.id,
              label: m.name,
              description: m.text,
              techLevel: 7,
              attack: m.attack,
              health: m.health,
            })),
            allEligibleOptions: t7.map((m) => ({
              id: m.id,
              kind: 'MINION',
              cardId: m.id,
              label: m.name,
              description: m.text,
              techLevel: 7,
              attack: m.attack,
              health: m.health,
            })),
            effectKey: 'extra_hero_thorim_pick',
          });
        }
      }
    },
    onGoldSpent: (ctx, amount) => {
      if (ctx.player.heroPowerCustomData.thorimUnlocked) return;
      const spent = Number(ctx.player.heroPowerCustomData.thorimSpent ?? 0) + amount;
      ctx.player.heroPowerCustomData.thorimSpent = spent;
      if (spent >= 60) {
        ctx.player.heroPowerCustomData.thorimUnlocked = true;
        for (const hc of ctx.player.hand) {
          if (hc.minion?.customData.thorimLocked) {
            hc.lockedTurns = 0;
            hc.minion.customData.thorimLocked = false;
          }
        }
        ctx.log('风暴之王托里姆：已花费60枚铸币，等级7随从已解锁！');
      }
    },
  },

  // 21. 疯狂金字塔 (2g) - 随机偷取酒馆中一个随从，使其生命值翻倍
  TB_BaconShop_HERO_39: {
    id: 'TB_BaconShop_HERO_39',
    heroPowerCost: 2,
    onHeroPower: (ctx) => {
      if (ctx.player.hand.length >= MAX_HAND_SIZE) return false;
      const minions = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
      const offer = pickRandom(ctx.rng, minions);
      if (!offer || !offer.minion) return false;
      const idx = ctx.player.shop.indexOf(offer);
      ctx.player.shop.splice(idx, 1);
      const stats = computeEffectiveStats(offer.minion, ctx.player, ctx.player.board, false, ctx.catalog);
      addPermBuff(ctx, offer.minion, 0, stats.health, '疯狂金字塔');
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

  // 22. 古夫·符文图腾 - 被动：购买总计20级卡牌后获取三连奖励
  BG20_HERO_242: {
    id: 'BG20_HERO_242',
    isPassive: true,
    onAnyCardBought: (ctx, _kind, _cardId, techLevel) => {
      const total = Number(ctx.player.heroPowerCustomData.guffLevels ?? 0) + Math.max(1, techLevel);
      if (total >= 20) {
        ctx.player.heroPowerCustomData.guffLevels = total - 20;
        addTripleRewardToHand(ctx);
        ctx.log('古夫·符文图腾：已购买20级卡牌，获取一份三连奖励！');
      } else {
        ctx.player.heroPowerCustomData.guffLevels = total;
      }
    },
  },

  // 23. 挂机的阿凯 - 跳过前2回合，第3回合发现3级和4级随从各一个
  TB_BaconShop_HERO_16: {
    id: 'TB_BaconShop_HERO_16',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 || ctx.state.turn === 2) {
        ctx.player.gold = 0;
        ctx.log(`挂机的阿凯：第 ${ctx.state.turn} 回合挂机中...`);
      } else if (ctx.state.turn === 3 && !ctx.player.heroPowerCustomData.afkDone) {
        ctx.player.heroPowerCustomData.afkDone = true;
        for (const tier of [3, 4]) {
          const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
          if (opts.length > 0) {
            ctx.enqueueChoice(ctx.player, {
              kind: 'DISCOVER_MINION',
              title: `挂机的阿凯：发现一个等级 ${tier} 的随从`,
              sourceCardId: 'TB_BaconShop_HERO_16',
              options: opts,
              effectKey: 'extra_hero_discover_to_hand',
            });
          }
        }
      }
    },
  },

  // 24. 馆长 - 开局拥有2/2烈毒全部类型融合怪
  TB_BaconShop_HERO_33: {
    id: 'TB_BaconShop_HERO_33',
    isPassive: true,
    onGameInit: (player, catalog) => {
      const amal = createMinionInstance(`curator_amal_${player.id}`, catalog, 'TB_BaconShop_HP_033t', false);
      amal.permanentEnchantments.push({ id: `amal_ven_${player.id}`, sourceName: '馆长', attack: 0, health: 0, keywords: ['VENOMOUS'] });
      player.board.push(amal);
    },
  },

  // 25. 海盗帕奇斯 (3g) - 获取一个海盗，每买一个海盗减1费
  TB_BaconShop_HERO_18: {
    id: 'TB_BaconShop_HERO_18',
    heroPowerCost: 3,
    getHeroPowerCost: (player, def) => Math.max(0, def - Number(player.heroPowerCustomData.patchesDisc ?? 0)),
    onAnyMinionBought: (ctx, bought) => {
      if (hasTribe(bought, 'PIRATE', ctx.catalog)) {
        ctx.player.heroPowerCustomData.patchesDisc = Number(ctx.player.heroPowerCustomData.patchesDisc ?? 0) + 1;
      }
    },
    onHeroPower: (ctx) => {
      const pid = pickPoolMinion(ctx, ctx.player.tavernTier, 'PIRATE');
      if (!pid) return false;
      ctx.player.heroPowerCustomData.patchesDisc = 0;
      ctx.addMinionToHand(ctx.player, pid, false);
      return true;
    },
  },

  // 26. 荷利戴医生 (1g) - 随机获取一张酒馆法术牌
  BG28_HERO_801: {
    id: 'BG28_HERO_801',
    heroPowerCost: 1,
    onHeroPower: (ctx) => {
      const spells = ctx.catalog.tavernSpells.filter(
        (s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes),
      );
      const pick = pickRandom(ctx.rng, spells);
      if (!pick) return false;
      ctx.addSpellToHand(ctx.player, pick.id);
      return true;
    },
  },

  // 27. 霍格船长 - 被动：每买一个海盗获得1枚铸币
  BG26_HERO_101: {
    id: 'BG26_HERO_101',
    isPassive: true,
    onAnyMinionBought: (ctx, bought) => {
      if (hasTribe(bought, 'PIRATE', ctx.catalog)) {
        ctx.player.gold += 1;
      }
    },
  },

  // 28. 基希克斯 (2g) - 随机获取2张随从牌，使用其中一张时弃掉另一张
  BG36_HERO_002: {
    id: 'BG36_HERO_002',
    heroPowerCost: 2,
    onHeroPower: (ctx) => {
      const pairId = ctx.nextUid('kix');
      let added = 0;
      for (let i = 0; i < 2; i++) {
        const mid = pickPoolMinion(ctx, ctx.player.tavernTier);
        if (mid) {
          const m = ctx.addMinionToHand(ctx.player, mid, false);
          if (m) {
            m.customData.kixPairId = pairId;
            added++;
          }
        }
      }
      return added > 0;
    },
    onAnyMinionPlayed: (ctx, played) => {
      const pairId = played.customData.kixPairId;
      if (!pairId) return;
      const partner = ctx.player.hand.find((h) => h.kind === 'MINION' && h.minion?.customData.kixPairId === pairId);
      if (partner) {
        ctx.discardHandCard(ctx.player, partner.uid, false);
      }
    },
  },

  // 29. 吉恩，狼人国王 - 第4回合发现两项新英雄技能（第一项替换主技能，第二项作为第二技能）
  BG35_HERO_001: {
    id: 'BG35_HERO_001',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 4 && !ctx.player.heroPowerCustomData.gennDone) {
        ctx.player.heroPowerCustomData.gennDone = true;
        const otherHeroes = ctx.catalog.heroes.filter(
          (h) =>
            h.heroPowerName &&
            isHeroLegalForMidgameDiscover(h.id, ctx.state.activeTribes, ctx.state.turn, {
              currentHeroId: ctx.player.heroId,
              effectiveHeroId: getEffectiveHeroId(ctx.player),
              secondHeroPowerId: ctx.player.secondHeroPowerId,
              hasPilferedLamps: ctx.player.persistentData.denathriusRewardId === 'BG24_Reward_350',
              forGenn: true,
            }),
        );
        const primaryPicks = sampleWithoutReplacement(ctx.rng, otherHeroes, Math.min(3, otherHeroes.length));
        if (primaryPicks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_HERO_POWER',
            title: '吉恩·格雷迈恩（1/2）：发现第一项新英雄技能',
            sourceCardId: 'BG35_HERO_001',
            options: primaryPicks.map((h, i) => ({
              id: `genn_hp1_${i}`,
              kind: 'HERO_POWER' as const,
              heroId: h.id,
              cardId: h.heroPowerId || h.id,
              label: `${h.name}：${h.heroPowerName}`,
              description: h.heroPowerText,
              cost: h.heroPowerCost,
            })),
            effectKey: 'EBG_Spell_037_HERO_POWER',
            effectData: { triggerGennSecond: true },
          });
        }
      }
    },
  },

  // 30. 加拉克苏斯大王 - 友方随从造成150点伤害后打开扭曲虚空传送门
  TB_BaconShop_HERO_37: {
    id: 'TB_BaconShop_HERO_37',
    isPassive: true,
    onFriendlyDamageDealtInCombat: (ctx, amount) => {
      const cur = Number(ctx.friendlyPlayer.persistentData.jaraxxusDmg ?? 0);
      if (cur < 150) {
        ctx.friendlyPlayer.persistentData.jaraxxusDmg = cur + amount;
      }
    },
    onStartOfTurn: (ctx) => {
      if (Number(ctx.player.persistentData.jaraxxusDmg ?? 0) >= 150) {
        const demonId = pickPoolMinion(ctx, ctx.player.tavernTier, 'DEMON');
        if (demonId) ctx.addMinionToHand(ctx.player, demonId, false);
        buffAllFriendly(ctx, ctx.player, 2, 2, '扭曲虚空传送门', (m) => hasTribe(m, 'DEMON', ctx.catalog));
        ctx.log('加拉克苏斯大王：扭曲虚空传送门召唤了一张恶魔牌并强化了恶魔！');
      }
    },
  },

  // 31. 劫匪之王托瓦格尔 (11g) - 偷取酒馆中所有牌，每回合减1费
  BG23_HERO_305: {
    id: 'BG23_HERO_305',
    heroPowerCost: 11,
    getHeroPowerCost: (player, def) => Math.max(0, def - Number(player.heroPowerCustomData.togDisc ?? 0)),
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn > 1) {
        ctx.player.heroPowerCustomData.togDisc = Number(ctx.player.heroPowerCustomData.togDisc ?? 0) + 1;
      }
    },
    onHeroPower: (ctx) => {
      if (ctx.player.shop.length === 0 || ctx.player.hand.length >= MAX_HAND_SIZE) return false;
      const items = ctx.player.shop.splice(0);
      for (const offer of items) {
        if (ctx.player.hand.length >= MAX_HAND_SIZE) {
          if (offer.kind === 'MINION') {
            if (!offer.minion?.isToken) returnMinionToPool(ctx.state, offer.cardId, offer.minion?.isGolden ? 3 : 1);
          } else {
            returnSpellToPool(ctx.state, offer.cardId, 1);
          }
          continue;
        }
        if (offer.kind === 'MINION' && offer.minion) {
          ctx.addCardToHand(ctx.player, {
            uid: ctx.nextUid('h'),
            kind: 'MINION',
            cardId: offer.cardId,
            cost: 0,
            minion: offer.minion,
          });
          ctx.checkAndResolveTriple(ctx.player, offer.cardId);
        } else {
          ctx.addSpellToHand(ctx.player, offer.cardId);
        }
      }
      ctx.player.heroPowerCustomData.togDisc = 0;
      return true;
    },
  },

  // 32. 经理马林 - 第5回合选择一项小型饰品并购买（官方98张小型饰品池，4选1，按本局种族过滤）
  BG30_HERO_304: {
    id: 'BG30_HERO_304',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 5 && !ctx.player.heroPowerCustomData.marinDone) {
        ctx.player.heroPowerCustomData.marinDone = true;
        enqueueTrinketChoice(ctx, 'LESSER', '经理马林：选择一项小型饰品并购买', 'BG30_HERO_304', 0);
      }
    },
  },

  // 33. 菌菇术士弗洛格尔 - 被动：出售5个随从后随机获取一个鱼人
  TB_BaconShop_HERO_55: {
    id: 'TB_BaconShop_HERO_55',
    isPassive: true,
    onAnyMinionSold: (ctx) => {
      const cnt = Number(ctx.player.heroPowerCustomData.flurgSold ?? 0) + 1;
      if (cnt >= 5) {
        ctx.player.heroPowerCustomData.flurgSold = 0;
        const mid = pickPoolMinion(ctx, ctx.player.tavernTier, 'MURLOC');
        if (mid) ctx.addMinionToHand(ctx.player, mid, false);
      } else {
        ctx.player.heroPowerCustomData.flurgSold = cnt;
      }
    },
  },

  // 34. 凯瑞尔·罗姆 (0g) - 随机使N个友方随从获得+A/+H，每回合后选择提升
  BG21_HERO_000: {
    id: 'BG21_HERO_000',
    heroPowerCost: 0,
    onGameInit: (player) => {
      player.heroPowerCustomData.carielAtk = 1;
      player.heroPowerCustomData.carielHp = 1;
      player.heroPowerCustomData.carielTargets = 1;
    },
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn >= 2) {
        ctx.enqueueChoice(ctx.player, {
          kind: 'CHOOSE_ONE',
          title: '凯瑞尔·罗姆：选择一项英雄技能提升',
          sourceCardId: 'BG21_HERO_000',
          options: [
            { id: 'atk', kind: 'CUSTOM', cardId: 'BG21_HERO_000p', label: '提升攻击力 (+2/+0)', description: '信念使随从额外获得 +2 攻击力。' },
            { id: 'hp', kind: 'CUSTOM', cardId: 'BG21_HERO_000p', label: '提升生命值 (+0/+2)', description: '信念使随从额外获得 +2 生命值。' },
            { id: 'cnt', kind: 'CUSTOM', cardId: 'BG21_HERO_000p', label: '增加目标 (+1个随从)', description: '信念额外作用于 1 个友方随从。' },
          ],
          effectKey: 'extra_hero_cariel_upgrade',
        });
      }
    },
    onHeroPower: (ctx) => {
      if (ctx.player.board.length === 0) return false;
      const a = Number(ctx.player.heroPowerCustomData.carielAtk ?? 1);
      const h = Number(ctx.player.heroPowerCustomData.carielHp ?? 1);
      const n = Math.min(ctx.player.board.length, Number(ctx.player.heroPowerCustomData.carielTargets ?? 1));
      const picks = sampleWithoutReplacement(ctx.rng, ctx.player.board, n);
      for (const m of picks) addPermBuff(ctx, m, a, h, '信念');
      return true;
    },
  },

  // 35. 克隆大师泽里克 (0g, 每局一次) - 召唤一个友方随从的完全相同复制
  BG31_HERO_005: {
    id: 'BG31_HERO_005',
    heroPowerCost: 0,
    oneTimePerGame: true,
    needsTarget: 'friendly_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.board.length >= 7) return false;
      const t = findMinionByUid(ctx.player, targetUid);
      if (!t) return false;
      const copy: MinionInstance = {
        ...t,
        uid: ctx.nextUid('zerek'),
        permanentEnchantments: t.permanentEnchantments.map((e) => ({ ...e, id: ctx.nextUid('enc') })),
        combatEnchantments: [],
        tempKeywordsUntilNextTurn: [...t.tempKeywordsUntilNextTurn],
        customData: { ...t.customData },
      };
      ctx.player.board.push(copy);
      ctx.checkAndResolveTriple(ctx.player, copy.cardId);
      return true;
    },
  },

  // 36. 克苏恩 - 被动：回合结束时使随机友方随从+1/+1，重复N次（每回合提升）
  TB_BaconShop_HERO_29: {
    id: 'TB_BaconShop_HERO_29',
    isPassive: true,
    onEndOfTurn: (ctx) => {
      const reps = Number(ctx.player.heroPowerCustomData.cthunReps ?? 0) + 1;
      ctx.player.heroPowerCustomData.cthunReps = reps;
      for (let i = 0; i < reps; i++) {
        buffRandomFriendly(ctx, ctx.player, 1, 1, '古神低语');
      }
    },
  },

  // 37. 扣子 - 第8回合选择一项大型饰品并购买（官方101张大型饰品池，4选1，按本局种族过滤）
  BG32_HERO_002: {
    id: 'BG32_HERO_002',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 8 && !ctx.player.heroPowerCustomData.buttonsDone) {
        ctx.player.heroPowerCustomData.buttonsDone = true;
        enqueueTrinketChoice(ctx, 'GREATER', '扣子：选择一项大型饰品并购买', 'BG32_HERO_002', 0);
      }
    },
  },

  // 38. 狂风之翼 (0g) - 选择航线，完成飞行时获得特效
  BG20_HERO_283: {
    id: 'BG20_HERO_283',
    heroPowerCost: 0,
    onStartOfTurn: (ctx) => {
      const rem = Number(ctx.player.heroPowerCustomData.galeTurns ?? 0);
      const route = String(ctx.player.heroPowerCustomData.galeRoute ?? '');
      if (rem > 0 && route) {
        if (rem === 1) {
          ctx.player.heroPowerCustomData.galeTurns = 0;
          ctx.player.heroPowerCustomData.galeRoute = '';
          if (route === 'westfall') {
            const allOneCost = ctx.catalog.tavernSpells.filter((s) => s.cost === 1 && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
            const oneCostSpells = allOneCost.filter((s) => s.techLevel <= ctx.player.tavernTier);
            const fallbackOneCost = oneCostSpells.length > 0 ? oneCostSpells : allOneCost;
            const sp = pickRandom(ctx.rng, fallbackOneCost);
            if (sp) {
              ctx.addSpellToHand(ctx.player, sp.id);
              ctx.log(`狂风之翼：抵达西部荒野，随机获取了 1 费酒馆法术【${sp.name}】！`);
            }
          } else if (route === 'ironforge') {
            ctx.player.gold += 2;
            ctx.log('狂风之翼：抵达铁炉堡，获得 2 枚铸币！');
          } else if (route === 'eastern') {
            const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3);
            if (opts.length > 0) {
              ctx.enqueueChoice(ctx.player, {
                kind: 'DISCOVER_MINION',
                title: '狂风之翼：抵达东瘟疫之地，发现一个随从',
                sourceCardId: 'BG20_HERO_283',
                options: opts,
                effectKey: 'extra_hero_discover_to_hand',
              });
            }
          }
        } else {
          ctx.player.heroPowerCustomData.galeTurns = rem - 1;
        }
      }
    },
    onHeroPower: (ctx) => {
      if (Number(ctx.player.heroPowerCustomData.galeTurns ?? 0) > 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '狂风之翼：选择航线',
        sourceCardId: 'BG20_HERO_283',
        options: [
          { id: 'westfall', kind: 'CUSTOM', cardId: 'BG20_HERO_283p_t1', label: '西部荒野（1回合）', description: '1回合后，随机获取一张消耗为（1）枚铸币的酒馆法术牌。' },
          { id: 'ironforge', kind: 'CUSTOM', cardId: 'BG20_HERO_283p_t2', label: '铁炉堡（2回合）', description: '2回合后，获得2枚铸币。' },
          { id: 'eastern', kind: 'CUSTOM', cardId: 'BG20_HERO_283p_t3', label: '东瘟疫之地（3回合）', description: '3回合后，发现一个你当前等级的随从。' },
        ],
        effectKey: 'extra_hero_galewing',
      });
      return true;
    },
  },

  // 39. 拉卡尼休 - 被动：酒馆法术额外+1/+1，每3回合提升
  TB_BaconShop_HERO_75: {
    id: 'TB_BaconShop_HERO_75',
    isPassive: true,
    onGameInit: (player) => {
      player.persistentData.spellBonusAtk = Number(player.persistentData.spellBonusAtk ?? 0) + 1;
      player.persistentData.spellBonusHp = Number(player.persistentData.spellBonusHp ?? 0) + 1;
    },
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn > 1 && (ctx.state.turn - 1) % 3 === 0) {
        ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + 1;
        ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + 1;
        ctx.log('拉卡尼休：你的酒馆法术加成提升 +1/+1！');
      }
    },
  },

  // 40. 了不起的杰弗里斯 (3g, 限3次) - 若有两个相同随从，找到第三个
  TB_BaconShop_HERO_91: {
    id: 'TB_BaconShop_HERO_91',
    heroPowerCost: 3,
    onHeroPower: (ctx) => {
      const used = Number(ctx.player.heroPowerCustomData.zephUsed ?? 0);
      if (used >= 3) return false;
      const counts = new Map<string, number>();
      for (const m of ctx.player.board) {
        if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) counts.set(m.cardId, (counts.get(m.cardId) ?? 0) + 1);
      }
      for (const h of ctx.player.hand) {
        if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) {
          counts.set(h.cardId, (counts.get(h.cardId) ?? 0) + 1);
        }
      }
      const pairCardId = [...counts.entries()].find(([, n]) => n >= 2)?.[0];
      if (!pairCardId) return false;
      ctx.player.heroPowerCustomData.zephUsed = used + 1;
      ctx.addMinionToHand(ctx.player, pairCardId, false, { checkTriple: true });
      return true;
    },
  },

  // 41. 林地守护者欧穆 - 被动：升级酒馆后获得2枚铸币
  TB_BaconShop_HERO_74: {
    id: 'TB_BaconShop_HERO_74',
    isPassive: true,
    onTavernUpgrade: (ctx) => {
      ctx.player.gold += 2;
      ctx.log('林地守护者欧穆：升级酒馆，获得 2 枚铸币！');
    },
  },

  // 42. 洛，在世传奇 - 被动：15个友方随从攻击后获取一份三连奖励
  BG33_HERO_001: {
    id: 'BG33_HERO_001',
    isPassive: true,
    onFriendlyAttackInCombat: (ctx) => {
      const cnt = Number(ctx.friendlyPlayer.persistentData.lohAtk ?? 0) + 1;
      if (cnt >= 15) {
        ctx.friendlyPlayer.persistentData.lohAtk = 0;
        ctx.friendlyPlayer.persistentData.lohPendingRewards =
          Number(ctx.friendlyPlayer.persistentData.lohPendingRewards ?? 0) + 1;
      } else {
        ctx.friendlyPlayer.persistentData.lohAtk = cnt;
      }
    },
    onStartOfTurn: (ctx) => {
      const pending = Number(ctx.player.persistentData.lohPendingRewards ?? 0);
      if (pending > 0) {
        ctx.player.persistentData.lohPendingRewards = 0;
        for (let i = 0; i < pending; i++) addTripleRewardToHand(ctx);
        ctx.log(`洛，在世传奇：获得 ${pending} 份三连奖励！`);
      }
    },
  },

  // 43. 玛维·影歌 (1g) - 选择酒馆中一张牌锁入手牌，2回合后解锁
  TB_BaconShop_HERO_62: {
    id: 'TB_BaconShop_HERO_62',
    heroPowerCost: 1,
    needsTarget: 'shop_minion',
    onHeroPower: (ctx, targetUid) => {
      if (ctx.player.hand.length >= MAX_HAND_SIZE) return false;
      const idx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (idx < 0) return false;
      const offer = ctx.player.shop.splice(idx, 1)[0];
      if (!offer.minion) return false;
      ctx.addCardToHand(ctx.player, {
        uid: ctx.nextUid('h'),
        kind: 'MINION',
        cardId: offer.cardId,
        cost: 0,
        lockedTurns: 2,
        minion: offer.minion,
      });
      return true;
    },
  },

  // 44. 贸易亲王加里维克斯 - 被动：每出售一个随从，下回合获得1枚铸币
  TB_BaconShop_HERO_10: {
    id: 'TB_BaconShop_HERO_10',
    isPassive: true,
    onAnyMinionSold: (ctx) => {
      ctx.player.heroPowerCustomData.gallyBank = Number(ctx.player.heroPowerCustomData.gallyBank ?? 0) + 1;
    },
    onStartOfTurn: (ctx) => {
      const bank = Number(ctx.player.heroPowerCustomData.gallyBank ?? 0);
      if (bank > 0) {
        ctx.player.heroPowerCustomData.gallyBank = 0;
        ctx.player.gold += bank;
        ctx.log(`贸易亲王加里维克斯：获得上回合存下的 ${bank} 枚铸币！`);
      }
    },
  },

  // 45. 梦魇之王萨维斯 - 被动：每4回合发现一张具有黑暗之赐的随从牌
  BG36_HERO_105: {
    id: 'BG36_HERO_105',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn % 4 === 0) {
        const opts = attachDarkGiftsToOptions(
          ctx.rng,
          buildDiscoverMinionOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3),
          { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
        );
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '梦魇之王萨维斯：发现一张具有黑暗之赐的随从牌',
            sourceCardId: 'BG36_HERO_105',
            options: opts,
            effectKey: 'extra_hero_discover_dark_gift',
          });
        }
      }
    },
  },
};

export function resolveExtraHeroChoiceA(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
  effectData?: Record<string, number | string | boolean>,
  allOptions?: ChoiceOption[],
): boolean {
  const returnUnchosen = () => {
    if (!allOptions) return;
    for (const other of allOptions) {
      if (other.id !== option.id && other.cardId && other.kind === 'MINION') {
        returnMinionToPool(ctx.state, other.cardId, 1);
      }
    }
  };
  if (effectKey === 'extra_hero_discover_to_hand') {
    returnUnchosen();
    const cardId = option.cardId ?? option.id;
    const added = ctx.addMinionToHand(ctx.player, cardId, false);
    if (!added) returnMinionToPool(ctx.state, cardId, 1);
    return true;
  }
  if (effectKey === 'extra_hero_discover_locked') {
    returnUnchosen();
    const cardId = option.cardId ?? option.id;
    const lockedTurns = Number(effectData?.lockedTurns ?? 2);
    const added = ctx.addMinionToHand(ctx.player, cardId, false, { lockedTurns });
    if (!added) returnMinionToPool(ctx.state, cardId, 1);
    return true;
  }
  if (effectKey === 'extra_hero_discover_dark_gift') {
    returnUnchosen();
    const cardId = option.cardId ?? option.id;
    const m = ctx.addMinionToHand(ctx.player, cardId, false, { checkTriple: false });
    if (m) {
      const giftId = typeof option.customPayload?.darkGiftId === 'string' ? option.customPayload.darkGiftId : undefined;
      const label = applyDarkGiftToMinion(ctx, m, giftId);
      ctx.log(`黑暗之赐：${cardNameById(ctx.catalog, cardId)} 获得了 ${label}！`);
      if (!m.isGolden) {
        ctx.checkAndResolveTriple(ctx.player, m.cardId);
      }
    } else {
      returnMinionToPool(ctx.state, cardId, 1);
    }
    return true;
  }
  if (effectKey === 'extra_hero_thorim_pick') {
    returnUnchosen();
    const cardId = option.cardId ?? option.id;
    const m = ctx.addMinionToHand(ctx.player, cardId, false, { lockedTurns: 99 });
    if (m) m.customData.thorimLocked = true;
    return true;
  }
  if (effectKey === 'extra_hero_barov_bet') {
    ctx.player.heroPowerCustomData.barovBet = option.id;
    ctx.log(`巴罗夫领主：已下注 ${option.label}。`);
    return true;
  }
  if (effectKey === 'extra_hero_bigglesworth') {
    const raw = String(ctx.player.heroPowerCustomData.bigglesPending ?? '[]');
    ctx.player.heroPowerCustomData.bigglesPending = '';
    try {
      const list = JSON.parse(raw) as Array<{ cardId: string; isGolden: boolean; attack: number; health: number }>;
      const picked = list[Number(option.id)];
      if (picked) {
        const clone = createMinionInstance(ctx.nextUid('bgw'), ctx.catalog, picked.cardId, picked.isGolden);
        const da = Math.max(0, picked.attack - clone.baseAttack);
        const dh = Math.max(0, picked.health - clone.baseHealth);
        if (da > 0 || dh > 0) {
          addPermBuff(ctx, clone, da, dh, '比格沃斯先生');
        }
        ctx.addCardToHand(ctx.player, {
          uid: ctx.nextUid('h'),
          kind: 'MINION',
          cardId: clone.cardId,
          cost: 0,
          minion: clone,
        });
        ctx.checkAndResolveTriple(ctx.player, clone.cardId);
      }
    } catch {
      // ignore parse errors
    }
    return true;
  }
  if (effectKey === 'extra_hero_brukan') {
    ctx.player.heroPowerCustomData.brukanElem = option.id;
    ctx.log(`布鲁坎：本回合选择了 ${option.label}。`);
    return true;
  }
  if (effectKey === 'extra_hero_nguyen_pick') {
    const targetHeroId = option.heroId ?? option.id;
    const hDef = ctx.catalog.heroById[targetHeroId];
    if (hDef) {
      ctx.player.nguyenHeroId = targetHeroId;
      const targetScript = ctx.registry.heroes[targetHeroId];
      ctx.player.heroPowerUsesLeft = targetScript?.usesPerTurn ?? 1;
      ctx.player.heroPowerUsedThisTurn = false;
      ctx.player.heroPowerCustomData.cooldown = 0;
      ctx.log(`阮大师：本回合切换为【${hDef.heroPowerName}】（${hDef.name}）！`);
    }
    return true;
  }
  if (effectKey === 'extra_hero_grant_second_hp') {
    const hpId = option.id;
    ctx.player.secondHeroPowerId = hpId;
    ctx.player.secondHeroPowerUsedThisTurn = false;
    ctx.player.secondHeroPowerUsesLeft = 1;
    ctx.player.secondHeroPowerCustomData = {};
    if (hpId === 'BG34_HERO_000p') {
      ctx.player.persistentData.murozondMajorTurn = Math.max(8, ctx.state.turn + 1);
    } else if (hpId === 'BG32_HERO_002p') {
      ctx.player.persistentData.buttonsTrinketTurn = Math.max(8, ctx.state.turn + 1);
    } else if (hpId === 'BG20_HERO_242p') {
      ctx.player.secondHeroPowerCustomData.levelsLeft = 20;
    } else if (hpId === 'TB_BaconShop_HP_102') {
      ctx.player.secondHeroPowerCustomData.wishesLeft = 3;
    } else if (hpId === 'BG34_HERO_002p') {
      const candidateIds = new Set<string>();
      for (const m of ctx.player.board) if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) candidateIds.add(m.cardId);
      for (const h of ctx.player.hand) if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) candidateIds.add(h.cardId);
      for (const cid of candidateIds) ctx.checkAndResolveTriple(ctx.player, cid);
    }
    ctx.log(`获得了新的英雄技能：${option.label}！`);
    return true;
  }
  if (effectKey === 'extra_hero_trinket_buy') {
    applyTrinketOnPurchase(ctx, option.id, Number(effectData?.discount ?? 0));
    return true;
  }
  if (effectKey === 'extra_hero_cariel_upgrade') {
    if (option.id === 'atk') {
      ctx.player.heroPowerCustomData.carielAtk = Number(ctx.player.heroPowerCustomData.carielAtk ?? 1) + 2;
    } else if (option.id === 'hp') {
      ctx.player.heroPowerCustomData.carielHp = Number(ctx.player.heroPowerCustomData.carielHp ?? 1) + 2;
    } else {
      ctx.player.heroPowerCustomData.carielTargets = Math.min(7, Number(ctx.player.heroPowerCustomData.carielTargets ?? 1) + 1);
    }
    return true;
  }
  if (effectKey === 'extra_hero_galewing') {
    ctx.player.heroPowerCustomData.galeRoute = option.id;
    ctx.player.heroPowerCustomData.galeTurns = option.id === 'westfall' ? 1 : option.id === 'ironforge' ? 2 : 3;
    ctx.log(`狂风之翼：起飞前往 ${option.label}！`);
    return true;
  }
  return false;
}
