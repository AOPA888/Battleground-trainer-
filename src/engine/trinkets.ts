import artIdsRaw from '../data/art-ids.json';
import trinketsRaw from '../data/trinkets-catalog.json';

const EXISTING_ART_IDS = new Set<string>(artIdsRaw as string[]);
import { getEffectiveHeroId, getMinionRaces, hasKeyword, hasTribe } from './enchantments';
import { drawMinionFromPool, drawSpellFromPool, getLegalTier7Minions, isMinionLegalForLobby, isSpellLegalForLobby } from './pool';
import { buildDiscoverMinionOptions, buildDiscoverSpellOptions } from './recruit';
import { pickRandom, sampleWithoutReplacement } from './rng';
import { addPermBuff, buffAllFriendly, buffTavernPermanent } from './scripts/helpers';
import { attachDarkGiftsToOptions, enqueueDarkmoonPrizeT3Choice, isTimewarpedCardLegalForLobby } from './timewarped';
import type { CardScriptRegistry, CombatContext, RecruitContext } from './scripts/registry';
import type { ActiveCatalog, ChoiceOption, GameState, MinionInstance, PlayerState } from './types';

export interface TrinketDef {
  id: string;
  dbfId: number;
  name: string;
  text: string;
  cost: number;
  tier: 'LESSER' | 'GREATER';
  races: string[];
}

export const LESSER_TRINKETS: TrinketDef[] = (trinketsRaw.lesser as TrinketDef[]).slice();
export const GREATER_TRINKETS: TrinketDef[] = (trinketsRaw.greater as TrinketDef[]).slice();
export const ALL_TRINKETS: TrinketDef[] = [...LESSER_TRINKETS, ...GREATER_TRINKETS];

export const TRINKET_BY_ID: Record<string, TrinketDef> = Object.fromEntries(
  ALL_TRINKETS.map((t) => [t.id, t]),
);

const TRIBE_ZH_TO_CODE: Record<string, string> = {
  野兽: 'BEAST',
  恶魔: 'DEMON',
  龙: 'DRAGON',
  元素: 'ELEMENTAL',
  机械: 'MECHANICAL',
  鱼人: 'MURLOC',
  纳迦: 'NAGA',
  海盗: 'PIRATE',
  野猪人: 'QUILBOAR',
  亡灵: 'UNDEAD',
  古神: 'ABERRATION',
};

const ZH_NUM: Record<string, number> = {
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

function parseZhCount(raw: string | undefined, fallback = 1): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  return ZH_NUM[raw] ?? fallback;
}

const REMOVED_TRINKET_KEYWORDS = [
  '纳迦',
  '塑造法术',
  '92牌',
  '碎地者',
  '奥术巨怪',
  '极性B-Box',
  '显眼的骑手',
  '复映透镜',
  '上锁宝箱',
  '展馆餐具',
  '灵魂回溯者',
  '潮汐先知摩戈尔',
  '恩佐斯的鱼',
];

const TRIBE_FALLBACK_ART: Record<string, string> = {
  BEAST: 'BGS_018',
  DEMON: 'BG37_007',
  DRAGON: 'BGS_041',
  ELEMENTAL: 'BG31_818',
  MECHANICAL: 'BG29_611',
  MURLOC: 'BG32_330',
  PIRATE: 'BG33_823',
  QUILBOAR: 'BG20_301',
  UNDEAD: 'BG25_008',
  ABERRATION: 'BG36_099',
};

export function getTrinketArtCardId(t: TrinketDef, catalog: ActiveCatalog): string {
  if (EXISTING_ART_IDS.has(t.id)) return t.id;
  if (t.id === 'BG30_MagicItem_418') return 'BG_LOE_077'; // 铜须肖像
  const m = t.text.match(/获取一张([\u4e00-\u9fff·\-A-Za-z0-9]{2,16}?)(?:和一张|[。，\n]|$)/);
  if (m) {
    const targetId = findMinionByNameFragment(catalog, m[1]);
    if (targetId) return targetId;
    const spell = catalog.tavernSpells.find((s) => s.name === m[1] || s.name.includes(m[1]));
    if (spell) return spell.id;
  }
  if (t.races && t.races.length > 0 && TRIBE_FALLBACK_ART[t.races[0]]) {
    return TRIBE_FALLBACK_ART[t.races[0]];
  }
  return t.tier === 'GREATER' ? 'BG28_830' : 'BG28_849';
}

/**
 * Returns all official trinkets of `tier` legal in the current lobby's 5 active tribes.
 * Strictly excludes removed Naga trinkets and portraits referencing removed/inactive minions.
 */
const EXCLUDED_TRINKET_IDS = new Set([
  'BG32_MagicItem_301',
  'BG32_MagicItem_957',
  'BG30_MagicItem_876',
  'BG32_MagicItem_172',
]);

export function getLegalTrinketsForLobby(
  tier: 'LESSER' | 'GREATER',
  activeTribes: string[],
  excludeIds?: Set<string>,
  catalog?: ActiveCatalog,
): TrinketDef[] {
  const pool = tier === 'LESSER' ? LESSER_TRINKETS : GREATER_TRINKETS;
  const activeSet = new Set(activeTribes);
  return pool.filter((t) => {
    if (excludeIds?.has(t.id) || EXCLUDED_TRINKET_IDS.has(t.id)) return false;
    if (t.races?.includes('NAGA')) return false;
    if (/\b92\b/.test(t.text)) return false;
    const combined = `${t.name} ${t.text}`;
    if (REMOVED_TRINKET_KEYWORDS.some((kw) => combined.includes(kw))) return false;
    if (t.races && t.races.length > 0 && !t.races.every((r) => activeSet.has(r))) return false;
    // For Portrait trinkets, ensure the referenced minion/spell actually exists in the current active pool
    if (catalog && t.name.includes('肖像') && t.id !== 'BG30_MagicItem_418') {
      const m = t.text.match(/获取一张([\u4e00-\u9fff·\-A-Za-z0-9]{2,16}?)(?:和一张|[。，\n]|$)/);
      if (m) {
        const frag = m[1];
        const isGeneric = /随机|等级|法术|鲜血宝石|铸币|悬赏|香蕉|点金|复制|护甲|奖品|饰品|畸变|磁力|机械|恶魔|野兽|鱼人|海盗|龙|亡灵|元素|野猪人|投球手/.test(frag);
        if (!isGeneric) {
          const foundMinion = findMinionByNameFragment(catalog, frag);
          const foundSpell = catalog.tavernSpells.find((s) => s.name === frag || s.name.includes(frag));
          if (!foundMinion && !foundSpell) return false;
        }
      }
    }
    return true;
  });
}

