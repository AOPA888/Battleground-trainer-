import enCardsRaw from '../data/en-cards.json';
import { countDistinctBonusKeywords, lookupMinionDef, lookupSpellDef } from './enchantments';
import { formatDenathriusHeroPowerText } from './quests';
import { formatSpecial6HeroPowerText } from './scripts/heroesSpecial6';
import { getSpellStatBonus } from './scripts/helpers';
import type { ActiveCatalog, HandCard, MinionInstance, PlayerState } from './types';

const EN_CARDS = enCardsRaw as Record<string, { n: string; t?: string; gt?: string; hpn?: string; hpt?: string }>;
const DG_LABEL_EN: Record<string, string> = {
  '坚韧刚毅': 'Fortitude',
  '鹰身人之爪': "Harpy's Talons",
  '死亡之口': 'Jaws of Death',
  '同类亲和': 'Affinity',
  '锋锐之剑': 'Sharpened Sword',
  '坚实之盾': 'Toughened Shield',
  '稳健成长': 'Steady Growth',
  '时光倒转': 'Time Turning',
  '时空倒转': 'Time Turning',
  '隐秘鬼祟': 'Furtiveness',
  '鲜血连结': 'Consanguinity',
  '刷新眼界': 'Fresh Perspective',
  '不断复制': 'Replication',
  '战争之痕': 'Battle Scars',
  '死亡之拥': "Death's Embrace",
  '法术虹吸': 'Spell Siphon',
  '镀金随从': 'Gilding',
  '双重幻象': 'Double Vision',
  '托雷斯的祝福': "Toreth's Blessing",
  '融合怪': 'Amalgamation',
  '磁性极化': 'Polarization',
  '秘法精华': 'Mystic Essence',
  '神秘精华': 'Mystic Essence',
  '泰蕾苟萨的祝福': "Tarecgosa's Blessing",
  '泰蕾苟萨': "Tarecgosa's Blessing",
  '敏捷灵动': 'Dexterity',
  '正在孵化': 'Incubating',
  '吼声回荡': 'Echoing Voice',
  '进攻献祭': 'Offensive Sacrifice',
  '防御献祭': 'Defensive Sacrifice',
  '超凡脱俗': 'Transcendence',
  '倾心于左': 'Admiration',
  '暴烈毒性': 'Toxicity',
  '魅力感召': 'Charisma',
  '顽强抗性': 'Resistance',
  '敌意难息': 'Hostility',
  '魔像秘术': 'Golemancy',
  '魔像制作': 'Golemancy',
  '回荡恐怖': 'Persisting Horror',
  '泰坦之力': 'Titanic Strength',
  '无懈可击': 'Invulnerability',
};

function sc(base: number, isGolden?: boolean): number {
  return isGolden ? base * 2 : base;
}

/**
 * Computes real-time dynamic card text (live counters, remaining counts, scaling buffs)
 * for minions, spells (including Blood Gems), and hero powers.
 */
export function getDynamicMinionText(
  minion: MinionInstance,
  player: PlayerState | undefined,
  catalog: ActiveCatalog,
  baseText: string,
  lang: 'zh' | 'en' = 'zh',
): string {
  const enDef = EN_CARDS[minion.cardId];
  const resolvedBase = lang === 'en' && enDef ? ((minion.isGolden && enDef.gt) ? enDef.gt : (enDef.t ?? baseText)) : baseText;
  const core = lang === 'en'
    ? getDynamicMinionEnglishText(minion, player, catalog, resolvedBase)
    : getDynamicMinionCoreText(minion, player, catalog, baseText);
  const dgLabel = typeof minion.customData.darkGiftLabel === 'string' ? minion.customData.darkGiftLabel : '';
  const dgDesc = typeof minion.customData.darkGiftDesc === 'string' ? minion.customData.darkGiftDesc : '';
  if (dgLabel && !core.includes('黑暗之赐·') && !core.includes('Dark Gift ·')) {
    if (lang === 'en') {
      const enLbl = DG_LABEL_EN[dgLabel] ?? dgLabel;
      return `${core}\n🌑 Dark Gift · ${enLbl}`;
    }
    return `${core}\n🌑 黑暗之赐·${dgLabel}：${dgDesc}`;
  }
  return core;
}

