import { HERO_TRIGGER_TURN_DEADLINE, MAX_BOARD_SIZE, NON_TRIPLABLE_CARD_IDS, SECOND_HP_TO_HERO_ID, isHeroLegalForLobby } from './constants';
import { createMinionInstance, extractKeywordsFromMechanics, getBattlecryMultiplier, getEffectiveHeroId, getMinionRaces, hasTribe } from './enchantments';
import { nextInt, pickRandom, sampleWithoutReplacement } from './rng';
import { addPermBuff, buffAllFriendly, buffTavernCurrent, buffTavernPermanent, findAnyMinionByUid, findMinionByUid, findOwnedMinionByUid } from './scripts/helpers';
import type { CardScriptRegistry, RecruitContext } from './scripts/registry';
import type {
  ActionResult,
  ActiveCatalog,
  ChoiceOption,
  GameState,
  MinionInstance,
  PlayerState,
  TimewarpOffer,
  TimewarpedCardDef,
} from './types';
import { returnMinionToPool } from './pool';
import { buildDiscoverMinionOptions, buildRecruitContext, isValidTarget, makeUid } from './recruit';
import { applyTrinketOnPurchase, enqueueTrinketChoice } from './trinkets';

export interface DarkGiftDef {
  id: string;
  label: string;
  description: string;
  minTurn: number;
  maxTurn?: number;
  rare?: boolean;
  /** Optional restriction tags aligned with official Battlegrounds Dark Gift rules */
  requireTribe?: string;
  requireAnyTribe?: boolean;
  requireNoTribe?: boolean;
  banTribes?: string[];
  requireKeyword?: 'DIVINE_SHIELD';
  banKeyword?: 'TAUNT' | 'VENOMOUS';
  requireMechanic?: 'DEATHRATTLE' | 'BATTLECRY';
}

/**
 * Official Hearthstone Battlegrounds Dark Gifts catalog (aligned with official Blizzard CN dev blog).
 */
export const DARK_GIFT_OPTIONS: DarkGiftDef[] = [
  { id: 'dg_fortitude', label: '坚韧刚毅', description: '+4/+4。', minTurn: 3, maxTurn: 3 },
  { id: 'dg_harpys_talons', label: '鹰身人之爪', description: '圣盾，风怒。', minTurn: 3 },
  { id: 'dg_jaws_of_death', label: '死亡之口', description: '战斗开始时：触发本随从的亡语。', minTurn: 3, requireMechanic: 'DEATHRATTLE' },
  { id: 'dg_affinity', label: '同类亲和', description: '每2个回合，在回合结束时，随机获取一张本随从类型的随从牌。', minTurn: 3, maxTurn: 4, requireAnyTribe: true },
  { id: 'dg_sharpened_sword', label: '锋锐之剑', description: '每当你使用一张牌，获得+2攻击力。', minTurn: 3, maxTurn: 5 },
  { id: 'dg_toughened_shield', label: '坚实之盾', description: '每当你使用一张牌，获得+2生命值。', minTurn: 3, maxTurn: 5 },
  { id: 'dg_steady_growth', label: '稳健成长', description: '在你的回合结束时，获得+2/+2（随出现回合最高+4/+4）。', minTurn: 3, maxTurn: 6 },
  { id: 'dg_time_turning', label: '时光倒转', description: '本随从的回合结束效果还会在回合开始时触发。', minTurn: 3, maxTurn: 9 },
  { id: 'dg_furtiveness', label: '隐秘鬼祟', description: '潜行。', minTurn: 4 },
  { id: 'dg_consanguinity', label: '鲜血连结', description: '进击：获取2张鲜血宝石。', minTurn: 4, maxTurn: 5, requireTribe: 'QUILBOAR' },
  { id: 'dg_fresh_perspective', label: '刷新眼界', description: '亡语：获得2次免费的刷新。', minTurn: 4, maxTurn: 5 },
  { id: 'dg_replication', label: '不断复制', description: '每2个回合，在回合结束时，获取一张本随从的原始版复制。', minTurn: 4, maxTurn: 6 },
  { id: 'dg_battle_scars', label: '战争之痕', description: '在本局对战中，你每触发过一次战吼，便拥有+2/+2（7回合起+3/+3）。', minTurn: 4 },
  { id: 'dg_deaths_embrace', label: '死亡之拥', description: '在本局对战中，你每触发过一次亡语，便拥有+1/+1（7回合起+2/+2）。', minTurn: 4 },
  { id: 'dg_spell_siphon', label: '法术虹吸', description: '在本局对战中，你每施放过一个酒馆法术，便拥有+2/+2（7回合起+3/+3）。', minTurn: 4 },
  { id: 'dg_gilding', label: '镀金随从', description: '本随从为金色，但不会获得三连奖励。', minTurn: 4, maxTurn: 8, rare: true },
  { id: 'dg_double_vision', label: '双重幻象', description: '获取一张本随从的额外复制。', minTurn: 5 },
  { id: 'dg_toreths_blessing', label: '托雷斯的祝福', description: '本随从的圣盾多承受2次伤害才会破灭。', minTurn: 5, requireKeyword: 'DIVINE_SHIELD' },
  { id: 'dg_amalgamation', label: '融合怪', description: '拥有全部随从类型。', minTurn: 5, requireNoTribe: true },
  { id: 'dg_polarization', label: '磁性极化', description: '在你的回合结束时，为本随从磁力吸附一个随机机械。', minTurn: 5, maxTurn: 8, requireTribe: 'MECHANICAL' },
  { id: 'dg_mystic_essence', label: '秘法精华', description: '亡语：随机获取一张酒馆法术牌。', minTurn: 5, maxTurn: 8 },
  { id: 'dg_tarecgosa', label: '泰蕾苟萨的祝福', description: '可永久保留战斗阶段获得的属性值和额外关键词。', minTurn: 6, requireTribe: 'DRAGON' },
  { id: 'dg_dexterity', label: '敏捷灵动', description: '每当你使用一张牌，获得+2/+2（8回合起+4/+4）。', minTurn: 6, maxTurn: 9, requireAnyTribe: true },
  { id: 'dg_incubation', label: '正在孵化', description: '+2/+2。2回合后，本随从的属性值翻倍。', minTurn: 6, maxTurn: 8, requireAnyTribe: true },
  { id: 'dg_echoing_voice', label: '吼声回荡', description: '在你的回合结束时，触发本随从的战吼。', minTurn: 6, requireMechanic: 'BATTLECRY' },
  { id: 'dg_offensive_sacrifice', label: '进攻献祭', description: '亡语：使另一个友方随从获得本随从的攻击力。', minTurn: 6, maxTurn: 9, requireAnyTribe: true },
  { id: 'dg_defensive_sacrifice', label: '防御献祭', description: '亡语：使另一个友方随从获得本随从的生命值上限。', minTurn: 6, maxTurn: 9, requireAnyTribe: true },
  { id: 'dg_transcendence', label: '超凡脱俗', description: '战斗开始时：本随从的属性值变为三倍。', minTurn: 7, requireNoTribe: true },
  { id: 'dg_admiration', label: '倾心于左', description: '战斗开始时：获得本随从左边的随从的属性值。', minTurn: 7 },
  { id: 'dg_toxicity', label: '暴烈毒性', description: '烈毒。', minTurn: 7, requireTribe: 'MURLOC', banKeyword: 'VENOMOUS' },
  { id: 'dg_charisma', label: '魅力感召', description: '进击：随机获取一张你的多数随从类型的随从牌。', minTurn: 7, banKeyword: 'TAUNT' },
  { id: 'dg_resistance', label: '顽强抗性', description: '战斗开始时：本随从的生命值翻倍。', minTurn: 7, maxTurn: 10, requireAnyTribe: true, banTribes: ['BEAST', 'UNDEAD'] },
  { id: 'dg_hostility', label: '敌意难息', description: '战斗开始时：本随从的攻击力翻倍。', minTurn: 7, maxTurn: 10, requireAnyTribe: true },
  { id: 'dg_golemancy', label: '魔像秘术', description: '亡语：召唤一个具有本随从属性值的魔像。', minTurn: 9, maxTurn: 10, requireAnyTribe: true },
  { id: 'dg_persisting_horror', label: '回荡恐怖', description: '复生，且复生时会具有所有属性值和额外关键词。', minTurn: 10, rare: true, requireAnyTribe: true },
  { id: 'dg_titanic_strength', label: '泰坦之力', description: '+1000攻击力。', minTurn: 11, rare: true, banTribes: ['DRAGON'] },
  { id: 'dg_invulnerability', label: '无懈可击', description: '攻击时免疫。', minTurn: 12, rare: true, requireAnyTribe: true, banKeyword: 'TAUNT' },
];

export interface DarkmoonPrizeOption {
  id: string;
  label: string;
  description: string;
  kind?: 'SPELL' | 'MINION';
}

export const DARKMOON_PRIZE_T1_OPTIONS: DarkmoonPrizeOption[] = [
  { id: 'BGS_Treasures_001', label: '压袋零钱', description: '获取2张酒馆币。' },
  { id: 'BGS_Treasures_004', label: '抽卡赠礼', description: '发现一个等级1的随从。' },
  { id: 'BGS_Treasures_013', label: '珍藏好酒', description: '使酒馆中的随从在本局对战中获得+1/+1。' },
  { id: 'BGS_Treasures_029', label: '摇起来吧', description: '在本局对战的剩余时间内，在每个回合开始时获得1次免费的刷新。' },
  { id: 'BGS_Treasures_033', label: '物色新人', description: '在本局对战中，酒馆额外提供一个具有+2/+2的随从。' },
  { id: 'BGS_Treasures_040', label: '一串香蕉', description: '获取2张香蕉果盘。' },
  { id: 'BGS_Treasures_100', label: '摊开的秘典', description: '随机获取一张消耗为（2）或以上的酒馆法术牌。' },
  { id: 'BGS_Treasures_110', label: '化作结晶', description: '在本局对战中，你的酒馆法术使随从额外获得+1/+1。' },
];