/**
 * Rolls 4 official trinket options with authentic board-tribe weighting:
 * - If the player has >=2 minions of a tribe, favors up to 2 trinkets of their dominant tribe(s)
 * - Fills remaining slots with neutral or other legal lobby trinkets (no duplicates)
 */
export function rollTrinketOptions(
  state: GameState,
  player: PlayerState,
  catalog: ActiveCatalog,
  tier: 'LESSER' | 'GREATER',
  count = 4,
  discount = 0,
): ChoiceOption[] {
  const owned = new Set<string>();
  if (player.lesserTrinketId) owned.add(player.lesserTrinketId);
  if (player.majorTrinketId) owned.add(player.majorTrinketId);
  if (player.secondHeroPowerId) owned.add('BG36_MagicItem_411');

  const legal = getLegalTrinketsForLobby(tier, state.activeTribes, owned, catalog);
  if (legal.length === 0) return [];

  // Count player's board tribes
  const tribeCounts = new Map<string, number>();
  for (const m of player.board) {
    for (const r of getMinionRaces(m, catalog)) {
      if (r !== 'ALL' && r !== 'NEUTRAL') {
        tribeCounts.set(r, (tribeCounts.get(r) ?? 0) + 1);
      }
    }
  }
  const favoredTribes = new Set(
    [...tribeCounts.entries()]
      .filter(([, cnt]) => cnt >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([tr]) => tr),
  );

  const favoredPool = legal.filter((t) => t.races.length > 0 && t.races.some((r) => favoredTribes.has(r)));
  const neutralPool = legal.filter((t) => t.races.length === 0);
  const otherPool = legal.filter((t) => !favoredPool.includes(t) && !neutralPool.includes(t));

  const picked: TrinketDef[] = [];
  const pickedIds = new Set<string>();
  const addPicks = (arr: TrinketDef[], n: number) => {
    const avail = arr.filter((t) => !pickedIds.has(t.id));
    for (const t of sampleWithoutReplacement(state.rng, avail, Math.min(n, avail.length))) {
      picked.push(t);
      pickedIds.add(t.id);
    }
  };

  if (favoredPool.length > 0) {
    addPicks(favoredPool, Math.min(2, count - 1));
  }
  addPicks(neutralPool, Math.max(1, count - picked.length));
  if (picked.length < count) {
    addPicks([...favoredPool, ...otherPool, ...legal], count - picked.length);
  }

  return picked.slice(0, count).map((t) => {
    const effCost = Math.max(0, t.cost - discount);
    return {
      id: t.id,
      kind: 'CUSTOM' as const,
      cardId: getTrinketArtCardId(t, catalog),
      label: `${t.name}（${effCost}铸币）`,
      sublabel: tier === 'LESSER' ? '小型饰品' : '大型饰品',
      description: t.text,
      cost: effCost,
    };
  });
}

export function enqueueTrinketChoice(
  ctx: RecruitContext,
  tier: 'LESSER' | 'GREATER',
  title: string,
  sourceCardId?: string,
  discount = 0,
): boolean {
  const options = rollTrinketOptions(ctx.state, ctx.player, ctx.catalog, tier, 4, discount);
  if (options.length === 0) return false;
  ctx.enqueueChoice(ctx.player, {
    kind: tier === 'GREATER' ? 'MAJOR_TRINKET' : 'CHOOSE_ONE',
    title,
    sourceCardId,
    options,
    effectKey: tier === 'LESSER' ? 'LESSER_TRINKET_PICK' : 'MAJOR_TRINKET_PICK',
    effectData: { discount, tier },
  });
  return true;
}

function getOwnedTrinkets(player: PlayerState): TrinketDef[] {
  const list: TrinketDef[] = [];
  if (player.lesserTrinketId && TRINKET_BY_ID[player.lesserTrinketId]) {
    list.push(TRINKET_BY_ID[player.lesserTrinketId]);
  }
  if (player.majorTrinketId && TRINKET_BY_ID[player.majorTrinketId]) {
    list.push(TRINKET_BY_ID[player.majorTrinketId]);
  }
  return list;
}

