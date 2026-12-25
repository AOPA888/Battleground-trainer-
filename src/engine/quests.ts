import enCardsRaw from '../data/en-cards.json';
import { computeEffectiveStats, getEffectiveHeroId } from './enchantments';
const EN_CARDS = enCardsRaw as Record<string, { n: string; t?: string; gt?: string; hpn?: string; hpt?: string }>;
import { isSpellLegalForLobby } from './pool';
import { pickRandom, sampleWithoutReplacement } from './rng';
import { addPermBuff, buffTavernCurrent } from './scripts/helpers';
import type { CombatContext, RecruitContext } from './scripts/registry';
import type { ChoiceOption, GameState, MissionEventType, PlayerState } from './types';

export interface DenathriusQuestDef {
  id: string;
  name: string;
  event: MissionEventType;
  baseTarget: number;
  descTemplate: (target: number) => string;
}

export interface DenathriusRewardDef {
  id: string;
  name: string;
  difficultyMod: number; // multiplier on quest target
  artCardId: string;
  description: string;
}

/**
 * 100% aligned with local Hearthstone client (dbf.unity3d) Denathrius Quest pool.
 */
export const DENATHRIUS_QUEST_POOL: DenathriusQuestDef[] = [
  { id: 'BG24_Quest_126', name: '追查钱财', event: 'SPEND_GOLD', baseTarget: 22, descTemplate: (n) => `花掉 ${n} 枚铸币` },
  { id: 'BG24_Quest_313', name: '邀请宾客', event: 'BUY_MINION', baseTarget: 6, descTemplate: (n) => `购买 ${n} 个随从` },
  { id: 'BG24_Quest_112', name: '追踪脚印', event: 'REFRESH', baseTarget: 7, descTemplate: (n) => `酒馆刷新 ${n} 次` },
  { id: 'BG27_Quest_800', name: '烧毁证据', event: 'SELL_MINION', baseTarget: 5, descTemplate: (n) => `出售 ${n} 个随从` },
  { id: 'BG28_Quest_500', name: '注满坩埚', event: 'CAST_SPELL', baseTarget: 5, descTemplate: (n) => `施放 ${n} 个法术` },
  { id: 'BG24_Quest_124', name: '推演凶案', event: 'FRIENDLY_DEATH', baseTarget: 12, descTemplate: (n) => `${n} 个友方随从死亡` },
  { id: 'BG24_Quest_352', name: '案情破局', event: 'ATTACK', baseTarget: 10, descTemplate: (n) => `友方随从攻击 ${n} 次` },
  { id: 'BG24_Quest_311', name: '呼吼求援', event: 'PLAY_MINION', baseTarget: 6, descTemplate: (n) => `使用 ${n} 张随从牌` },
];

/**
 * 100% aligned with local Hearthstone client (dbf.unity3d) Denathrius Quest Reward pool.
 * Every reward uses its own official BG*_Reward_* ID & art texture in public/art/.
 */
