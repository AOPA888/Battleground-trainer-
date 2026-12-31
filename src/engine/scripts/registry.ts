import type {
  ActiveCatalog,
  ChoiceOption,
  CombatEventType,
  GameState,
  HandCard,
  Keyword,
  MinionInstance,
  MissionEventType,
  PendingChoice,
  PermanentDelta,
  PlayerState,
  RngState,
  TargetRequirement,
} from '../types';

export interface RecruitContext {
  state: GameState;
  player: PlayerState;
  catalog: ActiveCatalog;
  registry: CardScriptRegistry;
  rng: RngState;
  log: (textZh: string) => void;
  nextUid: (prefix?: string) => string;
  createMinion: (cardId: string, isGolden?: boolean, overrides?: Partial<MinionInstance>) => MinionInstance;
  addCardToHand: (player: PlayerState, card: HandCard, opts?: { allowOverflow?: boolean }) => boolean;
  addMinionToHand: (player: PlayerState, cardId: string, isGolden?: boolean, opts?: { checkTriple?: boolean; cost?: number; lockedTurns?: number; dieOnPlayTurn?: number; allowOverflow?: boolean; overrides?: Partial<MinionInstance> }) => MinionInstance | null;
  addSpellToHand: (player: PlayerState, cardId: string, overrides?: Partial<HandCard>, opts?: { allowOverflow?: boolean }) => boolean;
  summonMinionInRecruit: (player: PlayerState, cardId: string, isGolden?: boolean, index?: number) => MinionInstance | null;
  dealSelfDamage: (player: PlayerState, amount: number, sourceName?: string) => boolean;
  castSpellEffect: (player: PlayerState, cardId: string, targetUid?: string, isSubCast?: boolean) => void;
  enqueueChoice: (player: PlayerState, choice: {
    kind: PendingChoice['kind'];
    title: string;
    sourceCardId?: string;
    sourceName?: string;
    options: ChoiceOption[];
    allEligibleOptions?: ChoiceOption[];
    effectKey: string;
    effectData?: Record<string, number | string | boolean>;
  }) => void;
  refreshShopInternal: (player: PlayerState, free?: boolean) => void;
  addBonusKeywordToMinion: (player: PlayerState, minion: MinionInstance, kw: Keyword, untilNextTurn?: boolean, sourceName?: string) => void;
  grantRandomBonusKeyword: (player: PlayerState, minion: MinionInstance, untilNextTurn?: boolean, sourceName?: string) => Keyword | null;
  consumeTavernMinion: (player: PlayerState, consumer: MinionInstance, pickMode?: 'random' | 'highest_hp' | 'highest_atk', withKeywords?: boolean, sourceName?: string) => boolean;
  applyBloodGem: (player: PlayerState, target: MinionInstance, count?: number, opts?: { keyword?: Keyword; sourceName?: string; permanent?: boolean }) => void;
  buffOldGod: (player: PlayerState, atk: number, hp: number, sourceName?: string) => void;
  discardHandCard: (player: PlayerState, handUid: string, alsoAdjacent?: boolean) => number;
  destroyFriendlyMinionInRecruit: (player: PlayerState, targetUid: string, sourceName?: string) => boolean;
  triggerMinionEndOfTurn: (player: PlayerState, target: MinionInstance) => void;
  checkMissions: (player: PlayerState, event: MissionEventType, amount?: number, extra?: { minion?: MinionInstance; cardId?: string }) => void;
  checkAndResolveTriple: (player: PlayerState, cardId: string) => boolean;
}

