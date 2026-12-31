import { MINION_POOL_COPIES, SPELL_POOL_COPIES } from './constants';
import { nextFloat } from './rng';
import type { ActiveCatalog, GameState, PlayerState, RngState, SyncedMinionDef, SyncedSpellDef } from './types';

/** Neutral/associated minions that should only enter the pool when their associated tribe is active */
export const MINION_ASSOCIATED_TRIBE: Record<string, string> = {
  BGS_012: 'MECHANICAL', // 坎格尔的学徒
  BG28_303: 'UNDEAD', // 变装盗墓贼
  BG33_888: 'QUILBOAR', // 护猪牧人
};

/** Tribe-specific Tavern Spells that should only enter the pool when that tribe is active */
export const SPELL_TRIBE_REQUIREMENT: Record<string, string> = {
  // Beast
  BG37_320: 'BEAST', // 戈德林的祝福
  // Demon
  BG36_880: 'DEMON', // 理性癫狂
  BG28_607: 'DEMON', // 腐化糕点
  // Elemental
  BG34_444: 'ELEMENTAL', // 乘借东风
  BG35_911: 'ELEMENTAL', // 奥术吸收
  BG37_891: 'ELEMENTAL', // 土之祈咒
  BG37_892: 'ELEMENTAL', // 火之祈咒
  BG37_893: 'ELEMENTAL', // 气之祈咒
  BG37_890: 'ELEMENTAL', // 水之祈咒
  BG37_894: 'ELEMENTAL', // 号令元素
  BG31_819: 'ELEMENTAL', // 寒热骤变
  // Mech
  BG33_817: 'MECHANICAL', // 圣洁庇护
  // Pirate (Bounties & Gold Rush)
  BG33_815: 'PIRATE',
  BG33_812: 'PIRATE',
  BG33_813: 'PIRATE',
  BG33_811: 'PIRATE',
  BG33_814: 'PIRATE',
  BG34_990: 'PIRATE', // 黄金狂潮
  // Dragon
  BG34_889: 'DRAGON', // 诺兹多姆的子嗣
  BG37_311: 'DRAGON', // 巨龙风暴
  // Murloc
  BG32_337: 'MURLOC', // 海鲜乱炖
  BG35_149: 'MURLOC', // 深水族群
  BG28_601: 'MURLOC', // 克隆螺号
  // Quilboar
  BG28_698: 'QUILBOAR', // 查抄宝石
  // Undead
  BG37_900: 'UNDEAD', // 邪恶仪式
  BG34_888: 'UNDEAD', // 惊扰墓穴
};

export function isMinionLegalForLobby(
  def: { id: string; races?: string[] },
  activeTribes?: readonly string[],
): boolean {
  if (!activeTribes || activeTribes.length === 0) return true;
  const assocTribe = MINION_ASSOCIATED_TRIBE[def.id];
  if (assocTribe && !activeTribes.includes(assocTribe)) return false;
  const races = def.races ?? [];
  if (races.length === 0 || races.includes('NEUTRAL') || races.includes('ALL')) return true;
  return races.some((r) => activeTribes.includes(r));
}

export function isSpellLegalForLobby(
  spellId: string,
  activeTribes?: readonly string[],
): boolean {
  if (!activeTribes || activeTribes.length === 0) return true;
  const reqTribe = SPELL_TRIBE_REQUIREMENT[spellId];
  if (reqTribe && !activeTribes.includes(reqTribe)) return false;
  return true;
}

export function getLegalTier7Minions(
  catalog: ActiveCatalog,
  activeTribes?: readonly string[],
): SyncedMinionDef[] {
  const legal = catalog.tier7Minions.filter((m) => isMinionLegalForLobby(m, activeTribes));
  return legal.length > 0 ? legal : catalog.tier7Minions;
}

