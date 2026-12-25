import enCardsRaw from '../data/en-cards.json';
import type { ActiveCatalog, EffectiveStats, Keyword, MinionInstance, PlayerState } from './types';

const EN_CARDS = enCardsRaw as Record<string, { n: string; t?: string; gt?: string; hpn?: string; hpt?: string }>;

export function getEffectiveHeroId(
  player: Pick<PlayerState, 'heroId' | 'primaryHeroPowerHeroId' | 'nguyenHeroId'>,
): string {
  const baseHpHero = player.primaryHeroPowerHeroId ?? player.heroId;
  return baseHpHero === 'BG20_HERO_202' && player.nguyenHeroId ? player.nguyenHeroId : baseHpHero;
}

export function getMinionDef(catalog: ActiveCatalog, cardId: string) {
  return (
    catalog.minionById[cardId] ??
    catalog.buddyById[cardId] ??
    catalog.tier7ById[cardId] ??
    catalog.timewarpedMinionById[cardId] ??
    catalog.tokenById[cardId] ??
    null
  );
}

export function lookupMinionDef(catalog: ActiveCatalog, cardId: string) {
  return getMinionDef(catalog, cardId);
}

export function lookupSpellDef(catalog: ActiveCatalog, cardId: string) {
  return (
    catalog.spellById[cardId] ??
    catalog.timewarpedSpellById[cardId] ??
    catalog.tokenById[cardId] ??
    null
  );
}

export function getMinionRaces(minion: MinionInstance, catalog: ActiveCatalog): string[] {
  if (minion.racesOverride) return minion.racesOverride;
  const def = getMinionDef(catalog, minion.cardId);
  return def && 'races' in def && Array.isArray(def.races) ? def.races : [];
}

export function getMinionName(minion: MinionInstance, catalog: ActiveCatalog): string {
  if (minion.nameOverride) return minion.nameOverride;
  const def = getMinionDef(catalog, minion.cardId);
  return def?.name ?? minion.cardId;
}

export function getMinionTechLevel(minion: MinionInstance, catalog: ActiveCatalog): number {
  if (minion.techLevelOverride !== undefined) return minion.techLevelOverride;
  if (minion.isToken) return 1;
  const def =
    catalog.minionById[minion.cardId] ??
    catalog.buddyById[minion.cardId] ??
    catalog.tier7ById[minion.cardId] ??
    catalog.timewarpedMinionById[minion.cardId];
  return def?.techLevel ?? 1;
}

export function hasTribe(minion: MinionInstance, tribe: string, catalog: ActiveCatalog): boolean {
  const races = getMinionRaces(minion, catalog);
  if (races.includes('ALL')) return true;
  return races.includes(tribe);
}

export function getDistinctTribeCount(board: MinionInstance[], catalog: ActiveCatalog): number {
  const seen = new Set<string>();
  let allCount = 0;
  for (const m of board) {
    const races = getMinionRaces(m, catalog);
    if (races.includes('ALL')) {
      allCount++;
    } else {
      for (const r of races) {
        if (r !== 'NEUTRAL') seen.add(r);
      }
    }
  }
  return seen.size + allCount;
}

export function countMinionsOfTribe(board: MinionInstance[], tribe: string, catalog: ActiveCatalog): number {
  let n = 0;
  for (const m of board) {
    if (hasTribe(m, tribe, catalog)) n++;
  }
  return n;
}

export function hasKeyword(minion: MinionInstance, kw: Keyword): boolean {
  if (kw === 'DIVINE_SHIELD' && minion.divineShieldBroken) return false;
  if (kw === 'VENOMOUS' && minion.venomousConsumed) return false;
  if (kw === 'STEALTH' && minion.stealthBroken) return false;
  if (kw === 'REBORN' && minion.rebornUsed) return false;

  if (minion.baseKeywords.includes(kw)) return true;
  if (minion.tempKeywordsUntilNextTurn.includes(kw)) return true;
  for (const e of minion.permanentEnchantments) {
    if (e.keywords?.includes(kw)) return true;
  }
  for (const e of minion.combatEnchantments) {
    if (e.keywords?.includes(kw)) return true;
  }
  return false;
}