function getDynamicMinionEnglishText(
  minion: MinionInstance,
  player: PlayerState | undefined,
  catalog: ActiveCatalog,
  baseText: string,
): string {
  const g = minion.isGolden;
  const cd = minion.customData;
  const pd = player?.persistentData ?? {};
  const tc = player?.turnCounters;

  switch (minion.cardId) {
    case 'BG26_814': {
      const spent = tc?.goldSpent ?? 0;
      const hp = (2 + spent) * sc(1, g);
      return `Battlecry: Give a Pirate +${hp} Health. (${spent} Gold spent this turn)`;
    }
    case 'BG33_823': {
      const rem = Math.max(1, 10 - (Number(cd.goldSpent ?? 0) % 10));
      return `${baseText.replace(/\([^)]*left!?\)/i, '').trim()} (${rem} left!)`;
    }
    case 'BG26_810': {
      const rem = Math.max(1, 5 - (Number(cd.goldSpent ?? 0) % 5));
      return `${baseText.replace(/\([^)]*left!?\)/i, '').trim()} (${rem} left!)`;
    }
    case 'BG31_818': {
      const hp = Number(pd.ballerHp ?? 1) * sc(1, g);
      return `When you sell this, give your minions +${hp} Health. Improve your future Ballers.`;
    }
    case 'BG31_816': {
      const atk = Number(pd.ballerAtk ?? 1) * sc(1, g);
      return `When you sell this, give your minions +${atk} Attack. Improve your future Ballers.`;
    }
    case 'BG36_181': {
      const atk = (Number(pd.ballerAtk ?? 1) + 1) * sc(1, g);
      const hp = (Number(pd.ballerHp ?? 1) + 1) * sc(1, g);
      return `When you sell this, give your minions +${atk}/+${hp}. Improve your future Ballers.`;
    }
    case 'BG24_715': {
      const tier = Math.min(6, Number(cd.scoutTier ?? 1));
      return `When you sell this, Discover a Tier ${tier} minion. (Upgrades each turn!)`;
    }
    case 'BG37_001': {
      if (minion.missionCompleted) return 'Quest completed: Discovered a Tier 4 minion!';
      const rem = Math.max(0, 5 - (minion.missionProgress ?? 0));
      return `Buy 5 cards to Discover a Tier 4 minion. (${rem} left!)`;
    }
    case 'BG37_863': {
      if (minion.missionCompleted) return 'Quest completed!';
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `${baseText.replace(/\([^)]*left!?\)/i, '').trim()} (${rem} left!)`;
    }
    case 'BG37_042': {
      if (minion.missionCompleted) return 'Quest completed: Your Undead have bonus Attack this game!';
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `${baseText.replace(/\([^)]*left!?\)/i, '').trim()} (${rem} left!)`;
    }
    case 'BG37_516': {
      if (minion.missionCompleted) return 'Quest completed: Your Tavern spells give bonus stats!';
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `${baseText.replace(/\([^)]*left!?\)/i, '').trim()} (${rem} left!)`;
    }
    case 'BG37_Giant_805t': {
      let ids: string[] = [];
      if (typeof cd.taughtSpellIdsJson === 'string') {
        try {
          const parsed = JSON.parse(cd.taughtSpellIdsJson);
          if (Array.isArray(parsed)) ids = parsed.map(String);
        } catch {}
      }
      if (ids.length === 0) return baseText;
      const names = ids.map((id) => EN_CARDS[id]?.n ?? lookupSpellDef(catalog, id)?.name ?? id);
      return `Battlecry: Cast ${names.join(', ')} on a friendly minion.`;
    }
    case 'BG34_Giant_074t': {
      let ids: string[] = [];
      if (typeof cd.nellyCrewJson === 'string') {
        try {
          const parsed = JSON.parse(cd.nellyCrewJson);
          if (Array.isArray(parsed)) ids = parsed.map(String);
        } catch {}
      }
      if (ids.length === 0) return baseText;
      const names = ids.map((id) => EN_CARDS[id]?.n ?? lookupMinionDef(catalog, id)?.name ?? id);
      return `${baseText}\nCrew: ${names.join(', ')}`;
    }
    default:
      return baseText;
  }
}

