import { BONUS_KEYWORD_POOL, MAX_BOARD_SIZE, getDamageCap } from './constants';
import { isMinionLegalForLobby, isSpellLegalForLobby } from './pool';
import {
  cloneMinionInstance,
  computeEffectiveStats,
  createMinionInstance,
  getDeathrattleMultiplier,
  getEffectiveHeroId,
  getMinionName,
  getMinionRaces,
  getMinionTechLevel,
  hasKeyword,
  hasTribe,
} from './enchantments';
import { nextFloat, pickRandom } from './rng';
import { runDenathriusRewardStartOfCombat } from './quests';
import { triggerAkazSecretOnAttacked, triggerAkazSecretOnEnemyDamage } from './scripts/heroesSpecial6';
import { runTrinketsStartOfCombat } from './trinkets';
import type { CardScriptRegistry, CombatContext } from './scripts/registry';
import type {
  ActiveCatalog,
  CombatEvent,
  CombatResult,
  CombatSnapshotMinion,
  CopiedDeathrattleEntry,
  HandCard,
  Keyword,
  MinionInstance,
  PermanentDelta,
  PlayerState,
  RngState,
  StitchedSnapshotItem,
} from './types';

function snapshotBoard(board: MinionInstance[], player: PlayerState, catalog: ActiveCatalog): CombatSnapshotMinion[] {
  return board.map((m) => {
    const s = computeEffectiveStats(m, player, board, true, catalog);
    return {
      uid: m.uid,
      originUid: m.originUid,
      cardId: m.cardId,
      name: getMinionName(m, catalog),
      isGolden: m.isGolden,
      attack: s.attack,
      health: s.health,
      maxHealth: s.maxHealth,
      keywords: s.keywords,
      techLevel: getMinionTechLevel(m, catalog),
      races: getMinionRaces(m, catalog),
      dead: s.health <= 0 || m.markedForDeath,
    };
  });
}

function cloneForCombat(m: MinionInstance, uid: string): MinionInstance {
  const c = cloneMinionInstance(m);
  c.originUid = m.uid;
  c.uid = uid;
  c.combatEnchantments = [];
  c.damageTakenInCombat = 0;
  c.divineShieldBroken = false;
  c.venomousConsumed = false;
  c.stealthBroken = false;
  c.rebornUsed = false;
  c.markedForDeath = false;
  c.avengeCounter = 0;
  return c;
}

export interface CombatSimulationOptions {
  recordEvents?: boolean;
  isGhost?: boolean;
  activeTribes?: string[];
}