function findMinionByNameFragment(catalog: ActiveCatalog, nameFrag: string): string | null {
  const clean = nameFrag.replace(/[“”"「」]/g, '').trim();
  if (!clean) return null;
  const exact = catalog.minions.find((m) => m.name === clean);
  if (exact) return exact.id;
  const partial = catalog.minions.find((m) => m.name.includes(clean) || clean.includes(m.name));
  if (partial) return partial.id;
  const t7 = catalog.tier7Minions.find((m) => m.name === clean || m.name.includes(clean));
  if (t7) return t7.id;
  const tw = Object.values(catalog.timewarpedMinionById).find((m) => m.name === clean || m.name.includes(clean));
  if (tw) return tw.id;
  const tok = catalog.tokens.find((t) => t.type === 'MINION' && (t.name === clean || t.name.includes(clean)));
  return tok?.id ?? null;
}

function giveRandomTribeMinion(ctx: RecruitContext, tribe?: string, exactTier?: number): void {
  const def = drawMinionFromPool(
    ctx.state.minionPool,
    ctx.catalog,
    ctx.rng,
    exactTier ?? ctx.player.tavernTier,
    (d) => (!tribe || d.races.includes(tribe) || d.races.includes('ALL')) && (!exactTier || d.techLevel === exactTier),
  );
  if (def) {
    ctx.addMinionToHand(ctx.player, def.id, false, { checkTriple: true, allowOverflow: true });
  }
}

function triggerImmediateTextEffect(ctx: RecruitContext, tr: TrinketDef, isRepeat = false): void {
  const txt = tr.text.replace(/\r?\n/g, ' ');
  const p = ctx.player;

  // 1. Exact iconic trinket handlers
  if (tr.id === 'BG35_MagicItem_434') {
    // 珠宝盒: 获取一张随机关键词鲜血宝石
    const gemId = pickRandom(ctx.rng, ['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn']);
    if (gemId) ctx.addSpellToHand(p, gemId, undefined, { allowOverflow: true });
    return;
  }

  if (tr.id === 'BG36_MagicItem_390') {
    // 投球手肖像: 随机获取一张 投球手 / 相关牌
    const picked = pickRandom(ctx.rng, ['BG31_818', 'BG31_816']);
    if (picked) ctx.addMinionToHand(p, picked, false, { checkTriple: true, allowOverflow: true });
    return;
  }

  if (tr.id === 'BG30_MagicItem_425' && !isRepeat) {
    // 艾泽拉斯星球仪: 2回合后发现一个等级6的随从
    p.persistentData.azerothGlobeTurn = ctx.state.turn + 2;
    ctx.log('艾泽拉斯星球仪：2 回合后发现一个等级 6 的随从！');
    return;
  }

  if (tr.id === 'BG32_MagicItem_817') {
    // 伦德尔标签: 偷取酒馆中等级最高的牌
    const sorted = p.shop
      .map((o, i) => ({
        o,
        i,
        tier: o.kind === 'MINION'
          ? (ctx.catalog.minionById[o.cardId]?.techLevel ?? 1)
          : (ctx.catalog.spellById[o.cardId]?.techLevel ?? 1),
      }))
      .sort((a, b) => b.tier - a.tier);
    const top = sorted[0];
    if (top) {
      p.shop.splice(top.i, 1);
      if (top.o.kind === 'MINION' && top.o.minion) {
        ctx.addCardToHand(p, { uid: ctx.nextUid('h'), kind: 'MINION', cardId: top.o.cardId, cost: 0, minion: top.o.minion }, { allowOverflow: true });
        ctx.checkAndResolveTriple(p, top.o.cardId);
      } else {
        ctx.addSpellToHand(p, top.o.cardId, undefined, { allowOverflow: true });
      }
      ctx.log(`伦德尔标签：偷取了酒馆中等级最高的牌！`);
    }
    return;
  }

  if (tr.id === 'BG36_MagicItem_424') {
    // 捣蛋鬼标签: 每有一个友方金色随从，获得1枚铸币
    const goldenCnt = p.board.filter((m) => m.isGolden).length;
    if (goldenCnt > 0) {
      p.gold += goldenCnt;
      ctx.log(`捣蛋鬼标签：获得 ${goldenCnt} 枚铸币！`);
    }
    return;
  }

  if (tr.id === 'BG30_MagicItem_705') {
    // 巴腾德-特隆油壶: 升级酒馆消耗减少3枚
    p.upgradeCost = Math.max(0, p.upgradeCost - 3);
    ctx.log('酒保机器人油壶：升级酒馆消耗减少 3 枚铸币！');
    return;
  }

  if (tr.id === 'BG30_MagicItem_706') {
    // 反射吊坠: 获取一个随机友方随从的原始版复制
    const pick = pickRandom(ctx.rng, p.board);
    if (pick) {
      ctx.addMinionToHand(p, pick.cardId, false, { checkTriple: true, allowOverflow: true });
      ctx.log(`反射吊坠：获取了一张原始版复制！`);
    }
    return;
  }

  if (tr.id === 'BG30_MagicItem_420' || tr.id === 'BG30_MagicItem_420t') {
    // 麦迪文之书: 发现1/2张酒馆法术牌（每回合开始重复）
    const cnt = tr.id === 'BG30_MagicItem_420t' ? 2 : 1;
    for (let i = 0; i < cnt; i++) {
      const opts = buildDiscoverSpellOptions(ctx.state, ctx.catalog, p.tavernTier, 3);
      if (opts.length > 0) {
        ctx.enqueueChoice(p, {
          kind: 'DISCOVER_SPELL',
          title: `${tr.name}：发现一张酒馆法术牌${cnt > 1 ? `（${i + 1}/${cnt}）` : ''}`,
          sourceCardId: tr.id,
          sourceName: tr.name,
          options: opts,
          effectKey: 'DISCOVER_SPELL_KEEP',
        });
      }
    }
    return;
  }

  if (tr.id === 'BG30_MagicItem_707') {
    // 提克特斯标签: 发现一个等级3的暗月奖品（购买及每3个回合重复）
    enqueueDarkmoonPrizeT3Choice(ctx);
    return;
  }

  if (tr.id === 'BG36_MagicItem_309' && !isRepeat) {
    // 蜡油长枪: 发现一张具有黑暗之赐的等级7的随从牌
    const legalT7 = getLegalTier7Minions(ctx.catalog, ctx.state.activeTribes);
    const picks = sampleWithoutReplacement(ctx.rng, legalT7, Math.min(3, legalT7.length));
    const opts = attachDarkGiftsToOptions(
      ctx.rng,
      picks.map((m) => ({
        id: m.id,
        kind: 'MINION' as const,
        cardId: m.id,
        label: m.name,
        description: m.text,
        techLevel: 7,
        attack: m.attack,
        health: m.health,
      })),
      { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: p, activeTribes: ctx.state.activeTribes },
    );
    if (opts.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_MINION',
        title: '蜡油长枪：发现一张具有黑暗之赐的等级 7 随从',
        sourceCardId: tr.id,
        sourceName: tr.name,
        options: opts,
        effectKey: 'TW_DISCOVER_DARK_GIFT',
      });
    }
    return;
  }

  if ((tr.id === 'BG36_MagicItem_206' || tr.id === 'BG36_MagicItem_610') && !isRepeat) {
    // 不祥之石 (T4) / 邪恶请柬 (金色无三连奖励): 发现一张具有黑暗之赐的你多数随从的类型的随从牌
    const counts: Record<string, number> = {};
    for (const m of p.board) {
      for (const r of getMinionRaces(m, ctx.catalog)) {
        if (r !== 'NEUTRAL' && r !== 'ALL') counts[r] = (counts[r] ?? 0) + 1;
      }
    }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    const isStone = tr.id === 'BG36_MagicItem_206';
    const rawOpts = buildDiscoverMinionOptions(
      ctx.state,
      ctx.catalog,
      isStone ? 4 : p.tavernTier,
      3,
      (d) => !top || d.races.includes(top) || d.races.includes('ALL'),
      isStone ? 4 : undefined,
    );
    const opts = attachDarkGiftsToOptions(ctx.rng, rawOpts, {
      turn: ctx.state.turn,
      catalog: ctx.catalog,
      registry: ctx.registry,
      player: p,
      activeTribes: ctx.state.activeTribes,
    });
    if (opts.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_MINION',
        title: isStone ? '不祥之石：发现等级 4 黑暗之赐随从' : '邪恶请柬：发现金色黑暗之赐随从',
        sourceCardId: tr.id,
        sourceName: tr.name,
        options: opts,
        effectKey: 'TW_DISCOVER_DARK_GIFT',
        effectData: isStone ? undefined : { goldenNoReward: true },
      });
    }
    return;
  }

  if (tr.id === 'BG36_MagicItem_370') {
    // 玛卓克萨斯匕首: 发现一个友方随从的原始版复制（具有黑暗之赐），每2回合重复
    const seen = new Set<string>();
    const boardIds: string[] = [];
    for (const m of p.board) {
      if (!seen.has(m.cardId)) {
        seen.add(m.cardId);
        boardIds.push(m.cardId);
      }
    }
    const picks = sampleWithoutReplacement(ctx.rng, boardIds, Math.min(3, boardIds.length));
    const lookupDef = (id: string) =>
      ctx.catalog.minionById[id] ?? ctx.catalog.timewarpedMinionById[id] ?? ctx.catalog.tier7ById[id];
    const opts = attachDarkGiftsToOptions(
      ctx.rng,
      picks
        .map((id) => lookupDef(id))
        .filter((d): d is NonNullable<typeof d> => !!d)
        .map((d) => ({
          id: d.id,
          kind: 'MINION' as const,
          cardId: d.id,
          label: d.name,
          description: d.text,
          techLevel: d.techLevel,
          attack: d.attack,
          health: d.health,
        })),
      { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: p, activeTribes: ctx.state.activeTribes },
    );
    if (opts.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_MINION',
        title: '玛卓克萨斯匕首：发现一个友方随从的复制（黑暗之赐）',
        sourceCardId: tr.id,
        sourceName: tr.name,
        options: opts,
        effectKey: 'TW_DISCOVER_DARK_GIFT',
      });
    }
    return;
  }

  if (tr.id === 'BG32_MagicItem_361' || tr.id === 'BG32_MagicItem_361t') {
    // 口袋工厂: 购买时发现等级4/6具有类型的随从；之后每个回合开始再获取一张复制
    const tier = tr.id === 'BG32_MagicItem_361t' ? 6 : 4;
    if (!isRepeat) {
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        tier,
        3,
        (d) => d.races.length > 0 && !d.races.every((r) => r === 'NEUTRAL'),
        tier,
      );
      if (opts.length > 0) {
        ctx.enqueueChoice(p, {
          kind: 'DISCOVER_MINION',
          title: `${tr.name}：发现一张等级 ${tier} 随从`,
          sourceCardId: tr.id,
          sourceName: tr.name,
          options: opts,
          effectKey: 'TRINKET_POCKET_FACTORY_PICK',
          effectData: { pocketKey: tr.id },
        });
      }
    } else {
      const savedId = String(p.persistentData[`pocketFactory_${tr.id}`] ?? '');
      if (savedId) {
        ctx.addMinionToHand(p, savedId, false, { checkTriple: true, allowOverflow: true });
      }
    }
    return;
  }

  if (tr.id === 'BG32_MagicItem_400' && !isRepeat) {
    // 异变神龛: 随机将你的所有随从变形成为等级4的随从
    for (let i = 0; i < p.board.length; i++) {
      const def = drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, 4, (d) => d.techLevel === 4);
      if (def) {
        p.board[i] = ctx.createMinion(def.id, p.board[i].isGolden);
      }
    }
    ctx.log('异变神龛：所有友方随从已变形成为等级 4 随从！');
    return;
  }

  if (tr.id === 'BG36_MagicItem_411' && !isRepeat) {
    // 复苏之光: 发现一项第二英雄技能，获得3枚铸币
    p.gold += 3;
    const currentHpId = ctx.catalog.heroById[getEffectiveHeroId(p)]?.heroPowerId;
    const hpSpells = ctx.catalog.timewarpedMinor.filter(
      (c) =>
        c.kind === 'HERO_POWER_SPELL' &&
        c.secondHeroPowerId &&
        isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, Boolean(p.secondHeroPowerId), currentHpId, p.secondHeroPowerId, ctx.state.turn, p),
    );
    const picks = sampleWithoutReplacement(ctx.rng, hpSpells, Math.min(3, hpSpells.length));
    if (picks.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_HERO_POWER',
        title: '复苏之光：发现一项第二英雄技能',
        sourceCardId: tr.id,
        options: picks.map((hp) => ({
          id: hp.secondHeroPowerId!,
          kind: 'HERO_POWER' as const,
          cardId: hp.secondHeroPowerId!,
          label: hp.secondHeroPowerName ?? hp.name,
          description: hp.text,
          cost: ctx.catalog.secondHeroPowerById[hp.secondHeroPowerId!]?.cost,
        })),
        effectKey: 'extra_hero_grant_second_hp',
      });
    }
    return;
  }

  if (tr.id === 'BG32_MagicItem_271' && !isRepeat) {
    // 华丽的时钟: 获得2枚铸币，下回合购买大型饰品
    p.gold += 2;
    p.persistentData.earlyGreaterTrinketTurn = ctx.state.turn + 1;
    ctx.log('华丽的时钟：获得 2 枚铸币，下回合将提前开启大型饰品选择！');
    return;
  }

  if (tr.id === 'BG35_MagicItem_820' && !isRepeat) {
    // 安全徽章: 施放寒冰屏障，获得5枚铸币
    p.gold += 5;
    p.persistentData.iceBlockActive = true;
    ctx.log('安全徽章：施放寒冰屏障，并获得 5 枚铸币！');
    return;
  }

  if (tr.id === 'BG30_MagicItem_804' && !isRepeat) {
    // 古老的许愿叉骨: 你的英雄技能会触发两次
    p.heroPowerUsesLeft = Math.max(p.heroPowerUsesLeft, 2);
    p.persistentData.doubleHeroPowerUses = true;
    return;
  }

  if (tr.id === 'BG32_MagicItem_362t' && !isRepeat) {
    // 旅店老板的炉火: 发现两张等级6随从，属性值变为30/30
    for (let i = 0; i < 2; i++) {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 6, 3, undefined, 6).map((o) => ({
        ...o,
        attack: 30,
        health: 30,
      }));
      if (opts.length > 0) {
        ctx.enqueueChoice(p, {
          kind: 'DISCOVER_MINION',
          title: `旅店老板的炉火：发现等级 6 随从（30/30）（${i + 1}/2）`,
          sourceCardId: tr.id,
          sourceName: tr.name,
          options: opts,
          effectKey: 'TRINKET_DISCOVER_30_30',
        });
      }
    }
    return;
  }

  if ((tr.id === 'BG35_MagicItem_823t' || tr.id === 'BG35_MagicItem_823') && !isRepeat) {
    // 老旧的烛台: 发现一张来自时空扭曲的2费随从
    const pool = tr.tier === 'GREATER' ? ctx.catalog.timewarpedMajor : ctx.catalog.timewarpedMinor;
    const cands = pool.filter(
      (c) => c.kind === 'MINION' && c.cost === 2 && isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, true),
    );
    const picks = sampleWithoutReplacement(ctx.rng, cands, Math.min(3, cands.length));
    if (picks.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_MINION',
        title: `${tr.name}：发现一张时空扭曲随从`,
        sourceCardId: tr.id,
        options: picks.map((c, idx) => ({
          id: `tw_cand_${idx}`,
          kind: 'MINION' as const,
          cardId: c.id,
          label: c.name,
          description: c.text,
          attack: c.attack,
          health: c.health,
        })),
        effectKey: 'DISCOVER_MINION_RAW',
      });
    }
    return;
  }

  if (tr.id === 'BG30_MagicItem_418' && !isRepeat) {
    // 铜须肖像: 获取一张布莱恩·铜须和一张随机战吼随从牌。你的布莱恩·铜须视为鱼人和龙。
    p.persistentData.brannIsMurlocDragon = true;
    const brann = ctx.addMinionToHand(p, 'BG_LOE_077', false, { checkTriple: true, allowOverflow: true });
    if (brann) brann.racesOverride = ['MURLOC', 'DRAGON'];
    for (const m of p.board) if (m.cardId === 'BG_LOE_077') m.racesOverride = ['MURLOC', 'DRAGON'];
    for (const hc of p.hand) if (hc.kind === 'MINION' && hc.minion?.cardId === 'BG_LOE_077') hc.minion.racesOverride = ['MURLOC', 'DRAGON'];
    const bcPool = ctx.catalog.minions.filter(
      (m) => m.mechanics.includes('BATTLECRY') && m.techLevel <= p.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes),
    );
    const bcPick = pickRandom(ctx.rng, bcPool);
    if (bcPick) {
      ctx.addMinionToHand(p, bcPick.id, false, { checkTriple: true, allowOverflow: true });
    }
    ctx.log('铜须肖像：获取了一张布莱恩·铜须和一张随机战吼随从牌！');
    return;
  }

  if (tr.id === 'BG35_MagicItem_816t' && !isRepeat) {
    // 未知宝珠: 随机获取一项大型饰品和4枚铸币
    p.gold += 4;
    const other = pickRandom(ctx.rng, getLegalTrinketsForLobby('GREATER', ctx.state.activeTribes, new Set([tr.id]), ctx.catalog));
    if (other) {
      p.majorTrinketId = other.id;
      triggerImmediateTextEffect(ctx, other, false);
      ctx.log(`未知宝珠：获得 4 枚铸币并变为 ${other.name}！`);
    }
    return;
  }

  if (tr.id === 'BG32_MagicItem_858' && !isRepeat) {
    // 探险者的望远镜: 随机获取三张等级4随从牌
    for (let i = 0; i < 3; i++) giveRandomTribeMinion(ctx, undefined, 4);
    return;
  }

  if (tr.id === 'BG30_MagicItem_988t' && !isRepeat) {
    // 野猪之神标签: 获取5张鲜血宝石，鲜血宝石额外+3/+3
    p.persistentData.bloodGemBonusAtk = Number(p.persistentData.bloodGemBonusAtk ?? 0) + 3;
    p.persistentData.bloodGemBonusHp = Number(p.persistentData.bloodGemBonusHp ?? 0) + 3;
    for (let i = 0; i < 5; i++) ctx.addSpellToHand(p, 'BG20_GEM', undefined, { allowOverflow: true });
    return;
  }

  // 2. General structured Chinese-text parser for ALL remaining official trinkets
  // Gold gain: 获得X枚铸币
  const goldM = txt.match(/获得\s*(\d+|[一两二三四五六])\s*枚铸币/);
  if (
    goldM &&
    !txt.includes('每有一个') &&
    !txt.includes('当你升至') &&
    !txt.includes('两回合后') &&
    !txt.includes('在你购买') &&
    !txt.includes('每当你') &&
    (isRepeat || (!txt.includes('每两个回合') && !txt.includes('每2个回合') && !txt.includes('每3个回合')))
  ) {
    p.gold += parseZhCount(goldM[1], 1);
  }
  // Max gold increase: 铸币上限提高X
  const maxGoldM = txt.match(/铸币上限提高\s*(\d+|[一两二三四五六])/);
  if (maxGoldM && !isRepeat) {
    const inc = parseZhCount(maxGoldM[1], 1);
    p.bonusMaxGold += inc;
    p.maxGold += inc;
  }
  // Blood gems: 获取X张鲜血宝石
  const gemM = txt.match(/获取\s*(\d+|[一两二三四五六])\s*张鲜血宝石/);
  if (
    gemM &&
    !txt.includes('战斗开始') &&
    !txt.includes('亡语') &&
    !txt.includes('复仇') &&
    !txt.includes('每当你') &&
    !txt.includes('在你')
  ) {
    const cnt = parseZhCount(gemM[1], 1);
    for (let i = 0; i < cnt; i++) ctx.addSpellToHand(p, 'BG20_GEM', undefined, { allowOverflow: true });
  }
  // Permanent Blood Gem buff: 鲜血宝石.*?额外获得\+(\d+)/\+(\d+)
  const gemBuffM = txt.match(/鲜血宝石[^。]*?\+(\d+)\/\+(\d+)/);
  if (gemBuffM && !isRepeat) {
    p.persistentData.bloodGemBonusAtk = Number(p.persistentData.bloodGemBonusAtk ?? 0) + Number(gemBuffM[1]);
    p.persistentData.bloodGemBonusHp = Number(p.persistentData.bloodGemBonusHp ?? 0) + Number(gemBuffM[2]);
  }
  // Permanent Tavern Spell buff: 酒馆法术[^。]*?额外获得\+(\d+)/\+(\d+)
  const spBuffM = txt.match(/酒馆法术[^。]*?额外获得\+(\d+)\/\+(\d+)/);
  if (spBuffM && !isRepeat && !txt.includes('复仇') && !txt.includes('在你')) {
    p.persistentData.spellBonusAtk = Number(p.persistentData.spellBonusAtk ?? 0) + Number(spBuffM[1]);
    p.persistentData.spellBonusHp = Number(p.persistentData.spellBonusHp ?? 0) + Number(spBuffM[2]);
  }
  // Permanent Tavern Minion buff: 酒馆中的随从[^。]*?\+(\d+)/\+(\d+)
  const tavBuffM = txt.match(/酒馆中的随从[^。]*?\+(\d+)\/\+(\d+)/);
  if (tavBuffM && !isRepeat && !txt.includes('在你') && !txt.includes('每当') && !txt.includes('刷新后') && !txt.includes('在本回合中')) {
    buffTavernPermanent(p, Number(tavBuffM[1]), Number(tavBuffM[2]));
  }
  // Instant friendly warband buff: 使你的所有随从获得+A/+B
  const boardBuffM = txt.match(/使你的(?:所有)?随从获得\+(\d+)\/\+(\d+)/);
  if (boardBuffM && !txt.includes('战斗开始') && !txt.includes('每当') && !txt.includes('在你')) {
    buffAllFriendly(ctx, p, Number(boardBuffM[1]), Number(boardBuffM[2]), tr.name);
  }
  // Discover minion / battlecry / deathrattle
  if (txt.includes('发现') && !txt.includes('复仇') && !txt.includes('在你购买') && !txt.includes('在你出售')) {
    if (txt.includes('酒馆法术')) {
      const cnt = txt.includes('两张') || txt.includes('2张') ? 2 : 1;
      for (let i = 0; i < cnt; i++) {
        const opts = buildDiscoverSpellOptions(ctx.state, ctx.catalog, p.tavernTier, 3);
        if (opts.length > 0) {
          ctx.enqueueChoice(p, {
            kind: 'DISCOVER_SPELL',
            title: `${tr.name}：发现一张酒馆法术牌${cnt > 1 ? `（${i + 1}/${cnt}）` : ''}`,
            sourceCardId: tr.id,
            sourceName: tr.name,
            options: opts,
            effectKey: 'DISCOVER_SPELL_KEEP',
          });
        }
      }
    } else if (txt.includes('亡语随从')) {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, p.tavernTier, 3, (d) => d.mechanics.includes('DEATHRATTLE'));
      if (opts.length > 0) {
        ctx.enqueueChoice(p, { kind: 'DISCOVER_MINION', title: `${tr.name}：发现一个亡语随从`, sourceCardId: tr.id, options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
      }
    } else if (txt.includes('战吼随从')) {
      const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, p.tavernTier, 3, (d) => d.mechanics.includes('BATTLECRY'));
      if (opts.length > 0) {
        ctx.enqueueChoice(p, { kind: 'DISCOVER_MINION', title: `${tr.name}：发现一个战吼随从`, sourceCardId: tr.id, options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
      }
    } else if (txt.includes('随从')) {
      const tierM = txt.match(/等级\s*(\d)/);
      const exactTier = tierM ? Number(tierM[1]) : undefined;
      const tribe = tr.races[0];
      const opts = buildDiscoverMinionOptions(
        ctx.state,
        ctx.catalog,
        exactTier ?? p.tavernTier,
        3,
        (d) => (!tribe || d.races.includes(tribe)),
        exactTier,
      );
      if (opts.length > 0) {
        ctx.enqueueChoice(p, { kind: 'DISCOVER_MINION', title: `${tr.name}：发现一个随从`, sourceCardId: tr.id, options: opts, effectKey: 'DISCOVER_MINION_KEEP' });
      }
    }
  } else if (txt.includes('获取') && !txt.includes('在你购买') && !txt.includes('在你出售') && !txt.includes('复仇') && !txt.includes('死亡后')) {
    // Specific portrait/named minion: 获取一张XXX。
    const namedM = txt.match(/获取一张([\u4e00-\u9fff·\-A-Za-z0-9]{2,16}?)(?:和一张|[。，\s]|$)/);
    if (namedM) {
      const frag = namedM[1];
      if (frag.includes('战吼')) {
        const def = drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, p.tavernTier, (d) => d.mechanics.includes('BATTLECRY'));
        if (def) ctx.addMinionToHand(p, def.id, false, { checkTriple: true, allowOverflow: true });
      } else if (frag.includes('亡语')) {
        const def = drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, p.tavernTier, (d) => d.mechanics.includes('DEATHRATTLE'));
        if (def) ctx.addMinionToHand(p, def.id, false, { checkTriple: true, allowOverflow: true });
      } else if (frag.includes('酒馆法术')) {
        const sp = drawSpellFromPool(ctx.state.spellPool, ctx.catalog, ctx.rng, p.tavernTier);
        if (sp) ctx.addSpellToHand(p, sp.id, undefined, { allowOverflow: true });
      } else if (!frag.includes('鲜血宝石') && !frag.includes('饰品')) {
        const matchedId = findMinionByNameFragment(ctx.catalog, frag);
        if (matchedId) {
          ctx.addMinionToHand(p, matchedId, false, { checkTriple: true, allowOverflow: true });
        } else {
          // Tribe minion fallback
          const tribeEntry = Object.entries(TRIBE_ZH_TO_CODE).find(([zh]) => frag.includes(zh));
          if (tribeEntry) giveRandomTribeMinion(ctx, tribeEntry[1]);
        }
      }
    }
  }
}