export const DARKMOON_PRIZE_T2_OPTIONS: DarkmoonPrizeOption[] = [
  { id: 'BGS_Treasures_006', label: '酒馆异变', description: '将酒馆中的所有牌替换为高一级的牌。' },
  { id: 'BGS_Treasures_009', label: '格鲁尔的威力', description: '使一个友方随从获得“在你的回合结束时，获得+4/+4。”' },
  { id: 'BGS_Treasures_010', label: '时光飞贼', description: '从你上一个对手的战队中发现一个随从。' },
  { id: 'BGS_Treasures_012', label: '免费酬宾', description: '发现一张你当前等级的随从牌。' },
  { id: 'BGS_Treasures_014', label: '无穷铸币', description: '获得1枚铸币。在回合结束时，将本牌移回你的手牌。' },
  { id: 'BGS_Treasures_018', label: '笼中之鼠', description: '使一个随从获得+2攻击力，然后使其攻击力翻倍。' },
  { id: 'BGS_Treasures_026', label: '护馆保镖', description: '使一个友方随从获得嘲讽，然后使其生命值翻倍。' },
  { id: 'BGS_Treasures_030', label: '布莱恩的好戏', description: '在本回合中，你的战吼额外触发一次。' },
  { id: 'BGS_Treasures_101', label: '魔皇草花枝', description: '发现一张你当前等级的酒馆法术牌。' },
];

export const DARKMOON_PRIZE_T3_OPTIONS: DarkmoonPrizeOption[] = [
  { id: 'BGS_Treasures_011', label: '重新训练', description: '发现一个新的英雄技能。' },
  { id: 'BGS_Treasures_015', label: '圣光在售', description: '使一个友方随从获得+10攻击力和圣盾。' },
  { id: 'BGS_Treasures_019', label: '香蕉满手', description: '用香蕉果盘填满你的手牌。' },
  { id: 'BGS_Treasures_020', label: '顶级优选', description: '发现一个高一级的随从（最高等级7）。' },
  { id: 'BGS_Treasures_034', label: '回头客', description: '将一个非金色友方随从移回你的手牌，并使其获得+6/+6。' },
  { id: 'BGS_Treasures_037', label: '金光闪闪', description: '随机使酒馆中的一个随从变为金色。' },
  { id: 'BGS_Treasures_039', label: '夺心护目镜', description: '偷取酒馆中的所有卡牌，然后刷新酒馆。' },
  { id: 'BGS_Treasures_104', label: '底价销售', description: '在本回合中，酒馆法术消耗的铸币减少（1）枚。' },
];

export const DARKMOON_PRIZE_T4_OPTIONS: DarkmoonPrizeOption[] = [
  { id: 'BGS_Treasures_016', label: '提高身价', description: '使一个友方随从变为金色，并将其移回你的手牌。' },
  { id: 'BGS_Treasures_022', label: '亲友折扣', description: '在本局对战中，酒馆中随从的铸币消耗为（2）枚。' },
  { id: 'BGS_Treasures_023', label: '酒水免单', description: '获得5次免费的刷新。在每个回合开始时，再获得5次。' },
  { id: 'BGS_Treasures_025', label: '再来一轮', description: '获得12枚铸币。' },
  { id: 'BGS_Treasures_028', label: '爱宠福利', description: '使一个友方随从获得圣盾，风怒以及+15/+15。' },
  { id: 'BGS_Treasures_032', label: '超级赢家', description: '从之前每个等级的奖励选项中发现一个暗月奖品。' },
  { id: 'BGS_Treasures_106', label: '精美金杯', description: '用随机的酒馆法术填满你的手牌。' },
  { id: 'BG33_300', label: '全视长者', description: '战斗开始时：获得你最左边随从的攻击力和你最右边随从的生命值。', kind: 'MINION' },
];

// Official Solo Trinket pools live in ./trinkets.ts (extracted from official Hearthstone DBF).

const BATTLECRY_CHOOSE_ONE_ALLOWED_GIFTS = new Set<string>([
  'dg_double_vision',
  'dg_replication',
  'dg_gilding',
  'dg_echoing_voice',
]);

const DEATHRATTLE_BANNED_STAT_GIFTS = new Set<string>([
  'dg_fortitude',
  'dg_toughened_shield',
  'dg_steady_growth',
  'dg_battle_scars',
  'dg_spell_siphon',
  'dg_dexterity',
  'dg_incubation',
  'dg_titanic_strength',
]);

export interface DarkGiftFilterContext {
  turn?: number;
  catalog?: ActiveCatalog;
  registry?: CardScriptRegistry;
  player?: PlayerState;
  activeTribes?: readonly string[];
  /** Lowest techLevel among all simultaneously offered Discover options (for Gilding rule) */
  lowestOfferedTier?: number;
}

interface MinionDarkGiftProfile {
  races: string[];
  hasAnyTribe: boolean;
  techLevel: number;
  isBattlecry: boolean;
  isDeathrattle: boolean;
  isChooseOne: boolean;
  isAvenge: boolean;
  isEndOfTurn: boolean;
  isActivate: boolean;
  isRally: boolean;
  hasDivineShield: boolean;
  hasTaunt: boolean;
  hasVenomousOrPoisonous: boolean;
}

function getMinionDarkGiftProfile(
  cardId: string,
  catalog?: ActiveCatalog,
  registry?: CardScriptRegistry,
  minion?: MinionInstance,
): MinionDarkGiftProfile | null {
  if (!catalog) return null;
  const def = catalog.minionById[cardId] ?? catalog.timewarpedMinionById[cardId] ?? catalog.tier7ById[cardId] ?? catalog.tokenById[cardId];
  const sc = registry?.minions[cardId];
  const rawRaces = minion ? getMinionRaces(minion, catalog) : (def?.races ?? []);
  const races = rawRaces.filter((r) => r !== 'NEUTRAL' && r !== 'INVALID');
  const mechs = def?.mechanics ?? [];
  const text = def?.text ?? '';
  const kws = new Set<string>([
    ...(minion ? [...minion.baseKeywords, ...minion.tempKeywordsUntilNextTurn] : []),
    ...mechs,
  ]);
  return {
    races,
    hasAnyTribe: races.length > 0,
    techLevel: minion?.techLevelOverride ?? def?.techLevel ?? 1,
    isBattlecry: mechs.includes('BATTLECRY') || Boolean(sc?.onBattlecry) || text.includes('战吼：'),
    isDeathrattle: mechs.includes('DEATHRATTLE') || Boolean(sc?.onDeathrattle) || text.includes('亡语：'),
    isChooseOne: mechs.includes('CHOOSE_ONE') || text.includes('抉择：'),
    isAvenge: sc?.avengeThreshold !== undefined || text.includes('复仇（'),
    isEndOfTurn: Boolean(sc?.onEndOfTurn) || text.includes('回合结束时'),
    isActivate: sc?.activateCost !== undefined || text.includes('发动（'),
    isRally: Boolean(sc?.isRally) || text.includes('进击：'),
    hasDivineShield: kws.has('DIVINE_SHIELD') || text.includes('圣盾'),
    hasTaunt: kws.has('TAUNT') || text.includes('嘲讽'),
    hasVenomousOrPoisonous: kws.has('VENOMOUS') || kws.has('POISONOUS') || text.includes('烈毒') || text.includes('剧毒'),
  };
}

export function getDarkGiftDynamicDesc(g: DarkGiftDef, turn: number): string {
  const t = Math.max(3, turn);
  if (g.id === 'dg_steady_growth') {
    const a = t <= 3 ? 1 : t === 4 ? 2 : t === 5 ? 3 : 4;
    const h = t <= 4 ? 2 : t === 5 ? 3 : 4;
    return `在你的回合结束时，获得+${a}/+${h}。`;
  }
  if (g.id === 'dg_battle_scars') {
    const per = t >= 7 ? 3 : 2;
    return `在本局对战中，你每触发过一次战吼，便拥有+${per}/+${per}。`;
  }
  if (g.id === 'dg_deaths_embrace') {
    const per = t >= 7 ? 2 : 1;
    return `在本局对战中，你每触发过一次亡语，便拥有+${per}/+${per}。`;
  }
  if (g.id === 'dg_spell_siphon') {
    const per = t >= 7 ? 3 : 2;
    return `在本局对战中，你每施放过一个酒馆法术，便拥有+${per}/+${per}。`;
  }
  if (g.id === 'dg_dexterity') {
    const step = t >= 8 ? 4 : 2;
    return `每当你使用一张牌，获得+${step}/+${step}。`;
  }
  return g.description;
}