export const DENATHRIUS_REWARD_POOL: DenathriusRewardDef[] = [
  {
    id: 'BG24_Reward_350',
    name: '偷来的神灯',
    difficultyMod: 1.35,
    artCardId: 'BG24_Reward_350',
    description: '你只需2个复制即可将随从变为金色。',
  },
  {
    id: 'BG24_Reward_130',
    name: '鬼魅面具',
    difficultyMod: 1.2,
    artCardId: 'BG24_Reward_130',
    description: '你的回合结束效果额外触发一次。',
  },
  {
    id: 'BG24_Reward_306',
    name: '煮熟的书',
    difficultyMod: 1.1,
    artCardId: 'BG24_Reward_306',
    description: '在你购买一个随从后，使其获得+2/+2并升级此效果。',
  },
  {
    id: 'BG24_Reward_128',
    name: '镜盾',
    difficultyMod: 1.0,
    artCardId: 'BG24_Reward_128',
    description: '每次刷新后，使酒馆中的一个随从获得+6/+6和圣盾。',
  },
  {
    id: 'BG24_Reward_361',
    name: '秘密宝库',
    difficultyMod: 1.0,
    artCardId: 'BG24_Reward_361',
    description: '在你的回合开始时，获得1枚铸币。（每回合都会升级！）',
  },
  {
    id: 'BG24_Reward_313',
    name: '神奇的智慧之球',
    difficultyMod: 1.15,
    artCardId: 'BG24_Reward_313',
    description: '偶尔会提供有用的刷新（立即获得 4 次智慧刷新机会）。',
  },
  {
    id: 'BG24_Reward_309',
    name: '细节中的恶魔',
    difficultyMod: 1.1,
    artCardId: 'BG24_Reward_309',
    description: '在你的回合结束时，你最左边和最右边的随从各吞食酒馆中的一个随从，获得其属性值。',
  },
  {
    id: 'BG24_Reward_107',
    name: '尖啸零食',
    difficultyMod: 1.15,
    artCardId: 'BG24_Reward_107',
    description: '在你的回合结束时，2个友方随从触发其战吼。',
  },
  {
    id: 'BG24_Reward_111',
    name: '邪恶双子',
    difficultyMod: 1.25,
    artCardId: 'BG24_Reward_111',
    description: '战斗开始时：召唤你生命值最高的随从的一个复制。',
  },
  {
    id: 'BG24_Reward_109',
    name: '失窃的黄金',
    difficultyMod: 1.25,
    artCardId: 'BG24_Reward_109',
    description: '战斗开始时：使你最左边和最右边的随从变为金色。',
  },
  {
    id: 'BG24_Reward_312',
    name: '源生法杖',
    difficultyMod: 1.2,
    artCardId: 'BG24_Reward_312',
    description: '战斗开始时：使你的随从获得+12/+12。',
  },
  {
    id: 'BG24_Reward_131',
    name: '血手',
    difficultyMod: 1.05,
    artCardId: 'BG24_Reward_131',
    description: '在你的回合开始时，使你手牌中的一张随从牌获得+12/+12。',
  },
  {
    id: 'BG24_Reward_308',
    name: '青虎蓝宝石',
    difficultyMod: 1.0,
    artCardId: 'BG24_Reward_308',
    description: '在本回合中你每刷新一次，酒馆中的随从便获得+1/+1。',
  },
  {
    id: 'BG28_Reward_515',
    name: '铭文珍藏',
    difficultyMod: 1.1,
    artCardId: 'BG28_Reward_515',
    description: '在每个回合开始时，随机获取3张酒馆法术牌。',
  },
  {
    id: 'BG33_Reward_012',
    name: '隐秘之财',
    difficultyMod: 1.05,
    artCardId: 'BG33_Reward_012',
    description: '获得5枚铸币。你的铸币上限提高5枚。',
  },
  {
    id: 'BG27_Reward_811',
    name: '浸血魔典',
    difficultyMod: 1.2,
    artCardId: 'BG27_Reward_811',
    description: '酒馆中随从的消耗为2枚铸币。',
  },
];

export const DENATHRIUS_QUEST_BY_ID: Record<string, DenathriusQuestDef> = Object.fromEntries(
  DENATHRIUS_QUEST_POOL.map((q) => [q.id, q]),
);

export const DENATHRIUS_REWARD_BY_ID: Record<string, DenathriusRewardDef> = Object.fromEntries(
  DENATHRIUS_REWARD_POOL.map((r) => [r.id, r]),
);

export function enqueueDenathriusQuestChoice(ctx: RecruitContext): void {
  const p = ctx.player;
  if (p.persistentData.denathriusQuestOffered) return;
  p.persistentData.denathriusQuestOffered = true;
  const quests = sampleWithoutReplacement(ctx.rng, DENATHRIUS_QUEST_POOL, 2);
  const rewards = sampleWithoutReplacement(ctx.rng, DENATHRIUS_REWARD_POOL, 2);
  const options: ChoiceOption[] = quests.map((q, idx) => {
    const r = rewards[idx] ?? DENATHRIUS_REWARD_POOL[idx];
    const target = Math.max(3, Math.round(q.baseTarget * r.difficultyMod));
    return {
      id: `${q.id}::${r.id}::${target}`,
      kind: 'CUSTOM' as const,
      cardId: r.artCardId,
      label: `奖励：${r.name}`,
      sublabel: `任务：${q.descTemplate(target)}`,
      description: `${q.name}（${q.descTemplate(target)}）→ ${r.description}`,
    };
  });
  ctx.enqueueChoice(p, {
    kind: 'CHOOSE_ONE',
    title: '悬案疑云：选择一个任务与奖励',
    sourceCardId: 'BG24_HERO_100',
    sourceName: '德纳修斯大帝',
    options,
    effectKey: 'DENATHRIUS_QUEST_PICK',
  });
}

