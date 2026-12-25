import { MAX_BOARD_SIZE, MAX_HAND_SIZE } from './constants';
import { computeEffectiveStats, getEffectiveHeroId, getMinionRaces, hasKeyword, hasTribe } from './enchantments';
import {
  buyOffer,
  getHeroPowerEffectiveCost,
  getOfferEffectiveCost,
  getRefreshEffectiveCost,
  getUpgradeEffectiveCost,
  playHandCard,
  refreshShop,
  resolvePendingChoice,
  sellMinion,
  toggleFreezeShop,
  upgradeTavern,
  useHeroPower,
} from './recruit';
import { nextFloat } from './rng';
import type { CardScriptRegistry } from './scripts/registry';
import type { ActiveCatalog, AidDifficulty, GameState, MinionInstance, PlayerState, ShopOffer } from './types';

function getDifficultyParams(diff: AidDifficulty) {
  switch (diff) {
    case 'casual':
      return {
        tribeWeight: 1.8,
        pairWeight: 2.5,
        rollSkill: 0.35,
        useSpells: false,
        useHeroPower: false,
        optimizePosition: false,
        maxActions: 16,
      };
    case 'high':
      return {
        tribeWeight: 5.5,
        pairWeight: 7.5,
        rollSkill: 0.96,
        useSpells: true,
        useHeroPower: true,
        optimizePosition: true,
        maxActions: 48,
      };
    case 'standard':
    default:
      return {
        tribeWeight: 3.4,
        pairWeight: 5.0,
        rollSkill: 0.72,
        useSpells: true,
        useHeroPower: true,
        optimizePosition: true,
        maxActions: 30,
      };
  }
}

