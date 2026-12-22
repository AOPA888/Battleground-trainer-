import manifestRaw from '../data/sfx-manifest.json';

interface SfxManifest {
  slots: Record<string, string>;
  voices: Record<string, string[]>;
  pools?: Record<string, string[]>;
}

const manifest = manifestRaw as SfxManifest;

// Calibrated master bus scaling so official HS audio (mastered near 0 dBFS) sounds comfortable
const MASTER_SFX_BUS = 0.34;
const MASTER_BGM_BUS = 0.24;
const MASTER_VOICE_BUS = 0.42;
const MASTER_ROPE_BUS = 0.22;

function curveVol(v: number, bus: number): number {
  const clamped = Math.max(0, Math.min(1, v));
  return Math.max(0, Math.min(1, Math.pow(clamped, 1.35) * bus));
}

export interface AudioVolumes {
  muted: boolean;
  sfxVolume: number;
  bgmVolume: number;
  voiceVolume: number;
}

type BgmMode = 'none' | 'recruit' | 'combat';
export type BobVoiceKind =
  | 'bobRecruit'
  | 'bobBuy'
  | 'bobSell'
  | 'bobUpgrade'
  | 'bobTriple'
  | 'bobFreeze'
  | 'bobWin'
  | 'bobLoss'
  | 'bobFirstPlace'
  | 'bobFlavor';

let audioCtx: AudioContext | null = null;
let volumes: AudioVolumes = {
  muted: false,
  sfxVolume: 0.48,
  bgmVolume: 0.32,
  voiceVolume: 0.55,
};

const bufferCache = new Map<string, AudioBuffer>();
const loadingUrls = new Map<string, Promise<AudioBuffer | null>>();
const lastPoolIdx: Record<string, number> = {};
let lastHoverAt = 0;
let lastCardHoverAt = 0;

let bgmMode: BgmMode = 'none';
let bgmRecruitEl: HTMLAudioElement | null = null;
let bgmCombatEl: HTMLAudioElement | null = null;
let ropeEl: HTMLAudioElement | null = null;
let voiceEl: HTMLAudioElement | null = null;
let lastBobTimeByKind: Record<string, number> = {};
let unlocked = false;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const AC =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function getBgmElements(): { recruit: HTMLAudioElement | null; combat: HTMLAudioElement | null } {
  if (typeof window === 'undefined') return { recruit: null, combat: null };
  if (!bgmRecruitEl && manifest.slots.bgmRecruit) {
    bgmRecruitEl = new Audio(manifest.slots.bgmRecruit);
    bgmRecruitEl.loop = true;
    bgmRecruitEl.preload = 'auto';
  }
  if (!bgmCombatEl && manifest.slots.bgmCombat) {
    bgmCombatEl = new Audio(manifest.slots.bgmCombat);
    bgmCombatEl.loop = true;
    bgmCombatEl.preload = 'auto';
  }
  return { recruit: bgmRecruitEl, combat: bgmCombatEl };
}

function applyBgmVolumes(): void {
  const { recruit, combat } = getBgmElements();
  const targetVol = volumes.muted ? 0 : curveVol(volumes.bgmVolume, MASTER_BGM_BUS);
  if (recruit) {
    if (bgmMode === 'recruit' && unlocked && targetVol > 0) {
      recruit.volume = targetVol;
      if (recruit.paused) void recruit.play().catch(() => {});
    } else {
      recruit.volume = 0;
      if (!recruit.paused && (bgmMode !== 'recruit' || volumes.muted || targetVol === 0)) recruit.pause();
    }
  }
  if (combat) {
    if (bgmMode === 'combat' && unlocked && targetVol > 0) {
      combat.volume = targetVol;
      if (combat.paused) void combat.play().catch(() => {});
    } else {
      combat.volume = 0;
      if (!combat.paused && (bgmMode !== 'combat' || volumes.muted || targetVol === 0)) combat.pause();
    }
  }
  if (ropeEl) {
    ropeEl.volume = volumes.muted ? 0 : curveVol(volumes.sfxVolume, MASTER_ROPE_BUS);
  }
  if (voiceEl) {
    voiceEl.volume = volumes.muted ? 0 : curveVol(volumes.voiceVolume, MASTER_VOICE_BUS);
  }
}

async function loadBuffer(url: string): Promise<AudioBuffer | null> {
  if (bufferCache.has(url)) return bufferCache.get(url)!;
  if (loadingUrls.has(url)) return loadingUrls.get(url)!;
  const ctx = getCtx();
  if (!ctx) return null;

  const task = fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((arr) => (arr ? ctx.decodeAudioData(arr) : null))
    .then((buf) => {
      if (buf) bufferCache.set(url, buf);
      loadingUrls.delete(url);
      return buf;
    })
    .catch(() => {
      loadingUrls.delete(url);
      return null;
    });

  loadingUrls.set(url, task);
  return task;
}

