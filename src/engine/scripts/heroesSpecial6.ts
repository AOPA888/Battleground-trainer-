import { computeEffectiveStats, createMinionInstance, getMinionName } from '../enchantments';
import { isMinionLegalForLobby } from '../pool';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import type { ChoiceOption, Keyword, MinionInstance, PlayerState } from '../types';
import { getLegalEtcBuddies } from './buddies';
import { addPermBuff, buffAllFriendly } from './helpers';
import type { CombatContext, HeroScript, MinionScript, RecruitContext, SpellScript } from './registry';

/* ================================================================
   1. 普崔塞德教授 (BG25_HERO_100) — 自定义亡灵造物
   ================================================================ */

interface PutricidePart {
  id: string;
  name: string;
  cardId: string;
  minTier: number;
  atk: number;
  hp: number;
  keywords: Keyword[];
  extraSkeletons?: number;
  extraCoinDr?: boolean;
  desc: string;
}

// Official Tavern-Tier gated Putricide Creation Pool 1 & Pool 2:
// - Tier 1-2: basic Undead bodies / Taunt / Reborn / Skeleton DR (NO Coin, NO Venomous, NO Poisonous)
// - Tier 3+: unlocks Coin Deathrattle (镀金石像鬼) & Divine Shield
// - Tier 4+: unlocks Venomous (烈毒)
// - Tier 6: unlocks Poisonous (剧毒) & high-tier creations
const PUTRICIDE_POOL_1: PutricidePart[] = [
  { id: 'p1_bonehead', name: '无害的骨颅', cardId: 'BG28_300', minTier: 1, atk: 1, hp: 1, keywords: [], extraSkeletons: 2, desc: '亡语：召唤两个1/1的骷髅。' },
  { id: 'p1_rider', name: '复活的骑兵', cardId: 'BG25_001', minTier: 1, atk: 2, hp: 1, keywords: ['TAUNT', 'REBORN'], desc: '嘲讽，复生。' },
  { id: 'p1_ghoul', name: '腐肉食尸鬼', cardId: 'BG25_013', minTier: 2, atk: 3, hp: 3, keywords: [], extraSkeletons: 2, desc: '亡语：召唤两个1/1的骷髅。' },
  { id: 'p1_gargoyle', name: '镀金的石像鬼', cardId: 'BG37_041', minTier: 3, atk: 2, hp: 2, keywords: [], extraCoinDr: true, desc: '亡语：获取一张酒馆币。' },
  { id: 'p1_shield', name: '白骨卫士', cardId: 'BG37_042', minTier: 3, atk: 4, hp: 3, keywords: ['DIVINE_SHIELD'], desc: '圣盾。' },
  { id: 'p1_venom', name: '瘟疫学者', cardId: 'BG34_690', minTier: 4, atk: 4, hp: 3, keywords: ['VENOMOUS'], desc: '烈毒。' },
  { id: 'p1_summoner', name: '永恒召唤者', cardId: 'BG37_876', minTier: 5, atk: 6, hp: 2, keywords: ['REBORN'], extraSkeletons: 2, desc: '复生。亡语：召唤两个1/1的骷髅。' },
  { id: 'p1_poison', name: '剧毒织网者', cardId: 'BG34_692', minTier: 6, atk: 5, hp: 5, keywords: ['POISONOUS'], desc: '剧毒。' },
];

const PUTRICIDE_POOL_2: PutricidePart[] = [
  { id: 'p2_abom', name: '缝合怪核心', cardId: 'BG30_124', minTier: 1, atk: 2, hp: 4, keywords: ['TAUNT'], desc: '嘲讽。' },
  { id: 'p2_wing', name: '幽灵之翼', cardId: 'BG25_022', minTier: 1, atk: 3, hp: 2, keywords: ['REBORN'], desc: '复生。' },
  { id: 'p2_bone', name: '白骨护符', cardId: 'BG28_309', minTier: 2, atk: 3, hp: 3, keywords: ['TAUNT', 'REBORN'], desc: '嘲讽，复生。' },
  { id: 'p2_armor', name: '寒冰骨甲', cardId: 'BG34_694', minTier: 3, atk: 2, hp: 6, keywords: ['DIVINE_SHIELD'], desc: '圣盾。' },
  { id: 'p2_storm', name: '死灵风暴', cardId: 'BG37_110', minTier: 3, atk: 3, hp: 3, keywords: [], extraSkeletons: 2, desc: '亡语：召唤两个1/1的骷髅。' },
  { id: 'p2_gland', name: '剧毒腺体', cardId: 'BG32_340', minTier: 4, atk: 2, hp: 2, keywords: ['VENOMOUS'], desc: '烈毒。' },
  { id: 'p2_plague', name: '凋零圣盾', cardId: 'BG37_039', minTier: 5, atk: 5, hp: 5, keywords: ['DIVINE_SHIELD', 'REBORN'], desc: '圣盾，复生。' },
  { id: 'p2_toxic_core', name: '致命毒核', cardId: 'BG31_835', minTier: 6, atk: 4, hp: 4, keywords: ['POISONOUS'], desc: '剧毒。' },
];

/* ================================================================
   2. 伟大的阿卡扎曼扎拉克 (TB_BaconShop_HERO_21) — 严格对齐官方战棋奥秘池
      无寒冰屏障、无复仇、无裂魂残像！
   ================================================================ */

export interface AkazSecretDef {
  id: string;
  name: string;
  desc: string;
}

export const AKAZ_SECRETS: AkazSecretDef[] = [
  {
    id: 'TB_Bacon_Secrets_01',
    name: '眼镜蛇陷阱',
    desc: '奥秘：当你的随从受到攻击时，召唤一条2/3并具有剧毒的眼镜蛇。',
  },
  {
    id: 'TB_Bacon_Secrets_07',
    name: '自动防御矩阵',
    desc: '奥秘：当你的随从受到攻击时，使其获得圣盾。',
  },
  {
    id: 'TB_Bacon_Secrets_10',
    name: '救赎',
    desc: '奥秘：当一个友方随从死亡时，使其回到战场，并具有1点生命值。',
  },
  {
    id: 'TB_Bacon_Secrets_15',
    name: '集群战术',
    desc: '奥秘：当一个友方随从受到攻击时，召唤一个该随从的3/3的复制。',
  },
];

export const AKAZ_SECRET_BY_ID: Record<string, AkazSecretDef> = Object.fromEntries(
  AKAZ_SECRETS.map((s) => [s.id, s]),
);

/* ================================================================
   3. 阿塔尼斯 (BG31_HERO_802) — 严格对齐本地炉石星灵随从
   ================================================================ */

export interface ProtossDef {
  cardId: string;
  name: string;
  atk: number;
  hp: number;
  keywords: Keyword[];
  desc: string;
}