export function initPools(
  catalog: ActiveCatalog,
  activeTribes?: string[],
): {
  minionPool: Record<string, number>;
  minionPoolMax: Record<string, number>;
  spellPool: Record<string, number>;
  spellPoolMax: Record<string, number>;
} {
  const tribeSet = activeTribes && activeTribes.length > 0 ? new Set(activeTribes) : null;
  const minionPool: Record<string, number> = {};
  const minionPoolMax: Record<string, number> = {};
  for (const m of catalog.minions) {
    const assocTribe = MINION_ASSOCIATED_TRIBE[m.id];
    if (tribeSet && assocTribe && !tribeSet.has(assocTribe)) {
      continue;
    }
    if (tribeSet && m.races.length > 0 && !m.races.includes('ALL') && !m.races.some((r) => tribeSet.has(r))) {
      continue;
    }
    const copies = MINION_POOL_COPIES[m.techLevel] ?? 7;
    minionPool[m.id] = copies;
    minionPoolMax[m.id] = copies;
  }

  const spellPool: Record<string, number> = {};
  const spellPoolMax: Record<string, number> = {};
  for (const s of catalog.tavernSpells) {
    const reqTribe = SPELL_TRIBE_REQUIREMENT[s.id];
    if (tribeSet && reqTribe && !tribeSet.has(reqTribe)) {
      continue;
    }
    const copies = SPELL_POOL_COPIES[s.techLevel] ?? 5;
    spellPool[s.id] = copies;
    spellPoolMax[s.id] = copies;
  }

  return { minionPool, minionPoolMax, spellPool, spellPoolMax };
}

export function drawMinionFromPool(
  minionPool: Record<string, number>,
  catalog: ActiveCatalog,
  rng: RngState,
  maxTier: number,
  filter?: (def: SyncedMinionDef) => boolean,
  exactTier?: number,
): SyncedMinionDef | null {
  let totalWeight = 0;
  const candidates: Array<{ def: SyncedMinionDef; count: number }> = [];

  for (const def of catalog.minions) {
    if (exactTier !== undefined ? def.techLevel !== exactTier : def.techLevel > maxTier) continue;
    const count = minionPool[def.id] ?? 0;
    if (count <= 0) continue;
    if (filter && !filter(def)) continue;
    candidates.push({ def, count });
    totalWeight += count;
  }

  if (totalWeight <= 0 || candidates.length === 0) return null;

  let roll = nextFloat(rng) * totalWeight;
  for (const c of candidates) {
    roll -= c.count;
    if (roll <= 0) {
      minionPool[c.def.id] = Math.max(0, (minionPool[c.def.id] ?? 0) - 1);
      return c.def;
    }
  }
  const last = candidates[candidates.length - 1].def;
  minionPool[last.id] = Math.max(0, (minionPool[last.id] ?? 0) - 1);
  return last;
}

export function takeSpecificMinionFromPool(
  minionPool: Record<string, number>,
  cardId: string,
  count = 1,
): number {
  if (!(cardId in minionPool)) return 0;
  const available = minionPool[cardId] ?? 0;
  const taken = Math.min(available, Math.max(0, count));
  minionPool[cardId] = available - taken;
  return taken;
}

export function returnMinionToPool(
  state: Pick<GameState, 'minionPool' | 'minionPoolMax'>,
  cardId: string,
  count = 1,
): void {
  if (!(cardId in state.minionPoolMax)) return;
  const max = state.minionPoolMax[cardId];
  state.minionPool[cardId] = Math.min(max, (state.minionPool[cardId] ?? 0) + count);
}

export function drawSpellFromPool(
  spellPool: Record<string, number>,
  catalog: ActiveCatalog,
  rng: RngState,
  maxTier: number,
  filter?: (def: SyncedSpellDef) => boolean,
  exactTier?: number,
): SyncedSpellDef | null {
  let totalWeight = 0;
  const candidates: Array<{ def: SyncedSpellDef; count: number }> = [];

  for (const def of catalog.tavernSpells) {
    if (exactTier !== undefined ? def.techLevel !== exactTier : def.techLevel > maxTier) continue;
    const count = spellPool[def.id] ?? 0;
    if (count <= 0) continue;
    if (filter && !filter(def)) continue;
    candidates.push({ def, count });
    totalWeight += count;
  }

  if (totalWeight <= 0 || candidates.length === 0) return null;

  let roll = nextFloat(rng) * totalWeight;
  for (const c of candidates) {
    roll -= c.count;
    if (roll <= 0) {
      spellPool[c.def.id] = Math.max(0, (spellPool[c.def.id] ?? 0) - 1);
      return c.def;
    }
  }
  const last = candidates[candidates.length - 1].def;
  spellPool[last.id] = Math.max(0, (spellPool[last.id] ?? 0) - 1);
  return last;
}