export interface CombatContext {
  catalog: ActiveCatalog;
  activeTribes: string[];
  rng: RngState;
  turn: number;
  side: 'A' | 'B';
  friendlyPlayer: PlayerState;
  enemyPlayer: PlayerState;
  friendlyBoard: MinionInstance[];
  enemyBoard: MinionInstance[];
  nextUid: (prefix?: string) => string;
  summonAt: (side: 'A' | 'B', cardId: string, index: number, isGolden?: boolean, overrides?: Partial<MinionInstance>) => MinionInstance | null;
  emit: (type: CombatEventType, textZh: string, extra?: { side?: 'A' | 'B'; actorUid?: string; targetUid?: string; value?: number }) => void;
  addPermanentDelta: (side: 'A' | 'B', delta: PermanentDelta) => void;
  addCombatBuff: (side: 'A' | 'B', target: MinionInstance, atk: number, hp: number, sourceName: string, keywords?: Keyword[], skipRetain?: boolean) => void;
  dealDamageToMinion: (targetSide: 'A' | 'B', target: MinionInstance, amount: number, sourceSide: 'A' | 'B' | null, source: MinionInstance | null, isAttack: boolean) => void;
  grantRandomBonusKeywordInCombat: (side: 'A' | 'B', target: MinionInstance, sourceName: string) => Keyword | null;
  /** Enqueue generated card into player's hand for post-combat return (e.g. Rafaam, Deathrattle spells) */
  queueHandCard: (side: 'A' | 'B', card: { kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }) => void;
  applyBloodGemInCombat: (side: 'A' | 'B', target: MinionInstance, count?: number, opts?: { permanent?: boolean; sourceName?: string }) => void;
  castCombatTavernSpell: (side: 'A' | 'B', spellCardId: string, repeat?: number) => void;
  buffOldGodInCombat: (side: 'A' | 'B', atk: number, hp: number, sourceName?: string) => void;
  summonFromHandInCombat: (side: 'A' | 'B', handCardUid: string) => MinionInstance | null;
  getPlayerHand: (side: 'A' | 'B') => HandCard[];
  getCombatDeaths: (side: 'A' | 'B') => number;
  hasDeathrattle: (minion: MinionInstance) => boolean;
  triggerDeathrattles: (side: 'A' | 'B', minion: MinionInstance, insertIdx: number, mult?: number) => void;
}

export interface MinionScript {
  id: string;
  needsTarget?: TargetRequirement;
  /** Optional custom activate cost for Patch 37.2 `发动（N）` abilities */
  activateCost?: number;
  avengeThreshold?: number;
  /** Override base buy cost (e.g., 廉价船员 = 2g) */
  customBuyCost?: number;
  /** Optional extra flag: always counts as golden without triple reward (e.g., 夺金健将) */
  alwaysGoldenNoReward?: boolean;
  /** Called during recruit phase when played from hand */
  onBattlecry?: (ctx: RecruitContext, self: MinionInstance, targetUid?: string) => void;
  /** Called on active `发动（N）` button click in recruit phase */
  onActivate?: (ctx: RecruitContext, self: MinionInstance, targetUid?: string) => boolean;
  /** Called when played from hand (even without Battlecry) */
  onSelfPlayed?: (ctx: RecruitContext, self: MinionInstance, targetUid?: string) => void;
  /** Called when this minion is sold */
  onSell?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when this minion is bought */
  onBuy?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when ANY minion is bought by player */
  onAnyMinionBought?: (ctx: RecruitContext, self: MinionInstance, bought: MinionInstance, costPaid: number) => void;
  /** Called when ANY minion is sold by player */
  onAnyMinionSold?: (ctx: RecruitContext, self: MinionInstance, sold: MinionInstance) => void;
  /** Called when ANY minion is played from hand */
  onAnyMinionPlayed?: (ctx: RecruitContext, self: MinionInstance, played: MinionInstance) => void;
  /** Called when a Tavern Spell is cast */
  onCastSpell?: (ctx: RecruitContext, self: MinionInstance, spellCardId: string, targetUid?: string) => void;
  /** Called when a spell specifically targets this minion */
  onTargetedBySpell?: (ctx: RecruitContext, self: MinionInstance, spellCardId: string) => void;
  /** Called when the player refreshes the shop */
  onRefresh?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when the player spends gold */
  onGoldSpent?: (ctx: RecruitContext, self: MinionInstance, amount: number) => void;
  /** Called when a card is added to the player's hand */
  onCardAddedToHand?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when a card is discarded from hand */
  onCardDiscarded?: (ctx: RecruitContext, self: MinionInstance, discardedCard: HandCard) => void;
  /** Called when a Blood Gem is played on any friendly minion */
  onBloodGemApplied?: (ctx: RecruitContext, self: MinionInstance, recipient: MinionInstance) => void;
  /** Called when a minion is played while this minion sits in hand (裁脍鱼人) */
  onHandMinionPlayed?: (ctx: RecruitContext, handMinion: MinionInstance, played: MinionInstance) => void;
  /** Called when a friendly minion is summoned in recruit */
  onFriendlySummonedInRecruit?: (ctx: RecruitContext, self: MinionInstance, summoned: MinionInstance) => void;
  /** Called when a recruit summon fails because board is full */
  onRecruitSummonOverflow?: (ctx: RecruitContext, self: MinionInstance, attemptedCardId: string) => void;
  /** Called when ANY card is played from hand (e.g. 原始鱼人画家, 鳄鱼人园丁, 鳞甲龙君) */
  onAnyCardPlayed?: (ctx: RecruitContext, self: MinionInstance, card: HandCard, techLevel: number) => void;
  /** Called when a player discovers a card */
  onDiscover?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when a Mech is Magnetically attached to any friendly Mech */
  onMagneticAttached?: (ctx: RecruitContext, self: MinionInstance, host: MinionInstance) => void;
  /** Called when a bonus keyword is gained by a friendly minion */
  onFriendlyBonusKeywordGained?: (ctx: RecruitContext, self: MinionInstance, recipient: MinionInstance, kw: Keyword) => void;
  /** Called when a friendly minion loses Divine Shield */
  onRecruitDivineShieldLost?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when the player's hero would take damage in recruit phase. Return true to rewind/prevent damage! */
  onBeforeHeroDamage?: (ctx: RecruitContext, self: MinionInstance, amount: number) => boolean;
  /** Called after hero takes damage in recruit phase (even if rewound) */
  onAfterHeroDamage?: (ctx: RecruitContext, self: MinionInstance, amount: number, rewound: boolean) => void;
  /** Called at start of recruit turn */
  onStartOfTurn?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called at end of recruit turn */
  onEndOfTurn?: (ctx: RecruitContext, self: MinionInstance) => void;
  /** Called when a friendly minion is destroyed/dies during recruit phase */
  onFriendlyMinionDiedInRecruit?: (ctx: RecruitContext, self: MinionInstance, dead: MinionInstance) => void;
  /** Called when a Deathrattle triggers during recruit phase */
  onDeathrattleTriggeredInRecruit?: (ctx: RecruitContext, self: MinionInstance, sourceDead: MinionInstance) => void;
  /** Mission check during recruit phase */
  onMissionCheck?: (ctx: RecruitContext, self: MinionInstance, event: MissionEventType, amount: number) => void;