function preloadCoreSlots(): void {
  const keys = [
    'buy',
    'buyCardAdd',
    'sell',
    'refresh',
    'refreshFlip',
    'upgrade',
    'levelUp',
    'freeze',
    'unfreeze',
    'playMinion',
    'playSpell',
    'magnetic',
    'magneticLink',
    'cardHover',
    'heroPower',
    'heroPowerFlip',
    'discover',
    'endTurn',
    'endTurnDown',
    'buttonClick',
    'buttonHover',
    'error',
    'triple',
    'crowdCheer',
    'attackLight',
    'attackMedium',
    'attackHeavy',
    'shieldBreak',
    'venom',
    'deathrattle',
    'reborn',
    'death',
    'buff',
    'heroHit',
  ];
  for (const k of keys) {
    const url = manifest.slots[k];
    if (url) void loadBuffer(url);
  }
  const poolKeys = ['boardTap', 'woodTap', 'brazierTap', 'minionDrop', 'drawDeal', 'cardPickup'];
  for (const pk of poolKeys) {
    const pool = manifest.pools?.[pk];
    if (pool) {
      for (const url of pool) {
        void loadBuffer(url);
      }
    }
  }
}

function playUrl(url: string, gainScale = 1.0, playbackRate = 1.0): void {
  if (volumes.muted || volumes.sfxVolume <= 0) return;
  const ctx = getCtx();
  if (!ctx) return;

  const playBuf = (buf: AudioBuffer) => {
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (playbackRate !== 1.0) {
        src.playbackRate.value = playbackRate;
      }
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, curveVol(volumes.sfxVolume, MASTER_SFX_BUS) * gainScale));
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
    } catch {
      // ignore playback race
    }
  };

  const cached = bufferCache.get(url);
  if (cached) {
    playBuf(cached);
  } else {
    void loadBuffer(url).then((buf) => {
      if (buf) playBuf(buf);
    });
  }
}

function playSlot(slot: string, gainScale = 1.0, playbackRate = 1.0): void {
  const url = manifest.slots[slot];
  if (!url) return;
  playUrl(url, gainScale, playbackRate);
}

function playPool(poolKey: string, gainScale = 1.0, pitchJitter = 0.05): void {
  const pool = manifest.pools?.[poolKey];
  if (!pool || pool.length === 0) return;
  let idx = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && idx === lastPoolIdx[poolKey]) {
    idx = (idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
  }
  lastPoolIdx[poolKey] = idx;
  const rate = pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * pitchJitter : 1.0;
  playUrl(pool[idx], gainScale, rate);
}

function delayed(ms: number, fn: () => void): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(fn, ms);
}

export function setSfxMuted(m: boolean): void {
  volumes = { ...volumes, muted: m };
  applyBgmVolumes();
}

export function setAudioVolumes(next: Partial<AudioVolumes>): void {
  volumes = { ...volumes, ...next };
  applyBgmVolumes();
}

export function unlockAudio(): void {
  const ctx = getCtx();
  if (!unlocked) {
    preloadCoreSlots();
  }
  if (ctx?.state === 'running') {
    unlocked = true;
  } else if (ctx) {
    ctx.resume().then(() => {
      unlocked = true;
      applyBgmVolumes();
    }).catch(() => {});
  }
  applyBgmVolumes();
}

export function setBgmMode(mode: BgmMode): void {
  if (bgmMode === mode) return;
  bgmMode = mode;
  applyBgmVolumes();
}

export function setRopeActive(active: boolean): void {
  if (typeof window === 'undefined') return;
  const url = manifest.slots.rope;
  if (!url) return;
  if (!ropeEl) {
    ropeEl = new Audio(url);
    ropeEl.loop = true;
    ropeEl.preload = 'auto';
  }
  ropeEl.volume = volumes.muted ? 0 : curveVol(volumes.sfxVolume, MASTER_ROPE_BUS);
  if (active && unlocked && !volumes.muted && volumes.sfxVolume > 0) {
    if (ropeEl.paused) void ropeEl.play().catch(() => {});
  } else if (!ropeEl.paused) {
    ropeEl.pause();
    ropeEl.currentTime = 0;
  }
}