export function applyDenathriusQuestPick(ctx: RecruitContext, optionId: string): void {
  const [questId, rewardId, targetStr] = optionId.split('::');
  const q = DENATHRIUS_QUEST_BY_ID[questId];
  const r = DENATHRIUS_REWARD_BY_ID[rewardId];
  const target = Math.max(1, Number(targetStr) || q?.baseTarget || 5);
  if (!q || !r) return;
  const p = ctx.player;
  p.persistentData.denathriusQuestId = q.id;
  p.persistentData.denathriusQuestTarget = target;
  p.persistentData.denathriusQuestProgress = 0;
  p.persistentData.denathriusPendingRewardId = r.id;
  p.persistentData.denathriusQuestDone = false;
  ctx.log(`悬案疑云：已接受任务【${q.name}】（${q.descTemplate(target)}），完成后获得【${r.name}】！`);
}

export function advanceDenathriusQuest(
  ctx: RecruitContext,
  player: PlayerState,
  event: MissionEventType,
  amount = 1,
): void {
  if (player.persistentData.denathriusQuestDone) return;
  const qId = String(player.persistentData.denathriusQuestId ?? '');
  if (!qId) return;
  const q = DENATHRIUS_QUEST_BY_ID[qId];
  if (!q || q.event !== event) return;
  const target = Number(player.persistentData.denathriusQuestTarget ?? q.baseTarget);
  const nextProg = Number(player.persistentData.denathriusQuestProgress ?? 0) + amount;
  player.persistentData.denathriusQuestProgress = nextProg;
  if (nextProg < target) return;

  player.persistentData.denathriusQuestDone = true;
  const rewardId = String(player.persistentData.denathriusPendingRewardId ?? '');
  player.persistentData.denathriusRewardId = rewardId;
  const r = DENATHRIUS_REWARD_BY_ID[rewardId];
  ctx.log(`🎉 任务【${q.name}】完成！获得奖励：【${r?.name ?? rewardId}】！`);

  if (rewardId === 'BG24_Reward_313') {
    player.persistentData.permanentWisdomball = true;
    player.persistentData.helpfulFirstGuaranteed = true;
  } else if (rewardId === 'BG24_Reward_350') {
    const cids = new Set<string>();
    for (const m of player.board) if (!m.isGolden) cids.add(m.cardId);
    for (const h of player.hand) if (h.kind === 'MINION' && h.minion && !h.minion.isGolden) cids.add(h.cardId);
    for (const cid of cids) ctx.checkAndResolveTriple(player, cid);
  } else if (rewardId === 'BG33_Reward_012') {
    player.bonusMaxGold = (player.bonusMaxGold ?? 0) + 5;
    player.maxGold += 5;
    player.gold += 5;
    ctx.log('隐秘之财：获得 5 枚铸币，且铸币上限永久提高 5 枚！');
  }
}

export function runDenathriusRewardStartOfTurn(ctx: RecruitContext): void {
  const p = ctx.player;
  const rid = String(p.persistentData.denathriusRewardId ?? '');
  if (!rid) return;
  if (rid === 'BG24_Reward_361') {
    const bonus = Number(p.persistentData.questVaultGold ?? 0) + 1;
    p.persistentData.questVaultGold = bonus;
    p.gold += bonus;
    ctx.log(`秘密宝库：获得 ${bonus} 枚铸币！`);
  } else if (rid === 'BG24_Reward_131') {
    const handMinions = p.hand.filter((h) => h.kind === 'MINION' && h.minion);
    if (handMinions.length > 0) {
      const pick = pickRandom(ctx.rng, handMinions) ?? handMinions[0];
      if (pick?.minion) {
        pick.minion.permanentEnchantments.push({
          id: ctx.nextUid('rh'),
          sourceName: '血手',
          attack: 12,
          health: 12,
        });
        ctx.log('血手：使手牌中的一张随从牌获得 +12/+12！');
      }
    }
  } else if (rid === 'BG28_Reward_515') {
    const allLegalSpells = ctx.catalog.tavernSpells.filter((s) => isSpellLegalForLobby(s.id, ctx.state.activeTribes));
    const legalSpells = allLegalSpells.filter((s) => s.techLevel <= p.tavernTier);
    for (let i = 0; i < 3; i++) {
      const sp = pickRandom(ctx.rng, legalSpells.length ? legalSpells : allLegalSpells);
      if (sp) ctx.addSpellToHand(p, sp.id);
    }
    ctx.log('铭文珍藏：随机获取了 3 张酒馆法术牌！');
  }
}

