import fs from 'node:fs';
import path from 'node:path';

const ART_DIR = path.resolve('public/art');
fs.mkdirSync(ART_DIR, { recursive: true });

// Fallback art mapping when a BG token shares art with a Standard card on HearthstoneJSON CDN
const FALLBACK_ART = {
  TB_Bacon_Secrets_01: 'ICC_200',     // 眼镜蛇陷阱
  TB_Bacon_Secrets_02: 'EX1_554',     // 毒蛇陷阱
  TB_Bacon_Secrets_07: 'BOT_908',     // 自动防御矩阵
  TB_Bacon_Secrets_10: 'EX1_136',     // 救赎
  TB_Bacon_Secrets_13: 'AT_073',      // 争强好胜
  TB_Bacon_Secrets_14: 'CS3_016',     // 清算
  TB_Bacon_Secrets_15: 'BT_203',      // 集群战术
  BG24_HERO_100p: 'BG24_HERO_100',
};

const REQUIRED_IDS = [
  // 7 Heroes + Hero Powers
  'BG24_HERO_100', 'BG24_HERO_100p',
  'BG25_HERO_100', 'BG25_HERO_100p', 'BG25_HERO_100pt',
  'TB_BaconShop_HERO_21', 'TB_BaconShop_HP_020',
  'BG25_HERO_105', 'BG25_HERO_105p',
  'BG31_HERO_801', 'BG31_HERO_801p',
  'BG31_HERO_802', 'BG31_HERO_802p',
  'BG31_HERO_811', 'BG31_HERO_811p', 'BG31_HERO_811p2', 'BG31_HERO_811p3',

  // Official BG Secrets (7)
  'TB_Bacon_Secrets_01',
  'TB_Bacon_Secrets_02',
  'TB_Bacon_Secrets_07',
  'TB_Bacon_Secrets_10',
  'TB_Bacon_Secrets_13',
  'TB_Bacon_Secrets_14',
  'TB_Bacon_Secrets_15',

  // Raynor Battlecruiser + Upgrades
  'BG31_HERO_801pt',
  'BG31_HERO_801pta', 'BG31_HERO_801pta2', 'BG31_HERO_801pta3', 'BG31_HERO_801pta4', 'BG31_HERO_801pta5', 'BG31_HERO_801pta6',
  'BG31_HERO_801ptb', 'BG31_HERO_801ptb2', 'BG31_HERO_801ptb3', 'BG31_HERO_801ptb4', 'BG31_HERO_801ptb5', 'BG31_HERO_801ptb6',
  'BG31_HERO_801ptc', 'BG31_HERO_801ptc2', 'BG31_HERO_801ptc3', 'BG31_HERO_801ptc4', 'BG31_HERO_801ptc5', 'BG31_HERO_801ptc6',
  'BG31_HERO_801ptd', 'BG31_HERO_801ptd2', 'BG31_HERO_801ptd3', 'BG31_HERO_801ptd4', 'BG31_HERO_801ptd5', 'BG31_HERO_801ptd6',
  'BG31_HERO_801pte', 'BG31_HERO_801pte2', 'BG31_HERO_801pte3', 'BG31_HERO_801pte4', 'BG31_HERO_801pte5', 'BG31_HERO_801pte6',
  'BG31_HERO_801ptf', 'BG31_HERO_801pth', 'BG31_HERO_801pti', 'BG31_HERO_801ptj',

  // Artanis Protoss
  'BG31_HERO_802pt',
  'BG31_HERO_802pt1',
  'BG31_HERO_802pt1t',
  'BG31_HERO_802pt4',
  'BG31_HERO_802pt5',
  'BG31_HERO_802pt7',

  // Kerrigan Zerg
  'BG31_HERO_811t',
  'BG31_HERO_811t2',
  'BG31_HERO_811t3',
  'BG31_HERO_811t4',
  'BG31_HERO_811t5',
  'BG31_HERO_811t6',
  'BG31_HERO_811t7',
  'BG31_HERO_811t8',
  'BG31_HERO_811t9',
  'BG31_HERO_811t10',

  // Denathrius Quests & Rewards
  'BG24_Quest_126', 'BG24_Quest_313', 'BG24_Quest_112', 'BG27_Quest_800',
  'BG28_Quest_500', 'BG24_Quest_124', 'BG24_Quest_352', 'BG24_Quest_311',
  'BG24_Reward_350', 'BG24_Reward_130', 'BG24_Reward_306', 'BG24_Reward_128',
  'BG24_Reward_361', 'BG24_Reward_313', 'BG24_Reward_309', 'BG24_Reward_107',
  'BG24_Reward_111', 'BG24_Reward_109', 'BG24_Reward_312', 'BG24_Reward_131',
  'BG24_Reward_308', 'BG28_Reward_501', 'BG28_Reward_500', 'BG28_Reward_515',
  'BG24_Reward_129', 'BG27_Reward_811', 'BG33_Reward_012',

  // Galewing Flight Paths & Bru'kan Elemental Invocations
  'BG20_HERO_283p_t1', 'BG20_HERO_283p_t2', 'BG20_HERO_283p_t3',
  'BG22_HERO_001p_t1', 'BG22_HERO_001p_t1t', 'BG22_HERO_001p_t2', 'BG22_HERO_001p_t3', 'BG22_HERO_001p_t4',
];

async function tryDownload(cardId, destFile) {
  const candidates = [cardId];
  if (FALLBACK_ART[cardId]) candidates.push(FALLBACK_ART[cardId]);
  // For Raynor tiered variants like BG31_HERO_801pta2 -> fallback to BG31_HERO_801pta
  const m = cardId.match(/^(BG31_HERO_801pt[a-e])[2-7]$/);
  if (m) candidates.push(m[1]);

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
  const unique = Array.from(new Set(REQUIRED_IDS));
  let okCount = 0;
  let skipCount = 0;
  const failed = [];

  for (const id of unique) {
    const dest = path.join(ART_DIR, `${id}.jpg`);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 500) {
      skipCount++;
      continue;
    }
    const r = await tryDownload(id, dest);
    if (r.ok) {
      okCount++;
      console.log(`OK ${id} <- ${r.used} (${r.bytes}B)`);
    } else {
      failed.push(id);
      console.log(`FAIL ${id}`);
    }
  }
  console.log(`\nDone: downloaded=${okCount}, existing=${skipCount}, failed=${failed.length}`);
  if (failed.length) console.log('Failed IDs:', failed.join(', '));
}

main();
