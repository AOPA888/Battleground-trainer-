import { countDistinctBonusKeywords, hasTribe } from '../enchantments';
import { isMinionLegalForLobby } from '../pool';
import { pickRandom } from '../rng';
import { addPermBuff, buffAllFriendly, buffTavernCurrent, buffTavernPermanent, pickElementalInvocationId, scale } from './helpers';
import type { MinionScript } from './registry';

/**
 * Milestone 1 - Elementals (Patch 37.2 live pool)
 */
export const ELEMENTAL_SCRIPTS: Record<string, MinionScript> = {
  // T1: 爆裂飓风 (2/1) 圣盾，风怒
  BGS_119: {
    id: 'BGS_119',
  },
  // T1: 沙丘土著 (3/3) 战吼：使酒馆中的元素在本局对战中获得+1/+1。
  BG31_815: {
    id: 'BG31_815',
    onBattlecry: (ctx, self) => {
      const b = scale(1, self.isGolden);
      buffTavernPermanent(ctx.player, b, b, 'ELEMENTAL');
      buffTavernCurrent(ctx, ctx.player, b, b, '沙丘土著', 'ELEMENTAL');
    },
  },
  // T2: 冰雪投球手 (3/4) 出售时：使你的随从获得+1生命值。提升你此后投球手的效果。
  BG31_818: {
    id: 'BG31_818',
    onSell: (ctx, self) => {
      const cur = Number(ctx.player.persistentData.ballerHp ?? ctx.player.persistentData.ballerAtk ?? 1);
      buffAllFriendly(ctx, ctx.player, 0, cur * scale(1, self.isGolden), '冰雪投球手');
      const next = cur + scale(1, self.isGolden);
      ctx.player.persistentData.ballerAtk = next;
      ctx.player.persistentData.ballerHp = next;
    },
  },
  // T2: 火焰投球手 (4/3) 出售时：使你的随从获得+1攻击力。提升你此后投球手的效果。
  BG31_816: {
    id: 'BG31_816',
    onSell: (ctx, self) => {
      const cur = Number(ctx.player.persistentData.ballerAtk ?? ctx.player.persistentData.ballerHp ?? 1);
      buffAllFriendly(ctx, ctx.player, cur * scale(1, self.isGolden), 0, '火焰投球手');
      const next = cur + scale(1, self.isGolden);
      ctx.player.persistentData.ballerAtk = next;
      ctx.player.persistentData.ballerHp = next;
    },
  },
  // T2: 商贩元素 (3/3) 当你出售本随从时，获取一张3/3的元素牌。（金色：两张）
  BGS_115: {
    id: 'BGS_115',
    onSell: (ctx, self) => {
      const count = scale(1, self.isGolden);
      for (let i = 0; i < count; i++) {
        ctx.addMinionToHand(ctx.player, 'BGS_115t', false);
      }
    },
  },
  // T3: 海啸冲浪者 (3/3) 在你的回合结束时，随机获取一张元素祈咒。
  BG37_015: {
    id: 'BG37_015',
    onEndOfTurn: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, pickElementalInvocationId(ctx.rng));
    },
  },
  // T3: 飘荡灯神 (6/5) 每当一个友方随从获得一个额外关键词，获得+3/+4。
  BG37_887: {
    id: 'BG37_887',
    onFriendlyBonusKeywordGained: (ctx, self) => {
      addPermBuff(ctx, self, scale(3, self.isGolden), scale(4, self.isGolden), '飘荡灯神');
    },
  },
  // T3: 野火元素 (6/3) 攻击消灭随从后，对一个相邻敌人造成超杀伤害。
  BGS_126: {
    id: 'BGS_126',
    onAfterDealDamage: (ctx, self, target, _dmg, killed, overkill, isAttack) => {
      if (!isAttack || !killed || overkill <= 0) return;
      const idx = ctx.enemyBoard.indexOf(target);
      if (idx < 0) return;
      const neighbors = [];
      if (idx > 0 && !ctx.enemyBoard[idx - 1].markedForDeath) neighbors.push(ctx.enemyBoard[idx - 1]);
      if (idx < ctx.enemyBoard.length - 1 && !ctx.enemyBoard[idx + 1].markedForDeath) neighbors.push(ctx.enemyBoard[idx + 1]);
      const oppSide = ctx.side === 'A' ? 'B' : 'A';
      if (self.isGolden) {
        for (const n of neighbors) ctx.dealDamageToMinion(oppSide, n, overkill, ctx.side, self, false);
      } else {
        const picked = pickRandom(ctx.rng, neighbors);
        if (picked) ctx.dealDamageToMinion(oppSide, picked, overkill, ctx.side, self, false);
      }
    },
  },
  // T3: 幼体水波 (3/1) 亡语：在本局对战中，在酒馆刷新后，使酒馆中一个随机随从获得+6/+6。
  BG34_856: {
    id: 'BG34_856',
    onDeathrattle: (ctx, self) => {
      const b = scale(6, self.isGolden);
      ctx.friendlyPlayer.persistentData.refreshRandomBuffAtk = Number(ctx.friendlyPlayer.persistentData.refreshRandomBuffAtk ?? 0) + b;
      ctx.friendlyPlayer.persistentData.refreshRandomBuffHp = Number(ctx.friendlyPlayer.persistentData.refreshRandomBuffHp ?? 0) + b;
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const b = scale(6, self.isGolden);
      ctx.player.persistentData.refreshRandomBuffAtk = Number(ctx.player.persistentData.refreshRandomBuffAtk ?? 0) + b;
      ctx.player.persistentData.refreshRandomBuffHp = Number(ctx.player.persistentData.refreshRandomBuffHp ?? 0) + b;
    },
  },
  // T4: 爆焰灯神 (5/5) 战吼：在本局对战中，在酒馆刷新后，使酒馆中一个随机随从获得+10/+10。
  BG34_865: {
    id: 'BG34_865',
    onBattlecry: (ctx, self) => {
      const b = scale(10, self.isGolden);
      ctx.player.persistentData.refreshRandomBuffAtk = Number(ctx.player.persistentData.refreshRandomBuffAtk ?? 0) + b;
      ctx.player.persistentData.refreshRandomBuffHp = Number(ctx.player.persistentData.refreshRandomBuffHp ?? 0) + b;
    },
  },
  // T4: 酒馆旋风 (2/2) 战吼：随机获取一张元素牌。
  BGS_123: {
    id: 'BGS_123',
    onBattlecry: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => m.races.includes('ELEMENTAL') && m.techLevel <= ctx.player.tavernTier && m.id !== self.cardId && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.addMinionToHand(ctx.player, pick.id, false);
      }
    },
  },
  // T4: 空气投球手 (6/6) 当你出售本随从时，使你的随从获得+2/+2。提升你此后投球手的效果。
  BG36_181: {
    id: 'BG36_181',
    onSell: (ctx, self) => {
      const base = Number(ctx.player.persistentData.ballerAtk ?? ctx.player.persistentData.ballerHp ?? 1);
      const val = base + 1;
      buffAllFriendly(ctx, ctx.player, val * scale(1, self.isGolden), val * scale(1, self.isGolden), '空气投球手');
      const next = base + scale(1, self.isGolden);
      ctx.player.persistentData.ballerAtk = next;
      ctx.player.persistentData.ballerHp = next;
    },
  },
  // T4: 魔网浮灵 (4/6) 战吼，亡语：获取一张奥术吸收。
  BG35_881: {
    id: 'BG35_881',
    onBattlecry: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG35_911');
    },
    onDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: 'BG35_911' });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG35_911');
    },
  },
  // T4: 热火舞者 (4/4) 战吼，亡语：随机获取一张元素祈咒。
  BG37_016: {
    id: 'BG37_016',
    onBattlecry: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, pickElementalInvocationId(ctx.rng));
    },
    onDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.queueHandCard(ctx.side, { kind: 'SPELL', cardId: pickElementalInvocationId(ctx.rng) });
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, pickElementalInvocationId(ctx.rng));
    },
  },
  // T4: 整蛊灶火 (7/7) 使命：一旦友方随从获得额外关键词总计8次，获取一张惊喜元素。
  BG37_886: {
    id: 'BG37_886',
    onFriendlyBonusKeywordGained: (ctx, self) => {
      if (self.missionCompleted) return;
      self.missionProgress += 1;
      if (self.missionProgress >= 8) {
        self.missionCompleted = true;
        const count = scale(1, self.isGolden);
        for (let i = 0; i < count; i++) {
          ctx.addMinionToHand(ctx.player, 'BG26_175', false);
        }
        ctx.log(`使命完成：整蛊灶火获取了${count}张惊喜元素！`);
      }
    },
  },
  // T5: 观潮元素 (4/9) 回合结束时：使你的元素获得+4/+3。每有一个不同的额外关键词重复一次。
  BG37_883: {
    id: 'BG37_883',
    onEndOfTurn: (ctx, self) => {
      const repeat = 1 + countDistinctBonusKeywords(ctx.player.board);
      const a = 4 * scale(1, self.isGolden) * repeat;
      const h = 3 * scale(1, self.isGolden) * repeat;
      buffAllFriendly(ctx, ctx.player, a, h, '观潮元素', (m) => hasTribe(m, 'ELEMENTAL', ctx.catalog));
    },
  },
  // T5: 活化艾泽里特 (6/6) 每当你施放一个酒馆法术，使酒馆中的元素在本局对战中获得+3/+3。
  BG28_707: {
    id: 'BG28_707',
    onCastSpell: (ctx, self) => {
      const b = scale(3, self.isGolden);
      buffTavernPermanent(ctx.player, b, b, 'ELEMENTAL');
      buffTavernCurrent(ctx, ctx.player, b, b, '活化艾泽里特', 'ELEMENTAL');
    },
  },
  // T5: 空气亡魂 (3/6) 在你花掉7枚铸币后，施放乘借东风。
  BG34_858: {
    id: 'BG34_858',
    onGoldSpent: (ctx, self, amount) => {
      let spent = Number(self.customData.goldSpent ?? 0) + amount;
      while (spent >= 7) {
        spent -= 7;
        for (let i = 0; i < scale(1, self.isGolden); i++) {
          ctx.castSpellEffect(ctx.player, 'BG34_444', undefined, true);
        }
      }
      self.customData.goldSpent = spent;
    },
  },
  // T5: 雷霆骑士 (5/5) 当你出售本随从时，获取一张号令元素。
  BG37_013: {
    id: 'BG37_013',
    onSell: (ctx, self) => {
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) ctx.addSpellToHand(ctx.player, 'BG37_894');
    },
  },
  // T5: 温和的灯神 (5/6) 嘲讽。亡语：随机获取一张元素牌。
  BGS_121: {
    id: 'BGS_121',
    onDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => m.races.includes('ELEMENTAL') && m.techLevel <= ctx.friendlyPlayer.tavernTier && isMinionLegalForLobby(m, ctx.activeTribes),
      );
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.queueHandCard(ctx.side, { kind: 'MINION', cardId: pick.id });
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const pool = ctx.catalog.minions.filter(
        (m) => (m.races.includes('ELEMENTAL') || m.races.includes('ALL')) && m.techLevel <= ctx.player.tavernTier && isMinionLegalForLobby(m, ctx.state.activeTribes),
      );
      const n = scale(1, self.isGolden);
      for (let i = 0; i < n; i++) {
        const pick = pickRandom(ctx.rng, pool);
        if (pick) ctx.addMinionToHand(ctx.player, pick.id, false);
      }
    },
  },
  // T6: 裂地元素 (9/3) 亡语：使你的元素获得+3/+2。（每使用过一张元素牌都会提升！）
  BG37_014: {
    id: 'BG37_014',
    onDeathrattle: (ctx, self) => {
      const played = Number(ctx.friendlyPlayer.persistentData.totalElementalsPlayed ?? 0);
      const a = (3 + played) * scale(1, self.isGolden);
      const h = (2 + played) * scale(1, self.isGolden);
      for (const ally of ctx.friendlyBoard) {
        if (hasTribe(ally, 'ELEMENTAL', ctx.catalog)) {
          ctx.addCombatBuff(ctx.side, ally, a, h, '裂地元素');
        }
      }
    },
    onOutOfCombatDeathrattle: (ctx, self) => {
      const played = Number(ctx.player.persistentData.totalElementalsPlayed ?? 0);
      const a = (3 + played) * scale(1, self.isGolden);
      const h = (2 + played) * scale(1, self.isGolden);
      for (const ally of ctx.player.board) {
        if (hasTribe(ally, 'ELEMENTAL', ctx.catalog)) {
          addPermBuff(ctx, ally, a, h, '裂地元素');
        }
      }
    },
  },
  // T6: 沙漠决斗者 (6/6) 每当一个友方随从获得一个额外关键词，使你的随从获得+6/+6。
  BG37_888: {
    id: 'BG37_888',
    onFriendlyBonusKeywordGained: (ctx, self) => {
      const b = scale(6, self.isGolden);
      buffAllFriendly(ctx, ctx.player, b, b, '沙漠决斗者');
    },
  },
  // T6: 无羁雷暴 (3/9) 在你使用3张元素牌后，获得酒馆中生命值最高的随从的属性值。
  BG36_352: {
    id: 'BG36_352',
    onAnyMinionPlayed: (ctx, self, played) => {
      if (!hasTribe(played, 'ELEMENTAL', ctx.catalog)) return;
      const cnt = Number(self.customData.elCnt ?? 0) + 1;
      if (cnt >= 3) {
        self.customData.elCnt = 0;
        const mOffers = ctx.player.shop.filter((o) => o.kind === 'MINION' && o.minion);
        if (mOffers.length === 0) return;
        const best = mOffers.slice().sort((a, b) => {
          const ah = (a.minion?.baseHealth ?? 0) + (a.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
          const bh = (b.minion?.baseHealth ?? 0) + (b.minion?.permanentEnchantments.reduce((s, e) => s + e.health, 0) ?? 0);
          return bh - ah;
        })[0];
        if (best?.minion) {
          const atk = best.minion.baseAttack + best.minion.permanentEnchantments.reduce((s, e) => s + e.attack, 0);
          const hp = best.minion.baseHealth + best.minion.permanentEnchantments.reduce((s, e) => s + e.health, 0);
          addPermBuff(ctx, self, atk * scale(1, self.isGolden), hp * scale(1, self.isGolden), '无羁雷暴');
        }
      } else {
        self.customData.elCnt = cnt;
      }
    },
  },
};
