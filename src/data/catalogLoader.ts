import rawCatalog from './synced-bg-catalog.json';
import rawTimewarped from './timewarped-catalog.json';
import { ALL_LIVE_TRIBES_10 } from '../engine/constants';
import { M1_SCRIPT_REGISTRY } from '../engine/scripts';
import type {
  ActiveCatalog,
  SecondHeroPowerDef,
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
    (m) => !m.id.startsWith('BGDUO') && !!M1_SCRIPT_REGISTRY.minions[m.id],
  );
  const tavernSpells = synced.tavernSpells.filter(
    (s) => !s.id.startsWith('BGDUO') && !!M1_SCRIPT_REGISTRY.spells[s.id],
  );
  const heroes = synced.heroes.filter(
    (h) => !!M1_SCRIPT_REGISTRY.heroes[h.id] && !!h.heroPowerId,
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