export function filterDarkGiftsForContext(
  ctxOrTurn?: number | DarkGiftFilterContext,
  minionOrCardId?: MinionInstance | string,
  catalogArg?: ActiveCatalog,
): DarkGiftDef[] {
  const fctx: DarkGiftFilterContext =
    typeof ctxOrTurn === 'number' || ctxOrTurn === undefined
      ? { turn: ctxOrTurn, catalog: catalogArg }
      : ctxOrTurn;
  const effectiveTurn = Math.max(3, fctx.turn ?? 3);
  const catalog = fctx.catalog ?? catalogArg;
  const minionObj = typeof minionOrCardId === 'object' ? minionOrCardId : undefined;
  const cardId = typeof minionOrCardId === 'string' ? minionOrCardId : minionObj?.cardId;
  const profile = cardId ? getMinionDarkGiftProfile(cardId, catalog, fctx.registry, minionObj) : null;
  const activeTribes = fctx.activeTribes ?? [];
  const player = fctx.player;

  let pool = DARK_GIFT_OPTIONS.filter((g) => {
    // 1) Official Turn Windows
    if (effectiveTurn < g.minTurn) return false;
    if (g.maxTurn !== undefined && effectiveTurn > g.maxTurn) return false;

    // 2) Lobby & Player-level Official Rules
    if (g.id === 'dg_toughened_shield' && (activeTribes.includes('QUILBOAR') || activeTribes.includes('NAGA'))) {
      return false;
    }
    if (g.id === 'dg_polarization' && player && player.tavernTier < 3) {
      return false;
    }
    if (player) {
      if (g.id === 'dg_battle_scars' && Number(player.persistentData.totalBattlecriesTriggered ?? 0) <= 0) return false;
      if (g.id === 'dg_deaths_embrace' && Number(player.persistentData.totalDeathrattlesTriggered ?? 0) <= 0) return false;
      if (g.id === 'dg_spell_siphon' && Number(player.persistentData.totalTavernSpellsCast ?? 0) <= 0) return false;
    }

    // 3) Per-Minion Official Blizzard Eligibility Rules
    if (profile) {
      // Battlecry or Choose One minions can ONLY be offered Double Vision, Replication, Gilding, Echoing Voice
      if (profile.isBattlecry || profile.isChooseOne) {
        if (!BATTLECRY_CHOOSE_ONE_ALLOWED_GIFTS.has(g.id)) return false;
      }
      // Deathrattle minions cannot be offered stat-giving gifts except Sharpened Sword & Death's Embrace
      if (profile.isDeathrattle && DEATHRATTLE_BANNED_STAT_GIFTS.has(g.id)) {
        return false;
      }
      if (g.requireAnyTribe && !profile.hasAnyTribe) return false;
      if (g.requireNoTribe && profile.hasAnyTribe) return false;
      if (g.requireTribe && !profile.races.includes(g.requireTribe) && !profile.races.includes('ALL')) return false;
      if (g.banTribes && g.banTribes.some((bt) => profile.races.includes(bt))) return false;
      if (g.requireMechanic === 'DEATHRATTLE' && !profile.isDeathrattle) return false;
      if (g.requireMechanic === 'BATTLECRY' && !profile.isBattlecry) return false;
      if (g.requireKeyword === 'DIVINE_SHIELD' && !profile.hasDivineShield) return false;
      if (g.banKeyword === 'TAUNT' && profile.hasTaunt) return false;
      if (g.banKeyword === 'VENOMOUS' && profile.hasVenomousOrPoisonous) return false;

      // Exact official Blizzard per-gift rules
      if (g.id === 'dg_time_turning' && !profile.isEndOfTurn) return false;
      if (g.id === 'dg_furtiveness' && !profile.isAvenge) return false;
      if (g.id === 'dg_sharpened_sword' && profile.isAvenge) return false;
      if (g.id === 'dg_charisma' && (profile.hasTaunt || profile.isAvenge)) return false;
      if (g.id === 'dg_hostility' && profile.isAvenge) return false;
      if (g.id === 'dg_gilding') {
        if (profile.isActivate) return false;
        if (fctx.lowestOfferedTier !== undefined && profile.techLevel > fctx.lowestOfferedTier) return false;
      }
    }
    return true;
  });

  if (pool.length === 0) {
    // Graceful fallback if an edge-case minion/turn combo has 0 exact matches (e.g. Battlecry minion on Turn 3)
    if (profile && (profile.isBattlecry || profile.isChooseOne)) {
      pool = DARK_GIFT_OPTIONS.filter((g) => BATTLECRY_CHOOSE_ONE_ALLOWED_GIFTS.has(g.id));
    } else {
      pool = DARK_GIFT_OPTIONS.filter(
        (g) =>
          !g.requireTribe &&
          !g.requireNoTribe &&
          !g.requireMechanic &&
          !g.requireKeyword &&
          g.id !== 'dg_time_turning' &&
          g.id !== 'dg_furtiveness',
      );
    }
  }
  return pool;
}

