#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'synced-bg-catalog.json');
const ART_DIR = path.join(ROOT, 'public', 'art');
const DEFAULT_URL = 'https://api.hearthstonejson.com/v1/latest/zhCN/cards.json';

function parseArgs(argv) {
  const args = { from: null, url: DEFAULT_URL, cacheArt: false, artFor: null, dumpStatsOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--from' && argv[i + 1]) {
      args.from = path.resolve(argv[++i]);
    } else if (a === '--url' && argv[i + 1]) {
      args.url = argv[++i];
    } else if (a === '--cache-art') {
      args.cacheArt = true;
    } else if (a === '--art-for' && argv[i + 1]) {
      args.artFor = path.resolve(argv[++i]);
    } else if (a === '--stats') {
      args.dumpStatsOnly = true;
    }
  }
  return args;
}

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

function normalizeRaces(card) {
  if (Array.isArray(card.races) && card.races.length > 0) {
    return card.races.filter(Boolean);
  }
  if (card.race && card.race !== 'INVALID') {
    return [card.race];
  }
  return [];
}

async function fetchJson(url) {
  console.log(`[sync-cards] Fetching ${url} ...`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'bg-trainer-sync/1.0 (+https://localhost)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const finalUrl = res.url;
    const data = await res.json();
    return { data, finalUrl };
  } finally {
    clearTimeout(timeout);
  }
}

async function downloadArtIds(ids) {
  fs.mkdirSync(ART_DIR, { recursive: true });
  const unique = [...new Set(ids.filter(Boolean))];
  const todo = unique.filter((id) => !fs.existsSync(path.join(ART_DIR, `${id}.jpg`)));
  if (todo.length === 0) {
    console.log(`[sync-cards] All ${unique.length} art files already cached.`);
    return { downloaded: 0, skipped: unique.length, failed: 0 };
  }
  console.log(`[sync-cards] Downloading ${todo.length} art images (${unique.length - todo.length} cached)...`);
  let downloaded = 0;
  let failed = 0;
  let idx = 0;
  const concurrency = 12;

  async function worker() {
    while (idx < todo.length) {
      const i = idx++;
      const id = todo[i];
      const outPath = path.join(ART_DIR, `${id}.jpg`);
      const url = `https://art.hearthstonejson.com/v1/256x/${encodeURIComponent(id)}.jpg`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const res = await fetch(url, {
            redirect: 'follow',
            signal: controller.signal,
            headers: { 'User-Agent': 'bg-trainer-sync/1.0' },
          });
          if (!res.ok) {
            failed++;
            continue;
          }
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 200) {
            failed++;
            continue;
          }
          fs.writeFileSync(outPath, buf);
          downloaded++;
        } finally {
          clearTimeout(timer);
        }
      } catch {
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log(`[sync-cards] Art download done: downloaded=${downloaded}, skipped=${unique.length - todo.length}, failed=${failed}`);
  return { downloaded, skipped: unique.length - todo.length, failed };
}

