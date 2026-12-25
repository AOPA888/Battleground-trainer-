export const ALL_LIVE_TRIBES_10 = [
  'BEAST',
  'DEMON',
  'ELEMENTAL',
  'MECHANICAL',
  'PIRATE',
  'DRAGON',
  'MURLOC',
  'QUILBOAR',
  'UNDEAD',
  'ABERRATION',
] as const;

export const ACTIVE_TRIBES_M1 = ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'] as const;
export type ActiveTribe = (typeof ALL_LIVE_TRIBES_10)[number];

/** Tokens/minions that can NEVER triple (all other tokens like Tabbycat/Skeleton CAN triple) */
export const NON_TRIPLABLE_CARD_IDS = new Set<string>([
  'BG25_HERO_100pt', // 普崔塞德的作品 (Putricide's Creation)
  'BG36_305', // 成长软泥怪 (无法三连)
  'BG33_890t', // 魔鳍学徒 (无法三连)
]);

/** Five Colorful Whelps that can triple with ANY mix of colors */
export const COLORFUL_WHELP_IDS = [
  'BG34_634t',
  'BG34_635t',
  'BG34_636t',
  'BG34_637t',
  'BG34_638t',
] as const;
export const COLORFUL_WHELP_SET = new Set<string>(COLORFUL_WHELP_IDS);

/** Heroes that require a specific tribe to be active in the lobby (aligned with official Hearthstone BG through Patch 37.2.2) */
export const HERO_REQUIRED_TRIBE: Record<string, ActiveTribe | 'NAGA'> = {
  TB_BaconShop_HERO_56: 'DRAGON', // 阿莱克丝塔萨
  TB_BaconShop_HERO_53: 'DRAGON', // 伊瑟拉
  TB_BaconShop_HERO_17: 'MECHANICAL', // 米尔菲丝·法力风暴
  BG22_HERO_200: 'MECHANICAL', // 伊妮·积雷
  BG31_HERO_801: 'MECHANICAL', // 吉姆·雷诺
  BG31_HERO_802: 'MECHANICAL', // 阿塔尼斯
  TB_BaconShop_HERO_18: 'PIRATE', // 海盗帕奇斯
  BG26_HERO_101: 'PIRATE', // 霍格船长
  TB_BaconShop_HERO_55: 'MURLOC', // 菌菇术士弗洛格尔
  TB_BaconShop_HERO_78: 'ELEMENTAL', // 齐恩瓦拉
  BG20_HERO_103: 'QUILBOAR', // 亡语者布莱克松
  TB_BaconShop_HERO_37: 'DEMON', // 领主加拉克苏斯
  TB_BaconShop_HERO_702: 'UNDEAD', // 典狱长
  BG25_HERO_100: 'UNDEAD', // 普崔塞德教授
  BG36_HERO_000: 'ABERRATION', // 德雷阿佳丝
  BG22_HERO_007: 'NAGA', // 艾萨拉女王（当前赛季无纳迦，已移除）
  BG23_HERO_304: 'NAGA', // 瓦丝琪女士（当前赛季无纳迦，已移除）
  // Patch 33.6: Cenarius, Ozumat, N'Zoth only appear in Beast lobbies
  BG32_HERO_001: 'BEAST', // 森林之王塞纳留斯
  BG23_HERO_201: 'BEAST', // 厄祖玛特
  TB_BaconShop_HERO_93: 'BEAST', // 恩佐斯
};

/** Naga heroes completely removed from the active hero pool & Master Nguyen */
export const REMOVED_HERO_IDS = new Set<string>([
  'BG22_HERO_007', // 艾萨拉女王
  'BG23_HERO_304', // 瓦丝琪女士
]);

/** Heroes that require AT LEAST ONE of the listed tribes to be active (Patch 33.6) */
export const HERO_REQUIRED_ANY_TRIBES: Record<string, readonly ActiveTribe[]> = {
  TB_BaconShop_HERO_01: ['PIRATE', 'ELEMENTAL', 'MURLOC'], // 艾德温·范克里夫
};