export function runDenathriusRewardOnRefresh(ctx: RecruitContext): void {
  const p = ctx.player;
  const rid = String(p.persistentData.denathriusRewardId ?? '');
  if (!rid) return;
  if (rid === 'BG24_Reward_128') {
    const mOffers = p.shop.filter((o) => o.kind === 'MINION' && o.minion);
    if (mOffers.length > 0) {
      const pick = pickRandom(ctx.rng, mOffers) ?? mOffers[0];
      if (pick?.minion) {
        addPermBuff(ctx, pick.minion, 6, 6, '镜盾', ['DIVINE_SHIELD']);
      }
    }
  } else if (rid === 'BG24_Reward_308') {
    const refs = Math.max(1, p.turnCounters.refreshes);
    buffTavernCurrent(ctx, p, refs, refs, '青虎蓝宝石');
  }
}

export function runDenathriusRewardOnBuyMinion(ctx: RecruitContext, boughtMinionUid?: string): void {
  const p = ctx.player;
  const rid = String(p.persistentData.denathriusRewardId ?? '');
  if (rid !== 'BG24_Reward_306') return;
  const step = Number(p.persistentData.cookedBookBonus ?? 0) + 2;
  p.persistentData.cookedBookBonus = step;
  if (!boughtMinionUid) return;
  const handCard = p.hand.find((h) => h.kind === 'MINION' && h.minion?.uid === boughtMinionUid);
  if (handCard?.minion) {
    handCard.minion.permanentEnchantments.push({
      id: ctx.nextUid('cb'),
      sourceName: '煮熟的书',
      attack: step,
      health: step,
    });
  }
}

export function runDenathriusRewardEndOfTurn(ctx: RecruitContext): void {
  const p = ctx.player;
  const rid = String(p.persistentData.denathriusRewardId ?? '');
  if (!rid || p.board.length === 0) return;
  const drakkariMult = p.board.reduce((max, m) => (m.cardId === 'BG26_ICC_901' ? Math.max(max, m.isGolden ? 3 : 2) : max), 1);
  if (rid === 'BG24_Reward_309') {
    const left = p.board[0];
    const right = p.board[p.board.length - 1];
    for (let r = 0; r < drakkariMult; r++) {
      if (left) ctx.consumeTavernMinion(p, left, 'random', true, '细节中的恶魔');
      if (right && right.uid !== left?.uid) ctx.consumeTavernMinion(p, right, 'random', true, '细节中的恶魔');
    }
  } else if (rid === 'BG24_Reward_107') {
    const bcMinions = p.board.filter((m) => !!ctx.registry.minions[m.cardId]?.onBattlecry);
    const brannMult = p.board.reduce((max, m) => (m.cardId === 'BG_LOE_077' ? Math.max(max, m.isGolden ? 3 : 2) : max), 1);
    for (let r = 0; r < drakkariMult; r++) {
      const picked = sampleWithoutReplacement(ctx.rng, bcMinions, Math.min(2, bcMinions.length));
      for (const m of picked) {
        for (let b = 0; b < brannMult; b++) {
          ctx.registry.minions[m.cardId]?.onBattlecry?.(ctx, m);
        }
      }
    }
  }
}