function getDynamicMinionCoreText(
  minion: MinionInstance,
  player: PlayerState | undefined,
  catalog: ActiveCatalog,
  baseText: string,
): string {
  const g = minion.isGolden;
  const cd = minion.customData;
  const pd = player?.persistentData ?? {};
  const tc = player?.turnCounters;

  switch (minion.cardId) {
    // === 海盗 Pirates ===
    case 'BG26_814': { // 苦情民谣歌手 (3/4) - 战吼：使一个海盗获得+2生命值。（在本回合中你每花费一枚铸币都会提升！）
      const spent = tc?.goldSpent ?? 0;
      const hp = (2 + spent) * sc(1, g);
      return `战吼：使一个海盗获得+${hp}生命值。（本回合已花费 ${spent} 铸币）`;
    }
    case 'BG33_823': { // 空军上将罗杰斯 (6/10)
      const rem = Math.max(1, 10 - (Number(cd.goldSpent ?? 0) % 10));
      return `在你花掉10枚铸币后，随机获取一张悬赏令。（还剩 ${rem} 枚！）`;
    }
    case 'BG26_810': { // 火药运输工 (2/5)
      const rem = Math.max(1, 5 - (Number(cd.goldSpent ?? 0) % 5));
      return `每当你花掉5枚铸币，使你的海盗获得+${sc(3, g)}/+${sc(1, g)}。（还剩 ${rem} 枚！）`;
    }
    case 'BG36_344': { // 掠夺大师钩牙
      const b = (2 + Number(pd.goldenPlayedCount ?? 0)) * sc(1, g);
      return `在你发现一张牌后，使你的其他海盗获得+${b}/+${b}。（本局已打出 ${Number(pd.goldenPlayedCount ?? 0)} 张金色随从）`;
    }

    // === 元素 Elementals（投球手系列动态数值） ===
    case 'BG31_818': { // 冰雪投球手 (3/4)
      const hp = Number(pd.ballerHp ?? 1) * sc(1, g);
      return `当你出售本随从时，使你的随从获得+${hp}生命值。提升你此后投球手的效果。`;
    }
    case 'BG31_816': { // 火焰投球手 (4/3)
      const atk = Number(pd.ballerAtk ?? 1) * sc(1, g);
      return `当你出售本随从时，使你的随从获得+${atk}攻击力。提升你此后投球手的效果。`;
    }
    case 'BG36_181': { // 空气投球手 (6/6)
      const atk = (Number(pd.ballerAtk ?? 1) + 1) * sc(1, g);
      const hp = (Number(pd.ballerHp ?? 1) + 1) * sc(1, g);
      return `当你出售本随从时，使你的随从获得+${atk}/+${hp}。提升你此后投球手的效果。`;
    }

    // === 中立 Neutrals ===
    case 'BG37_318': { // 多面乐师 (8/6)
      const a = sc(4, g) + Number(cd.musicianExtraAtk ?? 0);
      const h = sc(3, g) + Number(cd.musicianExtraHp ?? 0);
      return `在你的回合结束时，使每个类型的各一个友方随从获得+${a}/+${h}并提升此效果。`;
    }
    case 'BG24_715': { // 耐心的侦查员 (1/1)
      const tier = Math.min(6, Number(cd.scoutTier ?? 1));
      return `出售本随从时，发现一个等级 ${tier} 的随从。（每回合提升！）`;
    }
    case 'BG37_001': { // 着魔的工匠 (3/3)
      if (minion.missionCompleted) return '使命已完成：已发现等级 4 的随从！';
      const rem = Math.max(0, 5 - (minion.missionProgress ?? 0));
      return `使命：购买5张牌，发现一个等级 4 的随从。（还剩 ${rem} 张！）`;
    }

    // === 鱼人 Murlocs ===
    case 'BG37_863': { // 灰雾渗透者 (5/6)
      if (minion.missionCompleted) return '使命已完成：已获取布莱恩的好戏！';
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `使命：造成15点伤害，获取一张布莱恩的好戏。（还剩 ${rem} 点！）`;
    }
    case 'BG37_864': { // 豪壮的新兵 (6/6)
      const cast = tc?.spellsCast ?? 0;
      const bonus = 6 * (1 + cast) * sc(1, g);
      return `战吼：使你手牌中的一张随从牌获得+${bonus}/+${bonus}。（本回合已施放 ${cast} 个酒馆法术）`;
    }
    case 'BG37_022': { // 鳄鱼人园丁 (4/6)
      const rem = Math.max(1, 3 - (Number(cd.playedCnt ?? 0) % 3));
      return `在你使用3张随从牌后，随机获取一张等级3的酒馆法术牌。（还剩 ${rem} 张！）`;
    }

    // === 野猪人 Quilboars ===
    case 'BG37_037': { // 顽强的棘刺女巫 (5/6)
      if (minion.missionCompleted) return `使命已完成：鲜血宝石已永久 +${sc(2, g)}/+${sc(2, g)}！`;
      const rem = Math.max(0, 8 - (minion.missionProgress ?? 0));
      return `使命：对本随从施放8个法术，鲜血宝石本局额外+${sc(2, g)}/+${sc(2, g)}。（还剩 ${rem} 个！）`;
    }
    case 'BG37_035': { // 无畏的冒险者 (5/5)
      const kwCnt = player ? countDistinctBonusKeywords(player.board) : 0;
      const count = (2 + kwCnt) * sc(1, g);
      return `发动（1）：对另一个随从使用 ${count} 张鲜血宝石。（当前战队 ${kwCnt} 个不同额外关键词）`;
    }
    case 'BG37_038': { // 残暴的刺棘野猪人 (4/7)
      const rem = Math.max(1, 5 - (Number(cd.goldSpent ?? 0) % 5));
      return `在你花掉5枚铸币后，直到下回合，随机获得一个额外关键词。（还剩 ${rem} 枚！）`;
    }

    // === 亡灵 Undead ===
    case 'BG37_042': { // 地穴爬行者 (5/6)
      if (minion.missionCompleted) return `使命已完成：亡灵已永久 +${sc(10, g)} 攻击力！`;
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `使命：15个友方随从死亡后，本局亡灵拥有+${sc(10, g)}攻击力。（还剩 ${rem} 个！）`;
    }

    // === 龙 Dragons ===
    case 'BG32_822': { // 火铸唤魔师 (8/6)
      const b = sc(2, g) + Number(cd.fireforgedExtra ?? 0);
      return `战斗开始时：使你的龙获得+${b}/+${b}。在你施放一个酒馆法术后永久提升此效果。`;
    }
    case 'BG24_003': { // 虚空幼龙 (4/12)
      const a = sc(2, g) + Number(cd.netherExtraAtk ?? 0);
      const h = sc(1, g) + Number(cd.netherExtraHp ?? 0);
      return `在你的回合结束时，使你的龙获得+${a}/+${h}并提升此效果。`;
    }

    // === 畸变怪 Aberrations ===
    case 'BG37_049': { // 污秽拷问者 (4/9)
      const disc = Number(pd.totalCardsDiscarded ?? 0);
      const a = 3 * (1 + disc) * sc(1, g);
      return `每当你召唤一个畸变怪，使其获得+${a}攻击力。（已弃牌 ${disc} 次）`;
    }
    case 'BG36_305': { // 成长软泥怪
      const oa = Number(pd.oozeBonusAtk ?? 2) * sc(1, g);
      const oh = Number(pd.oozeBonusHp ?? 1) * sc(1, g);
      return `如果你弃掉本牌，使你的随从和神明获得+${oa}/+${oh}。提升此后成长软泥怪的效果。（无法三连。）`;
    }
    case 'BGFYM_005': { // 预言者阿菲拉斯 (3/6)
      const b = sc(1, g) + Number(cd.prophetExtra ?? 0);
      return `每当你弃掉一张牌，使你的神明获得+${b}/+${b}并提升此效果。`;
    }

    // === 元素 Elementals ===
    case 'BG37_886': { // 整蛊灶火 (7/7)
      if (minion.missionCompleted) return '使命已完成：已获取惊喜元素！';
      const rem = Math.max(0, 8 - (minion.missionProgress ?? 0));
      return `使命：友方随从获得额外关键词8次，获取惊喜元素。（还剩 ${rem} 次！）`;
    }
    case 'BG34_858': { // 空气亡魂 (3/6)
      const rem = Math.max(1, 7 - (Number(cd.goldSpent ?? 0) % 7));
      return `在你花掉7枚铸币后，施放乘借东风。（还剩 ${rem} 枚！）`;
    }
    case 'BG37_014': { // 裂地元素 (9/3)
      const played = Number(pd.totalElementalsPlayed ?? 0);
      const a = (3 + played) * sc(1, g);
      const h = (2 + played) * sc(1, g);
      return `亡语：使你的元素获得+${a}/+${h}。（本局已使用 ${played} 张元素）`;
    }
    case 'BG36_352': { // 无羁雷暴 (3/9)
      const rem = Math.max(1, 3 - (Number(cd.elCnt ?? 0) % 3));
      return `在你使用3张元素牌后，获得酒馆中生命值最高随从的属性值。（还剩 ${rem} 张！）`;
    }

    // === 恶魔 Demons ===
    case 'BG26_523': { // 提克迪奥斯 (4/8)
      const b = sc(2, g) + Number(cd.tichExtra ?? 0);
      return `在你的英雄受到伤害后，使你的恶魔获得+${b}/+${b}。在你的回合结束时，提升此效果。`;
    }
    case 'BG37_008': { // 小鬼大帝 (3/5)
      if (minion.missionCompleted) return '使命已完成：已获取金色恶魔牌！';
      const rem = Math.max(0, 5 - (minion.missionProgress ?? 0));
      return `嘲讽，坚韧。使命：被攻击5次，获取金色恶魔。（还剩 ${rem} 次！）`;
    }
    case 'BG37_007': { // 痛苦汇集者 (6/3)
      const dmg = Number(pd.totalHeroDamageTaken ?? 0);
      return `在本局对战中，你的英雄每受过1点伤害便+${sc(1, g)}/+${sc(2, g)}。（当前 +${dmg * sc(1, g)}/+${dmg * sc(2, g)}）`;
    }

    // === 野兽 Beasts ===
    case 'BG36_763': { // 财宝鹦鹉 (5/5)
      if (minion.missionCompleted) return '使命已完成：已获取点金之触！';
      const rem = Math.max(0, 30 - (minion.missionProgress ?? 0));
      return `使命：本随从造成30点伤害，获取点金之触。（还剩 ${rem} 点！）`;
    }
    case 'BG37_324': { // 罗缇，魔暴龙形态 (10/10)
      if (minion.missionCompleted) return '使命已完成：已获取等级7随从牌！';
      const rem = Math.max(0, 40 - (minion.missionProgress ?? 0));
      return `使命：本随从造成40点伤害，随机获取${sc(1, g)}张等级7随从牌。（还剩 ${rem} 点！）`;
    }
    case 'BG35_602': { // 深潜巨兽 (3/9)
      const atk = Number(pd.deepBeastBonus ?? 3) * sc(1, g);
      return `每当你召唤野兽时，使其获得+${atk}攻击力并永久提升此效果。`;
    }
    case 'BG37_330': { // 强大的尤尔查 (4/4)
      const cast = Number(pd.totalTavernSpellsCast ?? 0);
      const s = (2 + cast) * sc(1, g);
      return `亡语：召唤一只 ${s}/${s} 的猿猴。（本局已施放 ${cast} 个酒馆法术）`;
    }

    // === 特殊英雄专属随从（战列巡航舰 / 星灵） ===
    case 'BG31_HERO_801pt': { // 战列巡航舰
      const lines: string[] = [];
      const yamato = Number(cd.yamatoDmg ?? 0) * sc(1, g);
      if (yamato > 0) {
        lines.push(`战斗开始时：对生命值最高的敌方随从造成 ${yamato} 点伤害${cd.missilePod ? '（触发两次）' : ''}。`);
      }
      const ball = Number(cd.ballisticsAtk ?? 0) * sc(1, g);
      if (ball > 0) lines.push(`进击：使你的其他随从获得 +${ball} 攻击力。`);
      const cad = Number(cd.caduceusStats ?? 0) * sc(1, g);
      if (cad > 0) lines.push(`亡语：使你最左边的随从获得 +${cad}/+${cad}。`);
      if (Number(cd.advancedConstruction ?? 0) > 0) lines.push(`每回合可免费购买 ${Number(cd.advancedConstruction)} 项战列巡航舰升级。`);
      if (Number(cd.fortifiedBunker ?? 0) > 0) lines.push(`回合结束时：随机获取 ${Number(cd.fortifiedBunker) * sc(1, g)} 张磁力机械牌。`);
      if (minion.rebornFullHealth) lines.push('复生时会保留所有生命值与附加效果。');
      return lines.length > 0 ? lines.join('\n') : baseText;
    }
    case 'BG31_HERO_802pt': { // 巨像
      const dmg = (g ? 4 : 2) + Number(cd.colossusExtraDmg ?? 0);
      return `进击：对目标的相邻随从造成 ${dmg} 点伤害。（当你花费铸币时提升！）`;
    }
    case 'BG31_HERO_802pt1': { // 航母
      const stat = (g ? 14 : 7) + Number(cd.carrierBonus ?? 0);
      return `复仇（4）：召唤一架 ${stat}/${stat} 的拦截机。然后永久提升此效果。`;
    }

    // === 机械 Mechs ===
    case 'BG37_019': { // 硬锤英雄 (4/4)
      const b = sc(1, g) + Number(cd.hammerExtra ?? 0);
      return `在一个友方随从失去圣盾后，使你的随从获得+${b}/+${b}。在你磁力吸附后，提升此效果。`;
    }
    case 'BG37_180': { // 机器人发射机 (3/1)
      if (minion.missionCompleted) return '使命已完成：已获取磁力机械！';
      const rem = Math.max(0, 5 - (minion.missionProgress ?? 0));
      return `圣盾。使命：5个友方随从失去圣盾，获取两张磁力机械。（还剩 ${rem} 个！）`;
    }
    case 'BG_TTN_401': { // 星元自动机 (3/4)
      const sum = Number(pd.astralAutomatonSummoned ?? 0);
      return `在本局对战中，你每召唤过一个其他星元自动机，拥有+${sc(4, g)}/+${sc(2, g)}。（已召唤 ${sum} 个）`;
    }

    // === Season 15 Timewarped & Tier 7 ===
    case 'BG37_Giant_523': { // 时空扭曲公爵
      const disc = Number(pd.totalCardsDiscarded ?? 0);
      return `在本局对战中，你每弃掉一张牌，便拥有+${sc(3, g)}/+${sc(3, g)}。（无论本随从在哪。已弃 ${disc} 张，当前 +${disc * sc(3, g)}/+${disc * sc(3, g)}）`;
    }
    case 'BG37_Giant_528': { // 时空扭曲转化者
      const disc = Number(pd.totalCardsDiscarded ?? 0);
      const amt = (3 + disc) * sc(1, g);
      return `亡语：使你的神明获得+${amt}/+${amt}。（本局每弃掉一张牌都会提升！已弃 ${disc} 张）`;
    }
    case 'BG37_Giant_810': { // 时空扭曲獠牙队长
      const rem = Math.max(1, 5 - (Number(cd.goldSpent ?? 0) % 5));
      return `每当你花掉5枚铸币，本随从对你的所有野猪人各使用${sc(1, g)}张鲜血宝石。（还剩 ${rem} 枚！）`;
    }
    case 'BG34_PreMadeChamp_013': { // 时空扭曲小鬼渗透者
      const rem = Math.max(1, 7 - (Number(cd.goldSpent ?? 0) % 7));
      return `在你花掉7枚铸币后，使酒馆中的随从在本局对战中获得+${sc(4, g)}/+${sc(4, g)}。（还剩 ${rem} 枚！）`;
    }
    case 'BG34_Giant_201': { // 时空扭曲野猪
      const rem = Math.max(1, 3 - (Number(pd.twPigDeaths ?? 0) % 3));
      return `每有3只时空扭曲野猪死亡，随机获取${sc(1, g)}张金色野兽牌。（还剩 ${rem} 只！）`;
    }
    case 'BG37_516': { // 时空扭曲刀客: 使命将15张牌置入手牌，本局酒馆法术额外+5/+5
      if (minion.missionCompleted) return `使命已完成：本局酒馆法术已永久 +${sc(5, g)}/+${sc(5, g)}！`;
      const rem = Math.max(0, 15 - (minion.missionProgress ?? 0));
      return `使命：将15张牌置入手牌，使你的酒馆法术在本局对战中额外获得+${sc(5, g)}/+${sc(5, g)}。（还剩 ${rem} 张！）`;
    }
    case 'BG34_Giant_676': { // 时空扭曲小号手
      const rem = Math.max(1, 5 - (Number(cd.elementalsSold ?? 0) % 5));
      return `在你出售5个元素后，随机获取${sc(1, g)}张元素牌。（还剩 ${rem} 个！）`;
    }
    case 'BG37_Giant_895': { // 时空扭曲侦察兵/哨兵
      const tier = Math.min(7, Number(cd.scoutTier ?? 2));
      return `出售本随从时，发现${sc(1, g)}张具有黑暗之赐的等级 ${tier} 随从牌。（每回合提升！）`;
    }
    case 'BG34_Giant_333': { // 时空扭曲侦查员
      const cnt = sc(Number(cd.scoutCount ?? 1), g);
      return `当你出售本随从时，随机获取 ${cnt} 张等级7的随从牌。（每回合都会提升！）`;
    }
    case 'BG37_Giant_805t': { // 真菌学徒（时空扭曲真菌学家教会）
      let ids: string[] = [];
      if (typeof cd.taughtSpellIdsJson === 'string') {
        try {
          const parsed = JSON.parse(cd.taughtSpellIdsJson);
          if (Array.isArray(parsed)) ids = parsed.map(String).filter(Boolean);
        } catch {
          ids = [];
        }
      }
      if (ids.length === 0) return baseText;
      const names = ids.map((id) => lookupSpellDef(catalog, id)?.name ?? id);
      const twiceNote = g && ids.length === 1 ? '（触发两次）' : '';
      return `战吼：施放 ${names.join('、')}${twiceNote}。`;
    }
    case 'BG34_Giant_074t': { // 时空扭曲奈利的船
      let crew: string[] = [];
      if (typeof cd.nellyCrewJson === 'string') {
        try {
          const parsed = JSON.parse(cd.nellyCrewJson);
          if (Array.isArray(parsed)) crew = parsed.map(String).filter(Boolean);
        } catch {
          crew = [];
        }
      }
      if (crew.length === 0) return baseText;
      const names = crew.map((id) => lookupMinionDef(catalog, id)?.name ?? id);
      return `${baseText}\n已登船海盗（${crew.length}）：${names.join('、')}`;
    }
    case 'BG37_Giant_825': { // 时空扭曲盗墓贼
      const raw = typeof cd.copiedGraveSnapshotJson === 'string' ? cd.copiedGraveSnapshotJson : '';
      const cid = String(cd.copiedGraveCardId ?? '');
      if (raw || cid) {
        let snap: { cardId?: string; isGolden?: boolean; attack?: number; health?: number } | null = null;
        if (raw) {
          try { snap = JSON.parse(raw); } catch { snap = null; }
        }
        const targetCid = snap?.cardId || cid;
        const tName = lookupMinionDef(catalog, targetCid)?.name ?? targetCid;
        const cnt = sc(1, g);
        const statStr = snap?.attack !== undefined && snap?.health !== undefined ? `（${snap.attack}/${snap.health}）` : '';
        return `发动（0）：消灭另一个友方随从。已获得亡语（直到下回合）：召唤 ${cnt > 1 ? `${cnt}个 ` : ''}${snap?.isGolden ? '金色' : ''}${tName}${statStr}。`;
      }
      return baseText;
    }

    default:
      break;
  }

  // Fallback by Chinese card name for cards whose exact IDs are stored in other modules
  const name = lookupMinionDef(catalog, minion.cardId)?.name ?? '';
  if (name === '苦情民谣歌手') {
    const spent = tc?.goldSpent ?? 0;
    const hp = (2 + spent) * sc(1, g);
    return `战吼：使一个海盗获得+${hp}生命值。（本回合已花费 ${spent} 铸币）`;
  }
  if (name === '空军上将罗杰斯') {
    const rem = Math.max(1, 10 - (Number(cd.goldSpent ?? 0) % 10));
    return `在你花掉10枚铸币后，随机获取一张悬赏令。（还剩 ${rem} 枚！）`;
  }
  if (name === '火药运输工') {
    const rem = Math.max(1, 5 - (Number(cd.goldSpent ?? 0) % 5));
    return `每当你花掉5枚铸币，使你的海盗获得+${sc(3, g)}/+${sc(1, g)}。（还剩 ${rem} 枚！）`;
  }
  if (name === '耐心的侦查员') {
    const tier = Math.min(6, Number(cd.scoutTier ?? 1));
    return `出售本随从时，发现一个等级 ${tier} 的随从。（每回合提升！）`;
  }
  if (name === '着魔的工匠') {
    if (minion.missionCompleted) return '使命已完成：已发现等级 4 的随从！';
    const rem = Math.max(0, 5 - (minion.missionProgress ?? 0));
    return `使命：购买5张牌，发现一个等级 4 的随从。（还剩 ${rem} 张！）`;
  }

  return baseText;
}