export function applyTrinketOnPurchase(ctx: RecruitContext, trinketId: string, discount = 0): boolean {
  const tr = TRINKET_BY_ID[trinketId];
  if (!tr) return false;
  const p = ctx.player;
  const cost = Math.max(0, tr.cost - discount);
  if (p.gold < cost) return false;
  if (cost > 0) {
    p.gold -= cost;
    p.turnCounters.goldSpent += cost;
    for (const ally of p.board.slice()) {
      ctx.registry.minions[ally.cardId]?.onGoldSpent?.(ctx, ally, cost);
    }
    ctx.registry.heroes[getEffectiveHeroId(p)]?.onGoldSpent?.(ctx, cost);
    ctx.checkMissions(p, 'SPEND_GOLD', cost);
  }
  if (tr.tier === 'LESSER') {
    p.lesserTrinketId = tr.id;
  } else {
    p.majorTrinketId = tr.id;
  }
  triggerImmediateTextEffect(ctx, tr, false);
  ctx.log(`💎 购买${tr.tier === 'LESSER' ? '小型' : '大型'}饰品：${tr.name}（${cost} 铸币）`);
  return true;
}

export function runTrinketsStartOfTurn(ctx: RecruitContext): void {
  const p = ctx.player;
  if (p.persistentData.doubleHeroPowerUses) {
    p.heroPowerUsesLeft = Math.max(p.heroPowerUsesLeft, 2);
  }
  // 华丽的时钟: early Greater Trinket trigger
  const earlyTurn = Number(p.persistentData.earlyGreaterTrinketTurn ?? 0);
  if (earlyTurn > 0 && ctx.state.turn === earlyTurn && !p.majorTrinketId) {
    p.persistentData.earlyGreaterTrinketTurn = 0;
    enqueueTrinketChoice(ctx, 'GREATER', '华丽的时钟：提前选择一项大型饰品', 'BG32_MagicItem_271', 0);
  }
  // 艾泽拉斯星球仪: 2-turn delayed T6 discover
  const globeTurn = Number(p.persistentData.azerothGlobeTurn ?? 0);
  if (globeTurn > 0 && ctx.state.turn >= globeTurn) {
    p.persistentData.azerothGlobeTurn = 0;
    const opts = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 6, 3, undefined, 6);
    if (opts.length > 0) {
      ctx.enqueueChoice(p, {
        kind: 'DISCOVER_MINION',
        title: '艾泽拉斯星球仪：发现一个等级 6 的随从',
        sourceCardId: 'BG30_MagicItem_425',
        options: opts,
        effectKey: 'DISCOVER_MINION_KEEP',
      });
    }
  }
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG30_MagicItem_425') continue;
    if (tr.text.includes('每个回合开始时') || tr.text.includes('在你的回合开始时')) {
      triggerImmediateTextEffect(ctx, tr, true);
    } else if (
      (tr.text.includes('每2个回合') || tr.text.includes('每两个回合')) &&
      !tr.text.includes('回合结束时') &&
      ctx.state.turn % 2 === 0
    ) {
      triggerImmediateTextEffect(ctx, tr, true);
    } else if ((tr.text.includes('每3个回合') || tr.text.includes('每三个回合')) && !tr.text.includes('回合结束时') && ctx.state.turn % 3 === 0) {
      triggerImmediateTextEffect(ctx, tr, true);
    }
  }
}