export function returnSpellToPool(
  state: Pick<GameState, 'spellPool' | 'spellPoolMax'>,
  cardId: string,
  count = 1,
): void {
  if (!(cardId in state.spellPoolMax)) return;
  const max = state.spellPoolMax[cardId];
  state.spellPool[cardId] = Math.min(max, (state.spellPool[cardId] ?? 0) + count);
}

/** Return all non-frozen/all shop offers to pools before rolling */
export function returnShopToPools(
  state: GameState,
  player: PlayerState,
  keepFrozen = true,
): void {
  const kept = [];
  for (const offer of player.shop) {
    if (keepFrozen && offer.frozen) {
      kept.push(offer);
      continue;
    }
    if (offer.kind === 'MINION') {
      if (!offer.minion?.isToken) {
        returnMinionToPool(state, offer.cardId, 1);
      }
    } else {
      returnSpellToPool(state, offer.cardId, 1);
    }
  }
  player.shop = kept;
}

/** Return all minions belonging to an eliminated player (board + hand + shop) */
export function returnEliminatedPlayerToPools(state: GameState, player: PlayerState): void {
  for (const m of player.board) {
    if (!m.isToken) {
      returnMinionToPool(state, m.cardId, m.isGolden ? 3 : 1);
    }
    if (m.magneticAttachments) {
      for (const att of m.magneticAttachments) {
        if (!att.isMirroredCopy) {
          returnMinionToPool(state, att.cardId, att.isGolden ? 3 : 1);
        }
      }
    }
  }
  for (const h of player.hand) {
    if (h.kind === 'MINION' && h.minion) {
      if (!h.minion.isToken) {
        returnMinionToPool(state, h.minion.cardId, h.minion.isGolden ? 3 : 1);
      }
      if (h.minion.magneticAttachments) {
        for (const att of h.minion.magneticAttachments) {
          if (!att.isMirroredCopy) {
            returnMinionToPool(state, att.cardId, att.isGolden ? 3 : 1);
          }
        }
      }
    }
  }
  for (const offer of player.shop) {
    if (offer.kind === 'MINION') {
      returnMinionToPool(state, offer.cardId, offer.minion?.isGolden ? 3 : 1);
    } else {
      returnSpellToPool(state, offer.cardId, 1);
    }
  }
  player.shop = [];
  player.board = [];
  player.hand = [];
}

/** Verify how many total copies of a pool card are currently accounted for (pool + players) */
export function countCardInPlayAndPool(state: GameState, cardId: string): number {
  let total = state.minionPool[cardId] ?? 0;
  for (const p of state.players) {
    if (p.eliminatedTurn !== null) continue;
    for (const m of p.board) {
      if (!m.isToken && m.cardId === cardId) total += m.isGolden ? 3 : 1;
      if (m.magneticAttachments) {
        for (const att of m.magneticAttachments) {
          if (!att.isMirroredCopy && att.cardId === cardId) total += att.isGolden ? 3 : 1;
        }
      }
    }
    for (const h of p.hand) {
      if (h.kind === 'MINION' && h.minion && !h.minion.isToken && h.minion.cardId === cardId) {
        total += h.minion.isGolden ? 3 : 1;
      }
    }
    for (const offer of p.shop) {
      if (offer.kind === 'MINION' && offer.cardId === cardId) {
        total += offer.minion?.isGolden ? 3 : 1;
      }
    }
  }
  return total;
}

export interface PoolTrackerRow {
  cardId: string;
  name: string;
  techLevel: number;
  races: string[];
  remaining: number;
  max: number;
}

export function getPoolTrackerSnapshot(state: GameState, catalog: ActiveCatalog): PoolTrackerRow[] {
  return catalog.minions
    .filter((m) => m.id in state.minionPoolMax)
    .map((m) => ({
      cardId: m.id,
      name: m.name,
      techLevel: m.techLevel,
      races: m.races,
      remaining: state.minionPool[m.id] ?? 0,
      max: state.minionPoolMax[m.id] ?? (MINION_POOL_COPIES[m.techLevel] ?? 7),
    }));
}
