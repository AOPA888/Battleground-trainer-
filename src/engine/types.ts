export type Keyword =
  | 'TAUNT'
  | 'DIVINE_SHIELD'
  | 'WINDFURY'
  | 'MEGA_WINDFURY'
  | 'VENOMOUS'
  | 'POISONOUS'
  | 'REBORN'
  | 'RESILIENT'
  | 'STEALTH'
  | 'MAGNETIC'
  | 'CLEAVE'
  | 'CANT_ATTACK';

export type AidDifficulty = 'casual' | 'standard' | 'high';
export type HeroSelectMode = 'pick4' | 'pick2' | 'any';
export type GamePhase = 'HERO_SELECT' | 'RECRUIT' | 'COMBAT' | 'GAME_OVER';

export interface RngState {
  seed: number;
}

export interface SyncedHeroDef {
  id: string;
  dbfId: number;
  name: string;
  armor: number;
  health: number;
  heroPowerId: string | null;
  heroPowerDbfId: number | null;
  heroPowerName: string;
  heroPowerCost: number;
  heroPowerText: string;
  heroPowerRawText: string;
  heroPowerMechanics: string[];
}

export interface SyncedMinionDef {
  id: string;
  dbfId: number;
  name: string;
  text: string;
  rawText: string;
  attack: number;
  health: number;
  techLevel: number;
  races: string[];
  mechanics: string[];
  goldenId: string | null;
  goldenDbfId: number | null;
  goldenAttack: number;
  goldenHealth: number;
  goldenText: string;
  goldenRawText: string;
}

export interface SyncedSpellDef {
  id: string;
  dbfId: number;
  name: string;
  text: string;
  rawText: string;
  cost: number;
  techLevel: number;
  spellSchool: string | null;
  mechanics: string[];
}

export interface SyncedTokenDef {
  id: string;
  dbfId: number;
  type: string;
  name: string;
  text: string;
  attack?: number;
  health?: number;
  cost?: number;
  techLevel: number;
  races?: string[];
  mechanics: string[];
}

export interface SyncedCatalog {
  meta: {
    syncedAt: string;
    sourceUrl: string;
    finalUrl: string;
    buildId: string;
    totalRawCards: number;
    counts: {
      heroes: number;
      heroesWithPower: number;
      minions: number;
      tavernSpells: number;
      tokens: number;
    };
    tribeCounts: Record<string, number>;
  };
  heroes: SyncedHeroDef[];
  minions: SyncedMinionDef[];
  tavernSpells: SyncedSpellDef[];
  tokens: SyncedTokenDef[];
}

export interface TimewarpedCardDef {
  id: string;
  dbfId: number;
  kind: 'MINION' | 'SPELL' | 'HERO_POWER_SPELL';
  timewarpTier: 'MINOR' | 'MAJOR';
  name: string;
  text: string;
  goldenText: string;
  cost: number; // Chronum cost (1, 2, or 3)
  techLevel: number; // 3 for MINOR, 5 for MAJOR
  races: string[];
  assocRaces: string[];
  mechanics: string[];
  attack?: number;
  health?: number;
  goldenAttack?: number;
  goldenHealth?: number;
  secondHeroPowerId?: string | null;
  secondHeroPowerName?: string;
}

export interface SecondHeroPowerDef {
  id: string;
  dbfId: number;
  spellId: string;
  name: string;
  cost: number;
  text: string;
  mechanics: string[];
}

export interface TimewarpOffer {
  uid: string;
  cardId: string;
  cost: number; // Chronum cost
  purchased: boolean;
}

export interface TimewarpSession {
  tier: 'MINOR' | 'MAJOR';
  chronum: number;
  maxChronum: number;
  offers: TimewarpOffer[];
  favoredTribes: string[];
}

export interface SyncedBuddyDef {
  id: string;
  dbfId: number;
  goldenId?: string | null;
  goldenDbfId?: number | null;
  name: string;
  text: string;
  goldenText: string;
  attack: number;
  health: number;
  techLevel: number;
  races: string[];
  textRequiredTribes?: string[];
  mechanics: string[];
  heroId?: string;
  heroName?: string;
}

export interface StitchedSnapshotItem {
  cardId: string;
  isGolden: boolean;
  atk: number;
  hp: number;
  kws: Keyword[];
  races?: string[];
  dsLayers?: number;
  rebornFull?: boolean;
  magneticAttachments?: Array<{ cardId: string; isGolden: boolean; attack: number; health: number; keywords: Keyword[]; isMirroredCopy?: boolean }>;
  customData?: Record<string, number | string | boolean>;
  nameOverride?: string;
  textOverride?: string;
}