export function runTrinketsEndOfTurn(ctx: RecruitContext): void {
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG35_MagicItem_753') {
      // 奔波尔霸标签: 回合结束使最左边2个随从获得+1/+2（随战吼次数提升）
      const mult = 1 + Number(p.persistentData.totalBattlecriesTriggered ?? 0);
      for (const m of p.board.slice(0, 2)) {
        addPermBuff(ctx, m, mult, mult * 2, tr.name);
      }
      continue;
    }
    if (tr.id === 'BG32_MagicItem_925') {
      // 黑客鱼人肖像: 在每个回合结束时，触发你的黑客鱼人的战吼
      const bcSc = ctx.registry.minions['BG31_148'];
      if (bcSc?.onBattlecry) {
        for (const m of p.board.slice()) {
          if (m.cardId === 'BG31_148') {
            bcSc.onBattlecry(ctx, m);
          }
        }
      }
      continue;
    }
    if (tr.text.includes('每个回合结束时') || tr.text.includes('在你的回合结束时')) {
      triggerImmediateTextEffect(ctx, tr, true);
    } else if (
      (tr.text.includes('每2个回合') || tr.text.includes('每两个回合')) &&
      tr.text.includes('回合结束时') &&
      ctx.state.turn % 2 === 0
    ) {
      triggerImmediateTextEffect(ctx, tr, true);
    } else if (tr.text.includes('每3个回合') && tr.text.includes('回合结束时') && ctx.state.turn % 3 === 0) {
      triggerImmediateTextEffect(ctx, tr, true);
    }
  }
}