export const PROTOSS_POOL: ProtossDef[] = [
  {
    cardId: 'BG31_HERO_802pt',
    name: '巨像',
    atk: 6,
    hp: 12,
    keywords: [],
    desc: '进击：对目标的相邻随从造成2点伤害。（当你花费铸币时提升！）',
  },
  {
    cardId: 'BG31_HERO_802pt1',
    name: '航母',
    atk: 4,
    hp: 12,
    keywords: [],
    desc: '复仇（4）：召唤一架7/7的拦截机。然后永久提升此效果。',
  },
  {
    cardId: 'BG31_HERO_802pt4',
    name: '不朽者',
    atk: 8,
    hp: 8,
    keywords: [],
    desc: '战斗开始时：获得相邻随从的属性值。',
  },
  {
    cardId: 'BG31_HERO_802pt5',
    name: '虚空辉光舰',
    atk: 7,
    hp: 1,
    keywords: ['DIVINE_SHIELD'],
    desc: '圣盾。每当一个友方随从攻击时，使其和本随从永久获得+5攻击力。',
  },
  {
    cardId: 'BG31_HERO_802pt7',
    name: '母舰',
    atk: 6,
    hp: 8,
    keywords: [],
    desc: '复仇（4）：随机获取一张星灵随从牌。',
  },
];

/* ================================================================
   4. 刀锋女王凯瑞甘 (BG31_HERO_811) — 严格对齐本地炉石 T1/T2/T3 异虫
   ================================================================ */

export interface ZergFormDef {
  cardId: string;
  tier: 1 | 2 | 3;
  name: string;
  keywords: Keyword[];
  desc: string;
}

export const ZERG_FORMS: ZergFormDef[] = [
  { cardId: 'BG31_HERO_811t2', tier: 1, name: '跳虫', keywords: [], desc: '战斗开始时：召唤本随从的一个复制。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t3', tier: 1, name: '蟑螂', keywords: ['TAUNT'], desc: '嘲讽。在你的回合结束时，获得等同于你当前等级的生命值。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t4', tier: 1, name: '刺蛇', keywords: ['WINDFURY'], desc: '风怒。进击：永久获得等同于你当前等级的攻击力。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t5', tier: 2, name: '爆虫', keywords: [], desc: '亡语：随机对一个敌方随从造成等同于本随从攻击力的伤害。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t6', tier: 2, name: '异龙', keywords: [], desc: '在一个友方随从消灭敌人后，永久获得+3攻击力。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t7', tier: 2, name: '潜伏者', keywords: ['STEALTH'], desc: '潜行。复仇（1）：永久获得+1/+1。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t8', tier: 3, name: '飞蛇', keywords: ['VENOMOUS'], desc: '烈毒。攻击时免疫。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t9', tier: 3, name: '感染者', keywords: [], desc: '每当你使用一张牌，使你的随从获得+1/+1。（每回合变异！）' },
  { cardId: 'BG31_HERO_811t10', tier: 3, name: '雷兽', keywords: ['CLEAVE'], desc: '同时对其攻击目标相邻的随从造成伤害。战斗开始时：本随从的属性值翻倍。（每回合变异！）' },
];

export const ZERG_FORM_BY_ID: Record<string, ZergFormDef> = Object.fromEntries(
  ZERG_FORMS.map((z) => [z.cardId, z]),
);

/* ================================================================
   5. 吉姆·雷诺 (BG31_HERO_801) — 严格对齐本地炉石战列巡航舰与升级法术
   ================================================================ */

interface RaynorUpgradeDef {
  id: string;
  name: string;
  minTier: number;
  maxTier?: number;
  cost: number;
  kind: 'ATK' | 'HP' | 'YAMATO' | 'BALLISTICS' | 'CADUCEUS' | 'FREE_UPGRADE' | 'BUNKER' | 'MISSILE_POD' | 'ULTRA_CAPACITOR';
  value: number;
}

const TIER_STAT_SCALING = [6, 8, 11, 15, 20, 28];
const TIER_YAMATO_SCALING = [4, 6, 9, 13, 18, 25];
const TIER_RALLY_DR_SCALING = [2, 3, 5, 7, 10, 14];

const RAYNOR_UPGRADES: RaynorUpgradeDef[] = [];
for (let t = 1; t <= 6; t++) {
  const sfx = t === 1 ? '' : String(t);
  RAYNOR_UPGRADES.push(
    { id: `BG31_HERO_801pta${sfx}`, name: '高速旋翼', minTier: t, maxTier: t, cost: 1, kind: 'ATK', value: TIER_STAT_SCALING[t - 1] },
    { id: `BG31_HERO_801ptb${sfx}`, name: '智能伺服器', minTier: t, maxTier: t, cost: 1, kind: 'HP', value: TIER_STAT_SCALING[t - 1] },
    { id: `BG31_HERO_801ptc${sfx}`, name: '大和炮', minTier: t, maxTier: t, cost: 2, kind: 'YAMATO', value: TIER_YAMATO_SCALING[t - 1] },
    { id: `BG31_HERO_801ptd${sfx}`, name: '强化弹道', minTier: t, maxTier: t, cost: 2, kind: 'BALLISTICS', value: TIER_RALLY_DR_SCALING[t - 1] },
    { id: `BG31_HERO_801pte${sfx}`, name: '卡度休斯反应堆', minTier: t, maxTier: t, cost: 2, kind: 'CADUCEUS', value: TIER_RALLY_DR_SCALING[t - 1] },
  );
}
RAYNOR_UPGRADES.push(
  { id: 'BG31_HERO_801ptf', name: '高级建造', minTier: 4, cost: 3, kind: 'FREE_UPGRADE', value: 1 },
  { id: 'BG31_HERO_801pth', name: '加固地堡', minTier: 5, cost: 4, kind: 'BUNKER', value: 1 },
  { id: 'BG31_HERO_801pti', name: '飞弹舱', minTier: 6, cost: 5, kind: 'MISSILE_POD', value: 1 },
  { id: 'BG31_HERO_801ptj', name: '超级电容器', minTier: 6, cost: 6, kind: 'ULTRA_CAPACITOR', value: 1 },
);

export const RAYNOR_UPGRADE_BY_ID: Record<string, RaynorUpgradeDef> = Object.fromEntries(
  RAYNOR_UPGRADES.map((u) => [u.id, u]),
);

export function isRaynorUpgradeSpellId(cardId: string): boolean {
  return Boolean(RAYNOR_UPGRADE_BY_ID[cardId]);
}

