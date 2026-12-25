import { BONUS_KEYWORD_POOL } from '../constants';
import {
  computeEffectiveStats,
  getMinionDef,
  getMinionKeywords,
  getMinionRaces,
  hasKeyword,
  hasTribe,
} from '../enchantments';
import { getLegalTier7Minions, isMinionLegalForLobby, isSpellLegalForLobby } from '../pool';
import { getLegalEtcBuddies } from './buddies';
import { buildDiscoverMinionOptions, buildDiscoverSpellOptions, hasAnyValidTarget, isValidTarget } from '../recruit';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import { attachDarkGiftsToOptions, isTimewarpedCardLegalForLobby } from '../timewarped';
import {
  addPermBuff,
  buffAllFriendly,
  buffTavernCurrent,
  buffTavernPermanent,
  findAnyMinionByUid,
  findMinionByUid,
  getSpellStatBonus,
  pickElementalInvocationId,
  queueDemonFeeds,
  scale,
} from './helpers';
import type { MinionScript } from './registry';

let _twMinorAllScriptsRef: Record<string, MinionScript> = {};
export function setTwMinorAllScriptsRef(ref: Record<string, MinionScript>): void {
  _twMinorAllScriptsRef = ref;
}

const COLORFUL_WHELPS = ['BG34_634t', 'BG34_635t', 'BG34_636t', 'BG34_637t', 'BG34_638t'];
const BOUNTY_IDS = ['BG33_815', 'BG33_812', 'BG33_813', 'BG33_811', 'BG33_814'];

/**
 * All 74 Solo Minor Timewarped Minions (Patch 37.2 Season 15)
 */
