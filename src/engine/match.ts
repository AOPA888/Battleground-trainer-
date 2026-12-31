import { APM_BANNED_HERO_IDS, BASE_HERO_HEALTH, NON_TRIPLABLE_CARD_IDS, START_GOLD, TAVERN_UPGRADE_BASE_COST, getBaseMaxGoldForTurn, isHeroLegalForLobby } from './constants';
import { computeEffectiveStats, createMinionInstance, getEffectiveHeroId, getMinionDef, getMinionName, getMinionRaces, getMinionTechLevel } from './enchantments';
import { NOOP_SEASONAL_PLUGIN, type SeasonalMechanicPlugin } from './plugins/seasonalPlugin';
import { initPools, isMinionLegalForLobby, returnEliminatedPlayerToPools, returnMinionToPool, returnShopToPools, takeSpecificMinionFromPool } from './pool';
import { applyTavernBuffsToMinion, buildRecruitContext, createDefaultTurnCounters, makeUid, rollShopOffers, runEndOfTurnEffects } from './recruit';
import { createRngState, pickRandom, sampleWithoutReplacement, shuffleInPlace } from './rng';
import { simulateCombat } from './combat';
import { advanceOrGrantLockedChest, openLockedChestInHand } from './scripts/pirates';
import {
  enqueueDarkmoonPrizeT3Choice,
  enqueueMajorTrinketChoice,
  isTimewarpedCardLegalForLobby,
  openTimewarpSession,
  resolveTimewarpChoice,
  runAiTimewarp,
  triggerTimewarpedZerusStartOfTurn,
} from './timewarped';
import { runTrinketsStartOfTurn } from './trinkets';
import type { CardScriptRegistry } from './scripts/registry';
import type {
  ActiveCatalog,
  BoardSnapshotSummary,
  GameState,
  MatchConfig,
  MatchPairing,
  PlayerState,
} from './types';

const AI_NAMES = ['鲍勃学徒', '旅店老客', '酒馆大厨', '黑铁工匠', '达拉然法师', '暴风城卫兵', '藏宝海湾水手'];

export function createMatch(
  config: MatchConfig,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): GameState {
  const rng = createRngState(config.seed);
  const { minionPool, minionPoolMax, spellPool, spellPoolMax } = initPools(catalog, config.activeTribes);

  const legalHeroIds = catalog.heroes
    .filter((h) => {
      if (config.apmPracticeMode && APM_BANNED_HERO_IDS.has(h.id)) return false;
      return isHeroLegalForLobby(h.id, config.activeTribes);
    })
    .map((h) => h.id);
  let heroSelectOptions: string[] = [];
  if (config.heroSelectMode === 'pick4') {
    heroSelectOptions = sampleWithoutReplacement(rng, legalHeroIds, Math.min(4, legalHeroIds.length));
  } else if (config.heroSelectMode === 'pick2') {
    heroSelectOptions = sampleWithoutReplacement(rng, legalHeroIds, Math.min(2, legalHeroIds.length));
  } else {
    heroSelectOptions = [...legalHeroIds];
  }

  const players: PlayerState[] = [];
  const oldGodOptions = [
    { id: 'BGFYM_000', threshold: 4 }, // 克苏恩
    { id: 'BGFYM_009', threshold: 3 }, // 恩佐斯
    { id: 'BGFYM_011', threshold: 4 }, // 亚煞极
  ];
  const hasAberration = config.activeTribes.includes('ABERRATION');
  const playerCount = config.apmPracticeMode ? 2 : 8;
  for (let i = 0; i < playerCount; i++) {
    const isHuman = i === 0;
    const preselectedOg =
      isHuman && hasAberration && config.preselectedOldGodId
        ? oldGodOptions.find((o) => o.id === config.preselectedOldGodId)
        : undefined;
    const og = hasAberration ? (preselectedOg ?? pickRandom(rng, oldGodOptions)) : undefined;
    const persistentData: Record<string, number | string | boolean> = og
      ? { oldGodId: og.id, oldGodAtk: 1, oldGodHp: 1, oldGodThreshold: og.threshold }
      : {};
    players.push({
      id: isHuman ? 'player_human' : `player_ai_${i}`,
      seatIndex: i,
      name: isHuman ? '你' : config.apmPracticeMode ? '试炼强敌' : AI_NAMES[i - 1] ?? `对手 ${i}`,
      isHuman,
      aiDifficulty: isHuman ? undefined : config.apmPracticeMode || config.maxCapMode ? 'high' : config.aiDifficulty,
      heroId: '',
      heroPowerUsedThisTurn: false,
      heroPowerUsesLeft: 1,
      heroPowerCustomData: {},
      health: BASE_HERO_HEALTH,
      maxHealth: BASE_HERO_HEALTH,
      armor: 0,
      tavernTier: 1,
      upgradeCost: TAVERN_UPGRADE_BASE_COST[1],
      gold: START_GOLD,
      maxGold: START_GOLD,
      bonusMaxGold: 0,
      bonusGoldNextTurn: 0,
      board: [],
      hand: [],
      shop: [],
      shopFrozen: false,
      tavernBuffAttack: 0,
      tavernBuffHealth: 0,
      triplesCount: 0,
      winStreak: 0,
      lastOpponentId: null,
      recentCombats: [],
      lastKnownBoard: null,
      scoutedByHumanBoard: null,
      eliminatedTurn: null,
      placement: null,
      pendingChoices: [],
      turnCounters: createDefaultTurnCounters(),
      persistentData,
    });
  }

  const state: GameState = {
    version: 1,
    phase: 'HERO_SELECT',
    config,
    rng,
    uidCounter: 1,
    turn: 0,
    activeTribes: config.activeTribes,
    players,
    humanPlayerId: 'player_human',
    heroSelectOptions,
    minionPool,
    minionPoolMax,
    spellPool,
    spellPoolMax,
    pairings: [],
    lastHumanCombat: null,
    lastCombatHistory: [],
    recruitLog: [],
    seasonalData: {},
  };

  seasonalPlugin.onMatchInit?.(state, catalog);

  if (config.heroSelectMode === 'any' && config.preselectedHeroId && catalog.heroById[config.preselectedHeroId]) {
    selectHumanHero(state, config.preselectedHeroId, catalog, registry, undefined, seasonalPlugin);
  }

  return state;
}

interface ApmArchetypeSpec {
  id: string;
  name: string;
  slots: Array<{ cardId: string; initKeywords?: Array<'DIVINE_SHIELD' | 'TAUNT' | 'REBORN' | 'WINDFURY'> }>;
  /** Slot indices upgraded to Golden at ticks 3, 4, 5, 6, 7, 8 */
  goldenOrder: number[];
  /** Optional keyword granted at a specific tick */
  milestoneKeywords?: Array<{ tick: number; slotIndex: number; keyword: 'DIVINE_SHIELD' | 'TAUNT' | 'REBORN' | 'WINDFURY' }>;
  /** Extra per-turn organic conditioning for combat-driven or battlecry-driven comps */
  extraTurnRamp?: { startTick: number; attackPerTick: number; healthPerTick: number; onlyTribe?: string };
}

