#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'timewarped-catalog.json');
const ART_DIR = path.join(ROOT, 'public', 'art');

const SECOND_HP_NAMES = [
  '随风而行',
  '藏品增生',
  '双倍速',
  '探险者领队',
  '圣光恩泽',
  '自然的平衡',
  '平行时间线',
  '奇诡尖啸',
  '好运当投',
  '重拾灵魂',
  '飞速复活',
  '三个愿望',
  '克隆展览',
  '复生庇佑',
];

const SECOND_HP_SPELL_TO_NAME = {
  BG34_HeroPowerSpell_003: '随风而行',
  BG37_HeroPowerSpell_003: '藏品增生',
  BG37_HeroPowerSpell_001: '双倍速',
  BG34_HeroPowerSpell_005: '探险者领队',
  BG34_HeroPowerSpell_006: '圣光恩泽',
  BG34_HeroPowerSpell_015: '自然的平衡',
  BG37_HeroPowerSpell_004: '平行时间线',
  BG34_HeroPowerSpell_008: '奇诡尖啸',
  BG37_HeroPowerSpell_000: '好运当投',
  BG34_HeroPowerSpell_017: '重拾灵魂',
  BG34_HeroPowerSpell_009: '飞速复活',
  BG34_HeroPowerSpell_012: '三个愿望',
  BG37_HeroPowerSpell_005: '克隆展览',
  BG34_HeroPowerSpell_010: '复生庇佑',
};

const TEXT_PATCHES = {
  BG34_Giant_306: {
    text: '亡语：在本局对战中，你的鲜血宝石会额外获得+3生命值。',
    goldenText: '亡语：在本局对战中，你的鲜血宝石会额外获得+6生命值。',
  },
  BG34_Giant_300: {
    text: '在你的英雄受到伤害后，回溯该伤害并使你的恶魔获得+1生命值。',
    goldenText: '在你的英雄受到伤害后，回溯该伤害并使你的恶魔获得+2生命值。',
  },
  BG34_Giant_064: {
    text: '每当一个友方随从获得攻击力，使其获得+3生命值。',
    goldenText: '每当一个友方随从获得攻击力，使其获得+6生命值。',
  },
  BG34_PreMadeChamp_013: {
    text: '在你花掉7枚铸币后，使酒馆中的随从在本局对战中获得+4/+4。（还剩7枚！）',
    goldenText: '在你花掉7枚铸币后，使酒馆中的随从在本局对战中获得+8/+8。（还剩7枚！）',
  },
  BG37_Giant_810: {
    text: '每当你花掉5枚铸币，本随从对你的所有野猪人各使用一张鲜血宝石。（还剩5枚！）',
    goldenText: '每当你花掉5枚铸币，本随从对你的所有野猪人各使用两张鲜血宝石。（还剩5枚！）',
  },
  BG34_Giant_201: {
    text: '每有三只友方时空扭曲野猪死亡，随机获取一张金色野兽牌。（还剩3只！）',
    goldenText: '每有三只友方时空扭曲野猪死亡，随机获取2张金色野兽牌。（还剩3只！）',
  },
};