export function appendRaynorUpgradeToShop(ctx: RecruitContext): void {
  const tier = Math.max(1, Math.min(6, ctx.player.tavernTier));
  // Avoid adding duplicate upgrade if already added in this refresh pass
  const pool = RAYNOR_UPGRADES.filter(
    (u) => u.minTier <= tier && (u.maxTier === undefined || u.maxTier === tier),
  );
  const u = pickRandom(ctx.rng, pool.length > 0 ? pool : RAYNOR_UPGRADES);
  if (!u) return;
  const freeLeft = Number(ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft ?? 0);
  ctx.player.shop.push({
    uid: ctx.nextUid('ryu'),
    kind: 'SPELL',
    cardId: u.id,
    cost: freeLeft > 0 ? 0 : u.cost,
    frozen: false,
  });
}

export const SPECIAL6_SPELL_SCRIPTS: Record<string, SpellScript> = Object.fromEntries(
  RAYNOR_UPGRADES.map((u) => [
    u.id,
    {
      id: u.id,
      onCast: (ctx) => {
        const ships = ctx.player.board.filter((m) => m.cardId === 'BG31_HERO_801pt' || m.customData.isBattlecruiser);
        for (const ship of ships) {
          if (u.kind === 'ATK') {
            addPermBuff(ctx, ship, u.value, 0, u.name);
          } else if (u.kind === 'HP') {
            addPermBuff(ctx, ship, 0, u.value, u.name);
          } else if (u.kind === 'YAMATO') {
            ship.customData.yamatoDmg = Number(ship.customData.yamatoDmg ?? 0) + u.value;
          } else if (u.kind === 'BALLISTICS') {
            ship.customData.ballisticsAtk = Number(ship.customData.ballisticsAtk ?? 0) + u.value;
          } else if (u.kind === 'CADUCEUS') {
            ship.customData.caduceusStats = Number(ship.customData.caduceusStats ?? 0) + u.value;
          } else if (u.kind === 'FREE_UPGRADE') {
            ship.customData.advancedConstruction = Number(ship.customData.advancedConstruction ?? 0) + 1;
            ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft = Number(ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft ?? 0) + 1;
          } else if (u.kind === 'BUNKER') {
            ship.customData.fortifiedBunker = Number(ship.customData.fortifiedBunker ?? 0) + 1;
          } else if (u.kind === 'MISSILE_POD') {
            ship.customData.missilePod = true;
          } else if (u.kind === 'ULTRA_CAPACITOR') {
            addPermBuff(ctx, ship, 0, 0, u.name, ['REBORN']);
            ship.rebornFullHealth = true;
          }
        }
        ctx.log(`战列巡航舰升级【${u.name}】已安装！`);
      },
    } satisfies SpellScript,
  ]),
);

/* ================================================================
   6. 专属随从脚本（战列巡航舰 + 5星灵 + 9异虫）
   ================================================================ */