const APM_SCALING_ARCHETYPES: ApmArchetypeSpec[] = [
  {
    id: 'apm_quilboar_gem',
    name: '瞎眼宝石猪',
    slots: [
      { cardId: 'BG23_318' }, // 莽神火车王
      { cardId: 'BG23_017' }, // 鲜血勇士（六本宝石质量猪，左邻小瞎眼）
      { cardId: 'BG22_403' }, // 小瞎眼（回合结束触发相邻战吼）
      { cardId: 'BG23_017' }, // 鲜血勇士（右邻小瞎眼）
      { cardId: 'BG35_431' }, // 大地之歌萨满祭司（六本回合结束猪）
      { cardId: 'BG_LOE_077' }, // 布莱恩·铜须
      { cardId: 'BG26_ICC_901' }, // 达卡莱附魔师
    ],
    goldenOrder: [1, 4, 2, 5, 6, 0, 3],
    milestoneKeywords: [
      { tick: 2, slotIndex: 4, keyword: 'REBORN' },
      { tick: 2, slotIndex: 4, keyword: 'DIVINE_SHIELD' },
      { tick: 2, slotIndex: 4, keyword: 'TAUNT' },
    ],
  },
  {
    id: 'apm_parrot_overflow',
    name: '鹦鹉挤爆流',
    slots: [
      { cardId: 'BGS_078' }, // 巨大的金刚鹦鹉（进击触发最左亡语）
      { cardId: 'BG28_300' }, // 无害的骨颅（无嘲讽，被惊悚管理员+巴琳达每回合贴满邪恶仪式骷髅亡语）
      { cardId: 'BG37_871', initKeywords: ['TAUNT'] }, // 惊悚管理员（四本发动，自带嘲讽：对另一个亡灵施放邪恶仪式）
      { cardId: 'BG35_883' }, // 巴琳达·斯通赫尔斯（以友方随从为目标的法术施放两次）
      { cardId: 'BG30_129' }, // 古墓捣蛋鬼（溢出永久 +3/+2）
      { cardId: 'BG30_124' }, // 雷鸣憎恶（亡灵溢出永久 +9/+9）
      { cardId: 'BG25_354' }, // 提图斯·瑞文戴尔
    ],
    goldenOrder: [0, 4, 2, 3, 6, 5, 1],
    milestoneKeywords: [
      { tick: 2, slotIndex: 1, keyword: 'REBORN' },
      { tick: 3, slotIndex: 0, keyword: 'REBORN' },
    ],
    extraTurnRamp: { startTick: 3, attackPerTick: 2, healthPerTick: 2 },
  },
  {
    id: 'apm_murloc_murkeye',
    name: '瞎眼黑客鱼',
    slots: [
      { cardId: 'BG34_142' }, // 狂热变装鱼人（圣盾）
      { cardId: 'BG31_149', initKeywords: ['TAUNT'] }, // 气泡枪手（一本战吼鱼，左邻小瞎眼，每回合刷更多额外关键词）
      { cardId: 'BG22_403' }, // 小瞎眼
      { cardId: 'BG31_148' }, // 黑客鱼人（右邻小瞎眼）
      { cardId: 'BG22_403' }, // 小瞎眼（第二只小瞎眼，叠加触发相邻黑客鱼人战吼）
      { cardId: 'BG_LOE_077' }, // 布莱恩·铜须
      { cardId: 'BG26_ICC_901' }, // 达卡莱附魔师
    ],
    goldenOrder: [3, 2, 5, 6, 1, 4, 0],
    milestoneKeywords: [
      { tick: 3, slotIndex: 2, keyword: 'DIVINE_SHIELD' },
      { tick: 4, slotIndex: 3, keyword: 'DIVINE_SHIELD' },
    ],
  },
  {
    id: 'apm_dragon_nether',
    name: '虚空发育龙',
    slots: [
      { cardId: 'BG24_500' }, // 琥珀卫士（嘲讽，战斗开始给龙圣盾）
      { cardId: 'BG37_Giant_401' }, // 时空扭曲高效机师（每回合手动发动触发所有随从回合结束效果）
      { cardId: 'BG24_003' }, // 虚空幼龙（回合结束成长并永久提升）
      { cardId: 'BG24_003' }, // 虚空幼龙
      { cardId: 'BG31_301' }, // 高效机师（每回合发动触发虚空幼龙回合结束效果）
      { cardId: 'BG37_012' }, // 暮光截击飞龙（优质龙胚子）
      { cardId: 'BG26_ICC_901' }, // 达卡莱附魔师
    ],
    goldenOrder: [2, 3, 6, 4, 1, 0, 5],
    milestoneKeywords: [
      { tick: 3, slotIndex: 2, keyword: 'DIVINE_SHIELD' },
      { tick: 5, slotIndex: 3, keyword: 'DIVINE_SHIELD' },
    ],
  },
];

function initApmScalingOpponent(
  state: GameState,
  opp: PlayerState,
  human: PlayerState,
  catalog: ActiveCatalog,
  avoidArchetypeId?: string,
): void {
  const legalHeroes = catalog.heroes.filter((h) => {
    if (h.id === human.heroId) return false;
    return isHeroLegalForLobby(h.id, state.activeTribes);
  });
  const pickedHero = pickRandom(state.rng, legalHeroes.length > 0 ? legalHeroes : catalog.heroes);
  const availableArchs = APM_SCALING_ARCHETYPES.filter((a) => a.id !== avoidArchetypeId);
  const arch = pickRandom(state.rng, availableArchs.length > 0 ? availableArchs : APM_SCALING_ARCHETYPES) ?? APM_SCALING_ARCHETYPES[0];

  if (pickedHero) {
    opp.heroId = pickedHero.id;
    opp.name = `${pickedHero.name} · ${arch.name}`;
  } else {
    opp.name = `试炼强敌 · ${arch.name}`;
  }
  // 倒转练习模式：对手固定 60 滴血（0 护甲），打死即胜利
  opp.health = 60;
  opp.maxHealth = 60;
  opp.armor = 0;
  opp.eliminatedTurn = null;
  opp.placement = null;
  opp.tavernTier = Math.min(6, Math.max(human.tavernTier, 4));
  opp.upgradeCost = TAVERN_UPGRADE_BASE_COST[opp.tavernTier] ?? 0;

  // Reset per-opponent scaling state for a clean Turn-1 start
  opp.tavernBuffAttack = 0;
  opp.tavernBuffHealth = 0;
  opp.persistentData.bloodGemBonusAtk = 0;
  opp.persistentData.bloodGemBonusHp = 0;
  opp.persistentData.undeadArmyAtk = 0;
  opp.persistentData.apmArchetypeId = arch.id;
  opp.persistentData.apmArchetypeName = arch.name;
  opp.persistentData.apmGrowthTicks = 0;

  // 倒转练习模式：对手第 1 回合至少 3 个金色随从（取 goldenOrder 前 3 个核心位）
  const initGoldenSet = new Set(arch.goldenOrder.slice(0, 3));
  const newBoard: PlayerState['board'] = [];
  for (let i = 0; i < arch.slots.length; i++) {
    const slot = arch.slots[i];
    if (!catalog.minionById[slot.cardId] && !catalog.timewarpedMinionById[slot.cardId]) continue;
    const isGolden = initGoldenSet.has(i);
    const inst = createMinionInstance(makeUid(state, 'apmo'), catalog, slot.cardId, isGolden);
    if (slot.initKeywords && slot.initKeywords.length > 0) {
      inst.permanentEnchantments.push({
        id: makeUid(state, 'apmk'),
        sourceName: arch.name,
        attack: 0,
        health: 0,
        keywords: [...slot.initKeywords],
      });
    }
    newBoard.push(inst);
  }
  opp.board = newBoard;
  opp.lastKnownBoard = captureBoardSummary(state, opp, catalog);
}