export function playBobVoice(kind: BobVoiceKind, opts?: { chance?: number; cooldownMs?: number; force?: boolean }): void {
  if (!unlocked || volumes.muted || volumes.voiceVolume <= 0) return;
  const pool = manifest.voices[kind];
  if (!pool || pool.length === 0) return;

  const now = Date.now();
  const cooldown = opts?.cooldownMs ?? (kind === 'bobBuy' || kind === 'bobSell' ? 7500 : 2500);
  if (!opts?.force) {
    if (now - (lastBobTimeByKind[kind] ?? 0) < cooldown) return;
    if (opts?.chance !== undefined && Math.random() > opts.chance) return;
    if (voiceEl && !voiceEl.paused && !voiceEl.ended) return;
  }

  lastBobTimeByKind[kind] = now;
  const url = pool[Math.floor(Math.random() * pool.length)];
  if (!voiceEl) {
    voiceEl = new Audio();
  } else if (!voiceEl.paused) {
    voiceEl.pause();
  }
  voiceEl.src = url;
  voiceEl.volume = curveVol(volumes.voiceVolume, MASTER_VOICE_BUS);
  void voiceEl.play().catch(() => {});
}

export const sfx = {
  unlockAudio,
  setAudioVolumes,
  setBgmMode,
  setRopeActive,
  playBob: playBobVoice,
  boardTap: () => playPool('boardTap', 0.82, 0.06),
  woodTap: () => playPool('woodTap', 0.78, 0.05),
  brazierTap: () => playPool('brazierTap', 0.72, 0.05),
  hover: () => {
    const now = Date.now();
    if (now - lastHoverAt < 90) return;
    lastHoverAt = now;
    playSlot('buttonHover', 0.32);
  },
  cardHover: () => {
    const now = Date.now();
    if (now - lastCardHoverAt < 85) return;
    lastCardHoverAt = now;
    playSlot('cardHover', 0.28);
  },
  cardPickup: () => playPool('cardPickup', 0.72, 0.04),
  magneticLink: () => playSlot('magneticLink', 0.78),
  playAttack: (power = 3) => {
    if (power >= 20) playSlot('attackHeavy', 0.92);
    else if (power >= 7) playSlot('attackMedium', 0.88);
    else playSlot('attackLight', 0.86);
  },
  buy: () => {
    playSlot('buy', 0.9);
    delayed(60, () => playSlot('buyCardAdd', 0.55));
  },
  sell: () => playSlot('sell', 0.92),
  refresh: () => {
    playSlot('refreshFlip', 0.78);
    delayed(70, () => playSlot('refresh', 0.75));
    delayed(140, () => playPool('drawDeal', 0.55, 0.05));
  },
  upgrade: () => {
    playSlot('levelUp', 0.88);
    delayed(90, () => playSlot('upgrade', 0.85));
  },
  freeze: (frozen = true) => playSlot(frozen ? 'freeze' : 'unfreeze', 0.88),
  play: () => {
    if (manifest.pools?.minionDrop?.length) playPool('minionDrop', 0.9, 0.04);
    else playSlot('playMinion', 0.9);
  },
  playMinion: () => {
    if (manifest.pools?.minionDrop?.length) playPool('minionDrop', 0.9, 0.04);
    else playSlot('playMinion', 0.9);
  },
  playSpell: () => playSlot('playSpell', 0.88),
  magnetic: () => playSlot('magnetic', 0.92),
  heroPower: () => {
    playSlot('heroPowerFlip', 0.82);
    delayed(60, () => playSlot('heroPower', 0.65));
  },
  discover: () => playSlot('discover', 0.88),
  endTurn: () => {
    playSlot('endTurnDown', 0.72);
    playSlot('endTurn', 0.88);
  },
  buttonClick: () => playSlot('buttonClick', 0.62),
  phaseRecruit: () => playSlot('phaseRecruit', 0.7),
  phaseCombat: () => playSlot('phaseCombat', 0.76),
  triple: () => {
    playSlot('triple', 0.95);
    delayed(180, () => playSlot('crowdCheer', 0.52));
  },
  hit: () => playSlot('attackLight', 0.82),
  shieldBreak: () => playSlot('shieldBreak', 0.9),
  venom: () => playSlot('venom', 0.88),
  deathrattle: () => playSlot('deathrattle', 0.82),
  reborn: () => playSlot('reborn', 0.86),
  death: () => playSlot('death', 0.8),
  buff: () => playSlot('buff', 0.66),
  heroHit: () => playSlot('heroHit', 0.95),
  victory: () => playSlot('victory', 0.9),
  victoryFirst: () => playSlot('victoryFirst', 0.95),
  defeat: () => playSlot('defeat', 0.9),
  error: () => playSlot('error', 0.85),
};