function pickWeightedDarkGift(
  rng: GameState['rng'],
  candidates: DarkGiftDef[],
  profile: MinionDarkGiftProfile | null,
): DarkGiftDef {
  let total = 0;
  const weights = candidates.map((g) => {
    let w = g.rare ? 0.35 : 1.0;
    // Official rule: Harpy's Talons is offered more often on Rally minions
    if (g.id === 'dg_harpys_talons' && profile?.isRally) w *= 2.2;
    total += w;
    return w;
  });
  const scaled = Math.max(1, Math.round(total * 1000));
  let roll = nextInt(rng, 0, scaled - 1) / 1000;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

/**
 * Pre-rolls a distinct, official-rules-compliant Dark Gift for EACH Discover option individually,
 * matching that specific minion's tribe, keywords, Battlecry/Deathrattle/Avenge/EndOfTurn traits,
 * and the current turn window.
 */
export function attachDarkGiftsToOptions(
  rng: GameState['rng'],
  options: ChoiceOption[],
  turnOrCtx?: number | DarkGiftFilterContext,
): ChoiceOption[] {
  if (options.length === 0) return options;
  const baseCtx: DarkGiftFilterContext =
    typeof turnOrCtx === 'number' || turnOrCtx === undefined ? { turn: turnOrCtx } : { ...turnOrCtx };
  const effectiveTurn = Math.max(3, baseCtx.turn ?? 3);
  const tiers = options
    .map((o) => o.techLevel ?? (o.cardId ? baseCtx.catalog?.minionById[o.cardId]?.techLevel : undefined) ?? 99)
    .filter((t) => t < 99);
  const lowestOfferedTier = tiers.length > 0 ? Math.min(...tiers) : undefined;
  const usedGiftIds = new Set<string>();

  return options.map((opt) => {
    const optCtx: DarkGiftFilterContext = { ...baseCtx, turn: effectiveTurn, lowestOfferedTier };
    const eligible = filterDarkGiftsForContext(optCtx, opt.cardId);
    const unused = eligible.filter((g) => !usedGiftIds.has(g.id));
    const pool = unused.length > 0 ? unused : eligible;
    const profile = opt.cardId ? getMinionDarkGiftProfile(opt.cardId, baseCtx.catalog, baseCtx.registry) : null;
    const g = pickWeightedDarkGift(rng, pool, profile);
    usedGiftIds.add(g.id);
    const dynDesc = getDarkGiftDynamicDesc(g, effectiveTurn);
    return {
      ...opt,
      sublabel: `黑暗之赐：${g.label}`,
      customPayload: {
        ...(opt.customPayload ?? {}),
        darkGiftId: g.id,
        darkGiftLabel: `黑暗之赐：${g.label}`,
        darkGiftDesc: dynDesc,
      },
    };
  });
}

export function applyDarkGiftToMinion(ctx: RecruitContext, minion: MinionInstance, giftId?: string): string {
  const turn = ctx.state.turn;
  const eligible = filterDarkGiftsForContext(
    { turn, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
    minion,
  );
  const picked = giftId
    ? DARK_GIFT_OPTIONS.find((g) => g.id === giftId) ?? pickRandom(ctx.rng, eligible)!
    : pickRandom(ctx.rng, eligible)!;

  minion.customData.darkGiftId = picked.id;
  minion.customData.darkGiftLabel = picked.label;
  minion.customData.darkGiftDesc = picked.description;

  switch (picked.id) {
    case 'dg_fortitude':
      addPermBuff(ctx, minion, 4, 4, '黑暗之赐·坚韧刚毅');
      break;
    case 'dg_harpys_talons':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐·鹰身人之爪', ['DIVINE_SHIELD', 'WINDFURY']);
      break;
    case 'dg_jaws_of_death':
      minion.customData.dgJawsOfDeath = true;
      break;
    case 'dg_affinity':
      minion.customData.dgAffinity = 1;
      break;
    case 'dg_sharpened_sword':
      minion.customData.dgCardAtk = Number(minion.customData.dgCardAtk ?? 0) + 2;
      break;
    case 'dg_toughened_shield':
      minion.customData.dgCardHp = Number(minion.customData.dgCardHp ?? 0) + 2;
      break;
    case 'dg_steady_growth': {
      const a = turn <= 3 ? 1 : turn === 4 ? 2 : turn === 5 ? 3 : 4;
      const h = turn <= 4 ? 2 : turn === 5 ? 3 : 4;
      minion.customData.dgEotAtk = Number(minion.customData.dgEotAtk ?? 0) + a;
      minion.customData.dgEotHp = Number(minion.customData.dgEotHp ?? 0) + h;
      break;
    }
    case 'dg_time_turning':
      minion.customData.dgTimeTurning = true;
      break;
    case 'dg_furtiveness':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐·隐秘鬼祟', ['STEALTH']);
      break;
    case 'dg_consanguinity':
      minion.customData.dgConsanguinity = true;
      break;
    case 'dg_fresh_perspective':
      minion.customData.dgFreshPerspective = true;
      break;
    case 'dg_replication':
      minion.customData.dgReplication = 1;
      break;
    case 'dg_battle_scars': {
      const per = turn >= 7 ? 3 : 2;
      const cnt = Math.max(1, Number(ctx.player.persistentData.totalBattlecriesTriggered ?? 0));
      addPermBuff(ctx, minion, per * cnt, per * cnt, '黑暗之赐·战争之痕');
      break;
    }
    case 'dg_deaths_embrace': {
      const per = turn >= 7 ? 2 : 1;
      const cnt = Math.max(1, Number(ctx.player.persistentData.totalDeathrattlesTriggered ?? 0));
      addPermBuff(ctx, minion, per * cnt, per * cnt, '黑暗之赐·死亡之拥');
      break;
    }
    case 'dg_spell_siphon': {
      const per = turn >= 7 ? 3 : 2;
      const cnt = Math.max(1, Number(ctx.player.persistentData.totalTavernSpellsCast ?? 0));
      addPermBuff(ctx, minion, per * cnt, per * cnt, '黑暗之赐·法术虹吸');
      break;
    }
    case 'dg_gilding':
      if (!minion.isGolden) {
        minion.isGolden = true;
        minion.baseAttack *= 2;
        minion.baseHealth *= 2;
        minion.grantsTripleReward = false;
      }
      break;
    case 'dg_double_vision':
      ctx.addMinionToHand(ctx.player, minion.cardId, minion.isGolden, { checkTriple: !minion.isGolden, allowOverflow: true });
      break;
    case 'dg_toreths_blessing':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐·托雷斯的祝福', ['DIVINE_SHIELD']);
      minion.divineShieldLayers = Math.max(1, minion.divineShieldLayers ?? 1) + 2;
      break;
    case 'dg_amalgamation':
      minion.racesOverride = ['ALL'];
      break;
    case 'dg_polarization':
      minion.customData.dgPolarization = true;
      break;
    case 'dg_mystic_essence':
      minion.customData.dgMysticEssence = true;
      break;
    case 'dg_tarecgosa':
      minion.customData.dgKeepCombatBuffs = true;
      break;
    case 'dg_dexterity': {
      const step = turn >= 8 ? 4 : 2;
      minion.customData.dgCardAtk = Number(minion.customData.dgCardAtk ?? 0) + step;
      minion.customData.dgCardHp = Number(minion.customData.dgCardHp ?? 0) + step;
      break;
    }
    case 'dg_incubation':
      addPermBuff(ctx, minion, 2, 2, '黑暗之赐·正在孵化');
      minion.customData.dgIncubationTurns = 2;
      break;
    case 'dg_echoing_voice':
      minion.customData.dgEchoingVoice = true;
      break;
    case 'dg_offensive_sacrifice':
      minion.customData.dgOffensiveSacrifice = true;
      break;
    case 'dg_defensive_sacrifice':
      minion.customData.dgDefensiveSacrifice = true;
      break;
    case 'dg_transcendence':
      minion.customData.dgTranscendence = true;
      break;
    case 'dg_admiration':
      minion.customData.dgAdmiration = true;
      break;
    case 'dg_toxicity':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐·暴烈毒性', ['VENOMOUS']);
      break;
    case 'dg_charisma':
      minion.customData.dgCharisma = true;
      break;
    case 'dg_resistance':
      minion.customData.dgResistance = true;
      break;
    case 'dg_hostility':
      minion.customData.dgHostility = true;
      break;
    case 'dg_golemancy':
      minion.customData.dgGolemancy = true;
      break;
    case 'dg_persisting_horror':
      addPermBuff(ctx, minion, 0, 0, '黑暗之赐·回荡恐怖', ['REBORN']);
      minion.rebornFullHealth = true;
      break;
    case 'dg_titanic_strength':
      addPermBuff(ctx, minion, 1000, 0, '黑暗之赐·泰坦之力');
      break;
    case 'dg_invulnerability':
      minion.customData.dgImmuneAttacking = true;
      break;
  }
  return `黑暗之赐：${picked.label}`;
}

/** Patch 37.2.2: Timewarped Future Fighter (BG37_Giant_402) is banned if player has any of these 9 Hero Powers */
export const FUTURE_FIGHTER_BANNED_HP_IDS = new Set<string>([
  'BG26_HERO_104p', // 摇滚教父沃恩 (Voone)
  'TB_BaconShop_HP_046', // 雷诺·杰克逊 (Reno)
  'BG31_HERO_005p', // 克隆大师泽里克 (Zerek)
  'BG23_HERO_306p', // 希尔瓦娜斯·风行者 (Sylvanas)
  'TB_BaconShop_HP_008', // 贸易亲王加里维克斯 (Gallywix)
  'TB_BaconShop_HP_054', // 米尔豪斯·法力风暴 (Millhouse)
  'TB_BaconShop_HP_056', // 菌菇术士弗洛格尔 (Flurgl)
  'TB_BaconShop_HP_066', // 凯尔萨斯·逐日者 (Kael'thas)
  'TB_BaconShop_HP_014', // 辛达苟萨 (Sindragosa)
]);

export function isTimewarpedCardLegalForLobby(
  card: TimewarpedCardDef,
  activeTribes: string[],
  hasSecondHeroPower = false,
  currentHeroPowerId?: string | null,
  secondHeroPowerId?: string | null,
  turn?: number,
  player?: PlayerState,
): boolean {
  const tribeSet = new Set(activeTribes);
  // 37.2.1 hotfix: Power of Sylvanas is banned in Aberration lobbies
  if (card.id === 'BG34_HeroPowerSpell_017' && tribeSet.has('ABERRATION')) {
    return false;
  }
  // 37.2.2 hotfix: Timewarped Future Fighter is banned for Voone, Reno, Zerek, Sylvanas, Gallywix, Millhouse, Flurgl, Kael'thas, Sindragosa
  if (card.id === 'BG37_Giant_402') {
    if (currentHeroPowerId && FUTURE_FIGHTER_BANNED_HP_IDS.has(currentHeroPowerId)) return false;
    if (secondHeroPowerId && FUTURE_FIGHTER_BANNED_HP_IDS.has(secondHeroPowerId)) return false;
  }
  if (card.kind === 'HERO_POWER_SPELL') {
    if (hasSecondHeroPower) return false;
    // 37.2.2 hotfix: Cannot offer a 2nd Hero Power (including Double Time BG34_HERO_002p) if already equipped
    if (currentHeroPowerId && card.secondHeroPowerId === currentHeroPowerId) return false;
    if (secondHeroPowerId && card.secondHeroPowerId === secondHeroPowerId) return false;
    const baseHeroId = card.secondHeroPowerId ? SECOND_HP_TO_HERO_ID[card.secondHeroPowerId] : undefined;
    if (baseHeroId && !isHeroLegalForLobby(baseHeroId, activeTribes)) return false;
    if (baseHeroId && turn !== undefined && HERO_TRIGGER_TURN_DEADLINE[baseHeroId] !== undefined && turn >= HERO_TRIGGER_TURN_DEADLINE[baseHeroId]) {
      return false;
    }
    if (card.secondHeroPowerId === 'BG34_HERO_002p' && player?.persistentData.denathriusRewardId === 'BG24_Reward_350') {
      return false;
    }
    if (card.secondHeroPowerId === 'BG32_HERO_002p' && player?.majorTrinketId) {
      return false;
    }
  }
  if (card.assocRaces.length > 0 && !card.assocRaces.some((r) => tribeSet.has(r))) {
    return false;
  }
  if (card.races.length > 0 && !card.races.includes('ALL') && !card.races.some((r) => tribeSet.has(r))) {
    return false;
  }
  return true;
}

export function getFavoredTribesForTimewarp(
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
): string[] {
  const counts: Record<string, number> = {};
  for (const m of player.board) {
    for (const r of getMinionRaces(m, catalog)) {
      if (r !== 'NEUTRAL' && r !== 'ALL') {
        counts[r] = (counts[r] ?? 0) + 1;
      }
    }
  }
  const threshold = tier === 'MAJOR' ? 3 : 2;
  let favored = Object.entries(counts)
    .filter(([, n]) => n >= threshold)
    .map(([r]) => r);
  if (favored.length === 0 && tier === 'MAJOR') {
    favored = Object.entries(counts)
      .filter(([, n]) => n >= 2)
      .map(([r]) => r);
  }
  return favored;
}

/** Per-card appearance weight multipliers in Timewarped Tavern offers */
export const TIMEWARPED_OFFER_WEIGHTS: Record<string, number> = {
  BG34_Giant_604: 3.5, // 时空扭曲小费酒客（发动1：铸币上限+1）— 调高出现比重
  BG37_Giant_882: 0.2, // 时空扭曲位面望远镜 — 调低出现比重
};

export function isNeutralTimewarpedCard(card: TimewarpedCardDef): boolean {
  const noTribeRace = card.races.length === 0 || card.races.includes('ALL');
  const noAssocRace = card.assocRaces.length === 0;
  return noTribeRace && noAssocRace;
}

function matchesFavored(card: TimewarpedCardDef, favoredSet: Set<string>): boolean {
  if (favoredSet.size === 0) return false;
  if (card.races.includes('ALL')) return true;
  if (card.races.some((r) => favoredSet.has(r))) return true;
  if (card.assocRaces.some((r) => favoredSet.has(r))) return true;
  return false;
}

function pickWeightedTimewarpCard(rng: GameState['rng'], candidates: TimewarpedCardDef[]): TimewarpedCardDef | null {
  if (candidates.length === 0) return null;
  let total = 0;
  const weights = candidates.map((c) => {
    const w = TIMEWARPED_OFFER_WEIGHTS[c.id] ?? 1;
    total += w;
    return w;
  });
  const scaled = Math.max(1, Math.round(total * 1000));
  let roll = nextInt(rng, 0, scaled - 1) / 1000;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

export function openTimewarpSession(
  state: GameState,
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
): void {
  const baseChronum = 2;
  const bonus = Number(player.persistentData.bonusNextTimewarpChronum ?? 0);
  player.persistentData.bonusNextTimewarpChronum = 0;
  const chronum = baseChronum + bonus;

  const hasSecondHP = !!player.secondHeroPowerId;
  const currentHpId = catalog.heroById[getEffectiveHeroId(player)]?.heroPowerId;
  const sourcePool = tier === 'MINOR' ? catalog.timewarpedMinor : catalog.timewarpedMajor;
  const hasAnyTribalMinion = player.board.some((m) =>
    getMinionRaces(m, catalog).some((r) => r !== 'INVALID' && r !== 'NEUTRAL'),
  );
  const legalPool = sourcePool.filter((c) => {
    if (!isTimewarpedCardLegalForLobby(c, state.activeTribes, hasSecondHP, currentHpId, player.secondHeroPowerId, state.turn, player)) return false;
    // Official rule: Planar Telescope requires at least 1 minion with a type on board
    if (c.id === 'BG37_Giant_882' && !hasAnyTribalMinion) return false;
    return true;
  });

  const favoredTribes = getFavoredTribesForTimewarp(player, tier, catalog);
  const favoredSet = new Set(favoredTribes);

  const pickFrom = (pool: TimewarpedCardDef[], exclude: Set<string>): TimewarpedCardDef | null => {
    const avail = pool.filter((c) => !exclude.has(c.id));
    if (avail.length === 0) return null;
    const neutrals = avail.filter((c) => isNeutralTimewarpedCard(c));
    // 随从种族数量不够时不出种族时空牌，优先给中立时空牌
    if (favoredSet.size === 0) {
      return pickWeightedTimewarpCard(state.rng, neutrals.length > 0 ? neutrals : avail);
    }
    const fav = avail.filter((c) => matchesFavored(c, favoredSet));
    if (fav.length > 0 && (neutrals.length === 0 || nextInt(state.rng, 0, 9) < 7)) {
      return pickWeightedTimewarpCard(state.rng, fav);
    }
    if (neutrals.length > 0) {
      return pickWeightedTimewarpCard(state.rng, neutrals);
    }
    return pickWeightedTimewarpCard(state.rng, avail);
  };

  // Official rules: EXACTLY 5 cards = 3 MINIONS + 2 NON-MINIONS, 3 cost=1 + 2 cost>=2
  // Minor ALWAYS includes 1 Second Hero Power spell if player doesn't have a 2nd HP yet.
  const selected: TimewarpedCardDef[] = [];
  const usedIds = new Set<string>();
  const legalMinions = legalPool.filter((c) => c.kind === 'MINION');
  const legalSpells = legalPool.filter((c) => c.kind === 'SPELL');
  const legalHPs = legalPool.filter((c) => c.kind === 'HERO_POWER_SPELL');

  let needCost1 = 3;
  let needCost2Plus = 2;

  // Step 1: guarantee 1 Second Hero Power in Minor if missing
  if (tier === 'MINOR' && !hasSecondHP && legalHPs.length > 0) {
    const hpPick = pickFrom(legalHPs, usedIds);
    if (hpPick) {
      selected.push(hpPick);
      usedIds.add(hpPick.id);
      if (hpPick.cost === 1) needCost1--;
      else needCost2Plus--;
    }
  }

  // Step 2: fill non-minions up to 2 total
  while (selected.filter((c) => c.kind !== 'MINION').length < 2) {
    const want2 = needCost2Plus > 0 && (needCost1 <= 0 || nextInt(state.rng, 0, 9) < 6);
    const preferred = legalSpells.filter((c) => (want2 ? c.cost >= 2 : c.cost === 1));
    const pick =
      pickFrom(preferred, usedIds) ??
      pickFrom(legalSpells, usedIds) ??
      pickFrom(legalHPs, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
    if (pick.cost === 1) needCost1 = Math.max(0, needCost1 - 1);
    else needCost2Plus = Math.max(0, needCost2Plus - 1);
  }

  // Step 3: fill minions up to 3 total respecting remaining 1c / 2+c quotas
  while (selected.filter((c) => c.kind === 'MINION').length < 3) {
    const want1 = needCost1 > 0;
    const preferred = legalMinions.filter((c) => (want1 ? c.cost === 1 : c.cost >= 2));
    const pick = pickFrom(preferred, usedIds) ?? pickFrom(legalMinions, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
    if (pick.cost === 1) needCost1 = Math.max(0, needCost1 - 1);
    else needCost2Plus = Math.max(0, needCost2Plus - 1);
  }

  // Fallback fill to 5 if somehow short
  while (selected.length < 5) {
    const pick = pickFrom(legalPool, usedIds);
    if (!pick) break;
    selected.push(pick);
    usedIds.add(pick.id);
  }

  const offers: TimewarpOffer[] = selected.map((c) => ({
    uid: makeUid(state, 'tw'),
    cardId: c.id,
    cost: c.cost,
    purchased: false,
  }));

  player.timewarpSession = {
    tier,
    chronum,
    maxChronum: chronum,
    offers,
    favoredTribes,
  };
}

export function closeTimewarpSession(player: PlayerState): ActionResult {
  player.timewarpSession = null;
  return { ok: true };
}

export function buyTimewarpOffer(
  state: GameState,
  player: PlayerState,
  targetIdOrOfferUid: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  opts?: { fromFullPool?: boolean },
): ActionResult {
  const session = player.timewarpSession;
  if (!session) return { ok: false, error: '当前不在时空扭曲酒馆中' };

  let cardDef: TimewarpedCardDef | undefined;
  let offerRef: TimewarpOffer | undefined;
  let cost = 1;

  if (opts?.fromFullPool) {
    if (!state.config.maxCapMode) {
      return { ok: false, error: '仅上限模式支持全池自选时空牌' };
    }
    cardDef = catalog.timewarpedById[targetIdOrOfferUid];
    if (!cardDef) return { ok: false, error: '未知的时空扭曲卡牌' };
    const expectedTier = session.tier;
    if (cardDef.timewarpTier !== expectedTier) {
      return { ok: false, error: '只能选择当前时空阶层的卡牌' };
    }
    const currentHpId = catalog.heroById[getEffectiveHeroId(player)]?.heroPowerId;
    if (!isTimewarpedCardLegalForLobby(cardDef, state.activeTribes, !!player.secondHeroPowerId, currentHpId, player.secondHeroPowerId)) {
      return { ok: false, error: '该卡牌在本局禁用、与当前英雄技能重复或不属于当前 5 种族' };
    }
    cost = cardDef.cost;
  } else {
    offerRef = session.offers.find((o) => o.uid === targetIdOrOfferUid);
    if (!offerRef) return { ok: false, error: '时空货架中未找到该卡牌' };
    if (offerRef.purchased) return { ok: false, error: '该卡牌已购买' };
    cardDef = catalog.timewarpedById[offerRef.cardId];
    if (!cardDef) return { ok: false, error: '未知的时空扭曲卡牌' };
    cost = offerRef.cost;
  }

  if (session.chronum < cost) {
    return { ok: false, error: `时光标记不足（需要 ${cost}，当前剩余 ${session.chronum}）` };
  }

  session.chronum -= cost;
  if (offerRef) offerRef.purchased = true;

  const ctx = buildRecruitContext(state, player, catalog, registry);

  if (cardDef.kind === 'HERO_POWER_SPELL') {
    const hpId = cardDef.secondHeroPowerId;
    if (hpId) {
      player.secondHeroPowerId = hpId;
      player.secondHeroPowerUsedThisTurn = false;
      player.secondHeroPowerUsesLeft = 1;
      player.secondHeroPowerCustomData = {};
      if (hpId === 'BG34_HERO_000p') {
        player.persistentData.murozondMajorTurn = 8;
      } else if (hpId === 'BG32_HERO_002p') {
        player.persistentData.buttonsTrinketTurn = 8;
      } else if (hpId === 'BG20_HERO_242p') {
        player.secondHeroPowerCustomData.levelsLeft = 20;
      } else if (hpId === 'TB_BaconShop_HP_102') {
        player.secondHeroPowerCustomData.wishesLeft = 3;
      } else if (hpId === 'BG34_HERO_002p') {
        // 双倍速生效：立即检查场上与手牌中已有的对子并合成金色随从！
        const candidateIds = new Set<string>();
        for (const m of player.board) {
          if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) candidateIds.add(m.cardId);
        }
        for (const h of player.hand) {
          if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) {
            candidateIds.add(h.cardId);
          }
        }
        for (const cid of candidateIds) {
          ctx.checkAndResolveTriple(player, cid);
        }
      }
      ctx.log(`⏳ 获得第二英雄技能：${cardDef.secondHeroPowerName ?? cardDef.name}`);
    }
  } else if (cardDef.kind === 'MINION') {
    const isEternusLocked =
      getEffectiveHeroId(player) === 'BG37_HERO_301' && state.turn === 1 && !player.heroPowerCustomData.eternusUnlocked;
    // Official rule: Timewarped purchases temporarily bypass the 10-card hand limit!
    ctx.addMinionToHand(player, cardDef.id, false, {
      checkTriple: true,
      allowOverflow: true,
      ...(isEternusLocked ? { lockedTurns: 99 } : {}),
    });
    ctx.log(`⏳ 时空购买随从：${cardDef.name}（-${cost} 时光标记${isEternusLocked ? '，已锁定至花费45铸币' : ''}）`);
  } else {
    const isEternusLocked =
      getEffectiveHeroId(player) === 'BG37_HERO_301' && state.turn === 1 && !player.heroPowerCustomData.eternusUnlocked;
    // Cast-on-purchase spells vs hand spells
    if (cardDef.id === 'BG34_Treasure_300') {
      player.persistentData.bonusNextTimewarpChronum =
        Number(player.persistentData.bonusNextTimewarpChronum ?? 0) + 1;
      ctx.log('⏳ 时空扭曲投资：下一次时空扭曲额外获得 1 枚时光标记！');
    } else if (cardDef.id === 'BG34_Treasure_934') {
      player.armor += 10;
      ctx.log('⏳ 时空扭曲护甲储备：获得 10 点护甲！');
    } else {
      ctx.addSpellToHand(
        player,
        cardDef.id,
        isEternusLocked ? { lockedTurns: 99 } : undefined,
        { allowOverflow: true },
      );
      ctx.log(`⏳ 时空购买法术：${cardDef.name}（-${cost} 时光标记${isEternusLocked ? '，已锁定至花费45铸币' : ''}）`);
    }
  }

  if (session.chronum <= 0) {
    player.timewarpSession = null;
  }

  return { ok: true };
}

export function runAiTimewarp(
  state: GameState,
  player: PlayerState,
  tier: 'MINOR' | 'MAJOR',
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  if (player.isHuman || player.eliminatedTurn !== null) return;
  openTimewarpSession(state, player, tier, catalog);
  const session = player.timewarpSession;
  if (!session) return;

  // Prefer higher-cost or minion offers
  const sorted = session.offers.slice().sort((a, b) => b.cost - a.cost);
  for (const off of sorted) {
    if (!player.timewarpSession) break;
    if (player.timewarpSession.chronum >= off.cost) {
      buyTimewarpOffer(state, player, off.uid, catalog, registry);
    }
  }
  player.timewarpSession = null;
}

export function enqueueMajorTrinketChoice(ctx: RecruitContext): void {
  enqueueTrinketChoice(ctx, 'GREATER', '藏品增生：选择一项大型饰品并购买', 'BG32_HERO_002p', 0);
}

export function enqueueDarkmoonPrizeChoice(ctx: RecruitContext, tier: 1 | 2 | 3 | 4): void {
  const pool =
    tier === 1
      ? DARKMOON_PRIZE_T1_OPTIONS
      : tier === 2
        ? DARKMOON_PRIZE_T2_OPTIONS
        : tier === 4
          ? DARKMOON_PRIZE_T4_OPTIONS
          : DARKMOON_PRIZE_T3_OPTIONS;
  const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
  ctx.enqueueChoice(ctx.player, {
    kind: 'DARKMOON_PRIZE',
    title: `发现一个等级 ${tier} 的暗月奖品`,
    options: picks.map((p) => ({
      id: p.id,
      kind: (p.kind ?? 'SPELL') as 'SPELL' | 'MINION',
      cardId: p.id,
      cost: 0,
      label: p.label,
      description: p.description,
    })),
    effectKey: `DARKMOON_PRIZE_T${tier}`,
  });
}

export function enqueueDarkmoonPrizeT3Choice(ctx: RecruitContext): void {
  enqueueDarkmoonPrizeChoice(ctx, 3);
}

export function enqueueDarkGiftChoice(ctx: RecruitContext, targetUid: string, title = '选择一项黑暗之赐'): void {
  const target = findOwnedMinionByUid(ctx.player, targetUid) ?? findAnyMinionByUid(ctx.player, targetUid);
  const pool = filterDarkGiftsForContext(
    {
      turn: ctx.state.turn,
      player: ctx.player,
      activeTribes: ctx.state.activeTribes,
      catalog: ctx.catalog,
      registry: ctx.registry,
    },
    target ?? undefined,
    ctx.catalog,
  );
  const picks = sampleWithoutReplacement(ctx.rng, pool, Math.min(3, pool.length));
  ctx.enqueueChoice(ctx.player, {
    kind: 'DARK_GIFT',
    title,
    options: picks.map((g) => ({
      id: g.id,
      kind: 'CUSTOM' as const,
      label: `黑暗之赐：${g.label}`,
      description: g.description,
    })),
    effectKey: 'DARK_GIFT_PICK',
    effectData: { targetUid },
  });
}

export function getSecondHeroPowerEffectiveCost(player: PlayerState, catalog: ActiveCatalog): number {
  const hpId = player.secondHeroPowerId;
  if (!hpId) return 0;
  const def = catalog.secondHeroPowerById[hpId];
  if (!def) return 0;
  if (hpId === 'TB_BaconShop_HP_047') {
    return def.cost + Number(player.secondHeroPowerCustomData?.useCount ?? 0);
  }
  return def.cost;
}

export function useSecondHeroPower(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  targetUid?: string,
): ActionResult {
  if (player.isHuman && player.timewarpSession) {
    return { ok: false, error: '请先完成时空扭曲酒馆选择' };
  }
  if (player.isHuman && player.pendingChoices.length > 0) {
    return { ok: false, error: '请先完成当前发现或抉择' };
  }
  const hpId = player.secondHeroPowerId;
  if (!hpId) return { ok: false, error: '没有第二英雄技能' };
  const def = catalog.secondHeroPowerById[hpId];
  if (!def) return { ok: false, error: '未知的第二英雄技能' };

  const passiveIds = new Set(['TB_BaconShop_HP_086', 'BG32_HERO_002p', 'BG34_HERO_002p', 'BG20_HERO_242p', 'BG34_HERO_000p']);
  if (passiveIds.has(hpId)) return { ok: false, error: '该第二英雄技能为被动效果' };

  if ((player.secondHeroPowerUsesLeft ?? 0) <= 0) {
    return { ok: false, error: '本回合已使用过第二英雄技能' };
  }
  const cd = player.secondHeroPowerCustomData ?? (player.secondHeroPowerCustomData = {});
  if (hpId === 'BG28_HERO_400p' && Number(cd.cooldown ?? 0) > 0) {
    return { ok: false, error: `冷却中，${cd.cooldown} 回合后可用` };
  }
  if (hpId === 'BG31_HERO_005p' && cd.usedOnce) {
    return { ok: false, error: '每局对战限一次（已使用）' };
  }
  if (hpId === 'TB_BaconShop_HP_102' && Number(cd.wishesLeft ?? 3) <= 0) {
    return { ok: false, error: '愿望已全部用尽' };
  }

  const cost = getSecondHeroPowerEffectiveCost(player, catalog);
  if (player.gold < cost) return { ok: false, error: '铸币不足' };

  const ctx = buildRecruitContext(state, player, catalog, registry);
  let ok = false;

  switch (hpId) {
    case 'TB_BaconShop_HP_047': { // 探险者领队: 发现当前等级随从，每次+1费
      const opts = buildDiscoverMinionOptions(state, catalog, player.tavernTier, 3, undefined, player.tavernTier);
      if (opts.length > 0) {
        ctx.enqueueChoice(player, {
          kind: 'DISCOVER_MINION',
          title: `探险者领队：发现一个等级 ${player.tavernTier} 的随从`,
          options: opts,
          effectKey: 'DISCOVER_MINION_KEEP',
        });
        cd.useCount = Number(cd.useCount ?? 0) + 1;
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_010': { // 圣光恩泽: 使一个随从获得圣盾
      const t = findAnyMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        ctx.addBonusKeywordToMinion(player, t, 'DIVINE_SHIELD', false, '圣光恩泽');
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_022': { // 奇诡尖啸: 触发一个友方随从的战吼（享铜须加成与卡雷苟斯联动）
      const t =
        (targetUid ? findMinionByUid(player, targetUid) : null) ??
        player.board.find((m) => !!registry.minions[m.cardId]?.onBattlecry);
      const sc = t ? registry.minions[t.cardId] : undefined;
      const bc = sc?.onBattlecry;
      if (t && bc) {
        let bcTarget: string | undefined;
        if (sc?.needsTarget && sc.needsTarget !== 'none') {
          const excludeSelf = sc.needsTarget.startsWith('other_') || sc.needsTarget.startsWith('any_other_');
          bcTarget =
            player.board.find((m) => (!excludeSelf || m.uid !== t.uid) && isValidTarget(player, sc.needsTarget, m.uid, catalog))?.uid ??
            player.shop.find((o) => o.kind === 'MINION' && o.minion && isValidTarget(player, sc.needsTarget, o.minion.uid, catalog))?.minion?.uid;
        }
        const mult = getBattlecryMultiplier(player.board, player);
        for (let i = 0; i < mult; i++) {
          bc(ctx, t, bcTarget);
          player.turnCounters.battlecriesTriggered += 1;
          player.persistentData.totalBattlecriesTriggered = Number(player.persistentData.totalBattlecriesTriggered ?? 0) + 1;
          for (const ally of player.board) {
            if (ally.cardId === 'BGS_041') {
              const g = ally.isGolden ? 6 : 3;
              for (const dr of player.board) {
                if (hasTribe(dr, 'DRAGON', catalog)) addPermBuff(ctx, dr, g, g, '卡雷苟斯');
              }
            }
          }
        }
        ok = true;
      }
      break;
    }
    case 'BG28_HERO_400p': { // 好运当投: 投6面骰获得铸币并进入冷却
      const roll = nextInt(state.rng, 1, 6);
      player.gold += roll;
      cd.cooldown = roll;
      ctx.log(`好运当投：掷出 ${roll} 点，获得 ${roll} 枚铸币（冷却 ${roll} 回合）`);
      ok = true;
      break;
    }
    case 'BG23_HERO_306p': { // 重拾灵魂: 发现上场战斗死亡随从的原始版复制
      const last = player.persistentData.lastDiedCardIdsJson;
      let ids: string[] = [];
      if (typeof last === 'string') {
        try { ids = JSON.parse(last); } catch { ids = []; }
      }
      const unique = [...new Set(ids)].filter((id) => !!(catalog.minionById[id] ?? catalog.timewarpedMinionById[id] ?? catalog.tier7ById[id]));
      if (unique.length > 0) {
        const picks = sampleWithoutReplacement(state.rng, unique, Math.min(3, unique.length));
        ctx.enqueueChoice(player, {
          kind: 'DISCOVER_MINION',
          title: '重拾灵魂：发现一个上场战斗阵亡的随从',
          options: picks.map((id, i) => {
            const d = catalog.minionById[id] ?? catalog.timewarpedMinionById[id] ?? catalog.tier7ById[id];
            return {
              id: `soul_${i}`,
              kind: 'MINION' as const,
              cardId: id,
              label: d?.name ?? id,
              description: d?.text ?? '',
              techLevel: d?.techLevel ?? 1,
              attack: d?.attack ?? 1,
              health: d?.health ?? 1,
            };
          }),
          effectKey: 'DISCOVER_MINION_RAW',
        });
        ok = true;
      }
      break;
    }
    case 'BG25_HERO_103p': { // 飞速复活: 标记一个友方随从战斗开始消灭并空位重召
      const t = findMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        player.heroPowerCustomData.teronTargetUid = t.uid;
        cd.targetUid = t.uid;
        t.customData.teronMarked = true;
        ctx.log('飞速复活：已标记随从，战斗开始时将消灭并于有空位时完整重召');
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_102': { // 三个愿望: 如果你有两个相同非金色可三连随从，找到第三个
      const counts: Record<string, number> = {};
      for (const m of player.board) {
        if (!m.isGolden && !NON_TRIPLABLE_CARD_IDS.has(m.cardId)) {
          counts[m.cardId] = (counts[m.cardId] ?? 0) + 1;
        }
      }
      for (const h of player.hand) {
        if (h.kind === 'MINION' && h.minion && !h.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(h.cardId)) {
          counts[h.cardId] = (counts[h.cardId] ?? 0) + 1;
        }
      }
      const pairId = Object.entries(counts).find(([, c]) => c >= 2)?.[0];
      if (pairId) {
        ctx.addMinionToHand(player, pairId, false, { checkTriple: true });
        cd.wishesLeft = Number(cd.wishesLeft ?? 3) - 1;
        ctx.log(`三个愿望：找到第三张复制（剩余 ${cd.wishesLeft} 个愿望）`);
        ok = true;
      }
      break;
    }
    case 'BG31_HERO_005p': { // 克隆展览: 限一次复制一个友方随从（完整保留身材/增益/关键字/变幻标记）
      if (player.board.length >= MAX_BOARD_SIZE) break;
      const t = findMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        const copy: MinionInstance = {
          ...t,
          uid: ctx.nextUid('zk'),
          baseKeywords: [...t.baseKeywords],
          tempKeywordsUntilNextTurn: [...(t.tempKeywordsUntilNextTurn ?? [])],
          permanentEnchantments: t.permanentEnchantments.map((e) => ({
            ...e,
            keywords: e.keywords ? [...e.keywords] : undefined,
          })),
          combatEnchantments: [],
          magneticAttachments: t.magneticAttachments?.map((a) => ({
            ...a,
            keywords: [...a.keywords],
            isMirroredCopy: true,
          })),
          customData: { ...t.customData },
          racesOverride: t.racesOverride ? [...t.racesOverride] : undefined,
          grantsTripleReward: false,
        };
        const tIdx = player.board.indexOf(t);
        player.board.splice(tIdx >= 0 ? tIdx + 1 : player.board.length, 0, copy);
        if (!copy.isGolden && !NON_TRIPLABLE_CARD_IDS.has(copy.cardId)) {
          ctx.checkAndResolveTriple(player, copy.cardId);
        }
        cd.usedOnce = true;
        ok = true;
      }
      break;
    }
    case 'TB_BaconShop_HP_024': { // 复生庇佑: 直到下回合获得复生
      const t = findAnyMinionByUid(player, targetUid) ?? player.board[0];
      if (t) {
        ctx.addBonusKeywordToMinion(player, t, 'REBORN', true, '复生庇佑');
        ok = true;
      }
      break;
    }
  }

  if (!ok) return { ok: false, error: '当前无法使用该第二英雄技能' };
  player.gold -= cost;
  if (cost > 0) {
    player.turnCounters.goldSpent += cost;
    for (const ally of player.board.slice()) {
      registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    registry.heroes[getEffectiveHeroId(player)]?.onGoldSpent?.(ctx, cost);
    ctx.checkMissions(player, 'SPEND_GOLD', cost);
  }
  player.secondHeroPowerUsesLeft = (player.secondHeroPowerUsesLeft ?? 1) - 1;
  player.secondHeroPowerUsedThisTurn = true;
  return { ok: true };
}

export function resolveTimewarpChoice(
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
  if (effectKey === 'LESSER_TRINKET_PICK' || effectKey === 'MAJOR_TRINKET_PICK') {
    applyTrinketOnPurchase(ctx, option.id, Number(effectData?.discount ?? 0));
    return true;
  }

  if (
    effectKey === 'DARKMOON_PRIZE_T1' ||
    effectKey === 'DARKMOON_PRIZE_T2' ||
    effectKey === 'DARKMOON_PRIZE_T3' ||
    effectKey === 'DARKMOON_PRIZE_T4'
  ) {
    const tierNum = effectKey.slice(-1);
    const prizeId = option.cardId ?? option.id;
    if (option.kind === 'MINION') {
      ctx.addMinionToHand(ctx.player, prizeId, false, { allowOverflow: true, checkTriple: true });
    } else {
      ctx.addSpellToHand(
        ctx.player,
        prizeId,
        {
          nameOverride: option.label,
          textOverride: option.description,
        },
        { allowOverflow: true },
      );
    }
    ctx.log(`🎪 获得等级 ${tierNum} 暗月奖品：【${option.label}】`);
    return true;
  }

  if (effectKey === 'DARK_GIFT_PICK') {
    const t = findOwnedMinionByUid(ctx.player, String(effectData?.targetUid ?? ''));
    if (t) {
      applyDarkGiftToMinion(ctx, t, option.id);
      if (!t.isGolden) {
        ctx.checkAndResolveTriple(ctx.player, t.cardId);
      }
    }
    return true;
  }

  if (effectKey === 'DISCOVER_MINION_RAW' && option.cardId) {
    ctx.addMinionToHand(ctx.player, option.cardId, Boolean(effectData?.golden), { checkTriple: true });
    return true;
  }

  if (effectKey === 'TW_ZEUS_TRANSFORM' && option.cardId) {
    return applyTimewarpedZerusTransform(ctx, ctx.player, String(effectData?.zerusUid ?? ''), option.cardId);
  }

  if (effectKey === 'TW_DISCOVER_CARD' && option.cardId) {
    const def = ctx.catalog.timewarpedById[option.cardId];
    if (def?.kind === 'MINION') {
      ctx.addMinionToHand(ctx.player, def.id, false, {
        checkTriple: true,
        lockedTurns: effectData?.lockedTurns ? Number(effectData.lockedTurns) : undefined,
        allowOverflow: true,
      });
    } else if (def) {
      ctx.addSpellToHand(ctx.player, def.id, {
        lockedTurns: effectData?.lockedTurns ? Number(effectData.lockedTurns) : undefined,
      }, { allowOverflow: true });
    }
    return true;
  }

  if (effectKey === 'TW_STEAL_PREV_GAME' && option.cardId) {
    const m = ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    if (m) {
      m.baseAttack = 20;
      m.baseHealth = 20;
      m.permanentEnchantments = [];
    }
    return true;
  }

  if (effectKey === 'TW_EVOLVE_T6' && option.cardId) {
    returnUnchosen();
    const targetUidStr = String(effectData?.targetUid ?? '');
    const t = findAnyMinionByUid(ctx.player, targetUidStr);
    if (t) {
      const def = ctx.catalog.minionById[option.cardId] ?? ctx.catalog.timewarpedMinionById[option.cardId];
      const kws = extractKeywordsFromMechanics(def?.mechanics);
      t.cardId = option.cardId;
      t.baseAttack = 40;
      t.baseHealth = 40;
      t.baseKeywords = kws;
      t.divineShieldBroken = false;
      t.divineShieldLayers = kws.includes('DIVINE_SHIELD') ? 1 : undefined;
      t.rebornUsed = false;
      t.venomousConsumed = false;
      t.stealthBroken = false;
      t.racesOverride = undefined;
      t.nameOverride = undefined;
      t.permanentEnchantments = [];
      delete t.customData.isTimewarpedZerus;
      delete t.customData.zerusTransformedThisTurn;
      const shopOffer = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === targetUidStr);
      if (shopOffer) {
        shopOffer.cardId = option.cardId;
      } else if (!t.isGolden && !NON_TRIPLABLE_CARD_IDS.has(option.cardId)) {
        ctx.checkAndResolveTriple(ctx.player, option.cardId);
      }
    }
    return true;
  }

  if (effectKey === 'TW_DISCOVER_DARK_GIFT' && option.cardId) {
    returnUnchosen();
    const isGoldenNoReward = Boolean(effectData?.goldenNoReward);
    const m = ctx.addMinionToHand(ctx.player, option.cardId, isGoldenNoReward, {
      checkTriple: false,
      allowOverflow: true,
      overrides: isGoldenNoReward ? { grantsTripleReward: false } : undefined,
    });
    const giftId = typeof option.customPayload?.darkGiftId === 'string' ? option.customPayload.darkGiftId : undefined;
    if (m) {
      applyDarkGiftToMinion(ctx, m, giftId);
      if (!isGoldenNoReward && !m.isGolden) {
        ctx.checkAndResolveTriple(ctx.player, m.cardId);
      }
    }
    return true;
  }

  if (effectKey === 'TW_DISCOVER_T7' && option.cardId) {
    returnUnchosen();
    ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    return true;
  }

  if (effectKey === 'TW_DISCOVER_DR_REBORN' && option.cardId) {
    returnUnchosen();
    const added = ctx.addMinionToHand(ctx.player, option.cardId, false, {
      checkTriple: false,
      allowOverflow: true,
    });
    if (added) {
      added.permanentEnchantments.push({
        id: ctx.nextUid('twrb'),
        sourceName: '时空扭曲预订遗体',
        attack: 0,
        health: 0,
        keywords: ['REBORN'],
      });
      ctx.checkAndResolveTriple(ctx.player, option.cardId);
    }
    return true;
  }

  if (effectKey === 'TW_MYCOLOGIST_TEACH' && option.cardId) {
    const spDef = ctx.catalog.spellById[option.cardId] ?? ctx.catalog.timewarpedSpellById[option.cardId];
    const spName = spDef?.name ?? option.label;
    ctx.addMinionToHand(ctx.player, 'BG37_Giant_805t', false, {
      checkTriple: true,
      allowOverflow: true,
      overrides: {
        baseAttack: 1,
        baseHealth: 1,
        racesOverride: ['MURLOC'],
        nameOverride: '真菌学徒',
        customData: { taughtSpellIdsJson: JSON.stringify([option.cardId]) },
      },
    });
    ctx.log(`时空扭曲真菌学家：教会了 1/1 鱼人【${spName}】！`);
    return true;
  }

  if (effectKey === 'TW_NELLY_CREW' && option.cardId) {
    const shipUid = typeof effectData?.shipUid === 'string' ? effectData.shipUid : '';
    const ship =
      (shipUid ? findMinionByUid(ctx.player, shipUid) : null) ??
      ctx.player.board.find((m) => m.cardId === 'BG34_Giant_074t');
    if (ship) {
      let crew: string[] = [];
      if (typeof ship.customData.nellyCrewJson === 'string') {
        try {
          const parsed = JSON.parse(ship.customData.nellyCrewJson);
          if (Array.isArray(parsed)) crew = parsed.map(String).filter(Boolean);
        } catch {
          crew = [];
        }
      }
      crew.push(option.cardId);
      ship.customData.nellyCrewJson = JSON.stringify(crew);
      ctx.log(`时空扭曲奈利的船：${option.label} 登船成为船员（当前 ${crew.length} 名）！`);
    }
    return true;
  }

  if (effectKey === 'TRINKET_DISCOVER_30_30' && option.cardId) {
    returnUnchosen();
    ctx.addMinionToHand(ctx.player, option.cardId, false, {
      checkTriple: true,
      allowOverflow: true,
      overrides: { baseAttack: 30, baseHealth: 30 },
    });
    ctx.log(`旅店老板的炉火：获取了 30/30 的 ${option.label}！`);
    return true;
  }

  if (effectKey === 'TRINKET_POCKET_FACTORY_PICK' && option.cardId) {
    returnUnchosen();
    const pocketKey = String(effectData?.pocketKey ?? '');
    if (pocketKey) {
      ctx.player.persistentData[`pocketFactory_${pocketKey}`] = option.cardId;
    }
    ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true, allowOverflow: true });
    ctx.log(`口袋工厂：选择了 ${option.label}，之后每回合开始获取一张复制！`);
    return true;
  }

  if (effectKey === 'TW_HOLMES_GUESS' && option.cardId) {
    const targetId = String(effectData?.actualId ?? '');
    const copies = Math.max(1, Number(effectData?.copies ?? 1));
    if (option.cardId === targetId) {
      for (let i = 0; i < copies; i++) {
        ctx.addMinionToHand(ctx.player, option.cardId, false, { checkTriple: true });
      }
      ctx.log(`时空扭曲福尔摩斯：猜中了！获取 ${copies} 张复制！`);
    } else {
      ctx.log('时空扭曲福尔摩斯：猜错了，下次再试');
    }
    return true;
  }

  return false;
}

export function getSecondHeroPowerTargetReq(hpId: string | null | undefined) {
  switch (hpId) {
    case 'TB_BaconShop_HP_010':
    case 'TB_BaconShop_HP_024':
      return 'any_minion' as const;
    case 'TB_BaconShop_HP_022':
    case 'BG25_HERO_103p':
    case 'BG31_HERO_005p':
      return 'friendly_minion' as const;
    default:
      return 'none' as const;
  }
}

export function isTimewarpChoiceValidTarget(player: PlayerState, hpId: string, uid: string, catalog: ActiveCatalog) {
  return isValidTarget(player, getSecondHeroPowerTargetReq(hpId), uid, catalog);
}

/**
 * Returns the legal Minor Timewarped minion pool for Timewarped Zerus (BG34_Giant_671).
 * Excludes itself, Timewarped Sr. Scout (BG37_Giant_895), Mission minions,
 * its current form, and any card illegal for this lobby/hero (e.g. Future Fighter HP ban).
 */
export function getEligibleZerusPool(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  currentCardId?: string,
): TimewarpedCardDef[] {
  const effectiveHeroId = getEffectiveHeroId(player);
  const currentHeroPowerId = catalog.heroById[effectiveHeroId]?.heroPowerId ?? null;
  const secondHeroPowerId = player.secondHeroPowerId ?? null;
  return catalog.timewarpedMinor.filter(
    (c) =>
      c.kind === 'MINION' &&
      c.id !== 'BG34_Giant_671' &&
      c.id !== 'BG37_Giant_895' &&
      c.id !== currentCardId &&
      !c.text.includes('使命') &&
      isTimewarpedCardLegalForLobby(
        c,
        state.activeTribes,
        Boolean(secondHeroPowerId),
        currentHeroPowerId,
        secondHeroPowerId,
        state.turn,
        player,
      ),
  );
}

/**
 * Applies a Timewarped Zerus transformation either on board or in hand while preserving
 * base stats, permanent enchantments, magnetic attachments, golden status, Dark Gifts,
 * and the persistent `isTimewarpedZerus` shifting marker so it keeps transforming every turn.
 */
export function applyTimewarpedZerusTransform(
  ctx: RecruitContext,
  player: PlayerState,
  zerusUid: string,
  targetCardId: string,
): boolean {
  if (!zerusUid || !targetCardId) return false;
  const def = ctx.catalog.timewarpedMinionById[targetCardId];
  if (!def) return false;

  let z: MinionInstance | null | undefined = findMinionByUid(player, zerusUid);
  const handEntry = z
    ? undefined
    : player.hand.find((h) => h.kind === 'MINION' && h.minion?.uid === zerusUid);
  if (!z && handEntry?.minion) {
    z = handEntry.minion;
  }
  if (!z) return false;

  const kws = extractKeywordsFromMechanics(def.mechanics);
  const keepTorethLayers =
    z.customData.darkGiftId === 'dg_toreths_blessing' ? Math.max(z.divineShieldLayers ?? 0, 3) : (z.divineShieldLayers ?? 0);
  z.cardId = def.id;
  z.baseKeywords = kws;
  z.divineShieldBroken = false;
  z.divineShieldLayers = Math.max(keepTorethLayers, kws.includes('DIVINE_SHIELD') ? 1 : 0) || undefined;
  z.rebornUsed = false;
  z.venomousConsumed = false;
  z.stealthBroken = false;
  z.customData.activatedThisTurn = false;
  z.customData.isTimewarpedZerus = true;
  z.customData.zerusTransformedThisTurn = true;
  if (!handEntry && def.id === 'BG34_Giant_039') {
    z.customData.twPrizeArmed = true;
    z.customData.survivedLastCombat = 0;
  } else {
    delete z.customData.twPrizeArmed;
    delete z.customData.survivedLastCombat;
  }
  z.missionCompleted = false;
  z.missionProgress = 0;
  z.avengeCounter = 0;
  if (z.customData.darkGiftId !== 'dg_amalgamation') {
    z.racesOverride = undefined;
  }
  z.nameOverride = undefined;

  if (handEntry) {
    handEntry.cardId = def.id;
    delete handEntry.nameOverride;
    delete handEntry.textOverride;
  }

  ctx.log(`时空扭曲泽鲁斯变形成为 ${def.name}（保留全部属性值）`);

  if (!z.isGolden && !NON_TRIPLABLE_CARD_IDS.has(def.id)) {
    ctx.checkAndResolveTriple(player, def.id);
  }
  return true;
}

/**
 * Automatically triggers Timewarped Zerus start-of-turn 1-of-2 transformation for every
 * Timewarped Zerus on board or unlocked in hand owned by `player`.
 * Human players get queued TIMEWARP_DISCOVER modals; AI players auto-pick immediately.
 */
export function triggerTimewarpedZerusStartOfTurn(
  ctx: RecruitContext,
  player: PlayerState,
): void {
  const candidates: MinionInstance[] = [];
  for (const m of player.board.slice()) {
    if ((m.cardId === 'BG34_Giant_671' || Boolean(m.customData.isTimewarpedZerus)) && !m.customData.zerusTransformedThisTurn) {
      candidates.push(m);
    }
  }
  for (const hc of player.hand.slice()) {
    if (
      hc.kind === 'MINION' &&
      hc.minion &&
      (!hc.lockedTurns || hc.lockedTurns <= 0) &&
      (hc.cardId === 'BG34_Giant_671' || hc.minion.cardId === 'BG34_Giant_671' || Boolean(hc.minion.customData.isTimewarpedZerus)) &&
      !hc.minion.customData.zerusTransformedThisTurn
    ) {
      candidates.push(hc.minion);
    }
  }

  for (const m of candidates) {
    m.customData.isTimewarpedZerus = true;
    const pool = getEligibleZerusPool(ctx.state, player, ctx.catalog, m.cardId);
    const picks = sampleWithoutReplacement(ctx.rng, pool, 2);
    if (picks.length === 0) continue;

    if (player.isHuman) {
      const toOpt = (c: TimewarpedCardDef, idx: number): ChoiceOption => ({
        id: `zer_${c.id}_${idx}`,
        kind: 'MINION' as const,
        cardId: c.id,
        label: m.isGolden ? `金色 ${c.name}` : c.name,
        description: m.isGolden ? (c.goldenText ?? c.text) : c.text,
        techLevel: c.techLevel,
        attack: m.isGolden ? (c.goldenAttack ?? (c.attack ?? 0) * 2) : c.attack,
        health: m.isGolden ? (c.goldenHealth ?? (c.health ?? 0) * 2) : c.health,
      });
      ctx.enqueueChoice(player, {
        kind: 'TIMEWARP_DISCOVER',
        title: m.isGolden ? '时空扭曲泽鲁斯：选择变形为金色随从（保留属性值）' : '时空扭曲泽鲁斯：选择变形（保留属性值）',
        options: picks.map(toOpt),
        allEligibleOptions: pool.map(toOpt),
        effectKey: 'TW_ZEUS_TRANSFORM',
        effectData: { zerusUid: m.uid, isGolden: m.isGolden },
      });
    } else {
      applyTimewarpedZerusTransform(ctx, player, m.uid, picks[0].id);
    }
  }
}