function growApmScalingOpponent(
  state: GameState,
  opp: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  const archId = String(opp.persistentData.apmArchetypeId ?? '');
  const arch = APM_SCALING_ARCHETYPES.find((a) => a.id === archId);
  if (!arch) return;

  const ticks = Number(opp.persistentData.apmGrowthTicks ?? 0) + 1;
  opp.persistentData.apmGrowthTicks = ticks;
  opp.tavernTier = Math.min(6, Math.max(opp.tavernTier, 4 + Math.floor(ticks / 2)));

  // 倒转练习模式：第 2 回合起对手全金（ticks === 1 保留开局 3 金，ticks >= 2 全部镀金）
  if (ticks >= 2) {
    for (const m of opp.board) {
      if (!m.isGolden) {
        const def = catalog.minionById[m.cardId];
        m.isGolden = true;
        if (def) {
          m.baseAttack = def.goldenAttack ?? def.attack * 2;
          m.baseHealth = def.goldenHealth ?? def.health * 2;
        } else {
          m.baseAttack *= 2;
          m.baseHealth *= 2;
        }
      }
    }
  }

  // Milestone keywords (e.g., Divine Shield on Earthmother, Reborn on Rat Boss / Macaw)
  if (arch.milestoneKeywords) {
    for (const mk of arch.milestoneKeywords) {
      if (mk.tick === ticks) {
        const m = opp.board[mk.slotIndex];
        if (m) {
          m.permanentEnchantments.push({
            id: makeUid(state, 'apmkw'),
            sourceName: `${arch.name}强化`,
            attack: 0,
            health: 0,
            keywords: [mk.keyword],
          });
        }
      }
    }
  }

  // Trigger archetype-specific active abilities before EOT (e.g., 惊悚管理员+巴琳达贴骷髅, 高效机师手动触发虚空幼龙)
  const ctx = buildRecruitContext(state, opp, catalog, registry);
  if (arch.id === 'apm_parrot_overflow') {
    const admin = opp.board.find((m) => m.cardId === 'BG37_871');
    const targetUndead = opp.board.find((m) => m.cardId === 'BG28_300') ?? opp.board.find((m) => m.uid !== admin?.uid && m.cardId !== 'BGS_078');
    if (admin && targetUndead) {
      const before = Number(targetUndead.customData.extraSkeletonDeathrattles ?? 0);
      registry.minions.BG37_871?.onActivate?.(ctx, admin, targetUndead.uid);
      const after = Number(targetUndead.customData.extraSkeletonDeathrattles ?? 0);
      state.recruitLog.push(`[T${state.turn}] 【倒转对手】${admin.isGolden ? '金色' : ''}惊悚管理员发动邪恶仪式 → 无害的骨颅（骷髅亡语 ${before} → ${after} 层）`);
    }
  } else if (arch.id === 'apm_dragon_nether') {
    const twEng = opp.board.find((m) => m.cardId === 'BG37_Giant_401');
    if (twEng) {
      registry.minions.BG37_Giant_401?.onActivate?.(ctx, twEng);
      state.recruitLog.push(`[T${state.turn}] 【倒转对手】${twEng.isGolden ? '金色' : ''}时空扭曲高效机师手动发动 → 触发全体随从回合结束效果${twEng.isGolden ? '两次' : ''}`);
    }
    const eng = opp.board.find((m) => m.cardId === 'BG31_301');
    const nether = opp.board.find((m) => m.cardId === 'BG24_003');
    if (eng && nether) {
      const beforeAtk = Number(nether.customData.netherExtraAtk ?? 0);
      const beforeHp = Number(nether.customData.netherExtraHp ?? 0);
      registry.minions.BG31_301?.onActivate?.(ctx, eng, nether.uid);
      const afterAtk = Number(nether.customData.netherExtraAtk ?? 0);
      const afterHp = Number(nether.customData.netherExtraHp ?? 0);
      state.recruitLog.push(`[T${state.turn}] 【倒转对手】${eng.isGolden ? '金色' : ''}高效机师手动发动 → 触发虚空幼龙回合结束效果（+${beforeAtk}/+${beforeHp} → +${afterAtk}/+${afterHp}）`);
    }
  }

  // Run genuine End-of-Turn engine scripts (Murk-Eye + Blood Gem + Earthmother + Brann + Drakkari / Nether Drake / Hackerfin)
  runEndOfTurnEffects(state, opp, catalog, registry);

  if (arch.id === 'apm_quilboar_gem') {
    state.recruitLog.push(`[T${state.turn}] 【倒转对手】瞎眼宝石猪自动结算小瞎眼 + 鲜血勇士 + 大地之歌 + 铜须 + 达卡莱`);
  } else if (arch.id === 'apm_murloc_murkeye') {
    state.recruitLog.push(`[T${state.turn}] 【倒转对手】瞎眼黑客鱼自动结算双小瞎眼 + 气泡枪手 + 黑客鱼人 + 铜须 + 达卡莱`);
  }

  // Additional organic turn ramp for combat-driven (鹦鹉挤爆) or battlecry-driven (卡雷龙) archetypes
  if (arch.extraTurnRamp && ticks >= arch.extraTurnRamp.startTick) {
    const { attackPerTick, healthPerTick, onlyTribe } = arch.extraTurnRamp;
    const scale = ticks - arch.extraTurnRamp.startTick + 1;
    for (const m of opp.board) {
      const def = catalog.minionById[m.cardId];
      if (onlyTribe && def && !def.races.includes(onlyTribe) && !def.races.includes('ALL')) continue;
      m.permanentEnchantments.push({
        id: makeUid(state, 'apmr'),
        sourceName: `${arch.name}发育`,
        attack: attackPerTick * scale,
        health: healthPerTick * scale,
      });
    }
  }

  opp.lastKnownBoard = captureBoardSummary(state, opp, catalog);
}

function initPlayerHero(player: PlayerState, heroId: string, catalog: ActiveCatalog, registry: CardScriptRegistry): void {
  const heroDef = catalog.heroById[heroId];
  player.heroId = heroId;
  player.health = heroDef?.health ?? BASE_HERO_HEALTH;
  player.maxHealth = heroDef?.health ?? BASE_HERO_HEALTH;
  player.armor = heroDef?.armor ?? 0;
  const heroSc = registry.heroes[heroId];
  player.heroPowerUsesLeft = heroSc?.usesPerTurn ?? 1;
  heroSc?.onGameInit?.(player, catalog);
}

export function selectHumanHero(
  state: GameState,
  heroId: string,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  runAiTurn?: (state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry) => void,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): void {
  if (state.phase !== 'HERO_SELECT') return;
  const human = state.players.find((p) => p.isHuman)!;
  initPlayerHero(human, heroId, catalog, registry);

  const remaining = catalog.heroes.map((h) => h.id).filter((id) => id !== heroId);
  shuffleInPlace(state.rng, remaining);
  let rIdx = 0;
  for (const p of state.players) {
    if (p.isHuman) continue;
    const picked = remaining[rIdx % remaining.length] ?? heroId;
    rIdx++;
    initPlayerHero(p, picked, catalog, registry);
  }

  // 倒转练习模式 (1v1): 应用自选酒馆等级与初始阵容（1-7个普通/金色随从）
  if (state.config.apmPracticeMode) {
    const startTier = Math.max(1, Math.min(6, state.config.apmStartTier ?? 5));
    human.tavernTier = startTier;
    human.upgradeCost = TAVERN_UPGRADE_BASE_COST[startTier] ?? 0;
    const startBoard = (state.config.apmStartBoard ?? []).slice(0, 7);
    for (const item of startBoard) {
      if (!getMinionDef(catalog, item.cardId)) continue;
      const inst = createMinionInstance(makeUid(state, 'apm'), catalog, item.cardId, !!item.isGolden);
      human.board.push(inst);
      const curPool = state.minionPool[item.cardId] ?? 0;
      if (curPool > 0) {
        state.minionPool[item.cardId] = Math.max(0, curPool - (item.isGolden ? 3 : 1));
      }
    }
    const startSpells = (state.config.apmStartSpells ?? []).slice(0, 10);
    if (startSpells.length > 0) {
      const ctx = buildRecruitContext(state, human, catalog, registry);
      for (const spellId of startSpells) {
        if (catalog.timewarpedSpellById[spellId]) {
          ctx.addSpellToHand(human, spellId, undefined, { allowOverflow: true });
        }
      }
    }
    const opp = state.players.find((p) => !p.isHuman);
    if (opp) {
      initApmScalingOpponent(state, opp, human, catalog);
    }
  }

  startRecruitTurn(state, catalog, registry, runAiTurn, seasonalPlugin);
}