/** Heroes that are BANNED when any of the listed tribes is active (Patches 31.6.2, 33.6, 37.2) */
export const HERO_BANNED_TRIBES: Record<string, readonly ActiveTribe[]> = {
  // Patch 31.6.2: Greybough & Akazamzarak banned in Mech lobbies
  TB_BaconShop_HERO_95: ['MECHANICAL'], // 格雷布
  TB_BaconShop_HERO_21: ['MECHANICAL'], // 伟大的阿卡扎曼扎拉克
  // Patch 33.6: Zephrys banned in Elemental lobbies
  TB_BaconShop_HERO_91: ['ELEMENTAL'], // 了不起的杰弗里斯
  // Patch 37.2: Sindragosa & Millhouse banned in Pirate lobbies
  TB_BaconShop_HERO_27: ['PIRATE'], // 辛达苟萨
  TB_BaconShop_HERO_49: ['PIRATE'], // 米尔豪斯·法力风暴
};

export function isHeroLegalForLobby(heroId: string, activeTribes: readonly string[]): boolean {
  const req = HERO_REQUIRED_TRIBE[heroId];
  if (req && !activeTribes.includes(req)) return false;
  const reqAny = HERO_REQUIRED_ANY_TRIBES[heroId];
  if (reqAny && !reqAny.some((t) => activeTribes.includes(t))) return false;
  const banned = HERO_BANNED_TRIBES[heroId];
  if (banned && banned.some((t) => activeTribes.includes(t))) return false;
  return true;
}

export function getHeroLobbyIneligibilityReason(heroId: string, activeTribes: readonly string[]): string | null {
  const req = HERO_REQUIRED_TRIBE[heroId];
  if (req && !activeTribes.includes(req)) {
    return `缺少${TRIBE_LABELS_ZH[req] ?? req}`;
  }
  const reqAny = HERO_REQUIRED_ANY_TRIBES[heroId];
  if (reqAny && !reqAny.some((t) => activeTribes.includes(t))) {
    const names = reqAny.map((t) => TRIBE_LABELS_ZH[t] ?? t).join('/');
    return `需要${names}`;
  }
  const banned = HERO_BANNED_TRIBES[heroId];
  if (banned) {
    const hit = banned.find((t) => activeTribes.includes(t));
    if (hit) return `${TRIBE_LABELS_ZH[hit] ?? hit}局禁用`;
  }
  return null;
}

/** Whether the hero can legally appear in at least one 5-tribe lobby of the current 10-tribe season */
export function isHeroAvailableInSeason(heroId: string): boolean {
  const liveSet = new Set<string>(ALL_LIVE_TRIBES_10);
  const req = HERO_REQUIRED_TRIBE[heroId];
  if (req && !liveSet.has(req)) return false;
  const reqAny = HERO_REQUIRED_ANY_TRIBES[heroId];
  if (reqAny && !reqAny.some((t) => liveSet.has(t))) return false;
  const banned = new Set<string>(HERO_BANNED_TRIBES[heroId] ?? []);
  const remainingCount = ALL_LIVE_TRIBES_10.filter((t) => !banned.has(t)).length;
  return remainingCount >= 5;
}

/**
 * Deterministically rolls 5 distinct live tribes seeded by `seed`.
 * If `preselectedHeroId` is provided, guarantees the rolled 5-tribe lobby is 100% legal for that hero:
 * - Always includes `HERO_REQUIRED_TRIBE[heroId]`
 * - Always includes at least one tribe from `HERO_REQUIRED_ANY_TRIBES[heroId]`
 * - Always excludes all tribes in `HERO_BANNED_TRIBES[heroId]`
 */