export function runTrinketsOnRefresh(ctx: RecruitContext): void {
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG36_MagicItem_300') {
      // 冰寒之花: 刷新后升级酒馆消耗减少1枚
      p.upgradeCost = Math.max(0, p.upgradeCost - 1);
    } else if (tr.id === 'BG30_MagicItem_423') {
      // 旅店老板的酒杯: 刷新时额外提供一个更高等级随从
      if (p.shop.length < 7) {
        const higherTier = Math.min(6, p.tavernTier + 1);
        const def = drawMinionFromPool(ctx.state.minionPool, ctx.catalog, ctx.rng, higherTier, (d) => d.techLevel === higherTier);
        if (def) {
          const m = ctx.createMinion(def.id, false);
          p.shop.push({ uid: ctx.nextUid('of'), kind: 'MINION', cardId: def.id, cost: 3, frozen: false, minion: m });
        }
      }
    } else if (tr.id === 'BG30_MagicItem_879t') {
      // 达拉然奶酪轮: 每刷新4次强化酒馆+1/+1
      const c = Number(p.persistentData._cheeseRefreshes ?? 0) + 1;
      if (c >= 4) {
        p.persistentData._cheeseRefreshes = 0;
        buffTavernPermanent(p, 1, 1);
      } else {
        p.persistentData._cheeseRefreshes = c;
      }
    }
  }
}