function cleanText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\[x\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\$(\d+)/g, '$1')
    .replace(/#(\d+)/g, '$1')
    .replace(/@/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeRaces(hs) {
  if (!hs) return [];
  if (Array.isArray(hs.races) && hs.races.length > 0) return hs.races.filter(Boolean);
  if (hs.race && hs.race !== 'INVALID') return [hs.race];
  return [];
}

function isPureNaga(races, assocRaces) {
  if (races.length === 1 && races[0] === 'NAGA') return true;
  if (races.length === 0 && assocRaces.length === 1 && assocRaces[0] === 'NAGA') return true;
  return false;
}

async function fetchBlizzardAll() {
  const all = [];
  for (let page = 1; page <= 6; page++) {
    const r = await fetch(
      `https://hearthstone.blizzard.com/zh-cn/api/cards?gameMode=battlegrounds&tier=all&pageSize=500&page=${page}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' } },
    );
    if (!r.ok) throw new Error(`Blizzard API HTTP ${r.status}`);
    const j = await r.json();
    if (!j.cards || j.cards.length === 0) break;
    all.push(...j.cards);
    if (all.length >= j.cardCount) break;
  }
  return all;
}

async function downloadArt(items) {
  fs.mkdirSync(ART_DIR, { recursive: true });
  const todo = items.filter((it) => it.id && !fs.existsSync(path.join(ART_DIR, `${it.id}.jpg`)));
  console.log(`[sync-timewarped] Art total=${items.length}, missing=${todo.length}`);
  if (todo.length === 0) return;

  let ok = 0;
  let fail = 0;
  let idx = 0;
  const failedIds = [];

  async function worker() {
    while (idx < todo.length) {
      const it = todo[idx++];
      const dst = path.join(ART_DIR, `${it.id}.jpg`);
      const urls = [
        `https://art.hearthstonejson.com/v1/256x/${encodeURIComponent(it.id)}.jpg`,
        ...(it.cropImage ? [it.cropImage] : []),
        ...(it.imageZh ? [it.imageZh] : []),
      ];
      let done = false;
      for (const u of urls) {
        try {
          const res = await fetch(u);
          if (res.ok) {
            fs.writeFileSync(dst, Buffer.from(await res.arrayBuffer()));
            ok++;
            done = true;
            break;
          }
        } catch {
          // try next url
        }
      }
      if (!done) {
        fail++;
        failedIds.push(it.id);
      }
    }
  }

  await Promise.all(Array.from({ length: 12 }, worker));
  console.log(`[sync-timewarped] Downloaded art: ok=${ok}, fail=${fail}`);
  if (failedIds.length > 0) console.log('[sync-timewarped] Failed IDs:', failedIds.join(', '));
}

async function main() {
  console.log('[sync-timewarped] Fetching Blizzard live BG API + HSJSON...');
  const [blizzAll, hsAll] = await Promise.all([
    fetchBlizzardAll(),
    fetch('https://api.hearthstonejson.com/v1/latest/zhCN/cards.json').then((r) => r.json()),
  ]);
  const hsByDbf = new Map(hsAll.map((c) => [c.dbfId, c]));

  const minorMinions = [];
  const minorSpells = [];
  const minorHeroPowerSpells = [];
  const majorMinions = [];
  const majorSpells = [];
  const artQueue = [];

  const twCards = blizzAll.filter((c) => c.cardTypeId === 999);
  for (const b of twCards) {
    const hs = hsByDbf.get(b.id);
    const id = hs?.id || `DBF_${b.id}`;
    const tier = b.battlegrounds?.tier;
    const rawZh = b.text?.zh_CN || hs?.text || '';
    const cleanedText = cleanText(rawZh);
    const name = (typeof b.name === 'object' ? b.name?.zh_CN : b.name) || hs?.name || b.slug;
    const races = normalizeRaces(hs);
    const assocRaces = Array.isArray(hs?.battlegroundsAssociatedRaces) ? hs.battlegroundsAssociatedRaces : [];

    if (isPureNaga(races, assocRaces)) continue;

    const isHP = cleanedText.includes('第二英雄技能') || id.includes('HeroPowerSpell');
    const isMinion = hs?.type === 'MINION' || b.health !== undefined;
    const kind = isHP ? 'HERO_POWER_SPELL' : isMinion ? 'MINION' : 'SPELL';
    const cost = b.manaCost ?? hs?.cost ?? 1;
    const goldenCard = hs?.battlegroundsPremiumDbfId ? hsByDbf.get(hs.battlegroundsPremiumDbfId) : null;
    const patch = TEXT_PATCHES[id];
    const finalText = patch?.text || cleanedText;
    const finalGoldenText = patch?.goldenText || cleanText(goldenCard?.text || cleanedText);

    const entry = {
      id,
      dbfId: b.id,
      kind,
      timewarpTier: tier === 5 ? 'MAJOR' : 'MINOR',
      name,
      text: finalText,
      goldenText: finalGoldenText,
      cost,
      techLevel: tier,
      races,
      assocRaces,
      mechanics: Array.isArray(hs?.mechanics) ? hs.mechanics : [],
      ...(isMinion
        ? {
            attack: b.attack ?? hs?.attack ?? 0,
            health: b.health ?? hs?.health ?? 1,
            goldenAttack: goldenCard?.attack ?? (b.attack ?? hs?.attack ?? 0) * 2,
            goldenHealth: goldenCard?.health ?? (b.health ?? hs?.health ?? 1) * 2,
          }
        : {}),
      ...(isHP && SECOND_HP_SPELL_TO_NAME[id] ? { secondHeroPowerName: SECOND_HP_SPELL_TO_NAME[id] } : {}),
    };

    if (tier === 3) {
      if (kind === 'MINION') minorMinions.push(entry);
      else if (kind === 'HERO_POWER_SPELL') minorHeroPowerSpells.push(entry);
      else minorSpells.push(entry);
    } else if (tier === 5) {
      if (kind === 'MINION') majorMinions.push(entry);
      else majorSpells.push(entry);
    }

    artQueue.push({
      id,
      cropImage: typeof b.cropImage === 'string' ? b.cropImage : null,
      imageZh: typeof b.image === 'string' ? b.image : b.image?.zh_CN || null,
    });
  }

  // 12 Official Tier 7 Minions
  const tier7Minions = [];
  for (const b of blizzAll.filter((c) => c.cardTypeId === 4 && !c.battlegrounds?.duosOnly && c.battlegrounds?.tier === 7)) {
    const hs = hsByDbf.get(b.id);
    if (!hs) continue;
    const goldenCard = hs.battlegroundsPremiumDbfId ? hsByDbf.get(hs.battlegroundsPremiumDbfId) : null;
    tier7Minions.push({
      id: hs.id,
      dbfId: b.id,
      name: (typeof b.name === 'object' ? b.name?.zh_CN : b.name) || hs.name,
      text: cleanText(b.text?.zh_CN || hs.text),
      rawText: b.text?.zh_CN || hs.text || '',
      attack: b.attack ?? hs.attack ?? 0,
      health: b.health ?? hs.health ?? 1,
      techLevel: 7,
      races: normalizeRaces(hs),
      mechanics: Array.isArray(hs.mechanics) ? hs.mechanics : [],
      goldenId: goldenCard?.id || null,
      goldenDbfId: goldenCard?.dbfId || null,
      goldenAttack: goldenCard?.attack ?? (b.attack ?? hs.attack ?? 0) * 2,
      goldenHealth: goldenCard?.health ?? (b.health ?? hs.health ?? 1) * 2,
      goldenText: cleanText(goldenCard?.text || b.text?.zh_CN || hs.text),
      goldenRawText: goldenCard?.text || b.text?.zh_CN || hs.text || '',
    });
    artQueue.push({
      id: hs.id,
      cropImage: typeof b.cropImage === 'string' ? b.cropImage : null,
      imageZh: typeof b.image === 'string' ? b.image : b.image?.zh_CN || null,
    });
  }

  // 14 Second Hero Powers
  const secondHeroPowers = [];
  for (const [spellId, hpName] of Object.entries(SECOND_HP_SPELL_TO_NAME)) {
    const hp = hsAll.find(
      (c) => c.type === 'HERO_POWER' && c.name === hpName && (c.id.includes('Bacon') || c.id.startsWith('BG')),
    );
    if (!hp) continue;
    secondHeroPowers.push({
      id: hp.id,
      dbfId: hp.dbfId,
      spellId,
      name: hp.name,
      cost: hp.cost ?? 0,
      text: cleanText(hp.text),
      mechanics: Array.isArray(hp.mechanics) ? hp.mechanics : [],
    });
    artQueue.push({ id: hp.id, cropImage: null, imageZh: null });
  }

  // Link secondHeroPowerId back onto minorHeroPowerSpells
  const hpIdBySpell = new Map(secondHeroPowers.map((h) => [h.spellId, h.id]));
  for (const s of minorHeroPowerSpells) {
    s.secondHeroPowerId = hpIdBySpell.get(s.id) || null;
  }

  // Also ensure art for a few special tokens produced by Timewarped cards
  for (const tokId of ['BG_CFM_315t', 'BG26_175', 'BG28_512', 'BG28_810', 'BG28_897', 'BG36_305']) {
    artQueue.push({ id: tokId, cropImage: null, imageZh: null });
  }

  const out = {
    meta: {
      syncedAt: new Date().toISOString(),
      counts: {
        minorMinions: minorMinions.length,
        minorSpells: minorSpells.length,
        minorHeroPowerSpells: minorHeroPowerSpells.length,
        majorMinions: majorMinions.length,
        majorSpells: majorSpells.length,
        tier7Minions: tier7Minions.length,
        secondHeroPowers: secondHeroPowers.length,
      },
    },
    minorMinions,
    minorSpells,
    minorHeroPowerSpells,
    majorMinions,
    majorSpells,
    tier7Minions,
    secondHeroPowers,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2), 'utf8');
  console.log('[sync-timewarped] Wrote', OUT_FILE);
  console.log('[sync-timewarped] Counts:', JSON.stringify(out.meta.counts, null, 2));

  await downloadArt(artQueue);
}

main().catch((err) => {
  console.error('[sync-timewarped] FAILED:', err);
  process.exit(1);
});
