import { BONUS_KEYWORD_POOL } from '../constants';
import { getMinionName, hasKeyword, hasTribe } from '../enchantments';
import { pickRandom } from '../rng';
import type { Keyword, MinionInstance, PlayerState } from '../types';
import type { RecruitContext } from './registry';

export function scale(base: number, isGolden: boolean): number {
  return isGolden ? base * 2 : base;
}

export function addPermBuff(
  ctx: RecruitContext,
  minion: MinionInstance,
  attack: number,
  health: number,
  sourceName: string,
  keywords?: Keyword[],
  sourceCardId?: string,
): void {
  if (attack === 0 && health === 0 && (!keywords || keywords.length === 0)) return;
  minion.permanentEnchantments.push({
    id: ctx.nextUid('enc'),
    sourceName,
    sourceCardId,
    attack,
    health,
    keywords,
  });
  if (keywords && keywords.length > 0) {
    for (const kw of keywords) {
      if (kw === 'DIVINE_SHIELD') {
        minion.divineShieldBroken = false;
        minion.divineShieldLayers = Math.max(1, minion.divineShieldLayers ?? 0);
      }
      if (kw === 'VENOMOUS') minion.venomousConsumed = false;
      if (kw === 'REBORN') minion.rebornUsed = false;
      if (kw === 'STEALTH') minion.stealthBroken = false;
    }
    if (ctx.player.board.some((m) => m.uid === minion.uid)) {
      const kwDepth = Number(ctx.player.persistentData._kwGainDepth ?? 0);
      if (kwDepth < 3) {
        ctx.player.persistentData._kwGainDepth = kwDepth + 1;
        try {
          for (const kw of keywords) {
            if ((BONUS_KEYWORD_POOL as readonly string[]).includes(kw)) {
              for (const ally of ctx.player.board.slice()) {
                ctx.registry.minions[ally.cardId]?.onFriendlyBonusKeywordGained?.(ctx, ally, minion, kw);
              }
            }
          }
        } finally {
          ctx.player.persistentData._kwGainDepth = kwDepth;
        }
      }
    }
  }
  // Fire onAfterStatGain listeners (with recursion guard for Whelp Smuggler / Soldier / Astral / Sergeant)
  if ((attack > 0 || health > 0) && ctx.player.board.some((m) => m.uid === minion.uid)) {
    const depth = Number(ctx.player.persistentData._statGainDepth ?? 0);
    if (depth < 4) {
      ctx.player.persistentData._statGainDepth = depth + 1;
      try {
        for (const ally of ctx.player.board.slice()) {
          ctx.registry.minions[ally.cardId]?.onAfterStatGain?.(ctx, ally, minion, attack, health);
        }
        // Hand minions listening to board stat gains (时空扭曲航天鱼人 BG34_Giant_801)
        for (const hc of ctx.player.hand) {
          if (hc.kind === 'MINION' && hc.minion && hc.minion.cardId === 'BG34_Giant_801' && hasTribe(minion, 'MURLOC', ctx.catalog)) {
            const mult = hc.minion.isGolden ? 2 : 1;
            hc.minion.permanentEnchantments.push({
              id: ctx.nextUid('ast'),
              sourceName: '时空扭曲航天鱼人',
              attack: 3 * mult,
              health: 2 * mult,
            });
          }
        }
      } finally {
        ctx.player.persistentData._statGainDepth = depth;
      }
    }
  }
}

export function buffAllFriendly(
  ctx: RecruitContext,
  player: PlayerState,
  attack: number,
  health: number,
  sourceName: string,
  filter?: (m: MinionInstance) => boolean,
  keywords?: Keyword[],
): number {
  let count = 0;
  for (const m of player.board) {
    if (filter && !filter(m)) continue;
    addPermBuff(ctx, m, attack, health, sourceName, keywords);
    count++;
  }
  return count;
}