export function runTrinketsOnCastSpell(ctx: RecruitContext, isTavernSpell: boolean): void {
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG35_MagicItem_923') {
      buffAllFriendly(ctx, p, 1, 1, tr.name);
    } else if (tr.id === 'BG30_MagicItem_547t' && isTavernSpell) {
      p.persistentData.undeadArmyAtk = Number(p.persistentData.undeadArmyAtk ?? 0) + 2;
    } else if (isTavernSpell && tr.text.includes('施放一个酒馆法术') && tr.text.includes('酒馆中的随从')) {
      const m = tr.text.match(/\+(\d+)\/\+(\d+)/);
      if (m) buffTavernPermanent(p, Number(m[1]), Number(m[2]));
    }
  }
}

export function runTrinketsOnBuy(ctx: RecruitContext, bought: MinionInstance): void {
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG36_MagicItem_840' && hasTribe(bought, 'MECHANICAL', ctx.catalog)) {
      // 秘密图纸: 在你购买一个机械后，随机获取一张消耗为（2）或以上的酒馆法术牌（不消耗酒馆法术池）
      const allCost2Spells = ctx.catalog.tavernSpells.filter((s) => s.cost >= 2 && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
      const candidates = allCost2Spells.filter((s) => s.techLevel <= p.tavernTier);
      const sp = pickRandom(ctx.rng, candidates.length > 0 ? candidates : allCost2Spells);
      if (sp) ctx.addSpellToHand(p, sp.id, undefined, { allowOverflow: true });
    } else if (tr.id === 'BG35_MagicItem_713' && hasTribe(bought, 'PIRATE', ctx.catalog) && p.board[0]) {
      addPermBuff(ctx, p.board[0], 20, 20, tr.name);
    }
  }
}

