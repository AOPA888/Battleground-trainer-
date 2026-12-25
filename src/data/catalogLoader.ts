import rawCatalog from './synced-bg-catalog.json';
import rawBuddies from './buddies-catalog.json';
import rawTimewarped from './timewarped-catalog.json';
import { ALL_LIVE_TRIBES_10, REMOVED_HERO_IDS } from '../engine/constants';
import { M1_SCRIPT_REGISTRY } from '../engine/scripts';
import type {
  ActiveCatalog,
  SecondHeroPowerDef,
  SyncedBuddyDef,
  SyncedCatalog,
  SyncedHeroDef,
  SyncedMinionDef,
  SyncedSpellDef,
  SyncedTokenDef,
  TimewarpedCardDef,
} from '../engine/types';

interface RawTimewarpedCatalog {
  minorMinions: TimewarpedCardDef[];
  minorSpells: TimewarpedCardDef[];
  minorHeroPowerSpells: TimewarpedCardDef[];
  majorMinions: TimewarpedCardDef[];
  majorSpells: TimewarpedCardDef[];
  tier7Minions: SyncedMinionDef[];
  secondHeroPowers: SecondHeroPowerDef[];
}

/**
 * Strict Purity Gate:
 * - Regular Bob's Tavern pools (`minions` / `tavernSpells`) strictly include scripted T1-T6 solo cards.
 * - Season 15 Timewarped Tavern pools (`timewarpedMinor` / `timewarpedMajor`) & `tier7Minions` live in separate registries.
 */