export const TIMEWARPED_MINOR_MINION_SCRIPTS: Record<string, MinionScript> = {
  // === ABERRATION (6) ===
  BG37_Giant_523: { id: 'BG37_Giant_523' }, // 时空扭曲公爵 (光环在 enchantments.ts)
  BG37_Giant_520: { // 时空扭曲通灵师 (2c): 复生。发动（0）：弃掉一张牌，使你最左边的畸变怪获得复生。
    id: 'BG37_Giant_520',
    activateCost: 0,
    onActivate: (ctx, self) => {
      if (ctx.player.hand.length === 0) return false;
      ctx.discardHandCard(ctx.player, ctx.player.hand[0].uid);
      const ab = ctx.player.board.find((m) => hasTribe(m, 'ABERRATION', ctx.catalog));
      if (ab) {
        ctx.addBonusKeywordToMinion(ctx.player, ab, 'REBORN', false, '时空扭曲通灵师');
        if (self.isGolden) {
          const secondAb = ctx.player.board.find((m) => m.uid !== ab.uid && hasTribe(m, 'ABERRATION', ctx.catalog));
          if (secondAb) ctx.addBonusKeywordToMinion(ctx.player, secondAb, 'REBORN', false, '时空扭曲通灵师');
        }
      }
      return true;
    },
  },
  BG37_Giant_524: { // 时空扭曲腐质: 对本随从施放法术后获取一张成长软泥怪（每回合限2次）
    id: 'BG37_Giant_524',
    onTargetedBySpell: (ctx, self) => {
      const used = Number(self.customData.oozeSpellsThisTurn ?? 0);
      if (used >= 2) return;
      self.customData.oozeSpellsThisTurn = used + 1;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, 'BG36_305', false, { checkTriple: false });
      }
    },
  },
  BG37_Giant_521: { // 时空扭曲士兵: 战斗外每当本随从获得属性值，神明获得等量属性值
    id: 'BG37_Giant_521',
    onAfterStatGain: (ctx, self, target, atk, hp) => {
      if (target.uid !== self.uid) return;
      const mult = scale(1, self.isGolden);
      ctx.buffOldGod(ctx.player, atk * mult, hp * mult, '时空扭曲士兵');
    },
  },
  BG37_Giant_525: { // 时空扭曲增生体: 每当弃掉一张随从牌，获得其额外关键词和属性值
    id: 'BG37_Giant_525',
    onCardDiscarded: (ctx, self, card) => {
      if (card.kind !== 'MINION' || !card.minion) return;
      const st = computeEffectiveStats(card.minion, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      const kws = st.keywords.filter((k) => BONUS_KEYWORD_POOL.includes(k as (typeof BONUS_KEYWORD_POOL)[number]));
      addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲增生体', kws.length ? kws : undefined);
    },
  },
  BG37_Giant_522: { // 时空扭曲摧心怪: 发动(1): 获取3张酒馆法术，施放其中一张时弃掉其余（金色：2组）
    id: 'BG37_Giant_522',
    activateCost: 1,
    onActivate: (ctx, self) => {
      const pool = ctx.catalog.tavernSpells.filter((s) => s.techLevel <= ctx.player.tavernTier && isSpellLegalForLobby(s.id, ctx.state.activeTribes));
      const groups = self.isGolden ? 2 : 1;
      for (let g = 0; g < groups; g++) {
        const grp = ctx.nextUid('ld');
        for (let i = 0; i < 3; i++) {
          const sp = pickRandom(ctx.rng, pool);
          if (sp) ctx.addSpellToHand(ctx.player, sp.id, { linkedDiscardGroup: grp });
        }
      }
      return true;
    },
  },

  // === ALL (2) ===
  BG37_Giant_911: { // 时空扭曲深海融合怪: 发动(1): 选择另一个友方随从，发现相同类型随从
    id: 'BG37_Giant_911',
    activateCost: 1,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t =
        (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ??
        ctx.player.board.find((m) => m.uid !== self.uid);
      if (!t) return false;
      const races = getMinionRaces(t, ctx.catalog).filter((r) => r !== 'NEUTRAL' && r !== 'ALL');
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => races.length === 0 || d.races.some((r) => races.includes(r)),
        );
        if (opts.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '时空扭曲深海融合怪：发现同类型随从',
            options: opts,
            effectKey: 'DISCOVER_MINION_KEEP',
          });
        }
      }
      return true;
    },
  },
  BG34_Giant_679: { // 时空扭曲奇美拉: 每当受到伤害，使每个类型各一个友方随从永久+2/+1
    id: 'BG34_Giant_679',
    onCombatDamaged: (ctx, self) => {
      const a = scale(2, self.isGolden);
      const h = scale(1, self.isGolden);
      const seen = new Set<string>();
      for (const ally of ctx.friendlyBoard) {
        const r = getMinionRaces(ally, ctx.catalog).find((x) => x !== 'NEUTRAL' && !seen.has(x));
        if (r) {
          seen.add(r);
          ctx.addCombatBuff(ctx.side, ally, a, h, '时空扭曲奇美拉');
          if (ally.originUid) {
            ctx.addPermanentDelta(ctx.side, { originUid: ally.originUid, addAttack: a, addHealth: h, sourceName: '时空扭曲奇美拉' });
          }
        }
      }
    },
  },

  // === BEAST (7) + BEAST/PIRATE (1) ===
  BG34_Giant_009: { // 时空扭曲雄斑虎: 回合结束召唤一只具有本随从属性值的雌斑虎
    id: 'BG34_Giant_009',
    onEndOfTurn: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const s = ctx.summonMinionInRecruit(ctx.player, 'BG_CFM_315t', false);
        if (s) {
          s.baseAttack = st.attack;
          s.baseHealth = st.maxHealth;
        }
      }
    },
  },
  BG34_Giant_201: { // 时空扭曲野猪: 每有3只死亡获取一张金色野兽牌
    id: 'BG34_Giant_201',
    onDeathrattle: (ctx, self) => {
      const cnt = Number(ctx.friendlyPlayer.persistentData.twPigDeaths ?? 0) + 1;
      if (cnt >= 3) {
        ctx.friendlyPlayer.persistentData.twPigDeaths = 0;
        const pool = ctx.catalog.minions.filter((m) => m.races.includes('BEAST') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          const p = pickRandom(ctx.rng, pool);
          if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id, isGolden: true });
        }
      } else {
        ctx.friendlyPlayer.persistentData.twPigDeaths = cnt;
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const cnt = Number(ctx.player.persistentData.twPigDeaths ?? 0) + 1;
      if (cnt >= 3) {
        ctx.player.persistentData.twPigDeaths = 0;
        const pool = ctx.catalog.minions.filter((m) => (m.races.includes('BEAST') || m.races.includes('ALL')) && m.techLevel <= ctx.player.tavernTier);
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          const p = pickRandom(ctx.rng, pool);
          if (p) ctx.addMinionToHand(ctx.player, p.id, true, { checkTriple: false });
        }
      } else {
        ctx.player.persistentData.twPigDeaths = cnt;
      }
    },
  },
  BG37_Giant_302: { // 时空扭曲巨狼幼崽: 亡语获取戈德林的祝福
    id: 'BG37_Giant_302',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG37_320' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG37_320');
    },
  },
  BG37_Giant_301: { // 时空扭曲水果商贩: 发动(0): 获取3张香蕉果盘
    id: 'BG37_Giant_301',
    activateCost: 0,
    onActivate: (ctx, self) => {
      for (let i = 0; i < scale(3, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_897');
      return true;
    },
  },
  BG34_Giant_581: { // 时空扭曲土狼: 友方野兽死亡永久+3/+4
    id: 'BG34_Giant_581',
    onFriendlyMinionDiedInRecruit: (ctx, self, dead) => {
      if (!hasTribe(dead, 'BEAST', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(4, self.isGolden);
      addPermBuff(ctx, self, a, h, '时空扭曲土狼');
    },
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      if (!hasTribe(dead, 'BEAST', ctx.catalog)) return;
      const a = scale(3, self.isGolden);
      const h = scale(4, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, a, h, '时空扭曲土狼', undefined, true);
      if (self.originUid) ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: a, addHealth: h, sourceName: '时空扭曲土狼' });
    },
  },
  BG37_Giant_300: { // 时空扭曲双头飞龙: 嘲讽，亡语触发相邻战吼
    id: 'BG37_Giant_300',
    onDeathrattle: () => {},
    onOutOfCombatDeathrattle: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      const neighbors = [ctx.player.board[idx - 1], ctx.player.board[idx + 1]].filter(Boolean);
      for (const n of neighbors) {
        const bc = _twMinorAllScriptsRef[n.cardId]?.onBattlecry;
        if (bc) for (let i = 0; i < scale(1, self.isGolden); i++) bc(ctx, n, undefined);
      }
    },
  },
  BG34_Giant_202: { // 时空扭曲巨蜥: 触发亡语后永久+5/+4
    id: 'BG34_Giant_202',
    onDeathrattleTriggeredInRecruit: (ctx, self) => {
      const a = scale(5, self.isGolden);
      const h = scale(4, self.isGolden);
      addPermBuff(ctx, self, a, h, '时空扭曲巨蜥');
    },
    onFriendlyMinionDiedInCombat: (ctx, self, dead) => {
      const def = getMinionDef(ctx.catalog, dead.cardId);
      const hasDR =
        !!def?.mechanics?.includes('DEATHRATTLE') ||
        Number(dead.customData.extraSkeletonDeathrattles ?? 0) > 0 ||
        Number(dead.customData.extraElemDeathrattles ?? 0) > 0 ||
        Number(dead.customData.nightmareStacks ?? 0) > 0 ||
        !!dead.customData.extraCoinDeathrattle;
      if (!hasDR) return;
      const a = scale(5, self.isGolden);
      const h = scale(4, self.isGolden);
      ctx.addCombatBuff(ctx.side, self, a, h, '时空扭曲巨蜥', undefined, true);
      if (self.originUid) ctx.addPermanentDelta(ctx.side, { originUid: self.originUid, addAttack: a, addHealth: h, sourceName: '时空扭曲巨蜥' });
    },
  },
  BG34_Giant_074t: { // 时空扭曲奈利的船 (BEAST/PIRATE): 回合开始发现一位海盗船员；亡语召唤并获取船上的海盗
    id: 'BG34_Giant_074t',
    onStartOfTurn: (ctx, self) => {
      const picks = scale(1, self.isGolden);
      for (let i = 0; i < picks; i++) {
        const opts = buildDiscoverMinionOptions(
          ctx.state,
          ctx.catalog,
          ctx.player.tavernTier,
          3,
          (d) => d.races.includes('PIRATE') || d.races.includes('ALL'),
        );
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: '时空扭曲奈利的船：发现一位海盗船员',
            sourceCardId: self.cardId,
            sourceName: '时空扭曲奈利的船',
            options: opts,
            effectKey: 'TW_NELLY_CREW',
            effectData: { shipUid: self.uid },
          });
        }
      }
    },
    onDeathrattle: (ctx, self, idx) => {
      let crew: string[] = [];
      if (typeof self.customData.nellyCrewJson === 'string') {
        try {
          const parsed = JSON.parse(self.customData.nellyCrewJson);
          if (Array.isArray(parsed)) crew = parsed.map(String).filter(Boolean);
        } catch {
          crew = [];
        }
      }
      for (let i = 0; i < crew.length; i++) {
        ctx.summonAt(ctx.side, crew[i], idx + i, false);
        ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: crew[i] });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      let crew: string[] = [];
      if (typeof self.customData.nellyCrewJson === 'string') {
        try {
          const parsed = JSON.parse(self.customData.nellyCrewJson);
          if (Array.isArray(parsed)) crew = parsed.map(String).filter(Boolean);
        } catch {
          crew = [];
        }
      }
      for (let i = 0; i < crew.length; i++) {
        ctx.summonMinionInRecruit(ctx.player, crew[i], false);
        ctx.addMinionToHand(ctx.player, crew[i], false, { allowOverflow: true });
      }
    },
  },

  // === DEMON (6) ===
  BG37_Giant_304: { // 时空扭曲实验室助理: 战吼进击下3次刷新添加恶魔饲料
    id: 'BG37_Giant_304',
    isRally: true,
    onBattlecry: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.player, 3, perRefresh);
      ctx.log(`时空扭曲实验室助理：下3次刷新各添加 ${perRefresh} 个恶魔饲料`);
    },
    onAttack: (ctx, self) => {
      const perRefresh = scale(1, self.isGolden);
      queueDemonFeeds(ctx.friendlyPlayer, 3, perRefresh);
    },
  },
  BG34_Giant_583: { // 时空扭曲吞噬者: 发动(0): 吞食另一个友方随从获属性和3铸币
    id: 'BG34_Giant_583',
    activateCost: 0,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t = (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ?? ctx.player.board.find((m) => m.uid !== self.uid);
      if (!t) return false;
      const st = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const idx = ctx.player.board.indexOf(t);
      if (idx >= 0) ctx.player.board.splice(idx, 1);
      const mult = scale(1, self.isGolden);
      addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲吞噬者');
      ctx.player.gold += scale(3, self.isGolden);
      for (const ally of ctx.player.board.slice()) {
        _twMinorAllScriptsRef[ally.cardId]?.onAnyMinionConsumed?.(ctx, ally, st.attack, st.maxHealth);
      }
      return true;
    },
  },
  BG34_Giant_584: { // 时空扭曲基尔里克: 嘲讽，亡语随机获取一张恶魔牌
    id: 'BG34_Giant_584',
    onDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.races.includes('DEMON') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => (m.races.includes('DEMON') || m.races.includes('ALL')) && m.techLevel <= ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },
  BG37_Giant_305: { // 时空扭曲挑食魔犬: 发动(0): 选择酒馆一个随从吞食并获额外关键词和属性（金色双倍属性）
    id: 'BG37_Giant_305',
    activateCost: 0,
    needsTarget: 'shop_minion',
    onActivate: (ctx, self, targetUid) => {
      const idx = ctx.player.shop.findIndex((o) => o.kind === 'MINION' && o.minion?.uid === targetUid);
      if (idx < 0) return false;
      const offer = ctx.player.shop[idx];
      if (!offer.minion) return false;
      const st = computeEffectiveStats(offer.minion, ctx.player, ctx.player.board, false, ctx.catalog);
      const mult = scale(1, self.isGolden);
      const bonusKws = st.keywords.filter((k) =>
        ['TAUNT', 'DIVINE_SHIELD', 'WINDFURY', 'REBORN', 'VENOMOUS', 'STEALTH', 'RESILIENT'].includes(k),
      );
      addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲挑食魔犬', bonusKws);
      ctx.player.shop.splice(idx, 1);
      return true;
    },
  },
  BG34_Giant_300: { // 时空扭曲回溯者: 回溯伤害并使恶魔获得+1生命值
    id: 'BG34_Giant_300',
    onAfterHeroDamage: (ctx, self, dmg) => {
      ctx.player.health = Math.min(ctx.player.maxHealth, ctx.player.health + dmg);
      buffAllFriendly(ctx, ctx.player, 0, scale(1, self.isGolden), '时空扭曲回溯者', (m) => hasTribe(m, 'DEMON', ctx.catalog));
    },
  },
  BG34_Giant_360: { // 时空扭曲影舞者: 嘲讽，回合结束施放富足之杖
    id: 'BG34_Giant_360',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG28_886', undefined, false);
      }
    },
  },

  // === DRAGON (5) ===
  BG34_Giant_041: { // 时空扭曲护植绿龙: 进击触发最右边的战吼和亡语
    id: 'BG34_Giant_041',
    isRally: true,
    onAttack: (ctx, self) => {
      const right = ctx.friendlyBoard[ctx.friendlyBoard.length - 1];
      if (!right) return;
      const dr = _twMinorAllScriptsRef[right.cardId]?.onDeathrattle;
      if (dr) for (let i = 0; i < scale(1, self.isGolden); i++) dr(ctx, right, ctx.friendlyBoard.length - 1);
    },
  },
  BG37_Giant_306: { // 时空扭曲混响幼龙: 发动(0): 对本随从和另一个友方随从施放回响咆哮
    id: 'BG37_Giant_306',
    activateCost: 0,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t = (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ?? ctx.player.board.find((m) => m.uid !== self.uid);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, 'BG28_814', self.uid, false);
        if (t) ctx.castSpellEffect(ctx.player, 'BG28_814', t.uid, false);
      }
      return true;
    },
  },
  BG37_Giant_307: { // 时空扭曲暮光截击飞龙: 回合结束获取多彩幼龙并触发战吼
    id: 'BG37_Giant_307',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const wid = pickRandom(ctx.rng, COLORFUL_WHELPS);
        if (wid) {
          const m = ctx.addMinionToHand(ctx.player, wid, false, { checkTriple: false });
          if (m) _twMinorAllScriptsRef[wid]?.onBattlecry?.(ctx, m, undefined);
        }
      }
    },
  },
  BG34_Giant_585: { // 时空扭曲瓦拉斯塔兹: 进击随机获取一张龙牌
    id: 'BG34_Giant_585',
    isRally: true,
    onAttack: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.races.includes('DRAGON') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
  },
  BG34_Giant_064: { // 时空扭曲雏龙走私商: 每当友方随从获攻击力，使其获+3生命值
    id: 'BG34_Giant_064',
    onAfterStatGain: (ctx, self, target, atk) => {
      if (atk <= 0) return;
      addPermBuff(ctx, target, 0, scale(3, self.isGolden), '时空扭曲雏龙走私商');
    },
  },

  // === ELEMENTAL (5) + ELEMENTAL/PIRATE (1) ===
  BG37_Giant_836: { // 时空扭曲雪崩召唤者: 发动(0): 出售一个友方随从以获其额外关键词和属性
    id: 'BG37_Giant_836',
    activateCost: 0,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t = (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ?? ctx.player.board.find((m) => m.uid !== self.uid);
      if (!t) return false;
      const st = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const idx = ctx.player.board.indexOf(t);
      if (idx >= 0) ctx.player.board.splice(idx, 1);
      ctx.player.gold += 1;
      const mult = scale(1, self.isGolden);
      const kws = st.keywords.filter((k) => BONUS_KEYWORD_POOL.includes(k as (typeof BONUS_KEYWORD_POOL)[number]));
      addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲雪崩召唤者', kws.length ? kws : undefined);
      return true;
    },
  },
  BG37_Giant_835: { // 时空扭曲喷涌元素: 使用元素后随机施放元素祈咒
    id: 'BG37_Giant_835',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'ELEMENTAL', ctx.catalog)) return;
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.castSpellEffect(ctx.player, pickElementalInvocationId(ctx.rng), played.uid, false);
      }
    },
  },
  BG34_Giant_580: { // 时空扭曲拉格纳罗斯: 战斗开始对生命最高敌方造成等同攻击力伤害
    id: 'BG34_Giant_580',
    onStartOfCombat: (ctx, self) => {
      const target = ctx.enemyBoard
        .slice()
        .sort(
          (a, b) =>
            computeEffectiveStats(b, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health -
            computeEffectiveStats(a, ctx.enemyPlayer, ctx.enemyBoard, true, ctx.catalog).health,
        )[0];
      if (!target) return;
      const st = computeEffectiveStats(self, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog);
      const oppSide = ctx.side === 'A' ? 'B' : 'A';
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.dealDamageToMinion(oppSide, target, st.attack, ctx.side, self, false);
      }
    },
  },
  BG34_Giant_067: { // 时空扭曲商贩元素: 回合结束获取商贩元素
    id: 'BG34_Giant_067',
    onEndOfTurn: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addMinionToHand(ctx.player, 'BGS_115', false);
    },
  },
  BG34_Giant_586: { // 时空扭曲冰雪元素: 刷新额外提供冻结元素（在 recruit.ts 联动）
    id: 'BG34_Giant_586',
  },
  BG34_Giant_066: { // 时空扭曲旱地元素 (ELEMENTAL/PIRATE): 额外1法术槽+法术+2/+2（在 helpers.ts & recruit.ts 联动）
    id: 'BG34_Giant_066',
  },

  // === MECHANICAL (6) ===
  BG34_Giant_007: { id: 'BG34_Giant_007' }, // 时空扭曲吵吵机器人 (Taunt, DS, Reborn)
  BG34_Giant_302: { // 时空扭曲旋翼机: 圣盾，复仇(3)随机获取机械牌
    id: 'BG34_Giant_302',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.races.includes('MECHANICAL') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
      }
    },
  },
  BG34_Giant_598: { // 时空扭曲母舰: 复仇(4)随机获取星灵随从牌
    id: 'BG34_Giant_598',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      const protossIds = ['BG31_HERO_802pt', 'BG31_HERO_802pt1', 'BG31_HERO_802pt4', 'BG31_HERO_802pt5', 'BG31_HERO_802pt7'];
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const cid = pickRandom(ctx.rng, protossIds);
        if (cid) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: cid });
      }
    },
  },
  BG37_170: { // 时空扭曲健身肌器人: 使命：对本随从磁力吸附3个机械即可使本随从属性值翻倍/三倍
    id: 'BG37_170',
    onMagneticAttached: (ctx, self, host) => {
      if (host.uid !== self.uid || self.missionCompleted) return;
      const next = Number(self.missionProgress ?? 0) + 1;
      self.missionProgress = next;
      if (next >= 3) {
        self.missionCompleted = true;
        const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
        const mult = self.isGolden ? 2 : 1;
        addPermBuff(ctx, self, st.attack * mult, st.maxHealth * mult, '时空扭曲健身肌器人·使命完成');
        ctx.log(`时空扭曲健身肌器人使命完成！属性值变为 ${self.isGolden ? '3' : '2'} 倍！`);
      }
    },
  },
  BG37_Giant_170: { // 时空扭曲清理机器人: 出售获取2张继承额外关键词和属性的磁力卫星
    id: 'BG37_Giant_170',
    onSell: (ctx, self) => {
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      const kws = st.keywords.filter((k) => BONUS_KEYWORD_POOL.includes(k as (typeof BONUS_KEYWORD_POOL)[number]));
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        ctx.addMinionToHand(ctx.player, 'BG_BOT_911', false, {
          checkTriple: false,
          overrides: {
            nameOverride: '磁力卫星',
            baseAttack: st.attack,
            baseHealth: st.maxHealth,
            baseKeywords: ['MAGNETIC', ...kws],
          },
        });
      }
    },
  },
  BG34_Giant_209: { // 时空扭曲武道家: 回合结束对相邻机械施放维修作业
    id: 'BG34_Giant_209',
    onEndOfTurn: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      const adj = [ctx.player.board[idx - 1], ctx.player.board[idx + 1]].filter(
        (m): m is NonNullable<typeof m> => !!m && hasTribe(m, 'MECHANICAL', ctx.catalog),
      );
      for (const m of adj) {
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.castSpellEffect(ctx.player, 'BG36_624', m.uid, false);
        }
      }
    },
  },

  // === MURLOC (8) ===
  BG34_Giant_591: { // 时空扭曲侍战者: 回合开始转动命运之轮
    id: 'BG34_Giant_591',
    onStartOfTurn: (ctx, self) => {
      const b = scale(2, self.isGolden);
      const roll = pickRandom(ctx.rng, [0, 1, 2, 3]) ?? 0;
      if (roll === 0) buffAllFriendly(ctx, ctx.player, b, b, '命运之轮');
      else if (roll === 1) ctx.player.gold += b;
      else if (roll === 2) buffTavernPermanent(ctx.player, b, b);
      else {
        for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_897');
      }
    },
  },
  BG34_Giant_071: { // 时空扭曲低音提琴鱼人: 亡语召唤手牌生命最高随从并获圣盾
    id: 'BG34_Giant_071',
    onDeathrattle: (ctx, self) => {
      const hand = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion);
      if (hand.length === 0) return;
      const sorted = hand.slice().sort(
        (a, b) =>
          computeEffectiveStats(b.minion!, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth -
          computeEffectiveStats(a.minion!, ctx.friendlyPlayer, ctx.friendlyBoard, true, ctx.catalog).maxHealth,
      );
      for (const hc of sorted.slice(0, scale(1, self.isGolden))) {
        const s = ctx.summonFromHandInCombat(ctx.side, hc.uid);
        if (s) ctx.addCombatBuff(ctx.side, s, 0, 0, '时空扭曲低音提琴鱼人', ['DIVINE_SHIELD']);
      }
    },
  },
  BG37_Giant_806: { // 时空扭曲柔术鱼人: 进击本局酒馆法术额外+1/+1
    id: 'BG37_Giant_806',
    isRally: true,
    onAttack: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.spellBonusAtk = Number(ctx.friendlyPlayer.persistentData.spellBonusAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.spellBonusHp = Number(ctx.friendlyPlayer.persistentData.spellBonusHp ?? 0) + b;
    },
  },
  BG37_Giant_910: { // 时空扭曲福尔摩斯: 发动(0): 猜中下个对手战队随从获复制
    id: 'BG37_Giant_910',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const opps = ctx.state.players.filter((p) => !p.isHuman && p.board.length > 0);
      const opp = pickRandom(ctx.rng, opps);
      if (!opp) return false;
      const actual = pickRandom(ctx.rng, opp.board);
      if (!actual) return false;
      const decoys = sampleWithoutReplacement(
        ctx.rng,
        ctx.catalog.minions.filter((m) => m.id !== actual.cardId && isMinionLegalForLobby(m, ctx.state.activeTribes)),
        2,
      );
      const opts = [actual.cardId, ...decoys.map((d) => d.id)].map((id, i) => {
        const d = ctx.catalog.minionById[id] ?? ctx.catalog.timewarpedMinionById[id];
        return {
          id: `h_${i}`,
          kind: 'MINION' as const,
          cardId: id,
          label: d?.name ?? id,
          description: d?.text ?? '',
          techLevel: d?.techLevel ?? 1,
          attack: d?.attack ?? 1,
          health: d?.health ?? 1,
        };
      });
      ctx.enqueueChoice(ctx.player, {
        kind: 'DISCOVER_MINION',
        title: '时空扭曲福尔摩斯：猜哪张在对手战队中！',
        options: opts,
        effectKey: 'TW_HOLMES_GUESS',
        effectData: { actualId: actual.cardId, copies: scale(1, self.isGolden) },
      });
      return true;
    },
  },
  BG34_Giant_207: { // 时空扭曲摩拉克力斯: 圣盾。每当本随从消灭一个随从时，使你手牌中最左边的随从牌获得+6/+6。
    id: 'BG34_Giant_207',
    onAfterDealDamage: (ctx, self, _target, _dmg, killed) => {
      if (!killed) return;
      const b = scale(6, self.isGolden);
      const leftmost = ctx.getPlayerHand(ctx.side).find((h) => h.kind === 'MINION' && h.minion);
      if (leftmost?.minion) {
        leftmost.minion.permanentEnchantments.push({ id: ctx.nextUid('mr'), sourceName: '时空扭曲摩拉克力斯', attack: b, health: b });
        ctx.addPermanentDelta(ctx.side, { originUid: leftmost.uid, isHand: true, addAttack: b, addHealth: b, sourceName: '时空扭曲摩拉克力斯' });
      }
    },
  },
  BG37_Giant_805: { // 时空扭曲真菌学家: 发动（2）：发现一张酒馆法术牌，获取一张1/1的鱼人并教会它该法术。
    id: 'BG37_Giant_805',
    activateCost: 2,
    onActivate: (ctx, self) => {
      const count = scale(1, self.isGolden);
      let queued = 0;
      for (let i = 0; i < count; i++) {
        const opts = buildDiscoverSpellOptions(ctx.state, ctx.catalog, ctx.player.tavernTier, 3);
        if (opts.length > 0) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_SPELL',
            title: '时空扭曲真菌学家：发现一张酒馆法术教给 1/1 鱼人',
            sourceCardId: self.cardId,
            sourceName: '时空扭曲真菌学家',
            options: opts,
            effectKey: 'TW_MYCOLOGIST_TEACH',
          });
          queued++;
        }
      }
      return queued > 0;
    },
  },
  BG37_Giant_805t: { // 真菌学徒 (1/1 鱼人): 战吼：施放被教会的酒馆法术
    id: 'BG37_Giant_805t',
    onBattlecry: (ctx, self, targetUid) => {
      let ids: string[] = [];
      if (typeof self.customData.taughtSpellIdsJson === 'string') {
        try {
          const parsed = JSON.parse(self.customData.taughtSpellIdsJson);
          if (Array.isArray(parsed)) ids = parsed.map(String).filter(Boolean);
        } catch {
          ids = [];
        }
      } else if (typeof self.customData.taughtSpellId === 'string' && self.customData.taughtSpellId) {
        ids = [self.customData.taughtSpellId];
      }
      if (ids.length === 0) return;
      const times = self.isGolden && ids.length === 1 ? 2 : 1;
      for (let t = 0; t < times; t++) {
        for (const spId of ids) {
          const req = ctx.registry.spells[spId]?.needsTarget;
          let resolvedTarget: string | undefined = targetUid;
          if (req && req !== 'none') {
            if (!isValidTarget(ctx.player, req, resolvedTarget, ctx.catalog)) {
              if (hasAnyValidTarget(ctx.player, req, ctx.catalog)) {
                const boardHit = ctx.player.board.find((m) => isValidTarget(ctx.player, req, m.uid, ctx.catalog));
                const shopHit = ctx.player.shop.find((o) => o.kind === 'MINION' && o.minion && isValidTarget(ctx.player, req, o.minion.uid, ctx.catalog));
                resolvedTarget = boardHit?.uid ?? shopHit?.minion?.uid;
              } else {
                resolvedTarget = undefined;
              }
            }
          } else {
            resolvedTarget = undefined;
          }
          ctx.castSpellEffect(ctx.player, spId, resolvedTarget, false);
        }
      }
    },
  },
  BG34_Giant_017: { // 时空扭曲寻宝鱼人: 嘲讽，亡语随机使手牌随从+10/+10并召唤
    id: 'BG34_Giant_017',
    onDeathrattle: (ctx, self) => {
      const hand = ctx.getPlayerHand(ctx.side).filter((h) => h.kind === 'MINION' && h.minion);
      const pick = pickRandom(ctx.rng, hand);
      if (!pick?.minion) return;
      const b = scale(10, self.isGolden);
      pick.minion.permanentEnchantments.push({ id: ctx.nextUid('th'), sourceName: '时空扭曲寻宝鱼人', attack: b, health: b });
      ctx.addPermanentDelta(ctx.side, { originUid: pick.uid, isHand: true, addAttack: b, addHealth: b, sourceName: '时空扭曲寻宝鱼人' });
      ctx.summonFromHandInCombat(ctx.side, pick.uid);
    },
  },
  BG34_Giant_072: { // 时空扭曲弹跳鱼: 出售等级2随从后获取随机等级1随从
    id: 'BG34_Giant_072',
    onAnyMinionSold: (ctx, self, sold) => {
      const tier = ctx.catalog.minionById[sold.cardId]?.techLevel ?? 1;
      if (tier !== 2) return;
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === 1 && isMinionLegalForLobby(m, ctx.state.activeTribes));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },

  // === NEUTRAL (12) + NEUTRAL(UNDEAD) (1) ===
  BG34_Giant_594: { // 时空扭曲绿植: 回合结束获取当前等级随机随从
    id: 'BG34_Giant_594',
    onEndOfTurn: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => m.techLevel === ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false);
      }
    },
  },
  BG37_Giant_891: { // 时空扭曲氏族训练官: 发动(3): 使攻击最低的2个随从属性翻倍（金色：改为三倍）
    id: 'BG37_Giant_891',
    activateCost: 3,
    onActivate: (ctx, self) => {
      const sorted = ctx.player.board
        .slice()
        .sort(
          (a, b) =>
            computeEffectiveStats(a, ctx.player, ctx.player.board, false, ctx.catalog).attack -
            computeEffectiveStats(b, ctx.player, ctx.player.board, false, ctx.catalog).attack,
        )
        .slice(0, 2);
      const bonusMult = self.isGolden ? 2 : 1; // +1x for double, +2x for triple
      for (const m of sorted) {
        const st = computeEffectiveStats(m, ctx.player, ctx.player.board, false, ctx.catalog);
        addPermBuff(ctx, m, st.attack * bonusMult, st.maxHealth * bonusMult, '时空扭曲氏族训练官');
      }
      return sorted.length > 0;
    },
  },
  BG34_Giant_038: { // 时空扭曲伊莉斯: 刷新5次后使酒馆等级最高随从变金色
    id: 'BG34_Giant_038',
    onRefresh: (ctx, self) => {
      const cnt = Number(self.customData.eliseRolls ?? 0) + 1;
      if (cnt >= 5) {
        self.customData.eliseRolls = 0;
        const mOffers = ctx.player.shop
          .filter((o) => o.kind === 'MINION' && o.minion && !o.minion.isGolden)
          .sort((a, b) => (ctx.catalog.minionById[b.cardId]?.techLevel ?? 1) - (ctx.catalog.minionById[a.cardId]?.techLevel ?? 1));
        for (const off of mOffers.slice(0, scale(1, self.isGolden))) {
          const def = ctx.catalog.minionById[off.cardId];
          if (off.minion && def) {
            off.minion.isGolden = true;
            off.minion.baseAttack = def.goldenAttack;
            off.minion.baseHealth = def.goldenHealth;
            if (off.cardId !== 'BG32_236') off.minion.grantsTripleReward = true;
          }
        }
      } else {
        self.customData.eliseRolls = cnt;
      }
    },
  },
  BG34_Giant_593: { // 时空扭曲匪徒: 战斗中消灭第2个随从后获取原始版复制
    id: 'BG34_Giant_593',
    onAfterDealDamage: (ctx, self, target, _dmg, killed) => {
      if (!killed) return;
      const k = Number(self.customData.banditKills ?? 0) + 1;
      self.customData.banditKills = k;
      if (k === 2) {
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: target.cardId });
        }
      }
    },
  },
  BG34_Giant_602: { // 时空扭曲的雷: 回合开始随机获取一张符合本局种族与星级的真实伙伴
    id: 'BG34_Giant_602',
    onStartOfTurn: (ctx, self) => {
      const pool = getLegalEtcBuddies(ctx.state, ctx.catalog, Math.min(6, Math.max(1, ctx.player.tavernTier)));
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.addMinionToHand(ctx.player, p.id, false, { checkTriple: true });
      }
    },
  },
  BG37_Giant_899: { // 时空扭曲米罗克: 发动(2): 发现一张小时空2费随从
    id: 'BG37_Giant_899',
    activateCost: 2,
    onActivate: (ctx, self) => {
      const pool = ctx.catalog.timewarpedMinor.filter(
        (c) => c.kind === 'MINION' && c.cost === 2 && isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, true),
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const picks = sampleWithoutReplacement(ctx.rng, pool, 3);
        if (picks.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'TIMEWARP_DISCOVER',
            title: '时空扭曲米罗克：发现小时空 2 费随从',
            options: picks.map((c, j) => ({
              id: `mir_${i}_${j}`,
              kind: 'MINION' as const,
              cardId: c.id,
              label: c.name,
              description: c.text,
              techLevel: c.techLevel,
              attack: c.attack,
              health: c.health,
            })),
            effectKey: 'TW_DISCOVER_CARD',
          });
        }
      }
      return true;
    },
  },
  BG37_Giant_896: { // 时空扭曲反射工程师: 对友方施放酒馆法术后对其左边再施放
    id: 'BG37_Giant_896',
    onCastSpell: (ctx, self, spellId, targetUid) => {
      if (!targetUid || Number(ctx.player.persistentData._spellCastDepth ?? 0) > 1) return;
      const idx = ctx.player.board.findIndex((m) => m.uid === targetUid);
      if (idx > 0) {
        const left = ctx.player.board[idx - 1];
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.castSpellEffect(ctx.player, spellId, left.uid, true);
        }
      }
    },
  },
  BG37_Giant_895: { // 时空扭曲高级侦查员: 出售发现带黑暗之赐的等级2随从（每回合提升；Patch 37.2.1: 7本解锁时可提升至7本）
    id: 'BG37_Giant_895',
    onStartOfTurn: (ctx, self) => {
      const maxTier = ctx.player.tavernTier >= 7 ? 7 : 6;
      self.customData.scoutTier = Math.min(maxTier, Number(self.customData.scoutTier ?? 2) + 1);
    },
    onSell: (ctx, self) => {
      const maxTier = ctx.player.tavernTier >= 7 ? 7 : 6;
      const tier = Math.min(maxTier, Number(self.customData.scoutTier ?? 2));
      const legalT7 = getLegalTier7Minions(ctx.catalog, ctx.state.activeTribes);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const rawOpts =
          tier >= 7 && legalT7.length > 0
            ? sampleWithoutReplacement(ctx.rng, legalT7, Math.min(3, legalT7.length)).map((m) => ({
                id: m.id,
                kind: 'MINION' as const,
                cardId: m.id,
                label: m.name,
                description: m.text,
                techLevel: 7,
                attack: m.attack,
                health: m.health,
              }))
            : buildDiscoverMinionOptions(ctx.state, ctx.catalog, tier, 3, undefined, tier);
        const opts = attachDarkGiftsToOptions(ctx.rng, rawOpts, {
          turn: ctx.state.turn,
          catalog: ctx.catalog,
          registry: ctx.registry,
          player: ctx.player,
          activeTribes: ctx.state.activeTribes,
        });
        if (opts.length) {
          ctx.enqueueChoice(ctx.player, {
            kind: 'DISCOVER_MINION',
            title: `时空扭曲高级侦查员：发现等级 ${tier} 随从（黑暗之赐）`,
            options: opts,
            effectKey: 'TW_DISCOVER_DARK_GIFT',
          });
        }
      }
    },
  },
  BG34_Giant_604: { // 时空扭曲小费酒客: 发动(1): 铸币上限+1
    id: 'BG34_Giant_604',
    activateCost: 1,
    onActivate: (ctx, self) => {
      ctx.player.bonusMaxGold += scale(1, self.isGolden);
      return true;
    },
  },
  BG34_Giant_605: { // 时空扭曲旅行者: 复仇(3)随机获取小时空1费牌
    id: 'BG34_Giant_605',
    avengeThreshold: 3,
    onAvenge: (ctx, self) => {
      const pool = ctx.catalog.timewarpedMinor.filter(
        (c) => c.cost === 1 && c.kind !== 'HERO_POWER_SPELL' && isTimewarpedCardLegalForLobby(c, ctx.activeTribes, true),
      );
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) ctx.queueHandCard(ctx.side, { kind: p.kind === 'MINION' ? 'MINION' : 'SPELL', cardId: p.id });
      }
    },
  },
  BG34_Giant_039: { // 时空扭曲大奖得主: 潜行，在你的回合开始时，如果本随从在上一场战斗中存活下来，获取一份三连奖励。
    id: 'BG34_Giant_039',
    onStartOfTurn: (ctx, self) => {
      if (!self.customData.twPrizeArmed) return;
      if (Number(self.customData.survivedLastCombat ?? 0) > 0) {
        self.customData.survivedLastCombat = 0;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addCardToHand(ctx.player, {
            uid: ctx.nextUid('tr'),
            kind: 'TRIPLE_REWARD',
            cardId: 'TRIPLE_REWARD',
            cost: 0,
            discoverTier: Math.min(6, ctx.player.tavernTier + 1),
            nameOverride: '三连奖励',
            textOverride: `发现一个等级 ${Math.min(6, ctx.player.tavernTier + 1)} 的随从。`,
          });
        }
      }
    },
    onEndOfCombat: (ctx, self) => {
      if (!self.originUid) return;
      if (ctx.friendlyBoard.includes(self)) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '时空扭曲大奖得主',
          customDataDelta: { survivedLastCombat: 1 },
        });
      }
    },
    onSelfPlayed: (_ctx, self) => {
      self.customData.twPrizeArmed = true;
    },
  },
  BG34_Giant_671: { // 时空扭曲泽鲁斯: 每回合从2个小时空随从选1变形（排除 BG37_Giant_895 与使命卡）
    id: 'BG34_Giant_671',
    activateCost: 0,
    onActivate: (ctx, self) => {
      const pool = ctx.catalog.timewarpedMinor.filter(
        (c) =>
          c.kind === 'MINION' &&
          c.id !== 'BG34_Giant_671' &&
          c.id !== 'BG37_Giant_895' &&
          !c.text.includes('使命') &&
          isTimewarpedCardLegalForLobby(c, ctx.state.activeTribes, true),
      );
      const picks = sampleWithoutReplacement(ctx.rng, pool, 2);
      if (picks.length === 0) return false;
      ctx.enqueueChoice(ctx.player, {
        kind: 'TIMEWARP_DISCOVER',
        title: self.isGolden ? '时空扭曲泽鲁斯：选择变形为金色随从（保留属性值）' : '时空扭曲泽鲁斯：选择变形（保留属性值）',
        options: picks.map((c, i) => ({
          id: `zer_${i}`,
          kind: 'MINION' as const,
          cardId: c.id,
          label: self.isGolden ? `金色 ${c.name}` : c.name,
          description: self.isGolden ? (c.goldenText ?? c.text) : c.text,
          techLevel: c.techLevel,
          attack: self.isGolden ? (c.goldenAttack ?? (c.attack ?? 0) * 2) : c.attack,
          health: self.isGolden ? (c.goldenHealth ?? (c.health ?? 0) * 2) : c.health,
        })),
        effectKey: 'TW_ZEUS_TRANSFORM',
        effectData: { zerusUid: self.uid },
      });
      return true;
    },
  },
  BG37_Giant_825: { // 时空扭曲盗墓贼: 发动(0): 消灭另一个友方随从直到下回合获得召唤它的亡语
    id: 'BG37_Giant_825',
    activateCost: 0,
    needsTarget: 'other_friendly_minion',
    onActivate: (ctx, self, targetUid) => {
      const t = (targetUid && targetUid !== self.uid ? findMinionByUid(ctx.player, targetUid) : null) ?? ctx.player.board.find((m) => m.uid !== self.uid);
      if (!t) return false;
      const eff = computeEffectiveStats(t, ctx.player, ctx.player.board, false, ctx.catalog);
      const snap = {
        cardId: t.cardId,
        isGolden: t.isGolden,
        attack: eff.attack,
        health: eff.maxHealth,
        keywords: Array.from(getMinionKeywords(t)),
        customData: { ...t.customData },
      };
      self.customData.copiedGraveCardId = t.cardId;
      self.customData.copiedGraveSnapshotJson = JSON.stringify(snap);
      ctx.destroyFriendlyMinionInRecruit(ctx.player, t.uid, '时空扭曲盗墓贼');
      const tName = ctx.catalog.minionById[t.cardId]?.name ?? ctx.catalog.timewarpedMinionById[t.cardId]?.name ?? ctx.catalog.tier7ById[t.cardId]?.name ?? t.cardId;
      ctx.log(`时空扭曲盗墓贼：直到下回合获得“亡语：召唤 ${snap.isGolden ? '金色' : ''}${tName}（${snap.attack}/${snap.health}）”`);
      return true;
    },
    onDeathrattle: (ctx, self, idx) => {
      const raw = typeof self.customData.copiedGraveSnapshotJson === 'string' ? self.customData.copiedGraveSnapshotJson : '';
      let snap: { cardId: string; isGolden?: boolean; attack?: number; health?: number; keywords?: string[]; customData?: Record<string, string | number | boolean> } | null = null;
      if (raw) {
        try {
          snap = JSON.parse(raw);
        } catch {
          snap = null;
        }
      }
      const cid = snap?.cardId || String(self.customData.copiedGraveCardId ?? '');
      if (!cid) return;
      const cnt = scale(1, self.isGolden);
      for (let i = 0; i < cnt; i++) {
        ctx.summonAt(
          ctx.side,
          cid,
          idx + i,
          !!snap?.isGolden,
          snap
            ? {
                baseAttack: snap.attack,
                baseHealth: snap.health,
                baseKeywords: Array.isArray(snap.keywords) ? (snap.keywords as import('../types').Keyword[]) : undefined,
                customData: snap.customData ? { ...snap.customData } : undefined,
              }
            : undefined,
        );
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const raw = typeof self.customData.copiedGraveSnapshotJson === 'string' ? self.customData.copiedGraveSnapshotJson : '';
      let snap: { cardId: string; isGolden?: boolean; attack?: number; health?: number; keywords?: string[]; customData?: Record<string, string | number | boolean> } | null = null;
      if (raw) {
        try {
          snap = JSON.parse(raw);
        } catch {
          snap = null;
        }
      }
      const cid = snap?.cardId || String(self.customData.copiedGraveCardId ?? '');
      if (!cid) return;
      const cnt = scale(1, self.isGolden);
      for (let i = 0; i < cnt; i++) {
        const summoned = ctx.summonMinionInRecruit(ctx.player, cid, !!snap?.isGolden);
        if (summoned && snap) {
          if (typeof snap.attack === 'number') summoned.baseAttack = snap.attack;
          if (typeof snap.health === 'number') summoned.baseHealth = snap.health;
          if (Array.isArray(snap.keywords)) {
            summoned.baseKeywords = Array.from(new Set(snap.keywords as import('../types').Keyword[]));
          }
          if (snap.customData) {
            summoned.customData = { ...summoned.customData, ...snap.customData };
          }
        }
      }
    },
  },

  // === PIRATE (5) ===
  BG37_Giant_230: { // 时空扭曲爆破手: 战吼亡语进击获取上锁宝箱或提前1回合
    id: 'BG37_Giant_230',
    isRally: true,
    onBattlecry: (ctx, self) => {
      const chest = ctx.player.hand.find((h) => h.cardId === 'BG36_520t');
      if (chest) {
        if (!chest.customData) chest.customData = { turnsLeft: 5 };
        chest.customData.turnsLeft = Math.max(0, Number(chest.customData.turnsLeft ?? 5) - scale(1, self.isGolden));
        chest.textOverride = `无法使用。${chest.customData.turnsLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
      } else {
        ctx.addSpellToHand(ctx.player, 'BG36_520t', {
          nameOverride: '上锁宝箱',
          textOverride: '无法使用。5回合后，打开宝箱并随机获取一张具有类型的金色随从牌！',
          customData: { turnsLeft: 5 },
        });
      }
    },
    onAttack: (ctx, self) => {
      const chest = ctx.getPlayerHand(ctx.side).find((h) => h.cardId === 'BG36_520t');
      if (chest) {
        const dec = scale(1, self.isGolden);
        if (!chest.customData) chest.customData = { turnsLeft: 5 };
        chest.customData.turnsLeft = Math.max(0, Number(chest.customData.turnsLeft ?? 5) - dec);
        chest.textOverride = `无法使用。${chest.customData.turnsLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
        ctx.addPermanentDelta(ctx.side, {
          originUid: chest.uid,
          isHand: true,
          addAttack: 0,
          addHealth: 0,
          sourceName: '时空扭曲爆破手',
          customDataDelta: { turnsLeft: -dec },
        });
      } else {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG36_520t' });
      }
    },
    onDeathrattle: (ctx, self) => {
      const chest = ctx.getPlayerHand(ctx.side).find((h) => h.cardId === 'BG36_520t');
      if (chest) {
        const dec = scale(1, self.isGolden);
        if (!chest.customData) chest.customData = { turnsLeft: 5 };
        chest.customData.turnsLeft = Math.max(0, Number(chest.customData.turnsLeft ?? 5) - dec);
        chest.textOverride = `无法使用。${chest.customData.turnsLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
        ctx.addPermanentDelta(ctx.side, {
          originUid: chest.uid,
          isHand: true,
          addAttack: 0,
          addHealth: 0,
          sourceName: '时空扭曲爆破手',
          customDataDelta: { turnsLeft: -dec },
        });
      } else {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG36_520t' });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const chest = ctx.player.hand.find((h) => h.cardId === 'BG36_520t');
      if (chest) {
        if (!chest.customData) chest.customData = { turnsLeft: 5 };
        chest.customData.turnsLeft = Math.max(0, Number(chest.customData.turnsLeft ?? 5) - scale(1, self.isGolden));
        chest.textOverride = `无法使用。${chest.customData.turnsLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
      } else {
        ctx.addSpellToHand(ctx.player, 'BG36_520t', {
          nameOverride: '上锁宝箱',
          textOverride: '无法使用。5回合后，打开宝箱并随机获取一张具有类型的金色随从牌！',
          customData: { turnsLeft: 5 },
        });
      }
    },
  },
  BG34_Giant_001: { // 时空扭曲卖艺者: 战吼亡语下回合获得1枚铸币
    id: 'BG34_Giant_001',
    onBattlecry: (ctx, self) => { ctx.player.bonusGoldNextTurn += scale(1, self.isGolden); },
    onDeathrattle: (ctx, self) => { ctx.friendlyPlayer.bonusGoldNextTurn += scale(1, self.isGolden); },
    onOutOfCombatDeathrattle: (ctx, self) => { ctx.player.bonusGoldNextTurn += scale(1, self.isGolden); },
  },
  BG37_516: { // 时空扭曲刀客: 使命将15张牌置入手牌，本局酒馆法术额外+5/+5
    id: 'BG37_516',
    onCardAddedToHand: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      if (self.missionProgress >= 15) {
        self.missionCompleted = true;
        const b = scale(5, self.isGolden);
        ctx.player.persistentData.spellBonusAtk = Number(ctx.player.persistentData.spellBonusAtk ?? 0) + b;
        ctx.player.persistentData.spellBonusHp = Number(ctx.player.persistentData.spellBonusHp ?? 0) + b;
        ctx.log(`使命完成：时空扭曲刀客使你的酒馆法术永久 +${b}/+${b}！`);
      }
    },
    onCardAddedToHandInCombat: (ctx, self) => {
      if (self.originUid && !self.missionCompleted) {
        ctx.addPermanentDelta(ctx.side, {
          originUid: self.originUid,
          addAttack: 0,
          addHealth: 0,
          sourceName: '时空扭曲刀客',
          addMissionProgress: 1,
        });
      }
    },
  },
  BG34_Giant_208: { // 时空扭曲帕格: 每场战斗一次，当本随从攻击并消灭一个随从时，获取一份三连奖励。（金色：2份）
    id: 'BG34_Giant_208',
    onAfterDealDamage: (ctx, self, _target, _dmg, killed, _overkill, isAttack) => {
      if (!isAttack || !killed || self.customData.paggTriggered) return;
      self.customData.paggTriggered = true;
      const copies = scale(1, self.isGolden);
      for (let i = 0; i < copies; i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'TRIPLE_REWARD' });
      }
    },
  },
  BG34_Giant_589: { // 时空扭曲水手: 圣盾，刷新额外提供一个海盗（在 recruit.ts 联动）
    id: 'BG34_Giant_589',
  },

  // === QUILBOAR (5) ===
  BG34_Giant_305: { // 时空扭曲地卜师: 复仇(5)获取鲜血宝石且本局鲜血宝石+1/+1
    id: 'BG34_Giant_305',
    avengeThreshold: 5,
    onAvenge: (ctx, self) => {
      const b = scale(1, self.isGolden);
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.bloodGemBonusHp = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusHp ?? 0) + b;
      for (let i = 0; i < b; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG20_GEM' });
    },
  },
  BG34_Giant_306: { // 时空扭曲爵士乐手: 亡语本局鲜血宝石+3生命值
    id: 'BG34_Giant_306',
    onDeathrattle: (ctx, self) => {
      ctx.friendlyPlayer.persistentData.bloodGemBonusHp = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusHp ?? 0) + scale(3, self.isGolden);
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      ctx.player.persistentData.bloodGemBonusHp = Number(ctx.player.persistentData.bloodGemBonusHp ?? 0) + scale(3, self.isGolden);
    },
  },
  BG34_Giant_069: { // 时空扭曲吹笛人: 受伤本局鲜血宝石+1攻击（每场战斗限3次）
    id: 'BG34_Giant_069',
    onCombatDamaged: (ctx, self) => {
      const used = Number(self.customData.piperHits ?? 0);
      if (used >= 3) return;
      self.customData.piperHits = used + 1;
      ctx.friendlyPlayer.persistentData.bloodGemBonusAtk = Number(ctx.friendlyPlayer.persistentData.bloodGemBonusAtk ?? 0) + scale(1, self.isGolden);
    },
  },
  BG37_Giant_815: { // 时空扭曲野猪预言者: 嘲讽，使用野猪人后获取鲜血宝石并对自身使用
    id: 'BG37_Giant_815',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'QUILBOAR', ctx.catalog)) return;
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG20_GEM');
      ctx.applyBloodGem(ctx.player, self, n, { sourceName: '时空扭曲野猪预言者' });
    },
  },
  BG37_Giant_816: { // 时空扭曲废料铁匠: 战吼亡语获取关键词鲜血宝石
    id: 'BG37_Giant_816',
    onBattlecry: (ctx, self) => {
      const gems = ['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn'];
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, pickRandom(ctx.rng, gems)!);
    },
    onDeathrattle: (ctx, self) => {
      const gems = ['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn'];
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pickRandom(ctx.rng, gems)! });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const gems = ['BG20_GEM_Taunt', 'BG20_GEM_DivineShield', 'BG20_GEM_Reborn'];
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, pickRandom(ctx.rng, gems)!);
    },
  },

  // === UNDEAD (4) ===
  BG34_Giant_081: { // 时空扭曲群居蛛魔: 受到伤害本局亡灵+1攻击力
    id: 'BG34_Giant_081',
    onCombatDamaged: (ctx, self) => {
      ctx.friendlyPlayer.persistentData.undeadArmyAtk = Number(ctx.friendlyPlayer.persistentData.undeadArmyAtk ?? 0) + scale(1, self.isGolden);
    },
  },
  BG34_Giant_590: { // 时空扭曲烂肠: 亡语召唤并获取随机亡灵
    id: 'BG34_Giant_590',
    onDeathrattle: (ctx, self, idx) => {
      const pool = ctx.catalog.minions.filter((m) => m.races.includes('UNDEAD') && m.techLevel <= ctx.friendlyPlayer.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) {
          ctx.summonAt(ctx.side, p.id, idx + i, false);
          ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: p.id });
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter((m) => (m.races.includes('UNDEAD') || m.races.includes('ALL')) && m.techLevel <= ctx.player.tavernTier);
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        const p = pickRandom(ctx.rng, pool);
        if (p) {
          ctx.summonMinionInRecruit(ctx.player, p.id, false);
          ctx.addMinionToHand(ctx.player, p.id, false);
        }
      }
    },
  },
  BG34_Giant_204: { // 时空扭曲匪贼: 嘲讽复生亡语获取酒馆币
    id: 'BG34_Giant_204',
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG28_810' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) ctx.addSpellToHand(ctx.player, 'BG28_810');
    },
  },
  BG34_Giant_082: { // 时空扭曲回收师: 复仇(4)铸币上限+1
    id: 'BG34_Giant_082',
    avengeThreshold: 4,
    onAvenge: (ctx, self) => {
      ctx.friendlyPlayer.persistentData.combatBonusMaxGold =
        Number(ctx.friendlyPlayer.persistentData.combatBonusMaxGold ?? 0) + scale(1, self.isGolden);
    },
  },
};

void findAnyMinionByUid;
void getMinionKeywords;
void getSpellStatBonus;
void hasKeyword;
void buffTavernCurrent;
