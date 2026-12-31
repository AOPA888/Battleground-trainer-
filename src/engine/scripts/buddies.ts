import {
  computeEffectiveStats,
  countDistinctBonusKeywords,
  getDistinctTribeCount,
  getMinionDef,
  getMinionKeywords,
  getMinionName,
  getMinionTechLevel,
  hasTribe,
} from '../enchantments';
import { getLegalTier7Minions, isMinionLegalForLobby, isSpellLegalForLobby, returnShopToPools } from '../pool';
import { nextInt, pickRandom, sampleWithoutReplacement } from '../rng';
import { enqueueDarkmoonPrizeT3Choice } from '../timewarped';
import type { ActiveCatalog, CopiedDeathrattleEntry, GameState, Keyword, MinionInstance, StitchedSnapshotItem, SyncedBuddyDef } from '../types';
import { addPermBuff, buffAllFriendly, scale } from './helpers';
import type { MinionScript, RecruitContext, SpellScript } from './registry';

let _buddyAllScriptsRef: Record<string, MinionScript> = {};
let _buddyAllSpellScriptsRef: Record<string, SpellScript> = {};
export function setBuddyAllScriptsRef(ref: Record<string, MinionScript>): void {
  _buddyAllScriptsRef = ref;
}
export function setBuddyAllSpellScriptsRef(ref: Record<string, SpellScript>): void {
  _buddyAllSpellScriptsRef = ref;
}

export function isBuddyCard(catalog: ActiveCatalog, cardId: string): boolean {
  return Boolean(catalog.buddyById[cardId]) || cardId.includes('_Buddy');
}

/**
 * Official solo lobby legality for E.T.C. Buddies:
 * - Never allow Naga or Naga-required buddies.
 * - If buddy has specific races (not ALL / neutral), at least one race must be in `activeTribes` (dual-tribe rule).
 * - Any `textRequiredTribes` must all be in `activeTribes`.
 */
export function isBuddyLegalForLobby(buddy: SyncedBuddyDef, activeTribes: string[]): boolean {
  if (buddy.races.includes('NAGA')) return false;
  if (buddy.textRequiredTribes?.includes('NAGA')) return false;

  const tribalRaces = buddy.races.filter((r) => r && r !== 'ALL' && r !== 'NEUTRAL');
  if (tribalRaces.length > 0 && !tribalRaces.some((r) => activeTribes.includes(r))) {
    return false;
  }
  if (buddy.textRequiredTribes && buddy.textRequiredTribes.length > 0) {
    if (!buddy.textRequiredTribes.every((r) => activeTribes.includes(r))) {
      return false;
    }
  }
  return true;
}

export function getLegalEtcBuddies(
  state: GameState,
  catalog: ActiveCatalog,
  maxTier: number,
): SyncedBuddyDef[] {
  const cap = Math.max(1, Math.min(6, maxTier));
  return catalog.buddies.filter((b) => b.techLevel <= cap && isBuddyLegalForLobby(b, state.activeTribes));
}

function getLegalMinions(ctx: { catalog: ActiveCatalog; state?: GameState; activeTribes?: string[] }, pred?: (m: ActiveCatalog['minions'][number]) => boolean) {
  const tribes = ctx.activeTribes ?? ctx.state?.activeTribes ?? ctx.catalog.activeTribes;
  return ctx.catalog.minions.filter((m) => isMinionLegalForLobby(m, tribes) && (!pred || pred(m)));
}

function getLegalSpells(ctx: { catalog: ActiveCatalog; state?: GameState; activeTribes?: string[] }, pred?: (s: ActiveCatalog['tavernSpells'][number]) => boolean) {
  const tribes = ctx.activeTribes ?? ctx.state?.activeTribes ?? ctx.catalog.activeTribes;
  return ctx.catalog.tavernSpells.filter((s) => isSpellLegalForLobby(s.id, tribes) && (!pred || pred(s)));
}

function makeFallbackBuddyScript(id: string): MinionScript {
  return { id };
}

function addRandomSpellOfTier(ctx: RecruitContext, tier: number): void {
  const pool = getLegalSpells(ctx, (s) => s.techLevel === tier);
  const pick = pickRandom(ctx.rng, pool.length > 0 ? pool : getLegalSpells(ctx, (s) => s.techLevel <= Math.max(1, tier)));
  if (pick) ctx.addSpellToHand(ctx.player, pick.id);
}

const HELPFUL_CARD_SPELLS = ['BG28_810', 'BG28_825', 'BG28_897', 'BG28_845', 'BG28_827'];

export function resolveBuddyChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: { id: string; cardId?: string; label: string },
): boolean {
  if (effectKey === 'buddy_discover_minion') {
    const cid = option.cardId ?? option.id;
    if (ctx.catalog.minionById[cid] || ctx.catalog.tier7ById[cid] || ctx.catalog.buddyById[cid]) {
      ctx.addMinionToHand(ctx.player, cid, false, { checkTriple: true });
    }
    return true;
  }
  if (effectKey === 'buddy_discover_spell') {
    const cid = option.cardId ?? option.id;
    ctx.addSpellToHand(ctx.player, cid);
    return true;
  }
  if (effectKey === 'buddy_discover_zerg') {
    const cid = option.cardId ?? option.id;
    ctx.addMinionToHand(ctx.player, cid, false, {
      checkTriple: false,
      overrides: {
        baseAttack: 6,
        baseHealth: 6,
        customData: { noMutate: true },
      },
    });
    ctx.log(`断角：获取了固定的 6/6 ${option.label}`);
    return true;
  }
  return false;
}

