import {
  computeEffectiveStats,
  getBattlecryMultiplier,
  getDeathrattleMultiplier,
  getMinionDef,
  getMinionRaces,
  getMinionTechLevel,
  hasKeyword,
  hasTribe,
} from '../enchantments';
import { isMinionLegalForLobby } from '../pool';
import { buildDiscoverMinionOptions } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import { attachDarkGiftsToOptions, enqueueDarkmoonPrizeT3Choice, isTimewarpedCardLegalForLobby } from '../timewarped';
import type { ChoiceOption, MinionInstance } from '../types';
import {
  addPermBuff,
  addSpellStatBonus,
  buffAllFriendly,
  buffTavernPermanent,
  findMinionByUid,
  queueDemonFeeds,
  scale,
} from './helpers';
import type { MinionScript } from './registry';

let _twMajorAllScriptsRef: Record<string, MinionScript> = {};
export function setTwMajorAllScriptsRef(ref: Record<string, MinionScript>): void {
  _twMajorAllScriptsRef = ref;
}

const PLANT_TOKEN_ID = 'BG_UNG_999t2t1'; // 1/1 植物
const SKELETON_TOKEN_ID = 'BG_ICC_026t'; // 1/1 骷髅
const GOLD_BLESSING_ID = 'BG37_320'; // 戈德林的祝福
const AZERITE_EMP_ID = 'BG28_169'; // 艾泽里特强化
const HOLY_SANCTUARY_ID = 'BG33_817'; // 圣洁庇护
const TAVERN_TEMPEST_ID = 'BGS_123'; // 酒馆旋风
const TEMPERATURE_SHIFT_ID = 'BG31_819'; // 寒热骤变
const CORRUPTED_COIN_ID = 'BG36_303'; // 腐蚀的铸币
const DEMON_CHOW_ID = 'BG35_150t'; // 恶魔饲料
const COMMAND_ELEMENTAL_ID = 'BG37_894'; // 号令元素
const DRAGON_STORM_ID = 'BG37_311'; // 巨龙风暴

function getRandomFriendlyOfEachTribe(
  board: MinionInstance[],
  catalog: Parameters<typeof getMinionRaces>[1],
): MinionInstance[] {
  const byTribe = new Map<string, MinionInstance[]>();
  for (const m of board) {
    const races = getMinionRaces(m, catalog);
    for (const r of races) {
      if (!byTribe.has(r)) byTribe.set(r, []);
      byTribe.get(r)!.push(m);
    }
  }
  const chosen: MinionInstance[] = [];
  const used = new Set<string>();
  for (const [, list] of byTribe) {
    const avail = list.filter((x) => !used.has(x.uid));
    if (avail.length > 0) {
      chosen.push(avail[0]);
      used.add(avail[0].uid);
    }
  }
  return chosen;
}