function generatePairings(state: GameState): MatchPairing[] {
  const living = state.players.filter((p) => p.eliminatedTurn === null);
  if (living.length <= 1) return [];

  const pairings: MatchPairing[] = [];
  const pool = shuffleInPlace(state.rng, living.slice());

  // If odd living count, assign the most recently eliminated player as Kel'Thuzad Ghost
  if (pool.length % 2 === 1) {
    const deadWithBoard = state.players
      .filter((p) => p.eliminatedTurn !== null && p.lastKnownBoard)
      .sort((a, b) => (b.eliminatedTurn ?? 0) - (a.eliminatedTurn ?? 0));
    const deadAny = state.players
      .filter((p) => p.eliminatedTurn !== null)
      .sort((a, b) => (b.eliminatedTurn ?? 0) - (a.eliminatedTurn ?? 0));
    // Pick a player who hasn't recently fought ghost if possible
    const ghostVictimIdx = Math.max(0, pool.findIndex((p) => p.lastOpponentId !== '__GHOST__'));
    const [victim] = pool.splice(ghostVictimIdx >= 0 ? ghostVictimIdx : 0, 1);
    const ghostPlayer = deadWithBoard[0] ?? deadAny[0] ?? pickRandom(state.rng, state.players.filter((p) => p.id !== victim.id))!;
    pairings.push({
      playerAId: victim.id,
      playerBId: ghostPlayer.id,
      isGhost: true,
      ghostName: `${ghostPlayer.name}（克尔苏加德）`,
    });
  }

  // Pair remaining players, lightly avoiding immediate repeats
  while (pool.length >= 2) {
    const a = pool.shift()!;
    let matchIdx = pool.findIndex((b) => b.id !== a.lastOpponentId && a.id !== b.lastOpponentId);
    if (matchIdx < 0) matchIdx = 0;
    const [b] = pool.splice(matchIdx, 1);
    pairings.push({
      playerAId: a.id,
      playerBId: b.id,
      isGhost: false,
    });
  }

  return pairings;
}

export function reconstructGhostPlayer(
  sideB: PlayerState,
  turn: number,
  catalog: ActiveCatalog,
): PlayerState {
  if (sideB.board.length > 0 || !sideB.lastKnownBoard || sideB.lastKnownBoard.minions.length === 0) {
    return sideB;
  }
  return {
    ...sideB,
    persistentData: {
      ...sideB.persistentData,
      undeadArmyAtk: 0,
      undeadArmyHp: 0,
      astralAutomatonSummoned: 0,
      goldrinnAtk: 0,
      goldrinnHp: 0,
      totalHeroDamageTaken: 0,
      totalCardsDiscarded: 0,
    },
    board: sideB.lastKnownBoard.minions.map((bm, idx) =>
      createMinionInstance(`ghost_${turn}_${idx}`, catalog, bm.cardId, bm.isGolden, {
        baseAttack: bm.attack,
        baseHealth: bm.health,
        baseKeywords: [...bm.keywords],
        techLevelOverride: bm.techLevel,
        racesOverride: [...bm.races],
        nameOverride: bm.name,
      }),
    ),
  };
}