function getPreferredTribe(player: PlayerState, catalog: ActiveCatalog): string | null {
  const counts: Record<string, number> = {};
  for (const m of player.board) {
    for (const r of getMinionRaces(m, catalog)) {
      if (r !== 'NEUTRAL' && r !== 'ALL') {
        counts[r] = (counts[r] ?? 0) + 1;
      }
    }
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 2 ? top[0] : null;
}

function scoreMinion(
  player: PlayerState,
  m: MinionInstance,
  catalog: ActiveCatalog,
  prefTribe: string | null,
  params: ReturnType<typeof getDifficultyParams>,
): number {
  const st = computeEffectiveStats(m, player, player.board, false, catalog);
  const def = catalog.minionById[m.cardId];
  const tier = def?.techLevel ?? 1;
  let score = st.attack * 1.0 + st.maxHealth * 1.15 + tier * 2.2;

  if (hasKeyword(m, 'DIVINE_SHIELD')) score += 4.5;
  if (hasKeyword(m, 'REBORN')) score += 3.5;
  if (hasKeyword(m, 'VENOMOUS') || hasKeyword(m, 'POISONOUS')) score += 5.5;
  if (hasKeyword(m, 'RESILIENT')) score += 2.2;
  if (hasKeyword(m, 'CLEAVE')) score += 4.5;
  if (hasKeyword(m, 'WINDFURY')) score += 2.0;

  // Engine multipliers & high-tier core scalers
  if (m.cardId === 'BG_LOE_077' || m.cardId === 'BG25_354' || m.cardId === 'BG26_ICC_901' || m.cardId === 'BG35_883' || m.cardId === 'BGS_041') {
    score += 11.5;
  }
  if (tier >= 5) score += 3.5;
  if (tier >= 6) score += 4.5;

  // Tribe synergy
  if (prefTribe && hasTribe(m, prefTribe, catalog)) {
    score += params.tribeWeight;
  }

  // Pair / Triple bonus
  const ownedCopies =
    player.board.filter((x) => x.cardId === m.cardId && !x.isGolden).length +
    player.hand.filter((h) => h.kind === 'MINION' && h.minion?.cardId === m.cardId && !h.minion.isGolden).length;
  if (ownedCopies === 2) score += params.pairWeight * 2.6;
  else if (ownedCopies === 1) score += params.pairWeight;

  if (m.isGolden) score += 8.0;
  return score;
}

function scoreOffer(
  player: PlayerState,
  offer: ShopOffer,
  catalog: ActiveCatalog,
  prefTribe: string | null,
  params: ReturnType<typeof getDifficultyParams>,
  cost: number,
): number {
  if (offer.kind === 'SPELL') {
    if (!params.useSpells) return -1;
    const def = catalog.spellById[offer.cardId];
    if (!def) return -1;
    // Prefer cheap economy / buff spells
    let sc = def.techLevel * 1.8 - cost * 1.2;
    if (offer.cardId === 'BG28_810' || offer.cardId === 'BG33_815' || offer.cardId === 'BG28_805') sc += 6.0;
    if (offer.cardId === 'BG28_886' || offer.cardId === 'BG28_897' || offer.cardId === 'BG36_624') sc += 3.5;
    if (offer.cardId === 'BG28_830' || offer.cardId === 'EBG_Spell_017') sc += 5.5;
    return sc;
  }
  if (!offer.minion) return -1;
  return scoreMinion(player, offer.minion, catalog, prefTribe, params) - cost * 1.6;
}

function findWeakestMinionIndex(
  player: PlayerState,
  catalog: ActiveCatalog,
  prefTribe: string | null,
  params: ReturnType<typeof getDifficultyParams>,
): number {
  let worstIdx = -1;
  let worstScore = Infinity;
  for (let i = 0; i < player.board.length; i++) {
    const s = scoreMinion(player, player.board[i], catalog, prefTribe, params);
    if (s < worstScore) {
      worstScore = s;
      worstIdx = i;
    }
  }
  return worstIdx;
}

function optimizeBoardPosition(player: PlayerState, catalog: ActiveCatalog): void {
  if (player.board.length <= 1) return;
  const rank = (m: MinionInstance): number => {
    // Low rank = left, High rank = right
    if (hasKeyword(m, 'CLEAVE')) return 10;
    if (m.cardId === 'BGS_078') return 12; // Macaw left
    if (hasKeyword(m, 'DIVINE_SHIELD') && !hasKeyword(m, 'TAUNT')) return 20;
    if (m.cardId === 'BG_LOE_077' || m.cardId === 'BG25_354' || m.cardId === 'BG26_ICC_901' || m.cardId === 'BG35_883') return 90;
    if (hasKeyword(m, 'TAUNT')) return 80;
    const st = computeEffectiveStats(m, player, player.board, false, catalog);
    return 50 - Math.min(20, st.attack / 5);
  };
  player.board.sort((a, b) => rank(a) - rank(b));
}

function shouldUpgradeOnCurve(state: GameState, player: PlayerState, difficulty: AidDifficulty, upgradeCost: number): boolean {
  if (player.tavernTier >= 6 || player.gold < upgradeCost) return false;
  const t = state.turn;
  const hp = player.health + player.armor;

  // Classic Battlegrounds Standard Curve
  if (t === 2 && player.tavernTier === 1) return true;
  if (t === 5 && player.tavernTier === 2) return true;
  if (t === 6 && player.tavernTier === 3 && (hp >= 18 || difficulty !== 'casual')) return true;
  if (t === 7 && player.tavernTier === 3) return true;
  if (t >= 8 && player.tavernTier === 4 && (upgradeCost <= 7 || hp >= 24)) return true;
  if (t >= 10 && player.tavernTier === 5 && (upgradeCost <= 7 || hp >= 26)) return true;
  if (upgradeCost <= 4 && hp >= 16) return true;
  return false;
}

function resolveAllAiChoices(state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry, params: ReturnType<typeof getDifficultyParams>): void {
  let guard = 0;
  while (player.pendingChoices.length > 0 && guard++ < 12) {
    const ch = player.pendingChoices[0];
    if (ch.options.length === 0) {
      player.pendingChoices.shift();
      continue;
    }
    let bestOpt = ch.options[0];
    let bestScore = -Infinity;
    for (const opt of ch.options) {
      let s = (opt.techLevel ?? 1) * 2 + (opt.attack ?? 0) + (opt.health ?? 0);
      if (ch.kind === 'DISCARD_HAND' && opt.handUid) {
        // Prefer discarding cheapest spell/lowest tier minion
        const hc = player.hand.find((h) => h.uid === opt.handUid);
        s = hc ? -(hc.kind === 'MINION' ? 10 : 1) - (hc.minion ? (catalog.minionById[hc.cardId]?.techLevel ?? 1) * 3 : 0) : -5;
      } else if (opt.cardId && catalog.minionById[opt.cardId]) {
        const def = catalog.minionById[opt.cardId];
        const pref = getPreferredTribe(player, catalog);
        if (pref && def.races.includes(pref)) s += params.tribeWeight;
      }
      if (s > bestScore) {
        bestScore = s;
        bestOpt = opt;
      }
    }
    resolvePendingChoice(state, player, bestOpt.id, catalog, registry);
  }
}

function playAllHandCards(state: GameState, player: PlayerState, catalog: ActiveCatalog, registry: CardScriptRegistry, prefTribe: string | null, params: ReturnType<typeof getDifficultyParams>): void {
  let guard = 0;
  const skippedUids = new Set<string>();

  while (player.hand.length > 0 && guard++ < 25) {
    resolveAllAiChoices(state, player, catalog, registry, params);

    // Prioritize: TRIPLE_REWARD -> MINION -> playable SPELL
    const candidate =
      player.hand.find((h) => !skippedUids.has(h.uid) && h.kind === 'TRIPLE_REWARD') ??
      player.hand.find((h) => !skippedUids.has(h.uid) && h.kind === 'MINION') ??
      player.hand.find((h) => !skippedUids.has(h.uid) && (h.kind === 'SPELL' || h.kind === 'CUSTOM_SPELL'));

    if (!candidate) break;

    if (candidate.kind === 'TRIPLE_REWARD') {
      const res = playHandCard(state, player, candidate.uid, catalog, registry);
      if (!res.ok) skippedUids.add(candidate.uid);
      resolveAllAiChoices(state, player, catalog, registry, params);
      continue;
    }

    if (candidate.kind === 'SPELL' || candidate.kind === 'CUSTOM_SPELL') {
      if (candidate.cardId === 'BG36_520t' || (candidate.lockedTurns && candidate.lockedTurns > 0)) {
        skippedUids.add(candidate.uid);
        continue;
      }
      const sc = registry.spells[candidate.cardId];
      let targetUid: string | undefined;
      if (sc?.needsTarget && sc.needsTarget !== 'none') {
        const validBoard = player.board.find((m) => {
          if (sc.needsTarget === 'friendly_beast') return hasTribe(m, 'BEAST', catalog);
          if (sc.needsTarget === 'friendly_demon') return hasTribe(m, 'DEMON', catalog);
          if (sc.needsTarget === 'friendly_elemental') return hasTribe(m, 'ELEMENTAL', catalog);
          if (sc.needsTarget === 'friendly_mech') return hasTribe(m, 'MECHANICAL', catalog);
          if (sc.needsTarget === 'friendly_pirate' || sc.needsTarget === 'any_pirate') return hasTribe(m, 'PIRATE', catalog);
          if (sc.needsTarget === 'friendly_dragon') return hasTribe(m, 'DRAGON', catalog);
          if (sc.needsTarget === 'friendly_murloc') return hasTribe(m, 'MURLOC', catalog);
          if (sc.needsTarget === 'friendly_quilboar') return hasTribe(m, 'QUILBOAR', catalog);
          if (
            sc.needsTarget === 'friendly_undead' ||
            sc.needsTarget === 'other_friendly_undead' ||
            sc.needsTarget === 'any_undead' ||
            sc.needsTarget === 'any_other_undead'
          ) return hasTribe(m, 'UNDEAD', catalog);
          if (sc.needsTarget === 'friendly_aberration') return hasTribe(m, 'ABERRATION', catalog);
          if (sc.needsTarget === 'friendly_non_golden_minion' || sc.needsTarget === 'any_non_golden_minion') return !m.isGolden;
          if (sc.needsTarget === 'friendly_non_golden_le4') return !m.isGolden && (catalog.minionById[m.cardId]?.techLevel ?? catalog.tier7ById[m.cardId]?.techLevel ?? catalog.timewarpedMinionById[m.cardId]?.techLevel ?? 1) <= 4;
          if (sc.needsTarget === 'friendly_non_golden_le6') return !m.isGolden && (catalog.minionById[m.cardId]?.techLevel ?? catalog.tier7ById[m.cardId]?.techLevel ?? catalog.timewarpedMinionById[m.cardId]?.techLevel ?? 1) <= 6;
          if (sc.needsTarget === 'other_friendly_non_golden_murloc' || sc.needsTarget === 'any_other_non_golden_murloc') return !m.isGolden && hasTribe(m, 'MURLOC', catalog);
          return true;
        });
        targetUid =
          validBoard?.uid ??
          (sc.needsTarget === 'any_non_golden_minion'
            ? player.shop.find((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden)?.minion?.uid
            : sc.needsTarget === 'any_other_non_golden_murloc'
              ? player.shop.find((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden && hasTribe(o.minion, 'MURLOC', catalog))?.minion?.uid
            : sc.needsTarget === 'any_pirate'
              ? player.shop.find((o) => o.kind === 'MINION' && o.minion && hasTribe(o.minion, 'PIRATE', catalog))?.minion?.uid
            : sc.needsTarget === 'any_undead' || sc.needsTarget === 'any_other_undead'
              ? player.shop.find((o) => o.kind === 'MINION' && o.minion && hasTribe(o.minion, 'UNDEAD', catalog))?.minion?.uid
            : sc.needsTarget === 'any_minion' || sc.needsTarget === 'any_other_minion' || sc.needsTarget === 'shop_minion' || sc.needsTarget === 'shop_or_friendly_minion'
              ? player.shop.find((o) => o.kind === 'MINION' && o.minion)?.minion?.uid
              : player.board[0]?.uid);
        if (!targetUid) {
          skippedUids.add(candidate.uid);
          continue;
        }
      }
      const res = playHandCard(state, player, candidate.uid, catalog, registry, { targetUid });
      if (!res.ok) {
        skippedUids.add(candidate.uid);
        continue;
      }
      resolveAllAiChoices(state, player, catalog, registry, params);
      continue;
    }

    if (candidate.kind === 'MINION' && candidate.minion) {
      if (candidate.lockedTurns && candidate.lockedTurns > 0) {
        skippedUids.add(candidate.uid);
        continue;
      }
      // Magnetic check onto existing Mech (or Undead for 义肢假手 BG_DEEP_015)
      if (hasKeyword(candidate.minion, 'MAGNETIC')) {
        const mechHost = player.board.find(
          (m) => hasTribe(m, 'MECHANICAL', catalog) || (candidate.minion!.cardId === 'BG_DEEP_015' && hasTribe(m, 'UNDEAD', catalog)),
        );
        if (mechHost) {
          const magRes = playHandCard(state, player, candidate.uid, catalog, registry, { magneticHostUid: mechHost.uid });
          if (magRes.ok) continue;
        }
      }
      if (player.board.length >= MAX_BOARD_SIZE) {
        const weakIdx = findWeakestMinionIndex(player, catalog, prefTribe, params);
        if (weakIdx >= 0) {
          const weakScore = scoreMinion(player, player.board[weakIdx], catalog, prefTribe, params);
          const newScore = scoreMinion(player, candidate.minion, catalog, prefTribe, params);
          if (newScore > weakScore + 2) {
            sellMinion(state, player, player.board[weakIdx].uid, catalog, registry);
          } else {
            skippedUids.add(candidate.uid);
            continue;
          }
        } else {
          skippedUids.add(candidate.uid);
          continue;
        }
      }
      const targetUid = player.board[0]?.uid;
      const res = playHandCard(state, player, candidate.uid, catalog, registry, { targetUid });
      if (!res.ok) {
        skippedUids.add(candidate.uid);
        continue;
      }
      // Playing a minion may unlock skipped spells that needed a target!
      skippedUids.clear();
      resolveAllAiChoices(state, player, catalog, registry, params);
    }
  }
}

export function runAiRecruitTurn(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  registry: CardScriptRegistry,
): void {
  if (player.isHuman || player.eliminatedTurn !== null) return;
  if (state.config.apmPracticeMode) return; // 倒转练习 1v1 对手在战斗前动态随机生成强力阵容
  const isMaxCap = Boolean(state.config.maxCapMode);
  const difficulty: AidDifficulty = isMaxCap ? 'high' : (player.aiDifficulty ?? 'standard');
  const params = getDifficultyParams(difficulty);

  // 上限模式下加强对手水平与经济成长，确保后期能给玩家带来足够对抗强度
  if (isMaxCap && state.turn >= 3) {
    player.gold += state.turn >= 7 ? 3 : 2;
    player.turnCounters.nextRefreshFreeCount += state.turn >= 6 ? 2 : 1;
    const scaleAtk = state.turn >= 9 ? 5 : state.turn >= 6 ? 3 : 1;
    const scaleHp = state.turn >= 9 ? 6 : state.turn >= 6 ? 3 : 2;
    player.tavernBuffAttack += scaleAtk;
    player.tavernBuffHealth += scaleHp;
    for (const m of player.board) {
      m.permanentEnchantments.push({
        id: `ai_mc_${state.turn}_${m.uid}`,
        sourceName: '上限对手强化',
        attack: scaleAtk,
        health: scaleHp,
      });
    }
  }
  let actions = 0;

  while (actions++ < params.maxActions) {
    resolveAllAiChoices(state, player, catalog, registry, params);
    const prefTribe = getPreferredTribe(player, catalog);

    // 1) Play any newly gained hand cards (triples, coins, minions)
    playAllHandCards(state, player, catalog, registry, prefTribe, params);

    // 2) Try curve tavern upgrade
    const upgCost = getUpgradeEffectiveCost(player, registry);
    if (shouldUpgradeOnCurve(state, player, difficulty, upgCost)) {
      const upgRes = upgradeTavern(state, player, catalog, registry);
      if (upgRes.ok) continue;
    }

    // 3) Try Hero Power if affordable
    if (params.useHeroPower && !player.heroPowerUsedThisTurn && player.heroPowerUsesLeft > 0) {
      const heroSc = registry.heroes[getEffectiveHeroId(player)];
      if (heroSc && !heroSc.isPassive) {
        const hpCost = getHeroPowerEffectiveCost(player, catalog, registry);
        if (player.gold >= hpCost && (!heroSc.unlockTurn || state.turn >= heroSc.unlockTurn)) {
          let targetUid: string | undefined;
          if (heroSc.needsTarget === 'friendly_minion' || heroSc.needsTarget === 'friendly_non_golden_minion') {
            targetUid = player.board.find((m) => heroSc.needsTarget !== 'friendly_non_golden_minion' || !m.isGolden)?.uid;
          } else if (heroSc.needsTarget === 'shop_minion' || heroSc.needsTarget === 'shop_or_friendly_minion') {
            targetUid = player.shop.find((o) => o.kind === 'MINION' && o.minion)?.minion?.uid;
          }
          const res = useHeroPower(state, player, catalog, registry, targetUid);
          if (res.ok) {
            resolveAllAiChoices(state, player, catalog, registry, params);
            continue;
          }
        }
      }
    }

    // 4) Score all affordable shop offers
    let bestOffer: ShopOffer | null = null;
    let bestScore = params.rollSkill > nextFloat(state.rng) ? 3.0 : 0.0;
    if (player.board.length < 3) bestScore = -100; // Always fill early board

    for (const offer of player.shop) {
      const cost = getOfferEffectiveCost(player, offer, registry, catalog);
      if (offer.kind === 'SPELL' && registry.spells[offer.cardId]?.buyWithHealth) continue;
      if (player.gold < cost) continue;
      if (player.hand.length >= MAX_HAND_SIZE) continue;
      const sc = scoreOffer(player, offer, catalog, prefTribe, params, cost);
      if (sc > bestScore) {
        bestScore = sc;
        bestOffer = offer;
      }
    }

    if (bestOffer) {
      const res = buyOffer(state, player, bestOffer.uid, catalog, registry);
      if (res.ok) {
        playAllHandCards(state, player, catalog, registry, prefTribe, params);
        continue;
      }
    }

    // 5) Consider refreshing if enough gold remains to buy after refreshing
    const refCost = getRefreshEffectiveCost(player, registry);
    if (player.gold >= refCost + 3 && actions < params.maxActions - 3) {
      const res = refreshShop(state, player, catalog, registry);
      if (res.ok) continue;
    }

    // 6) Freeze shop if holding a triple pair in shop
    if (difficulty !== 'casual' && !player.shopFrozen) {
      const hasTripleInShop = player.shop.some((o) => {
        if (o.kind !== 'MINION') return false;
        const owned = player.board.filter((m) => m.cardId === o.cardId && !m.isGolden).length;
        return owned >= 2;
      });
      if (hasTripleInShop) {
        toggleFreezeShop(player);
      }
    }

    break;
  }

  // Final cleanup: play remaining affordable hand cards, flush any spawned choices & optimize positions
  const prefTribe = getPreferredTribe(player, catalog);
  playAllHandCards(state, player, catalog, registry, prefTribe, params);
  resolveAllAiChoices(state, player, catalog, registry, params);
  if (params.optimizePosition) {
    optimizeBoardPosition(player, catalog);
  }
}