  // --- Combat hooks ---
  onStartOfCombat?: (ctx: CombatContext, self: MinionInstance) => void;
  onStartOfCombatInHand?: (ctx: CombatContext, selfCard: HandCard) => void;
  onDeathrattle?: (ctx: CombatContext, self: MinionInstance, deathIndex: number) => void;
  onAvenge?: (ctx: CombatContext, self: MinionInstance) => void;
  onAttack?: (ctx: CombatContext, self: MinionInstance, target: MinionInstance) => void;
  onAttacked?: (ctx: CombatContext, self: MinionInstance, attacker: MinionInstance) => void;
  onCombatDamaged?: (ctx: CombatContext, self: MinionInstance, dmg: number) => void;
  onAfterDealDamage?: (ctx: CombatContext, self: MinionInstance, target: MinionInstance, dmg: number, killed: boolean, overkill: number, isAttack: boolean) => void;
  onFriendlySummonedInCombat?: (ctx: CombatContext, self: MinionInstance, summoned: MinionInstance) => void;
  onFriendlyMinionDiedInCombat?: (ctx: CombatContext, self: MinionInstance, dead: MinionInstance) => void;
  onFriendlyDivineShieldLostInCombat?: (ctx: CombatContext, self: MinionInstance, victim: MinionInstance) => void;
  onFriendlyRallyAttack?: (ctx: CombatContext, self: MinionInstance, attacker: MinionInstance) => void;
  onBloodGemAppliedInCombat?: (ctx: CombatContext, self: MinionInstance, recipient: MinionInstance) => void;
  onCastSpellInCombat?: (ctx: CombatContext, self: MinionInstance, spellCardId: string) => void;
  onSummonOverflow?: (ctx: CombatContext, self: MinionInstance, attemptedCardId: string) => void;
  /** Called when combat ends and space opens (e.g. 原型构筑机) */
  onBoardSpaceOpened?: (ctx: CombatContext, self: MinionInstance) => void;
  /** Called at the very end of combat for surviving minions (e.g. 旅游大奖得主 BG30_103) */
  onEndOfCombat?: (ctx: CombatContext, self: MinionInstance) => void;
  /** Also fired during combat when a card is added to player's hand */
  onCardAddedToHandInCombat?: (ctx: CombatContext, self: MinionInstance) => void;
  /** Optional custom handler for `onDeathrattle` triggered outside combat (e.g. 噬渊施法者) */
  onOutOfCombatDeathrattle?: (ctx: RecruitContext, self: MinionInstance, deathIndex?: number) => void;
  /** Optional flag for minions that trigger on attack (for 血吻督军) */
  isRally?: boolean;
  /** Called when a friendly minion gains permanent stats in recruit (时空扭曲雏龙走私商/士兵/中士) */
  onAfterStatGain?: (ctx: RecruitContext, self: MinionInstance, target: MinionInstance, atk: number, hp: number) => void;
  /** Called when any minion is consumed in recruit (时空扭曲破坏魔) */
  onAnyMinionConsumed?: (ctx: RecruitContext, self: MinionInstance, atk: number, hp: number) => void;
  /** Called in combat when a friendly divine shield prevents damage (时空扭曲强光护卫) */
  onFriendlyDivineShieldPrevented?: (ctx: CombatContext, self: MinionInstance, damagePrevented: number) => void;
}