export function runTrinketsOnPlayMinion(ctx: RecruitContext, played: MinionInstance): void {
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG35_MagicItem_154' && hasTribe(played, 'DEMON', ctx.catalog)) {
      const other = pickRandom(ctx.rng, p.board.filter((m) => m.uid !== played.uid && hasTribe(m, 'DEMON', ctx.catalog)));
      if (other) ctx.consumeTavernMinion(p, other, 'random', false, tr.name);
    } else if (tr.id === 'BG30_MagicItem_544t' && hasTribe(played, 'ELEMENTAL', ctx.catalog)) {
      // 诺米标签: 在你使用一张元素牌后，使酒馆中的元素在本局对战中获得+5/+5
      buffTavernPermanent(p, 5, 5, 'ELEMENTAL');
    } else if (tr.id === 'BG30_MagicItem_914t') {
      const leftHand = p.hand.find((h) => h.kind === 'MINION' && h.minion);
      if (leftHand?.minion) addPermBuff(ctx, leftHand.minion, 10, 10, tr.name);
    }
  }
}

export function runTrinketsOnGoldSpent(ctx: RecruitContext, amount: number): void {
  if (amount <= 0) return;
  const p = ctx.player;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG30_MagicItem_924t') {
      // 藏宝海湾美酒: 每当你花费铸币，使两个友方海盗获得+8/+8
      const pirates = p.board.filter((m) => hasTribe(m, 'PIRATE', ctx.catalog));
      for (const pi of sampleWithoutReplacement(ctx.rng, pirates, Math.min(2, pirates.length))) {
        addPermBuff(ctx, pi, 8, 8, tr.name);
      }
    }
  }
}

export function runTrinketsStartOfCombat(ctx: CombatContext, registry?: CardScriptRegistry): void {
  const p = ctx.friendlyPlayer;
  for (const tr of getOwnedTrinkets(p)) {
    if (tr.id === 'BG30_MagicItem_989t') {
      // 艺匠之瓮: 你的亡灵拥有+20攻击力
      for (const m of ctx.friendlyBoard) {
        if (hasTribe(m, 'UNDEAD', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, m, 20, 0, tr.name);
        }
      }
    } else if (tr.id === 'BG36_MagicItem_213') {
      // 光羽标签: 战斗开始时使你的进击随从获得圣盾
      for (const m of ctx.friendlyBoard) {
        const isRally = Boolean(
          registry?.minions[m.cardId]?.isRally ||
            m.customData.dgConsanguinity ||
            m.customData.dgCharisma ||
            ctx.catalog.minionById[m.cardId]?.mechanics?.includes('BACON_RALLY'),
        );
        if (isRally && !hasKeyword(m, 'DIVINE_SHIELD')) {
          ctx.addCombatBuff(ctx.side, m, 0, 0, tr.name, ['DIVINE_SHIELD']);
        }
      }
    } else if (tr.text.includes('战斗开始时')) {
      const buffM = tr.text.match(/\+(\d+)\/\+(\d+)/);
      if (buffM) {
        const atk = Number(buffM[1]);
        const hp = Number(buffM[2]);
        const tribe = tr.races[0];
        for (const m of ctx.friendlyBoard) {
          if (!tribe || hasTribe(m, tribe, ctx.catalog)) {
            ctx.addCombatBuff(ctx.side, m, atk, hp, tr.name);
          }
        }
      }
    }
  }
}
