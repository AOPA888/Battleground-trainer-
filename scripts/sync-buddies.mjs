#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'buddies-catalog.json');
const ZH_URL = 'https://api.hearthstonejson.com/v1/latest/zhCN/cards.json';

// Naga-related buddies (Naga tribe removed from this trainer)
const EXCLUDED_NAGA_BUDDIES = new Set([
  'BG22_HERO_007_Buddy', // 皇家守护者 (艾萨拉女王)
  'BG23_HERO_304_Buddy', // 盘牙精英 (瓦丝琪女士)
]);

// Buddies that are strictly bound to another hero's unique hero power mechanics and literally cannot function for E.T.C.
const EXCLUDED_HERO_LOCKED_BUDDIES = new Set([
  'BG20_HERO_202_Buddy',       // 雷·火掌 (阮大师 - 获取你的英雄技能对应的伙伴)
  'TB_BaconShop_HERO_40_Buddy', // “威武战驹”麦克斯韦 (芬利 - 获取一张你的英雄技能对应的伙伴)
  'TB_BaconShop_HERO_12_Buddy', // 鸽群领主 (鼠王 - 当酒馆中没有你的英雄技能对应的随从类型时刷新免费)
  'BG26_HERO_102_Buddy',       // 庄严乐师 (因葛 - 对随从使用英雄技能后加攻击/生命)
  'TB_BaconShop_HERO_62_Buddy', // 暗影守望者 (玛维 - 下一个英雄技能使目标变金)
  'BG20_HERO_283_Buddy',       // 飞行训练师 (狂风之翼 - 航线效果触发两次)
  'BG20_HERO_301_Buddy',       // 噩梦软浆怪 (穆坦努斯 - 吞噬)
  'BG22_HERO_001_Buddy',       // 幽灵迅猛龙 (布鲁坎 - 唤起元素)
  'BG22_HERO_004_Buddy',       // 瓦尔登的水波勇士 (瓦尔登 - 好事成霜)
  'BG21_HERO_000_Buddy',       // 法莫斯队长 (凯瑞尔 - 定罪)
  'BG23_HERO_303_Buddy',       // 蛙生 (福尔摩斯 - 特邀侦探)
  'TB_BaconShop_HERO_21_Buddy', // 街头魔术师 (阿卡扎曼扎拉克 - 神奇魔术)
  'TB_BaconShop_HERO_60_Buddy', // 炽手百夫长 (凯尔萨斯 - 翠绿魔珠)
  'BG22_HERO_000_Buddy',       // 大钳蟹 (塔维什 - 子弹上膛)
  'BG31_HERO_801_Buddy',       // 泰凯斯·芬利 (雷诺 - 战列巡航舰)
  'TB_BaconShop_HERO_33_Buddy', // 混合体 (馆长 - 融合怪)
  'TB_BaconShop_HERO_42_Buddy', // 初级导航员 (伊莉斯 - 探险者领队)
  'TB_BaconShop_HERO_58_Buddy', // 魔枢领主 (玛里苟斯 - 奥术变易)
  'TB_BaconShop_HERO_67_Buddy', // 狂暴的选手 (钩牙 - 变废为宝)
]);

const VALID_TRIBES = new Set([
  'BEAST', 'DEMON', 'DRAGON', 'ELEMENTAL', 'MECHANICAL',
  'MURLOC', 'PIRATE', 'QUILBOAR', 'UNDEAD', 'ABERRATION',
]);

const TEXT_TRIBE_PATTERNS = [
  { tribe: 'BEAST', re: /野兽/ },
  { tribe: 'DEMON', re: /恶魔/ },
  { tribe: 'DRAGON', re: /龙(?!虾)/ },
  { tribe: 'ELEMENTAL', re: /元素/ },
  { tribe: 'MECHANICAL', re: /机械|磁力/ },
  { tribe: 'MURLOC', re: /鱼人/ },
  { tribe: 'PIRATE', re: /海盗|悬赏令/ },
  { tribe: 'QUILBOAR', re: /野猪人|鲜血宝石/ },
  { tribe: 'UNDEAD', re: /亡灵/ },
  { tribe: 'ABERRATION', re: /古神|畸变/ },
];

// Read hero tribe locks from src/engine/constants.ts so neutral buddies belonging to tribe-locked heroes are properly gated
function parseHeroRequiredTribes() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'engine', 'constants.ts'), 'utf8');
  const m = src.match(/export const HERO_REQUIRED_TRIBE[^{]*\{([\s\S]*?)\};/);
  const map = {};
  if (m) {
    for (const line of m[1].matchAll(/([A-Za-z0-9_]+)\s*:\s*'([A-Z]+)'/g)) {
      map[line[1]] = line[2];
    }
  }
  return map;
}