export function rollRandomTribesForHero(seed: number, preselectedHeroId?: string): string[] {
  const pool = [...ALL_LIVE_TRIBES_10] as string[];
  let s = seed >>> 0 || 1;
  for (let i = pool.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  if (!preselectedHeroId || !isHeroAvailableInSeason(preselectedHeroId)) {
    return pool.slice(0, 5);
  }
  const banned = new Set<string>(HERO_BANNED_TRIBES[preselectedHeroId] ?? []);
  const candidates = pool.filter((t) => !banned.has(t));
  const picked: string[] = [];

  const req = HERO_REQUIRED_TRIBE[preselectedHeroId];
  if (req && candidates.includes(req)) {
    picked.push(req);
  }

  const reqAny = HERO_REQUIRED_ANY_TRIBES[preselectedHeroId];
  if (reqAny && !reqAny.some((t) => picked.includes(t))) {
    const firstMatch = candidates.find((t) => (reqAny as readonly string[]).includes(t));
    if (firstMatch) picked.push(firstMatch);
  }

  for (const t of candidates) {
    if (picked.length >= 5) break;
    if (!picked.includes(t)) picked.push(t);
  }
  return picked;
}

/** Heroes that skip Turn 1 (gold = 0 / AFK) and are banned in 1v1 APM Practice mode */
export const APM_BANNED_HERO_IDS = new Set<string>([
  'BG37_HERO_301', // 伊特努丝（跳过第1回合前往大型时空扭曲）
  'TB_BaconShop_HERO_16', // 挂机的阿凯（跳过前2回合）
  'BG22_HERO_201', // 费林大使（跳过第1回合）
]);

export const ALL_KNOWN_TRIBES = [
  'BEAST',
  'DEMON',
  'DRAGON',
  'ELEMENTAL',
  'MECHANICAL',
  'MURLOC',
  'NAGA',
  'PIRATE',
  'QUILBOAR',
  'UNDEAD',
  'ABERRATION',
  'ALL',
] as const;

export const TRIBE_LABELS_ZH: Record<string, string> = {
  BEAST: '野兽',
  DEMON: '恶魔',
  DRAGON: '龙',
  ELEMENTAL: '元素',
  MECHANICAL: '机械',
  MECH: '机械',
  MURLOC: '鱼人',
  NAGA: '纳迦',
  PIRATE: '海盗',
  QUILBOAR: '野猪人',
  UNDEAD: '亡灵',
  ABERRATION: '畸变怪',
  ALL: '全部类型',
  NEUTRAL: '中立',
};

export const TRIBE_COLORS: Record<string, string> = {
  BEAST: '#d97706',
  DEMON: '#9333ea',
  DRAGON: '#dc2626',
  ELEMENTAL: '#06b6d4',
  MECHANICAL: '#64748b',
  MECH: '#64748b',
  MURLOC: '#10b981',
  NAGA: '#0ea5e9',
  PIRATE: '#b45309',
  QUILBOAR: '#a16207',
  UNDEAD: '#6d28d9',
  ABERRATION: '#7e22ce',
  ALL: '#eab308',
  NEUTRAL: '#9ca3af',
};

/** Shared minion pool copies per individual card by Tavern Tier (official Solo rules) */
export const MINION_POOL_COPIES: Record<number, number> = {
  1: 15,
  2: 15,
  3: 13,
  4: 11,
  5: 9,
  6: 7,
  7: 5,
};

/** Shared Tavern Spell pool copies per individual spell by Tavern Tier */
export const SPELL_POOL_COPIES: Record<number, number> = {
  1: 5,
  2: 7,
  3: 9,
  4: 11,
  5: 7,
  6: 5,
};

/** Minion shop slots per Tavern Tier (+1 Tavern Spell slot on refresh, max 7 total) */
export const TAVERN_MINION_SLOTS: Record<number, number> = {
  1: 3,
  2: 4,
  3: 4,
  4: 5,
  5: 5,
  6: 6,
};

/** Base Tavern upgrade gold cost from Tier N -> N+1 */
export const TAVERN_UPGRADE_BASE_COST: Record<number, number> = {
  1: 5,
  2: 7,
  3: 8,
  4: 10,
  5: 10,
  6: 0,
};

export const MAX_SHOP_TOTAL_SLOTS = 7;
export const MAX_BOARD_SIZE = 7;
export const MAX_HAND_SIZE = 10;
export const BASE_HERO_HEALTH = 30;
export const BASE_MAX_GOLD = 10;
export const START_GOLD = 3;
export const MINION_BUY_COST = 3;
export const MINION_SELL_VALUE = 1;
export const REFRESH_BASE_COST = 1;

/** Solo progressive damage cap (removed when <=4 players remain alive) */
export function getDamageCap(turn: number, livingPlayerCount: number): number | null {
  if (livingPlayerCount <= 4) return null;
  if (turn <= 3) return 5;
  if (turn <= 7) return 10;
  return 15;
}

export function getBaseMaxGoldForTurn(turn: number): number {
  return Math.min(BASE_MAX_GOLD, START_GOLD + Math.max(0, turn - 1));
}

export const KEYWORD_LABELS_ZH: Record<string, string> = {
  TAUNT: '嘲讽',
  DIVINE_SHIELD: '圣盾',
  WINDFURY: '风怒',
  MEGA_WINDFURY: '超级风怒',
  VENOMOUS: '烈毒',
  POISONOUS: '剧毒',
  REBORN: '复生',
  RESILIENT: '坚韧',
  STEALTH: '潜行',
  MAGNETIC: '磁力',
  CLEAVE: '顺劈',
  CHARGE: '冲锋',
  CANT_ATTACK: '无法攻击',
};

export const KEYWORD_DESC_ZH: Record<string, string> = {
  TAUNT: '敌方必须先攻击具有嘲讽的随从。',
  DIVINE_SHIELD: '免疫第一次受到的伤害。',
  WINDFURY: '每轮可以攻击两次。',
  MEGA_WINDFURY: '每轮可以攻击四次。',
  VENOMOUS: '首次对随从造成伤害时消灭它（消耗一次）。',
  POISONOUS: '对随从造成伤害时直接消灭它。',
  REBORN: '首次被消灭时，以1点生命值复活（无加成）。',
  RESILIENT: '受到攻击时，所受伤害减半（向上取整）。',
  STEALTH: '主动攻击前无法被敌方攻击选为目标。',
  MAGNETIC: '可放置在机械左侧直接融合，传递身材与词条。',
  CLEAVE: '同时对目标相邻的随从造成等量伤害。',
};

/** Patch 37.2 Season 15 Bonus Keyword Pool (Resilient replaced Stealth) */
export const BONUS_KEYWORD_POOL = [
  'TAUNT',
  'DIVINE_SHIELD',
  'WINDFURY',
  'VENOMOUS',
  'REBORN',
  'RESILIENT',
] as const;

export const AI_DIFFICULTY_LABELS_ZH: Record<'casual' | 'standard' | 'high', string> = {
  casual: '休闲节奏',
  standard: '标准天梯',
  high: '高分段节奏',
};

/** Maps every Timewarped Second Hero Power ID to its base Hero ID */
export const SECOND_HP_TO_HERO_ID: Record<string, string> = {
  TB_BaconShop_HP_086: 'TB_BaconShop_HERO_76', // 奥拉基尔
  BG32_HERO_002p: 'BG32_HERO_002', // 扣子
  BG34_HERO_002p: 'BG34_HERO_002', // 钟表先生克劳沃斯（双倍速）
  TB_BaconShop_HP_047: 'TB_BaconShop_HERO_42', // 伊莉斯·逐星
  TB_BaconShop_HP_010: 'TB_BaconShop_HERO_15', // 堕落的乔治
  BG20_HERO_242p: 'BG20_HERO_242', // 古夫·符文图腾
  BG34_HERO_000p: 'BG34_HERO_000', // 无限巨龙姆诺兹多
  TB_BaconShop_HP_022: 'TB_BaconShop_HERO_23', // 沙德沃克
  BG28_HERO_400p: 'BG28_HERO_400', // 蛇眼
  BG23_HERO_306p: 'BG23_HERO_306', // 希尔瓦娜斯·风行者
  BG25_HERO_103p: 'BG25_HERO_103', // 塔隆·血魔
  TB_BaconShop_HP_102: 'TB_BaconShop_HERO_91', // 了不起的杰弗里斯
  BG31_HERO_005p: 'BG31_HERO_005', // 克隆大师泽里克
  TB_BaconShop_HP_024: 'TB_BaconShop_HERO_22', // 巫妖王
};

/** One-time fixed-turn heroes that become dead once the match reaches or passes their deadline turn */
export const HERO_TRIGGER_TURN_DEADLINE: Record<string, number> = {
  BG30_HERO_304: 5, // 经理马林（第5回合）
  BG34_HERO_004: 5, // 米罗克（第5回合）
  BG32_HERO_002: 8, // 扣子（第8回合）
  BG34_HERO_000: 8, // 无限巨龙姆诺兹多（第8回合）
};

/**
 * Start-of-Game / Turn-1-only / Skip-Turn / incompatible heroes that cannot function when
 * discovered mid-game (Genn Greymane Turn 4, Identity Uncovered, Retraining).
 */
export const MIDGAME_BANNED_HERO_IDS = new Set<string>([
  'TB_BaconShop_HERO_40', // 芬利·莫格顿爵士
  'BG35_HERO_001', // 吉恩，狼人国王
  'BG27_HERO_801', // 风暴之王托里姆
  'BG24_HERO_100', // 德纳修斯大帝
  'BG22_HERO_201', // 费林大使
  'TB_BaconShop_HERO_16', // 挂机的阿凯
  'TB_BaconShop_HERO_33', // 馆长
  'TB_BaconShop_HERO_93', // 恩佐斯
  'TB_BaconShop_HERO_34', // 帕奇维克
  'BG21_HERO_030', // 斯尼德
  'BG31_HERO_801', // 吉姆·雷诺
  'BG31_HERO_802', // 阿塔尼斯
  'BG31_HERO_811', // 刀锋女王凯瑞甘
  'BG36_HERO_101', // 特莱斯塔斯
  'BG37_HERO_301', // 伊特努丝（37.2.1 官方修复移出吉恩池）
]);

export function isHeroLegalForMidgameDiscover(
  heroId: string,
  activeTribes: readonly string[],
  turn: number,
  opts: {
    currentHeroId?: string;
    effectiveHeroId?: string;
    secondHeroPowerId?: string | null;
    hasPilferedLamps?: boolean;
    forGenn?: boolean;
  } = {},
): boolean {
  if (REMOVED_HERO_IDS.has(heroId)) return false;
  if (!isHeroAvailableInSeason(heroId)) return false;
  if (!isHeroLegalForLobby(heroId, activeTribes)) return false;
  if (MIDGAME_BANNED_HERO_IDS.has(heroId)) return false;
  if (opts.forGenn && heroId === 'BG20_HERO_202') return false;
  if (opts.currentHeroId && heroId === opts.currentHeroId) return false;
  if (opts.effectiveHeroId && heroId === opts.effectiveHeroId) return false;
  if (opts.secondHeroPowerId && SECOND_HP_TO_HERO_ID[opts.secondHeroPowerId] === heroId) return false;
  const deadline = HERO_TRIGGER_TURN_DEADLINE[heroId];
  if (deadline !== undefined && turn >= deadline) return false;
  if (heroId === 'BG23_HERO_306' && activeTribes.includes('ABERRATION')) return false;
  if (heroId === 'BG34_HERO_002' && opts.hasPilferedLamps) return false;
  return true;
}