export interface SpellScript {
  id: string;
  needsTarget?: TargetRequirement;
  /** Can be bought with health instead of gold (e.g. 拼命发掘) */
  buyWithHealth?: boolean;
  /** If true, counts as a pirate bounty spell (`悬赏令`) */
  isBounty?: boolean;
  /** If true, counts as an Elemental Invocation (`元素祈咒`) */
  isElementalInvocation?: boolean;
  /** Called when player casts this spell */
  onCast: (ctx: RecruitContext, spellCardId: string, targetUid?: string, isSubCast?: boolean) => void;
  /** Optional handler for Choose One resolution */
  onChooseOne?: (ctx: RecruitContext, optionId: string, targetUid?: string) => void;
}

export interface HeroScript {
  id: string;
  heroPowerCost?: number;
  getHeroPowerCost?: (player: PlayerState, defaultCost: number) => number;
  needsTarget?: TargetRequirement;
  usesPerTurn?: number;
  oneTimePerGame?: boolean;
  unlockTurn?: number;
  unlockTier?: number;
  isPassive?: boolean;
  onGameInit?: (player: PlayerState, catalog: ActiveCatalog) => void;
  onHeroPower?: (ctx: RecruitContext, targetUid?: string) => boolean;
  onStartOfTurn?: (ctx: RecruitContext) => void;
  onEndOfTurn?: (ctx: RecruitContext) => void;
  onAnyMinionBought?: (ctx: RecruitContext, bought: MinionInstance) => void;
  onAnyCardBought?: (ctx: RecruitContext, kind: 'MINION' | 'SPELL', cardId: string, techLevel: number) => void;
  onAnyMinionPlayed?: (ctx: RecruitContext, played: MinionInstance) => void;
  onAnyMinionSold?: (ctx: RecruitContext, sold: MinionInstance) => void;
  onSpellCast?: (ctx: RecruitContext, cardId: string) => void;
  onGoldSpent?: (ctx: RecruitContext, amount: number) => void;
  onTavernUpgrade?: (ctx: RecruitContext) => void;
  onRefresh?: (ctx: RecruitContext) => void;
  onOtherHeroDied?: (ctx: RecruitContext, deadPlayer: PlayerState) => void;
  onStartOfCombat?: (ctx: CombatContext) => void;
  onFriendlySummonedInCombat?: (ctx: CombatContext, summoned: MinionInstance) => void;
  onFriendlyAttackInCombat?: (ctx: CombatContext, attacker: MinionInstance) => void;
  onFriendlyDamageDealtInCombat?: (ctx: CombatContext, amount: number) => void;
  onFriendlyKillInCombat?: (ctx: CombatContext, killer: MinionInstance) => void;
  onFriendlyDiedInCombat?: (ctx: CombatContext, dead: MinionInstance) => void;
  onEnemyDiedInCombat?: (ctx: CombatContext, enemy: MinionInstance) => void;
  onBoardSpaceOpened?: (ctx: CombatContext) => void;
  onModifyBuyCost?: (player: PlayerState, kind: 'MINION' | 'SPELL', defaultCost: number) => number;
  onModifyRefreshCost?: (player: PlayerState, defaultCost: number) => number;
  onModifyUpgradeCost?: (player: PlayerState, defaultCost: number) => number;
}

export interface CardScriptRegistry {
  minions: Record<string, MinionScript>;
  spells: Record<string, SpellScript>;
  heroes: Record<string, HeroScript>;
  /** Custom handler for non-pool generated spells & Choose One follow-ups */
  resolveChoice?: (
    ctx: RecruitContext,
    effectKey: string,
    option: ChoiceOption,
    effectData?: Record<string, number | string | boolean>,
    allOptions?: ChoiceOption[],
  ) => void;
}

export function createEmptyRegistry(): CardScriptRegistry {
  return {
    minions: {},
    spells: {},
    heroes: {},
  };
}