export const SPECIAL6_MINION_SCRIPTS: Record<string, MinionScript> = {
  // === 吉姆·雷诺：战列巡航舰 ===
  BG31_HERO_801pt: {
    id: 'BG31_HERO_801pt',
    onStartOfTurn: (ctx, self) => {
      const freeCnt = Number(self.customData.advancedConstruction ?? 0);
      if (freeCnt > 0) {
        ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft = Number(ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft ?? 0) + freeCnt;
      }
    },
    onEndOfTurn: (ctx, self) => {
      const bunkers = Number(self.customData.fortifiedBunker ?? 0) * (self.isGolden ? 2 : 1);
      if (bunkers <= 0) return;
      const magMechs = ctx.catalog.minions.filter(
        (m) =>
          m.techLevel <= ctx.player.tavernTier &&
          m.races.includes('MECHANICAL') &&
          m.mechanics.includes('MAGNETIC') &&
          isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const fallbackMechs = ctx.catalog.minions.filter(
        (m) => m.races.includes('MECHANICAL') && m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const pool = magMechs.length > 0 ? magMechs : fallbackMechs;
      for (let i = 0; i < bunkers; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.addMinionToHand(ctx.player, pick.id, false);
      }
      ctx.log(`战列巡航舰（加固地堡）：获取了 ${bunkers} 张磁力机械牌！`);
    },
    onStartOfCombat: (ctx, self) => {
      const dmg = Number(self.customData.yamatoDmg ?? 0) * (self.isGolden ? 2 : 1);
      if (dmg <= 0 || ctx.enemyBoard.length === 0) return;
      const times = self.customData.missilePod ? 2 : 1;
      for (let i = 0; i < times; i++) {
        const aliveEnemies = ctx.enemyBoard.filter(
          (e) => computeEffectiveStats(e, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health > 0,
        );
        if (aliveEnemies.length === 0) break;
        const target = [...aliveEnemies].sort(
          (a, b) =>
            computeEffectiveStats(b, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health -
            computeEffectiveStats(a, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health,
        )[0];
        if (target) {
          ctx.emit('DAMAGE', `战列巡航舰大和炮轰击 ${getMinionName(target, ctx.catalog)}，造成 ${dmg} 点伤害！`, {
            side: ctx.side,
            actorUid: self.uid,
            targetUid: target.uid,
            value: dmg,
          });
          ctx.dealDamageToMinion(ctx.side === 'A' ? 'B' : 'A', target, dmg, ctx.side, self, false);
        }
      }
    },
    isRally: true,
    onAttack: (ctx, self) => {
      const atk = Number(self.customData.ballisticsAtk ?? 0) * (self.isGolden ? 2 : 1);
      if (atk <= 0) return;
      for (const ally of ctx.friendlyBoard) {
        if (ally.uid !== self.uid) {
          ctx.addCombatBuff(ctx.side, ally, atk, 0, '强化弹道');
        }
      }
    },
    onDeathrattle: (ctx, self) => {
      const stat = Number(self.customData.caduceusStats ?? 0) * (self.isGolden ? 2 : 1);
      if (stat <= 0 || ctx.friendlyBoard.length === 0) return;
      const leftmost = ctx.friendlyBoard[0];
      if (leftmost) {
        ctx.addCombatBuff(ctx.side, leftmost, stat, stat, '卡度休斯反应堆');
      }
    },
  },

  // === 阿塔尼斯：5 大官方星灵随从 ===
  // 1) 巨像 (BG31_HERO_802pt): 进击：对目标的相邻随从造成2点伤害。（当你花费铸币时提升！）
  BG31_HERO_802pt: {
    id: 'BG31_HERO_802pt',
    isRally: true,
    onGoldSpent: (_ctx, self, amount) => {
      if (amount <= 0) return;
      self.customData.colossusExtraDmg = Number(self.customData.colossusExtraDmg ?? 0) + amount * (self.isGolden ? 2 : 1);
    },
    onAttack: (ctx, self, target) => {
      const base = self.isGolden ? 4 : 2;
      const dmg = base + Number(self.customData.colossusExtraDmg ?? 0);
      const enemySide = ctx.side === 'A' ? 'B' : 'A';
      const idx = ctx.enemyBoard.findIndex((m) => m.uid === target.uid);
      if (idx < 0) return;
      const adj: MinionInstance[] = [];
      if (idx - 1 >= 0) adj.push(ctx.enemyBoard[idx - 1]);
      if (idx + 1 < ctx.enemyBoard.length) adj.push(ctx.enemyBoard[idx + 1]);
      for (const a of adj) {
        ctx.dealDamageToMinion(enemySide, a, dmg, ctx.side, self, false);
      }
    },
  },

  // 2) 航母 (BG31_HERO_802pt1): 复仇（4）：召唤一架7/7的拦截机。然后永久提升此效果。
  BG31_HERO_802pt1: {
    id: 'BG31_HERO_802pt1',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      const bonus = Number(self.customData.carrierBonus ?? 0);
      const stat = (self.isGolden ? 14 : 7) + bonus;
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      ctx.summonAt(ctx.side, 'BG31_HERO_802pt1t', idx >= 0 ? idx + 1 : ctx.friendlyBoard.length, self.isGolden, {
        baseAttack: stat,
        baseHealth: stat,
        racesOverride: ['MECHANICAL'],
      });
      const inc = self.isGolden ? 4 : 2;
      self.customData.carrierBonus = bonus + inc;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '航母拦截机升级',
          customDataDelta: { carrierBonus: inc },
        });
      }
    },
  },

  // 3) 不朽者 (BG31_HERO_802pt4): 战斗开始时：获得相邻随从的属性值。
  BG31_HERO_802pt4: {
    id: 'BG31_HERO_802pt4',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      if (idx < 0) return;
      const mult = self.isGolden ? 2 : 1;
      let addAtk = 0;
      let addHp = 0;
      for (const adjIdx of [idx - 1, idx + 1]) {
        const adj = ctx.friendlyBoard[adjIdx];
        if (!adj) continue;
        const st = computeEffectiveStats(adj, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        addAtk += st.attack * mult;
        addHp += st.maxHealth * mult;
      }
      if (addAtk > 0 || addHp > 0) {
        ctx.addCombatBuff(ctx.side, self, addAtk, addHp, '星灵不朽');
      }
    },
  },

  // 4) 虚空辉光舰 (BG31_HERO_802pt5): 圣盾。每当一个友方随从攻击时，使其和本随从永久获得+5攻击力。
  BG31_HERO_802pt5: {
    id: 'BG31_HERO_802pt5',
    onFriendlyRallyAttack: (ctx, self, attacker) => {
      const atkGain = self.isGolden ? 10 : 5;
      ctx.addCombatBuff(ctx.side, self, atkGain, 0, '虚空辉光舰');
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: atkGain,
          addHealth: 0,
          sourceName: '虚空辉光舰',
        });
      }
      if (attacker.uid !== self.uid) {
        ctx.addCombatBuff(ctx.side, attacker, atkGain, 0, '虚空辉光舰');
        if (attacker.originUid) {
          ctx.addPermanentDelta(ctx.side, {
            originUid: attacker.originUid,
            addAttack: atkGain,
            addHealth: 0,
            sourceName: '虚空辉光舰',
          });
        }
      }
    },
  },

  // 5) 母舰 (BG31_HERO_802pt7): 复仇（4）：随机获取一张星灵随从牌。
  BG31_HERO_802pt7: {
    id: 'BG31_HERO_802pt7',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      const cnt = self.isGolden ? 2 : 1;
      for (let i = 0; i < cnt; i++) {
        const pick = pickRandom(ctx.rng, PROTOSS_POOL);
        if (pick) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.cardId });
      }
    },
  },

  // === 刀锋女王凯瑞甘：9 大官方异虫 ===
  // T1: 跳虫 (BG31_HERO_811t2) — 战斗开始时：召唤本随从的一个复制。
  BG31_HERO_811t2: {
    id: 'BG31_HERO_811t2',
    onStartOfCombat: (ctx, self) => {
      const copies = self.isGolden ? 2 : 1;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      for (let i = 0; i < copies; i++) {
        if (ctx.friendlyBoard.length >= 7) break;
        const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
        ctx.summonAt(ctx.side, self.cardId, idx >= 0 ? idx + 1 : ctx.friendlyBoard.length, self.isGolden, {
          baseAttack: st.attack,
          baseHealth: st.maxHealth,
          baseKeywords: [...st.keywords],
        });
      }
    },
  },

  // T1: 蟑螂 (BG31_HERO_811t3) — 嘲讽。回合结束获得等同于当前等级的生命值。
  BG31_HERO_811t3: {
    id: 'BG31_HERO_811t3',
    onEndOfTurn: (ctx, self) => {
      const hp = ctx.player.tavernTier * (self.isGolden ? 2 : 1);
      addPermBuff(ctx, self, 0, hp, '极速再生');
    },
  },

  // T1: 刺蛇 (BG31_HERO_811t4) — 风怒。进击：永久获得等同于你当前等级的攻击力。
  BG31_HERO_811t4: {
    id: 'BG31_HERO_811t4',
    isRally: true,
    onAttack: (ctx, self) => {
      const atk = ctx.friendlyPlayer.tavernTier * (self.isGolden ? 2 : 1);
      ctx.addCombatBuff(ctx.side, self, atk, 0, '深槽脊刺');
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: atk,
          addHealth: 0,
          sourceName: '深槽脊刺',
        });
      }
    },
  },

  // T2: 爆虫 (BG31_HERO_811t5) — 亡语：随机对一个敌方随从造成等同于本随从攻击力的伤害。（金色：触发两次）
  BG31_HERO_811t5: {
    id: 'BG31_HERO_811t5',
    onDeathrattle: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const dmg = st.attack;
      if (dmg <= 0) return;
      const enemySide = ctx.side === 'A' ? 'B' : 'A';
      const hits = self.isGolden ? 2 : 1;
      for (let i = 0; i < hits; i++) {
        const alive = ctx.enemyBoard.filter(
          (e) => !e.markedForDeath && computeEffectiveStats(e, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health > 0,
        );
        const target = pickRandom(ctx.rng, alive);
        if (target) {
          ctx.dealDamageToMinion(enemySide, target, dmg, ctx.side, self, false);
        }
      }
    },
  },

  // T2: 异龙 (BG31_HERO_811t6) — 在一个友方随从消灭敌人后，永久获得+3攻击力。（由凯瑞甘英雄钩子或友方击杀触发）
  BG31_HERO_811t6: {
    id: 'BG31_HERO_811t6',
    onAfterDealDamage: (ctx, self, _target, _dmg, killed) => {
      if (!killed) return;
      const atk = self.isGolden ? 6 : 3;
      ctx.addCombatBuff(ctx.side, self, atk, 0, '飞空虫甲');
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: atk,
          addHealth: 0,
          sourceName: '飞空虫甲',
        });
      }
    },
  },

  // T2: 潜伏者 (BG31_HERO_811t7) — 潜行。复仇（1）：永久获得+1/+1。
  BG31_HERO_811t7: {
    id: 'BG31_HERO_811t7',
    avengeThreshold: 1,
    onAvenge: (ctx, self) => {
      const b = self.isGolden ? 2 : 1;
      ctx.addCombatBuff(ctx.side, self, b, b, '震地脊刺');
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: b,
          addHealth: b,
          sourceName: '震地脊刺',
        });
      }
    },
  },

  // T3: 飞蛇 (BG31_HERO_811t8) — 烈毒。攻击时免疫。（免疫逻辑在 combat.ts 攻击伤害处支持）
  BG31_HERO_811t8: {
    id: 'BG31_HERO_811t8',
  },

  // T3: 感染者 (BG31_HERO_811t9) — 每当你使用一张牌，使你的随从获得+1/+1。
  BG31_HERO_811t9: {
    id: 'BG31_HERO_811t9',
    onAnyCardPlayed: (ctx, self) => {
      const b = self.isGolden ? 2 : 1;
      buffAllFriendly(ctx, ctx.player, b, b, '虫群之心');
    },
  },

  // T3: 雷兽 (BG31_HERO_811t10) — 顺劈。战斗开始时：本随从的属性值翻倍。
  BG31_HERO_811t10: {
    id: 'BG31_HERO_811t10',
    onStartOfCombat: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 2 : 1; // +1x = 翻倍, +2x = 三倍
      ctx.addCombatBuff(ctx.side, self, st.attack * mult, st.maxHealth * mult, '狂暴');
    },
  },
};