export type CopiedDeathrattleEntry =
  | { kind: 'CARD'; cardId: string; isGolden?: boolean; stitchedList?: StitchedSnapshotItem[] }
  | { kind: 'SKELETON'; count: number }
  | { kind: 'ELEM'; count: number }
  | { kind: 'NIGHTMARE'; count: number; isGolden?: boolean }
  | { kind: 'COIN' }
  | { kind: 'TAMSIN'; atk: number; hp: number }
  | { kind: 'DG_FRESH' }
  | { kind: 'DG_MYSTIC' }
  | { kind: 'DG_OFFENSE'; atk: number }
  | { kind: 'DG_DEFENSE'; hp: number }
  | { kind: 'DG_GOLEM'; atk: number; hp: number };

export interface ActiveCatalog {
  meta: SyncedCatalog['meta'];
  activeTribes: string[];
  heroes: SyncedHeroDef[];
  minions: SyncedMinionDef[];
  tavernSpells: SyncedSpellDef[];
  tokens: SyncedTokenDef[];
  heroById: Record<string, SyncedHeroDef>;
  minionById: Record<string, SyncedMinionDef>;
  spellById: Record<string, SyncedSpellDef>;
  tokenById: Record<string, SyncedTokenDef>;
  buddies: SyncedBuddyDef[];
  buddyById: Record<string, SyncedBuddyDef>;
  timewarpedMinor: TimewarpedCardDef[];
  timewarpedMajor: TimewarpedCardDef[];
  timewarpedById: Record<string, TimewarpedCardDef>;
  timewarpedMinionById: Record<string, TimewarpedCardDef>;
  timewarpedSpellById: Record<string, TimewarpedCardDef>;
  tier7Minions: SyncedMinionDef[];
  tier7ById: Record<string, SyncedMinionDef>;
  secondHeroPowers: SecondHeroPowerDef[];
  secondHeroPowerById: Record<string, SecondHeroPowerDef>;
}

export interface Enchantment {
  id: string;
  sourceName: string;
  sourceCardId?: string;
  attack: number;
  health: number;
  keywords?: Keyword[];
  temporaryCombatOnly?: boolean;
}

export interface MinionInstance {
  uid: string;
  cardId: string;
  isGolden: boolean;
  isToken?: boolean;
  nameOverride?: string;
  textOverride?: string;
  racesOverride?: string[];
  techLevelOverride?: number;
  baseAttack: number;
  baseHealth: number;
  permanentEnchantments: Enchantment[];
  combatEnchantments: Enchantment[];
  baseKeywords: Keyword[];
  tempKeywordsUntilNextTurn: Keyword[];
  damageTakenInCombat: number;
  divineShieldBroken: boolean;
  /** Extra shield hits from 时空扭曲泡泡机器人 (BG37_Giant_172) */
  divineShieldLayers?: number;
  /** Reborn restores full health & enchantments (时空扭曲魔巫 BG34_Giant_342 / Dark Gift) */
  rebornFullHealth?: boolean;
  venomousConsumed: boolean;
  stealthBroken: boolean;
  rebornUsed: boolean;
  markedForDeath?: boolean;
  avengeCounter: number;
  missionProgress: number;
  missionCompleted: boolean;
  grantsTripleReward?: boolean;
  magneticAttachments?: Array<{ cardId: string; isGolden: boolean; attack: number; health: number; keywords: Keyword[]; isMirroredCopy?: boolean }>;
  customData: Record<string, number | string | boolean>;
  /** Tracks original recruit-phase uid inside combat clones for permanent-in-combat buffs */
  originUid?: string;
}

export interface HandCard {
  uid: string;
  kind: 'MINION' | 'SPELL' | 'TRIPLE_REWARD' | 'CUSTOM_SPELL';
  cardId: string;
  cost: number;
  minion?: MinionInstance;
  /** Used for TRIPLE_REWARD tier or custom generated spells */
  discoverTier?: number;
  nameOverride?: string;
  textOverride?: string;
  /** Optional flags for custom generated spells (e.g. Tavern Coin, Blood Gem replacement, etc.) */
  customData?: Record<string, number | string | boolean>;
  /** Turns remaining locked in hand (e.g., 搜寻时光 BG34_330) */
  lockedTurns?: number;
  /** Bonus stat buff stored directly on a hand Tavern Spell (e.g., 滑滑 BG37_862) */
  spellBonusAtk?: number;
  spellBonusHp?: number;
  /** Linked discard pair ID (游荡摧心怪 / 无面行动者) */
  linkedDiscardGroup?: string;
  /** If set to current turn, minion dies immediately after being played (惊扰墓穴 BG34_888) */
  dieOnPlayTurn?: number;
  /** Optional Dark Gift tag attached by Timewarped cards */
  darkGift?: string;
}