export function getDynamicSpellText(
  cardId: string,
  player: PlayerState | undefined,
  catalog: ActiveCatalog,
  baseText: string,
  handCard?: HandCard,
  lang: 'zh' | 'en' = 'zh',
): string {
  const pd = player?.persistentData ?? {};
  const liveSpell = player ? getSpellStatBonus(player) : { attack: 0, health: 0 };
  const bonusAtk = liveSpell.attack + (handCard?.spellBonusAtk ?? 0);
  const bonusHp = liveSpell.health + (handCard?.spellBonusHp ?? 0);
  const isEn = lang === 'en';
  const enDef = EN_CARDS[cardId];
  const resolvedBase = isEn && enDef?.t ? enDef.t : baseText;

  if (cardId === 'BG36_520t') {
    const left = Number(handCard?.customData?.turnsLeft ?? 5);
    return isEn
      ? `Unplayable. Opens in ${left} turn(s) to get a random Golden minion with a type!`
      : `无法使用。${left}回合后，打开宝箱并随机获取一张具有类型的金色随从牌！`;
  }

  if (cardId.startsWith('BG20_GEM')) {
    const ga = 1 + Number(pd.bloodGemBonusAtk ?? 0);
    const gh = 1 + Number(pd.bloodGemBonusHp ?? 0);
    if (isEn) {
      const kwNote =
        cardId === 'BG20_GEM_Taunt'
          ? ' Also gives Quilboar Taunt.'
          : cardId === 'BG20_GEM_Reborn'
            ? ' Also gives Quilboar Reborn.'
            : cardId === 'BG20_GEM_DivineShield'
              ? ' Also gives Quilboar Divine Shield.'
              : '';
      return `Give a minion +${ga}/+${gh}.${kwNote}`;
    }
    const kwNote =
      cardId === 'BG20_GEM_Taunt'
        ? '对野猪人还会赋予嘲讽。'
        : cardId === 'BG20_GEM_Reborn'
          ? '对野猪人还会赋予复生。'
          : cardId === 'BG20_GEM_DivineShield'
            ? '对野猪人还会赋予圣盾。'
            : '';
    return `使一个随从获得 +${ga}/+${gh}。${kwNote}`;
  }

  if (cardId === 'BG37_Giant_880') { // 时空扭曲招财小猪
    const piggyBonus = Number(handCard?.customData?.piggyBonus ?? 0);
    const gold = 2 + piggyBonus;
    return isEn
      ? `Gain ${gold} Gold. (Improves each turn!)`
      : `获得 ${gold} 枚铸币。（每回合都会提升！）`;
  }

  if (cardId === 'BG37_311' || cardId === 'BG34_Treasure_905') {
    return resolvedBase;
  }

  if ((bonusAtk > 0 || bonusHp > 0) && (catalog.spellById[cardId] || catalog.timewarpedSpellById[cardId])) {
    if (isEn) {
      return `${resolvedBase} (+${bonusAtk}/+${bonusHp} spell bonus)`;
    }
    if (handCard?.spellBonusAtk || handCard?.spellBonusHp) {
      return `${baseText}（额外 +${bonusAtk}/+${bonusHp}）`;
    }
    return `${baseText}（法术加成 +${bonusAtk}/+${bonusHp}）`;
  }

  return resolvedBase;
}

