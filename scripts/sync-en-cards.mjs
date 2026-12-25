#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'src', 'data');
const OUT_FILE = path.join(DATA_DIR, 'en-cards.json');
const EN_URL = 'https://api.hearthstonejson.com/v1/latest/enUS/cards.json';

function cleanText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\[x\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\s*\(\{0\}\s*left\)/gi, '')
    .replace(/\{0\}/g, '')
    .replace(/\$(\d+)/g, '$1')
    .replace(/#(\d+)/g, '$1')
    .replace(/@/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SYNTHETIC_FALLBACKS = {
  TRIPLE_REWARD: {
    n: 'Triple Reward',
    t: 'Discover a minion from a higher Tavern Tier.',
  },
  BG37_Giant_805t: {
    n: 'Fungal Apprentice',
    t: 'Battlecry: Cast its taught Tavern spell on a friendly minion.',
  },
  BG20_GEM_Taunt: {
    n: 'Blood Gem',
    t: 'Give a minion +1/+1. If it is a Quilboar, also give it Taunt.',
  },
  BG20_GEM_DivineShield: {
    n: 'Blood Gem',
    t: 'Give a minion +1/+1. If it is a Quilboar, also give it Divine Shield.',
  },
  BG20_GEM_Reborn: {
    n: 'Blood Gem',
    t: 'Give a minion +1/+1. If it is a Quilboar, also give it Reborn.',
  },
  BG36_520t: {
    n: 'Locked Chest',
    t: 'Unplayable. After 5 turns, open it to get a random Golden minion with a minion type!',
  },
  BG22_HERO_001p_t1: {
    n: 'Earth Invocation',
    t: 'Start of Combat: Give 4 random friendly minions "Deathrattle: Summon a 1/1 Elemental."',
  },
  BG22_HERO_001p_t2: {
    n: 'Fire Invocation',
    t: 'Start of Combat: Double your left-most minion\'s Attack.',
  },
  BG22_HERO_001p_t3: {
    n: 'Water Invocation',
    t: 'Start of Combat: Give your right-most minion Taunt and Divine Shield.',
  },
  BG22_HERO_001p_t4: {
    n: 'Lightning Invocation',
    t: 'Start of Combat: Deal 1 damage to 5 random enemy minions.',
  },
  BG22_HERO_001p_t1t: {
    n: 'Elemental',
    t: '',
  },
  BG20_HERO_283p_t1: {
    n: 'Westfall',
    t: 'In 1 turn, get a random Tavern spell that costs (1).',
  },
  BG20_HERO_283p_t2: {
    n: 'Ironforge',
    t: 'In 2 turns, gain 2 Gold.',
  },
  BG20_HERO_283p_t3: {
    n: 'Eastern Plaguelands',
    t: 'In 3 turns, Discover a minion of your Tier.',
  },
  TB_BaconShop_HERO_90_TicketReward: {
    n: 'Darkmoon Prize',
    t: 'Discover a Darkmoon Prize.',
  },
  TB_BaconShop_HP_105t: {
    n: "Fish of N'Zoth",
    t: "After a friendly Deathrattle minion dies in combat, gain its Deathrattle.",
  },
  TB_BaconShop_HP_033t: {
    n: 'Amalgam',
    t: 'This has all minion types.',
  },
  BG23_HERO_201pt: {
    n: "Ozumat's Tentacle",
    t: '',
  },
  BG22_HERO_305t: {
    n: 'Whelp',
    t: '',
  },
};

async function main() {
  console.log(`[sync-en] Downloading official enUS DBF JSON from ${EN_URL} ...`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  let cards;
  try {
    const res = await fetch(EN_URL, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'bg-trainer-i18n/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    cards = await res.json();
  } finally {
    clearTimeout(timeout);
  }
  console.log(`[sync-en] Loaded ${cards.length} official enUS cards.`);

  const byId = new Map();
  const byDbf = new Map();
  for (const c of cards) {
    if (c.id) byId.set(c.id, c);
    if (c.dbfId) byDbf.set(c.dbfId, c);
  }

  const synced = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'synced-bg-catalog.json'), 'utf8'));
  const tw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'timewarped-catalog.json'), 'utf8'));
  const trinkets = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'trinkets-catalog.json'), 'utf8'));
  const buddiesPath = path.join(DATA_DIR, 'buddies-catalog.json');
  const buddiesData = fs.existsSync(buddiesPath) ? JSON.parse(fs.readFileSync(buddiesPath, 'utf8')) : { buddies: [] };
  const questsSrc = fs.readFileSync(path.join(ROOT, 'src', 'engine', 'quests.ts'), 'utf8');
  const loaderSrc = fs.readFileSync(path.join(ROOT, 'src', 'data', 'catalogLoader.ts'), 'utf8');

  const out = {};
  const stats = { heroes: 0, minions: 0, spells: 0, tokens: 0, tw: 0, t7: 0, trinkets: 0, quests: 0, buddies: 0, missing: [] };

  const resolveGoldenText = (def) => {
    let gCard = null;
    if (def.goldenId && byId.has(def.goldenId)) gCard = byId.get(def.goldenId);
    else if (def.goldenDbfId && byDbf.has(def.goldenDbfId)) gCard = byDbf.get(def.goldenDbfId);
    else {
      const enBase = byId.get(def.id) || (def.dbfId ? byDbf.get(def.dbfId) : null);
      if (enBase?.battlegroundsPremiumDbfId && byDbf.has(enBase.battlegroundsPremiumDbfId)) {
        gCard = byDbf.get(enBase.battlegroundsPremiumDbfId);
      } else if (byId.has(`${def.id}_G`)) {
        gCard = byId.get(`${def.id}_G`);
      } else if (byId.has(`${def.id}t`)) {
        // ignore non-golden token fallback
      }
    }
    return gCard ? cleanText(gCard.text) : '';
  };

  const putEntry = (id, dbfId, meta = {}) => {
    if (!id) return false;
    const en = byId.get(id) || (dbfId ? byDbf.get(dbfId) : null);
    if (!en) {
      if (SYNTHETIC_FALLBACKS[id]) {
        out[id] = { ...SYNTHETIC_FALLBACKS[id] };
        return true;
      }
      return false;
    }
    const cleanedName = cleanText(en.name);
    const entry = { n: cleanedName || id };
    const t = cleanText(en.text);
    if (t) entry.t = t;
    const gt = resolveGoldenText({ id, dbfId, goldenId: meta.goldenId, goldenDbfId: meta.goldenDbfId });
    if (gt && gt !== t) entry.gt = gt;
    if (meta.heroPowerId) {
      const hp = byId.get(meta.heroPowerId);
      if (hp) {
        const hpn = cleanText(hp.name);
        const hpt = cleanText(hp.text);
        if (hpn) entry.hpn = hpn;
        if (hpt) entry.hpt = hpt;
      }
    }
    out[id] = entry;
    return true;
  };

  for (const h of synced.heroes || []) {
    if (putEntry(h.id, h.dbfId, { heroPowerId: h.heroPowerId })) stats.heroes++;
    else stats.missing.push(`hero:${h.id}(${h.name})`);
    if (h.heroPowerId) putEntry(h.heroPowerId, h.heroPowerDbfId);
  }
  for (const m of synced.minions || []) {
    if (putEntry(m.id, m.dbfId, { goldenId: m.goldenId, goldenDbfId: m.goldenDbfId })) stats.minions++;
    else stats.missing.push(`minion:${m.id}(${m.name})`);
  }
  for (const s of synced.tavernSpells || []) {
    if (putEntry(s.id, s.dbfId)) stats.spells++;
    else stats.missing.push(`spell:${s.id}(${s.name})`);
  }
  for (const t of synced.tokens || []) {
    if (putEntry(t.id, t.dbfId)) stats.tokens++;
  }
  for (const group of ['minorMinions', 'minorSpells', 'minorHeroPowerSpells', 'majorMinions', 'majorSpells']) {
    for (const c of tw[group] || []) {
      if (putEntry(c.id, c.dbfId)) stats.tw++;
      else stats.missing.push(`tw:${c.id}(${c.name})`);
    }
  }
  for (const m of tw.tier7Minions || []) {
    if (putEntry(m.id, m.dbfId, { goldenId: m.goldenId, goldenDbfId: m.goldenDbfId })) stats.t7++;
    else stats.missing.push(`t7:${m.id}(${m.name})`);
  }
  for (const hp of tw.secondHeroPowers || []) {
    putEntry(hp.id, hp.dbfId);
    if (hp.spellId) putEntry(hp.spellId);
  }
  for (const tr of [...(trinkets.lesser || []), ...(trinkets.greater || [])]) {
    if (putEntry(tr.id, tr.dbfId)) stats.trinkets++;
    else stats.missing.push(`trinket:${tr.id}(${tr.name})`);
  }
  for (const b of buddiesData.buddies || []) {
    if (putEntry(b.id, b.dbfId, { goldenId: b.goldenId, goldenDbfId: b.goldenDbfId })) stats.buddies++;
    else stats.missing.push(`buddy:${b.id}(${b.name})`);
  }
  for (const tid of ['TB_BaconShop_HP_105t', 'TB_BaconShop_HP_033t', 'BG23_HERO_201pt', 'BG22_HERO_305t', 'BG35_150t', 'BG33_890t', 'BG_UNG_999t2t1', 'BG34_Giant_324t', 'BG33_300', 'BG35_151', 'BG28_801', 'BG27_HERO_801p']) {
    if (!out[tid]) putEntry(tid);
  }
  for (const m of questsSrc.matchAll(/'(BG\d+_(?:Quest|Reward)_[A-Za-z0-9_]+)'/g)) {
    const qid = m[1];
    if (!out[qid]) {
      if (putEntry(qid)) stats.quests++;
      else stats.missing.push(`quest:${qid}`);
    }
  }
  for (const m of loaderSrc.matchAll(/id:\s*'([A-Za-z0-9_]+)'/g)) {
    const eid = m[1];
    if (!out[eid]) putEntry(eid);
  }
  for (const [k, v] of Object.entries(SYNTHETIC_FALLBACKS)) {
    if (!out[k]) out[k] = { ...v };
  }

  // Print sample keyword references so we verify exact Blizzard enUS wording (especially RESILIENT)
  console.log('\n[sync-en] Keyword wording samples:');
  for (const sampleId of ['BG37_Giant_532', 'BG25_016', 'BG34_322', 'BG37_Giant_811', 'BG37_022', 'BG37_900']) {
    if (out[sampleId]) console.log(`  ${sampleId}: ${out[sampleId].n} | ${out[sampleId].t}`);
  }

  console.log('\n[sync-en] Coverage:', {
    totalKeys: Object.keys(out).length,
    heroes: stats.heroes,
    minions: stats.minions,
    spells: stats.spells,
    tokens: stats.tokens,
    tw: stats.tw,
    t7: stats.t7,
    trinkets: stats.trinkets,
    buddies: stats.buddies,
    quests: stats.quests,
    missingCount: stats.missing.length,
  });
  if (stats.missing.length > 0) {
    console.log('[sync-en] Missing IDs:', stats.missing.slice(0, 30));
  }

  fs.writeFileSync(OUT_FILE, JSON.stringify(out), 'utf8');
  console.log(`[sync-en] Wrote ${OUT_FILE} (${(fs.statSync(OUT_FILE).size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error('[sync-en] Failed:', err);
  process.exit(1);
});