export interface ShopOffer {
  uid: string;
  kind: 'MINION' | 'SPELL';
  cardId: string;
  cost: number;
  frozen: boolean;
  /** Silas Darkmoon (TB_BaconShop_HERO_90): carries a Darkmoon Ticket */
  hasDarkmoonTicket?: boolean;
  /** Pre-rolled shop buff applied to minion offers */
  minion?: MinionInstance;
}

export interface ChoiceOption {
  id: string;
  kind: 'MINION' | 'SPELL' | 'CUSTOM' | 'HAND_CARD' | 'HERO_POWER';
  cardId?: string;
  handUid?: string;
  heroId?: string;
  label: string;
  sublabel?: string;
  description: string;
  techLevel?: number;
  attack?: number;
  health?: number;
  cost?: number;
  customPayload?: Record<string, number | string | boolean>;
}

export interface PendingChoice {
  uid: string;
  kind:
    | 'DISCOVER_MINION'
    | 'DISCOVER_SPELL'
    | 'CHOOSE_ONE'
    | 'DISCARD_HAND'
    | 'PICK_HAND_SPELL'
    | 'DISCOVER_HERO_POWER'
    | 'TIMEWARP_DISCOVER'
    | 'DARK_GIFT'
    | 'MAJOR_TRINKET'
    | 'DARKMOON_PRIZE';
  title: string;
  sourceCardId?: string;
  sourceName?: string;
  options: ChoiceOption[];
  /** In maxCapMode, stores all eligible pool options so player can pick any legal card */
  allEligibleOptions?: ChoiceOption[];
  /** Optional callback metadata handled by recruit.ts / script handler */
  effectKey: string;
  effectData?: Record<string, number | string | boolean>;
}

export interface TurnCounters {
  minionsBought: number;
  minionsSold: number;
  spellsCast: number;
  refreshes: number;
  selfDamageTaken: number;
  goldSpent: number;
  elementalsPlayed: number;
  piratesBought: number;
  demonsPlayed: number;
  beastsPlayed: number;
  mechsPlayed: number;
  battlecriesTriggered: number;
  deathrattlesTriggered: number;
  freeRefreshes: number;
  attacksMadeLastCombat: number;
  wonLastCombat: boolean | null;
  damageTakenLastCombat: number;
  nextRefreshFreeCount: number;
  refreshCostDiscount: number;
  minionCostDiscount: number;
  spellCostDiscount: number;
  spellCostDiscountThisTurn?: number;
  battlecryMinionCostDiscount?: number;
  bonusBattlecryThisTurn?: number;
  playedCardsThisTurn?: number;
  initialShopCustomUsed?: boolean;
  shopBoughtThisTurn?: boolean;
}

export interface BoardSnapshotSummary {
  turn: number;
  tribeCounts: Record<string, number>;
  primaryTribe: string | null;
  minions: Array<{
    cardId: string;
    name: string;
    isGolden: boolean;
    attack: number;
    health: number;
    keywords: Keyword[];
    techLevel: number;
    races: string[];
  }>;
}

export interface CombatHistoryEntry {
  turn: number;
  opponentName: string;
  opponentHeroId: string;
  isGhost?: boolean;
  outcome: 'WIN' | 'TIE' | 'LOSS';
  damage: number;
}

