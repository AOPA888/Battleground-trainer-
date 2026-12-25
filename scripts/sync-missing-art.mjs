#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ART_DIR = path.join(ROOT, 'public', 'art');
const ART_IDS_FILE = path.join(ROOT, 'src', 'data', 'art-ids.json');

fs.mkdirSync(ART_DIR, { recursive: true });

// Explicit fallback art IDs when a token shares art with a Standard or hero card on HearthstoneJSON CDN
const FALLBACK_ART = {
  BG22_HERO_001p_t1t: 'BG22_HERO_001p_t1',
  BG23_HERO_201pt: 'BG23_HERO_201p',
  BG22_HERO_305t: 'EX1_116t',
  BG35_150t: 'BG35_150',
  BG33_890t: 'BG33_890',
  BG_UNG_999t2t1: 'UNG_999t2t1',
  BG34_Giant_324t: 'BG34_Giant_324',
  TB_BaconShop_HERO_90_TicketReward: 'BGS_Treasures_001',
  BG27_HERO_801p: 'BG27_HERO_801',
  BG30_HERO_101: 'BG30_HERO_304',
  TB_BaconShop_HP_033t: 'TB_BaconShop_HP_033',
  TB_BaconShop_HP_105t: 'TB_BaconShop_HERO_93_Buddy',
};

function collectTargetIds() {
  const ids = new Set();

  // 1. All buddies
  const buddiesPath = path.join(ROOT, 'src', 'data', 'buddies-catalog.json');
  if (fs.existsSync(buddiesPath)) {
    const data = JSON.parse(fs.readFileSync(buddiesPath, 'utf8'));
    for (const b of data.buddies || []) ids.add(b.id);
  }

  // 2. All Darkmoon prizes referenced in timewarped.ts
  const twSrc = fs.readFileSync(path.join(ROOT, 'src', 'engine', 'timewarped.ts'), 'utf8');
  for (const m of twSrc.matchAll(/BGS_Treasures_[A-Za-z0-9_]+/g)) ids.add(m[0]);

  // 3. All trinkets from trinkets-catalog.json
  const trPath = path.join(ROOT, 'src', 'data', 'trinkets-catalog.json');
  if (fs.existsSync(trPath)) {
    const tr = JSON.parse(fs.readFileSync(trPath, 'utf8'));
    for (const t of [...(tr.lesser || []), ...(tr.greater || [])]) ids.add(t.id);
  }

  // 4. All missing hero/minion tokens & special cards
  for (const tid of [
    'TB_BaconShop_HP_105t',
    'TB_BaconShop_HP_033t',
    'BG22_HERO_001p_t1t',
    'BG23_HERO_201pt',
    'BG22_HERO_305t',
    'BG35_150t',
    'BG33_890t',
    'BG_UNG_999t2t1',
    'BG34_Giant_324t',
    'BG33_300',
    'BG35_151',
    'BG28_801',
    'BG27_HERO_801p',
    'TB_BaconShop_HERO_90_TicketReward',
    'BG37_Giant_805t',
    'BG36_520t',
    'BG_ICC_026t',
    'BG37_330t',
  ]) {
    ids.add(tid);
  }

  return [...ids];
}

async function tryDownload(cardId, destFile) {
  const candidates = [cardId];
  if (FALLBACK_ART[cardId]) candidates.push(FALLBACK_ART[cardId]);
  // If ending in _Buddy fail, we can fall back to parent hero art only as last resort (not needed if CDN has it)
  if (cardId.endsWith('_Buddy')) {
    candidates.push(cardId.replace(/_Buddy$/, ''));
  }

  for (const cid of candidates) {
    const url = `https://art.hearthstonejson.com/v1/256x/${cid}.jpg`;
    try {
      const res = await fetch(url);
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 500) {
          fs.writeFileSync(destFile, buf);
          return { ok: true, used: cid, bytes: buf.length };
        }
      }
    } catch {
      // retry next candidate
    }
  }
  return { ok: false };
}

async function main() {
  const targets = collectTargetIds();
  const toDownload = targets.filter((id) => {
    const dest = path.join(ART_DIR, `${id}.jpg`);
    return !(fs.existsSync(dest) && fs.statSync(dest).size > 500);
  });
  console.log(`[sync-missing-art] Targets=${targets.length}, need download=${toDownload.length}`);

  let okCount = 0;
  let fallbackCount = 0;
  const failed = [];
  let idx = 0;
  const CONCURRENCY = 6;

  async function worker() {
    while (idx < toDownload.length) {
      const id = toDownload[idx++];
      const dest = path.join(ART_DIR, `${id}.jpg`);
      const r = await tryDownload(id, dest);
      if (r.ok) {
        okCount++;
        if (r.used !== id) {
          fallbackCount++;
          console.log(`OK(fb) ${id} <- ${r.used} (${r.bytes}B)`);
        }
      } else {
        failed.push(id);
        console.log(`FAIL   ${id}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Regenerate src/data/art-ids.json from actual files in public/art/
  const validIds = fs
    .readdirSync(ART_DIR)
    .filter((f) => f.endsWith('.jpg') && fs.statSync(path.join(ART_DIR, f)).size > 500)
    .map((f) => f.slice(0, -4))
    .sort();
  fs.writeFileSync(ART_IDS_FILE, JSON.stringify(validIds), 'utf8');

  console.log(`[sync-missing-art] Downloaded=${okCount} (fallback=${fallbackCount}), failed=${failed.length}, total art-ids=${validIds.length}`);
  if (failed.length) {
    console.log('[sync-missing-art] Failed IDs:', failed.join(', '));
  }
}

main().catch((err) => {
  console.error('[sync-missing-art] Failed:', err);
  process.exit(1);
});