function resolveHeroPower(hero, byId, byDbfId, heroPowersById) {
  if (hero.heroPowerDbfId && byDbfId.has(hero.heroPowerDbfId)) {
    const hp = byDbfId.get(hero.heroPowerDbfId);
    if (hp.type === 'HERO_POWER') return hp;
  }
  if (Array.isArray(hero.childIds)) {
    for (const cid of hero.childIds) {
      const c = byId.get(cid);
      if (c && c.type === 'HERO_POWER') return c;
    }
  }
  const candidates = [
    `${hero.id}p`,
    `${hero.id}P`,
    `${hero.id}hp`,
    `${hero.id}HP`,
    `${hero.id}_HP`,
    `${hero.id}_hp`,
    `${hero.id}p2`,
    hero.id.replace(/_HERO_/, '_HERO_') + 'p',
  ];
  for (const cand of candidates) {
    if (heroPowersById.has(cand)) return heroPowersById.get(cand);
  }
  // Try stripping skin suffix like _SKIN_xxx
  const baseId = hero.id.replace(/_SKIN_.+$/, '');
  if (baseId !== hero.id) {
    for (const cand of [`${baseId}p`, `${baseId}hp`, `${baseId}_HP`]) {
      if (heroPowersById.has(cand)) return heroPowersById.get(cand);
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.artFor) {
    const ids = JSON.parse(fs.readFileSync(args.artFor, 'utf8'));
    await downloadArtIds(Array.isArray(ids) ? ids : []);
    return;
  }

  let cards;
  let finalUrl = args.from || args.url;
  if (args.from) {
    cards = JSON.parse(fs.readFileSync(args.from, 'utf8'));
  } else {
    const fetched = await fetchJson(args.url);
    cards = fetched.data;
    finalUrl = fetched.finalUrl;
  }

  if (!Array.isArray(cards)) {
    throw new Error('Expected cards.json to be an array');
  }

  const byId = new Map();
  const byDbfId = new Map();
  const heroPowersById = new Map();

  for (const c of cards) {
    if (c.id) byId.set(c.id, c);
    if (typeof c.dbfId === 'number') byDbfId.set(c.dbfId, c);
    if (c.type === 'HERO_POWER' && c.id) heroPowersById.set(c.id, c);
  }

  // Diagnostic: check which Battlegrounds markers exist in this build
  const fieldCounts = {
    battlegroundsHero: 0,
    isBattlegroundsPoolMinion: 0,
    isBattlegroundsPoolSpell: 0,
    battlegroundsNormalDbfId: 0,
    battlegroundsPremiumDbfId: 0,
    battlegroundsSkinParentId: 0,
    setBattlegrounds: 0,
    hasTechLevel: 0,
    battlegroundsDarkmoonPrizeTurn: 0,
    isBattlegroundsBuddy: 0,
  };
  for (const c of cards) {
    if (c.battlegroundsHero) fieldCounts.battlegroundsHero++;
    if (c.isBattlegroundsPoolMinion) fieldCounts.isBattlegroundsPoolMinion++;
    if (c.isBattlegroundsPoolSpell) fieldCounts.isBattlegroundsPoolSpell++;
    if (c.battlegroundsNormalDbfId) fieldCounts.battlegroundsNormalDbfId++;
    if (c.battlegroundsPremiumDbfId) fieldCounts.battlegroundsPremiumDbfId++;
    if (c.battlegroundsSkinParentId) fieldCounts.battlegroundsSkinParentId++;
    if (c.set === 'BATTLEGROUNDS') fieldCounts.setBattlegrounds++;
    if (typeof c.techLevel === 'number') fieldCounts.hasTechLevel++;
    if (c.isBattlegroundsBuddy) fieldCounts.isBattlegroundsBuddy++;
  }

  const minions = [];
  const goldenDbfIds = new Set();
  const poolMinionIds = new Set();

  for (const c of cards) {
    if (c.isBattlegroundsPoolMinion && c.type === 'MINION' && typeof c.techLevel === 'number' && c.techLevel >= 1 && c.techLevel <= 6) {
      // Skip duos-only minions if marked
      if (c.isBattlegroundsDuosOnly || c.mechanics?.includes?.('DUOS_ONLY') || c.id.startsWith('BGDUO')) continue;
      if (typeof c.battlegroundsNormalDbfId === 'number') continue; // skip golden duplicates
      const goldenCard = typeof c.battlegroundsPremiumDbfId === 'number' ? byDbfId.get(c.battlegroundsPremiumDbfId) : null;
      if (goldenCard) goldenDbfIds.add(goldenCard.dbfId);
      poolMinionIds.add(c.id);
      minions.push({
        id: c.id,
        dbfId: c.dbfId,
        name: c.name || c.id,
        text: cleanText(c.text),
        rawText: c.text || '',
        attack: c.attack ?? 0,
        health: c.health ?? 0,
        techLevel: c.techLevel,
        races: normalizeRaces(c),
        mechanics: Array.isArray(c.mechanics) ? c.mechanics : [],
        goldenId: goldenCard?.id || null,
        goldenDbfId: goldenCard?.dbfId || null,
        goldenAttack: goldenCard?.attack ?? (c.attack ?? 0) * 2,
        goldenHealth: goldenCard?.health ?? (c.health ?? 0) * 2,
        goldenText: cleanText(goldenCard?.text || c.text),
        goldenRawText: goldenCard?.text || c.text || '',
      });
    }
  }
  minions.sort((a, b) => a.techLevel - b.techLevel || a.name.localeCompare(b.name, 'zh-CN'));

  const tavernSpells = [];
  const poolSpellIds = new Set();
  for (const c of cards) {
    if (c.isBattlegroundsPoolSpell && c.type === 'BATTLEGROUND_SPELL' && typeof c.techLevel === 'number' && c.techLevel >= 1 && c.techLevel <= 6) {
      if (c.isBattlegroundsDuosOnly || c.mechanics?.includes?.('DUOS_ONLY')) continue;
      poolSpellIds.add(c.id);
      tavernSpells.push({
        id: c.id,
        dbfId: c.dbfId,
        name: c.name || c.id,
        text: cleanText(c.text),
        rawText: c.text || '',
        cost: c.cost ?? c.techLevel,
        techLevel: c.techLevel,
        spellSchool: c.spellSchool || null,
        mechanics: Array.isArray(c.mechanics) ? c.mechanics : [],
      });
    }
  }
  // Fallback if spell type differs in newer builds
  if (tavernSpells.length === 0) {
    for (const c of cards) {
      if (c.isBattlegroundsPoolSpell && typeof c.techLevel === 'number' && c.techLevel >= 1 && c.techLevel <= 6) {
        if (c.isBattlegroundsDuosOnly) continue;
        poolSpellIds.add(c.id);
        tavernSpells.push({
          id: c.id,
          dbfId: c.dbfId,
          name: c.name || c.id,
          text: cleanText(c.text),
          rawText: c.text || '',
          cost: c.cost ?? c.techLevel,
          techLevel: c.techLevel,
          spellSchool: c.spellSchool || null,
          mechanics: Array.isArray(c.mechanics) ? c.mechanics : [],
        });
      }
    }
  }
  tavernSpells.sort((a, b) => a.techLevel - b.techLevel || a.cost - b.cost || a.name.localeCompare(b.name, 'zh-CN'));

  const heroes = [];
  for (const c of cards) {
    if (!c.battlegroundsHero) continue;
    if (c.battlegroundsSkinParentId) continue; // base heroes only
    if (c.type !== 'HERO') continue;
    const hp = resolveHeroPower(c, byId, byDbfId, heroPowersById);
    heroes.push({
      id: c.id,
      dbfId: c.dbfId,
      name: c.name || c.id,
      armor: c.armor ?? 0,
      health: c.health ?? 30,
      heroPowerId: hp?.id || null,
      heroPowerDbfId: hp?.dbfId || c.heroPowerDbfId || null,
      heroPowerName: hp?.name || '',
      heroPowerCost: hp?.cost ?? 0,
      heroPowerText: cleanText(hp?.text),
      heroPowerRawText: hp?.text || '',
      heroPowerMechanics: Array.isArray(hp?.mechanics) ? hp.mechanics : [],
    });
  }
  heroes.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  // Non-pool Battlegrounds tokens/spells/minions (useful for summoning official tokens with zhCN names & art)
  const tokens = [];
  for (const c of cards) {
    if (poolMinionIds.has(c.id) || poolSpellIds.has(c.id)) continue;
    if (goldenDbfIds.has(c.dbfId)) continue;
    if (typeof c.battlegroundsNormalDbfId === 'number') continue;
    if (c.type === 'MINION' && (c.set === 'BATTLEGROUNDS' || typeof c.techLevel === 'number') && !c.isBattlegroundsBuddy) {
      tokens.push({
        id: c.id,
        dbfId: c.dbfId,
        type: c.type,
        name: c.name || c.id,
        text: cleanText(c.text),
        attack: c.attack ?? 0,
        health: c.health ?? 0,
        techLevel: c.techLevel ?? 1,
        races: normalizeRaces(c),
        mechanics: Array.isArray(c.mechanics) ? c.mechanics : [],
      });
    } else if ((c.type === 'SPELL' || c.type === 'BATTLEGROUND_SPELL') && c.set === 'BATTLEGROUNDS' && !c.isBattlegroundsPoolSpell) {
      tokens.push({
        id: c.id,
        dbfId: c.dbfId,
        type: c.type,
        name: c.name || c.id,
        text: cleanText(c.text),
        cost: c.cost ?? 0,
        techLevel: c.techLevel ?? 1,
        mechanics: Array.isArray(c.mechanics) ? c.mechanics : [],
      });
    }
  }

  // Extract build number from redirected URL if available
  const buildMatch = String(finalUrl).match(/\/v1\/(\d+)\//);
  const buildId = buildMatch ? buildMatch[1] : 'unknown';

  const tribeCounts = {};
  for (const m of minions) {
    if (m.races.length === 0) {
      tribeCounts.NEUTRAL = (tribeCounts.NEUTRAL || 0) + 1;
    } else {
      for (const r of m.races) {
        tribeCounts[r] = (tribeCounts[r] || 0) + 1;
      }
    }
  }

  const output = {
    meta: {
      syncedAt: new Date().toISOString(),
      sourceUrl: args.url,
      finalUrl,
      buildId,
      totalRawCards: cards.length,
      fieldCounts,
      counts: {
        heroes: heroes.length,
        heroesWithPower: heroes.filter((h) => h.heroPowerId).length,
        minions: minions.length,
        tavernSpells: tavernSpells.length,
        tokens: tokens.length,
      },
      tribeCounts,
    },
    heroes,
    minions,
    tavernSpells,
    tokens,
  };

  if (!args.dumpStatsOnly) {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2), 'utf8');
    console.log(`[sync-cards] Wrote ${OUT_FILE}`);
  }

  console.log('[sync-cards] Summary:', JSON.stringify(output.meta, null, 2));

  if (args.cacheArt) {
    const ids = [
      'TB_BaconShopBob',
      ...heroes.map((h) => h.id),
      ...heroes.map((h) => h.heroPowerId).filter(Boolean),
      ...minions.map((m) => m.id),
      ...tavernSpells.map((s) => s.id),
    ];
    await downloadArtIds(ids);
  }
}

main().catch((err) => {
  console.error('[sync-cards] FAILED:', err);
  process.exit(1);
});