export interface PlayerState {
  id: string;
  seatIndex: number;
  name: string;
  isHuman: boolean;
  aiDifficulty?: AidDifficulty;
  heroId: string;
  primaryHeroPowerHeroId?: string | null;
  nguyenHeroId?: string | null;
  heroPowerUsedThisTurn: boolean;
  heroPowerUsesLeft: number;
  heroPowerCustomData: Record<string, number | string | boolean>;
  secondHeroPowerId?: string | null;
  secondHeroPowerUsedThisTurn?: boolean;
  secondHeroPowerUsesLeft?: number;
  secondHeroPowerCustomData?: Record<string, number | string | boolean>;
  timewarpSession?: TimewarpSession | null;
  lesserTrinketId?: string | null;
  majorTrinketId?: string | null;
  health: number;
  maxHealth: number;
  armor: number;
  /** True in APM practice mode after the player defeats the opponent and clicks "继续玩". */
  infiniteHealth?: boolean;
  tavernTier: number;
  upgradeCost: number;
  gold: number;
  maxGold: number;
  bonusMaxGold: number;
  bonusGoldNextTurn: number;
  board: MinionInstance[];
  hand: HandCard[];
  shop: ShopOffer[];
  shopFrozen: boolean;
  tavernBuffAttack: number;
  tavernBuffHealth: number;
  /** Temporary buffs granted to tavern/elementals until next turn */
  tempElementalBonusKeyword?: Keyword[];
  triplesCount: number;
  winStreak: number;
  lastOpponentId: string | null;
  /** Most recent up to 3 combats for this player (newest first), used by the left leaderboard hover tooltip. */
  recentCombats?: CombatHistoryEntry[];
  lastKnownBoard: BoardSnapshotSummary | null;
  /** Last board actually seen by the human player in direct combat (for lobby hover scouting) */
  scoutedByHumanBoard?: BoardSnapshotSummary | null;
  eliminatedTurn: number | null;
  placement: number | null;
  pendingChoices: PendingChoice[];
  turnCounters: TurnCounters;
  /** Persistent cross-turn player counters (e.g. Azerite stacks, shop spell buffs, etc.) */
  persistentData: Record<string, number | string | boolean>;
}

export interface MatchPairing {
  playerAId: string;
  playerBId: string;
  isGhost: boolean;
  ghostName?: string;
}

export interface CombatSnapshotMinion {
  uid: string;
  /** Original recruit-phase board UID, used so hovering during combat displays live boosted card text & enchantments. */
  originUid?: string;
  cardId: string;
  name: string;
  isGolden: boolean;
  attack: number;
  health: number;
  maxHealth: number;
  keywords: Keyword[];
  techLevel: number;
  races: string[];
  damageFlash?: boolean;
  buffFlash?: boolean;
  dead?: boolean;
}

export type CombatEventType =
  | 'COMBAT_START'
  | 'START_OF_COMBAT'
  | 'ATTACK'
  | 'DAMAGE'
  | 'SHIELD_BREAK'
  | 'VENOM_KILL'
  | 'CLEAVE'
  | 'BUFF'
  | 'DEATH'
  | 'DEATHRATTLE'
  | 'REBORN'
  | 'SUMMON'
  | 'AVENGE'
  | 'MISSION'
  | 'STALEMATE'
  | 'HERO_DAMAGE'
  | 'COMBAT_END';

export interface CombatEvent {
  stepIndex: number;
  type: CombatEventType;
  side?: 'A' | 'B';
  actorUid?: string;
  targetUid?: string;
  value?: number;
  textZh: string;
  boardA: CombatSnapshotMinion[];
  boardB: CombatSnapshotMinion[];
}

export interface PermanentDelta {
  originUid: string;
  addAttack: number;
  addHealth: number;
  addKeywords?: Keyword[];
  sourceName: string;
  sourceCardId?: string;
  setMissionCompleted?: boolean;
  addMissionProgress?: number;
  customDataDelta?: Record<string, number | string | boolean>;
  /** When true, originUid references a HandCard uid (or its minion uid) instead of a board minion. */
  isHand?: boolean;
}

export interface CombatResult {
  playerAId: string;
  playerBId: string;
  isGhost: boolean;
  winnerId: string | null; // null = tie
  rawDamage: number;
  cappedDamage: number;
  damageCapApplied: number | null;
  events: CombatEvent[];
  permanentDeltasA: PermanentDelta[];
  permanentDeltasB: PermanentDelta[];
  persistentDataPatchA?: Record<string, number | string | boolean>;
  persistentDataPatchB?: Record<string, number | string | boolean>;
  tavernBuffDeltaA?: { attack: number; health: number };
  tavernBuffDeltaB?: { attack: number; health: number };
  bonusGoldNextTurnDeltaA?: number;
  bonusGoldNextTurnDeltaB?: number;
  bonusMaxGoldDeltaA?: number;
  bonusMaxGoldDeltaB?: number;
  heroPowerCustomDataPatchA?: Record<string, number | string | boolean>;
  heroPowerCustomDataPatchB?: Record<string, number | string | boolean>;
  secondHeroPowerCustomDataPatchA?: Record<string, number | string | boolean>;
  secondHeroPowerCustomDataPatchB?: Record<string, number | string | boolean>;
  generatedCardsA?: Array<{ kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }>;
  generatedCardsB?: Array<{ kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }>;
  turnsSimulated: number;
  playerADeathCount: number;
  playerBDeathCount: number;
}