export function simulateCombat(
  playerA: PlayerState,
  playerB: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
  rng: RngState,
  turn: number,
  livingPlayerCount: number,
  opts?: CombatSimulationOptions,
): CombatResult {
  const recordEvents = opts?.recordEvents ?? true;
  const isGhost = opts?.isGhost ?? false;
  const activeTribes = opts?.activeTribes && opts.activeTribes.length > 0 ? opts.activeTribes : catalog.activeTribes;

  let uidSeq = 1;
  const nextUid = (prefix = 'c') => `${prefix}_${uidSeq++}`;
  let damageDepth = 0;
  let summonDepth = 0;

  // Clone lightweight player wrappers so combat persistentData mutations don't leak unexpectedly
  const pA: PlayerState = {
    ...playerA,
    persistentData: { ...playerA.persistentData },
    heroPowerCustomData: { ...playerA.heroPowerCustomData },
    secondHeroPowerCustomData: playerA.secondHeroPowerCustomData ? { ...playerA.secondHeroPowerCustomData } : {},
    turnCounters: { ...playerA.turnCounters },
    tempElementalBonusKeyword: playerA.tempElementalBonusKeyword ? [...playerA.tempElementalBonusKeyword] : [],
    pendingChoices: [],
    board: [],
  };
  const pB: PlayerState = {
    ...playerB,
    persistentData: { ...playerB.persistentData },
    heroPowerCustomData: { ...playerB.heroPowerCustomData },
    secondHeroPowerCustomData: playerB.secondHeroPowerCustomData ? { ...playerB.secondHeroPowerCustomData } : {},
    turnCounters: { ...playerB.turnCounters },
    tempElementalBonusKeyword: playerB.tempElementalBonusKeyword ? [...playerB.tempElementalBonusKeyword] : [],
    pendingChoices: [],
    board: [],
  };

  let boardA: MinionInstance[] = playerA.board.map((m) => cloneForCombat(m, nextUid('cA')));
  let boardB: MinionInstance[] = playerB.board.map((m) => cloneForCombat(m, nextUid('cB')));

  const handA: HandCard[] = playerA.hand.map((h) => ({
    ...h,
    minion: h.minion ? cloneForCombat(h.minion, nextUid('hA')) : undefined,
    customData: h.customData ? { ...h.customData } : undefined,
  }));
  const handB: HandCard[] = playerB.hand.map((h) => ({
    ...h,
    minion: h.minion ? cloneForCombat(h.minion, nextUid('hB')) : undefined,
    customData: h.customData ? { ...h.customData } : undefined,
  }));
  pA.hand = handA;
  pB.hand = handB;
  pA.board = boardA;
  pB.board = boardB;

  const events: CombatEvent[] = [];
  const permanentDeltasA: PermanentDelta[] = [];
  const permanentDeltasB: PermanentDelta[] = [];
  const tavernBuffDeltaA = { attack: 0, health: 0 };
  const tavernBuffDeltaB = { attack: 0, health: 0 };
  const queuedHandA: Array<{ kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }> = [];
  const queuedHandB: Array<{ kind: 'MINION' | 'SPELL'; cardId: string; isGolden?: boolean }> = [];
  const deadMechsA: Array<{ cardId: string; isGolden: boolean }> = [];
  const deadMechsB: Array<{ cardId: string; isGolden: boolean }> = [];
  const deadAberrationsA: Array<{ cardId: string; isGolden: boolean; baseAttack: number; baseHealth: number }> = [];
  const deadAberrationsB: Array<{ cardId: string; isGolden: boolean; baseAttack: number; baseHealth: number }> = [];
  let oldGodWokenA = false;
  let oldGodWokenB = false;
  let oldGodDeathCounterA = 0;
  let oldGodDeathCounterB = 0;
  let abDeathsSinceWakeA = 0;
  let abDeathsSinceWakeB = 0;
  const diedCardIdsA: string[] = [];
  const diedCardIdsB: string[] = [];
  let teronSavedA: MinionInstance | null = null;
  let teronSavedB: MinionInstance | null = null;
  const attackedByA = new Set<string>();
  const attackedByB = new Set<string>();
  let deathsA = 0;
  let deathsB = 0;
  let gemDepth = 0;

  const emit = (
    type: CombatEvent['type'],
    textZh: string,
    extra?: { side?: 'A' | 'B'; actorUid?: string; targetUid?: string; value?: number },
  ) => {
    if (!recordEvents) return;
    events.push({
      stepIndex: events.length,
      type,
      textZh,
      side: extra?.side,
      actorUid: extra?.actorUid,
      targetUid: extra?.targetUid,
      value: extra?.value,
      boardA: snapshotBoard(boardA, pA, catalog),
      boardB: snapshotBoard(boardB, pB, catalog),
    });
  };

  const getBoard = (side: 'A' | 'B') => (side === 'A' ? boardA : boardB);
  const getPlayer = (side: 'A' | 'B') => (side === 'A' ? pA : pB);
  const getOther = (side: 'A' | 'B'): 'A' | 'B' => (side === 'A' ? 'B' : 'A');

  const makeCtx = (side: 'A' | 'B'): CombatContext => ({
    catalog,
    activeTribes,
    rng,
    turn,
    side,
    friendlyPlayer: getPlayer(side),
    enemyPlayer: getPlayer(getOther(side)),
    friendlyBoard: getBoard(side),
    enemyBoard: getBoard(getOther(side)),
    nextUid,
    summonAt,
    emit,
    addPermanentDelta: (s, delta) => {
      if (s === 'A') permanentDeltasA.push(delta);
      else permanentDeltasB.push(delta);
    },
    addCombatBuff,
    dealDamageToMinion,
    grantRandomBonusKeywordInCombat,
    queueHandCard: (s, card) => {
      if (s === 'A') queuedHandA.push(card);
      else queuedHandB.push(card);
      for (const ally of getBoard(s).slice()) {
        registry.minions[ally.cardId]?.onCardAddedToHandInCombat?.(makeCtx(s), ally);
      }
    },
    applyBloodGemInCombat,
    castCombatTavernSpell,
    buffOldGodInCombat,
    summonFromHandInCombat,
    getPlayerHand: (s) => (s === 'A' ? handA : handB),
    getCombatDeaths: (s) => (s === 'A' ? deathsA : deathsB),
    hasDeathrattle: hasAnyDeathrattle,
    triggerDeathrattles: (s, m, insertIdx, mult = 1) => {
      fireMinionDeathrattles(s, m, insertIdx, mult);
    },
  });

  function hasAnyDeathrattle(m: MinionInstance): boolean {
    if (registry.minions[m.cardId]?.onDeathrattle) return true;
    if ((m.magneticAttachments ?? []).some((att) => !!registry.minions[att.cardId]?.onDeathrattle)) return true;
    if (Array.isArray(m.customData.extraDeathrattles) && m.customData.extraDeathrattles.length > 0) return true;
    if (typeof m.customData.extraDeathrattlesJson === 'string') {
      try {
        const parsed = JSON.parse(m.customData.extraDeathrattlesJson);
        if (Array.isArray(parsed) && parsed.length > 0) return true;
      } catch {
        // ignore
      }
    }
    if (Number(m.customData.extraSkeletonDeathrattles ?? 0) > 0) return true;
    if (Number(m.customData.extraElemDeathrattles ?? 0) > 0) return true;
    if (m.customData.extraCoinDeathrattle) return true;
    if (m.customData._tamsinDr) return true;
    if (Number(m.customData.nightmareStacks ?? 0) > 0) return true;
    if (Number(m.customData.nightmareGoldenStacks ?? 0) > 0) return true;
    if (
      m.customData.dgFreshPerspective ||
      m.customData.dgMysticEssence ||
      m.customData.dgOffensiveSacrifice ||
      m.customData.dgDefensiveSacrifice ||
      m.customData.dgGolemancy
    ) {
      return true;
    }
    return false;
  }

  function fireCopiedDrEntry(
    side: 'A' | 'B',
    host: MinionInstance,
    entry: CopiedDeathrattleEntry | { cardId: string; isGolden?: boolean; stitchedList?: StitchedSnapshotItem[] } | string,
    insertIdx: number,
    deadStats: { attack: number; maxHealth: number },
  ): void {
    if (typeof entry === 'string') {
      const exProxy: MinionInstance = { ...host, cardId: entry, isGolden: false };
      const exName = catalog.minionById[entry]?.name ?? catalog.buddyById[entry]?.name ?? catalog.timewarpedMinionById[entry]?.name ?? entry;
      emit('DEATHRATTLE', `触发 ${getMinionName(host, catalog)} 复制的亡语（${exName}）`, { side, actorUid: host.uid });
      registry.minions[entry]?.onDeathrattle?.(makeCtx(side), exProxy, insertIdx);
      return;
    }
    if (!entry || typeof entry !== 'object') return;
    if ('kind' in entry) {
      if (entry.kind === 'CARD') {
        const extraCustom =
          entry.stitchedList && entry.stitchedList.length > 0
            ? { ...host.customData, stitchedList: JSON.stringify(entry.stitchedList) }
            : host.customData;
        const exProxy: MinionInstance = {
          ...host,
          cardId: entry.cardId,
          isGolden: !!entry.isGolden,
          customData: extraCustom,
        };
        const exName =
          catalog.minionById[entry.cardId]?.name ??
          catalog.tier7ById[entry.cardId]?.name ??
          catalog.buddyById[entry.cardId]?.name ??
          catalog.timewarpedMinionById[entry.cardId]?.name ??
          entry.cardId;
        emit('DEATHRATTLE', `触发 ${getMinionName(host, catalog)} 复制的亡语（${exName}）`, { side, actorUid: host.uid });
        registry.minions[entry.cardId]?.onDeathrattle?.(makeCtx(side), exProxy, insertIdx);
      } else if (entry.kind === 'SKELETON') {
        for (let s = 0; s < entry.count; s++) summonAt(side, 'BG_ICC_026t', insertIdx + s, false);
      } else if (entry.kind === 'ELEM') {
        for (let e = 0; e < entry.count; e++) {
          summonAt(side, 'BG22_HERO_001p_t1t', insertIdx + e, false, {
            nameOverride: '元素',
            baseAttack: 1,
            baseHealth: 1,
            racesOverride: ['ELEMENTAL'],
          });
        }
      } else if (entry.kind === 'NIGHTMARE') {
        for (let nm = 0; nm < entry.count; nm++) summonAt(side, 'BG37_Giant_822', insertIdx + nm, !!entry.isGolden);
      } else if (entry.kind === 'COIN') {
        makeCtx(side).queueHandCard(side, { kind: 'SPELL', cardId: 'BG28_810' });
      } else if (entry.kind === 'TAMSIN') {
        for (const ally of getBoard(side)) {
          const allySt = computeEffectiveStats(ally, getPlayer(side), getBoard(side), true, catalog);
          if (ally.uid !== host.uid && allySt.health > 0) {
            addCombatBuff(side, ally, Math.max(0, entry.atk), Math.max(0, entry.hp), '香氛护命匣');
          }
        }
      } else if (entry.kind === 'DG_FRESH') {
        const pl = getPlayer(side);
        pl.persistentData.nextTurnFreeRefreshes = Number(pl.persistentData.nextTurnFreeRefreshes ?? 0) + 2;
      } else if (entry.kind === 'DG_MYSTIC') {
        const sp = pickRandom(rng, catalog.tavernSpells.filter((s) => s.techLevel <= getPlayer(side).tavernTier && isSpellLegalForLobby(s.id, activeTribes)));
        if (sp) makeCtx(side).queueHandCard(side, { kind: 'SPELL', cardId: sp.id });
      } else if (entry.kind === 'DG_OFFENSE') {
        const ally = pickRandom(rng, getBoard(side));
        if (ally) addCombatBuff(side, ally, entry.atk || deadStats.attack, 0, '黑暗之赐·进攻献祭');
      } else if (entry.kind === 'DG_DEFENSE') {
        const ally = pickRandom(rng, getBoard(side));
        if (ally) addCombatBuff(side, ally, 0, entry.hp || deadStats.maxHealth, '黑暗之赐·防御献祭');
      } else if (entry.kind === 'DG_GOLEM') {
        summonAt(side, 'BG_ICC_026t', insertIdx, false, {
          nameOverride: '魔像',
          baseAttack: Math.max(1, entry.atk || deadStats.attack),
          baseHealth: Math.max(1, entry.hp || deadStats.maxHealth),
        });
      }
      return;
    }
    if ('cardId' in entry) {
      const extraCustom =
        entry.stitchedList && entry.stitchedList.length > 0
          ? { ...host.customData, stitchedList: JSON.stringify(entry.stitchedList) }
          : host.customData;
      const exProxy: MinionInstance = { ...host, cardId: entry.cardId, isGolden: !!entry.isGolden, customData: extraCustom };
      const exName =
        catalog.minionById[entry.cardId]?.name ??
        catalog.tier7ById[entry.cardId]?.name ??
        catalog.buddyById[entry.cardId]?.name ??
        catalog.timewarpedMinionById[entry.cardId]?.name ??
        entry.cardId;
      emit('DEATHRATTLE', `触发 ${getMinionName(host, catalog)} 复制的亡语（${exName}）`, { side, actorUid: host.uid });
      registry.minions[entry.cardId]?.onDeathrattle?.(makeCtx(side), exProxy, insertIdx);
    }
  }

  function fireMinionDeathrattles(
    side: 'A' | 'B',
    m: MinionInstance,
    insertIdx: number,
    mult: number,
  ): void {
    const sc = registry.minions[m.cardId];
    const rawExtraDRs = Array.isArray(m.customData.extraDeathrattles) ? m.customData.extraDeathrattles : [];
    let jsonExtraDRs: Array<CopiedDeathrattleEntry | { cardId: string; isGolden?: boolean; stitchedList?: StitchedSnapshotItem[] } | string> = [];
    if (typeof m.customData.extraDeathrattlesJson === 'string') {
      try {
        const parsed = JSON.parse(m.customData.extraDeathrattlesJson);
        if (Array.isArray(parsed)) jsonExtraDRs = parsed;
      } catch {
        jsonExtraDRs = [];
      }
    }
    const extraDRs = [...rawExtraDRs, ...jsonExtraDRs];
    const skelDRs = Number(m.customData.extraSkeletonDeathrattles ?? 0);
    const elemDRs = Number(m.customData.extraElemDeathrattles ?? 0);
    const coinDR = !!m.customData.extraCoinDeathrattle;
    const tamsinDR = !!m.customData._tamsinDr;
    const nightmareStacks = Number(m.customData.nightmareStacks ?? 0);
    const nightmareGoldenStacks = Number(m.customData.nightmareGoldenStacks ?? 0);
    const hasDgDr = !!(m.customData.dgFreshPerspective || m.customData.dgMysticEssence || m.customData.dgOffensiveSacrifice || m.customData.dgDefensiveSacrifice || m.customData.dgGolemancy);
    const magDRs = (m.magneticAttachments ?? []).filter((att) => !!registry.minions[att.cardId]?.onDeathrattle);
    if (!(sc?.onDeathrattle || magDRs.length > 0 || extraDRs.length > 0 || skelDRs > 0 || elemDRs > 0 || coinDR || tamsinDR || nightmareStacks > 0 || nightmareGoldenStacks > 0 || hasDgDr)) {
      return;
    }
    const deadStats = computeEffectiveStats(m, getPlayer(side), getBoard(side), true, catalog);
    const sidePlayer = getPlayer(side);
    for (let t = 0; t < mult; t++) {
      sidePlayer.persistentData.totalDeathrattlesTriggered =
        Number(sidePlayer.persistentData.totalDeathrattlesTriggered ?? 0) + 1;
      if (sc?.onDeathrattle) {
        emit('DEATHRATTLE', `触发 ${getMinionName(m, catalog)} 的亡语`, { side, actorUid: m.uid });
        sc.onDeathrattle(makeCtx(side), m, insertIdx);
      }
      for (const att of magDRs) {
        const attProxy: MinionInstance = { ...m, cardId: att.cardId, isGolden: att.isGolden };
        registry.minions[att.cardId]?.onDeathrattle?.(makeCtx(side), attProxy, insertIdx);
      }
      for (const extra of extraDRs) {
        fireCopiedDrEntry(side, m, extra, insertIdx, deadStats);
      }
      if (skelDRs > 0) {
        if (!sc?.onDeathrattle) {
          emit('DEATHRATTLE', `触发 ${getMinionName(m, catalog)} 的亡语（召唤 ${skelDRs} 个骷髅）`, { side, actorUid: m.uid });
        }
        for (let s = 0; s < skelDRs; s++) summonAt(side, 'BG_ICC_026t', insertIdx + s, false);
      }
      if (elemDRs > 0) {
        for (let e = 0; e < elemDRs; e++) {
          summonAt(side, 'BG22_HERO_001p_t1t', insertIdx + e, false, {
            nameOverride: '元素',
            baseAttack: 1,
            baseHealth: 1,
            racesOverride: ['ELEMENTAL'],
          });
        }
      }
      for (let nm = 0; nm < nightmareStacks; nm++) summonAt(side, 'BG37_Giant_822', insertIdx + nm, false);
      for (let nm = 0; nm < nightmareGoldenStacks; nm++) summonAt(side, 'BG37_Giant_822', insertIdx + nightmareStacks + nm, true);
      if (m.customData.dgGolemancy) {
        summonAt(side, 'BG_ICC_026t', insertIdx, false, {
          nameOverride: '魔像',
          baseAttack: Math.max(1, deadStats.attack),
          baseHealth: Math.max(1, deadStats.maxHealth),
        });
      }
      if (coinDR) {
        makeCtx(side).queueHandCard(side, { kind: 'SPELL', cardId: 'BG28_810' });
        emit('DEATHRATTLE', `${getMinionName(m, catalog)} 亡语：获取一张酒馆币`, { side, actorUid: m.uid });
      }
      if (tamsinDR) {
        const atk = Math.max(0, deadStats.attack);
        const hp = Math.max(0, deadStats.maxHealth);
        for (const ally of getBoard(side)) {
          const allySt = computeEffectiveStats(ally, getPlayer(side), getBoard(side), true, catalog);
          if (ally.uid !== m.uid && allySt.health > 0) addCombatBuff(side, ally, atk, hp, '香氛护命匣');
        }
      }
      if (m.customData.dgFreshPerspective) {
        const pl = getPlayer(side);
        pl.persistentData.nextTurnFreeRefreshes = Number(pl.persistentData.nextTurnFreeRefreshes ?? 0) + 2;
      }
      if (m.customData.dgMysticEssence) {
        const sp = pickRandom(rng, catalog.tavernSpells.filter((s) => s.techLevel <= getPlayer(side).tavernTier && isSpellLegalForLobby(s.id, activeTribes)));
        if (sp) makeCtx(side).queueHandCard(side, { kind: 'SPELL', cardId: sp.id });
      }
      if (m.customData.dgOffensiveSacrifice) {
        const ally = pickRandom(rng, getBoard(side));
        if (ally) addCombatBuff(side, ally, deadStats.attack, 0, '黑暗之赐·进攻献祭');
      }
      if (m.customData.dgDefensiveSacrifice) {
        const ally = pickRandom(rng, getBoard(side));
        if (ally) addCombatBuff(side, ally, 0, deadStats.maxHealth, '黑暗之赐·防御献祭');
      }
    }
  }

  function applyBloodGemInCombat(
    side: 'A' | 'B',
    target: MinionInstance,
    count = 1,
    opts?: { permanent?: boolean; sourceName?: string },
  ): void {
    if (gemDepth > 6) return;
    gemDepth++;
    try {
      const pl = getPlayer(side);
      const board = getBoard(side);
      const atk = 1 + Number(pl.persistentData.bloodGemBonusAtk ?? 0);
      const hp = 1 + Number(pl.persistentData.bloodGemBonusHp ?? 0);
      for (let i = 0; i < count; i++) {
        if (opts?.permanent && target.originUid) {
          const deltas = side === 'A' ? permanentDeltasA : permanentDeltasB;
          deltas.push({
            originUid: target.originUid,
            addAttack: atk,
            addHealth: hp,
            sourceName: opts.sourceName ?? '鲜血宝石',
            sourceCardId: 'BG20_GEM',
            customDataDelta: { bloodGemsApplied: 1 },
          });
        }
        addCombatBuff(side, target, atk, hp, opts?.sourceName ?? '鲜血宝石', undefined, !!opts?.permanent);
        for (const ally of board.slice()) {
          registry.minions[ally.cardId]?.onBloodGemAppliedInCombat?.(makeCtx(side), ally, target);
        }
      }
    } finally {
      gemDepth--;
    }
  }

  function buffOldGodInCombat(side: 'A' | 'B', atk: number, hp: number, sourceName = '神明'): void {
    const pl = getPlayer(side);
    if (!pl.persistentData.oldGodId) return;
    pl.persistentData.oldGodAtk = Math.max(1, Number(pl.persistentData.oldGodAtk ?? 1) + atk);
    pl.persistentData.oldGodHp = Math.max(1, Number(pl.persistentData.oldGodHp ?? 1) + hp);
    emit('BUFF', `${sourceName}：神明获得 +${atk}/+${hp}（${pl.persistentData.oldGodAtk}/${pl.persistentData.oldGodHp}）`, { side });
  }

  function castCombatTavernSpell(side: 'A' | 'B', spellCardId: string, repeat = 1): void {
    const pl = getPlayer(side);
    const board = getBoard(side);
    const tvDelta = side === 'A' ? tavernBuffDeltaA : tavernBuffDeltaB;
    const spName = catalog.spellById[spellCardId]?.name ?? spellCardId;
    const spBonusAtk = Number(pl.persistentData.spellBonusAtk ?? 0);
    const spBonusHp = Number(pl.persistentData.spellBonusHp ?? 0);

    for (let r = 0; r < repeat; r++) {
      pl.persistentData.totalTavernSpellsCast = Number(pl.persistentData.totalTavernSpellsCast ?? 0) + 1;
      emit('START_OF_COMBAT', `战斗中施放酒馆法术：${spName}`, { side });

      // Apply immediate combat-only spell effect (board buffs are combat-only unless Tarecgosa/Poet!)
      if (spellCardId === 'BG28_168') {
        // 闪亮的戒指: +1/+1 (+ spell bonus) to all friendly minions (combat only unless retained)
        for (const ally of board) {
          addCombatBuff(side, ally, 1 + spBonusAtk, 1 + spBonusHp, '闪亮的戒指');
        }
      } else if (spellCardId === 'BG37_320') {
        // 戈德林的祝福: 在本局对战中，你的野兽拥有+2/+2 (+法术加成)
        pl.persistentData.goldrinnAtk = Number(pl.persistentData.goldrinnAtk ?? 0) + 2 + spBonusAtk;
        pl.persistentData.goldrinnHp = Number(pl.persistentData.goldrinnHp ?? 0) + 2 + spBonusHp;
      }

      // Per user Q1 confirmation:
      // Combat-cast Tavern Spells trigger BOTH board-buff listeners (combat-only) AND permanent tavern/aura scaling!
      for (const ally of board.slice()) {
        const sc = registry.minions[ally.cardId];
        sc?.onCastSpellInCombat?.(makeCtx(side), ally, spellCardId);

        // Built-in handlers for existing spell listeners when triggered in combat
        const mult = ally.isGolden ? 2 : 1;
        if (ally.cardId === 'BG28_707') {
          // 活化艾泽里特: permanent tavern Elemental buff -> RETAINED!
          const b = 3 * mult;
          pl.persistentData.tavernTribeAtk_ELEMENTAL = Number(pl.persistentData.tavernTribeAtk_ELEMENTAL ?? 0) + b;
          pl.persistentData.tavernTribeHp_ELEMENTAL = Number(pl.persistentData.tavernTribeHp_ELEMENTAL ?? 0) + b;
        } else if (ally.cardId === 'BG33_826') {
          // 老迈的船长: Pirates +3/+2 -> COMBAT ONLY (unless Tarecgosa/Poet)!
          for (const p of board) {
            if (hasTribe(p, 'PIRATE', catalog)) addCombatBuff(side, p, 3 * mult, 2 * mult, '老迈的船长');
          }
        } else if (ally.cardId === 'BG27_005') {
          // 时空船长钩尾: All minions +1 atk -> COMBAT ONLY!
          for (const p of board) {
            addCombatBuff(side, p, 1 * mult, 0, '时空船长钩尾');
          }
        } else if (ally.cardId === 'BG32_822') {
          // 火铸唤魔师: permanently improves its SoC buff via fireforgedExtra (Q1/Q2)!
          const step = ally.isGolden ? 4 : 2;
          ally.customData.fireforgedExtra = Number(ally.customData.fireforgedExtra ?? 0) + step;
          if (ally.originUid) {
            const deltas = side === 'A' ? permanentDeltasA : permanentDeltasB;
            deltas.push({
              originUid: ally.originUid,
              addAttack: 0,
              addHealth: 0,
              sourceName: '火铸唤魔师',
              customDataDelta: { fireforgedExtra: step },
            });
          }
        } else if (ally.cardId === 'BG34_692') {
          // 被遗忘者纺织工: Undead Army +3 atk -> PERMANENT!
          pl.persistentData.undeadArmyAtk = Number(pl.persistentData.undeadArmyAtk ?? 0) + 3 * mult;
        }
      }
      void tvDelta;
    }
  }

  function summonFromHandInCombat(side: 'A' | 'B', handCardUid: string): MinionInstance | null {
    const hand = side === 'A' ? handA : handB;
    const hIdx = hand.findIndex((h) => h.uid === handCardUid);
    if (hIdx < 0) return null;
    const hc = hand[hIdx];
    if (hc.kind !== 'MINION' || !hc.minion) return null;
    const board = getBoard(side);
    if (board.length >= MAX_BOARD_SIZE) {
      for (const ally of board.slice()) {
        registry.minions[ally.cardId]?.onSummonOverflow?.(makeCtx(side), ally, hc.cardId);
      }
      return null;
    }
    const clone = cloneForCombat(hc.minion, nextUid(`hs${side}`));
    clone.originUid = undefined; // Hand-summoned combat copy is temporary!
    // Remove from combat hand so it won't be double-summoned
    hand.splice(hIdx, 1);
    board.push(clone);
    if (clone.cardId === 'BG_TTN_401') {
      const pl = getPlayer(side);
      pl.persistentData.astralAutomatonSummoned = Number(pl.persistentData.astralAutomatonSummoned ?? 0) + 1;
      clone.customData.countedAsSummoned = true;
    }
    emit('SUMMON', `从手牌召唤 ${clone.isGolden ? '金色' : ''}${getMinionName(clone, catalog)}`, {
      side,
      actorUid: clone.uid,
    });
    const heroSc = registry.heroes[getEffectiveHeroId(getPlayer(side))];
    heroSc?.onFriendlySummonedInCombat?.(makeCtx(side), clone);
    for (const existing of board.slice()) {
      if (existing.uid === clone.uid) continue;
      registry.minions[existing.cardId]?.onFriendlySummonedInCombat?.(makeCtx(side), existing, clone);
    }
    return clone;
  }

  function addCombatBuff(
    side: 'A' | 'B',
    target: MinionInstance,
    atk: number,
    hp: number,
    sourceName: string,
    keywords?: Keyword[],
    skipRetain?: boolean,
  ) {
    if (atk === 0 && hp === 0 && (!keywords || keywords.length === 0)) return;
    target.combatEnchantments.push({
      id: nextUid('cenc'),
      sourceName,
      attack: atk,
      health: hp,
      keywords,
      temporaryCombatOnly: true,
    });
    if (keywords) {
      for (const kw of keywords) {
        if (kw === 'DIVINE_SHIELD') {
          target.divineShieldBroken = false;
          target.divineShieldLayers = Math.max(1, target.divineShieldLayers ?? 0);
        }
        if (kw === 'VENOMOUS') target.venomousConsumed = false;
        if (kw === 'REBORN') target.rebornUsed = false;
        if (kw === 'STEALTH') target.stealthBroken = false;
      }
    }
    // 泰蕾苟萨 (BG21_015) & 执念诗心龙 (BG29_813) & 时空扭曲诗心龙 (BG34_Giant_314) permanent combat buff & keyword retention!
    if (target.originUid && !skipRetain) {
      const board = getBoard(side);
      const tIdx = board.indexOf(target);
      const isTarecgosa = target.cardId === 'BG21_015';
      const hasDgTarecgosa = !!target.customData.dgKeepCombatBuffs;
      let retainMult = isTarecgosa ? (target.isGolden ? 2 : 1) : hasDgTarecgosa ? 1 : 0;
      if (!isTarecgosa && hasTribe(target, 'DRAGON', catalog)) {
        const twPoet = board.find((m) => m.cardId === 'BG34_Giant_314');
        if (twPoet) retainMult = Math.max(retainMult, twPoet.isGolden ? 2 : 1);
        if (tIdx >= 0) {
          const left = tIdx > 0 ? board[tIdx - 1] : null;
          const right = tIdx < board.length - 1 ? board[tIdx + 1] : null;
          if (left?.cardId === 'BG29_813') retainMult = Math.max(retainMult, left.isGolden ? 2 : 1);
          if (right?.cardId === 'BG29_813') retainMult = Math.max(retainMult, right.isGolden ? 2 : 1);
        }
      }
      if (retainMult > 0) {
        const deltas = side === 'A' ? permanentDeltasA : permanentDeltasB;
        deltas.push({
          originUid: target.originUid,
          addAttack: atk * retainMult,
          addHealth: hp * retainMult,
          addKeywords: keywords && keywords.length > 0 ? [...keywords] : undefined,
          sourceName: isTarecgosa ? '泰蕾苟萨保留' : '诗心龙保留',
        });
      }
    }
    emit('BUFF', `${getMinionName(target, catalog)} 获得 ${atk >= 0 ? `+${atk}` : atk}/${hp >= 0 ? `+${hp}` : hp}（${sourceName}）`, {
      side,
      targetUid: target.uid,
    });
  }

  function grantRandomBonusKeywordInCombat(
    side: 'A' | 'B',
    target: MinionInstance,
    sourceName: string,
  ): Keyword | null {
    const missing = (BONUS_KEYWORD_POOL as readonly Keyword[]).filter((kw) => !hasKeyword(target, kw));
    const kw = pickRandom(rng, missing);
    if (!kw) return null;
    addCombatBuff(side, target, 0, 0, sourceName, [kw]);
    return kw;
  }

  function summonAt(
    side: 'A' | 'B',
    cardId: string,
    index: number,
    isGolden = false,
    overrides?: Partial<MinionInstance>,
  ): MinionInstance | null {
    if (summonDepth > 12) return null;
    const board = getBoard(side);
    const player = getPlayer(side);
    if (board.length >= MAX_BOARD_SIZE) {
      // Summon overflow hooks (萨隆邪铁巨怪 / 雷鸣憎恶 / 古墓捣蛋鬼)
      for (const ally of board.slice()) {
        registry.minions[ally.cardId]?.onSummonOverflow?.(makeCtx(side), ally, cardId);
      }
      return null;
    }
    summonDepth++;
    try {
      const m = createMinionInstance(nextUid(`sum${side}`), catalog, cardId, isGolden, overrides);
      const insertIdx = Math.max(0, Math.min(board.length, index));
      board.splice(insertIdx, 0, m);

      // Track 星元自动机 summon counter
      if (cardId === 'BG_TTN_401') {
        player.persistentData.astralAutomatonSummoned = Number(player.persistentData.astralAutomatonSummoned ?? 0) + 1;
        m.customData.countedAsSummoned = true;
      }

      emit('SUMMON', `召唤 ${m.isGolden ? '金色' : ''}${getMinionName(m, catalog)}`, {
        side,
        actorUid: m.uid,
      });

      // Hero hook: 格雷布 (TB_BaconShop_HERO_95)
      const heroScript = registry.heroes[getEffectiveHeroId(player)];
      heroScript?.onFriendlySummonedInCombat?.(makeCtx(side), m);

      // Friendly minion summon hooks (香蕉猛猿, 深潜巨兽, 偏折机器人, etc.)
      for (const existing of board.slice()) {
        if (existing.uid === m.uid) continue;
        if (existing.damageTakenInCombat >= computeEffectiveStats(existing, player, board, true, catalog).maxHealth) continue;
        const sc = registry.minions[existing.cardId];
        sc?.onFriendlySummonedInCombat?.(makeCtx(side), existing, m);
      }

      return m;
    } finally {
      summonDepth--;
    }
  }

  function dealDamageToMinion(
    targetSide: 'A' | 'B',
    target: MinionInstance,
    rawAmount: number,
    sourceSide: 'A' | 'B' | null,
    source: MinionInstance | null,
    isAttack: boolean,
  ): void {
    if (rawAmount <= 0 || damageDepth > 12) return;
    const targetBoard = getBoard(targetSide);
    const targetPlayer = getPlayer(targetSide);
    const sourceBoard = sourceSide ? getBoard(sourceSide) : [];
    const sourcePlayer = sourceSide ? getPlayer(sourceSide) : null;

    if (!targetBoard.includes(target)) return;

    damageDepth++;
    try {
      // Resilient (坚韧): takes half damage rounded up when ATTACKED
      let dmg = rawAmount;
      if (isAttack && hasKeyword(target, 'RESILIENT')) {
        dmg = Math.ceil(dmg / 2);
      }

      // Divine Shield absorbs any >0 damage (supports multi-layer shield from BG37_Giant_172)
      if (hasKeyword(target, 'DIVINE_SHIELD')) {
        // Notify 时空扭曲强光护卫 (BG37_176) of prevented damage
        for (const ally of targetBoard.slice()) {
          registry.minions[ally.cardId]?.onFriendlyDivineShieldPrevented?.(makeCtx(targetSide), ally, dmg);
        }
        const layers = target.divineShieldLayers ?? 1;
        if (layers > 1) {
          target.divineShieldLayers = layers - 1;
          emit('SHIELD_BREAK', `${getMinionName(target, catalog)} 的圣盾抵挡伤害（剩余 ${layers - 1} 层）！`, {
            side: targetSide,
            targetUid: target.uid,
          });
          if (isAttack && source) {
            registry.minions[target.cardId]?.onAttacked?.(makeCtx(targetSide), target, source);
          }
          return;
        }
        target.divineShieldBroken = true;
        target.divineShieldLayers = 0;
        emit('SHIELD_BREAK', `${getMinionName(target, catalog)} 的圣盾破碎！`, {
          side: targetSide,
          targetUid: target.uid,
        });
        // Notify friendly minions of Divine Shield loss (硬锤英雄 / 明光生成机 / 机器人发射机 / 时空扭曲宝石切分者 / 时空扭曲机鱼圣者)
        for (const ally of targetBoard.slice()) {
          const sc = registry.minions[ally.cardId];
          sc?.onFriendlyDivineShieldLostInCombat?.(makeCtx(targetSide), ally, target);
        }
        if (isAttack && source) {
          registry.minions[target.cardId]?.onAttacked?.(makeCtx(targetSide), target, source);
        }
        return;
      }

      const beforeStats = computeEffectiveStats(target, targetPlayer, targetBoard, true, catalog);
      target.damageTakenInCombat += dmg;
      const afterHp = beforeStats.maxHealth - target.damageTakenInCombat;
      const overkill = afterHp < 0 ? Math.abs(afterHp) : 0;

      // Venomous / Poisonous check
      let venomKilled = false;
      if (
        source &&
        (hasKeyword(source, 'VENOMOUS') || hasKeyword(source, 'POISONOUS')) &&
        !target.markedForDeath &&
        beforeStats.health > 0
      ) {
        venomKilled = true;
        target.markedForDeath = true;
        if (hasKeyword(source, 'VENOMOUS') && !hasKeyword(source, 'POISONOUS')) {
          source.venomousConsumed = true;
        }
        emit('VENOM_KILL', `${getMinionName(source, catalog)} 的毒性消灭了 ${getMinionName(target, catalog)}！`, {
          side: targetSide,
          actorUid: source.uid,
          targetUid: target.uid,
          value: dmg,
        });
      } else {
        emit('DAMAGE', `${getMinionName(target, catalog)} 受到 ${dmg} 点伤害`, {
          side: targetSide,
          actorUid: source?.uid,
          targetUid: target.uid,
          value: dmg,
        });
      }

      // Track Leeroy killer (莽神火车王 BG23_318)
      const killed = beforeStats.health > 0 && (afterHp <= 0 || venomKilled);
      if (killed && source) {
        target.customData.killedByUid = source.uid;
        target.customData.killedBySide = sourceSide ?? '';
      }

      // Fire onAfterDealDamage / mission progress / kill hero hooks
      if (source && sourceSide && sourcePlayer) {
        const sc = registry.minions[source.cardId];
        sc?.onAfterDealDamage?.(makeCtx(sourceSide), source, target, dmg, killed, overkill, isAttack);
        // Track permanent damage mission for 财宝鹦鹉 / 罗缇 / 灰雾渗透者 (requires originUid)
        if (source.originUid && (source.cardId === 'BG36_763' || source.cardId === 'BG37_324' || source.cardId === 'BG37_863')) {
          const delta = sourceSide === 'A' ? permanentDeltasA : permanentDeltasB;
          delta.push({
            originUid: source.originUid,
            addAttack: 0,
            addHealth: 0,
            sourceName: getMinionName(source, catalog),
            addMissionProgress: dmg,
          });
        }
        if (dmg > 0) {
          registry.heroes[getEffectiveHeroId(sourcePlayer)]?.onFriendlyDamageDealtInCombat?.(makeCtx(sourceSide), dmg);
        }
        // Hero hook: 洛卡拉 (BG20_HERO_100)
        if (killed) {
          const killerHero = registry.heroes[getEffectiveHeroId(sourcePlayer)];
          killerHero?.onFriendlyKillInCombat?.(makeCtx(sourceSide), source);
        }
      }

      // Expose deadMechs inside friendlyPlayer.persistentData during deathrattle (e.g. 坎格尔的学徒 BGS_012)
      pA.persistentData._deadMechsJson = JSON.stringify(deadMechsA);
      pB.persistentData._deadMechsJson = JSON.stringify(deadMechsB);

      // Notify onCombatDamaged (巨饿冬鳍鱼人 BG29_300)
      if (dmg > 0) {
        registry.minions[target.cardId]?.onCombatDamaged?.(makeCtx(targetSide), target, dmg);
        if (source && sourceSide && sourceSide !== targetSide) {
          triggerAkazSecretOnEnemyDamage(makeCtx(targetSide), source, dmg);
        }
      }

      // Track 被攻击 trigger (小鬼大帝 / 散漫的睡魔 / 防御机械体)
      if (isAttack && source) {
        const defScript = registry.minions[target.cardId];
        defScript?.onAttacked?.(makeCtx(targetSide), target, source);
      }

      void sourceBoard;
    } finally {
      damageDepth--;
    }
  }

  function resolveDeaths(): void {
    let safety = 0;
    while (safety++ < 40) {
      const deadListA: Array<{ m: MinionInstance; idx: number }> = [];
      const deadListB: Array<{ m: MinionInstance; idx: number }> = [];

      for (let i = 0; i < boardA.length; i++) {
        const m = boardA[i];
        const st = computeEffectiveStats(m, pA, boardA, true, catalog);
        if (st.health <= 0 || m.markedForDeath) deadListA.push({ m, idx: i });
      }
      for (let i = 0; i < boardB.length; i++) {
        const m = boardB[i];
        const st = computeEffectiveStats(m, pB, boardB, true, catalog);
        if (st.health <= 0 || m.markedForDeath) deadListB.push({ m, idx: i });
      }

      if (deadListA.length === 0 && deadListB.length === 0) break;

      // Capture Titus Deathrattle multipliers from surviving minions on each board before removing dead?
      // Official rule: if Titus dies simultaneously with a Deathrattle minion, Titus is gone; surviving Titus only count.
      const deadSetA = new Set(deadListA.map((x) => x.m.uid));
      const deadSetB = new Set(deadListB.map((x) => x.m.uid));
      const survivingA = boardA.filter((m) => !deadSetA.has(m.uid));
      const survivingB = boardB.filter((m) => !deadSetB.has(m.uid));
      const drMultA = getDeathrattleMultiplier(survivingA);
      const drMultB = getDeathrattleMultiplier(survivingB);

      // Remove dead minions while preserving death slot order
      const removeSide = (side: 'A' | 'B', list: Array<{ m: MinionInstance; idx: number }>) => {
        const board = getBoard(side);
        const deadUids = new Set(list.map((d) => d.m.uid));
        const filtered = board.filter((m) => !deadUids.has(m.uid));
        if (side === 'A') {
          boardA = filtered;
          pA.board = boardA;
          deathsA += list.length;
        } else {
          boardB = filtered;
          pB.board = boardB;
          deathsB += list.length;
        }
        for (const d of list) {
          if (side === 'A') diedCardIdsA.push(d.m.cardId);
          else diedCardIdsB.push(d.m.cardId);
          if (hasTribe(d.m, 'MECHANICAL', catalog)) {
            if (side === 'A') deadMechsA.push({ cardId: d.m.cardId, isGolden: d.m.isGolden });
            else deadMechsB.push({ cardId: d.m.cardId, isGolden: d.m.isGolden });
          }
          if (
            hasTribe(d.m, 'ABERRATION', catalog) &&
            d.m.cardId !== 'BGFYM_000' &&
            d.m.cardId !== 'BGFYM_009' &&
            d.m.cardId !== 'BGFYM_011'
          ) {
            const st = computeEffectiveStats(d.m, getPlayer(side), board, true, catalog);
            const rec = { cardId: d.m.cardId, isGolden: d.m.isGolden, baseAttack: st.attack, baseHealth: st.maxHealth };
            if (side === 'A') {
              deadAberrationsA.push(rec);
              abDeathsSinceWakeA += 1;
            } else {
              deadAberrationsB.push(rec);
              abDeathsSinceWakeB += 1;
            }
          }
          if (d.m.cardId === 'BGFYM_009') {
            // 恩佐斯 goes back to sleep after dying!
            if (side === 'A') {
              oldGodWokenA = false;
              oldGodDeathCounterA += 1;
              abDeathsSinceWakeA = 0;
            } else {
              oldGodWokenB = false;
              oldGodDeathCounterB += 1;
              abDeathsSinceWakeB = 0;
            }
          }
          emit('DEATH', `${getMinionName(d.m, catalog)} 阵亡`, { side, actorUid: d.m.uid });
          // Update friendly combat death count
          const plSide = getPlayer(side);
          plSide.persistentData._combatFriendlyDeaths = Number(plSide.persistentData._combatFriendlyDeaths ?? 0) + 1;
          // Notify surviving allies & hero of friendly death
          for (const ally of getBoard(side).slice()) {
            registry.minions[ally.cardId]?.onFriendlyMinionDiedInCombat?.(makeCtx(side), ally, d.m);
          }
          registry.heroes[getEffectiveHeroId(plSide)]?.onFriendlyDiedInCombat?.(makeCtx(side), d.m);
          // Enemy died hero hook (e.g. 拉法姆)
          const enemyHero = registry.heroes[getEffectiveHeroId(getPlayer(getOther(side)))];
          enemyHero?.onEnemyDiedInCombat?.(makeCtx(getOther(side)), d.m);
        }
      };

      removeSide('A', deadListA);
      removeSide('B', deadListB);
      const survivorsBeforeSummonsA = new Set(boardA.map((m) => m.uid));
      const survivorsBeforeSummonsB = new Set(boardB.map((m) => m.uid));
      pA.persistentData._deadMechsJson = JSON.stringify(deadMechsA);
      pB.persistentData._deadMechsJson = JSON.stringify(deadMechsB);
      pA.persistentData._deadAberrationsJson = JSON.stringify(deadAberrationsA.slice(0, 2));
      pB.persistentData._deadAberrationsJson = JSON.stringify(deadAberrationsB.slice(0, 2));
      pA.persistentData.lastDiedCardIdsJson = JSON.stringify(diedCardIdsA.slice(0, 12));
      pB.persistentData.lastDiedCardIdsJson = JSON.stringify(diedCardIdsB.slice(0, 12));

      // 0) Hero Power board-space triggers have HIGHEST priority (e.g., 范达尔·雷矛, 德雷克塔尔, 厄祖玛特, 塔维什)
      //    firing as soon as board space opens, BEFORE Deathrattles, Reborn, Avenge, Old Gods, and Minion hooks!
      let heroSpaceFiredA = false;
      let heroSpaceFiredB = false;
      if (boardA.length < MAX_BOARD_SIZE) {
        heroSpaceFiredA = true;
        registry.heroes[getEffectiveHeroId(pA)]?.onBoardSpaceOpened?.(makeCtx('A'));
      }
      if (boardB.length < MAX_BOARD_SIZE) {
        heroSpaceFiredB = true;
        registry.heroes[getEffectiveHeroId(pB)]?.onBoardSpaceOpened?.(makeCtx('B'));
      }

      // 1) Fire DEATHRATTLES (official rule: Deathrattle resolves before Reborn!)
      const triggerSideDR = (side: 'A' | 'B', list: Array<{ m: MinionInstance; idx: number }>, mult: number) => {
        let offset = 0;
        let removedBefore = 0;
        for (const d of list) {
          if (hasAnyDeathrattle(d.m)) {
            const insertIdx = Math.min(getBoard(side).length, Math.max(0, d.idx - removedBefore + offset));
            const beforeLen = getBoard(side).length;
            fireMinionDeathrattles(side, d.m, insertIdx, mult);
            offset += Math.max(0, getBoard(side).length - beforeLen);
          }
          removedBefore += 1;
        }
      };
      triggerSideDR('A', deadListA, drMultA);
      triggerSideDR('B', deadListB, drMultB);

      // 2) Fire REBORN AFTER Deathrattles
      const triggerSideReborn = (side: 'A' | 'B', list: Array<{ m: MinionInstance; idx: number }>) => {
        for (const d of list) {
          if (!hasKeyword(d.m, 'REBORN')) continue;
          const board = getBoard(side);
          if (board.length >= MAX_BOARD_SIZE) continue;
          const rebornMinion = createMinionInstance(nextUid(`rb${side}`), catalog, d.m.cardId, d.m.isGolden, {
            rebornUsed: true,
            isToken: d.m.isToken,
            nameOverride: d.m.nameOverride,
            racesOverride: d.m.racesOverride,
          });
          // Reborn respawns at 1 HP — OR full health & enchantments if rebornFullHealth (BG34_Giant_342 / Dark Gift)
          if (d.m.rebornFullHealth) {
            rebornMinion.baseAttack = d.m.baseAttack;
            rebornMinion.baseHealth = d.m.baseHealth;
            rebornMinion.permanentEnchantments = d.m.permanentEnchantments.map((e) => ({ ...e }));
            rebornMinion.combatEnchantments = d.m.combatEnchantments.map((e) => ({ ...e }));
            rebornMinion.magneticAttachments = d.m.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords] }));
            rebornMinion.customData = { ...d.m.customData };
            delete rebornMinion.customData.killedByUid;
            delete rebornMinion.customData.killedBySide;
            delete rebornMinion.customData.stitchedList;
            rebornMinion.divineShieldLayers = d.m.divineShieldLayers && d.m.divineShieldLayers > 0 ? d.m.divineShieldLayers : undefined;
            rebornMinion.baseKeywords = [...d.m.baseKeywords];
            rebornMinion.tempKeywordsUntilNextTurn = [...d.m.tempKeywordsUntilNextTurn];
            rebornMinion.damageTakenInCombat = 0;
            rebornMinion.divineShieldBroken = false;
            rebornMinion.rebornUsed = true;
            emit('REBORN', `${getMinionName(rebornMinion, catalog)} 满血复生！`, { side, actorUid: rebornMinion.uid });
          } else {
            rebornMinion.damageTakenInCombat = Math.max(0, rebornMinion.baseHealth - 1);
            emit('REBORN', `${getMinionName(rebornMinion, catalog)} 复生（1点生命）`, { side, actorUid: rebornMinion.uid });
          }
          const pos = Math.min(board.length, Math.max(0, d.idx));
          board.splice(pos, 0, rebornMinion);
          if (rebornMinion.cardId === 'BG_TTN_401') {
            const pl = getPlayer(side);
            pl.persistentData.astralAutomatonSummoned = Number(pl.persistentData.astralAutomatonSummoned ?? 0) + 1;
          }
          // Trigger hero & minion summon listeners
          const heroScRb = registry.heroes[getEffectiveHeroId(getPlayer(side))];
          heroScRb?.onFriendlySummonedInCombat?.(makeCtx(side), rebornMinion);
          for (const ally of board.slice()) {
            if (ally.uid === rebornMinion.uid) continue;
            registry.minions[ally.cardId]?.onFriendlySummonedInCombat?.(makeCtx(side), ally, rebornMinion);
          }
        }
      };
      triggerSideReborn('A', deadListA);
      triggerSideReborn('B', deadListB);

      // 3) Fire AVENGE counters for surviving allies (exclude tokens summoned by this batch's DR/Reborn)
      const triggerSideAvenge = (side: 'A' | 'B', deadCount: number, survivors: Set<string>) => {
        if (deadCount <= 0) return;
        for (const ally of getBoard(side).slice()) {
          if (!survivors.has(ally.uid)) continue;
          const allyStats = computeEffectiveStats(ally, getPlayer(side), getBoard(side), true, catalog);
          if (allyStats.health <= 0) continue;
          const sc = registry.minions[ally.cardId];
          if (!sc?.avengeThreshold || !sc.onAvenge) continue;
          ally.avengeCounter += deadCount;
          while (ally.avengeCounter >= sc.avengeThreshold) {
            ally.avengeCounter -= sc.avengeThreshold;
            emit('AVENGE', `触发 ${getMinionName(ally, catalog)} 的复仇（${sc.avengeThreshold}）`, { side, actorUid: ally.uid });
            sc.onAvenge(makeCtx(side), ally);
          }
        }
      };
      triggerSideAvenge('A', deadListA.length, survivorsBeforeSummonsA);
      triggerSideAvenge('B', deadListB.length, survivorsBeforeSummonsB);

      // 4) Fire board-space-opened hooks (e.g., 原型构筑机, 范达尔·雷矛, 凶饿的觅食者) & Old God wake-up!
      const tryWakeOldGod = (side: 'A' | 'B') => {
        const pl = getPlayer(side);
        const ogId = typeof pl.persistentData.oldGodId === 'string' ? pl.persistentData.oldGodId : '';
        if (!ogId) return;
        const alreadyWoken = side === 'A' ? oldGodWokenA : oldGodWokenB;
        if (alreadyWoken) return;
        const threshold = Number(pl.persistentData.oldGodThreshold ?? 4);
        const deathCnt = side === 'A' ? abDeathsSinceWakeA : abDeathsSinceWakeB;
        const rewakeBlocked = ogId !== 'BGFYM_009' && (side === 'A' ? oldGodDeathCounterA > 0 : oldGodDeathCounterB > 0);
        if (rewakeBlocked || deathCnt < threshold) return;
        const board = getBoard(side);
        if (board.length >= MAX_BOARD_SIZE) return;
        if (side === 'A') oldGodWokenA = true;
        else oldGodWokenB = true;
        const ogAtk = Math.max(1, Number(pl.persistentData.oldGodAtk ?? 1));
        const ogHp = Math.max(1, Number(pl.persistentData.oldGodHp ?? 1));
        const woken = summonAt(side, ogId, board.length, false, {
          baseAttack: ogAtk,
          baseHealth: ogHp,
        });
        if (woken && ogId === 'BGFYM_000') {
          // 克苏恩 (per Q3): randomly distribute attack & health points across other allies
          const others = getBoard(side).filter((x) => x.uid !== woken.uid);
          if (others.length > 0) {
            const atkMap = new Map<string, number>();
            const hpMap = new Map<string, number>();
            const atkStep = ogAtk <= 200 ? 1 : Math.ceil(ogAtk / 200);
            const hpStep = ogHp <= 200 ? 1 : Math.ceil(ogHp / 200);
            let remAtk = ogAtk;
            while (remAtk > 0) {
              const grant = Math.min(remAtk, atkStep);
              const pick = pickRandom(rng, others)!;
              atkMap.set(pick.uid, (atkMap.get(pick.uid) ?? 0) + grant);
              remAtk -= grant;
            }
            let remHp = ogHp;
            while (remHp > 0) {
              const grant = Math.min(remHp, hpStep);
              const pick = pickRandom(rng, others)!;
              hpMap.set(pick.uid, (hpMap.get(pick.uid) ?? 0) + grant);
              remHp -= grant;
            }
            for (const ally of others) {
              const a = atkMap.get(ally.uid) ?? 0;
              const h = hpMap.get(ally.uid) ?? 0;
              if (a > 0 || h > 0) addCombatBuff(side, ally, a, h, '克苏恩唤醒');
            }
          }
        }
      };

      tryWakeOldGod('A');
      tryWakeOldGod('B');

      if (boardA.length < MAX_BOARD_SIZE) {
        if (teronSavedA) {
          const restored = cloneForCombat(teronSavedA, nextUid('trA'));
          restored.originUid = undefined;
          teronSavedA = null;
          boardA.push(restored);
          emit('SUMMON', `飞速复活：重召 ${getMinionName(restored, catalog)}！`, { side: 'A', actorUid: restored.uid });
        }
        if (!heroSpaceFiredA) {
          registry.heroes[getEffectiveHeroId(pA)]?.onBoardSpaceOpened?.(makeCtx('A'));
        }
        for (const ally of boardA.slice()) {
          registry.minions[ally.cardId]?.onBoardSpaceOpened?.(makeCtx('A'), ally);
        }
      }
      if (boardB.length < MAX_BOARD_SIZE) {
        if (teronSavedB) {
          const restored = cloneForCombat(teronSavedB, nextUid('trB'));
          restored.originUid = undefined;
          teronSavedB = null;
          boardB.push(restored);
          emit('SUMMON', `飞速复活：重召 ${getMinionName(restored, catalog)}！`, { side: 'B', actorUid: restored.uid });
        }
        if (!heroSpaceFiredB) {
          registry.heroes[getEffectiveHeroId(pB)]?.onBoardSpaceOpened?.(makeCtx('B'));
        }
        for (const ally of boardB.slice()) {
          registry.minions[ally.cardId]?.onBoardSpaceOpened?.(makeCtx('B'), ally);
        }
      }
    }
  }

  const heroNameA = catalog.heroById[playerA.heroId]?.name ?? playerA.name;
  const heroNameB = catalog.heroById[playerB.heroId]?.name ?? playerB.name;
  emit('COMBAT_START', `第 ${turn} 回合战斗开始：${heroNameA} VS ${heroNameB}`);

  // Track initial board presence for hero SoC ordering (more minions goes first; tie = coin flip)
  const socOrder: Array<'A' | 'B'> =
    boardA.length > boardB.length
      ? ['A', 'B']
      : boardB.length > boardA.length
        ? ['B', 'A']
        : nextFloat(rng) < 0.5
          ? ['A', 'B']
          : ['B', 'A'];

  // 1A) Start of Combat: ALL Hero Powers & Second Hero Powers FIRST (highest priority!)
  for (const s of socOrder) {
    const pl = getPlayer(s);
    const heroSc = registry.heroes[getEffectiveHeroId(pl)];
    heroSc?.onStartOfCombat?.(makeCtx(s));
    // 随风而行 (TB_BaconShop_HP_086): leftmost minion gains WF, DS, Taunt
    if (pl.secondHeroPowerId === 'TB_BaconShop_HP_086' && getBoard(s).length > 0) {
      addCombatBuff(s, getBoard(s)[0], 0, 0, '随风而行', ['WINDFURY', 'DIVINE_SHIELD', 'TAUNT']);
    }
    // 飞速复活 (塔隆·血魔 BG25_HERO_103 / BG25_HERO_103p): destroy marked minion at SoC, resummon copy when space opens
    if (getEffectiveHeroId(pl) === 'BG25_HERO_103' || pl.secondHeroPowerId === 'BG25_HERO_103p') {
      const targetUid = String(pl.secondHeroPowerCustomData?.targetUid ?? pl.heroPowerCustomData?.teronTargetUid ?? '');
      const b = getBoard(s);
      const t = b.find((m) => (targetUid && m.originUid === targetUid) || m.customData.teronMarked);
      if (t) {
        if (s === 'A') teronSavedA = cloneForCombat(t, nextUid('svA'));
        else teronSavedB = cloneForCombat(t, nextUid('svB'));
        t.markedForDeath = true;
        emit('START_OF_COMBAT', `飞速复活：消灭 ${getMinionName(t, catalog)}，有空位时完整重召！`, { side: s, actorUid: t.uid });
      }
    }
  }
  resolveDeaths();
  // 1B) Start of Combat: Trinkets & Quest Rewards (after Hero Powers, before Minions)
  for (const s of socOrder) {
    runTrinketsStartOfCombat(makeCtx(s), registry);
    runDenathriusRewardStartOfCombat(makeCtx(s));
  }
  const hasPendingDeaths = (): boolean =>
    boardA.some((x) => x.markedForDeath || computeEffectiveStats(x, pA, boardA, true, catalog).health <= 0) ||
    boardB.some((x) => x.markedForDeath || computeEffectiveStats(x, pB, boardB, true, catalog).health <= 0);

  for (const s of socOrder) {
    for (const m of getBoard(s).slice()) {
      const curBoard = getBoard(s);
      const mIdx = curBoard.indexOf(m);
      if (mIdx < 0) continue;
      if (m.markedForDeath || computeEffectiveStats(m, getPlayer(s), curBoard, true, catalog).health <= 0) continue;
      const sc = registry.minions[m.cardId];
      if (sc?.onStartOfCombat) {
        emit('START_OF_COMBAT', `战斗开始：${getMinionName(m, catalog)} 触发效果`, { side: s, actorUid: m.uid });
        sc.onStartOfCombat(makeCtx(s), m);
        // Resolve immediate Start-of-Combat deaths (lethal damage OR markedForDeath) right away
        if (hasPendingDeaths()) {
          resolveDeaths();
        }
      }
      if (m.customData.dgJawsOfDeath && hasAnyDeathrattle(m)) {
        const drMult = getDeathrattleMultiplier(getBoard(s));
        fireMinionDeathrattles(s, m, Math.min(getBoard(s).length, mIdx + 1), drMult);
      }
      if (m.customData.dgAdmiration && mIdx > 0) {
        const left = getBoard(s)[mIdx - 1];
        if (left) {
          const lSt = computeEffectiveStats(left, getPlayer(s), getBoard(s), true, catalog);
          addCombatBuff(s, m, lSt.attack, lSt.maxHealth, '黑暗之赐·倾心于左');
        }
      }
      if (m.customData.dgResistance) {
        const st = computeEffectiveStats(m, getPlayer(s), getBoard(s), true, catalog);
        addCombatBuff(s, m, 0, st.maxHealth, '黑暗之赐·顽强抗性');
      }
      if (m.customData.dgHostility) {
        const st = computeEffectiveStats(m, getPlayer(s), getBoard(s), true, catalog);
        addCombatBuff(s, m, st.attack, 0, '黑暗之赐·敌意难息');
      }
      if (m.customData.dgTranscendence) {
        const st = computeEffectiveStats(m, getPlayer(s), getBoard(s), true, catalog);
        addCombatBuff(s, m, st.attack * 2, st.maxHealth * 2, '黑暗之赐·超凡脱俗');
      }
    }
    // Start of combat hand effects (e.g., 好斗的斥候 BG32_330)
    const hand = s === 'A' ? handA : handB;
    for (const hc of hand.slice()) {
      if (hc.kind === 'MINION' && hc.minion) {
        registry.minions[hc.minion.cardId]?.onStartOfCombatInHand?.(makeCtx(s), hc);
      }
    }
  }
  resolveDeaths();

  // Trigger Start-of-Combat board-space-opened hooks when starting with < 7 minions (e.g. 原型制造机 / 饥饿的觅食者)
  for (const s of socOrder) {
    const curBoard = getBoard(s);
    if (curBoard.length < MAX_BOARD_SIZE) {
      for (const ally of curBoard.slice()) {
        if (getBoard(s).length >= MAX_BOARD_SIZE) break;
        registry.minions[ally.cardId]?.onBoardSpaceOpened?.(makeCtx(s), ally);
      }
    }
  }

  // Check if any persistent battle spells exist (诺兹多姆的子嗣 / 优势压制)
  for (const s of ['A', 'B'] as const) {
    const pl = getPlayer(s);
    const board = getBoard(s);
    const oppBoard = getBoard(getOther(s));
    const oppPlayer = getPlayer(getOther(s));
    if (pl.persistentData.nextCombatDoubleLeftmostAtk && board.length > 0) {
      const left = board[0];
      const st = computeEffectiveStats(left, pl, board, true, catalog);
      addCombatBuff(s, left, st.attack, 0, '诺兹多姆的子嗣');
    }
    if (pl.persistentData.nextCombatUpperHand && oppBoard.length > 0) {
      const victim = pickRandom(rng, oppBoard);
      if (victim) {
        const st = computeEffectiveStats(victim, oppPlayer, oppBoard, true, catalog);
        if (st.maxHealth > 1) {
          victim.damageTakenInCombat = Math.max(victim.damageTakenInCombat, st.maxHealth - 1);
          emit('START_OF_COMBAT', `优势压制将 ${getMinionName(victim, catalog)} 生命值变为 1`, {
            side: getOther(s),
            targetUid: victim.uid,
          });
        }
      }
    }
  }

  // 2) Main Attack Loop
  let currentSide: 'A' | 'B' =
    boardA.length > boardB.length
      ? 'A'
      : boardB.length > boardA.length
        ? 'B'
        : nextFloat(rng) < 0.5
          ? 'A'
          : 'B';

  let stepCount = 0;
  while (boardA.length > 0 && boardB.length > 0 && stepCount++ < 120) {
    // Stalemate check: neither side has an attacker with attack > 0
    const canAttackA = boardA.some((m) => computeEffectiveStats(m, pA, boardA, true, catalog).attack > 0 && !hasKeyword(m, 'CANT_ATTACK'));
    const canAttackB = boardB.some((m) => computeEffectiveStats(m, pB, boardB, true, catalog).attack > 0 && !hasKeyword(m, 'CANT_ATTACK'));
    if (!canAttackA && !canAttackB) {
      emit('STALEMATE', '双方均无攻击力，判定为平局！');
      break;
    }

    const atkSide = currentSide;
    const defSide = getOther(atkSide);
    const atkBoard = getBoard(atkSide);
    const defBoard = getBoard(defSide);
    const atkPlayer = getPlayer(atkSide);
    const attackedSet = atkSide === 'A' ? attackedByA : attackedByB;

    // Pick leftmost minion that hasn't attacked this cycle and has >0 attack
    let attacker = atkBoard.find(
      (m) => !attackedSet.has(m.uid) && !hasKeyword(m, 'CANT_ATTACK') && computeEffectiveStats(m, atkPlayer, atkBoard, true, catalog).attack > 0,
    );
    if (!attacker) {
      attackedSet.clear();
      attacker = atkBoard.find(
        (m) => !hasKeyword(m, 'CANT_ATTACK') && computeEffectiveStats(m, atkPlayer, atkBoard, true, catalog).attack > 0,
      );
    }

    if (!attacker) {
      currentSide = defSide;
      continue;
    }
    attackedSet.add(attacker.uid);

    const maxSwings = hasKeyword(attacker, 'MEGA_WINDFURY') ? 4 : hasKeyword(attacker, 'WINDFURY') ? 2 : 1;
    let retargetCount = 0;

    for (let swing = 0; swing < maxSwings; swing++) {
      if (!getBoard(atkSide).includes(attacker)) break;
      const curDefBoard = getBoard(defSide);
      if (curDefBoard.length === 0) break;

      const curAtkStats = computeEffectiveStats(attacker, atkPlayer, getBoard(atkSide), true, catalog);
      if (curAtkStats.attack <= 0) break;

      // Target selection: Taunt (non-Stealth) > any non-Stealth; if entire enemy board is Stealthed, skip attack!
      const nonStealth = curDefBoard.filter((m) => !hasKeyword(m, 'STEALTH'));
      if (nonStealth.length === 0) break;
      const tauntTargets = nonStealth.filter((m) => hasKeyword(m, 'TAUNT'));
      const pool = tauntTargets.length > 0 ? tauntTargets : nonStealth;
      const defender = pickRandom(rng, pool);
      if (!defender) break;

      const defIdxInit = curDefBoard.indexOf(defender);
      void defIdxInit;

      // Unstealth attacker upon attacking
      if (hasKeyword(attacker, 'STEALTH')) {
        attacker.stealthBroken = true;
      }

      emit('ATTACK', `${getMinionName(attacker, catalog)} 攻击 ${getMinionName(defender, catalog)}`, {
        side: atkSide,
        actorUid: attacker.uid,
        targetUid: defender.uid,
        value: curAtkStats.attack,
      });

      // Fire pre-attack `进击` / onAttack hook (巨大的金刚鹦鹉, 巨硕恐狼, 猎头狮鹫, etc.)
      registry.heroes[getEffectiveHeroId(atkPlayer)]?.onFriendlyAttackInCombat?.(makeCtx(atkSide), attacker);
      const atkScript = registry.minions[attacker.cardId];
      if (atkScript?.onAttack) {
        atkScript.onAttack(makeCtx(atkSide), attacker, defender);
      }
      if (attacker.customData.dgConsanguinity) {
        makeCtx(atkSide).queueHandCard(atkSide, { kind: 'SPELL', cardId: 'BG20_GEM' });
        makeCtx(atkSide).queueHandCard(atkSide, { kind: 'SPELL', cardId: 'BG20_GEM' });
      }
      if (attacker.customData.dgCharisma) {
        const pick = pickRandom(rng, catalog.minions.filter((c) => c.techLevel <= atkPlayer.tavernTier && isMinionLegalForLobby(c, activeTribes)));
        if (pick) makeCtx(atkSide).queueHandCard(atkSide, { kind: 'MINION', cardId: pick.id });
      }
      const isRallyAtk = Boolean(atkScript?.isRally || attacker.customData.dgConsanguinity || attacker.customData.dgCharisma || catalog.minionById[attacker.cardId]?.mechanics.includes('BACON_RALLY'));
      for (const ally of getBoard(atkSide).slice()) {
        if (isRallyAtk || ally.cardId === 'BG31_HERO_802pt5') {
          registry.minions[ally.cardId]?.onFriendlyRallyAttack?.(makeCtx(atkSide), ally, attacker);
        }
      }

      // Trigger Defender's Akazamzarak Secrets (自动防御矩阵 / 眼镜蛇陷阱 / 毒蛇陷阱 / 集群战术) before damage
      triggerAkazSecretOnAttacked(makeCtx(defSide), defender);
      // 游荡树人 (TB_BaconShop_HERO_95_Buddy): 每当一个友方嘲讽随从受到攻击时，使你的随从永久获得+1/+1（金色+2/+2）
      if (hasKeyword(defender, 'TAUNT')) {
        for (const ally of getBoard(defSide)) {
          if (ally.cardId === 'TB_BaconShop_HERO_95_Buddy') {
            const g = ally.isGolden ? 2 : 1;
            for (const target of getBoard(defSide)) {
              addCombatBuff(defSide, target, g, g, '游荡树人');
              if (target.originUid) {
                makeCtx(defSide).addPermanentDelta(defSide, {
                  originUid: target.originUid,
                  addAttack: g,
                  addHealth: g,
                  sourceName: '游荡树人',
                });
              }
            }
          }
        }
      }

      // Resolve any kills caused by onAttack or Secret triggers before damage exchange
      resolveDeaths();
      if (!getBoard(atkSide).includes(attacker)) {
        break;
      }
      if (!getBoard(defSide).includes(defender)) {
        // Defender died from pre-attack/secret triggers: consume this swing cleanly (no infinite retarget loop!)
        continue;
      }

      // Recompute stats and cleave neighbors AFTER onAttack & Secret triggers (board positions may have shifted!)
      const curDefBoardNow = getBoard(defSide);
      const defIdxNow = curDefBoardNow.indexOf(defender);
      const leftNeighbor = defIdxNow > 0 ? curDefBoardNow[defIdxNow - 1] : null;
      const rightNeighbor = defIdxNow >= 0 && defIdxNow < curDefBoardNow.length - 1 ? curDefBoardNow[defIdxNow + 1] : null;
      const atkStatsNow = computeEffectiveStats(attacker, atkPlayer, getBoard(atkSide), true, catalog);
      const defStatsNow = computeEffectiveStats(defender, getPlayer(defSide), curDefBoardNow, true, catalog);

      // Simultaneous damage exchange
      if (getBoard(defSide).includes(defender)) {
        dealDamageToMinion(defSide, defender, atkStatsNow.attack, atkSide, attacker, true);
      }
      if (getBoard(atkSide).includes(attacker) && !attacker.customData.dgImmuneAttacking && attacker.cardId !== 'BG31_HERO_811t8') {
        // Note: Attacker is NOT "attacked", so Resilient does NOT halve counter-damage
        dealDamageToMinion(atkSide, attacker, defStatsNow.attack, defSide, defender, false);
      }

      // Cleave (顺劈: 刀剑收藏家 BG26_817) — splash hits are NOT direct attacks (isAttack = false)
      if (hasKeyword(attacker, 'CLEAVE')) {
        if (leftNeighbor && getBoard(defSide).includes(leftNeighbor)) {
          emit('CLEAVE', `顺劈波及 ${getMinionName(leftNeighbor, catalog)}`, {
            side: atkSide,
            actorUid: attacker.uid,
            targetUid: leftNeighbor.uid,
          });
          dealDamageToMinion(defSide, leftNeighbor, atkStatsNow.attack, atkSide, attacker, false);
        }
        if (rightNeighbor && getBoard(defSide).includes(rightNeighbor)) {
          emit('CLEAVE', `顺劈波及 ${getMinionName(rightNeighbor, catalog)}`, {
            side: atkSide,
            actorUid: attacker.uid,
            targetUid: rightNeighbor.uid,
          });
          dealDamageToMinion(defSide, rightNeighbor, atkStatsNow.attack, atkSide, attacker, false);
        }
      }

      resolveDeaths();
    }

    currentSide = defSide;
  }

  // 2.5) Fire End of Combat hooks for surviving minions (e.g. 旅游大奖得主 BG30_103)
  for (const s of ['A', 'B'] as const) {
    const board = getBoard(s);
    for (const m of board.slice()) {
      registry.minions[m.cardId]?.onEndOfCombat?.(makeCtx(s), m);
    }
  }

  // 3) Compute Outcome & Hero Damage
  let winnerId: string | null = null;
  let rawDamage = 0;
  if (boardA.length > 0 && boardB.length === 0) {
    winnerId = playerA.id;
    rawDamage = playerA.tavernTier + boardA.reduce((sum, m) => sum + getMinionTechLevel(m, catalog), 0);
  } else if (boardB.length > 0 && boardA.length === 0) {
    winnerId = playerB.id;
    rawDamage = playerB.tavernTier + boardB.reduce((sum, m) => sum + getMinionTechLevel(m, catalog), 0);
  }

  const cap = getDamageCap(turn, livingPlayerCount);
  const cappedDamage = cap !== null && rawDamage > cap ? cap : rawDamage;

  if (winnerId === null) {
    emit('COMBAT_END', '战斗结果：平局（双方均不受伤害）');
  } else {
    const winName = winnerId === playerA.id ? heroNameA : heroNameB;
    const loseSide = winnerId === playerA.id ? 'B' : 'A';
    emit(
      'HERO_DAMAGE',
      cap !== null && rawDamage > cap
        ? `${winName} 获胜！造成 ${cappedDamage} 点伤害（原 ${rawDamage} 点，受锁血上限 ${cap} 保护）`
        : `${winName} 获胜！造成 ${cappedDamage} 点伤害`,
      { side: loseSide, value: cappedDamage },
    );
    emit('COMBAT_END', `战斗结束：${winName} 胜利`);
  }

  // Expose dead mechs and queued hand cards via customDataDelta? Better: attach via special properties on return if needed
  // Compute changed persistentData keys (ignoring internal `_` keys) so permanent combat buffs persist
  const computePatch = (
    after: Record<string, number | string | boolean>,
    before: Record<string, number | string | boolean>,
  ): Record<string, number | string | boolean> | undefined => {
    const patch: Record<string, number | string | boolean> = {};
    let hasAny = false;
    for (const [k, v] of Object.entries(after)) {
      if (k.startsWith('_')) continue;
      if (before[k] !== v) {
        patch[k] = v;
        hasAny = true;
      }
    }
    return hasAny ? patch : undefined;
  };
  const persistentDataPatchA = computePatch(pA.persistentData, playerA.persistentData);
  const persistentDataPatchB = computePatch(pB.persistentData, playerB.persistentData);
  const heroPowerCustomDataPatchA = computePatch(pA.heroPowerCustomData, playerA.heroPowerCustomData);
  const heroPowerCustomDataPatchB = computePatch(pB.heroPowerCustomData, playerB.heroPowerCustomData);
  const secondHeroPowerCustomDataPatchA = computePatch(
    pA.secondHeroPowerCustomData ?? {},
    playerA.secondHeroPowerCustomData ?? {},
  );
  const secondHeroPowerCustomDataPatchB = computePatch(
    pB.secondHeroPowerCustomData ?? {},
    playerB.secondHeroPowerCustomData ?? {},
  );
  const finalTavernDeltaA = {
    attack: tavernBuffDeltaA.attack + (pA.tavernBuffAttack - playerA.tavernBuffAttack),
    health: tavernBuffDeltaA.health + (pA.tavernBuffHealth - playerA.tavernBuffHealth),
  };
  const finalTavernDeltaB = {
    attack: tavernBuffDeltaB.attack + (pB.tavernBuffAttack - playerB.tavernBuffAttack),
    health: tavernBuffDeltaB.health + (pB.tavernBuffHealth - playerB.tavernBuffHealth),
  };
  const bonusGoldNextTurnDeltaA = pA.bonusGoldNextTurn - playerA.bonusGoldNextTurn;
  const bonusGoldNextTurnDeltaB = pB.bonusGoldNextTurn - playerB.bonusGoldNextTurn;
  const bonusMaxGoldDeltaA = pA.bonusMaxGold - playerA.bonusMaxGold;
  const bonusMaxGoldDeltaB = pB.bonusMaxGold - playerB.bonusMaxGold;

  // Keep CombatResult strictly serializable!
  void deadMechsA;
  void deadMechsB;

  return {
    playerAId: playerA.id,
    playerBId: playerB.id,
    isGhost,
    winnerId,
    rawDamage,
    cappedDamage,
    damageCapApplied: cap !== null && rawDamage > cap ? cap : null,
    events,
    permanentDeltasA,
    permanentDeltasB,
    persistentDataPatchA,
    persistentDataPatchB,
    tavernBuffDeltaA: finalTavernDeltaA.attack !== 0 || finalTavernDeltaA.health !== 0 ? finalTavernDeltaA : undefined,
    tavernBuffDeltaB: finalTavernDeltaB.attack !== 0 || finalTavernDeltaB.health !== 0 ? finalTavernDeltaB : undefined,
    bonusGoldNextTurnDeltaA: bonusGoldNextTurnDeltaA !== 0 ? bonusGoldNextTurnDeltaA : undefined,
    bonusGoldNextTurnDeltaB: bonusGoldNextTurnDeltaB !== 0 ? bonusGoldNextTurnDeltaB : undefined,
    bonusMaxGoldDeltaA: bonusMaxGoldDeltaA !== 0 ? bonusMaxGoldDeltaA : undefined,
    bonusMaxGoldDeltaB: bonusMaxGoldDeltaB !== 0 ? bonusMaxGoldDeltaB : undefined,
    heroPowerCustomDataPatchA,
    heroPowerCustomDataPatchB,
    secondHeroPowerCustomDataPatchA,
    secondHeroPowerCustomDataPatchB,
    generatedCardsA: queuedHandA,
    generatedCardsB: queuedHandB,
    turnsSimulated: stepCount,
    playerADeathCount: deathsA,
    playerBDeathCount: deathsB,
  };
}