export function getMinionKeywords(minion: MinionInstance): Keyword[] {
  const set = new Set<Keyword>();
  for (const kw of minion.baseKeywords) set.add(kw);
  for (const kw of minion.tempKeywordsUntilNextTurn) set.add(kw);
  for (const e of minion.permanentEnchantments) {
    if (e.keywords) for (const kw of e.keywords) set.add(kw);
  }
  for (const e of minion.combatEnchantments) {
    if (e.keywords) for (const kw of e.keywords) set.add(kw);
  }
  if (minion.divineShieldBroken) set.delete('DIVINE_SHIELD');
  if (minion.venomousConsumed) set.delete('VENOMOUS');
  if (minion.stealthBroken) set.delete('STEALTH');
  if (minion.rebornUsed) set.delete('REBORN');
  return [...set];
}

export function countDistinctBonusKeywords(board: MinionInstance[]): number {
  const bonus = new Set<Keyword>(['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'VENOMOUS', 'REBORN', 'RESILIENT', 'STEALTH']);
  const found = new Set<Keyword>();
  for (const m of board) {
    for (const kw of getMinionKeywords(m)) {
      if (bonus.has(kw)) found.add(kw);
    }
  }
  return found.size;
}

export function computeEffectiveStats(
  minion: MinionInstance,
  _player?: PlayerState | null,
  board?: MinionInstance[],
  inCombat = false,
  catalog?: ActiveCatalog,
): EffectiveStats {
  let attack = minion.baseAttack;
  let maxHealth = minion.baseHealth;
  const attackBreakdown: Array<{ label: string; value: number }> = [{ label: '基础', value: minion.baseAttack }];
  const healthBreakdown: Array<{ label: string; value: number }> = [{ label: '基础', value: minion.baseHealth }];

  for (const e of minion.permanentEnchantments) {
    attack += e.attack;
    maxHealth += e.health;
    if (e.attack !== 0) attackBreakdown.push({ label: e.sourceName, value: e.attack });
    if (e.health !== 0) healthBreakdown.push({ label: e.sourceName, value: e.health });
  }

  if (inCombat) {
    for (const e of minion.combatEnchantments) {
      attack += e.attack;
      maxHealth += e.health;
      if (e.attack !== 0) attackBreakdown.push({ label: `${e.sourceName} (战斗)`, value: e.attack });
      if (e.health !== 0) healthBreakdown.push({ label: `${e.sourceName} (战斗)`, value: e.health });
    }
  }

  // Dynamic aura: 星元自动机 (BG_TTN_401)
  if (_player && minion.cardId === 'BG_TTN_401') {
    const summoned = Number(_player.persistentData.astralAutomatonSummoned ?? 0);
    // Exclude self if already counted
    const otherCount = Math.max(0, summoned - (minion.customData.countedAsSummoned ? 1 : 0));
    const per = minion.isGolden ? 2 : 1;
    if (otherCount > 0) {
      const bonusA = otherCount * 4 * per;
      const bonusH = otherCount * 2 * per;
      attack += bonusA;
      maxHealth += bonusH;
      attackBreakdown.push({ label: '星元自动机光环', value: bonusA });
      healthBreakdown.push({ label: '星元自动机光环', value: bonusH });
    }
  }

  // Dynamic aura: 巨狼戈德林 / 戈德林的祝福 (Goldrinn permanent Beast aura)
  if (_player && catalog && hasTribe(minion, 'BEAST', catalog)) {
    const gAtk = Number(_player.persistentData.goldrinnAtk ?? 0);
    const gHp = Number(_player.persistentData.goldrinnHp ?? 0);
    if (gAtk !== 0 || gHp !== 0) {
      attack += gAtk;
      maxHealth += gHp;
      if (gAtk) attackBreakdown.push({ label: '戈德林加成', value: gAtk });
      if (gHp) healthBreakdown.push({ label: '戈德林加成', value: gHp });
    }
  }

  // Dynamic aura: 痛苦汇集者 (BG37_007)
  if (_player && minion.cardId === 'BG37_007') {
    const dmg = Number(_player.persistentData.totalHeroDamageTaken ?? 0);
    if (dmg > 0) {
      const mult = minion.isGolden ? 2 : 1;
      const bonusA = dmg * 1 * mult;
      const bonusH = dmg * 2 * mult;
      attack += bonusA;
      maxHealth += bonusH;
      attackBreakdown.push({ label: '英雄受伤加成', value: bonusA });
      healthBreakdown.push({ label: '英雄受伤加成', value: bonusH });
    }
  }

  // Dynamic aura: 亡灵大军攻击力加成 (Undead Army global aura)
  if (_player && catalog && hasTribe(minion, 'UNDEAD', catalog)) {
    const uAtk = Number(_player.persistentData.undeadArmyAtk ?? 0);
    if (uAtk !== 0) {
      attack += uAtk;
      attackBreakdown.push({ label: '亡灵大军加成', value: uAtk });
    }
  }

  // Dynamic aura: 时空扭曲公爵 (BG37_Giant_523) - +3/+3 per card discarded this game
  if (_player && minion.cardId === 'BG37_Giant_523') {
    const disc = Number(_player.persistentData.totalCardsDiscarded ?? 0);
    if (disc > 0) {
      const mult = minion.isGolden ? 2 : 1;
      const b = disc * 3 * mult;
      attack += b;
      maxHealth += b;
      attackBreakdown.push({ label: '弃牌加成', value: b });
      healthBreakdown.push({ label: '弃牌加成', value: b });
    }
  }

  void board;

  attack = Math.max(0, attack);
  maxHealth = Math.max(1, maxHealth);
  const health = inCombat ? Math.max(0, maxHealth - minion.damageTakenInCombat) : maxHealth;

  return {
    attack,
    health,
    maxHealth,
    keywords: getMinionKeywords(minion),
    attackBreakdown,
    healthBreakdown,
  };
}

/** Brann Bronzebeard (BG_LOE_077): Battlecries trigger twice (triple if golden); plus 布莱恩的好戏 (+1 extra) */
export function getBattlecryMultiplier(board: MinionInstance[], player?: PlayerState | null): number {
  let mult = 1;
  for (const m of board) {
    if (m.cardId === 'BG_LOE_077') {
      mult = Math.max(mult, m.isGolden ? 3 : 2);
    }
  }
  const bonus = Number(player?.turnCounters.bonusBattlecryThisTurn ?? 0);
  if (bonus > 0) mult += bonus;
  return mult;
}

/** Titus Rivendare (BG25_354): Deathrattles trigger an extra time (2 extra if golden); STACKS! */
export function getDeathrattleMultiplier(board: MinionInstance[]): number {
  let mult = 1;
  for (const m of board) {
    if (m.cardId === 'BG25_354') {
      mult += m.isGolden ? 2 : 1;
    }
  }
  return mult;
}

/** Drakkari Enchanter (BG26_ICC_901) / Ghastly Mask: End-of-turn effects trigger twice (triple if golden); non-stacking max */
export function getEndOfTurnMultiplier(board: MinionInstance[], player?: PlayerState): number {
  let mult = 1;
  if (player?.persistentData.denathriusRewardId === 'BG24_Reward_130') {
    mult = Math.max(mult, 2);
  }
  for (const m of board) {
    if (m.cardId === 'BG26_ICC_901' || m.cardId === 'TB_BaconShop_HERO_11_Buddy') {
      mult = Math.max(mult, m.isGolden ? 3 : 2);
    }
  }
  return mult;
}

/** Barinda Stonehearth (BG35_883): Spells targeting friendly minions cast twice (triple if golden) */
export function getFriendlyTargetSpellMultiplier(board: MinionInstance[]): number {
  let mult = 1;
  for (const m of board) {
    if (m.cardId === 'BG35_883') {
      mult = Math.max(mult, m.isGolden ? 3 : 2);
    }
  }
  return mult;
}

/** Proud Privateer (BG33_825): Bounties cast twice (triple if golden) */
export function getBountyMultiplier(board: MinionInstance[]): number {
  let mult = 1;
  for (const m of board) {
    if (m.cardId === 'BG33_825') {
      mult = Math.max(mult, m.isGolden ? 3 : 2);
    }
  }
  return mult;
}

/**
 * Returns human-readable Chinese descriptions for any Deathrattles attached/granted
 * to a minion outside its own base card text (e.g. 邪恶仪式, 时空扭曲梦魇, 狡诈的变色龙,
 * extraDeathrattles, or Deathrattle magnetic attachments).
 */
export function getAttachedDeathrattleDescriptions(
  minion: MinionInstance,
  catalog: ActiveCatalog,
  lang: 'zh' | 'en' = 'zh',
): string[] {
  const isEn = lang === 'en';
  const res: string[] = [];
  const cd = minion.customData ?? {};

  const skelDRs = Number(cd.extraSkeletonDeathrattles ?? 0);
  if (skelDRs > 0) {
    res.push(
      isEn
        ? `Evil Ritual: Deathrattle: Summon a 1/1 Skeleton${skelDRs > 1 ? ` (×${skelDRs})` : ''}`
        : `邪恶仪式：亡语：召唤一个 1/1 的骷髅${skelDRs > 1 ? `（×${skelDRs}）` : ''}`,
    );
  }

  const nightmareStacks = Number(cd.nightmareStacks ?? 0);
  if (nightmareStacks > 0) {
    res.push(
      isEn
        ? `Timewarped Nightmare: Deathrattle: Summon a Timewarped Nightmare${nightmareStacks > 1 ? ` (×${nightmareStacks})` : ''}`
        : `时空扭曲梦魇：亡语：召唤一个时空扭曲梦魇${nightmareStacks > 1 ? `（×${nightmareStacks}）` : ''}`,
    );
  }

  // Copied Deathrattles (e.g. 狡诈的变色龙)
  let copiedIds: string[] = [];
  if (typeof cd.copiedDeathrattleCardIdsJson === 'string') {
    try {
      const parsed = JSON.parse(cd.copiedDeathrattleCardIdsJson);
      if (Array.isArray(parsed)) copiedIds = parsed.filter((x): x is string => typeof x === 'string');
    } catch {
      // ignore invalid JSON
    }
  } else if (typeof cd.copiedDeathrattleCardId === 'string') {
    copiedIds = [cd.copiedDeathrattleCardId];
  }
  if (copiedIds.length > 0) {
    const counts = new Map<string, number>();
    for (const id of copiedIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    for (const [id, count] of counts) {
      const def = getMinionDef(catalog, id);
      const name = isEn ? (EN_CARDS[id]?.n ?? def?.name ?? id) : (def?.name ?? id);
      const rawText = isEn ? (EN_CARDS[id]?.t ?? def?.text ?? '') : (def?.text ?? '');
      const text = rawText ? (isEn ? `: ${rawText}` : `：${rawText}`) : '';
      res.push(
        isEn
          ? `Copied Deathrattle (${name}${count > 1 ? ` ×${count}` : ''})${text}`
          : `复制亡语（${name}${count > 1 ? ` ×${count}` : ''}）${text}`,
      );
    }
  }

  // Generic extraDeathrattles array
  if (Array.isArray(cd.extraDeathrattles)) {
    for (const item of cd.extraDeathrattles) {
      if (typeof item === 'string' && item.trim()) {
        res.push(item.trim());
      } else if (item && typeof item === 'object') {
        const obj = item as { sourceName?: string; text?: string };
        const label = obj.sourceName ? `${obj.sourceName}${isEn ? ': ' : '：'}` : '';
        if (obj.text) res.push(`${label}${obj.text}`);
      }
    }
  }

  // Magnetized attachments with Deathrattle
  if (Array.isArray(minion.magneticAttachments)) {
    for (const att of minion.magneticAttachments) {
      const def = getMinionDef(catalog, att.cardId);
      if (!def) continue;
      const hasDr =
        ('mechanics' in def && Array.isArray(def.mechanics) && def.mechanics.includes('DEATHRATTLE')) ||
        (typeof def.text === 'string' && def.text.includes('亡语'));
      if (hasDr) {
        const zhAttText = att.isGolden && 'goldenText' in def && def.goldenText ? def.goldenText : def.text;
        const enEntry = EN_CARDS[att.cardId];
        const attName = isEn ? (enEntry?.n ?? def.name) : def.name;
        const attText = isEn ? ((att.isGolden && enEntry?.gt) ? enEntry.gt : (enEntry?.t ?? zhAttText)) : zhAttText;
        res.push(
          isEn
            ? `Magnetic (${att.isGolden ? 'Golden ' : ''}${attName}): ${attText}`
            : `磁力（${att.isGolden ? '金色' : ''}${attName}）：${attText}`,
        );
      }
    }
  }

  return res;
}

export function extractKeywordsFromMechanics(mechanics: string[] = []): Keyword[] {
  const kws: Keyword[] = [];
  if (mechanics.includes('TAUNT')) kws.push('TAUNT');
  if (mechanics.includes('DIVINE_SHIELD')) kws.push('DIVINE_SHIELD');
  if (mechanics.includes('MEGA_WINDFURY')) kws.push('MEGA_WINDFURY');
  else if (mechanics.includes('WINDFURY')) kws.push('WINDFURY');
  if (mechanics.includes('VENOMOUS')) kws.push('VENOMOUS');
  if (mechanics.includes('POISONOUS')) kws.push('POISONOUS');
  if (mechanics.includes('REBORN')) kws.push('REBORN');
  if (mechanics.includes('KEYWORD_RESILIENT') || mechanics.includes('RESILIENT')) kws.push('RESILIENT');
  if (mechanics.includes('STEALTH')) kws.push('STEALTH');
  if (mechanics.includes('MAGNETIC')) kws.push('MAGNETIC');
  if (mechanics.includes('CLEAVE')) kws.push('CLEAVE');
  return kws;
}

export function createMinionInstance(
  uid: string,
  catalog: ActiveCatalog,
  cardId: string,
  isGolden = false,
  overrides?: Partial<MinionInstance>,
): MinionInstance {
  const poolDef =
    catalog.minionById[cardId] ??
    catalog.buddyById[cardId] ??
    catalog.tier7ById[cardId] ??
    catalog.timewarpedMinionById[cardId];
  const tokenDef = catalog.tokenById[cardId];

  let baseAttack = 1;
  let baseHealth = 1;
  let baseKeywords: Keyword[] = [];

  if (poolDef) {
    baseAttack = isGolden ? (poolDef.goldenAttack ?? (poolDef.attack ?? 1) * 2) : (poolDef.attack ?? 1);
    baseHealth = isGolden ? (poolDef.goldenHealth ?? (poolDef.health ?? 1) * 2) : (poolDef.health ?? 1);
    baseKeywords = extractKeywordsFromMechanics(poolDef.mechanics);
  } else if (tokenDef) {
    baseAttack = (tokenDef.attack ?? 1) * (isGolden ? 2 : 1);
    baseHealth = (tokenDef.health ?? 1) * (isGolden ? 2 : 1);
    baseKeywords = extractKeywordsFromMechanics(tokenDef.mechanics);
  }

  // Known cleave minions in Patch 37.2 (including Timewarped Collector)
  if (cardId === 'BG26_817' || cardId === 'BG34_Giant_680') {
    baseKeywords = [...new Set<Keyword>([...baseKeywords, 'CLEAVE'])];
  }

  return {
    uid,
    cardId,
    isGolden,
    isToken: !poolDef && !!tokenDef,
    baseAttack,
    baseHealth,
    permanentEnchantments: [],
    combatEnchantments: [],
    baseKeywords,
    tempKeywordsUntilNextTurn: [],
    damageTakenInCombat: 0,
    divineShieldBroken: false,
    venomousConsumed: false,
    stealthBroken: false,
    rebornUsed: false,
    avengeCounter: 0,
    missionProgress: 0,
    missionCompleted: false,
    customData: {},
    ...overrides,
  };
}

export function cloneMinionInstance(m: MinionInstance): MinionInstance {
  return {
    ...m,
    permanentEnchantments: m.permanentEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined })),
    combatEnchantments: m.combatEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined })),
    baseKeywords: [...m.baseKeywords],
    tempKeywordsUntilNextTurn: [...m.tempKeywordsUntilNextTurn],
    magneticAttachments: m.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords] })),
    customData: { ...m.customData },
  };
}
