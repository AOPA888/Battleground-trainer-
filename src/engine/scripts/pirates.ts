import { computeEffectiveStats, hasTribe } from '../enchantments';
import { isMinionLegalForLobby } from '../pool';
import { pickRandom, sampleWithoutReplacement } from '../rng';
import type { PlayerState } from '../types';
import { addPermBuff, buffAllFriendly, buffRandomFriendly, findAnyMinionByUid, findMinionByUid, pickRandomBountyId, scale } from './helpers';
import type { MinionScript, RecruitContext } from './registry';

export function openLockedChestInHand(ctx: RecruitContext, player: PlayerState, chestIndex: number): void {
  if (chestIndex < 0 || chestIndex >= player.hand.length) return;
  player.hand.splice(chestIndex, 1);
  const tribalMinions = ctx.catalog.minions.filter(
    (d) => d.races.length > 0 && d.techLevel <= player.tavernTier && isMinionLegalForLobby(d, ctx.state.activeTribes),
  );
  const picked = pickRandom(ctx.rng, tribalMinions);
  if (picked) {
    ctx.addMinionToHand(player, picked.id, true, { checkTriple: false, allowOverflow: true });
    ctx.log(`上锁宝箱开启！获得金色 ${picked.name}`);
  }
}

export function advanceOrGrantLockedChest(ctx: RecruitContext, player: PlayerState, decrement = 1): void {
  const existingIdx = player.hand.findIndex((h) => h.cardId === 'BG36_520t');
  if (existingIdx >= 0) {
    const existing = player.hand[existingIdx];
    if (!existing.customData) existing.customData = { turnsLeft: 5 };
    const nextLeft = Number(existing.customData.turnsLeft ?? 5) - decrement;
    if (nextLeft <= 0) {
      openLockedChestInHand(ctx, player, existingIdx);
    } else {
      existing.customData.turnsLeft = nextLeft;
      existing.textOverride = `无法使用。${nextLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
    }
    return;
  }
  ctx.addCardToHand(player, {
    uid: ctx.nextUid('chest'),
    kind: 'CUSTOM_SPELL',
    cardId: 'BG36_520t',
    cost: 0,
    nameOverride: '上锁宝箱',
    textOverride: '无法使用。5回合后，打开宝箱并随机获取一张具有类型的金色随从牌！',
    customData: { turnsLeft: 5 },
  });
}

/**
 * Milestone 1 - Pirates (Patch 37.2 live pool)
 */
export const PIRATE_SCRIPTS: Record<string, MinionScript> = {
  // T1: 夺金健将 (2/2) 圣盾。本随从始终为金色，但不会获取三连奖励。
  BG32_236: {
    id: 'BG32_236',
    alwaysGoldenNoReward: true,
  },
  // T1: 廉价船员 (2/2) 嘲讽。本随从消耗的铸币为（2）枚。
  BG37_238: {
    id: 'BG37_238',
    customBuyCost: 2,
  },
  // T2: 恶意砍价者 (3/4) 在你的回合开始时，随机使酒馆中两张牌的消耗减少（1）枚。
  BG37_031: {
    id: 'BG37_031',
    onStartOfTurn: (ctx, self) => {
      const picks = sampleWithoutReplacement(ctx.rng, ctx.player.shop, 2);
      const disc = scale(1, self.isGolden);
      for (const offer of picks) {
        offer.cost = Math.max(0, offer.cost - disc);
      }
    },
  },
  // T2: 豪壮的火炮手 (1/7) 使命：在你的回合结束时本随从具有6点或以上攻击力，即可使你的铸币上限提高1枚。
  BG37_314: {
    id: 'BG37_314',
    onMissionCheck: (ctx, self, event) => {
      if (event !== 'END_OF_TURN' || self.missionCompleted) return;
      const st = computeEffectiveStats(self, ctx.player, ctx.player.board, false, ctx.catalog);
      if (st.attack >= 6) {
        self.missionCompleted = true;
        ctx.player.bonusMaxGold += scale(1, self.isGolden);
        ctx.log(`使命完成：豪壮的火炮手使你的铸币上限 +${scale(1, self.isGolden)}`);
      }
    },
  },
  // T2: 锈水爆破手 (3/2) 战吼：获取一张上锁宝箱。如果你已有宝箱，改为使其提前1回合打开。
  BG36_520: {
    id: 'BG36_520',
    onBattlecry: (ctx, self) => {
      advanceOrGrantLockedChest(ctx, ctx.player, scale(1, self.isGolden));
    },
  },
  // T3: 冲浪的希尔梵 (3/5) 回合结束时：使相邻随从获得+2攻击力。每有一个友方金色随从，重复一次。
  BG32_235: {
    id: 'BG32_235',
    onEndOfTurn: (ctx, self) => {
      const idx = ctx.player.board.indexOf(self);
      if (idx < 0) return;
      const goldenCount = ctx.player.board.filter((m) => m.isGolden).length;
      const repeat = 1 + goldenCount;
      const atk = scale(2, self.isGolden) * repeat;
      if (idx > 0) addPermBuff(ctx, ctx.player.board[idx - 1], atk, 0, '冲浪的希尔梵');
      if (idx < ctx.player.board.length - 1) addPermBuff(ctx, ctx.player.board[idx + 1], atk, 0, '冲浪的希尔梵');
    },
  },
  // T3: 铐住的哗变者 (6/3) 亡语：获取一张上锁宝箱。如果你已有宝箱，改为使其提前1回合打开。（金色：提前2回合）
  BG36_521: {
    id: 'BG36_521',
    onDeathrattle: (ctx, self) => {
      const hand = ctx.getPlayerHand(ctx.side);
      const existing = hand.find((h) => h.cardId === 'BG36_520t');
      if (existing) {
        if (!existing.customData) existing.customData = { turnsLeft: 5 };
        const dec = scale(1, self.isGolden);
        existing.customData.turnsLeft = Math.max(0, Number(existing.customData.turnsLeft ?? 5) - dec);
        existing.textOverride = `无法使用。${existing.customData.turnsLeft}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
        ctx.addPermanentDelta(ctx.side, {
          originUid: existing.uid,
          isHand: true,
          addAttack: 0,
          addHealth: 0,
          sourceName: '铐住的哗变者',
          customDataDelta: { turnsLeft: -dec },
        });
        return;
      }
      ctx.queueHandCard(ctx.side, {
        kind: 'SPELL',
        cardId: 'BG36_520t',
      });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      advanceOrGrantLockedChest(ctx, ctx.player, scale(1, self.isGolden));
    },
  },
  // T3: 佩吉·斯特迪伯 (2/2) 每当一张卡牌被置入你的手牌，使另一个友方海盗获得+2/+2。（金色：触发两次）
  BG25_032: {
    id: 'BG25_032',
    onCardAddedToHand: (ctx, self) => {
      const times = scale(1, self.isGolden);
      for (let i = 0; i < times; i++) {
        buffRandomFriendly(ctx, ctx.player, 2, 2, '佩吉·斯特迪伯', (m) => hasTribe(m, 'PIRATE', ctx.catalog), self.uid);
      }
    },
    onCardAddedToHandInCombat: (ctx, self) => {
      const pirates = ctx.friendlyBoard.filter((m) => m.uid !== self.uid && hasTribe(m, 'PIRATE', ctx.catalog));
      const times = scale(1, self.isGolden);
      for (let i = 0; i < times; i++) {
        const pick = pickRandom(ctx.rng, pirates);
        if (pick) ctx.addCombatBuff(ctx.side, pick, 2, 2, '佩吉·斯特迪伯');
      }
    },
  },
  // T3: 时空船长钩尾 (1/4 DRAGON/PIRATE) 每当你施放一个酒馆法术，使你的随从获得+1攻击力。
  BG27_005: {
    id: 'BG27_005',
    onCastSpell: (ctx, self) => {
      buffAllFriendly(ctx, ctx.player, scale(1, self.isGolden), 0, '时空船长钩尾');
    },
  },
  // T3: 无情的追猎者 (4/3) 出售时：刷新酒馆，额外加入两张消耗为（1）的悬赏令。
  BG37_232: {
    id: 'BG37_232',
    onSell: (ctx, self) => {
      ctx.refreshShopInternal(ctx.player, true);
      for (let i = 0; i < scale(2, self.isGolden); i++) {
        const bId = pickRandomBountyId(ctx.rng);
        ctx.player.shop.push({
          uid: ctx.nextUid('bounty'),
          kind: 'SPELL',
          cardId: bId,
          cost: 1,
          frozen: false,
        });
      }
    },
  },
  // T4: 刀剑收藏家 (3/2) 顺劈（在 enchantments.ts baseKeywords 中赋予 CLEAVE）
  BG26_817: {
    id: 'BG26_817',
  },
  // T4: 顶尖大盗 (4/6) 进击：随机获取一张悬赏令。
  BG33_822: {
    id: 'BG33_822',
    onAttack: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pickRandomBountyId(ctx.rng) });
      }
    },
  },
  // T4: 火药运输工 (2/5) 每当你花掉5枚铸币，使你的海盗获得+3/+1。
  BG26_810: {
    id: 'BG26_810',
    onGoldSpent: (ctx, self, amount) => {
      let spent = Number(self.customData.goldSpent ?? 0) + amount;
      while (spent >= 5) {
        spent -= 5;
        buffAllFriendly(ctx, ctx.player, scale(3, self.isGolden), scale(1, self.isGolden), '火药运输工', (m) => hasTribe(m, 'PIRATE', ctx.catalog));
      }
      self.customData.goldSpent = spent;
    },
  },
  // T4: 苦情民谣歌手 (3/4) 战吼：使一个海盗获得+2生命值。（在本回合中你每花费一枚铸币都会提升！）
  BG26_814: {
    id: 'BG26_814',
    needsTarget: 'any_pirate',
    onBattlecry: (ctx, self, targetUid) => {
      const target = findAnyMinionByUid(ctx.player, targetUid) ?? pickRandom(ctx.rng, ctx.player.board.filter((m) => hasTribe(m, 'PIRATE', ctx.catalog)));
      if (!target) return;
      const hp = (2 + ctx.player.turnCounters.goldSpent) * scale(1, self.isGolden);
      addPermBuff(ctx, target, 0, hp, '苦情民谣歌手');
    },
  },
  // T4: 违规的银行职员 (5/6) 发动（1）：酒馆中卡牌消耗的铸币减少（1）枚。
  BG37_231: {
    id: 'BG37_231',
    activateCost: 1,
    onActivate: (ctx, self) => {
      const dec = scale(1, self.isGolden);
      for (const offer of ctx.player.shop) {
        offer.cost = Math.max(0, offer.cost - dec);
      }
      ctx.log(`违规的银行职员使酒馆所有卡牌消耗减少 ${dec} 枚`);
      return true;
    },
  },
  // T5: 船难海贼 (5/4) 战吼，亡语：随机获取一张悬赏令。
  BG33_821: {
    id: 'BG33_821',
    onBattlecry: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, pickRandomBountyId(ctx.rng));
      }
    },
    onDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pickRandomBountyId(ctx.rng) });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      for (let i = 0; i < scale(1, self.isGolden); i++) {
        ctx.addSpellToHand(ctx.player, pickRandomBountyId(ctx.rng));
      }
    },
  },
  // T5: 骄傲的私掠者 (8/8) 你的悬赏令会施放两次。（在 recruit.ts getBountyMultiplier 生效）
  BG33_825: {
    id: 'BG33_825',
  },
  // T5: 自由斗士 (6/6) 每当你购买消耗为（2）或以下的牌，使你的海盗获得+5/+5。
  BG37_033: {
    id: 'BG37_033',
    onAnyMinionBought: (ctx, self, _bought, costPaid) => {
      if (costPaid <= 2) {
        const b = scale(5, self.isGolden);
        buffAllFriendly(ctx, ctx.player, b, b, '自由斗士', (m) => hasTribe(m, 'PIRATE', ctx.catalog));
      }
    },
  },
  // T6: 空军上将罗杰斯 (6/10) 在你花掉10枚铸币后，随机获取一张悬赏令。
  BG33_823: {
    id: 'BG33_823',
    onGoldSpent: (ctx, self, amount) => {
      let spent = Number(self.customData.goldSpent ?? 0) + amount;
      while (spent >= 10) {
        spent -= 10;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.addSpellToHand(ctx.player, pickRandomBountyId(ctx.rng));
        }
      }
      self.customData.goldSpent = spent;
    },
  },
  // T6: 老迈的船长 (6/6) 每当你施放一个酒馆法术，使你的海盗获得+3/+2。
  BG33_826: {
    id: 'BG33_826',
    onCastSpell: (ctx, self) => {
      buffAllFriendly(ctx, ctx.player, scale(3, self.isGolden), scale(2, self.isGolden), '老迈的船长', (m) => hasTribe(m, 'PIRATE', ctx.catalog));
    },
  },
  // T6: 掠夺大师钩牙 (8/8) 在你发现一张牌后，使你的其他海盗获得+2/+2。（每使用过一张金色随从牌都会提升！）
  // goldenPlayedCount is tracked match-wide inside recruit.ts playHandCard
  BG36_344: {
    id: 'BG36_344',
    onDiscover: (ctx, self) => {
      const b = (2 + Number(ctx.player.persistentData.goldenPlayedCount ?? 0)) * scale(1, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '掠夺大师钩牙', (m) => m.uid !== self.uid && hasTribe(m, 'PIRATE', ctx.catalog));
    },
  },
};