/* ================================================================
   6 大特殊英雄主脚本
   ================================================================ */

export const HERO_SCRIPTS_SPECIAL_6: Record<string, HeroScript> = {
  // 1. 普崔塞德教授 (3g, 限3次, 亡灵局)
  BG25_HERO_100: {
    id: 'BG25_HERO_100',
    heroPowerCost: 3,
    onHeroPower: (ctx) => {
      const rem = ctx.player.heroPowerCustomData.putricideRem === undefined
        ? 3
        : Number(ctx.player.heroPowerCustomData.putricideRem);
      if (rem <= 0) return false;
      ctx.player.heroPowerCustomData.putricideRem = rem - 1;
      const tier = ctx.player.tavernTier;
      const eligible1 = PUTRICIDE_POOL_1.filter((pt) => pt.minTier <= tier);
      const picks = sampleWithoutReplacement(ctx.rng, eligible1.length >= 3 ? eligible1 : PUTRICIDE_POOL_1.slice(0, 3), 3);
      const opts: ChoiceOption[] = picks.map((pt) => ({
        id: pt.id,
        kind: 'CUSTOM',
        cardId: pt.cardId,
        label: `${pt.name} (${pt.minTier}本)`,
        description: `${pt.atk}/${pt.hp} · ${pt.desc}`,
        attack: pt.atk,
        health: pt.hp,
      }));
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: `构造亡灵（第 1 步，剩余 ${rem - 1} 件作品）`,
        sourceCardId: 'BG25_HERO_100',
        sourceName: '普崔塞德教授',
        options: opts,
        effectKey: 'putricide_part1',
      });
      return true;
    },
  },

  // 2. 伟大的阿卡扎曼扎拉克 (0g, 固定 4 选 1 — 严格对齐官方 4 个奥秘：眼镜蛇陷阱 / 自动防御矩阵 / 救赎 / 集群战术)
  TB_BaconShop_HERO_21: {
    id: 'TB_BaconShop_HERO_21',
    heroPowerCost: 0,
    onHeroPower: (ctx) => {
      const curSid = String(ctx.player.persistentData.akazSecretId ?? '');
      const pool = AKAZ_SECRETS.filter((s) => s.id !== curSid);
      const opts: ChoiceOption[] = pool.map((s) => ({
        id: s.id,
        kind: 'CUSTOM',
        cardId: s.id,
        label: s.name,
        description: s.desc,
      }));
      ctx.enqueueChoice(ctx.player, {
        kind: 'CHOOSE_ONE',
        title: '神奇魔术：选择一个奥秘置入战场',
        sourceCardId: 'TB_BaconShop_HERO_21',
        sourceName: '伟大的阿卡扎曼扎拉克',
        options: opts,
        effectKey: 'akaz_secret_pick',
      });
      return true;
    },
    onFriendlyDiedInCombat: (ctx, dead) => {
      // 救赎 (TB_Bacon_Secrets_10): 当一个友方随从死亡时，使其回到战场，并具有1点生命值。
      if (ctx.friendlyPlayer.persistentData.akazSecretId === 'TB_Bacon_Secrets_10' && ctx.friendlyBoard.length < 7) {
        ctx.friendlyPlayer.persistentData.akazSecretId = '';
        ctx.emit('SUMMON', `奥秘触发【救赎】：${getMinionName(dead, ctx.catalog)} 回到战场并具有1点生命值！`, {
          side: ctx.side,
          actorUid: dead.uid,
        });
        ctx.summonAt(ctx.side, dead.cardId, ctx.friendlyBoard.length, dead.isGolden, {
          baseAttack: dead.baseAttack,
          baseHealth: 1,
          baseKeywords: [...dead.baseKeywords],
          nameOverride: dead.nameOverride,
          textOverride: dead.textOverride,
        });
      }
    },
  },

  // 3. 乐队经理精英牛头人酋长 (3g, 2本解锁, 任意局 — 真实官方单人非娜迦伙伴池，含星探，按星级和本局种族过滤)
  BG25_HERO_105: {
    id: 'BG25_HERO_105',
    heroPowerCost: 3,
    unlockTier: 2,
    onHeroPower: (ctx) => {
      const legal = getLegalEtcBuddies(ctx.state, ctx.catalog, Math.max(1, ctx.player.tavernTier));
      if (legal.length === 0) return false;
      const picks = sampleWithoutReplacement(ctx.rng, legal, Math.min(3, legal.length));
      const opts: ChoiceOption[] = picks.map((b) => ({
        id: b.id,
        kind: 'MINION',
        cardId: b.id,
        label: b.name,
        description: `${b.attack}/${b.health} · ${b.techLevel}本 · ${b.text}`,
        attack: b.attack,
        health: b.health,
        techLevel: b.techLevel,
      }));
      const allOpts: ChoiceOption[] = legal.map((b) => ({
        id: b.id,
        kind: 'MINION',
        cardId: b.id,
        label: b.name,
        description: `${b.attack}/${b.health} · ${b.techLevel}本 · ${b.text}`,
        attack: b.attack,
        health: b.health,
        techLevel: b.techLevel,
      }));
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '签约新人：发现一个伙伴',
        sourceCardId: 'BG25_HERO_105',
        sourceName: '乐队经理精英牛头人酋长',
        options: opts,
        allEligibleOptions: allOpts,
        effectKey: 'etc_buddy_pick',
      });
      return true;
    },
  },

  // 4. 吉姆·雷诺 (被动, 机械局)
  BG31_HERO_801: {
    id: 'BG31_HERO_801',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.raynorInit) {
        ctx.player.heroPowerCustomData.raynorInit = true;
        if (ctx.player.board.length < 7) {
          const ship = createMinionInstance(ctx.nextUid('bc'), ctx.catalog, 'BG31_HERO_801pt', false, {
            baseAttack: 2,
            baseHealth: 2,
            techLevelOverride: 1,
            racesOverride: ['MECHANICAL'],
          });
          ship.customData.isBattlecruiser = true;
          ctx.player.board.push(ship);
        }
        ctx.log('吉姆·雷诺：战列巡航舰（2/2）已升空部署！');
      }
      // 每回合开始（包括第 1 回合！）自动在酒馆中添加一项战列巡航舰升级
      const hasUpgradeAlready = ctx.player.shop.some((o) => o.kind === 'SPELL' && isRaynorUpgradeSpellId(o.cardId));
      if (!hasUpgradeAlready) {
        appendRaynorUpgradeToShop(ctx);
      }
    },
    onRefresh: (ctx) => {
      appendRaynorUpgradeToShop(ctx);
    },
    onAnyCardBought: (ctx, kind, cardId) => {
      if (kind === 'SPELL' && isRaynorUpgradeSpellId(cardId)) {
        const freeLeft = Number(ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft ?? 0);
        if (freeLeft > 0) {
          ctx.player.heroPowerCustomData.raynorFreeUpgradesLeft = freeLeft - 1;
        }
      }
    },
  },

  // 5. 阿塔尼斯 (被动, 机械局)
  BG31_HERO_802: {
    id: 'BG31_HERO_802',
    isPassive: true,
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.artanisOffered) {
        ctx.player.heroPowerCustomData.artanisOffered = true;
        ctx.player.heroPowerCustomData.artanisBought = 0;
        const picks = sampleWithoutReplacement(ctx.rng, PROTOSS_POOL, 2);
        const opts: ChoiceOption[] = picks.map((pt) => ({
          id: pt.cardId,
          kind: 'CUSTOM',
          cardId: pt.cardId,
          label: pt.name,
          description: pt.desc,
          attack: pt.atk,
          health: pt.hp,
        }));
        ctx.enqueueChoice(ctx.player, {
          kind: 'CHOOSE_ONE',
          title: '折跃门：选择一个星灵随从（购买14张牌后解锁）',
          sourceCardId: 'BG31_HERO_802',
          sourceName: '阿塔尼斯',
          options: opts,
          effectKey: 'artanis_protoss_pick',
        });
      }
    },
    onAnyCardBought: (ctx) => {
      if (ctx.player.heroPowerCustomData.artanisUnlocked) return;
      const bought = Number(ctx.player.heroPowerCustomData.artanisBought ?? 0) + 1;
      ctx.player.heroPowerCustomData.artanisBought = bought;
      if (bought >= 14) {
        ctx.player.heroPowerCustomData.artanisUnlocked = true;
        for (const hc of ctx.player.hand) {
          if (hc.minion?.customData.artanisLocked) {
            hc.lockedTurns = 0;
            delete hc.minion.customData.artanisLocked;
          }
        }
        ctx.log('阿塔尼斯：已购买 14 张牌，星灵随从已折跃解锁！');
      }
    },
  },

  // 6. 刀锋女王凯瑞甘 (孵化池 6g -> 进化腔 8g -> 雷兽窟 被动, 每回合-1费)
  BG31_HERO_811: {
    id: 'BG31_HERO_811',
    heroPowerCost: 6,
    getHeroPowerCost: (player) => {
      const tier = Number(player.heroPowerCustomData.zergTier ?? 1);
      if (tier >= 3) return 0;
      const baseCost = tier === 1 ? 6 : 8;
      return Math.max(0, baseCost - Number(player.heroPowerCustomData.kerriganDisc ?? 0));
    },
    onStartOfTurn: (ctx) => {
      if (ctx.state.turn === 1 && !ctx.player.heroPowerCustomData.kerriganInit) {
        ctx.player.heroPowerCustomData.kerriganInit = true;
        ctx.player.heroPowerCustomData.zergTier = 1;
        ctx.player.heroPowerCustomData.kerriganDisc = 0;
        if (ctx.player.board.length < 7) {
          const larva = createMinionInstance(ctx.nextUid('zrg'), ctx.catalog, 'BG31_HERO_811t', false, {
            baseAttack: 2,
            baseHealth: 2,
            techLevelOverride: 1,
            racesOverride: [],
          });
          larva.customData.isKerriganZerg = true;
          ctx.player.board.push(larva);
        }
        ctx.log('刀锋女王凯瑞甘：2/2 幼虫已孵化入场！');
        return;
      }
      ctx.player.heroPowerCustomData.kerriganDisc = Number(ctx.player.heroPowerCustomData.kerriganDisc ?? 0) + 1;
      const zergs = ctx.player.board.filter((m) => m.customData.isKerriganZerg);
      if (zergs.length === 0) return;
      const tier = Number(ctx.player.heroPowerCustomData.zergTier ?? 1);
      const currentZergIds = new Set(zergs.map((m) => m.cardId));
      const allUnlocked = ZERG_FORMS.filter((z) => z.tier <= tier);
      // 严禁两回合连续出同一个异虫：排除当前形态
      const pool = allUnlocked.filter((z) => !currentZergIds.has(z.cardId));
      const effectivePool = pool.length > 0 ? pool : allUnlocked;
      if (ctx.player.isHuman) {
        // Patch 31.6 官方机制：始终至少提供 1 个当前最高已解锁异虫等级的选项
        const picks: ZergFormDef[] = [];
        const currentTierPool = effectivePool.filter((z) => z.tier === tier);
        if (tier >= 2 && currentTierPool.length > 0) {
          const guaranteed = pickRandom(ctx.rng, currentTierPool);
          if (guaranteed) picks.push(guaranteed);
        }
        const remaining = effectivePool.filter((z) => !picks.some((p) => p.cardId === z.cardId));
        const need = Math.max(0, Math.min(3, effectivePool.length) - picks.length);
        picks.push(...sampleWithoutReplacement(ctx.rng, remaining, need));
        const opts: ChoiceOption[] = picks.map((z) => ({
          id: z.cardId,
          kind: 'CUSTOM',
          cardId: z.cardId,
          label: `${z.name}（等级${z.tier}异虫）`,
          description: z.desc,
        }));
        ctx.enqueueChoice(ctx.player, {
          kind: 'CHOOSE_ONE',
          title: '异虫变异：选择一个形态（保留全部属性值与附加效果）',
          sourceCardId: 'BG31_HERO_811',
          sourceName: '刀锋女王凯瑞甘',
          options: opts,
          effectKey: 'kerrigan_zerg_morph',
        });
      } else {
        const form = pickRandom(ctx.rng, effectivePool);
        if (form) mutatePlayerZergs(ctx, form);
      }
    },
    onHeroPower: (ctx) => {
      const cur = Number(ctx.player.heroPowerCustomData.zergTier ?? 1);
      if (cur >= 3) return false;
      const nextTier = cur + 1;
      ctx.player.heroPowerCustomData.zergTier = nextTier;
      ctx.player.heroPowerCustomData.kerriganDisc = 0;
      const hpName = nextTier === 2 ? '进化腔' : '雷兽窟';
      ctx.log(`刀锋女王凯瑞甘：已升级至【${hpName}】，解锁等级 ${nextTier} 的异虫！`);
      return true;
    },
    onFriendlyKillInCombat: (ctx, killer) => {
      // 异龙 (BG31_HERO_811t6): 在一个友方随从消灭敌人后，永久获得+3攻击力。
      for (const ally of ctx.friendlyBoard) {
        if (ally.cardId !== 'BG31_HERO_811t6' || ally.uid === killer.uid) continue;
        const atk = ally.isGolden ? 6 : 3;
        ctx.addCombatBuff(ctx.side, ally, atk, 0, '飞空虫甲');
        if (ally.originUid) {
          ctx.addPermanentDelta(ctx.side, {
            originUid: ally.originUid,
            addAttack: atk,
            addHealth: 0,
            sourceName: '飞空虫甲',
          });
        }
      }
    },
  },
};