export interface MatchConfig {
  seed: number;
  heroSelectMode: HeroSelectMode;
  aiDifficulty: AidDifficulty;
  trainingMode: boolean;
  turnTimerSeconds: number | null; // null = unlimited
  activeTribes: string[];
  preselectedHeroId?: string;
  preselectedOldGodId?: string;
  maxCapMode?: boolean;
  apmPracticeMode?: boolean;
  apmStartTier?: number; // 1..6
  apmStartGold?: number; // 3..10 (capped at 10)
  apmStartBoard?: Array<{ cardId: string; isGolden: boolean }>; // 1..7 minions
  apmStartSpells?: string[]; // Timewarped spells added to hand on Turn 1
  keepSeedOnUndo: boolean;
}

export interface GameState {
  version: number;
  phase: GamePhase;
  config: MatchConfig;
  rng: RngState;
  uidCounter: number;
  turn: number;
  activeTribes: string[];
  players: PlayerState[];
  humanPlayerId: string;
  heroSelectOptions: string[];
  minionPool: Record<string, number>;
  minionPoolMax: Record<string, number>;
  spellPool: Record<string, number>;
  spellPoolMax: Record<string, number>;
  pairings: MatchPairing[];
  lastHumanCombat: CombatResult | null;
  lastCombatHistory: CombatHistoryEntry[];
  recruitLog: string[];
  seasonalData: Record<string, unknown>;
}

export interface OddsSimulationResult {
  winPct: number;
  tiePct: number;
  lossPct: number;
  lethalWinPct: number;
  lethalLossPct: number;
  avgDamageDealt: number;
  avgDamageTaken: number;
  simulations: number;
  elapsedMs: number;
}

export interface SavedSnapshot {
  id: string;
  name: string;
  savedAt: string;
  turn: number;
  heroId: string;
  heroName: string;
  state: GameState;
}

export interface MatchHistoryEntry {
  id: string;
  finishedAt: string;
  heroId: string;
  heroName: string;
  placement: number;
  turn: number;
  aiDifficulty: AidDifficulty;
  trainingMode: boolean;
  triplesCount: number;
  finalBoard: Array<{
    cardId: string;
    name: string;
    isGolden: boolean;
    attack: number;
    health: number;
    races: string[];
  }>;
}

export interface EffectiveStats {
  attack: number;
  health: number;
  maxHealth: number;
  keywords: Keyword[];
  attackBreakdown: Array<{ label: string; value: number }>;
  healthBreakdown: Array<{ label: string; value: number }>;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export type TargetRequirement =
  | 'none'
  | 'friendly_minion'
  | 'other_friendly_minion'
  | 'any_other_minion'
  | 'any_minion'
  | 'shop_minion'
  | 'friendly_beast'
  | 'any_beast'
  | 'friendly_demon'
  | 'friendly_elemental'
  | 'friendly_mech'
  | 'friendly_pirate'
  | 'any_pirate'
  | 'friendly_dragon'
  | 'friendly_murloc'
  | 'friendly_quilboar'
  | 'friendly_undead'
  | 'any_undead'
  | 'other_friendly_undead'
  | 'any_other_undead'
  | 'friendly_aberration'
  | 'friendly_non_golden_minion'
  | 'friendly_non_golden_buddy'
  | 'friendly_non_golden_le4'
  | 'friendly_non_golden_le6'
  | 'other_friendly_non_golden_murloc'
  | 'any_other_non_golden_murloc'
  | 'any_non_golden_minion'
  | 'friendly_battlecry'
  | 'friendly_without_divine_shield'
  | 'friendly_without_reborn'
  | 'shop_or_friendly_minion';

export type MissionEventType =
  | 'BUY_MINION'
  | 'SELL_MINION'
  | 'PLAY_MINION'
  | 'CAST_SPELL'
  | 'REFRESH'
  | 'HERO_DAMAGE'
  | 'ATTACK'
  | 'DIVINE_SHIELD_LOST'
  | 'SPEND_GOLD'
  | 'FRIENDLY_DEATH'
  | 'START_OF_TURN'
  | 'END_OF_TURN';