export function buffRandomFriendly(
  ctx: RecruitContext,
  player: PlayerState,
  attack: number,
  health: number,
  sourceName: string,
  filter?: (m: MinionInstance) => boolean,
  excludeUid?: string,
): MinionInstance | null {
  const candidates = player.board.filter((m) => m.uid !== excludeUid && (!filter || filter(m)));
  const pick = pickRandom(ctx.rng, candidates);
  if (!pick) return null;
  addPermBuff(ctx, pick, attack, health, sourceName);
  return pick;
}

export function findMinionByUid(player: PlayerState, uid?: string): MinionInstance | null {
  if (!uid) return null;
  return player.board.find((m) => m.uid === uid) ?? null;
}

export function findShopMinionByUid(player: PlayerState, uid?: string): MinionInstance | null {
  if (!uid) return null;
  const offer = player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === uid);
  return offer?.minion ?? null;
}

export function findHandMinionByUid(player: PlayerState, uid?: string): MinionInstance | null {
  if (!uid) return null;
  const hc = player.hand.find((h) => h.kind === 'MINION' && h.minion?.uid === uid);
  return hc?.minion ?? null;
}

export function findOwnedMinionByUid(player: PlayerState, uid?: string): MinionInstance | null {
  return findMinionByUid(player, uid) ?? findHandMinionByUid(player, uid);
}

export function findAnyMinionByUid(player: PlayerState, uid?: string): MinionInstance | null {
  return findMinionByUid(player, uid) ?? findShopMinionByUid(player, uid);
}

export function buffTavernCurrent(
  ctx: RecruitContext,
  player: PlayerState,
  attack: number,
  health: number,
  sourceName: string,
  tribeFilter?: string,
): void {
  for (const offer of player.shop) {
    if (offer.kind !== 'MINION' || !offer.minion) continue;
    if (tribeFilter && !hasTribe(offer.minion, tribeFilter, ctx.catalog)) continue;
    addPermBuff(ctx, offer.minion, attack, health, sourceName);
  }
}

export function buffTavernPermanent(
  player: PlayerState,
  attack: number,
  health: number,
  tribe?: string,
  maxTier?: number,
): void {
  if (!tribe && maxTier === undefined) {
    player.tavernBuffAttack += attack;
    player.tavernBuffHealth += health;
    return;
  }
  if (tribe) {
    const ka = `tavernTribeAtk_${tribe}`;
    const kh = `tavernTribeHp_${tribe}`;
    player.persistentData[ka] = Number(player.persistentData[ka] ?? 0) + attack;
    player.persistentData[kh] = Number(player.persistentData[kh] ?? 0) + health;
  }
  if (maxTier !== undefined) {
    const ka = `tavernTier${maxTier}Atk`;
    const kh = `tavernTier${maxTier}Hp`;
    player.persistentData[ka] = Number(player.persistentData[ka] ?? 0) + attack;
    player.persistentData[kh] = Number(player.persistentData[kh] ?? 0) + health;
  }
}

export function addSpellStatBonus(player: PlayerState, attack: number, health: number): void {
  player.persistentData.spellBonusAtk = Number(player.persistentData.spellBonusAtk ?? 0) + attack;
  player.persistentData.spellBonusHp = Number(player.persistentData.spellBonusHp ?? 0) + health;
}

export function getSpellStatBonus(player: PlayerState): { attack: number; health: number } {
  let attack = Number(player.persistentData.spellBonusAtk ?? 0) + Number(player.persistentData._tempHandSpellAtk ?? 0);
  let health = Number(player.persistentData.spellBonusHp ?? 0) + Number(player.persistentData._tempHandSpellHp ?? 0);
  // 附魔哨卫 (BG35_341): aura +1/+1 per normal (+2/+2 golden)
  // 时空扭曲旱地元素 (BG34_Giant_066): aura +2/+2 per normal (+4/+4 golden)
  for (const m of player.board) {
    if (m.cardId === 'BG35_341') {
      const b = m.isGolden ? 2 : 1;
      attack += b;
      health += b;
    } else if (m.cardId === 'BG34_Giant_066') {
      const b = m.isGolden ? 4 : 2;
      attack += b;
      health += b;
    }
    if (m.magneticAttachments) {
      for (const att of m.magneticAttachments) {
        if (att.cardId === 'BG35_341') {
          const b = att.isGolden ? 2 : 1;
          attack += b;
          health += b;
        }
      }
    }
  }
  return { attack, health };
}