function mutatePlayerZergs(ctx: RecruitContext, form: ZergFormDef): void {
  for (const m of ctx.player.board) {
    if (!m.customData.isKerriganZerg) continue;
    m.cardId = form.cardId;
    m.nameOverride = undefined;
    m.textOverride = undefined;
    m.techLevelOverride = form.tier;
    m.baseKeywords = [...form.keywords];
  }
  ctx.log(`异虫变异：你的异虫已变异为【${form.name}】（保留全部属性与附加效果）！`);
}

export function resolveSpecial6HeroChoice(
  ctx: RecruitContext,
  effectKey: string,
  option: ChoiceOption,
): boolean {
  if (effectKey === 'putricide_part1') {
    ctx.player.heroPowerCustomData.putricidePart1 = option.id;
    const tier = ctx.player.tavernTier;
    const eligible2 = PUTRICIDE_POOL_2.filter((pt) => pt.minTier <= tier);
    const picks = sampleWithoutReplacement(ctx.rng, eligible2.length >= 3 ? eligible2 : PUTRICIDE_POOL_2.slice(0, 3), 3);
    const opts: ChoiceOption[] = picks.map((pt) => ({
      id: pt.id,
      kind: 'CUSTOM',
      cardId: pt.cardId,
      label: `${pt.name} (${pt.minTier}本)`,
      description: `+${pt.atk}/+${pt.hp} · ${pt.desc}`,
      attack: pt.atk,
      health: pt.hp,
    }));
    ctx.enqueueChoice(ctx.player, {
      kind: 'CHOOSE_ONE',
      title: '构造亡灵（第 2 步：选择组合部件）',
      sourceCardId: 'BG25_HERO_100',
      sourceName: '普崔塞德教授',
      options: opts,
      effectKey: 'putricide_part2',
    });
    return true;
  }
  if (effectKey === 'putricide_part2') {
    const p1 = PUTRICIDE_POOL_1.find((x) => x.id === ctx.player.heroPowerCustomData.putricidePart1) ?? PUTRICIDE_POOL_1[0];
    const p2 = PUTRICIDE_POOL_2.find((x) => x.id === option.id) ?? PUTRICIDE_POOL_2[0];
    const kws = Array.from(new Set<Keyword>([...p1.keywords, ...p2.keywords]));
    const combinedDesc = Array.from(new Set([p1.desc, p2.desc])).join('\n');
    const m = ctx.addMinionToHand(ctx.player, 'BG25_HERO_100pt', false, {
      checkTriple: false,
      allowOverflow: true,
      overrides: {
        baseAttack: p1.atk + p2.atk,
        baseHealth: p1.hp + p2.hp,
        baseKeywords: kws,
        racesOverride: ['UNDEAD'],
        techLevelOverride: ctx.player.tavernTier,
        nameOverride: `${p1.name}·${p2.name}`,
        textOverride: combinedDesc,
      },
    });
    if (m) {
      const skels = (p1.extraSkeletons ?? 0) + (p2.extraSkeletons ?? 0);
      if (skels > 0) m.customData.extraSkeletonDeathrattles = skels;
      if (p1.extraCoinDr || p2.extraCoinDr) m.customData.extraCoinDeathrattle = true;
    }
    ctx.log(`普崔塞德教授：构造出自定义亡灵 ${p1.name}·${p2.name}（${p1.atk + p2.atk}/${p1.hp + p2.hp}）！`);
    return true;
  }
  if (effectKey === 'akaz_secret_pick') {
    ctx.player.persistentData.akazSecretId = option.id;
    const sec = AKAZ_SECRET_BY_ID[option.id];
    ctx.log(`伟大的阿卡扎曼扎拉克：已将奥秘【${sec?.name ?? option.label}】置入战场！`);
    return true;
  }
  if (effectKey === 'etc_buddy_pick') {
    const pickId = option.cardId ?? option.id;
    if (ctx.catalog.buddyById[pickId] || ctx.catalog.minionById[pickId]) {
      ctx.addMinionToHand(ctx.player, pickId, false, { checkTriple: true, allowOverflow: true });
    } else if (ctx.catalog.spellById[pickId]) {
      ctx.addSpellToHand(ctx.player, pickId, undefined, { allowOverflow: true });
    }
    ctx.log(`乐队经理精英牛头人酋长：签约伙伴【${option.label}】！`);
    return true;
  }
  if (effectKey === 'artanis_protoss_pick') {
    const pt = PROTOSS_POOL.find((x) => x.cardId === option.id) ?? PROTOSS_POOL[0];
    const m = ctx.addMinionToHand(ctx.player, pt.cardId, false, {
      checkTriple: false,
      lockedTurns: 99,
      allowOverflow: true,
      overrides: {
        baseAttack: pt.atk,
        baseHealth: pt.hp,
        baseKeywords: [...pt.keywords],
        techLevelOverride: 5,
        racesOverride: ['MECHANICAL'],
      },
    });
    if (m) m.customData.artanisLocked = true;
    ctx.log(`阿塔尼斯：已选择星灵随从【${pt.name}】，购买 14 张牌后解锁！`);
    return true;
  }
  if (effectKey === 'kerrigan_zerg_morph') {
    const form = ZERG_FORM_BY_ID[option.id] ?? ZERG_FORMS[0];
    mutatePlayerZergs(ctx, form);
    return true;
  }
  return false;
}