function getMajorityTribes(
  board: MinionInstance[],
  catalog: Parameters<typeof getMinionRaces>[1],
  activeTribes: string[],
): string[] {
  const counts = new Map<string, number>();
  for (const m of board) {
    for (const r of getMinionRaces(m, catalog)) {
      if (r === 'ALL') continue;
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
  }
  let max = 0;
  for (const c of counts.values()) if (c > max) max = c;
  if (max === 0) return activeTribes;
  return [...counts.entries()].filter(([, c]) => c === max).map(([r]) => r);
}

function hasDeathrattleDef(cardId: string, catalog: Parameters<typeof getMinionDef>[0]): boolean {
  if (_twMajorAllScriptsRef[cardId]?.onDeathrattle) return true;
  const def = getMinionDef(catalog, cardId);
  return !!def?.mechanics?.includes('DEATHRATTLE');
}

function isAlive(m: MinionInstance, catalog: Parameters<typeof computeEffectiveStats>[4], player: Parameters<typeof computeEffectiveStats>[1], board: MinionInstance[]): boolean {
  const st = computeEffectiveStats(m, player, board, true, catalog);
  return st.health > 0 && !m.markedForDeath;
}

/**
 * All 89 Solo Major Timewarped Minions (Patch 37.2 Season 15)
 */
export const TIMEWARPED_MAJOR_MINION_SCRIPTS: Record<string, MinionScript> = {
  // 1. 时空扭曲融合巨怪: 圣盾。嘲讽。风怒。烈毒。亡语：召唤两个1/1的植物。
  BG37_Giant_900: {
    id: 'BG37_Giant_900',
    onDeathrattle: (ctx, self, insertIdx) => {
      const idx = insertIdx ?? Math.max(0, ctx.friendlyBoard.findIndex((m) => m.uid === self.uid));
      const count = scale(2, self.isGolden);
      for (let i = 0; i < count; i++) {
        const s = ctx.summonAt(ctx.side, PLANT_TOKEN_ID, Math.max(0, idx) + i, false);
        if (s) {
          s.baseAttack = 1;
          s.baseHealth = 1;
          s.permanentEnchantments = [];
          s.combatEnchantments = [];
          s.damageTakenInCombat = 0;
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const count = scale(2, self.isGolden);
      for (let i = 0; i < count; i++) {
        const s = ctx.summonMinionInRecruit(ctx.player, PLANT_TOKEN_ID, false);
        if (s) {
          s.baseAttack = 1;
          s.baseHealth = 1;
        }
      }
    },
  },

  // 2. 时空扭曲阿努巴拉克: 在你使用一张亡灵牌后，在本局对战中，你的亡灵额外拥有+5攻击力。
  BG34_PreMadeChamp_083: {
    id: 'BG34_PreMadeChamp_083',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'UNDEAD', ctx.catalog)) return;
      const gain = scale(5, self.isGolden);
      ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + gain;
      ctx.log(`时空扭曲阿努巴拉克：你的亡灵攻击力永久 +${gain}。`);
    },
  },

  // 3. 时空扭曲阿克蒙德: 在你的英雄受到伤害后，回溯该伤害并使你下一个酒馆法术消耗的铸币减少（1）枚。
  BG34_Giant_596: {
    id: 'BG34_Giant_596',
    onBeforeHeroDamage: (ctx, self) => {
      const disc = scale(1, self.isGolden);
      ctx.player.persistentData.nextSpellCostDiscount = Number(ctx.player.persistentData.nextSpellCostDiscount ?? 0) + disc;
      ctx.log(`时空扭曲阿克蒙德：回溯了英雄伤害，下一个酒馆法术减费 (${disc})。`);
      return true;
    },
  },

  // 4. 时空扭曲航天鱼人: 手牌监听在 helpers.ts (addPermBuff) 中执行；此处注册以保证覆盖率。
  BG34_Giant_801: {
    id: 'BG34_Giant_801',
  },

  // 5. 时空扭曲随从滚球: 发动（3）：使一个不同的友方随从获得本随从的属性值。
  BG37_Giant_901: {
    id: 'BG37_Giant_901',
    activateCost: 3,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid);
      if (!target) return false;
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      addPermBuff(ctx, target, st.attack * mult, st.maxHealth * mult, '时空扭曲随从滚球');
      return true;
    },
  },

  // 6. 时空扭曲强盗: 发动（0）：弃一张牌以使本随从对你的所有随从各使用3张鲜血宝石。
  BG34_PreMadeChamp_078: {
    id: 'BG34_PreMadeChamp_078',
    activateCost: 0,
    onActivate: (ctx, self) => {
      if (ctx.player.hand.length === 0) return false;
      ctx.discardHandCard(ctx.player, ctx.player.hand[0].uid);
      const cnt = scale(3, self.isGolden);
      for (const m of ctx.player.board) {
        ctx.applyBloodGem(ctx.player, m, cnt, { sourceName: '时空扭曲强盗' });
      }
      return true;
    },
  },

  // 7. 时空扭曲巨怪: 嘲讽。在你购买一个元素后，获得其属性值。
  BG34_Giant_777: {
    id: 'BG34_Giant_777',
    onAnyMinionBought: (ctx, self, bought) => {
      if (!hasTribe(bought, 'ELEMENTAL', ctx.catalog)) return;
      const st = computeEffectiveStats(bought, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲巨怪');
    },
  },

  // 8. 时空扭曲血缚野猪人: 发动（0）：获取5张视为酒馆法术的鲜血宝石。
  BG34_PreMadeChamp_076: {
    id: 'BG34_PreMadeChamp_076',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const n = scale(5, self.isGolden);
      for (let i = 0; i < n; i++) {
        ctx.addSpellToHand(ctx.player, 'BG20_GEM', { customData: { countsAsTavernSpell: true } });
      }
      return true;
    },
  },

  // 9. 时空扭曲狂棍野猪人: 风怒。进击：本随从对你的所有其他随从各使用2张永久的鲜血宝石。
  BG34_Giant_102: {
    id: 'BG34_Giant_102',
    isRally: true,
    onAttack: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (m.uid === self.uid || !isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)) continue;
        ctx.applyBloodGemInCombat(ctx.side, m, n, { permanent: true, sourceName: '时空扭曲狂棍野猪人' });
      }
    },
  },

  // 10. 时空扭曲青铜门卫: 磁力。坚韧。
  BG37_Giant_532: {
    id: 'BG37_Giant_532',
  },

  // 11. 时空扭曲泡泡机器人: 战斗开始时：使相邻的随从获得圣盾。如果相邻随从已有圣盾，该圣盾多承受2次伤害才会破灭。
  BG37_Giant_172: {
    id: 'BG37_Giant_172',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      if (idx === -1) return;
      const adj = [ctx.friendlyBoard[idx - 1], ctx.friendlyBoard[idx + 1]].filter((x): x is MinionInstance => !!x);
      const extraLayers = self.isGolden ? 3 : 2;
      for (const m of adj) {
        if (hasKeyword(m, 'DIVINE_SHIELD')) {
          m.divineShieldLayers = Math.max(1, m.divineShieldLayers ?? 1) + extraLayers;
          ctx.emit('BUFF', `时空扭曲泡泡机器人：相邻随从圣盾额外承受 ${extraLayers} 次伤害。`, { side: ctx.side, actorUid: self.uid, targetUid: m.uid });
        } else {
          ctx.addCombatBuff(ctx.side, m, 0, 0, '时空扭曲泡泡机器人', ['DIVINE_SHIELD']);
          m.divineShieldBroken = false;
          m.divineShieldLayers = Math.max(1, m.divineShieldLayers ?? 1);
        }
      }
    },
  },

  // 12. 时空扭曲啮笼鼠: 复仇（3）：施放戈德林的祝福。
  BG37_Giant_303: {
    id: 'BG37_Giant_303',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      ctx.castCombatTavernSpell(ctx.side, GOLD_BLESSING_ID, scale(1, self.isGolden));
    },
  },

  // 13. 时空扭曲看管者: 亡语：召唤五个1/1的骷髅。每有一个放不下的骷髅，使你的亡灵在本局对战中获得+1攻击力。
  BG34_Giant_618: {
    id: 'BG34_Giant_618',
    onDeathrattle: (ctx, self, insertIdx) => {
      const idx = insertIdx ?? Math.max(0, ctx.friendlyBoard.findIndex((m) => m.uid === self.uid));
      const count = self.isGolden ? 10 : 5;
      const atkPerOverflow = 1;
      let overflow = 0;
      for (let i = 0; i < count; i++) {
        const s = ctx.summonAt(ctx.side, SKELETON_TOKEN_ID, Math.max(0, idx) + i, false);
        if (!s) overflow++;
      }
      if (overflow > 0) {
        const bonus = overflow * atkPerOverflow;
        ctx.friendlyPlayer.persistentData.undeadArmyAtk =
          Number(ctx.friendlyPlayer.persistentData.undeadArmyAtk ?? 0) + bonus;
        ctx.emit('BUFF', `时空扭曲看管者：${overflow} 个骷髅放不下，亡灵攻击力永久 +${bonus}。`, {
          side: ctx.side,
          actorUid: self.uid,
          value: bonus,
        });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const count = self.isGolden ? 10 : 5;
      let overflow = 0;
      for (let i = 0; i < count; i++) {
        const s = ctx.summonMinionInRecruit(ctx.player, SKELETON_TOKEN_ID, false);
        if (!s) overflow++;
      }
      if (overflow > 0) {
        ctx.player.persistentData.undeadArmyAtk = Number(ctx.player.persistentData.undeadArmyAtk ?? 0) + overflow;
        ctx.log(`时空扭曲看管者：${overflow} 个骷髅放不下，亡灵攻击力永久 +${overflow}。`);
      }
    },
  },

  // 14. 时空扭曲百夫长: 在你施放一个酒馆法术后，额外获取它的一张复制。（每回合限3次。）
  BG34_PreMadeChamp_200: {
    id: 'BG34_PreMadeChamp_200',
    onCastSpell: (ctx, self, spellCardId) => {
      const used = Number(self.customData.centurionUsedThisTurn ?? 0);
      if (used >= 3) return;
      if (!ctx.catalog.spellById[spellCardId]) return;
      self.customData.centurionUsedThisTurn = used + 1;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, spellCardId);
      }
    },
    onCastSpellInCombat: (ctx, self, spellCardId) => {
      const used = Number(self.customData.centurionUsedThisTurn ?? 0);
      if (used >= 3) return;
      if (!ctx.catalog.spellById[spellCardId]) return;
      self.customData.centurionUsedThisTurn = used + 1;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: spellCardId });
      }
    },
  },

  // 15. 时空扭曲变色龙: 战斗开始时：变形成为本随从左边的随从的复制。
  BG34_Giant_042: {
    id: 'BG34_Giant_042',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      if (idx <= 0) return;
      const left = ctx.friendlyBoard[idx - 1];
      if (!left) return;
      const st = computeEffectiveStats(left, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const wasSelfGolden = self.isGolden;
      self.cardId = left.cardId;
      self.isGolden = wasSelfGolden || left.isGolden;
      if (wasSelfGolden && !left.isGolden) {
        const def = ctx.catalog.minionById[left.cardId] ?? ctx.catalog.timewarpedMinionById[left.cardId] ?? ctx.catalog.tokenById[left.cardId];
        self.baseAttack = def?.goldenAttack ?? left.baseAttack * 2;
        self.baseHealth = def?.goldenHealth ?? left.baseHealth * 2;
      } else {
        self.baseAttack = left.baseAttack;
        self.baseHealth = left.baseHealth;
      }
      self.permanentEnchantments = left.permanentEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined }));
      self.combatEnchantments = left.combatEnchantments.map((e) => ({ ...e, keywords: e.keywords ? [...e.keywords] : undefined }));
      self.magneticAttachments = left.magneticAttachments?.map((a) => ({ ...a, keywords: [...a.keywords], isMirroredCopy: true }));
      self.baseKeywords = [...left.baseKeywords];
      self.tempKeywordsUntilNextTurn = [...left.tempKeywordsUntilNextTurn];
      self.damageTakenInCombat = left.damageTakenInCombat;
      self.divineShieldBroken = left.divineShieldBroken;
      self.divineShieldLayers = left.divineShieldLayers;
      self.rebornUsed = left.rebornUsed;
      self.rebornFullHealth = left.rebornFullHealth;
      self.venomousConsumed = left.venomousConsumed;
      self.stealthBroken = left.stealthBroken;
      self.racesOverride = left.racesOverride ? [...left.racesOverride] : undefined;
      self.techLevelOverride = left.techLevelOverride;
      self.customData = { ...left.customData };
      ctx.emit('BUFF', `时空扭曲变色龙：变形成为了左侧随从 (${st.attack}/${st.health}) 的复制！`, {
        side: ctx.side,
        actorUid: self.uid,
        targetUid: left.uid,
      });
    },
  },

  // 16. 时空扭曲废铁残械: 发动（2）：发现3张磁力机械牌。
  BG37_Giant_533: {
    id: 'BG37_Giant_533',
    activateCost: 2,
    onActivate: (ctx, self) => {
      const count = scale(3, self.isGolden);
      const pool = ctx.catalog.minions.filter(
        (m) => m.races.includes('MECHANICAL') && m.mechanics.includes('MAGNETIC') && m.techLevel <= Math.max(4, ctx.player.tavernTier),
      );
      const fallback = pool.length > 0 ? pool : ctx.catalog.minions.filter((m) => m.races.includes('MECHANICAL'));
      for (let i = 0; i < count; i++) {
        const picked = sampleWithoutReplacement(ctx.rng, fallback, 3);
        const options: ChoiceOption[] = picked.map((m) => ({
          id: m.id,
          label: m.name,
          cardId: m.id,
          kind: 'MINION',
          description: m.text,
          techLevel: m.techLevel,
          attack: m.attack,
          health: m.health,
        }));
        if (options.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `时空扭曲废铁残械：发现磁力机械 (${i + 1}/${count})`,
            sourceCardId: self.cardId,
            sourceName: '时空扭曲废铁残械',
            options,
            effectKey: 'DISCOVER_MINION_RAW',
          });
        }
      }
      return true;
    },
  },

  // 17. 时空扭曲收藏家: 狂战（在 enchantments.ts）+ 进击：如果你控制着其他金色随从，获得圣盾。
  BG34_Giant_680: {
    id: 'BG34_Giant_680',
    isRally: true,
    onAttack: (ctx, self) => {
      if (ctx.friendlyBoard.some((m) => m.uid !== self.uid && m.isGolden && isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard))) {
        ctx.addCombatBuff(ctx.side, self, 0, 0, '时空扭曲收藏家', ['DIVINE_SHIELD']);
        self.divineShieldBroken = false;
      }
    },
  },

  // 18. 时空扭曲前台礼宾: 使随从获得属性值的酒馆法术消耗的铸币减少（1）枚。（recruit.ts getOfferEffectiveCost 生效）
  BG37_Giant_231: {
    id: 'BG37_Giant_231',
  },

  // 19. 时空扭曲转化者: 亡语：使你的神明获得+3/+3。（本局每弃掉一张牌都会提升！）
  BG37_Giant_528: {
    id: 'BG37_Giant_528',
    onDeathrattle: (ctx, self) => {
      const discards = Number(ctx.friendlyPlayer.persistentData.totalCardsDiscarded ?? 0);
      const amt = scale(3 + discards, self.isGolden);
      ctx.buffOldGodInCombat(ctx.side, amt, amt, '时空扭曲转化者');
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const discards = Number(ctx.player.persistentData.totalCardsDiscarded ?? 0);
      const amt = scale(3 + discards, self.isGolden);
      ctx.buffOldGod(ctx.player, amt, amt, '时空扭曲转化者');
    },
  },

  // 20. 时空扭曲投递员: 发动（2）：发现一个等级4的金色随从。
  BG37_Giant_232: {
    id: 'BG37_Giant_232',
    activateCost: 2,
    onActivate: (ctx, self) => {
      const count = scale(1, self.isGolden);
      let queued = 0;
      for (let i = 0; i < count; i++) {
        const options = buildDiscoverMinionOptions(ctx.state, ctx.catalog, 4, 3, undefined, 4);
        if (options.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: count > 1 ? `时空扭曲投递员：发现等级 4 金色随从 (${i + 1}/${count})` : '时空扭曲投递员：发现一个等级 4 金色随从',
          sourceCardId: self.cardId,
          sourceName: '时空扭曲投递员',
          options,
          effectKey: 'DISCOVER_MINION_RAW',
          effectData: { golden: true },
        });
        queued++;
      }
      return queued > 0;
    },
  },

  // 21. 时空扭曲坚忍野猪: 在你对随从使用鲜血宝石后，直到下回合，使其获得坚韧。（每回合限3次。）
  BG37_Giant_811: {
    id: 'BG37_Giant_811',
    onBloodGemApplied: (ctx, self, recipient) => {
      const used = Number(self.customData.boarResilientUsed ?? 0);
      if (used >= scale(3, self.isGolden)) return;
      self.customData.boarResilientUsed = used + 1;
      ctx.addBonusKeywordToMinion(ctx.player, recipient, 'RESILIENT', true, '时空扭曲坚忍野猪');
    },
    onBloodGemAppliedInCombat: (ctx, self, recipient) => {
      const used = Number(self.customData.boarResilientUsed ?? 0);
      if (used >= scale(3, self.isGolden)) return;
      self.customData.boarResilientUsed = used + 1;
      ctx.addCombatBuff(ctx.side, recipient, 0, 0, '时空扭曲坚忍野猪', ['RESILIENT']);
    },
  },

  // 22. 时空扭曲高效机师: 发动（3）：触发你的所有随从的回合结束效果。
  BG37_Giant_401: {
    id: 'BG37_Giant_401',
    activateCost: 3,
    onActivate: (ctx, self) => {
      const times = scale(1, self.isGolden);
      for (let t = 0; t < times; t++) {
        for (const m of [...ctx.player.board]) {
          ctx.triggerMinionEndOfTurn(ctx.player, m);
        }
      }
      return true;
    },
  },

  // 23. 时空扭曲苟拉斯之眼: 战斗开始时：获得你的神明的属性值。
  BG37_Giant_534: {
    id: 'BG37_Giant_534',
    onStartOfCombat: (ctx, self) => {
      const atk = Number(ctx.friendlyPlayer.persistentData.oldGodAtk ?? 0);
      const hp = Number(ctx.friendlyPlayer.persistentData.oldGodHp ?? 0);
      if (atk <= 0 && hp <= 0) return;
      const mult = scale(1, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, atk * mult, hp * mult, '时空扭曲苟拉斯之眼');
    },
  },

  // 24. 时空扭曲獠牙队长: 每当你花掉5枚铸币，本随从对你的所有野猪人各使用一张鲜血宝石。（还剩5枚！）
  BG37_Giant_810: {
    id: 'BG37_Giant_810',
    onGoldSpent: (ctx, self, amount) => {
      let prog = Number(self.customData.goldSpent ?? 0) + amount;
      while (prog >= 5) {
        prog -= 5;
        const cnt = scale(1, self.isGolden);
        for (const m of ctx.player.board) {
          if (hasTribe(m, 'QUILBOAR', ctx.catalog)) {
            ctx.applyBloodGem(ctx.player, m, cnt, { sourceName: '时空扭曲獠牙队长' });
          }
        }
      }
      self.customData.goldSpent = prog;
    },
  },

  // 25. 时空扭曲未来的斗士: 酒馆中战吼随从消耗的铸币减少（1）枚。（recruit.ts getOfferEffectiveCost 生效）
  BG37_Giant_402: {
    id: 'BG37_Giant_402',
  },

  // 26. 时空扭曲宝石走私商: 战吼，发动（0）：本随从对你的所有其他随从各使用2张鲜血宝石。
  BG37_Giant_812: {
    id: 'BG37_Giant_812',
    activateCost: 0,
    onBattlecry: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (const m of ctx.player.board) {
        if (m.uid === self.uid) continue;
        ctx.applyBloodGem(ctx.player, m, n, { sourceName: '时空扭曲宝石走私商' });
      }
    },
    onActivate: (ctx, self) => {
      const n = scale(2, self.isGolden);
      for (const m of ctx.player.board) {
        if (m.uid === self.uid) continue;
        ctx.applyBloodGem(ctx.player, m, n, { sourceName: '时空扭曲宝石走私商' });
      }
      return true;
    },
  },

  // 27. 时空扭曲宝石切分者: 圣盾。在一个友方随从失去圣盾后，你的鲜血宝石在本局额外+1攻击力。
  BG34_Giant_644: {
    id: 'BG34_Giant_644',
    onRecruitDivineShieldLost: (ctx, self) => {
      const g = scale(1, self.isGolden);
      ctx.player.persistentData.bloodGemBonusAtk = Number(ctx.player.persistentData.bloodGemBonusAtk ?? 0) + g;
    },
    onFriendlyDivineShieldLostInCombat: (ctx, self) => {
      const g = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk =
        Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + g;
    },
  },

  // 28. 时空扭曲食尸卡布拉: 在你触发一个亡语后，使你的随从永久获得+4/+3。
  BG34_Giant_609: {
    id: 'BG34_Giant_609',
    onDeathrattleTriggeredInRecruit: (ctx, self) => {
      const a = scale(4, self.isGolden);
      const h = scale(3, self.isGolden);
      for (const m of ctx.player.board) {
        addPermBuff(ctx, m, a, h, '时空扭曲食尸卡布拉');
      }
    },
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      if (!hasDeathrattleDef(dead.cardId, ctx.catalog)) return;
      const a = scale(4, self.isGolden);
      const h = scale(3, self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (!isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)) continue;
        ctx.addCombatBuff(ctx.side, m, a, h, '时空扭曲食尸卡布拉', undefined, true);
        if (m.originUid) {
          ctx.addPermanentDelta(ctx.side, {
            originUid: m.originUid,
            addAttack: a,
            addHealth: h,
            sourceName: '时空扭曲食尸卡布拉',
          });
        }
      }
    },
  },

  // 29. 时空扭曲戈德林: 亡语：施放戈德林的祝福，触发两次。
  BG34_Giant_362: {
    id: 'BG34_Giant_362',
    onDeathrattle: (ctx, self) => {
      ctx.castCombatTavernSpell(ctx.side, GOLD_BLESSING_ID, scale(2, self.isGolden));
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, GOLD_BLESSING_ID, undefined, true);
      }
    },
  },

  // 30. 时空扭曲魔巫: 战斗开始时：使本随从右边的亡灵获得复生和“复生时具有所有生命值和附加效果”。
  BG34_Giant_342: {
    id: 'BG34_Giant_342',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      if (idx < 0) return;
      const targets = self.isGolden
        ? [ctx.friendlyBoard[idx - 1], ctx.friendlyBoard[idx + 1]]
        : [ctx.friendlyBoard[idx + 1]];
      for (const target of targets) {
        if (!target || !hasTribe(target, 'UNDEAD', ctx.catalog)) continue;
        ctx.addCombatBuff(ctx.side, target, 0, 0, '时空扭曲魔巫', ['REBORN']);
        target.rebornUsed = false;
        target.rebornFullHealth = true;
      }
    },
  },

  // 31. 时空扭曲强光护卫: 圣盾。在一个友方圣盾防止伤害后，获得与伤害等量的攻击力。
  BG37_176: {
    id: 'BG37_176',
    onFriendlyDivineShieldPrevented: (ctx, self, damagePrevented) => {
      if (damagePrevented <= 0) return;
      ctx.addCombatBuff(ctx.side, self, scale(damagePrevented, self.isGolden), 0, '时空扭曲强光护卫');
    },
  },

  // 32. 时空扭曲陆行鸟: 战斗开始时：触发所有友方亡语。
  BG34_Giant_370: {
    id: 'BG34_Giant_370',
    onStartOfCombat: (ctx, self) => {
      const times = scale(1, self.isGolden) * getDeathrattleMultiplier(ctx.friendlyBoard);
      for (let t = 0; t < times; t++) {
        for (const m of [...ctx.friendlyBoard]) {
          if (m.uid === self.uid) continue;
          const idx = ctx.friendlyBoard.indexOf(m);
          if (idx >= 0 && ctx.hasDeathrattle(m)) {
            ctx.triggerDeathrattles(ctx.side, m, idx + 1, 1);
          }
        }
      }
      ctx.emit('BUFF', `时空扭曲陆行鸟：触发了所有友方亡语！`, { side: ctx.side, actorUid: self.uid });
    },
  },

  // 33. 时空扭曲哈霍兰: 每当你使用一张亡语或进击随从牌，触发其亡语效果。
  BG37_Giant_500: {
    id: 'BG37_Giant_500',
    onAnyMinionPlayed: (ctx, self, played) => {
      const sc = _twMajorAllScriptsRef[played.cardId];
      if (!sc?.onOutOfCombatDeathrattle) return;
      const reps = scale(1, self.isGolden) * getDeathrattleMultiplier(ctx.player.board);
      for (let i = 0; i < reps; i++) {
        sc.onOutOfCombatDeathrattle(ctx, played);
        ctx.player.persistentData.totalDeathrattlesTriggered =
          Number(ctx.player.persistentData.totalDeathrattlesTriggered ?? 0) + 1;
        for (const ally of ctx.player.board.slice()) {
          _twMajorAllScriptsRef[ally.cardId]?.onDeathrattleTriggeredInRecruit?.(ctx, ally, played);
        }
      }
    },
  },

  // 34. 时空扭曲不朽者: 战斗开始时：获得相邻随从的属性值。
  BG34_Giant_597: {
    id: 'BG34_Giant_597',
    onStartOfCombat: (ctx, self) => {
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      if (idx === -1) return;
      const mult = scale(1, self.isGolden);
      for (const adj of [ctx.friendlyBoard[idx - 1], ctx.friendlyBoard[idx + 1]]) {
        if (!adj) continue;
        const st = computeEffectiveStats(adj, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        ctx.addCombatBuff(ctx.side, self, st.attack * mult, st.maxHealth * mult, '时空扭曲不朽者');
      }
    },
  },

  // 35. 时空扭曲小鬼渗透者: 在你花掉7枚铸币后，使酒馆中的随从在本局对战中获得+4/+4。（还剩7枚！）
  BG34_PreMadeChamp_013: {
    id: 'BG34_PreMadeChamp_013',
    onGoldSpent: (ctx, self, amount) => {
      let prog = Number(self.customData.goldSpent ?? 0) + amount;
      while (prog >= 7) {
        prog -= 7;
        const v = scale(4, self.isGolden);
        buffTavernPermanent(ctx.player, v, v);
        ctx.log(`时空扭曲小鬼渗透者：酒馆随从永久获得 +${v}/+${v}！`);
      }
      self.customData.goldSpent = prog;
    },
  },

  // 36. 时空扭曲解译者: 每当你使用或磁力吸附一个机械时，使你的机械获得+6/+6。
  BG34_Giant_120: {
    id: 'BG34_Giant_120',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'MECHANICAL', ctx.catalog)) return;
      const v = scale(6, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'MECHANICAL', ctx.catalog)) addPermBuff(ctx, m, v, v, '时空扭曲解译者');
      }
    },
    onMagneticAttached: (ctx, self) => {
      const v = scale(6, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'MECHANICAL', ctx.catalog)) addPermBuff(ctx, m, v, v, '时空扭曲解译者');
      }
    },
  },

  // 37. 时空扭曲丛林狮王: 潜行。在你召唤一只野兽后，使其获得+4/+4。在你施放一个法术后提升。
  BG34_PreMadeChamp_004: {
    id: 'BG34_PreMadeChamp_004',
    onCastSpell: (_ctx, self) => {
      self.customData.lionExtra = Number(self.customData.lionExtra ?? 0) + 1;
    },
    onCastSpellInCombat: (ctx, self) => {
      self.customData.lionExtra = Number(self.customData.lionExtra ?? 0) + 1;
      if (self.originUid) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '时空扭曲丛林狮王',
          customDataDelta: { lionExtra: 1 },
        });
      }
    },
    onFriendlySummonedInRecruit: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'BEAST', ctx.catalog)) return;
      const v = scale(4 + Number(self.customData.lionExtra ?? 0), self.isGolden);
      addPermBuff(ctx, summoned, v, v, '时空扭曲丛林狮王');
    },
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (!hasTribe(summoned, 'BEAST', ctx.catalog)) return;
      const v = scale(4 + Number(self.customData.lionExtra ?? 0), self.isGolden);
      ctx.addCombatBuff(ctx.side, summoned, v, v, '时空扭曲丛林狮王');
    },
  },

  // 38. 时空扭曲克熙尔: 发动（0）：弃掉你的所有手牌。每弃掉一张，使你的随从获得+3/+3。
  BG37_Giant_526: {
    id: 'BG37_Giant_526',
    activateCost: 0,
    onActivate: (ctx, self) => {
      if (ctx.player.hand.length === 0) return false;
      const uids = ctx.player.hand.map((h) => h.uid);
      let dropped = 0;
      for (const uid of uids) dropped += ctx.discardHandCard(ctx.player, uid);
      const v = scale(3, self.isGolden) * dropped;
      buffAllFriendly(ctx, ctx.player, v, v, '时空扭曲克熙尔');
      return true;
    },
  },

  // 39. 时空扭曲基尔加丹: 每当酒馆刷新，酒馆额外提供两个具有+11/+11的恶魔。（每回合都会升级！）
  BG34_Giant_313: {
    id: 'BG34_Giant_313',
    onStartOfTurn: (_ctx, self) => {
      self.customData.kiljaedenBonus = Number(self.customData.kiljaedenBonus ?? 0) + 1;
    },
    onRefresh: (ctx, self) => {
      const bonus = (11 + Number(self.customData.kiljaedenBonus ?? 0) * 2) * scale(1, self.isGolden);
      const demons = ctx.catalog.minions.filter((m) => m.races.includes('DEMON') && m.techLevel <= Math.max(4, ctx.player.tavernTier));
      for (let i = 0; i < 2; i++) {
        const d = pickRandom(ctx.rng, demons);
        if (!d) continue;
        const m = ctx.createMinion(d.id);
        m.permanentEnchantments.push({
          id: ctx.nextUid('enc'),
          sourceName: '时空扭曲基尔加丹',
          attack: bonus,
          health: bonus,
        });
        ctx.player.shop.push({
          uid: ctx.nextUid('so'),
          kind: 'MINION',
          cardId: d.id,
          minion: m,
          cost: 3,
          frozen: false,
        });
      }
    },
  },

  // 40. 时空扭曲小野猪: 复生。亡语：本随从对你的所有野猪人各使用3张鲜血宝石。
  BG34_Giant_608: {
    id: 'BG34_Giant_608',
    onDeathrattle: (ctx, self) => {
      const n = scale(3, self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard) && hasTribe(m, 'QUILBOAR', ctx.catalog)) {
          ctx.applyBloodGemInCombat(ctx.side, m, n, { sourceName: '时空扭曲小野猪' });
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(3, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'QUILBOAR', ctx.catalog)) {
          ctx.applyBloodGem(ctx.player, m, n, { sourceName: '时空扭曲小野猪' });
        }
      }
    },
  },

  // 41. 时空扭曲失落之城掠夺者: 刷新钩子（recruit.ts rollShopOffers 中把 T1/T2 随从改为悬赏令）
  BG37_Giant_233: {
    id: 'BG37_Giant_233',
  },

  // 42. 时空扭曲机鱼圣者: 圣盾。在另一个友方随从失去圣盾后，获得圣盾。
  BG37_181: {
    id: 'BG37_181',
    onFriendlyDivineShieldLostInCombat: (ctx, self, victim) => {
      if (victim.uid === self.uid || !isAlive(self, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)) return;
      self.divineShieldBroken = false;
      self.divineShieldLayers = Math.max(1, self.divineShieldLayers ?? 1);
      ctx.emit('BUFF', '时空扭曲机鱼圣者：重新获得了圣盾！', { side: ctx.side, actorUid: self.uid });
    },
  },

  // 43. 时空扭曲镜像法师: 发动（0）：获取一个随机友方随从的一张原始版复制（时空扭曲随从除外）。
  BG37_Giant_826: {
    id: 'BG37_Giant_826',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const eligible = ctx.player.board.filter((m) => !!ctx.catalog.minionById[m.cardId]);
      if (eligible.length === 0) return false;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picked = pickRandom(ctx.rng, eligible);
        if (picked) ctx.addMinionToHand(ctx.player, picked.cardId, false);
      }
      return true;
    },
  },

  // 44. 时空扭曲熔融岩石: 在你使用一张元素牌后，获得+1/+1并提升此效果。
  BG34_Giant_006: {
    id: 'BG34_Giant_006',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'ELEMENTAL', ctx.catalog)) return;
      const cur = 1 + Number(self.customData.rockExtra ?? 0);
      const gain = scale(cur, self.isGolden);
      addPermBuff(ctx, self, gain, gain, '时空扭曲熔融岩石');
      self.customData.rockExtra = Number(self.customData.rockExtra ?? 0) + 1;
    },
  },

  // 45. 时空扭曲摇滚堕落者: 坚韧。发动（1）：使另一个恶魔获得+30生命值和坚韧。
  BG37_Giant_502: {
    id: 'BG37_Giant_502',
    activateCost: 1,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const target =
        (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'DEMON', ctx.catalog));
      if (!target || !hasTribe(target, 'DEMON', ctx.catalog)) return false;
      addPermBuff(ctx, target, 0, scale(30, self.isGolden), '时空扭曲摇滚堕落者', ['RESILIENT']);
      return true;
    },
  },

  // 46. 时空扭曲越时坐骑: 战吼，亡语，进击：获取一张巨龙风暴。
  BG37_Giant_400: {
    id: 'BG37_Giant_400',
    isRally: true,
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, DRAGON_STORM_ID);
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: DRAGON_STORM_ID });
    },
    onAttack: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: DRAGON_STORM_ID });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, DRAGON_STORM_ID);
    },
  },

  // 47. 时空扭曲合唱鱼人: 战斗开始时：使相邻的鱼人获得你手牌中所有随从牌的属性值。
  BG34_Giant_321: {
    id: 'BG34_Giant_321',
    onStartOfCombat: (ctx, self) => {
      const hand = ctx.getPlayerHand(ctx.side);
      let totalAtk = 0;
      let totalHp = 0;
      for (const h of hand) {
        if (h.kind === 'MINION' && h.minion) {
          const st = computeEffectiveStats(h.minion, ctx.friendlyPlayer, ctx.friendlyBoard, false, ctx.catalog);
          totalAtk += st.attack;
          totalHp += st.maxHealth;
        }
      }
      if (totalAtk === 0 && totalHp === 0) return;
      const idx = ctx.friendlyBoard.findIndex((m) => m.uid === self.uid);
      const mult = scale(1, self.isGolden);
      for (const adj of [ctx.friendlyBoard[idx - 1], ctx.friendlyBoard[idx + 1]]) {
        if (adj && hasTribe(adj, 'MURLOC', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, adj, totalAtk * mult, totalHp * mult, '时空扭曲合唱鱼人');
        }
      }
    },
  },

  // 48. 时空扭曲小瞎眼: 在你的回合结束时，触发所有友方战吼。
  BG34_Giant_318: {
    id: 'BG34_Giant_318',
    onEndOfTurn: (ctx, self) => {
      const times = scale(1, self.isGolden) * getBattlecryMultiplier(ctx.player.board, ctx.player);
      for (let t = 0; t < times; t++) {
        for (const m of [...ctx.player.board]) {
          const sc = _twMajorAllScriptsRef[m.cardId];
          if (sc?.onBattlecry) {
            sc.onBattlecry(ctx, m, undefined);
            ctx.player.turnCounters.battlecriesTriggered += 1;
            ctx.player.persistentData.totalBattlecriesTriggered =
              Number(ctx.player.persistentData.totalBattlecriesTriggered ?? 0) + 1;
          }
        }
      }
    },
  },

  // 49. 时空扭曲奔波尔霸: 在你的回合结束时，获得+2/+2。（本局每触发一个战吼都会提升！）
  BG34_Giant_206: {
    id: 'BG34_Giant_206',
    onEndOfTurn: (ctx, self) => {
      const bcCount = Number(ctx.player.persistentData.totalBattlecriesTriggered ?? 0);
      const gain = scale(2 + bcCount, self.isGolden);
      addPermBuff(ctx, self, gain, gain, '时空扭曲奔波尔霸');
    },
  },

  // 50. 时空扭曲姆诺兹多: 发动（0）：发现一张来自大型时空扭曲的消耗为（2）的卡牌。
  BG37_Giant_893: {
    id: 'BG37_Giant_893',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const pool = ctx.catalog.timewarpedMajor.filter(
        (c) => c.cost === 2 && isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, Boolean(ctx.player.secondHeroPowerId)),
      );
      const count = scale(1, self.isGolden);
      let queued = 0;
      for (let k = 0; k < count; k++) {
        const picked = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picked.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'TIMEWARP_DISCOVER',
          title: count > 1 ? `时空扭曲姆诺兹多：发现 2 费大型时空扭曲牌 (${k + 1}/${count})` : '时空扭曲姆诺兹多：发现一张 2 费大型时空扭曲牌',
          sourceCardId: self.cardId,
          sourceName: '时空扭曲姆诺兹多',
          options: picked.map((c, i) => ({
            id: `mnoz_${k}_${i}`,
            label: c.name,
            cardId: c.id,
            kind: c.kind === 'MINION' ? 'MINION' : 'SPELL',
            description: c.text,
            techLevel: c.techLevel,
            attack: c.attack,
            health: c.health,
            cost: c.cost,
          })),
          effectKey: 'TW_DISCOVER_CARD',
        });
        queued++;
      }
      return queued > 0;
    },
  },

  // 51. 时空扭曲秘法师: 在你出售3个鱼人后，在本局对战中，你的酒馆法术使随从额外获得+2/+1。（还剩3个！）
  BG34_Giant_320: {
    id: 'BG34_Giant_320',
    onAnyMinionSold: (ctx, self, sold) => {
      if (!hasTribe(sold, 'MURLOC', ctx.catalog)) return;
      let prog = Number(self.customData.murlocsSold ?? 0) + 1;
      while (prog >= 3) {
        prog -= 3;
        addSpellStatBonus(ctx.player, scale(2, self.isGolden), scale(1, self.isGolden));
      }
      self.customData.murlocsSold = prog;
    },
  },

  // 52. 时空扭曲米斯拉克斯: 战斗开始时：获得不同类型的3个友方随从的属性值。
  BG34_Giant_684: {
    id: 'BG34_Giant_684',
    onStartOfCombat: (ctx, self) => {
      const candidates = getRandomFriendlyOfEachTribe(
        ctx.friendlyBoard.filter((m) => m.uid !== self.uid && m.cardId !== 'BG34_Giant_684' && isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)),
        ctx.catalog,
      );
      const picked = sampleWithoutReplacement(ctx.rng, candidates, 3);
      const mult = scale(1, self.isGolden);
      for (const t of picked) {
        const st = computeEffectiveStats(t, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
        ctx.addCombatBuff(ctx.side, self, st.attack * mult, st.maxHealth * mult, '时空扭曲米斯拉克斯');
      }
    },
  },

  // 53. 时空扭曲娜拉: 回合结束时，使每个类型的各一个友方随从获得+3/+3。（本回合每施放一个酒馆法术都会提升！）
  BG34_Giant_205: {
    id: 'BG34_Giant_205',
    onEndOfTurn: (ctx, self) => {
      const spells = ctx.player.turnCounters.spellsCast;
      const gain = scale(3 + spells, self.isGolden);
      for (const m of getRandomFriendlyOfEachTribe(ctx.player.board, ctx.catalog)) {
        addPermBuff(ctx, m, gain, gain, '时空扭曲娜拉');
      }
    },
  },

  // 54. 时空扭曲虚空构造体: 发动（1）：酒馆中的随从属性值翻倍。
  BG37_Giant_831: {
    id: 'BG37_Giant_831',
    activateCost: 1,
    onActivate: (ctx, self) => {
      const mult = self.isGolden ? 3 : 2;
      for (const offer of ctx.player.shop) {
        if (offer.kind === 'MINION' && offer.minion) {
          const st = computeEffectiveStats(offer.minion, ctx.player, [], false, ctx.catalog);
          addPermBuff(ctx, offer.minion, st.attack * (mult - 1), st.maxHealth * (mult - 1), '时空扭曲虚空构造体');
        }
      }
      return true;
    },
  },

  // 55. 时空扭曲梦魇: 亡语：使一个不同的友方亡灵获得“亡语：召唤一个时空扭曲梦魇”。
  BG37_Giant_822: {
    id: 'BG37_Giant_822',
    onDeathrattle: (ctx, self) => {
      const others = ctx.friendlyBoard.filter(
        (m) => m.uid !== self.uid && isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard) && hasTribe(m, 'UNDEAD', ctx.catalog),
      );
      const t = pickRandom(ctx.rng, others);
      if (t) {
        if (self.isGolden) {
          t.customData.nightmareGoldenStacks = Number(t.customData.nightmareGoldenStacks ?? 0) + 1;
        } else {
          t.customData.nightmareStacks = Number(t.customData.nightmareStacks ?? 0) + 1;
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const others = ctx.player.board.filter((m) => m.uid !== self.uid && hasTribe(m, 'UNDEAD', ctx.catalog));
      const t = pickRandom(ctx.rng, others);
      if (t) {
        if (self.isGolden) {
          t.customData.nightmareGoldenStacks = Number(t.customData.nightmareGoldenStacks ?? 0) + 1;
        } else {
          t.customData.nightmareStacks = Number(t.customData.nightmareStacks ?? 0) + 1;
        }
      }
    },
  },

  // 56. 时空扭曲诺米: 在你使用一张元素牌后，使酒馆中的随从在本局对战中获得+6/+6。
  BG34_Giant_032: {
    id: 'BG34_Giant_032',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'ELEMENTAL', ctx.catalog)) return;
      const v = scale(6, self.isGolden);
      buffTavernPermanent(ctx.player, v, v);
    },
  },

  // 57. 时空扭曲大恶魔: 在你购买一张牌后，使你的恶魔获得+5/+5。
  BG34_PreMadeChamp_011: {
    id: 'BG34_PreMadeChamp_011',
    onAnyMinionBought: (ctx, self) => {
      const v = scale(5, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'DEMON', ctx.catalog)) addPermBuff(ctx, m, v, v, '时空扭曲大恶魔');
      }
    },
  },

  // 58. 时空扭曲鱼人画家: 在你的回合结束时，使你的随从获得+1/+1。在你使用一张等级3或以下的牌后提升此效果。
  BG34_Giant_319: {
    id: 'BG34_Giant_319',
    onAnyCardPlayed: (_ctx, self, _card, techLevel) => {
      if (techLevel <= 3) self.customData.painterExtra = Number(self.customData.painterExtra ?? 0) + 1;
    },
    onEndOfTurn: (ctx, self) => {
      const v = scale(1 + Number(self.customData.painterExtra ?? 0), self.isGolden);
      buffAllFriendly(ctx, ctx.player, v, v, '时空扭曲鱼人画家');
    },
  },

  // 59. 时空扭曲佩吉: 每当一张卡牌被置入你的手牌，使你的海盗获得+2/+3。
  BG34_Giant_327: {
    id: 'BG34_Giant_327',
    onCardAddedToHand: (ctx, self) => {
      const a = scale(2, self.isGolden);
      const h = scale(3, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'PIRATE', ctx.catalog)) addPermBuff(ctx, m, a, h, '时空扭曲佩吉');
      }
    },
    onCardAddedToHandInCombat: (ctx, self) => {
      const a = scale(2, self.isGolden);
      const h = scale(3, self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (hasTribe(m, 'PIRATE', ctx.catalog)) ctx.addCombatBuff(ctx.side, m, a, h, '时空扭曲佩吉');
      }
    },
  },

  // 60. 时空扭曲混编战团: 亡语：使每个类型的各一个友方随从永久获得+2/+2。使用无类型随从后提升。
  BG37_Giant_894: {
    id: 'BG37_Giant_894',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (getMinionRaces(played, ctx.catalog).length === 0) {
        self.customData.amalgamExtra = Number(self.customData.amalgamExtra ?? 0) + 1;
      }
    },
    onDeathrattle: (ctx, self) => {
      const v = scale(2 + Number(self.customData.amalgamExtra ?? 0), self.isGolden);
      const picks = getRandomFriendlyOfEachTribe(
        ctx.friendlyBoard.filter((m) => isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)),
        ctx.catalog,
      );
      for (const m of picks) {
        ctx.addCombatBuff(ctx.side, m, v, v, '时空扭曲混编战团');
        if (m.originUid) {
          ctx.addPermanentDelta(ctx.side, {
            originUid: m.originUid,
            addAttack: v,
            addHealth: v,
            sourceName: '时空扭曲混编战团',
          });
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const v = scale(2 + Number(self.customData.amalgamExtra ?? 0), self.isGolden);
      for (const m of getRandomFriendlyOfEachTribe(ctx.player.board, ctx.catalog)) {
        addPermBuff(ctx, m, v, v, '时空扭曲混编战团');
      }
    },
  },

  // 61. 时空扭曲掠夺者: 亡语：你的铸币上限提高2枚。
  BG34_PreMadeChamp_067: {
    id: 'BG34_PreMadeChamp_067',
    onDeathrattle: (ctx, self) => {
      ctx.friendlyPlayer.persistentData.combatBonusMaxGold =
        Number(ctx.friendlyPlayer.persistentData.combatBonusMaxGold ?? 0) + scale(2, self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.player.bonusMaxGold += scale(2, self.isGolden);
    },
  },

  // 62. 时空扭曲诗心龙: 圣盾。你的所有龙均可永久保留战斗阶段获得的额外关键词和属性值。（combat.ts 保留逻辑）
  BG34_Giant_314: {
    id: 'BG34_Giant_314',
  },

  // 63. 时空扭曲彩鳞龙: 在你的回合结束时，施放艾泽里特强化，触发两次。
  BG34_PreMadeChamp_022: {
    id: 'BG34_PreMadeChamp_022',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, AZERITE_EMP_ID, undefined, true);
      }
    },
  },

  // 64. 时空扭曲劫掠者: 在你使用一张等级4或以上的牌后，使你的海盗获得+5/+4。
  BG34_PreMadeChamp_065: {
    id: 'BG34_PreMadeChamp_065',
    onAnyCardPlayed: (ctx, self, _card, techLevel) => {
      if (techLevel < 4) return;
      const a = scale(5, self.isGolden);
      const h = scale(4, self.isGolden);
      for (const m of ctx.player.board) {
        if (hasTribe(m, 'PIRATE', ctx.catalog)) addPermBuff(ctx, m, a, h, '时空扭曲劫掠者');
      }
    },
  },

  // 65. 时空扭曲复制者: 亡语：弃掉你最右边的2张牌以召唤一个时空扭曲复制者。
  BG37_515: {
    id: 'BG37_515',
    onDeathrattle: (ctx, self, insertIdx) => {
      const hand = ctx.getPlayerHand(ctx.side);
      if (hand.length < 2) return;
      const idx = insertIdx ?? Math.max(0, ctx.friendlyBoard.findIndex((m) => m.uid === self.uid));
      hand.splice(hand.length - 2, 2);
      ctx.summonAt(ctx.side, 'BG37_515', Math.max(0, idx), self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      if (ctx.player.hand.length < 2) return;
      const rightTwo = ctx.player.hand.slice(-2).map((h) => h.uid);
      for (const uid of rightTwo) {
        ctx.discardHandCard(ctx.player, uid, false);
      }
      ctx.summonMinionInRecruit(ctx.player, 'BG37_515', self.isGolden);
    },
  },

  // 66. 时空扭曲刃豹: 每当一个友方亡语随从死亡，在本局对战中，你的酒馆法术使随从额外获得+2攻击力。
  BG37_Giant_823: {
    id: 'BG37_Giant_823',
    onFriendlyMinionDiedInRecruit: (ctx, self, dead) => {
      if (!hasDeathrattleDef(dead.cardId, ctx.catalog)) return;
      ctx.player.persistentData.spellBonusAtk =
        Number(ctx.player.persistentData.spellBonusAtk ?? 0) + scale(2, self.isGolden);
    },
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      if (!hasDeathrattleDef(dead.cardId, ctx.catalog)) return;
      ctx.friendlyPlayer.persistentData.spellBonusAtk =
        Number(ctx.friendlyPlayer.persistentData.spellBonusAtk ?? 0) + scale(2, self.isGolden);
    },
  },

  // 67. 时空扭曲圣洁庇护机: 在你的回合结束时，施放圣洁庇护。每有一个友方圣盾随从，重复一次。
  BG37_Giant_171: {
    id: 'BG37_Giant_171',
    onEndOfTurn: (ctx, self) => {
      const dsCount = ctx.player.board.filter((m) => hasKeyword(m, 'DIVINE_SHIELD')).length;
      const repeats = (1 + dsCount) * scale(1, self.isGolden);
      for (let i = 0; i < repeats; i++) {
        ctx.castSpellEffect(ctx.player, HOLY_SANCTUARY_ID, undefined, true);
      }
    },
  },

  // 68. 时空扭曲侦查员: 当你出售本随从时，随机获取1张等级7的随从牌。（每回合都会提升！）
  BG34_Giant_333: {
    id: 'BG34_Giant_333',
    onStartOfTurn: (_ctx, self) => {
      self.customData.scoutCount = Number(self.customData.scoutCount ?? 1) + 1;
    },
    onSell: (ctx, self) => {
      const count = scale(Number(self.customData.scoutCount ?? 1), self.isGolden);
      const pool = ctx.catalog.tier7Minions.filter(
        (m) => m.races.length === 0 || m.races.includes('ALL') || m.races.some((r) => ctx.state.activeTribes.includes(r)),
      );
      for (let i = 0; i < count; i++) {
        const picked = pickRandom(ctx.rng, pool.length > 0 ? pool : ctx.catalog.tier7Minions);
        if (picked) ctx.addMinionToHand(ctx.player, picked.id, false, { checkTriple: true });
      }
    },
  },

  // 69. 时空扭曲海玻璃: 进击：本随从的属性值翻倍。（每场战斗限2次。）
  BG34_Giant_110: {
    id: 'BG34_Giant_110',
    isRally: true,
    onAttack: (ctx, self) => {
      const used = Number(self.customData.seaGlassTriggers ?? 0);
      if (used >= 2) return;
      self.customData.seaGlassTriggers = used + 1;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 2 : 1;
      ctx.addCombatBuff(ctx.side, self, st.attack * mult, st.maxHealth * mult, '时空扭曲海玻璃');
    },
  },

  // 70. 时空扭曲中士: 亡语：使你的其他随从获得+3生命值。（在本随从获得攻击力后永久提升！）
  BG37_Giant_820: {
    id: 'BG37_Giant_820',
    onAfterStatGain: (_ctx, self, target, atk) => {
      if (target.uid === self.uid && atk > 0) {
        self.customData.sergeantBonus = Number(self.customData.sergeantBonus ?? 0) + atk;
      }
    },
    onDeathrattle: (ctx, self) => {
      const bonus = scale(3 + Number(self.customData.sergeantBonus ?? 0), self.isGolden);
      for (const m of ctx.friendlyBoard) {
        if (m.uid !== self.uid && isAlive(m, ctx.catalog, ctx.friendlyPlayer, ctx.friendlyBoard)) {
          ctx.addCombatBuff(ctx.side, m, 0, bonus, '时空扭曲中士');
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const bonus = scale(3 + Number(self.customData.sergeantBonus ?? 0), self.isGolden);
      for (const m of ctx.player.board) {
        if (m.uid !== self.uid) addPermBuff(ctx, m, 0, bonus, '时空扭曲中士');
      }
    },
  },

  // 71. 时空扭曲破坏魔: 每当一个随从被吞食，本随从获得其属性值。
  BG34_Giant_311: {
    id: 'BG34_Giant_311',
    onAnyMinionConsumed: (ctx, self, atk, hp) => {
      const mult = scale(1, self.isGolden);
      addPermBuff(ctx, self, atk * mult, hp * mult, '时空扭曲破坏魔');
    },
  },

  // 72. 时空扭曲投喂手: 战吼：使另一个鱼人变为金色（支持友方或酒馆中的非金色鱼人）。
  BG37_Giant_801: {
    id: 'BG37_Giant_801',
    needsTarget: 'any_other_non_golden_murloc',
    onBattlecry: (ctx, self, targetUid) => {
      const count = scale(1, self.isGolden);
      const gildOne = (preferredUid?: string) => {
        const shopMatch = preferredUid
          ? ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion?.uid === preferredUid)?.minion
          : null;
        const boardMatch = preferredUid && preferredUid !== self.uid ? findMinionByUid(ctx.player, preferredUid) : null;
        const target =
          (boardMatch && !boardMatch.isGolden && hasTribe(boardMatch, 'MURLOC', ctx.catalog) ? boardMatch : null) ??
          (shopMatch && !shopMatch.isGolden && hasTribe(shopMatch, 'MURLOC', ctx.catalog) ? shopMatch : null) ??
          ctx.player.board.find((m) => m.uid !== self.uid && hasTribe(m, 'MURLOC', ctx.catalog) && !m.isGolden) ??
          ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden && hasTribe(o.minion, 'MURLOC', ctx.catalog))?.minion;
        if (!target || target.isGolden || !hasTribe(target, 'MURLOC', ctx.catalog)) return;
        const def =
          ctx.catalog.minionById[target.cardId] ??
          ctx.catalog.timewarpedMinionById[target.cardId] ??
          ctx.catalog.tier7ById[target.cardId];
        target.isGolden = true;
        if (def) {
          target.baseAttack = def.goldenAttack ?? (def.attack ?? target.baseAttack) * 2;
          target.baseHealth = def.goldenHealth ?? (def.health ?? target.baseHealth) * 2;
        } else {
          target.baseAttack *= 2;
          target.baseHealth *= 2;
        }
        target.customData.activatedThisTurn = false;
        const inShop = ctx.player.shop.some((o) => o.kind === 'MINION' && o.minion?.uid === target.uid);
        if (inShop && target.cardId !== 'BG32_236') {
          target.grantsTripleReward = true;
        }
        ctx.log(`时空扭曲投喂手：将${inShop ? '酒馆中的 ' : ''}${def?.name ?? '鱼人'} 变为金色！`);
      };
      for (let i = 0; i < count; i++) {
        gildOne(i === 0 ? targetUid : undefined);
      }
    },
  },

  // 73. 时空扭曲恩佐斯的子嗣: 亡语：使你的神明获得本随从的最大攻击力。
  BG37_Giant_531: {
    id: 'BG37_Giant_531',
    onDeathrattle: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      ctx.buffOldGodInCombat(ctx.side, scale(st.attack, self.isGolden), 0, '时空扭曲恩佐斯的子嗣');
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      ctx.buffOldGod(ctx.player, scale(st.attack, self.isGolden), 0, '时空扭曲恩佐斯的子嗣');
    },
  },

  // 74. 时空扭曲惊涛鱼人: 在你使用一张鱼人牌后，使你手牌中和场上的随从获得+3/+2。
  BG34_PreMadeChamp_049: {
    id: 'BG34_PreMadeChamp_049',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'MURLOC', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(2, self.isGolden);
      buffAllFriendly(ctx, ctx.player, a, h, '时空扭曲惊涛鱼人');
      for (const hc of ctx.player.hand) {
        if (hc.kind === 'MINION' && hc.minion) {
          addPermBuff(ctx, hc.minion, a, h, '时空扭曲惊涛鱼人');
        }
      }
    },
  },

  // 75. 时空扭曲雷云元素: 亡语，复仇（3）：获取一张酒馆旋风。
  BG34_PreMadeChamp_031: {
    id: 'BG34_PreMadeChamp_031',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: TAVERN_TEMPEST_ID });
      }
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: TAVERN_TEMPEST_ID });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, TAVERN_TEMPEST_ID, false);
      }
    },
  },

  // 76. 时空扭曲基材元素: 圣盾。在你的回合结束时，获取一张寒热骤变。
  BG34_PreMadeChamp_032: {
    id: 'BG34_PreMadeChamp_032',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, TEMPERATURE_SHIFT_ID);
      }
    },
  },

  // 77. 时空扭曲召唤师: 塑造法术：选择一个随从，将酒馆中的所有随从变形成为原有等级的所选类型的随从。
  BG34_Giant_324: {
    id: 'BG34_Giant_324',
    onStartOfTurn: (ctx) => {
      ctx.addSpellToHand(
        ctx.player,
        'BG34_Giant_324t',
        {
          nameOverride: '时空召唤（塑造法术）',
          textOverride: '选择一个随从，将酒馆中的所有随从变形成为原有等级的所选类型的随从。',
        },
        { allowOverflow: true },
      );
    },
    onSelfPlayed: (ctx) => {
      ctx.addSpellToHand(
        ctx.player,
        'BG34_Giant_324t',
        {
          nameOverride: '时空召唤（塑造法术）',
          textOverride: '选择一个随从，将酒馆中的所有随从变形成为原有等级的所选类型的随从。',
        },
        { allowOverflow: true },
      );
    },
  },

  // 78. 时空扭曲甜食狂: 战吼，亡语：获取一张腐蚀的铸币。
  BG37_Giant_535: {
    id: 'BG37_Giant_535',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, CORRUPTED_COIN_ID);
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: CORRUPTED_COIN_ID });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, CORRUPTED_COIN_ID);
    },
  },

  // 79. 时空扭曲塔穆佐: 在战斗中，在你召唤一个随从后，使其属性值翻倍。
  BG34_Giant_595: {
    id: 'BG34_Giant_595',
    onFriendlySummonedInCombat: (ctx, self, summoned) => {
      if (summoned.uid === self.uid) return;
      const st = computeEffectiveStats(summoned, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const mult = self.isGolden ? 2 : 1;
      ctx.addCombatBuff(ctx.side, summoned, st.attack * mult, st.maxHealth * mult, '时空扭曲塔穆佐');
    },
  },

  // 80. 时空扭曲恐惧卫士: 在你施放一个酒馆法术后，在你的下一次刷新中添加2个恶魔饲料。
  BG37_Giant_503: {
    id: 'BG37_Giant_503',
    onCastSpell: (ctx, self) => {
      const count = scale(2, self.isGolden);
      queueDemonFeeds(ctx.player, 1, count);
      ctx.log(`时空扭曲恐惧卫士：下一次刷新添加 ${count} 个恶魔饲料`);
      void DEMON_CHOW_ID;
    },
    onCastSpellInCombat: (ctx, self) => {
      const count = scale(2, self.isGolden);
      queueDemonFeeds(ctx.friendlyPlayer, 1, count);
    },
  },

  // 81. 时空扭曲雷霆骑士: 战吼，亡语：获取一张号令元素。
  BG37_Giant_830: {
    id: 'BG37_Giant_830',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, COMMAND_ELEMENTAL_ID);
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: COMMAND_ELEMENTAL_ID });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, COMMAND_ELEMENTAL_ID);
    },
  },

  // 82. 时空扭曲提克特斯: 发动（3）：发现一个等级3的暗月奖品。
  BG37_Giant_897: {
    id: 'BG37_Giant_897',
    activateCost: 3,
    onActivate: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        enqueueDarkmoonPrizeT3Choice(ctx);
      }
      return true;
    },
  },

  // 83. 时空扭曲海浪剃刀号: 亡语：召唤并获取4个随机海盗。
  BG34_Giant_328: {
    id: 'BG34_Giant_328',
    onDeathrattle: (ctx, self, insertIdx) => {
      const idx = insertIdx ?? Math.max(0, ctx.friendlyBoard.findIndex((m) => m.uid === self.uid));
      const pirates = ctx.catalog.minions.filter(
        (m) => isMinionLegalForLobby(m, ctx.activeTribes) && (m.races.includes('PIRATE') || m.races.includes('ALL')),
      );
      for (let i = 0; i < scale(4, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pirates);
        if (!p) continue;
        ctx.summonAt(ctx.side, p.id, Math.max(0, idx) + i, false);
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pirates = ctx.catalog.minions.filter(
        (m) => isMinionLegalForLobby(m, ctx.state.activeTribes) && (m.races.includes('PIRATE') || m.races.includes('ALL')),
      );
      for (let i = 0; i < scale(4, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pirates);
        if (p) {
          ctx.summonMinionInRecruit(ctx.player, p.id, false);
          ctx.addMinionToHand(ctx.player, p.id, false);
        }
      }
    },
  },

  // 84. 时空扭曲融合独行团: 每当你使用一张牌时，使等级与其相同或更高的友方随从获得+2/+2。
  BG37_Giant_902: {
    id: 'BG37_Giant_902',
    onAnyCardPlayed: (ctx, self, _card, techLevel) => {
      const v = scale(2, self.isGolden);
      for (const m of ctx.player.board) {
        if (getMinionTechLevel(m, ctx.catalog) >= techLevel) {
          addPermBuff(ctx, m, v, v, '时空扭曲融合独行团');
        }
      }
    },
  },

  // 85. 时空扭曲小号手: 在你出售5个元素后，随机获取一张元素牌。（还剩5个！）
  BG34_Giant_676: {
    id: 'BG34_Giant_676',
    onAnyMinionSold: (ctx, self, sold) => {
      if (!hasTribe(sold, 'ELEMENTAL', ctx.catalog)) return;
      let prog = Number(self.customData.elementalsSold ?? 0) + 1;
      while (prog >= 5) {
        prog -= 5;
        const pool = ctx.catalog.minions.filter((m) => m.races.includes('ELEMENTAL') && m.techLevel <= Math.max(4, ctx.player.tavernTier));
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          const picked = pickRandom(ctx.rng, pool);
          if (picked) ctx.addMinionToHand(ctx.player, picked.id, false);
        }
      }
      self.customData.elementalsSold = prog;
    },
  },

  // 86. 时空扭曲虚空祭神师: 在你弃掉一张牌后，获取一张该牌的复制。（每回合限3次。）
  BG37_Giant_529: {
    id: 'BG37_Giant_529',
    onCardDiscarded: (ctx, self, discarded) => {
      const used = Number(self.customData.cultistUsed ?? 0);
      if (used >= scale(3, self.isGolden)) return;
      let added = false;
      if (discarded.kind === 'TRIPLE_REWARD') {
        const tier = discarded.discoverTier ?? Math.min(6, ctx.player.tavernTier + 1);
        added = ctx.addCardToHand(ctx.player, {
          uid: ctx.nextUid('tr'),
          kind: 'TRIPLE_REWARD',
          cardId: 'TRIPLE_REWARD',
          cost: 0,
          discoverTier: tier,
          nameOverride: '三连奖励',
          textOverride: `发现一个等级 ${tier} 的随从。`,
        });
      } else if (discarded.kind === 'MINION') {
        added = Boolean(
          ctx.addMinionToHand(ctx.player, discarded.cardId, Boolean(discarded.minion?.isGolden), {
            checkTriple: true,
          }),
        );
      } else {
        added = ctx.addSpellToHand(ctx.player, discarded.cardId);
      }
      if (added) {
        self.customData.cultistUsed = used + 1;
      }
    },
  },

  // 87. 时空扭曲瓦洛: 发动（3）：发现一张等级4或以上的具有黑暗之赐的你多数随从的类型的随从牌。
  BG37_Giant_892: {
    id: 'BG37_Giant_892',
    activateCost: 3,
    onActivate: (ctx, self) => {
      const maj = getMajorityTribes(ctx.player.board, ctx.catalog, ctx.state.activeTribes);
      const count = scale(1, self.isGolden);
      let queued = 0;
      for (let i = 0; i < count; i++) {
        const options = attachDarkGiftsToOptions(
          ctx.rng,
          buildDiscoverMinionOptions(
            ctx.state,
            ctx.catalog,
            Math.max(4, ctx.player.tavernTier),
            3,
            (m) => m.techLevel >= 4 && m.races.some((r) => maj.includes(r)),
          ),
          { turn: ctx.state.turn, catalog: ctx.catalog, registry: ctx.registry, player: ctx.player, activeTribes: ctx.state.activeTribes },
        );
        if (options.length === 0) break;
        ctx.enqueueChoice(ctx.player, {
          kind: 'DISCOVER_MINION',
          title: count > 1 ? `时空扭曲瓦洛：发现带有黑暗之赐的随从 (${i + 1}/${count})` : '时空扭曲瓦洛：发现带有黑暗之赐的随从',
          sourceCardId: self.cardId,
          sourceName: '时空扭曲瓦洛',
          options,
          effectKey: 'TW_DISCOVER_DARK_GIFT',
        });
        queued++;
      }
      return queued > 0;
    },
  },

  // 88. 时空扭曲战争机兵: 磁力。在你磁力吸附本随从后，目标的属性值翻倍。
  BG34_Giant_677: {
    id: 'BG34_Giant_677',
    onMagneticAttached: (ctx, self, host) => {
      // Only trigger when THIS minion itself is the one being magnetically attached (not sitting on board)
      if (ctx.player.board.some((m) => m.uid === self.uid)) return;
      const st = computeEffectiveStats(host, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = self.isGolden ? 2 : 1;
      addPermBuff(ctx, host, st.attack * mult, st.maxHealth * mult, '时空扭曲战争机兵');
    },
  },

  // 89. 时空扭曲战争食尸鬼: 嘲讽。亡语：触发一个相邻随从的亡语（时空扭曲战争食尸鬼除外）。
  BG34_Giant_331: {
    id: 'BG34_Giant_331',
    onDeathrattle: (ctx, self, deathIndex) => {
      const idx = Math.max(0, deathIndex ?? 0);
      const adj = [ctx.friendlyBoard[idx - 1], ctx.friendlyBoard[idx]].filter(
        (m): m is MinionInstance => !!m && m.cardId !== 'BG34_Giant_331' && ctx.hasDeathrattle(m),
      );
      if (adj.length === 0) return;
      const targets = self.isGolden ? adj : [pickRandom(ctx.rng, adj)].filter((t): t is MinionInstance => !!t);
      for (const target of targets) {
        const tIdx = ctx.friendlyBoard.indexOf(target);
        if (tIdx >= 0) {
          ctx.triggerDeathrattles(ctx.side, target, tIdx + 1, 1);
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const others = ctx.player.board.filter(
        (m) => m.uid !== self.uid && m.cardId !== 'BG34_Giant_331' && !!_twMajorAllScriptsRef[m.cardId]?.onOutOfCombatDeathrattle,
      );
      if (others.length === 0) return;
      const targets = self.isGolden ? others.slice(0, 2) : [pickRandom(ctx.rng, others)].filter((t): t is MinionInstance => !!t);
      for (const target of targets) {
        _twMajorAllScriptsRef[target.cardId].onOutOfCombatDeathrattle!(ctx, target);
      }
    },
  },
};
