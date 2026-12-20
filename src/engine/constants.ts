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

/** Heroes that require a specific tribe to be active in the lobby */
export const HERO_REQUIRED_TRIBE: Record<string, ActiveTribe> = {
  TB_BaconShop_HERO_56: 'DRAGON', // 阿莱克丝塔萨
  TB_BaconShop_HERO_53: 'DRAGON', // 伊瑟拉
  TB_BaconShop_HERO_17: 'MECHANICAL', // 米尔菲丝·法力风暴
  BG22_HERO_200: 'MECHANICAL', // 伊妮·积雷
  TB_BaconShop_HERO_18: 'PIRATE', // 海盗帕奇斯
  BG26_HERO_101: 'PIRATE', // 霍格船长
  TB_BaconShop_HERO_55: 'MURLOC', // 菌菇术士弗洛格尔
  TB_BaconShop_HERO_78: 'ELEMENTAL', // 齐恩瓦拉
  BG20_HERO_103: 'QUILBOAR', // 亡语者布莱克松
  TB_BaconShop_HERO_702: 'UNDEAD', // 典狱长
  BG36_HERO_000: 'ABERRATION', // 德雷阿佳丝
};

export const ALL_KNOWN_TRIBES = [
  'BEAST',
  'DEMON',
  'DRAGON',
  'ELEMENTAL',
  'MECHANICAL',
  'MECH',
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