export const BUDDY_SCRIPTS: Record<string, MinionScript> = {
  // === TIER 1 ===
  BG20_HERO_283_Buddy: { id: 'BG20_HERO_283_Buddy' }, // 飞行训练师（狂风之翼航线触发两次，在英雄脚本中可检测）
  BG20_HERO_301_Buddy: { // 噩梦软浆怪
    id: 'BG20_HERO_301_Buddy',
    onSell: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const count = scale(1, self.isGolden);
      const targets = sampleWithoutReplacement(ctx.rng, ctx.player.board.filter((m) => m.uid !== self.uid), count);
      for (const t of targets) addPermBuff(ctx, t, st.attack, st.maxHealth, '噩梦软浆怪');
    },
  },
  BG21_HERO_020_Buddy: { // 副厨师长：每回合额外使用一次英雄技能（金色+2）
    id: 'BG21_HERO_020_Buddy',
    onSelfPlayed: (ctx, self) => {
      ctx.player.heroPowerUsesLeft += scale(1, self.isGolden);
    },
  },
  BG22_HERO_001_Buddy: { // 幽灵迅猛龙
    id: 'BG22_HERO_001_Buddy',
    onDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const enemies = ctx.enemyBoard.filter((m) => !m.markedForDeath);
        if (enemies.length > 0) {
          const target = pickRandom(ctx.rng, enemies);
          if (target) ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, 3, ctx.side, self, false);
        }
      }
      if (ctx.friendlyBoard.length > 0) {
        const left = ctx.friendlyBoard[0];
        const st = computeEffectiveStats(left, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        ctx.addCombatBuff(ctx.side, left, st.attack, 0, '幽灵迅猛龙');
      }
    },
  },
  BG22_HERO_004_Buddy: { // 瓦尔登的水波勇士
    id: 'BG22_HERO_004_Buddy',
    onStartOfTurn: (ctx, self) => {
      const bonus = ctx.player.tavernTier * scale(1, self.isGolden);
      const picks = sampleWithoutReplacement(ctx.rng, ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion), 2);
      for (const o of picks) {
        if (o.minion) addPermBuff(ctx, o.minion, bonus, bonus, '瓦尔登的水波勇士');
      }
    },
  },
  BG24_HERO_204_Buddy: { // 强化医疗机
    id: 'BG24_HERO_204_Buddy',
    onAnyMinionBought: (_ctx, self, bought) => {
      const bonusKws = new Set<Keyword>(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'VENOMOUS', 'REBORN', 'RESILIENT', 'STEALTH']);
      const cnt = getMinionKeywords(bought).filter((k) => bonusKws.has(k)).length;
      if (cnt > 0) {
        const gain = cnt * 3 * scale(1, self.isGolden);
        addPermBuff(_ctx, self, gain, gain, '强化医疗机');
      }
    },
  },
  BG31_HERO_006_Buddy: { // 宇宙档案馆
    id: 'BG31_HERO_006_Buddy',
    onCastSpell: (ctx, self, spellCardId) => {
      const sp = ctx.catalog.spellById[spellCardId];
      if (sp && sp.cost === 0 && !self.customData._copyingSpell) {
        self.customData._copyingSpell = true;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addSpellToHand(ctx.player, spellCardId);
        }
        delete self.customData._copyingSpell;
      }
    },
  },
  TB_BaconShop_HERO_01_Buddy: { // 军情七处斥候
    id: 'TB_BaconShop_HERO_01_Buddy',
    onAnyMinionBought: (ctx, self) => {
      const g = 2 * scale(1, self.isGolden);
      addPermBuff(ctx, self, g, g, '军情七处斥候');
    },
    onCastSpell: (ctx, self) => {
      const g = 2 * scale(1, self.isGolden);
      addPermBuff(ctx, self, g, g, '军情七处斥候');
    },
  },
  TB_BaconShop_HERO_25_Buddy: { // 破土杂兵
    id: 'TB_BaconShop_HERO_25_Buddy',
    onBeforeHeroDamage: (ctx, self, amount) => {
      const g = amount * scale(1, self.isGolden);
      addPermBuff(ctx, self, g, g, '破土杂兵');
      return true;
    },
  },
  TB_BaconShop_HERO_38_Buddy: { // 疯狂的猴子
    id: 'TB_BaconShop_HERO_38_Buddy',
    onCastSpell: (_ctx, self) => {
      const c = Number(self.customData.bananaProg ?? 0) + 1;
      if (c >= 2) {
        self.customData.bananaProg = 0;
        self.customData.bananaCount = Number(self.customData.bananaCount ?? 1) + 1;
      } else {
        self.customData.bananaProg = c;
      }
    },
    onSell: (ctx, self) => {
      const n = Number(self.customData.bananaCount ?? 1) * scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const ally = pickRandom(ctx.rng, ctx.player.board.filter((m) => m.uid !== self.uid));
        if (ally) addPermBuff(ctx, ally, 1, 1, '疯狂的猴子·香蕉');
      }
    },
  },
  TB_BaconShop_HERO_41_Buddy: { // 高级探墓员
    id: 'TB_BaconShop_HERO_41_Buddy',
    onDeathrattle: (ctx, self) => {
      const board = ctx.friendlyBoard.filter((m) => !m.isGolden && !m.markedForDeath);
      const count = scale(1, self.isGolden);
      for (let i = 0; i < count; i++) {
        const target = board[board.length - 1 - i];
        if (target) {
          target.isGolden = true;
          ctx.addCombatBuff(ctx.side, target, target.baseAttack, target.baseHealth, '高级探墓员·变金');
        }
      }
    },
  },
  TB_BaconShop_HERO_53_Buddy: { // 踏梦者瓦莉瑟瑞娅
    id: 'TB_BaconShop_HERO_53_Buddy',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (hasTribe(played, 'DRAGON', ctx.catalog)) {
        const g = scale(1, self.isGolden);
        addPermBuff(ctx, self, g, g, '踏梦者瓦莉瑟瑞娅');
      }
    },
    onRefresh: (ctx, self) => {
      const dragons = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion && hasTribe(o.minion, 'DRAGON', ctx.catalog)).length;
      if (dragons > 0) {
        const g = dragons * scale(1, self.isGolden);
        addPermBuff(ctx, self, g, g, '踏梦者瓦莉瑟瑞娅');
      }
    },
  },
  TB_BaconShop_HERO_76_Buddy: { // 空气之灵
    id: 'TB_BaconShop_HERO_76_Buddy',
    onDeathrattle: (ctx, self) => {
      const pool = ctx.friendlyBoard.filter((m) => !m.markedForDeath);
      const picks = sampleWithoutReplacement(ctx.rng, pool, scale(1, self.isGolden));
      for (const ally of picks) {
        ctx.addCombatBuff(ctx.side, ally, 0, 0, '空气之灵', ['WINDFURY', 'DIVINE_SHIELD', 'TAUNT']);
      }
    },
  },

  // === TIER 2 ===
  BG20_HERO_280_Buddy: { // 活体梦魇
    id: 'BG20_HERO_280_Buddy',
    onAnyMinionBought: (ctx, self) => {
      const g = 2 * scale(1, self.isGolden);
      for (const o of ctx.player.shop) {
        if (o.kind === 'MINION' && o.minion) addPermBuff(ctx, o.minion, g, g, '活体梦魇');
      }
    },
  },
  BG21_HERO_000_Buddy: { // 法莫斯队长
    id: 'BG21_HERO_000_Buddy',
    onEndOfTurn: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const ally = pickRandom(ctx.rng, ctx.player.board);
        if (ally) addPermBuff(ctx, ally, 3, 2, '法莫斯队长');
      }
    },
  },
  BG22_HERO_002_Buddy: { // 霜狼军官
    id: 'BG22_HERO_002_Buddy',
    onEndOfTurn: (ctx, self) => {
      if (ctx.player.board.length > 0) {
        addPermBuff(ctx, ctx.player.board[0], 10 * scale(1, self.isGolden), 0, '霜狼军官');
      }
    },
  },
  BG23_HERO_303_Buddy: { id: 'BG23_HERO_303_Buddy' }, // 蛙生（福尔摩斯联动）
  BG25_HERO_103_Buddy: { // 阴暗构造体
    id: 'BG25_HERO_103_Buddy',
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      if (dead.uid === self.uid) return;
      const limit = scale(1, self.isGolden);
      const used = Number(self.customData.gloomUsed ?? 0);
      if (used >= limit) return;
      self.customData.gloomUsed = used + 1;
      const st = computeEffectiveStats(dead, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      ctx.addCombatBuff(ctx.side, self, st.attack, st.maxHealth, '阴暗构造体');
    },
  },
  BG27_HERO_801_Buddy: { // 维拉努斯：回合结束将左侧随从变形成高一级（最高7级）
    id: 'BG27_HERO_801_Buddy',
    onEndOfTurn: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      if (idx <= 0) return;
      const left = ctx.player.board[idx - 1];
      if (!left) return;
      const curTier = getMinionTechLevel(left, ctx.catalog);
      const nextTier = Math.min(7, curTier + scale(1, self.isGolden));
      let pool: Array<{ id: string }> = [];
      if (nextTier >= 7) {
        pool = getLegalTier7Minions(ctx.catalog, ctx.state.activeTribes);
      } else {
        pool = getLegalMinions(ctx, (m) => m.techLevel === nextTier);
      }
      const picked = pickRandom(ctx.rng, pool);
      if (picked) {
        ctx.player.board[idx - 1] = ctx.createMinion(picked.id, left.isGolden);
        ctx.log(`维拉努斯将左侧随从变形为 ${nextTier} 级随从`);
      }
    },
  },
  BG31_HERO_005_Buddy: { // 迷你泽里克
    id: 'BG31_HERO_005_Buddy',
    needsTarget: 'shop_minion',
    onBattlecry: (ctx, self, targetUid) => {
      const offer = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      const target = offer?.minion;
      if (!target) return;
      const idx = ctx.player.board.indexOf(self);
      if (idx >= 0) {
        ctx.player.board[idx] = ctx.createMinion(target.cardId, self.isGolden);
        ctx.log(`迷你泽里克变形成为了 ${getMinionName(target, ctx.catalog)} 的复制`);
      }
    },
  },
  TB_BaconShop_HERO_02_Buddy: { // 迦拉克隆的使徒
    id: 'TB_BaconShop_HERO_02_Buddy',
    onBattlecry: (ctx, self) => {
      const bump = scale(1, self.isGolden);
      for (const o of ctx.player.shop) {
        if (o.kind === 'MINION' && o.minion) {
          const targetTier = Math.min(6, getMinionTechLevel(o.minion, ctx.catalog) + bump);
          const pick = pickRandom(ctx.rng, getLegalMinions(ctx, (m) => m.techLevel === targetTier));
          if (pick) {
            o.cardId = pick.id;
            o.minion = ctx.createMinion(pick.id, false);
          }
        }
      }
    },
  },
  TB_BaconShop_HERO_08_Buddy: { // 日蚀伊利达雷
    id: 'TB_BaconShop_HERO_08_Buddy',
    onStartOfCombat: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < Math.min(n, ctx.friendlyBoard.length); i++) {
        ctx.addCombatBuff(ctx.side, ctx.friendlyBoard[i], 0, 0, '日蚀伊利达雷', ['DIVINE_SHIELD']);
      }
    },
  },
  TB_BaconShop_HERO_15_Buddy: { // 走失的卡尔：在使用英雄技能后，使圣盾随从获得+2/+0（金色+4）
    id: 'TB_BaconShop_HERO_15_Buddy',
  },
  TB_BaconShop_HERO_21_Buddy: { id: 'TB_BaconShop_HERO_21_Buddy' }, // 街头魔术师
  TB_BaconShop_HERO_22_Buddy: { // 阿尔福斯：友方复生后获得本随从攻击力
    id: 'TB_BaconShop_HERO_22_Buddy',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.rebornUsed && summoned.uid !== self.uid) {
        const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        const atk = st.attack * scale(1, self.isGolden);
        ctx.addCombatBuff(ctx.side, summoned, atk, 0, '阿尔福斯');
      }
    },
  },
  TB_BaconShop_HERO_29_Buddy: { // 克苏恩的触手
    id: 'TB_BaconShop_HERO_29_Buddy',
    onEndOfTurn: (ctx, self) => {
      const g = Math.max(1, ctx.player.board.length) * scale(1, self.isGolden);
      addPermBuff(ctx, self, g, g, '克苏恩的触手');
    },
  },
  TB_BaconShop_HERO_36_Buddy: { // 帽商艾舍尔
    id: 'TB_BaconShop_HERO_36_Buddy',
    onAnyMinionSold: (_ctx, self) => {
      self.customData.hats = Number(self.customData.hats ?? 0) + 2 * scale(1, self.isGolden);
    },
    onSell: (ctx, self) => {
      const hats = Number(self.customData.hats ?? 0);
      if (hats > 0) {
        const ally = pickRandom(ctx.rng, ctx.player.board.filter((m) => m.uid !== self.uid));
        if (ally) addPermBuff(ctx, ally, hats, hats, '帽商艾舍尔');
      }
    },
  },
  TB_BaconShop_HERO_45_Buddy: { // 铁杆匪徒
    id: 'TB_BaconShop_HERO_45_Buddy',
    onAfterDealDamage: (ctx, self, target, _dmg, killed) => {
      if (!killed) return;
      const k = Number(self.customData.rafaamKills ?? 0) + 1;
      self.customData.rafaamKills = k;
      if (k === 2) {
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: target.cardId });
        }
      }
    },
  },
  TB_BaconShop_HERO_52_Buddy: { // 希奈丝特拉
    id: 'TB_BaconShop_HERO_52_Buddy',
    onStartOfCombat: (ctx, self) => {
      const hp = scale(1, self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (m.originUid) {
          ctx.addPermanentDelta(ctx.side, { originUid: m.originUid, addAttack: 0, addHealth: hp, sourceName: '希奈丝特拉' });
        }
      }
    },
  },
  TB_BaconShop_HERO_55_Buddy: { // 闪鳍预言者（普通：相同等级鱼人；金色：高一级鱼人）
    id: 'TB_BaconShop_HERO_55_Buddy',
    onBattlecry: (ctx, self) => {
      if (!ctx.state.activeTribes.includes('MURLOC')) return;
      for (const o of ctx.player.shop) {
        if (o.kind === 'MINION' && o.minion) {
          const targetTier = Math.min(6, getMinionTechLevel(o.minion, ctx.catalog) + (self.isGolden ? 1 : 0));
          const exactMurlocs = getLegalMinions(ctx, (m) => m.races.includes('MURLOC') && m.techLevel === targetTier);
          const fallbackMurlocs = exactMurlocs.length > 0 ? exactMurlocs : getLegalMinions(ctx, (m) => m.races.includes('MURLOC') && m.techLevel <= targetTier);
          const pick = pickRandom(ctx.rng, fallbackMurlocs);
          if (pick) {
            o.cardId = pick.id;
            o.minion = ctx.createMinion(pick.id, false);
          }
        }
      }
    },
  },
  TB_BaconShop_HERO_60_Buddy: { // 炽手百夫长
    id: 'TB_BaconShop_HERO_60_Buddy',
    onAnyMinionBought: (ctx, self, bought) => {
      const cnt = Number(self.customData.kaelBuyCnt ?? 0) + 1;
      self.customData.kaelBuyCnt = cnt;
      if (cnt % 3 === 0) {
        const g = scale(1, self.isGolden);
        addPermBuff(ctx, self, bought.baseAttack * g, bought.baseHealth * g, '炽手百夫长');
      }
    },
  },
  TB_BaconShop_HERO_64_Buddy: { // 达戈维克·黏趾
    id: 'TB_BaconShop_HERO_64_Buddy',
    onEndOfTurn: (ctx, self) => {
      const goldens = ctx.player.board.filter((m) => m.isGolden);
      const picks = sampleWithoutReplacement(ctx.rng, goldens, scale(1, self.isGolden));
      for (const g of picks) addPermBuff(ctx, g, 5, 5, '达戈维克·黏趾');
    },
  },

  // === TIER 3 ===
  BG20_HERO_100_Buddy: { // 冰嚎，强力猛狼
    id: 'BG20_HERO_100_Buddy',
    onAfterDealDamage: (ctx, self, _target, _dmg, killed) => {
      if (!killed) return;
      const hp = 3 * scale(1, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, 0, hp, '冰嚎，强力猛狼');
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: 0, addHealth: hp, sourceName: '冰嚎，强力猛狼' });
      }
    },
  },
  BG20_HERO_101_Buddy: { // 幼年雷象
    id: 'BG20_HERO_101_Buddy',
    onAnyMinionPlayed: (ctx, self, played) => {
      const selfSt = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      if (played.baseAttack < selfSt.attack) {
        const bonus = (Number(self.customData.elekkBonus ?? 1)) * scale(1, self.isGolden);
        addPermBuff(ctx, played, bonus, bonus, '幼年雷象');
        self.customData.elekkBonus = Number(self.customData.elekkBonus ?? 1) + 1;
      }
    },
  },
  BG20_HERO_103_Buddy: { // 亡首圣贤
    id: 'BG20_HERO_103_Buddy',
    onCardAddedToHand: (ctx, self) => {
      const last = ctx.player.hand[ctx.player.hand.length - 1];
      if (last && last.cardId.startsWith('BG20_GEM') && !self.customData._gemDuping) {
        self.customData._gemDuping = true;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addSpellToHand(ctx.player, last.cardId);
        }
        delete self.customData._gemDuping;
      }
    },
  },
  BG21_HERO_010_Buddy: { // 典狱官塞尔沃特
    id: 'BG21_HERO_010_Buddy',
    onStartOfTurn: (ctx, self) => {
      const pool = getLegalEtcBuddies(ctx.state, ctx.catalog, Math.max(1, ctx.player.tavernTier));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
      }
    },
  },
  BG22_HERO_000_Buddy: { id: 'BG22_HERO_000_Buddy' }, // 大钳蟹
  BG22_HERO_200_Buddy: { // 潜水清扫机
    id: 'BG22_HERO_200_Buddy',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (hasTribe(played, 'MECHANICAL', ctx.catalog)) {
        const g = 3 * scale(1, self.isGolden);
        addPermBuff(ctx, self, g, g, '潜水清扫机');
      }
    },
  },
  BG22_HERO_305_Buddy: { // 雏龙群
    id: 'BG22_HERO_305_Buddy',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.cardId === 'BG22_HERO_305t') {
        const g = 2 * scale(1, self.isGolden);
        ctx.addCombatBuff(ctx.side, self, g, g, '雏龙群');
        if (self.originUid) {
          ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: g, addHealth: g, sourceName: '雏龙群' });
        }
      }
    },
  },
  BG26_HERO_101_Buddy: { // 辉金水手
    id: 'BG26_HERO_101_Buddy',
    onRefresh: (ctx, self) => {
      const pirates = getLegalMinions(ctx, (m) => m.races.includes('PIRATE') && m.techLevel <= ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pirates);
        if (p && ctx.player.shop.length < 7) {
          ctx.player.shop.push({ uid: ctx.nextUid('sh'), kind: 'MINION', cardId: p.id, cost: 3, minion: ctx.createMinion(p.id, false), frozen: false });
        }
      }
    },
  },
  BG26_HERO_104_Buddy: { // 摇滚犀牛阿卡里
    id: 'BG26_HERO_104_Buddy',
    onEndOfTurn: (ctx, self) => {
      const left = Number(self.customData.akaliLeft ?? 2) - 1;
      if (left <= 0) {
        self.customData.akaliLeft = 2;
        const first = ctx.player.hand[0];
        if (first) {
          for (let i = 0; i < scale(1, self.isGolden); i++) {
            if (first.kind === 'MINION') ctx.addMinionToHand(ctx.player, first.cardId, false, { checkTriple: true });
            else if (first.kind === 'SPELL') ctx.addSpellToHand(ctx.player, first.cardId);
          }
        }
      } else {
        self.customData.akaliLeft = left;
      }
    },
  },
  BG28_HERO_800_Buddy: { // 遗物学会侍从
    id: 'BG28_HERO_800_Buddy',
    onCastSpell: (ctx, self, spellCardId) => {
      if (self.customData.relicUsedTurn === ctx.state.turn) return;
      self.customData.relicUsedTurn = ctx.state.turn;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, spellCardId);
      }
    },
  },
  BG31_HERO_801_Buddy: { // 泰凯斯·芬利
    id: 'BG31_HERO_801_Buddy',
    onCastSpell: (ctx, self) => {
      const c = Number(self.customData.tychusCnt ?? 0) + 1;
      if (c >= 2) {
        self.customData.tychusCnt = 0;
        const tier = Math.min(6, Math.max(1, ctx.player.tavernTier));
        const suffix = tier === 1 ? '' : String(tier);
        const ids = [`BG31_HERO_801pta${suffix}`, `BG31_HERO_801ptb${suffix}`, `BG31_HERO_801ptc${suffix}`, `BG31_HERO_801ptd${suffix}`, `BG31_HERO_801pte${suffix}`];
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addSpellToHand(ctx.player, pickRandom(ctx.rng, ids)!);
        }
      } else {
        self.customData.tychusCnt = c;
      }
    },
  },
  BG32_HERO_001_Buddy: { // 玛洛恩
    id: 'BG32_HERO_001_Buddy',
    onGoldSpent: (ctx, self, amount) => {
      const tot = Number(self.customData.goldSpentSum ?? 0) + amount;
      const prevGains = Math.floor(Number(self.customData.goldSpentSum ?? 0) / 3);
      const nextGains = Math.floor(tot / 3);
      self.customData.goldSpentSum = tot;
      const diff = (nextGains - prevGains) * scale(1, self.isGolden);
      if (diff > 0) addPermBuff(ctx, self, diff, diff, '玛洛恩');
    },
  },
  TB_BaconShop_HERO_33_Buddy: { // 混合体
    id: 'TB_BaconShop_HERO_33_Buddy',
    onEndOfTurn: (ctx, self) => {
      const amalg = ctx.player.board.find((m) => m.cardId === 'TB_BaconShop_HP_033t');
      if (amalg && amalg.uid !== self.uid) {
        const st = computeEffectiveStats(amalg, ctx.player, ctx.player.board, false, ctx.catalog);
        const g = scale(1, self.isGolden);
        addPermBuff(ctx, self, Math.floor(st.attack * 0.25) * g, Math.floor(st.maxHealth * 0.25) * g, '混合体');
      }
    },
  },
  TB_BaconShop_HERO_37_Buddy: { // 基尔里克
    id: 'TB_BaconShop_HERO_37_Buddy',
    onDeathrattle: (ctx, self) => {
      const demons = getLegalMinions(ctx, (m) => m.races.includes('DEMON') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, demons);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
  },
  TB_BaconShop_HERO_39_Buddy: { // 泰坦守护者
    id: 'TB_BaconShop_HERO_39_Buddy',
    onEndOfTurn: (ctx, self) => {
      const g = 2 * scale(1, self.isGolden);
      addPermBuff(ctx, self, 0, g * Math.max(1, ctx.player.board.length - 1), '泰坦守护者');
    },
  },
  TB_BaconShop_HERO_42_Buddy: { // 初级导航员
    id: 'TB_BaconShop_HERO_42_Buddy',
    onBattlecry: (ctx, self) => {
      ctx.player.heroPowerCustomData.eliseDiscount = Number(ctx.player.heroPowerCustomData.eliseDiscount ?? 0) + 2 * scale(1, self.isGolden);
    },
  },
  TB_BaconShop_HERO_43_Buddy: { // 布莱恩的宝贝蛋
    id: 'TB_BaconShop_HERO_43_Buddy',
    onDeathrattle: (ctx, self, idx) => {
      const bcs = getLegalMinions(ctx, (m) => m.mechanics.includes('BATTLECRY') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, bcs);
        if (p) {
          ctx.summonAt(ctx.side, p.id, idx + i, false);
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
        }
      }
    },
  },
  TB_BaconShop_HERO_58_Buddy: { id: 'TB_BaconShop_HERO_58_Buddy' }, // 魔枢领主
  TB_BaconShop_HERO_59_Buddy: { // 恶魔猎手斯克里布
    id: 'TB_BaconShop_HERO_59_Buddy',
    onRefresh: (ctx, self) => {
      const higherTier = Math.min(6, ctx.player.tavernTier + 1);
      const pool = getLegalMinions(ctx, (m) => m.techLevel === higherTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p && ctx.player.shop.length < 7) {
          ctx.player.shop.push({ uid: ctx.nextUid('sh'), kind: 'MINION', cardId: p.id, cost: 3, minion: ctx.createMinion(p.id, false), frozen: false });
        }
      }
    },
  },
  TB_BaconShop_HERO_70_Buddy: { // 小克
    id: 'TB_BaconShop_HERO_70_Buddy',
    onStartOfTurn: (ctx, self) => {
      const opps = ctx.state.players.filter((p) => p.eliminatedTurn === null && p.id !== ctx.player.id && p.board.length > 0);
      opps.sort((a, b) => a.health + a.armor - (b.health + b.armor));
      const lowest = opps[0];
      if (!lowest) return;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, lowest.board);
        if (p) ctx.addMinionToHand(ctx.player, p.cardId, false, { checkTriple: true });
      }
    },
  },
  TB_BaconShop_HERO_78_Buddy: { // 冰雪元素
    id: 'TB_BaconShop_HERO_78_Buddy',
    onRefresh: (ctx, self) => {
      const elems = getLegalMinions(ctx, (m) => m.races.includes('ELEMENTAL') && m.techLevel <= ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, elems);
        if (p && ctx.player.shop.length < 7) {
          ctx.player.shop.push({ uid: ctx.nextUid('sh'), kind: 'MINION', cardId: p.id, cost: 3, minion: ctx.createMinion(p.id, false), frozen: true });
        }
      }
    },
  },
  TB_BaconShop_HERO_92_Buddy: { // 亚煞极幼体
    id: 'TB_BaconShop_HERO_92_Buddy',
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (getMinionTechLevel(summoned, ctx.catalog) === ctx.player.tavernTier) {
        const g = scale(1, self.isGolden);
        buffAllFriendly(ctx, ctx.player, g, g, '亚煞极幼体');
      }
    },
  },

  // === TIER 4 ===
  BG20_HERO_102_Buddy: { // 德拉诺什·萨鲁法尔
    id: 'BG20_HERO_102_Buddy',
    onAnyMinionBought: (ctx, self, bought) => {
      const st = computeEffectiveStats(bought, ctx.player, [], false, ctx.catalog);
      const mult = self.isGolden ? 1 : 0.5;
      addPermBuff(ctx, self, Math.ceil(st.attack * mult), Math.ceil(st.maxHealth * mult), '德拉诺什·萨鲁法尔');
    },
  },
  BG20_HERO_201_Buddy: { // 加德林大师
    id: 'BG20_HERO_201_Buddy',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.indexOf(self);
      const left = idx > 0 ? ctx.friendlyBoard[idx - 1] : null;
      if (left) {
        const st = computeEffectiveStats(left, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        ctx.addCombatBuff(ctx.side, left, 0, st.attack * scale(1, self.isGolden), '加德林大师');
      }
    },
  },
  BG20_HERO_242_Buddy: { // 科多兽宝宝
    id: 'BG20_HERO_242_Buddy',
    onBattlecry: (ctx) => {
      returnShopToPools(ctx.state, ctx.player, false);
      for (let tier = 1; tier <= 6; tier++) {
        const pick = pickRandom(ctx.rng, getLegalMinions(ctx, (m) => m.techLevel === tier));
        if (pick) {
          ctx.player.shop.push({ uid: ctx.nextUid('sh'), kind: 'MINION', cardId: pick.id, cost: 3, minion: ctx.createMinion(pick.id, false), frozen: false });
        }
      }
    },
  },
  BG20_HERO_282_Buddy: { // 怪物
    id: 'BG20_HERO_282_Buddy',
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      if (dead.uid === self.uid) return;
      const st = computeEffectiveStats(dead, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      ctx.addCombatBuff(ctx.side, self, st.attack * scale(1, self.isGolden), 0, '怪物');
    },
  },
  BG21_HERO_030_Buddy: { // 载人飓风机甲：战斗开始时，复制你最左边的两个亡语（其他飓风机甲和恩佐斯的鱼除外）
    id: 'BG21_HERO_030_Buddy',
    onStartOfCombat: (ctx, self) => {
      const gained: CopiedDeathrattleEntry[] = [];
      let copied = 0;
      for (let i = 0; i < ctx.friendlyBoard.length && copied < 2; i++) {
        const ally = ctx.friendlyBoard[i];
        if (ally.uid === self.uid || ally.cardId === 'BG21_HERO_030_Buddy' || ally.cardId === 'TB_BaconShop_HP_105t') continue;
        if (!ctx.hasDeathrattle(ally)) continue;
        const deadStats = computeEffectiveStats(ally, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        let foundAny = false;
        if (ally.cardId === 'BG31_999') {
          if (typeof ally.customData.stitchedList === 'string') {
            try {
              const parsed = JSON.parse(ally.customData.stitchedList) as StitchedSnapshotItem[];
              const safeSnap = Array.isArray(parsed) ? parsed.filter((it) => it && it.cardId !== 'BG31_999') : [];
              if (safeSnap.length > 0) {
                gained.push({ kind: 'CARD', cardId: 'BG31_999', isGolden: ally.isGolden, stitchedList: safeSnap });
                foundAny = true;
              }
            } catch {
              // ignore
            }
          }
        } else if (_buddyAllScriptsRef[ally.cardId]?.onDeathrattle) {
          gained.push({ kind: 'CARD', cardId: ally.cardId, isGolden: ally.isGolden });
          foundAny = true;
        }
        for (const att of ally.magneticAttachments ?? []) {
          if (_buddyAllScriptsRef[att.cardId]?.onDeathrattle) {
            gained.push({ kind: 'CARD', cardId: att.cardId, isGolden: att.isGolden });
            foundAny = true;
          }
        }
        const skelDRs = Number(ally.customData.extraSkeletonDeathrattles ?? 0);
        if (skelDRs > 0) { gained.push({ kind: 'SKELETON', count: skelDRs }); foundAny = true; }
        const elemDRs = Number(ally.customData.extraElemDeathrattles ?? 0);
        if (elemDRs > 0) { gained.push({ kind: 'ELEM', count: elemDRs }); foundAny = true; }
        const nmStacks = Number(ally.customData.nightmareStacks ?? 0);
        if (nmStacks > 0) { gained.push({ kind: 'NIGHTMARE', count: nmStacks, isGolden: false }); foundAny = true; }
        const nmG = Number(ally.customData.nightmareGoldenStacks ?? 0);
        if (nmG > 0) { gained.push({ kind: 'NIGHTMARE', count: nmG, isGolden: true }); foundAny = true; }
        if (ally.customData.extraCoinDeathrattle) { gained.push({ kind: 'COIN' }); foundAny = true; }
        if (ally.customData._tamsinDr) { gained.push({ kind: 'TAMSIN', atk: Math.max(0, deadStats.attack), hp: Math.max(0, deadStats.maxHealth) }); foundAny = true; }
        if (ally.customData.dgFreshPerspective) { gained.push({ kind: 'DG_FRESH' }); foundAny = true; }
        if (ally.customData.dgMysticEssence) { gained.push({ kind: 'DG_MYSTIC' }); foundAny = true; }
        if (ally.customData.dgOffensiveSacrifice) { gained.push({ kind: 'DG_OFFENSE', atk: Math.max(0, deadStats.attack) }); foundAny = true; }
        if (ally.customData.dgDefensiveSacrifice) { gained.push({ kind: 'DG_DEFENSE', hp: Math.max(0, deadStats.maxHealth) }); foundAny = true; }
        if (ally.customData.dgGolemancy) { gained.push({ kind: 'DG_GOLEM', atk: Math.max(1, deadStats.attack), hp: Math.max(1, deadStats.maxHealth) }); foundAny = true; }
        if (foundAny) copied++;
      }
      if (gained.length === 0) return;
      let existing: CopiedDeathrattleEntry[] = [];
      if (typeof self.customData.extraDeathrattlesJson === 'string') {
        try {
          const parsed = JSON.parse(self.customData.extraDeathrattlesJson);
          if (Array.isArray(parsed)) existing = parsed;
        } catch {
          existing = [];
        }
      }
      const mult = scale(1, self.isGolden);
      for (let m = 0; m < mult; m++) {
        for (const entry of gained) existing.push(entry);
      }
      self.customData.extraDeathrattlesJson = JSON.stringify(existing);
      ctx.emit('BUFF', `载人飓风机甲复制了最左边的 ${copied} 个亡语${self.isGolden ? '（金色×2）' : ''}！`, { side: ctx.side, actorUid: self.uid });
    },
  },
  BG22_HERO_003_Buddy: { // 雷矛军官
    id: 'BG22_HERO_003_Buddy',
    onEndOfTurn: (ctx, self) => {
      if (ctx.player.board.length > 0) {
        addPermBuff(ctx, ctx.player.board[ctx.player.board.length - 1], 0, 10 * scale(1, self.isGolden), '雷矛军官');
      }
    },
  },
  BG23_HERO_305_Buddy: { // 垂滴的蜡烛巨龙
    id: 'BG23_HERO_305_Buddy',
    onBattlecry: (ctx) => {
      const opps = ctx.state.players.filter((p) => p.eliminatedTurn === null && p.id !== ctx.player.id);
      returnShopToPools(ctx.state, ctx.player, false);
      for (const opp of opps.slice(0, 6)) {
        if (opp.board.length === 0) continue;
        const sorted = [...opp.board].sort((a, b) => getMinionTechLevel(b, ctx.catalog) - getMinionTechLevel(a, ctx.catalog));
        const pick = sorted[0];
        if (pick) {
          ctx.player.shop.push({ uid: ctx.nextUid('sh'), kind: 'MINION', cardId: pick.cardId, cost: 3, minion: ctx.createMinion(pick.cardId, false), frozen: false });
        }
      }
    },
  },
  BG23_HERO_306_Buddy: { // 纳萨诺斯·凋零者
    id: 'BG23_HERO_306_Buddy',
    needsTarget: 'other_friendly_minion',
    onBattlecry: (ctx, self, targetUid) => {
      const idx = ctx.player.board.findIndex((m) => m.uid === targetUid && m.uid !== self.uid);
      if (idx < 0) return;
      const victim = ctx.player.board[idx];
      const st = computeEffectiveStats(victim, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      const left = idx > 0 ? ctx.player.board[idx - 1] : null;
      const right = idx < ctx.player.board.length - 1 ? ctx.player.board[idx + 1] : null;
      const share = [left, right].filter(Boolean) as MinionInstance[];
      ctx.player.board.splice(idx, 1);
      ctx.player.gold += 1;
      if (share.length > 0) {
        const atk = Math.floor((st.attack * mult) / share.length);
        const hp = Math.floor((st.maxHealth * mult) / share.length);
        for (const adj of share) addPermBuff(ctx, adj, atk, hp, '纳萨诺斯·凋零者');
      }
    },
  },
  BG24_HERO_100_Buddy: { // 阴蔽的权贵
    id: 'BG24_HERO_100_Buddy',
    onSell: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, 'BG28_810', { nameOverride: '一袋铸币', customData: { coinValue: 8 } });
      }
    },
  },
  BG25_HERO_100_Buddy: { // 烂肠
    id: 'BG25_HERO_100_Buddy',
    onDeathrattle: (ctx, self, idx) => {
      const undeads = getLegalMinions(ctx, (m) => m.races.includes('UNDEAD') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, undeads);
        if (p) {
          ctx.summonAt(ctx.side, p.id, idx + i, false);
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
        }
      }
    },
  },
  BG28_HERO_400_Buddy: { // 对子六
    id: 'BG28_HERO_400_Buddy',
    onStartOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const roll = nextInt(ctx.rng, 1, 6);
        addRandomSpellOfTier(ctx, roll);
      }
    },
  },
  BG31_HERO_003_Buddy: { // 外域阳光元素
    id: 'BG31_HERO_003_Buddy',
    onBattlecry: (ctx, self) => {
      const pool = getLegalSpells(ctx, (s) => s.cost >= 3);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_SPELL',
            title: '外域阳光元素：发现消耗(3)或以上的酒馆法术',
            options: picks.map((s, j) => ({ id: s.id || String(j), kind: 'SPELL', cardId: s.id, label: s.name, description: s.text })),
            effectKey: 'buddy_discover_spell',
          });
        }
      }
    },
  },
  BG31_HERO_802_Buddy: { // 普罗比斯：磁力吸附到机械后使其变金
    id: 'BG31_HERO_802_Buddy',
    onMagneticAttached: (ctx, self, host) => {
      if (!host.isGolden) {
        host.isGolden = true;
        addPermBuff(ctx, host, host.baseAttack, host.baseHealth, '普罗比斯·变金');
      } else if (self.isGolden) {
        addPermBuff(ctx, host, host.baseAttack, host.baseHealth, '普罗比斯');
      }
    },
  },
  BG32_HERO_002_Buddy: { // 拉链
    id: 'BG32_HERO_002_Buddy',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const sp = pickRandom(ctx.rng, HELPFUL_CARD_SPELLS);
        if (sp) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: sp });
      }
    },
  },
  TB_BaconShop_HERO_10_Buddy: { // 锈水大亨
    id: 'TB_BaconShop_HERO_10_Buddy',
    onEndOfTurn: (ctx, self) => {
      ctx.player.bonusMaxGold += scale(1, self.isGolden);
      ctx.player.maxGold = Math.min(30, ctx.player.maxGold + scale(1, self.isGolden));
    },
  },
  TB_BaconShop_HERO_14_Buddy: { // 长者塔格瓦格
    id: 'TB_BaconShop_HERO_14_Buddy',
    onStartOfCombat: (ctx, self) => {
      if (getDistinctTribeCount(ctx.friendlyBoard, ctx.catalog) >= 4) {
        let maxA = 0;
        let maxH = 0;
        for (const m of ctx.friendlyBoard) {
          const st = computeEffectiveStats(m, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
          maxA = Math.max(maxA, st.attack);
          maxH = Math.max(maxH, st.maxHealth);
        }
        const mult = scale(1, self.isGolden);
        ctx.addCombatBuff(ctx.side, self, maxA * mult, maxH * mult, '长者塔格瓦格');
      }
    },
  },
  TB_BaconShop_HERO_17_Buddy: { // 源质松鼠炸弹
    id: 'TB_BaconShop_HERO_17_Buddy',
    onDeathrattle: (ctx, self) => {
      let deadMechs = 0;
      if (typeof ctx.friendlyPlayer.persistentData._deadMechsJson === 'string') {
        try {
          const arr = JSON.parse(ctx.friendlyPlayer.persistentData._deadMechsJson);
          if (Array.isArray(arr)) deadMechs = arr.length;
        } catch {
          deadMechs = 0;
        }
      }
      const dmg = 4 * scale(1, self.isGolden);
      for (let i = 0; i < Math.max(1, deadMechs); i++) {
        const alive = ctx.enemyBoard.filter((m) => !m.markedForDeath);
        if (alive.length === 0) break;
        const target = pickRandom(ctx.rng, alive);
        if (target) ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, dmg, ctx.side, self, false);
      }
    },
  },
  TB_BaconShop_HERO_23_Buddy: { // 污物投掷者
    id: 'TB_BaconShop_HERO_23_Buddy',
    onBattlecry: (ctx, self) => {
      const bcs = getLegalMinions(ctx, (m) => m.mechanics.includes('BATTLECRY') && m.techLevel <= ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, bcs);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
      }
    },
  },
  TB_BaconShop_HERO_34_Buddy: { // 迷你憎恶
    id: 'TB_BaconShop_HERO_34_Buddy',
    onEndOfTurn: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      if (idx < 0) return;
      const missing = Math.max(1, ctx.player.maxHealth - ctx.player.health);
      const targets = self.isGolden
        ? [ctx.player.board[idx - 1], ctx.player.board[idx + 1]].filter(Boolean)
        : [ctx.player.board[idx - 1]].filter(Boolean);
      for (const t of targets) {
        addPermBuff(ctx, t, 0, missing, '迷你憎恶');
      }
    },
  },
  TB_BaconShop_HERO_49_Buddy: { // 玛格努斯·法力风暴
    id: 'TB_BaconShop_HERO_49_Buddy',
    onStartOfTurn: (ctx, self) => {
      ctx.player.turnCounters.nextRefreshFreeCount += 2 * scale(1, self.isGolden);
    },
  },
  TB_BaconShop_HERO_50_Buddy: { // 老练的猎人
    id: 'TB_BaconShop_HERO_50_Buddy',
    onStartOfTurn: (ctx, self) => {
      const pool = getLegalEtcBuddies(ctx.state, ctx.catalog, Math.max(1, ctx.player.tavernTier));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
      }
    },
  },
  TB_BaconShop_HERO_56_Buddy: { // 瓦拉斯塔兹
    id: 'TB_BaconShop_HERO_56_Buddy',
    onAttack: (ctx, self) => {
      const dragons = getLegalMinions(ctx, (m) => m.races.includes('DRAGON') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, dragons);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
  },
  TB_BaconShop_HERO_57_Buddy: { // 克罗米
    id: 'TB_BaconShop_HERO_57_Buddy',
    onStartOfTurn: (ctx, self) => {
      ctx.player.persistentData.helpfulRefreshesLeft =
        Number(ctx.player.persistentData.helpfulRefreshesLeft ?? 0) + scale(1, self.isGolden);
    },
  },
  TB_BaconShop_HERO_702_Buddy: { // 渊誓囚魂者
    id: 'TB_BaconShop_HERO_702_Buddy',
    onDeathrattle: (ctx, self, idx) => {
      const undeads = getLegalMinions(ctx, (m) => m.races.includes('UNDEAD') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      const count = 2 * scale(1, self.isGolden);
      for (let i = 0; i < count; i++) {
        const p = pickRandom(ctx.rng, undeads);
        if (p) ctx.summonAt(ctx.side, p.id, idx + i, false);
      }
    },
  },
  TB_BaconShop_HERO_72_Buddy: { // 巴罗夫的扈从
    id: 'TB_BaconShop_HERO_72_Buddy',
    onCastSpell: (ctx, self, spellCardId) => {
      if (spellCardId === 'BG28_810') {
        ctx.player.gold += scale(1, self.isGolden);
      }
    },
  },
  TB_BaconShop_HERO_74_Buddy: { // 常青绿植
    id: 'TB_BaconShop_HERO_74_Buddy',
    onEndOfTurn: (ctx, self) => {
      const pool = getLegalMinions(ctx, (m) => m.techLevel === ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
      }
    },
  },
  TB_BaconShop_HERO_75_Buddy: { // 护灯人
    id: 'TB_BaconShop_HERO_75_Buddy',
    onEndOfTurn: (ctx, self) => {
      const buffSpells = getLegalSpells(ctx, (s) => /\+\d+\/\+\d+/.test(s.text));
      const count = 2 * scale(1, self.isGolden);
      for (let i = 0; i < count; i++) {
        const p = pickRandom(ctx.rng, buffSpells);
        if (p) ctx.addSpellToHand(ctx.player, p.id);
      }
    },
  },
  TB_BaconShop_HERO_90_Buddy: { // 布尔斯
    id: 'TB_BaconShop_HERO_90_Buddy',
    onDiscover: (ctx, self) => {
      const bonus = Number(self.customData.burthBonus ?? 2) * scale(1, self.isGolden);
      addPermBuff(ctx, self, bonus, bonus, '布尔斯');
      self.customData.burthBonus = Number(self.customData.burthBonus ?? 2) + 2;
    },
  },
  TB_BaconShop_HERO_91_Buddy: { // 弗里斯杰
    id: 'TB_BaconShop_HERO_91_Buddy',
    onSell: (ctx, self) => {
      const counts = new Map<string, number>();
      for (const m of ctx.player.board) {
        if (m.uid === self.uid) continue;
        counts.set(m.cardId, (counts.get(m.cardId) ?? 0) + 1);
      }
      const singles = ctx.player.board.filter((m) => m.uid !== self.uid && counts.get(m.cardId) === 1);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picks = sampleWithoutReplacement(ctx.rng, singles, 3);
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '弗里斯杰：发现一张单一随从的原始版复制',
            options: picks.map((m, j) => ({
              id: `${m.cardId}_${j}`,
              kind: 'MINION',
              cardId: m.cardId,
              label: getMinionName(m, ctx.catalog),
              description: getMinionDef(ctx.catalog, m.cardId)?.text ?? '',
            })),
            effectKey: 'buddy_discover_minion',
          });
        }
      }
    },
  },
  TB_BaconShop_HERO_93_Buddy: { // 恩佐斯幼体：普通使一个友方亡语随从变金；金色使所有友方亡语随从变金
    id: 'TB_BaconShop_HERO_93_Buddy',
    needsTarget: 'friendly_minion',
    onBattlecry: (ctx, self, targetUid) => {
      const hasDeathrattleDef = (m: MinionInstance) => {
        const def = getMinionDef(ctx.catalog, m.cardId);
        return Boolean(_buddyAllScriptsRef[m.cardId]?.onDeathrattle) || Boolean(def?.mechanics?.includes('DEATHRATTLE')) || Boolean(def?.text?.includes('亡语'));
      };
      if (self.isGolden) {
        for (const m of ctx.player.board) {
          if (m.uid !== self.uid && !m.isGolden && hasDeathrattleDef(m)) {
            m.isGolden = true;
            addPermBuff(ctx, m, m.baseAttack, m.baseHealth, '恩佐斯幼体·变金');
          }
        }
        return;
      }
      const target = ctx.player.board.find((m) => m.uid === targetUid && !m.isGolden);
      if (!target || !hasDeathrattleDef(target)) return;
      target.isGolden = true;
      addPermBuff(ctx, target, target.baseAttack, target.baseHealth, '恩佐斯幼体·变金');
    },
  },
  TB_BaconShop_HERO_94_Buddy: { // 奖券收集者
    id: 'TB_BaconShop_HERO_94_Buddy',
    onSell: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        enqueueDarkmoonPrizeT3Choice(ctx);
      }
    },
  },
  TB_BaconShop_HERO_95_Buddy: { // 游荡树人（逻辑在 combat.ts 嘲讽随从受击钩子中触发）
    id: 'TB_BaconShop_HERO_95_Buddy',
  },

  // === TIER 5 ===
  BG22_HERO_201_Buddy: { // 水下大厨
    id: 'BG22_HERO_201_Buddy',
    onBattlecry: (ctx, self) => {
      for (let r = 0; r < scale(1, self.isGolden); r++) {
        for (const t of [1, 3, 5]) {
          const p = pickRandom(ctx.rng, getLegalMinions(ctx, (m) => m.techLevel === t));
          if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
        }
      }
    },
  },
  BG23_HERO_201_Buddy: { // 塔穆佐
    id: 'BG23_HERO_201_Buddy',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.uid === self.uid) return;
      const st = computeEffectiveStats(summoned, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 2 : 1; // +1x=双倍, +2x=三倍
      ctx.addCombatBuff(ctx.side, summoned, st.attack * mult, st.maxHealth * mult, '塔穆佐');
    },
  },
  BG25_HERO_105_Buddy: { // 星探：普通使一个伙伴变金；金色使2个伙伴变金
    id: 'BG25_HERO_105_Buddy',
    needsTarget: 'friendly_non_golden_buddy',
    onBattlecry: (ctx, self, targetUid) => {
      const target = ctx.player.board.find(
        (m) => m.uid === targetUid && m.uid !== self.uid && !m.isGolden && isBuddyCard(ctx.catalog, m.cardId),
      );
      if (target) {
        target.isGolden = true;
        addPermBuff(ctx, target, target.baseAttack, target.baseHealth, '星探·伙伴变金');
        ctx.log(`星探：使伙伴【${getMinionName(target, ctx.catalog)}】变为金色！`);
      }
      if (self.isGolden) {
        const others = ctx.player.board.filter(
          (m) => m.uid !== self.uid && m.uid !== target?.uid && !m.isGolden && isBuddyCard(ctx.catalog, m.cardId),
        );
        const extra = pickRandom(ctx.rng, others);
        if (extra) {
          extra.isGolden = true;
          addPermBuff(ctx, extra, extra.baseAttack, extra.baseHealth, '星探·伙伴变金');
          ctx.log(`金色星探：额外使伙伴【${getMinionName(extra, ctx.catalog)}】变为金色！`);
        }
      }
    },
  },
  BG30_HERO_304_Buddy: { // 神奇的搬运工
    id: 'BG30_HERO_304_Buddy',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const sp = pickRandom(ctx.rng, HELPFUL_CARD_SPELLS);
        if (sp) ctx.addSpellToHand(ctx.player, sp);
      }
    },
  },
  BG33_HERO_000_Buddy: { id: 'BG33_HERO_000_Buddy' }, // 石壳守卫
  TB_BaconShop_HERO_11_Buddy: { id: 'TB_BaconShop_HERO_11_Buddy' }, // 鲁西弗隆（回合结束效果额外触发一次）
  TB_BaconShop_HERO_18_Buddy: { // 海象人海盗：战吼/亡语/进击获取随机悬赏令
    id: 'TB_BaconShop_HERO_18_Buddy',
    onBattlecry: (ctx, self) => {
      const bounties = getLegalSpells(ctx, (s) => Boolean(_buddyAllSpellScriptsRef[s.id]?.isBounty));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, bounties);
        ctx.addSpellToHand(ctx.player, pick?.id ?? 'BG28_810');
      }
    },
    onDeathrattle: (ctx, self) => {
      const bounties = getLegalSpells(ctx, (s) => Boolean(_buddyAllSpellScriptsRef[s.id]?.isBounty));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, bounties);
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pick?.id ?? 'BG28_810' });
      }
    },
    onAttack: (ctx, self) => {
      const bounties = getLegalSpells(ctx, (s) => Boolean(_buddyAllSpellScriptsRef[s.id]?.isBounty));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const pick = pickRandom(ctx.rng, bounties);
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pick?.id ?? 'BG28_810' });
      }
    },
  },
  TB_BaconShop_HERO_28_Buddy: { // 发条助手
    id: 'TB_BaconShop_HERO_28_Buddy',
    onBattlecry: (ctx, self) => {
      const nextTier = Math.min(6, ctx.player.tavernTier + 1);
      const pool = getLegalMinions(ctx, (m) => m.techLevel === nextTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picks.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `发条助手：发现等级 ${nextTier} 的随从`,
            options: picks.map((m, j) => ({ id: `${m.id}_${j}`, kind: 'MINION', cardId: m.id, label: m.name, description: m.text })),
            effectKey: 'buddy_discover_minion',
          });
        }
      }
    },
  },
  TB_BaconShop_HERO_35_Buddy: { // 尤格-萨隆侍战者
    id: 'TB_BaconShop_HERO_35_Buddy',
    onStartOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const roll = nextInt(ctx.rng, 0, 3);
        if (roll === 0) buffAllFriendly(ctx, ctx.player, 3, 3, '尤格-萨隆的命运之轮');
        else if (roll === 1) ctx.player.gold += 3;
        else if (roll === 2) addRandomSpellOfTier(ctx, Math.min(6, ctx.player.tavernTier));
        else {
          const pool = getLegalMinions(ctx, (m) => m.techLevel === ctx.player.tavernTier);
          const p = pickRandom(ctx.rng, pool);
          if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
        }
      }
    },
  },
  TB_BaconShop_HERO_68_Buddy: { // 鲨鱼饵：出售时复原英雄技能
    id: 'TB_BaconShop_HERO_68_Buddy',
    onSell: (ctx, self) => {
      ctx.player.heroPowerUsesLeft = Math.max(1, ctx.player.heroPowerUsesLeft + scale(1, self.isGolden));
      ctx.player.heroPowerUsedThisTurn = false;
      ctx.player.heroPowerCustomData.cooldown = 0;
      ctx.log('鲨鱼饵：已复原你的英雄技能！');
    },
  },
  TB_BaconShop_HERO_71_Buddy: { // 詹迪斯的学徒
    id: 'TB_BaconShop_HERO_71_Buddy',
    onAnyMinionPlayed: (ctx, self, played) => {
      const key = `_played_${played.cardId}`;
      if (self.customData[key] === ctx.state.turn) {
        const g = ctx.player.tavernTier * scale(1, self.isGolden);
        buffAllFriendly(ctx, ctx.player, g, g, '詹迪斯的学徒');
      } else {
        self.customData[key] = ctx.state.turn;
      }
    },
  },

  // === TIER 6 ===
  BG28_HERO_801_Buddy: { // 九蛙
    id: 'BG28_HERO_801_Buddy',
    onAnyMinionBought: (ctx, self, bought) => {
      const rem = self.customData.frogsLeft === undefined ? 9 : Number(self.customData.frogsLeft);
      if (rem <= 0) return;
      self.customData.frogsLeft = rem - 1;
      const tier = Math.max(1, Math.min(6, getMinionTechLevel(bought, ctx.catalog)));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        addRandomSpellOfTier(ctx, tier);
      }
    },
  },
  BG31_HERO_811_Buddy: { // 断角
    id: 'BG31_HERO_811_Buddy',
    onSell: (ctx, self) => {
      const zergs = ['BG31_HERO_811t2', 'BG31_HERO_811t3', 'BG31_HERO_811t4', 'BG31_HERO_811t5', 'BG31_HERO_811t6', 'BG31_HERO_811t7', 'BG31_HERO_811t8', 'BG31_HERO_811t9', 'BG31_HERO_811t10'];
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picks = sampleWithoutReplacement(ctx.rng, zergs, 3);
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: '断角：发现一个 6/6 异虫随从',
          options: picks.map((zid, j) => {
            const def = getMinionDef(ctx.catalog, zid);
            return { id: `${zid}_${j}`, kind: 'MINION', cardId: zid, label: def?.name ?? zid, description: def?.text ?? '' };
          }),
          effectKey: 'buddy_discover_zerg',
        });
      }
    },
  },
  TB_BaconShop_HERO_16_Buddy: { // 零食商人
    id: 'TB_BaconShop_HERO_16_Buddy',
    onEndOfTurn: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const t3 = ctx.player.board.filter((m) => m.uid !== self.uid && getMinionTechLevel(m, ctx.catalog) === 3);
      const picks = sampleWithoutReplacement(ctx.rng, t3, scale(1, self.isGolden));
      for (const ally of picks) addPermBuff(ctx, ally, st.attack, st.maxHealth, '零食商人');
    },
  },
  TB_BaconShop_HERO_27_Buddy: { // 解冻的勇士
    id: 'TB_BaconShop_HERO_27_Buddy',
    onEndOfTurn: (ctx, self) => {
      const frozen = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion && o.frozen && !o.minion.isGolden);
      const picks = sampleWithoutReplacement(ctx.rng, frozen, scale(1, self.isGolden));
      for (const o of picks) {
        if (o.minion) {
          o.minion.isGolden = true;
          addPermBuff(ctx, o.minion, o.minion.baseAttack, o.minion.baseHealth, '解冻的勇士·变金');
        }
      }
    },
  },
  TB_BaconShop_HERO_67_Buddy: { // 狂暴的选手
    id: 'TB_BaconShop_HERO_67_Buddy',
    onRefresh: (_ctx) => {
      void makeFallbackBuddyScript;
    },
  },
};

// Suppress unused warning helper check
void countDistinctBonusKeywords;