export function getDynamicHeroPowerText(
  heroId: string,
  player: PlayerState | undefined,
  baseText: string,
  lang: 'zh' | 'en' = 'zh',
): string {
  const hpData = player?.heroPowerCustomData ?? {};
  const pd = player?.persistentData ?? {};
  const isEn = lang === 'en';
  const enBase = isEn ? (EN_CARDS[heroId]?.hpt ?? EN_CARDS[heroId]?.t ?? baseText) : baseText;

  if (heroId === 'BG24_HERO_100') {
    return formatDenathriusHeroPowerText(player, lang);
  }
  const sp6Text = formatSpecial6HeroPowerText(heroId, player);
  if (sp6Text && !isEn) return sp6Text;
  if (isEn) {
    if (heroId === 'TB_BaconShop_HERO_43') {
      return hpData.brannDone ? `${enBase} (Done!)` : `${enBase} (${Math.max(0, 4 - Number(hpData.bcCnt ?? 0))} left!)`;
    }
    if (heroId === 'BG27_HERO_801') {
      return hpData.thorimUnlocked ? 'Passive: Tier 7 minion unlocked!' : `${enBase} (${Math.max(0, 60 - Number(hpData.thorimSpent ?? 0))} Gold left!)`;
    }
    if (heroId === 'BG37_HERO_301') {
      return hpData.eternusUnlocked ? 'Timewarped cards unlocked!' : `${enBase} (${Math.max(0, 45 - Number(hpData.eternusSpent ?? 0))} Gold left!)`;
    }
    if (heroId === 'TB_BaconShop_HERO_91') {
      return `If you have two copies of a minion, find the third. (${Math.max(0, 3 - Number(hpData.zephUsed ?? 0))} wishes left)`;
    }
    if (heroId === 'BG21_HERO_020') {
      const cnt = String(hpData.cookiePot ?? '').split(',').filter(Boolean).length;
      return `${enBase} (${Math.max(1, 3 - cnt)} left!)`;
    }
    if (heroId === 'BG28_HERO_400') {
      const cd = Number(hpData.cooldown ?? 0);
      return cd > 0 ? `${enBase} (Cooldown: ${cd} turn(s))` : enBase;
    }
    if (heroId === 'BG37_HERO_300') {
      const bought = player?.turnCounters?.minionsBought ?? 0;
      const tier = Math.min(6, 1 + bought);
      return `Discover a Tier ${tier} minion. (${bought} bought this turn)`;
    }
    if (heroId === 'TB_BaconShop_HERO_29') {
      const reps = Number(hpData.cthunReps ?? 0);
      return `At end of turn, give a random friendly minion +1/+1. Repeat ${reps + 1} time(s).`;
    }
    return enBase;
  }
  if (heroId === 'TB_BaconShop_HERO_43') {
    if (hpData.brannDone) return `${baseText}（已完成！）`;
    const rem = Math.max(0, 4 - Number(hpData.bcCnt ?? 0));
    return `${baseText}（还剩 ${rem} 个！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_59') {
    const cur = Number(pd.arannaAtk ?? 0);
    return cur >= 14 ? '每回合你购买的第一个随从免费！（已解锁）' : `在14个友方随从攻击后，每回合你购买的第一个随从免费。（还剩 ${14 - cur} 个！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_01') {
    const bonus = Number(hpData.vcBonus ?? 2);
    const rem = Math.max(1, 4 - Number(hpData.vcBought ?? 0));
    return `使一个随从获得 +${bonus}/+${bonus}。在你购买4张牌后提升。（还剩 ${rem} 张！）`;
  }
  if (heroId === 'BG21_HERO_020') {
    const cnt = String(hpData.cookiePot ?? '').split(',').filter(Boolean).length;
    return `将一个随从投入你的锅中。当你集齐3个随从时，从它们的类型中发现一个随从。（还剩 ${Math.max(1, 3 - cnt)} 个！）`;
  }
  if (heroId === 'BG27_HERO_801') {
    if (hpData.thorimUnlocked) return '被动：等级7随从已解锁！';
    const rem = Math.max(0, 60 - Number(hpData.thorimSpent ?? 0));
    return `被动：对战开始时发现一个等级7随从，在你花掉60枚铸币后才可使用。（还剩 ${rem} 枚！）`;
  }
  if (heroId === 'BG20_HERO_242') {
    const rem = Math.max(1, 20 - Number(hpData.guffLevels ?? 0));
    return `在你购买总计20级的卡牌后，获取一份三连奖励。（还剩 ${rem} 级！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_37') {
    const dmg = Number(pd.jaraxxusDmg ?? 0);
    return dmg >= 150 ? '扭曲虚空传送门已开启！每回合获取恶魔并使恶魔+2/+2。' : `在友方随从造成150点伤害后，打开扭曲虚空传送门！（还剩 ${150 - dmg} 点！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_55') {
    const rem = Math.max(1, 5 - Number(hpData.flurgSold ?? 0));
    return `在你出售5个随从后，随机获取一个鱼人。（还剩 ${rem} 个！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_91') {
    const rem = Math.max(0, 3 - Number(hpData.zephUsed ?? 0));
    return `如果你有两个相同的随从，找到第三个。（还剩 ${rem} 个愿望）`;
  }
  if (heroId === 'BG33_HERO_001') {
    const rem = Math.max(1, 15 - Number(pd.lohAtk ?? 0));
    return `在15个友方随从攻击后，获取一份三连奖励。（还剩 ${rem} 个！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_11') {
    if (hpData.ragUnlocked) return '萨弗拉斯：在你的回合结束时，使你最左边和最右边的随从获得+4/+4。';
    const rem = Math.max(0, 12 - Number(hpData.ragBought ?? 0));
    return `在你购买12张牌后，获得萨弗拉斯。（还剩 ${rem} 张！）`;
  }
  if (heroId === 'BG22_HERO_200') {
    const rem = Math.max(1, 9 - Number(pd.iniDead ?? 0));
    return `在9个友方随从死亡后，随机获取一张机械牌。（还剩 ${rem} 个！）`;
  }
  if (heroId === 'BG37_HERO_301') {
    if (hpData.eternusUnlocked) return '时空扭曲卡牌已全部解锁！';
    const rem = Math.max(0, 45 - Number(hpData.eternusSpent ?? 0));
    return `跳过第一回合前往大型时空扭曲，花掉45枚铸币解锁卡牌。（还剩 ${rem} 枚！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_64') {
    const rem = Math.max(1, 4 - Number(hpData.eudoraDigs ?? 0));
    return `挖出一个金色随从！（还要挖 ${rem} 次）`;
  }
  if (heroId === 'BG28_HERO_400') {
    const cd = Number(hpData.cooldown ?? 0);
    return cd > 0 ? `${baseText}（冷却中：还剩 ${cd} 回合）` : baseText;
  }
  if (heroId === 'BG28_HERO_800') {
    const mod = Number(hpData.tethysSpells ?? 0) % 3;
    return mod === 2 ? '你购买的下一张酒馆法术牌消耗为（0）枚铸币！' : `每购买3张酒馆法术牌，第3张消耗为0。（还剩 ${2 - mod} 张！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_90') {
    const rem = Math.max(1, 3 - Number(hpData.silasTickets ?? 0));
    return `收集3张暗月奖券，发现一个当前等级的随从。（还剩 ${rem} 张！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_29') {
    const reps = Number(hpData.cthunReps ?? 0);
    return `在回合结束时，使一个随机友方随从获得+1/+1。重复 ${reps + 1} 次。`;
  }
  if (heroId === 'BG26_HERO_102') {
    const tier = player?.tavernTier ?? 1;
    return hpData.ingeHpMode
      ? `每回合两次：使一个随从获得 +${tier} 生命值。（下回合切换为攻击力！）`
      : `每回合两次：使一个随从获得 +${tier} 攻击力。（下回合切换为生命值！）`;
  }
  if (heroId === 'TB_BaconShop_HERO_78') {
    const rem = Math.max(1, 3 - Number(hpData.chenEl ?? 0));
    return `在你使用3张元素牌后，升级酒馆所需的铸币减少（3）枚。（还剩 ${rem} 张！）`;
  }
  if (heroId === 'BG20_HERO_102' || heroId === 'TB_BaconShop_HERO_60') {
    const rem = Number(hpData.buyCnt ?? 0);
    if (rem > 0) return `${baseText}（进度：${rem}）`;
  }
  if (heroId === 'BG37_HERO_300') {
    const bought = player?.turnCounters?.minionsBought ?? 0;
    const tier = Math.min(6, 1 + bought);
    return `发现一个等级 ${tier} 的随从。（本回合已购买 ${bought} 个随从，每购买一个提升1级${tier >= 6 ? '，已达最高等级' : ''}！）`;
  }
  return baseText;
}