export function buildActiveCatalog(): ActiveCatalog {
  const synced = rawCatalog as unknown as SyncedCatalog;
  const tw = rawTimewarped as unknown as RawTimewarpedCatalog;

  const minions = synced.minions.filter(
    (m) => !m.id.startsWith('BGDUO') && m.id !== 'BG25_013' && !!M1_SCRIPT_REGISTRY.minions[m.id],
  );
  const tavernSpells = synced.tavernSpells.filter(
    (s) => !s.id.startsWith('BGDUO') && !!M1_SCRIPT_REGISTRY.spells[s.id],
  );
  const heroes = synced.heroes.filter(
    (h) => !h.id.startsWith('BGDUO') && !REMOVED_HERO_IDS.has(h.id) && !!M1_SCRIPT_REGISTRY.heroes[h.id] && !!h.heroPowerId,
  );
  const tokens = synced.tokens;

  const heroById: Record<string, SyncedHeroDef> = {};
  for (const h of heroes) heroById[h.id] = h;

  const minionById: Record<string, SyncedMinionDef> = {};
  for (const m of minions) minionById[m.id] = m;

  const spellById: Record<string, SyncedSpellDef> = {};
  for (const s of tavernSpells) spellById[s.id] = s;

  const tokenById: Record<string, SyncedTokenDef> = {};
  for (const t of tokens) tokenById[t.id] = t;

  // Authentic local Hearthstone special-hero tokens/minions/spells/secrets
  const extraTokens: SyncedTokenDef[] = [
    // 战列巡航舰 + 官方升级法术（吉姆·雷诺 BG31_HERO_801）
    { id: 'BG31_HERO_801pt', dbfId: 118801, type: 'MINION', name: '战列巡航舰', text: '可通过酒馆中的战列巡航舰升级不断强化。', attack: 2, health: 2, techLevel: 1, races: ['MECHANICAL'], mechanics: [] },
    { id: 'BG31_HERO_801pta', dbfId: 118811, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+6攻击力。', cost: 1, techLevel: 1, mechanics: [] },
    { id: 'BG31_HERO_801pta2', dbfId: 118812, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+8攻击力。', cost: 1, techLevel: 2, mechanics: [] },
    { id: 'BG31_HERO_801pta3', dbfId: 118813, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+11攻击力。', cost: 1, techLevel: 3, mechanics: [] },
    { id: 'BG31_HERO_801pta4', dbfId: 118814, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+15攻击力。', cost: 1, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801pta5', dbfId: 118815, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+20攻击力。', cost: 1, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801pta6', dbfId: 118816, type: 'SPELL', name: '高速旋翼', text: '使你的战列巡航舰获得+28攻击力。', cost: 1, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801ptb', dbfId: 118821, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+6生命值。', cost: 1, techLevel: 1, mechanics: [] },
    { id: 'BG31_HERO_801ptb2', dbfId: 118822, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+8生命值。', cost: 1, techLevel: 2, mechanics: [] },
    { id: 'BG31_HERO_801ptb3', dbfId: 118823, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+11生命值。', cost: 1, techLevel: 3, mechanics: [] },
    { id: 'BG31_HERO_801ptb4', dbfId: 118824, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+15生命值。', cost: 1, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801ptb5', dbfId: 118825, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+20生命值。', cost: 1, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801ptb6', dbfId: 118826, type: 'SPELL', name: '智能伺服器', text: '使你的战列巡航舰获得+28生命值。', cost: 1, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801ptc', dbfId: 118831, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成4点伤害。”', cost: 2, techLevel: 1, mechanics: [] },
    { id: 'BG31_HERO_801ptc2', dbfId: 118832, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成6点伤害。”', cost: 2, techLevel: 2, mechanics: [] },
    { id: 'BG31_HERO_801ptc3', dbfId: 118833, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成9点伤害。”', cost: 2, techLevel: 3, mechanics: [] },
    { id: 'BG31_HERO_801ptc4', dbfId: 118834, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成13点伤害。”', cost: 2, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801ptc5', dbfId: 118835, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成18点伤害。”', cost: 2, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801ptc6', dbfId: 118836, type: 'SPELL', name: '大和炮', text: '使你的战列巡航舰获得“战斗开始时：对生命值最高的敌方随从造成25点伤害。”', cost: 2, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801ptd', dbfId: 118841, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+2攻击力。”', cost: 2, techLevel: 1, mechanics: [] },
    { id: 'BG31_HERO_801ptd2', dbfId: 118842, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+3攻击力。”', cost: 2, techLevel: 2, mechanics: [] },
    { id: 'BG31_HERO_801ptd3', dbfId: 118843, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+5攻击力。”', cost: 2, techLevel: 3, mechanics: [] },
    { id: 'BG31_HERO_801ptd4', dbfId: 118844, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+7攻击力。”', cost: 2, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801ptd5', dbfId: 118845, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+10攻击力。”', cost: 2, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801ptd6', dbfId: 118846, type: 'SPELL', name: '强化弹道', text: '使你的战列巡航舰获得“进击：使你的其他随从获得+14攻击力。”', cost: 2, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801pte', dbfId: 118851, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+2/+2。”', cost: 2, techLevel: 1, mechanics: [] },
    { id: 'BG31_HERO_801pte2', dbfId: 118852, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+3/+3。”', cost: 2, techLevel: 2, mechanics: [] },
    { id: 'BG31_HERO_801pte3', dbfId: 118853, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+5/+5。”', cost: 2, techLevel: 3, mechanics: [] },
    { id: 'BG31_HERO_801pte4', dbfId: 118854, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+7/+7。”', cost: 2, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801pte5', dbfId: 118855, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+10/+10。”', cost: 2, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801pte6', dbfId: 118856, type: 'SPELL', name: '卡度休斯反应堆', text: '使你的战列巡航舰获得“亡语：使你最左边的随从获得+14/+14。”', cost: 2, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801ptf', dbfId: 118861, type: 'SPELL', name: '高级建造', text: '使你的战列巡航舰获得“每回合中你可以免费购买1项战列巡航舰升级。”', cost: 3, techLevel: 4, mechanics: [] },
    { id: 'BG31_HERO_801pth', dbfId: 118862, type: 'SPELL', name: '加固地堡', text: '使你的战列巡航舰获得“在你的回合结束时，随机获取一张磁力机械牌。”', cost: 4, techLevel: 5, mechanics: [] },
    { id: 'BG31_HERO_801pti', dbfId: 118863, type: 'SPELL', name: '飞弹舱', text: '你的战列巡航舰的大和炮会触发两次。', cost: 5, techLevel: 6, mechanics: [] },
    { id: 'BG31_HERO_801ptj', dbfId: 118864, type: 'SPELL', name: '超级电容器', text: '使你的战列巡航舰获得复生和“本随从复生时会具有所有生命值和附加效果。”', cost: 6, techLevel: 6, mechanics: [] },

    // 星灵随从（阿塔尼斯 BG31_HERO_802）
    { id: 'BG31_HERO_802pt', dbfId: 118901, type: 'MINION', name: '巨像', text: '进击：对目标的相邻随从造成2点伤害。（当你花费铸币时提升！）', attack: 6, health: 12, techLevel: 5, races: ['MECHANICAL'], mechanics: [] },
    { id: 'BG31_HERO_802pt1', dbfId: 118902, type: 'MINION', name: '航母', text: '复仇（4）：召唤一架7/7的拦截机。然后永久提升此效果。', attack: 4, health: 12, techLevel: 5, races: ['MECHANICAL'], mechanics: ['AVENGE'] },
    { id: 'BG31_HERO_802pt1t', dbfId: 118903, type: 'MINION', name: '拦截机', text: '', attack: 5, health: 5, techLevel: 1, races: ['MECHANICAL'], mechanics: [] },
    { id: 'BG31_HERO_802pt4', dbfId: 118904, type: 'MINION', name: '不朽者', text: '战斗开始时：获得相邻随从的属性值。', attack: 8, health: 8, techLevel: 5, races: ['MECHANICAL'], mechanics: [] },
    { id: 'BG31_HERO_802pt5', dbfId: 118905, type: 'MINION', name: '虚空辉光舰', text: '圣盾。每当一个友方随从攻击时，使其和本随从永久获得+5攻击力。', attack: 7, health: 1, techLevel: 5, races: ['MECHANICAL'], mechanics: ['DIVINE_SHIELD'] },
    { id: 'BG31_HERO_802pt7', dbfId: 118906, type: 'MINION', name: '母舰', text: '复仇（4）：随机获取一张星灵随从牌。', attack: 6, health: 8, techLevel: 5, races: ['MECHANICAL'], mechanics: ['AVENGE'] },

    // 异虫随从（刀锋女王凯瑞甘 BG31_HERO_811）
    { id: 'BG31_HERO_811t', dbfId: 119001, type: 'MINION', name: '幼虫', text: '在每个回合开始时，选择一个异虫随从。本随从会变异为你选的随从并保留属性值和附加效果。', attack: 2, health: 2, techLevel: 1, races: [], mechanics: [] },
    { id: 'BG31_HERO_811t2', dbfId: 119002, type: 'MINION', name: '跳虫', text: '战斗开始时：召唤本随从的一个复制。（每回合变异！）', attack: 2, health: 2, techLevel: 1, races: [], mechanics: [] },
    { id: 'BG31_HERO_811t3', dbfId: 119003, type: 'MINION', name: '蟑螂', text: '嘲讽。在你的回合结束时，获得等同于你当前等级的生命值。（每回合变异！）', attack: 2, health: 2, techLevel: 1, races: [], mechanics: ['TAUNT'] },
    { id: 'BG31_HERO_811t4', dbfId: 119004, type: 'MINION', name: '刺蛇', text: '风怒。进击：永久获得等同于你当前等级的攻击力。（每回合变异！）', attack: 2, health: 2, techLevel: 1, races: [], mechanics: ['WINDFURY'] },
    { id: 'BG31_HERO_811t5', dbfId: 119005, type: 'MINION', name: '爆虫', text: '亡语：随机对一个敌方随从造成等同于本随从攻击力的伤害。（每回合变异！）', attack: 2, health: 2, techLevel: 2, races: [], mechanics: ['DEATHRATTLE'] },
    { id: 'BG31_HERO_811t6', dbfId: 119006, type: 'MINION', name: '异龙', text: '在一个友方随从消灭敌人后，永久获得+3攻击力。（每回合变异！）', attack: 2, health: 2, techLevel: 2, races: [], mechanics: [] },
    { id: 'BG31_HERO_811t7', dbfId: 119007, type: 'MINION', name: '潜伏者', text: '潜行。复仇（1）：永久获得+1/+1。（每回合变异！）', attack: 2, health: 2, techLevel: 2, races: [], mechanics: ['STEALTH', 'AVENGE'] },
    { id: 'BG31_HERO_811t8', dbfId: 119008, type: 'MINION', name: '飞蛇', text: '烈毒。攻击时免疫。（每回合变异！）', attack: 2, health: 2, techLevel: 3, races: [], mechanics: ['VENOMOUS'] },
    { id: 'BG31_HERO_811t9', dbfId: 119009, type: 'MINION', name: '感染者', text: '每当你使用一张牌，使你的随从获得+1/+1。（每回合变异！）', attack: 2, health: 2, techLevel: 3, races: [], mechanics: [] },
    { id: 'BG31_HERO_811t10', dbfId: 119010, type: 'MINION', name: '雷兽', text: '同时对其攻击目标相邻的随从造成伤害。战斗开始时：本随从的属性值翻倍。（每回合变异！）', attack: 2, health: 2, techLevel: 3, races: [], mechanics: ['CLEAVE'] },

    // 普崔塞德教授自定义亡灵
    { id: 'BG25_HERO_100pt', dbfId: 119100, type: 'MINION', name: '普崔塞德的作品', text: '由普崔塞德教授构造的自定义亡灵。', attack: 1, health: 1, techLevel: 1, races: ['UNDEAD'], mechanics: [] },
    // 时空扭曲真菌学家教会的 1/1 鱼人学徒
    { id: 'BG37_Giant_805t', dbfId: 119305, type: 'MINION', name: '真菌学徒', text: '战吼：施放被教会的酒馆法术。', attack: 1, health: 1, techLevel: 1, races: ['MURLOC'], mechanics: ['BATTLECRY'] },
    // 英雄衍生物（恩佐斯的鱼 / 馆长融合怪 / 厄祖玛特的触须 / 奥妮克希亚雏龙）
    { id: 'TB_BaconShop_HP_105t', dbfId: 66060, type: 'MINION', name: '恩佐斯的鱼', text: '在战斗中，在一个友方亡语随从死亡后，获得其亡语。', attack: 2, health: 2, techLevel: 1, races: ['BEAST'], mechanics: [] },
    { id: 'TB_BaconShop_HP_033t', dbfId: 60292, type: 'MINION', name: '融合怪', text: '全部类型', attack: 2, health: 2, techLevel: 1, races: ['ALL'], mechanics: [] },
    { id: 'BG23_HERO_201pt', dbfId: 86676, type: 'MINION', name: '厄祖玛特的触须', text: '', attack: 2, health: 2, techLevel: 1, races: ['BEAST'], mechanics: [] },
    { id: 'BG22_HERO_305t', dbfId: 79415, type: 'MINION', name: '雏龙', text: '', attack: 3, health: 1, techLevel: 1, races: ['DRAGON'], mechanics: [] },

    // 官方酒馆战棋奥秘（伟大的阿卡扎曼扎拉克）
    { id: 'TB_Bacon_Secrets_01', dbfId: 119201, type: 'SPELL', name: '眼镜蛇陷阱', text: '奥秘：当你的随从受到攻击时，召唤一条2/3并具有剧毒的眼镜蛇。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_02', dbfId: 119202, type: 'SPELL', name: '毒蛇陷阱', text: '奥秘：当你的随从受到攻击时，召唤三条1/1的蛇。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_07', dbfId: 119203, type: 'SPELL', name: '自动防御矩阵', text: '奥秘：当你的随从受到攻击时，使其获得圣盾。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_10', dbfId: 119204, type: 'SPELL', name: '救赎', text: '奥秘：当一个友方随从死亡时，使其回到战场，并具有1点生命值。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_13', dbfId: 119205, type: 'SPELL', name: '争强好胜', text: '奥秘：在你的回合开始时，使你的所有随从获得+1/+1。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_14', dbfId: 119206, type: 'SPELL', name: '清算', text: '奥秘：在一个敌方随从造成3点或以上伤害后，将其消灭。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
    { id: 'TB_Bacon_Secrets_15', dbfId: 119207, type: 'SPELL', name: '集群战术', text: '奥秘：当一个友方随从受到攻击时，召唤一个该随从的3/3的复制。', cost: 0, techLevel: 1, mechanics: ['SECRET'] },
  ];
  for (const et of extraTokens) {
    if (!tokenById[et.id]) {
      tokenById[et.id] = et;
      tokens.push(et);
    } else {
      const existing = tokenById[et.id];
      const merged: SyncedTokenDef = {
        ...existing,
        name: et.name || existing.name,
        text: et.text || existing.text,
        mechanics: et.mechanics?.length
          ? Array.from(new Set([...(existing.mechanics ?? []), ...et.mechanics]))
          : existing.mechanics,
      };
      tokenById[et.id] = merged;
      const idx = tokens.findIndex((t) => t.id === et.id);
      if (idx >= 0) tokens[idx] = merged;
    }
  }

  const timewarpedMinor: TimewarpedCardDef[] = [
    ...tw.minorMinions,
    ...tw.minorSpells,
    ...tw.minorHeroPowerSpells,
  ];
  const timewarpedMajor: TimewarpedCardDef[] = [
    ...tw.majorMinions,
    ...tw.majorSpells,
  ];

  const timewarpedById: Record<string, TimewarpedCardDef> = {};
  const timewarpedMinionById: Record<string, TimewarpedCardDef> = {};
  const timewarpedSpellById: Record<string, TimewarpedCardDef> = {};
  for (const c of [...timewarpedMinor, ...timewarpedMajor]) {
    timewarpedById[c.id] = c;
    if (c.kind === 'MINION') timewarpedMinionById[c.id] = c;
    else timewarpedSpellById[c.id] = c;
  }

  const tier7Minions = tw.tier7Minions;
  const tier7ById: Record<string, SyncedMinionDef> = {};
  for (const m of tier7Minions) tier7ById[m.id] = m;

  const secondHeroPowers = tw.secondHeroPowers;
  const secondHeroPowerById: Record<string, SecondHeroPowerDef> = {};
  for (const hp of secondHeroPowers) secondHeroPowerById[hp.id] = hp;

  const buddies: SyncedBuddyDef[] = ((rawBuddies as unknown as { buddies: SyncedBuddyDef[] }).buddies ?? []).slice();
  const buddyById: Record<string, SyncedBuddyDef> = {};
  for (const b of buddies) {
    buddyById[b.id] = b;
    if (!tokenById[b.id]) {
      tokenById[b.id] = {
        id: b.id,
        dbfId: b.dbfId,
        type: 'MINION',
        name: b.name,
        text: b.text,
        attack: b.attack,
        health: b.health,
        techLevel: b.techLevel,
        races: b.races,
        mechanics: b.mechanics,
      };
    }
  }

  return {
    meta: synced.meta,
    activeTribes: [...ALL_LIVE_TRIBES_10],
    heroes,
    minions,
    tavernSpells,
    tokens,
    heroById,
    minionById,
    spellById,
    tokenById,
    buddies,
    buddyById,
    timewarpedMinor,
    timewarpedMajor,
    timewarpedById,
    timewarpedMinionById,
    timewarpedSpellById,
    tier7Minions,
    tier7ById,
    secondHeroPowers,
    secondHeroPowerById,
  };
}

let _cached: ActiveCatalog | null = null;
export function getActiveCatalog(): ActiveCatalog {
  if (!_cached) _cached = buildActiveCatalog();
  return _cached;
}