export function runDenathriusRewardStartOfCombat(ctx: CombatContext): void {
  const p = ctx.friendlyPlayer;
  const rid = String(p.persistentData.denathriusRewardId ?? '');
  if (!rid || ctx.friendlyBoard.length === 0) return;
  if (rid === 'BG24_Reward_312') {
    for (const m of ctx.friendlyBoard) {
      ctx.addCombatBuff(ctx.side, m, 12, 12, '源生法杖');
    }
  } else if (rid === 'BG24_Reward_109') {
    const targets = [ctx.friendlyBoard[0]];
    if (ctx.friendlyBoard.length > 1) targets.push(ctx.friendlyBoard[ctx.friendlyBoard.length - 1]);
    for (const t of targets) {
      if (!t.isGolden) {
        t.isGolden = true;
        t.baseAttack *= 2;
        t.baseHealth *= 2;
      }
    }
  } else if (rid === 'BG24_Reward_111' && ctx.friendlyBoard.length < 7) {
    const highest = [...ctx.friendlyBoard].sort(
      (a, b) =>
        computeEffectiveStats(b, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth -
        computeEffectiveStats(a, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth,
    )[0];
    if (highest) {
      ctx.summonAt(ctx.side, highest.cardId, ctx.friendlyBoard.length, highest.isGolden, {
        baseAttack: highest.baseAttack,
        baseHealth: highest.baseHealth,
        baseKeywords: [...highest.baseKeywords],
        permanentEnchantments: highest.permanentEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined })),
        combatEnchantments: highest.combatEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined })),
        magneticAttachments: highest.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords] })),
        customData: { ...highest.customData },
        divineShieldLayers: highest.divineShieldLayers,
        rebornFullHealth: highest.rebornFullHealth,
        racesOverride: highest.racesOverride ? [...highest.racesOverride] : undefined,
        nameOverride: highest.nameOverride,
      });
    }
  }
}

export function formatDenathriusHeroPowerText(player?: PlayerState, lang: 'zh' | 'en' = 'zh'): string {
  const isEn = lang === 'en';
  if (!player) {
    return isEn
      ? 'Start of Game: Choose between two Quests.'
      : '对战开始时，从两个任务中选择一个。';
  }
  const rewardId = String(player.persistentData.denathriusRewardId ?? '');
  if (rewardId) {
    const r = DENATHRIUS_REWARD_BY_ID[rewardId];
    if (isEn) {
      const enR = EN_CARDS[rewardId];
      return enR
        ? `[Reward Active: ${enR.n}] ${enR.t ?? r?.description ?? ''}`
        : 'Quest completed.';
    }
    return r ? `【奖励已激活：${r.name}】${r.description}` : '任务已完成。';
  }
  const qId = String(player.persistentData.denathriusQuestId ?? '');
  if (qId) {
    const q = DENATHRIUS_QUEST_BY_ID[qId];
    const rId = String(player.persistentData.denathriusPendingRewardId ?? '');
    const r = DENATHRIUS_REWARD_BY_ID[rId];
    const target = Number(player.persistentData.denathriusQuestTarget ?? q?.baseTarget ?? 5);
    const baseProg = Number(player.persistentData.denathriusQuestProgress ?? 0);
    const pendingCombat =
      q?.event === 'FRIENDLY_DEATH'
        ? Number(player.persistentData.denathriusCombatDeaths ?? 0)
        : q?.event === 'ATTACK'
          ? Number(player.persistentData.denathriusCombatAttacks ?? 0)
          : 0;
    const prog = baseProg + pendingCombat;
    const rem = Math.max(0, target - prog);
    if (isEn) {
      const enQ = EN_CARDS[qId];
      const enR = EN_CARDS[rId];
      return `Quest [${enQ?.n ?? q?.name ?? 'Quest'}]: ${enQ?.t ?? ''} (${rem} left)\nReward [${enR?.n ?? r?.name ?? ''}]: ${enR?.t ?? r?.description ?? ''}`;
    }
    return `任务【${q?.name ?? '悬案'}】：${q?.descTemplate(target) ?? ''}（还剩 ${rem}）\n奖励【${r?.name ?? ''}】：${r?.description ?? ''}`;
  }
  return isEn
    ? 'Start of Game: Choose between two Quests.'
    : '对战开始时，从两个任务中选择一个。';
}

export function hasGhastlyMask(player: PlayerState): boolean {
  return player.persistentData.denathriusRewardId === 'BG24_Reward_130';
}

export function hasPilferedLamps(player: PlayerState): boolean {
  return player.persistentData.denathriusRewardId === 'BG24_Reward_350';
}

export function hasBloodSoakedTome(player: PlayerState): boolean {
  return player.persistentData.denathriusRewardId === 'BG27_Reward_811';
}

export function isDenathriusHero(state: GameState, player: PlayerState): boolean {
  return getEffectiveHeroId(player) === 'BG24_HERO_100' && state.turn >= 1;
}