export function getBloodGemBonus(player: PlayerState): { attack: number; health: number } {
  return {
    attack: 1 + Number(player.persistentData.bloodGemBonusAtk ?? 0),
    health: 1 + Number(player.persistentData.bloodGemBonusHp ?? 0),
  };
}

export function pickRandomMissingBonusKeyword(rng: RecruitContext['rng'], minion: MinionInstance): Keyword | null {
  const missing = (BONUS_KEYWORD_POOL as readonly Keyword[]).filter((kw) => !hasKeyword(minion, kw));
  if (missing.length === 0) return null;
  return pickRandom(rng, missing) ?? null;
}

export function formatMinionShort(ctx: RecruitContext, minion: MinionInstance): string {
  return `${minion.isGolden ? '金色' : ''}${getMinionName(minion, ctx.catalog)}`;
}

export function pickElementalInvocationId(rng: RecruitContext['rng']): string {
  const ids = ['BG37_891', 'BG37_892', 'BG37_893', 'BG37_890']; // 土/火/气/水之祈咒
  return pickRandom(rng, ids) ?? 'BG37_891';
}

export function pickRandomBountyId(rng: RecruitContext['rng']): string {
  const ids = ['BG33_815', 'BG33_812', 'BG33_813', 'BG33_811', 'BG33_814']; // 财富/敌对/谋私/生命/友方悬赏令
  return pickRandom(rng, ids) ?? 'BG33_815';
}

export const DEMON_FEED_CARD_ID = 'BG35_150t'; // 恶魔饲料 (2/2 恶魔)

/**
 * Returns the per-refresh Demon Feed queue, e.g. [2, 1, 1] means:
 * next refresh spawns 2 Demon Feeds, the 2nd spawns 1, the 3rd spawns 1.
 */
export function getDemonFeedQueue(player: PlayerState): number[] {
  const raw = player.persistentData.demonFeedQueueJson;
  if (typeof raw === 'string' && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => Math.max(0, Math.floor(Number(v) || 0))).filter((v) => v > 0);
      }
    } catch {
      // fall through to legacy migration
    }
  }
  const legacy = Math.max(0, Math.floor(Number(player.persistentData.pendingDemonFeedRefreshes ?? 0)));
  return legacy > 0 ? Array.from({ length: legacy }, () => 1) : [];
}

/**
 * Queues `countPerRefresh` Demon Feeds into each of the next `refreshes` tavern refreshes.
 */
export function queueDemonFeeds(player: PlayerState, refreshes: number, countPerRefresh = 1): void {
  if (refreshes <= 0 || countPerRefresh <= 0) return;
  const q = getDemonFeedQueue(player);
  for (let i = 0; i < refreshes; i++) {
    if (i < q.length) {
      q[i] += countPerRefresh;
    } else {
      q.push(countPerRefresh);
    }
  }
  player.persistentData.demonFeedQueueJson = JSON.stringify(q);
  player.persistentData.pendingDemonFeedRefreshes = q.reduce((s, n) => s + n, 0);
}

/**
 * Pops and returns how many Demon Feeds should appear on the current tavern refresh.
 */
export function popNextRefreshDemonFeeds(player: PlayerState): number {
  const q = getDemonFeedQueue(player);
  if (q.length === 0) return 0;
  const count = q.shift() ?? 0;
  player.persistentData.demonFeedQueueJson = q.length > 0 ? JSON.stringify(q) : '';
  player.persistentData.pendingDemonFeedRefreshes = q.reduce((s, n) => s + n, 0);
  return count;
}