export function formatSpecial6HeroPowerText(heroId: string, player?: PlayerState): string | null {
  const hpData = player?.heroPowerCustomData ?? {};
  const pd = player?.persistentData ?? {};
  if (heroId === 'BG25_HERO_100') {
    const rem = hpData.putricideRem === undefined ? 3 : Number(hpData.putricideRem);
    return `制造一个自定义的亡灵。（还剩 ${rem} 件作品！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_21') {
    const sid = String(pd.akazSecretId ?? '');
    const sec = AKAZ_SECRET_BY_ID[sid];
    return sec ? `当前奥秘：【${sec.name}】— ${sec.desc}` : '选择一个奥秘。将其置入战场。';
  }
  if (heroId === 'BG31_HERO_802') {
    if (hpData.artanisUnlocked) return '折跃门已解锁：星灵随从已可使用！';
    const rem = Math.max(0, 14 - Number(hpData.artanisBought ?? 0));
    return `对战开始时，从2个星灵随从中选择一个，在你购买14张牌后才可使用。（还剩 ${rem} 张！）`;
  }
  if (heroId === 'BG31_HERO_811') {
    const tier = Number(hpData.zergTier ?? 1);
    if (tier === 1) return '孵化池：解锁等级2的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：开局时拥有一个2/2的幼虫。';
    if (tier === 2) return '进化腔：解锁等级3的异虫。每个回合，消耗的铸币都会减少（1）枚。被动：你的异虫可以变异为等级2的异虫。';
    return '雷兽窟（被动）：你的异虫可以变异为等级3的异虫。';
  }
  return null;
}

/**
 * Combat hook for Akazamzarak Secrets triggered when a friendly minion is attacked
 * (眼镜蛇陷阱 / 毒蛇陷阱 / 自动防御矩阵 / 集群战术) BEFORE damage is dealt!
 */
export function triggerAkazSecretOnAttacked(
  ctx: CombatContext,
  defender: MinionInstance,
): void {
  const sid = String(ctx.friendlyPlayer.persistentData.akazSecretId ?? '');
  if (!sid) return;
  if (sid === 'TB_Bacon_Secrets_07') {
    // 自动防御矩阵：当你的随从受到攻击时，使其获得圣盾。
    ctx.friendlyPlayer.persistentData.akazSecretId = '';
    ctx.addCombatBuff(ctx.side, defender, 0, 0, '自动防御矩阵', ['DIVINE_SHIELD']);
    ctx.emit('BUFF', `奥秘触发【自动防御矩阵】：${getMinionName(defender, ctx.catalog)} 获得圣盾！`, {
      side: ctx.side,
      targetUid: defender.uid,
    });
  } else if (sid === 'TB_Bacon_Secrets_01') {
    // 眼镜蛇陷阱：当你的随从受到攻击时，召唤一条2/3并具有剧毒的眼镜蛇。
    ctx.friendlyPlayer.persistentData.akazSecretId = '';
    if (ctx.friendlyBoard.length < 7) {
      ctx.summonAt(ctx.side, 'BG_ICC_026t', ctx.friendlyBoard.length, false, {
        baseAttack: 2,
        baseHealth: 3,
        baseKeywords: ['POISONOUS'],
        racesOverride: ['BEAST'],
        nameOverride: '剧毒眼镜蛇',
      });
      ctx.emit('SUMMON', '奥秘触发【眼镜蛇陷阱】：召唤一条 2/3 剧毒眼镜蛇！', { side: ctx.side });
    }
  } else if (sid === 'TB_Bacon_Secrets_02') {
    // 毒蛇陷阱：当你的随从受到攻击时，召唤三条1/1的蛇。
    ctx.friendlyPlayer.persistentData.akazSecretId = '';
    for (let i = 0; i < 3; i++) {
      if (ctx.friendlyBoard.length >= 7) break;
      ctx.summonAt(ctx.side, 'BG_ICC_026t', ctx.friendlyBoard.length, false, {
        baseAttack: 1,
        baseHealth: 1,
        racesOverride: ['BEAST'],
        nameOverride: '毒蛇',
      });
    }
    ctx.emit('SUMMON', '奥秘触发【毒蛇陷阱】：召唤三条 1/1 的蛇！', { side: ctx.side });
  } else if (sid === 'TB_Bacon_Secrets_15') {
    // 集群战术：当一个友方随从受到攻击时，召唤一个该随从的3/3的复制。
    ctx.friendlyPlayer.persistentData.akazSecretId = '';
    if (ctx.friendlyBoard.length < 7) {
      ctx.summonAt(ctx.side, defender.cardId, ctx.friendlyBoard.length, defender.isGolden, {
        baseAttack: 3,
        baseHealth: 3,
        baseKeywords: [...defender.baseKeywords],
        nameOverride: defender.nameOverride,
        textOverride: defender.textOverride,
      });
      ctx.emit('SUMMON', `奥秘触发【集群战术】：召唤一个 3/3 的 ${getMinionName(defender, ctx.catalog)} 复制！`, {
        side: ctx.side,
      });
    }
  }
}

/**
 * Combat hook for Akazamzarak Secret 清算 (TB_Bacon_Secrets_14):
 * 在一个敌方随从造成3点或以上伤害后，将其消灭。
 */
export function triggerAkazSecretOnEnemyDamage(
  ctx: CombatContext,
  enemyAttacker: MinionInstance,
  dmg: number,
): void {
  if (dmg < 3) return;
  if (ctx.friendlyPlayer.persistentData.akazSecretId === 'TB_Bacon_Secrets_14') {
    ctx.friendlyPlayer.persistentData.akazSecretId = '';
    enemyAttacker.markedForDeath = true;
    ctx.emit('DEATH', `奥秘触发【清算】：消灭了造成 ${dmg} 点伤害的 ${getMinionName(enemyAttacker, ctx.catalog)}！`, {
      side: ctx.side,
      targetUid: enemyAttacker.uid,
    });
  }
}