export function startRecruitTurn(
  state: GameState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  runAiTurn?: (state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry) => void,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): void {
  state.turn += 1;
  state.phase = 'RECRUIT';

  for (const p of state.players) {
    if (p.eliminatedTurn !== null) continue;

    // 1) Update gold & tavern upgrade discount
    const baseMax = state.config.apmPracticeMode
      ? Math.min(10, Math.max(3, state.config.apmStartGold ?? 10))
      : getBaseMaxGoldForTurn(state.turn);
    p.maxGold = baseMax + p.bonusMaxGold;
    p.gold = p.maxGold + p.bonusGoldNextTurn;
    p.bonusGoldNextTurn = 0;

    if (state.turn > 1 && p.tavernTier < 6) {
      p.upgradeCost = Math.max(0, p.upgradeCost - 1);
    }

    // 2) Reset turn flags & temp keywords
    p.heroPowerUsedThisTurn = false;
    const heroSc = registry.heroes[p.primaryHeroPowerHeroId ?? p.heroId];
    const sousChefExtra = p.board.reduce(
      (sum, m) => sum + (m.cardId === 'BG21_HERO_020_Buddy' ? (m.isGolden ? 2 : 1) : 0),
      0,
    );
    p.heroPowerUsesLeft = (heroSc?.usesPerTurn ?? 1) + sousChefExtra;
    const hpCd = Number(p.heroPowerCustomData.cooldown ?? 0);
    if (hpCd > 0) p.heroPowerCustomData.cooldown = hpCd - 1;
    p.secondHeroPowerUsedThisTurn = false;
    p.secondHeroPowerUsesLeft = 1;
    if (p.secondHeroPowerId === 'BG28_HERO_400p' && p.secondHeroPowerCustomData) {
      const cd = Number(p.secondHeroPowerCustomData.cooldown ?? 0);
      if (cd > 0) p.secondHeroPowerCustomData.cooldown = cd - 1;
    }
    // Clear expired one-shot "next combat" hero power flags so they never linger across turns
    delete p.heroPowerCustomData.rafaamActive;
    delete p.heroPowerCustomData.tavishCardId;
    delete p.heroPowerCustomData.yshaarjReady;
    delete p.heroPowerCustomData.brukanElem;
    delete p.heroPowerCustomData.teronTargetUid;
    if (p.secondHeroPowerCustomData) {
      delete p.secondHeroPowerCustomData.targetUid;
    }

    const prevWon = p.turnCounters.wonLastCombat;
    const prevDmg = p.turnCounters.damageTakenLastCombat;
    p.turnCounters = createDefaultTurnCounters();
    p.turnCounters.wonLastCombat = prevWon;
    p.turnCounters.damageTakenLastCombat = prevDmg;

    // Expire temporary keywords (元素祈咒), copied deathrattles (狡诈的变色龙) & per-turn activation flags
    for (const m of p.board) {
      m.tempKeywordsUntilNextTurn = [];
      m.customData.activatedThisTurn = false;
      m.customData.boneSpellsThisTurn = 0;
      m.customData.oozeSpellsThisTurn = 0;
      m.customData.centurionUsedThisTurn = 0;
      m.customData.boarResilientUsed = 0;
      m.customData.cultistUsed = 0;
      m.customData.zerusTransformedThisTurn = false;
      delete m.customData.copiedDeathrattleCardId;
      delete m.customData.copiedDeathrattleCardIdsJson;
      delete m.customData.copiedGraveCardId;
      delete m.customData.copiedGraveSnapshotJson;
      delete m.customData.teronMarked;
      // Dark Gift: 正在孵化 (2-turn countdown -> double stats)
      const incTurns = Number(m.customData.dgIncubationTurns ?? 0);
      if (incTurns > 0) {
        const nextInc = incTurns - 1;
        m.customData.dgIncubationTurns = nextInc;
        if (nextInc === 0) {
          const eff = computeEffectiveStats(m, p, p.board, false, catalog);
          m.permanentEnchantments.push({
            id: makeUid(state, 'enc'),
            sourceName: '黑暗之赐·正在孵化',
            attack: eff.attack,
            health: eff.maxHealth,
          });
        }
      }
      // Dark Gift: 时光倒转 (EoT triggers again at start of turn — run after shop refresh below)
    }

    // Apply carried-over free refreshes from combat (e.g., Dark Gift 刷新眼界) & permanent per-turn free refreshes (摇起来吧 / 酒水免单)
    const carriedFreeRefreshes = Number(p.persistentData.nextTurnFreeRefreshes ?? 0);
    if (carriedFreeRefreshes > 0) {
      p.turnCounters.nextRefreshFreeCount += carriedFreeRefreshes;
      p.persistentData.nextTurnFreeRefreshes = 0;
    }
    const perTurnFreeRefreshes = Number(p.persistentData.perTurnFreeRefreshes ?? 0);
    if (perTurnFreeRefreshes > 0) {
      p.turnCounters.nextRefreshFreeCount += perTurnFreeRefreshes;
    }

    // Unlock locked hand cards (搜寻时光 BG34_330), tick per-card piggy bonus & reset hand Timewarped Zerus turn flag
    const newlyUnlockedCardIds: string[] = [];
    for (const hc of p.hand) {
      if (hc.lockedTurns && hc.lockedTurns > 0) {
        hc.lockedTurns = Math.max(0, hc.lockedTurns - 1);
        if (hc.lockedTurns === 0 && hc.kind === 'MINION' && hc.minion && !hc.minion.isGolden && !NON_TRIPLABLE_CARD_IDS.has(hc.minion.cardId)) {
          newlyUnlockedCardIds.push(hc.minion.cardId);
        }
      }
      if (hc.cardId === 'BG37_Giant_880') {
        hc.customData = hc.customData ?? {};
        hc.customData.piggyBonus = Number(hc.customData.piggyBonus ?? 0) + 1;
      }
      if (hc.minion) {
        hc.minion.customData.zerusTransformedThisTurn = false;
      }
    }

    // 3) Reset 舞蹈王子玛克扎尔 per-turn health refreshes
    const malchezaar = p.board.filter((m) => m.cardId === 'BG26_524');
    if (malchezaar.length > 0) {
      p.persistentData.healthRefreshesLeft = malchezaar.reduce((s, m) => s + (m.isGolden ? 4 : 2), 0);
    } else {
      p.persistentData.healthRefreshesLeft = 0;
    }

    // 4) Resolve delayed spells (慎重投资 / 自负 / 赢家的面包 / 时间管理 / 上锁宝箱)
    if (Number(p.persistentData.delayedGainGold ?? 0) > 0) {
      const g = Number(p.persistentData.delayedGainGold);
      p.gold += g;
      p.persistentData.delayedGainGold = 0;
    }
    if (p.persistentData.overconfidenceActive) {
      p.persistentData.overconfidenceActive = false;
      if (prevWon === true) p.gold += 3;
      else if (prevWon === null) p.gold += 1;
    }
    if (Number(p.persistentData.delayedTimeManagementStacks ?? 0) > 0) {
      const stacks = Number(p.persistentData.delayedTimeManagementStacks);
      for (const m of p.board) {
        m.permanentEnchantments.push({
          id: makeUid(state, 'tm'),
          sourceName: '时间管理',
          attack: 2 * stacks,
          health: 2 * stacks,
        });
      }
      p.persistentData.delayedTimeManagementStacks = 0;
    }
    // 赢家的面包 bonus
    if (prevWon === true) {
      for (const m of p.board) {
        const wb = Number(m.customData.winnersBreadPending ?? 0);
        if (wb > 0) {
          m.permanentEnchantments.push({
            id: makeUid(state, 'wb'),
            sourceName: '赢家的面包',
            attack: 4 * wb,
            health: 6 * wb,
          });
          m.customData.winnersBreadPending = 0;
        }
      }
    } else {
      for (const m of p.board) {
        if (m.customData.winnersBreadPending) m.customData.winnersBreadPending = 0;
      }
    }

    // Tick 上锁宝箱 in hand & re-check Triples for minions unlocked this turn
    const ctx = buildRecruitContext(state, p, catalog, registry);
    for (const unlockedCid of newlyUnlockedCardIds) {
      ctx.checkAndResolveTriple(p, unlockedCid);
    }
    for (let i = p.hand.length - 1; i >= 0; i--) {
      const hc = p.hand[i];
      if (hc.cardId === 'BG36_520t') {
        if (!hc.customData) hc.customData = { turnsLeft: 5 };
        const left = Number(hc.customData.turnsLeft ?? 5) - 1;
        if (left <= 0) {
          openLockedChestInHand(ctx, p, i);
        } else {
          hc.customData.turnsLeft = left;
          hc.textOverride = `无法使用。${left}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
        }
      }
    }

    // 5) Clear one-shot turn/combat flags BEFORE refreshing shop (keep permanentWisdomball intact!)
    p.persistentData.nextCombatDoubleLeftmostAtk = false;
    p.persistentData.nextCombatUpperHand = false;
    p.persistentData.helpfulRefreshesLeft = 0;
    p.persistentData.helpfulRefreshesThisTurn = false;
    p.persistentData.nextBoughtMinionStoneStacks = 0;
    p.persistentData.nextBoughtMinionStoneGolden = false;

    // 6) Refresh shop (preserving frozen offers!)
    returnShopToPools(state, p, true);
    p.shopFrozen = false;
    for (const o of p.shop) o.frozen = false;
    rollShopOffers(state, p, catalog, registry);

    // Run Dark Gift: 时光倒转 (EoT triggers again at start of turn) AFTER shop refresh over board snapshot
    for (const m of p.board.slice()) {
      if (m.customData.dgTimeTurning) {
        const rCtx = buildRecruitContext(state, p, catalog, registry);
        rCtx.triggerMinionEndOfTurn(p, m);
      }
    }

    // 6b) Repeating Timewarped start-of-turn effects
    const evolveStacks = Number(p.persistentData.twEvolveEachTurn ?? 0);
    if (evolveStacks > 0) {
      for (const offer of p.shop) {
        if (offer.kind === 'MINION' && offer.minion) {
          const curTier = catalog.minionById[offer.cardId]?.techLevel ?? 1;
          const nextTier = Math.min(6, curTier + evolveStacks);
          const pick = pickRandom(state.rng, catalog.minions.filter((m) => m.techLevel === nextTier && isMinionLegalForLobby(m, state.activeTribes)));
          if (pick) {
            if (!offer.minion.isToken) returnMinionToPool(state, offer.cardId, 1);
            takeSpecificMinionFromPool(state.minionPool, pick.id, 1);
            offer.cardId = pick.id;
            offer.frozen = false;
            const fresh = createMinionInstance(makeUid(state, 'sm'), catalog, pick.id, false);
            applyTavernBuffsToMinion(p, fresh, catalog);
            offer.minion = fresh;
          }
        }
      }
      ctx.log('时空扭曲酒馆异变：本回合酒馆随从自动进化！');
    }
    const lassoStacks = Number(p.persistentData.twLassoEachTurn ?? 0);
    for (let i = 0; i < lassoStacks; i++) {
      ctx.addSpellToHand(p, 'BG28_512');
    }
    if (Number(p.persistentData.superWinnerCountdown ?? 0) > 0) {
      const next = Number(p.persistentData.superWinnerCountdown) - 1;
      if (next <= 0) {
        p.persistentData.superWinnerCountdown = 3;
        if (p.isHuman) {
          enqueueDarkmoonPrizeT3Choice(ctx);
        }
      } else {
        p.persistentData.superWinnerCountdown = next;
      }
    }
    // Morph 时空扭曲卷轴 (BG34_Treasure_610) in hand each turn into random Minor 2-Chronum non-HP card
    for (let i = 0; i < p.hand.length; i++) {
      const hc = p.hand[i];
      if (hc.cardId === 'BG34_Treasure_610' || hc.customData?.isTwScroll) {
        const pool = catalog.timewarpedMinor.filter(
          (c) => c.cost === 2 && c.kind !== 'HERO_POWER_SPELL' && isTimewarpedCardLegalForLobby(c, state.activeTribes, true),
        );
        const pick = pickRandom(state.rng, pool);
        if (pick) {
          if (pick.kind === 'MINION') {
            p.hand[i] = {
              uid: hc.uid,
              kind: 'MINION',
              cardId: pick.id,
              cost: 0,
              minion: createMinionInstance(makeUid(state, 'm'), catalog, pick.id, false),
              customData: { isTwScroll: true },
            };
          } else {
            p.hand[i] = {
              uid: hc.uid,
              kind: 'SPELL',
              cardId: pick.id,
              cost: 0,
              nameOverride: pick.name,
              textOverride: pick.text,
              customData: { isTwScroll: true },
            };
          }
        }
      }
    }

    // 7) Fire Start of Turn hooks (Hero + Trinkets + Minions)
    heroSc?.onStartOfTurn?.(ctx);
    runTrinketsStartOfTurn(ctx);
    for (const m of p.board.slice()) {
      registry.minions[m.cardId]?.onStartOfTurn?.(ctx, m);
      if (m.magneticAttachments && m.magneticAttachments.length > 0) {
        for (const att of m.magneticAttachments) {
          const attProxy = { ...m, cardId: att.cardId, isGolden: att.isGolden };
          registry.minions[att.cardId]?.onStartOfTurn?.(ctx, attProxy);
        }
      }
    }
    ctx.checkMissions(p, 'START_OF_TURN', 1);

    // 7b) Timewarped Zerus automatic start-of-turn 1-of-2 transformation (board & unlocked hand)
    triggerTimewarpedZerusStartOfTurn(ctx, p);

    // 8) Season 15 Timewarped Tavern triggers (Turn 6 Minor, Turn 8 Murozond/Buttons, Turn 9 Major)
    // 倒转练习模式不触发大小时空（开局已可自由挑选时空酒馆随从）
    if (!state.config.apmPracticeMode) {
      if (state.turn === 6) {
        if (p.isHuman) {
          openTimewarpSession(state, p, 'MINOR', catalog);
        } else {
          runAiTimewarp(state, p, 'MINOR', catalog, registry);
        }
      } else if (state.turn === 8) {
        if (Number(p.persistentData.murozondMajorTurn ?? 0) === 8) {
          p.persistentData.murozondMajorTurn = 0;
          if (p.isHuman) {
            openTimewarpSession(state, p, 'MAJOR', catalog);
          } else {
            runAiTimewarp(state, p, 'MAJOR', catalog, registry);
          }
        }
        if (Number(p.persistentData.buttonsTrinketTurn ?? 0) === 8) {
          p.persistentData.buttonsTrinketTurn = 0;
          if (p.isHuman) {
            enqueueMajorTrinketChoice(ctx);
          } else {
            enqueueMajorTrinketChoice(ctx);
            const ch = p.pendingChoices.pop();
            if (ch?.options[0]) resolveTimewarpChoice(ctx, ch.effectKey, ch.options[0], ch.effectData);
          }
        }
      } else if (state.turn === 9) {
        if (p.isHuman) {
          openTimewarpSession(state, p, 'MAJOR', catalog);
        } else {
          runAiTimewarp(state, p, 'MAJOR', catalog, registry);
        }
      }
    } else if (state.turn === 8 && Number(p.persistentData.buttonsTrinketTurn ?? 0) === 8) {
      p.persistentData.buttonsTrinketTurn = 0;
      if (p.isHuman) {
        enqueueMajorTrinketChoice(ctx);
      }
    }
  }

  seasonalPlugin.onRecruitTurnStart?.(state, catalog);

  // Pair opponents for this turn
  state.pairings = generatePairings(state);

  // Execute all 7 AI players' recruit turns immediately so live pool counts & scouting reflect reality!
  if (runAiTurn) {
    for (const p of state.players) {
      if (p.isHuman || p.eliminatedTurn !== null) continue;
      runAiTurn(state, p, catalog, registry);
      runEndOfTurnEffects(state, p, catalog, registry);
    }
  }
}

function captureBoardSummary(state: GameState, player: PlayerState, catalog: ActiveCatalog): BoardSnapshotSummary {
  const tribeCounts: Record<string, number> = {};
  const minions = player.board.map((m) => {
    const st = computeEffectiveStats(m, player, player.board, false, catalog);
    const races = getMinionRaces(m, catalog);
    for (const r of races) {
      tribeCounts[r] = (tribeCounts[r] ?? 0) + 1;
    }
    return {
      cardId: m.cardId,
      name: getMinionName(m, catalog),
      isGolden: m.isGolden,
      attack: st.attack,
      health: st.maxHealth,
      keywords: st.keywords,
      techLevel: getMinionTechLevel(m, catalog),
      races,
    };
  });
  const primaryTribe =
    Object.entries(tribeCounts)
      .filter(([r]) => r !== 'NEUTRAL' && r !== 'ALL')
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    turn: state.turn,
    tribeCounts,
    primaryTribe,
    minions,
  };
}

export function applyHeroCombatDamage(player: PlayerState, dmg: number): { lethal: boolean; damageDealt: number } {
  if (dmg <= 0 || player.infiniteHealth) return { lethal: false, damageDealt: 0 };
  if (player.persistentData.iceBlockActive && dmg >= player.health + player.armor) {
    player.persistentData.iceBlockActive = false;
    return { lethal: false, damageDealt: 0 };
  }
  // Armor damage also counts as hero damage taken (e.g., 痛苦汇集者 BG37_007)
  player.persistentData.totalHeroDamageTaken = Number(player.persistentData.totalHeroDamageTaken ?? 0) + dmg;
  if (player.armor >= dmg) {
    player.armor -= dmg;
  } else {
    const rem = dmg - player.armor;
    player.armor = 0;
    player.health = Math.max(0, player.health - rem);
  }
  return { lethal: player.health <= 0, damageDealt: dmg };
}

function applyPermanentDeltas(
  state: GameState,
  player: PlayerState,
  deltas: NonNullable<GameState['lastHumanCombat']>['permanentDeltasA'],
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  const ctx = buildRecruitContext(state, player, catalog, registry);
  for (const d of deltas) {
    if (d.isHand) {
      const hc = player.hand.find((h) => h.uid === d.originUid || h.minion?.uid === d.originUid);
      if (!hc) continue;
      if (hc.minion && (d.addAttack !== 0 || d.addHealth !== 0 || d.addKeywords?.length)) {
        hc.minion.permanentEnchantments.push({
          id: makeUid(state, 'pdh'),
          sourceName: d.sourceName,
          sourceCardId: d.sourceCardId,
          attack: d.addAttack,
          health: d.addHealth,
          keywords: d.addKeywords,
        });
      }
      if (d.customDataDelta) {
        if (!hc.customData) hc.customData = {};
        for (const [k, v] of Object.entries(d.customDataDelta)) {
          if (typeof v === 'number') {
            hc.customData[k] = Number(hc.customData[k] ?? 0) + v;
          } else {
            hc.customData[k] = v;
          }
        }
        if (hc.cardId === 'BG36_520t' && 'turnsLeft' in hc.customData) {
          const left = Number(hc.customData.turnsLeft ?? 5);
          if (left <= 0) {
            const hcIdx = player.hand.findIndex((x) => x.uid === hc.uid);
            if (hcIdx >= 0) openLockedChestInHand(ctx, player, hcIdx);
          } else {
            hc.customData.turnsLeft = left;
            hc.textOverride = `无法使用。${left}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
          }
        }
      }
      continue;
    }
    const m = player.board.find((x) => x.uid === d.originUid);
    if (!m) continue;
    if (d.addAttack !== 0 || d.addHealth !== 0 || d.addKeywords?.length) {
      m.permanentEnchantments.push({
        id: makeUid(state, 'pd'),
        sourceName: d.sourceName,
        sourceCardId: d.sourceCardId,
        attack: d.addAttack,
        health: d.addHealth,
        keywords: d.addKeywords,
      });
    }
    if (d.addMissionProgress) {
      m.missionProgress += d.addMissionProgress;
      if (!m.missionCompleted) {
        if (m.cardId === 'BG36_763' && m.missionProgress >= 30) {
          m.missionCompleted = true;
          const copies = m.isGolden ? 2 : 1;
          for (let i = 0; i < copies; i++) ctx.addSpellToHand(player, 'BG28_830'); // 点金之触
          ctx.log(`使命完成：财宝鹦鹉获取了 ${copies} 张点金之触！`);
        } else if (m.cardId === 'BG37_324' && m.missionProgress >= 40) {
          m.missionCompleted = true;
          const copies = m.isGolden ? 2 : 1;
          const legalT7 = catalog.tier7Minions.filter(
            (x) => x.races.length === 0 || x.races.includes('NEUTRAL') || x.races.includes('ALL') || x.races.some((r) => state.activeTribes.includes(r)),
          );
          const pool = legalT7.length > 0 ? legalT7 : catalog.tier7Minions;
          for (let i = 0; i < copies; i++) {
            const t7 = pickRandom(state.rng, pool);
            if (t7) ctx.addMinionToHand(player, t7.id, false);
          }
          ctx.log(`使命完成：罗缇获取了 ${copies} 张等级 7 随从！`);
        } else if (m.cardId === 'BG37_863' && m.missionProgress >= 15) {
          m.missionCompleted = true;
          const copies = m.isGolden ? 2 : 1;
          for (let i = 0; i < copies; i++) ctx.addSpellToHand(player, 'BGS_Treasures_030'); // 布莱恩的好戏
          ctx.log(`使命完成：灰雾渗透者获取了 ${copies} 张布莱恩的好戏！`);
        } else if (m.cardId === 'BG37_042' && m.missionProgress >= 15) {
          m.missionCompleted = true;
          const b = m.isGolden ? 20 : 10;
          player.persistentData.undeadArmyAtk = Number(player.persistentData.undeadArmyAtk ?? 0) + b;
          ctx.log(`使命完成：地穴爬行者使你的亡灵永久拥有 +${b} 攻击力！`);
        } else if (m.cardId === 'BG37_516' && m.missionProgress >= 15) {
          m.missionCompleted = true;
          const b = m.isGolden ? 10 : 5;
          player.persistentData.spellBonusAtk = Number(player.persistentData.spellBonusAtk ?? 0) + b;
          player.persistentData.spellBonusHp = Number(player.persistentData.spellBonusHp ?? 0) + b;
          ctx.log(`使命完成：时空扭曲刀客使你的酒馆法术永久 +${b}/+${b}！`);
        }
      }
    }
    if (d.customDataDelta) {
      for (const [k, v] of Object.entries(d.customDataDelta)) {
        if (typeof v === 'number') {
          m.customData[k] = Number(m.customData[k] ?? 0) + v;
        } else {
          m.customData[k] = v;
        }
      }
    }
    if (d.setMissionCompleted) m.missionCompleted = true;
  }
}