function cleanText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\[x\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\s*\(\{0\}[^)]*\)/g, '')
    .replace(/\{0\}/g, '')
    .replace(/\$(\d+)/g, '$1')
    .replace(/#(\d+)/g, '$1')
    .replace(/@/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function mapMechanics(mechs) {
  if (!Array.isArray(mechs)) return [];
  const out = [];
  for (const m of mechs) {
    if (m === 'TAUNT') out.push('TAUNT');
    else if (m === 'DIVINE_SHIELD') out.push('DIVINE_SHIELD');
    else if (m === 'WINDFURY') out.push('WINDFURY');
    else if (m === 'POISONOUS') out.push('VENOMOUS');
    else if (m === 'VENOMOUS') out.push('VENOMOUS');
    else if (m === 'REBORN') out.push('REBORN');
    else if (m === 'STEALTH') out.push('STEALTH');
    else if (m === 'MAGNETIC') out.push('MAGNETIC');
    else if (m === 'BATTLECRY') out.push('BATTLECRY');
    else if (m === 'DEATHRATTLE') out.push('DEATHRATTLE');
    else if (m === 'AVENGE') out.push('AVENGE');
    else if (m === 'CLEAVE') out.push('CLEAVE');
  }
  return Array.from(new Set(out));
}

async function main() {
  console.log(`[sync-buddies] Downloading zhCN DBF JSON from ${ZH_URL} ...`);
  const res = await fetch(ZH_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const cards = await res.json();
  const byDbf = new Map();
  for (const c of cards) {
    if (c.dbfId) byDbf.set(c.dbfId, c);
  }

  const heroLocks = parseHeroRequiredTribes();
  const heroes = cards.filter((c) => c.battlegroundsHero && c.battlegroundsBuddyDbfId && !String(c.id).includes('DUO'));
  const seen = new Set();
  const buddies = [];

  for (const h of heroes) {
    const b = byDbf.get(h.battlegroundsBuddyDbfId);
    if (!b || String(b.id).includes('DUO') || seen.has(b.id)) continue;
    seen.add(b.id);
    if (EXCLUDED_NAGA_BUDDIES.has(b.id) || EXCLUDED_HERO_LOCKED_BUDDIES.has(b.id)) continue;

    const rawRaces = Array.isArray(b.races) ? b.races : b.race ? [b.race] : [];
    const races = rawRaces.filter((r) => r === 'ALL' || VALID_TRIBES.has(r));
    const text = cleanText(b.text);

    // Extra safety check: reject any buddy that mentions Naga or Spellcraft
    if (rawRaces.includes('NAGA') || /纳迦|娜迦|塑造法术/.test(text)) continue;

    const gCard = b.battlegroundsPremiumDbfId ? byDbf.get(b.battlegroundsPremiumDbfId) : null;
    const goldenText = gCard ? cleanText(gCard.text) : text;

    const reqSet = new Set();
    for (const { tribe, re } of TEXT_TRIBE_PATTERNS) {
      if (tribe === 'ELEMENTAL' && /唤起.*元素|记住.*元素/.test(text)) continue;
      if (re.test(text)) {
        // Always require mechanic-mentioned tribes (even on dual-tribe minions like UNDEAD+QUILBOAR with Blood Gems or MECH+BEAST with Mech deaths)
        if (!races.includes('ALL') && (!races.includes(tribe) || races.length >= 2)) {
          reqSet.add(tribe);
        }
      }
    }
    const parentLock = heroLocks[h.id];
    if (parentLock === 'NAGA') continue;

    const mechanics = mapMechanics(b.mechanics);
    if (text.includes('亡语') && !mechanics.includes('DEATHRATTLE')) mechanics.push('DEATHRATTLE');
    if (text.includes('战吼') && !mechanics.includes('BATTLECRY')) mechanics.push('BATTLECRY');
    if (text.includes('复仇') && !mechanics.includes('AVENGE')) mechanics.push('AVENGE');

    buddies.push({
      id: b.id,
      dbfId: b.dbfId,
      goldenId: gCard?.id,
      goldenDbfId: b.battlegroundsPremiumDbfId,
      name: b.name,
      text,
      goldenText,
      attack: Number(b.attack ?? 1),
      health: Number(b.health ?? 1),
      techLevel: Math.max(1, Math.min(6, Number(b.techLevel ?? 1))),
      races,
      textRequiredTribes: [...reqSet],
      mechanics,
      heroId: h.id,
      heroName: h.name,
    });
  }

  buddies.sort((a, b) => a.techLevel - b.techLevel || a.id.localeCompare(b.id));
  const payload = {
    meta: {
      source: ZH_URL,
      generatedAt: new Date().toISOString(),
      count: buddies.length,
      excludedNaga: [...EXCLUDED_NAGA_BUDDIES],
      excludedHeroLocked: [...EXCLUDED_HERO_LOCKED_BUDDIES],
    },
    buddies,
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`[sync-buddies] Wrote ${OUT_FILE} with ${buddies.length} official solo non-Naga buddies.`);
  const byTier = {};
  for (const b of buddies) byTier[b.techLevel] = (byTier[b.techLevel] || 0) + 1;
  console.log('[sync-buddies] By tier:', byTier);
  const withReq = buddies.filter((b) => b.textRequiredTribes.length > 0);
  console.log(`[sync-buddies] With textRequiredTribes (${withReq.length}):`);
  for (const b of withReq) {
    console.log(`  ${b.id} (${b.name}, races=[${b.races.join(',')}]) req=[${b.textRequiredTribes.join(',')}] hero=${b.heroName}`);
  }
  console.log('[sync-buddies] Talent Scout included:', buddies.some((b) => b.id === 'BG25_HERO_105_Buddy'));
}

main().catch((err) => {
  console.error('[sync-buddies] Failed:', err);
  process.exit(1);
});