export function endHumanRecruitAndRunCombats(
  state: GameState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): void {
  if (state.phase !== 'RECRUIT') return;
  const human = state.players.find((p) => p.isHuman)!;

  // Trigger human End-of-Turn effects (if not already applied immediately on Recruit screen)
  if (human.persistentData._eotAlreadyRanThisTurn) {
    human.persistentData._eotAlreadyRanThisTurn = false;
  } else {
    runEndOfTurnEffects(state, human, catalog, registry);
  }
  seasonalPlugin.onRecruitTurnEnd?.(state, catalog);

  // 倒转练习模式 (1v1)：每回合按本局锁定的发育阵容从第 1 回合起真实成长
  if (state.config.apmPracticeMode) {
    const opp = state.players.find((p) => !p.isHuman);
    if (opp && opp.eliminatedTurn === null) {
      growApmScalingOpponent(state, opp, catalog, registry);
    }
  }

  // Snapshot all living boards for scouting
  for (const p of state.players) {
    if (p.eliminatedTurn === null) {
      p.lastKnownBoard = captureBoardSummary(state, p, catalog);
    }
  }

  const livingCountBefore = state.players.filter((p) => p.eliminatedTurn === null).length;
  const preCombatEffectiveHp = new Map<string, number>();
  for (const p of state.players) {
    preCombatEffectiveHp.set(p.id, p.health + p.armor);
  }
  const eliminatedThisTurn: PlayerState[] = [];

  for (const pairing of state.pairings) {
    const pA = state.players.find((p) => p.id === pairing.playerAId)!;
    const pB = state.players.find((p) => p.id === pairing.playerBId)!;
    if (pA.eliminatedTurn !== null) continue;

    const isHumanMatch = pA.isHuman || pB.isHuman;
    // Ensure human is ALWAYS side A in the recorded combat result!
    const sideA = pB.isHuman ? pB : pA;
    const sideB = pB.isHuman ? pA : pB;
    const isGhost = pairing.isGhost;

    // Reconstruct ghost fighter board from lastKnownBoard (eliminated players returned minions to pool)
    const combatSideB: PlayerState = isGhost ? reconstructGhostPlayer(sideB, state.turn, catalog) : sideB;

    const result = simulateCombat(sideA, combatSideB, catalog, registry, state.rng, state.turn, livingCountBefore, {
      recordEvents: isHumanMatch,
      isGhost,
      activeTribes: state.activeTribes,
    });

    const outcomeA: 'WIN' | 'TIE' | 'LOSS' =
      result.winnerId === null ? 'TIE' : result.winnerId === sideA.id ? 'WIN' : 'LOSS';
    const outcomeB: 'WIN' | 'TIE' | 'LOSS' =
      result.winnerId === null ? 'TIE' : result.winnerId === sideB.id ? 'WIN' : 'LOSS';

    // Apply hero damage FIRST so Ice Block (0 actual damage) is accurately reflected in combat history
    let actualDamage = result.cappedDamage;
    if (result.winnerId === sideA.id && !isGhost) {
      const dmgRes = applyHeroCombatDamage(sideB, result.cappedDamage);
      actualDamage = dmgRes.damageDealt;
      if (dmgRes.lethal) eliminatedThisTurn.push(sideB);
    } else if (result.winnerId !== null && result.winnerId !== sideA.id) {
      const dmgRes = applyHeroCombatDamage(sideA, result.cappedDamage);
      actualDamage = dmgRes.damageDealt;
      if (dmgRes.lethal) eliminatedThisTurn.push(sideA);
    } else if (result.winnerId === null) {
      actualDamage = 0;
    }

    sideA.recentCombats = [
      {
        turn: state.turn,
        opponentName: isGhost ? pairing.ghostName ?? sideB.name : sideB.name,
        opponentHeroId: sideB.heroId,
        isGhost,
        outcome: outcomeA,
        damage: actualDamage,
      },
      ...(sideA.recentCombats ?? []),
    ].slice(0, 3);
    if (!isGhost) {
      sideB.recentCombats = [
        {
          turn: state.turn,
          opponentName: sideA.name,
          opponentHeroId: sideA.heroId,
          isGhost: false,
          outcome: outcomeB,
          damage: actualDamage,
        },
        ...(sideB.recentCombats ?? []),
      ].slice(0, 3);
    }

    if (isHumanMatch) {
      sideB.scoutedByHumanBoard = captureBoardSummary(state, combatSideB, catalog);
      state.lastHumanCombat = result;
      state.lastCombatHistory.push({
        turn: state.turn,
        opponentName: isGhost ? pairing.ghostName ?? sideB.name : sideB.name,
        opponentHeroId: sideB.heroId,
        isGhost,
        outcome: outcomeA,
        damage: actualDamage,
      });
    }

    // Apply persistentDataPatch FIRST so permanent quest rewards inside applyPermanentDeltas are NEVER clobbered!
    if (result.persistentDataPatchA) {
      Object.assign(sideA.persistentData, result.persistentDataPatchA);
      const cbGoldA = Number(sideA.persistentData.combatBonusMaxGold ?? 0);
      if (cbGoldA > 0) {
        sideA.bonusMaxGold += cbGoldA;
        sideA.persistentData.combatBonusMaxGold = 0;
      }
    }
    applyPermanentDeltas(state, sideA, result.permanentDeltasA, catalog, registry);
    if (result.tavernBuffDeltaA) {
      sideA.tavernBuffAttack += result.tavernBuffDeltaA.attack;
      sideA.tavernBuffHealth += result.tavernBuffDeltaA.health;
    }
    if (result.bonusGoldNextTurnDeltaA) {
      sideA.bonusGoldNextTurn += result.bonusGoldNextTurnDeltaA;
    }
    if (result.bonusMaxGoldDeltaA) {
      sideA.bonusMaxGold += result.bonusMaxGoldDeltaA;
    }
    if (result.heroPowerCustomDataPatchA) {
      Object.assign(sideA.heroPowerCustomData, result.heroPowerCustomDataPatchA);
    }
    if (result.secondHeroPowerCustomDataPatchA) {
      Object.assign((sideA.secondHeroPowerCustomData ??= {}), result.secondHeroPowerCustomDataPatchA);
    }
    if (!isGhost && sideB.eliminatedTurn === null) {
      if (result.persistentDataPatchB) {
        Object.assign(sideB.persistentData, result.persistentDataPatchB);
        const cbGoldB = Number(sideB.persistentData.combatBonusMaxGold ?? 0);
        if (cbGoldB > 0) {
          sideB.bonusMaxGold += cbGoldB;
          sideB.persistentData.combatBonusMaxGold = 0;
        }
      }
      applyPermanentDeltas(state, sideB, result.permanentDeltasB, catalog, registry);
      if (result.tavernBuffDeltaB) {
        sideB.tavernBuffAttack += result.tavernBuffDeltaB.attack;
        sideB.tavernBuffHealth += result.tavernBuffDeltaB.health;
      }
      if (result.bonusGoldNextTurnDeltaB) {
        sideB.bonusGoldNextTurn += result.bonusGoldNextTurnDeltaB;
      }
      if (result.bonusMaxGoldDeltaB) {
        sideB.bonusMaxGold += result.bonusMaxGoldDeltaB;
      }
      if (result.heroPowerCustomDataPatchB) {
        Object.assign(sideB.heroPowerCustomData, result.heroPowerCustomDataPatchB);
      }
      if (result.secondHeroPowerCustomDataPatchB) {
        Object.assign((sideB.secondHeroPowerCustomData ??= {}), result.secondHeroPowerCustomDataPatchB);
      }
    }

    // Deliver generated cards from combat (e.g., 拉法姆, 散漫的睡魔, 救援机器人, 飞猴, etc.)
    const deliverCards = (p: PlayerState, cards?: Array<{ kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }>) => {
      if (!cards || cards.length === 0 || p.eliminatedTurn !== null) return;
      const ctx = buildRecruitContext(state, p, catalog, registry);
      for (const c of cards) {
        if (c.cardId === 'TRIPLE_REWARD') {
          ctx.addCardToHand(p, {
            uid: ctx.nextUid('tr'),
            kind: 'TRIPLE_REWARD',
            cardId: 'TRIPLE_REWARD',
            cost: 0,
            discoverTier: Math.min(6, p.tavernTier + 1),
            nameOverride: '三连奖励',
            textOverride: `发现一个等级 ${Math.min(6, p.tavernTier + 1)} 的随从。`,
          });
        } else if (c.cardId === 'BG36_520t') {
          advanceOrGrantLockedChest(ctx, p, 1);
        } else if (c.kind === 'SPELL') {
          ctx.addSpellToHand(p, c.cardId);
        } else {
          ctx.addMinionToHand(p, c.cardId, !!c.isGolden);
        }
      }
    };
    deliverCards(sideA, result.generatedCardsA);
    if (!isGhost) deliverCards(sideB, result.generatedCardsB);

    // Update last opponent & win/loss counters
    sideA.lastOpponentId = isGhost ? '__GHOST__' : sideB.id;
    if (!isGhost) sideB.lastOpponentId = sideA.id;

    if (result.winnerId === null) {
      sideA.turnCounters.wonLastCombat = null;
      sideA.turnCounters.damageTakenLastCombat = 0;
      sideA.winStreak = 0;
      if (!isGhost) {
        sideB.turnCounters.wonLastCombat = null;
        sideB.turnCounters.damageTakenLastCombat = 0;
        sideB.winStreak = 0;
      }
    } else if (result.winnerId === sideA.id) {
      sideA.turnCounters.wonLastCombat = true;
      sideA.winStreak += 1;
      sideA.turnCounters.damageTakenLastCombat = 0;
      if (!isGhost) {
        sideB.turnCounters.wonLastCombat = false;
        sideB.winStreak = 0;
        sideB.turnCounters.damageTakenLastCombat = actualDamage;
      }
    } else {
      sideA.turnCounters.wonLastCombat = false;
      sideA.winStreak = 0;
      sideA.turnCounters.damageTakenLastCombat = actualDamage;
      if (!isGhost) {
        sideB.turnCounters.wonLastCombat = true;
        sideB.winStreak += 1;
        sideB.turnCounters.damageTakenLastCombat = 0;
      }
    }
  }

  // Assign placements for eliminated players (higher remaining HP before death gets better tiebreaker)
  if (eliminatedThisTurn.length > 0) {
    const aliveAfter = state.players.filter((p) => p.eliminatedTurn === null && !eliminatedThisTurn.includes(p)).length;
    eliminatedThisTurn.sort((a, b) => (preCombatEffectiveHp.get(b.id) ?? 0) - (preCombatEffectiveHp.get(a.id) ?? 0));
    eliminatedThisTurn.forEach((p, idx) => {
      p.eliminatedTurn = state.turn;
      p.placement = aliveAfter + 1 + idx;
      if (!state.config.apmPracticeMode || p.isHuman) {
        returnEliminatedPlayerToPools(state, p);
      }
    });
    for (const alive of state.players) {
      if (alive.eliminatedTurn !== null) continue;
      const hSc = registry.heroes[getEffectiveHeroId(alive)];
      if (hSc?.onOtherHeroDied) {
        const ctx = buildRecruitContext(state, alive, catalog, registry);
        for (const dead of eliminatedThisTurn) {
          hSc.onOtherHeroDied(ctx, dead);
        }
      }
    }
  }

  // Assign final placements if the match will end after this combat, but STILL enter COMBAT so the lethal animation plays!
  const remainingAlive = state.players.filter((p) => p.eliminatedTurn === null);
  if (remainingAlive.length <= 1) {
    if (remainingAlive.length === 1) {
      remainingAlive[0].placement = 1;
    }
    if (!state.lastHumanCombat) {
      state.phase = 'GAME_OVER';
      return;
    }
  } else if (human.eliminatedTurn !== null) {
    const sorted = remainingAlive.slice().sort((a, b) => (b.health + b.armor) - (a.health + a.armor));
    sorted.forEach((p, idx) => {
      p.placement = idx + 1;
    });
    if (!state.lastHumanCombat) {
      state.phase = 'GAME_OVER';
      return;
    }
  }

  state.phase = 'COMBAT';
}

export function finishCombatAndAdvanceTurn(
  state: GameState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  runAiTurn?: (state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry) => void,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): void {
  if (state.phase !== 'COMBAT') return;
  const human = state.players.find((p) => p.isHuman);
  const remainingAlive = state.players.filter((p) => p.eliminatedTurn === null);
  if (remainingAlive.length <= 1 || (human && human.eliminatedTurn !== null)) {
    state.phase = 'GAME_OVER';
    return;
  }
  startRecruitTurn(state, catalog, registry, runAiTurn, seasonalPlugin);
}

export function continueApmPracticeAfterVictory(
  state: GameState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  runAiTurn?: (state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry) => void,
  seasonalPlugin: SeasonalMechanicPlugin = NOOP_SEASONAL_PLUGIN,
): void {
  if (!state.config.apmPracticeMode) return;
  const human = state.players.find((p) => p.isHuman);
  const opp = state.players.find((p) => !p.isHuman);
  if (!human || !opp || human.eliminatedTurn !== null) return;

  // 击杀后不更换对手，保留当前对手与阵容继续互拼发育，对手切换为无限血量（打不死）
  human.placement = null;
  opp.infiniteHealth = true;
  opp.health = 9999;
  opp.maxHealth = 9999;
  opp.armor = 0;
  opp.eliminatedTurn = null;
  opp.placement = null;
  startRecruitTurn(state, catalog, registry, runAiTurn, seasonalPlugin);
}

export function getHumanOpponent(state: GameState): { opponent: PlayerState | null; isGhost: boolean; displayName: string } {
  const pairing = state.pairings.find(
    (pr) => pr.playerAId === state.humanPlayerId || pr.playerBId === state.humanPlayerId,
  );
  if (!pairing) return { opponent: null, isGhost: false, displayName: '未知' };
  const oppId = pairing.playerAId === state.humanPlayerId ? pairing.playerBId : pairing.playerAId;
  const opp = state.players.find((p) => p.id === oppId) ?? null;
  return {
    opponent: opp,
    isGhost: pairing.isGhost,
    displayName: pairing.isGhost ? pairing.ghostName ?? opp?.name ?? '克尔苏加德' : opp?.name ?? '未知',
  };
}
