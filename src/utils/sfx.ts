import manifestRaw from '../data/sfx-manifest.json';

interface SfxManifest {
  slots: Record<string, string>;
  voices: Record<string, string[]>;
  pools?: Record<string, string[]>;
}

const manifest = manifestRaw as SfxManifest;
const BASE_URL = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

function assetUrl(p: string): string {
  return p.startsWith('/') ? `${BASE_URL}${p.slice(1)}` : p;
}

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
const bgmBlobUrls = new Map<'recruit' | 'combat', string>();
const bgmBlobLoading = new Map<'recruit' | 'combat', Promise<string | null>>();

let ropeDesired = false;
let ropeSource: AudioBufferSourceNode | null = null;
let ropeGain: GainNode | null = null;
let ropeLoading = false;

let voiceSource: AudioBufferSourceNode | null = null;
let voiceGain: GainNode | null = null;
let lastBobTimeByKind: Record<string, number> = {};
let unlocked = false;
let bobVoiceDisabledByLang = false;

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

function loadBgmBlobUrl(kind: 'recruit' | 'combat'): Promise<string | null> {
  const existing = bgmBlobUrls.get(kind);
  if (existing) return Promise.resolve(existing);
  const inflight = bgmBlobLoading.get(kind);
  if (inflight) return inflight;
  const rawUrl = kind === 'recruit' ? manifest.slots.bgmRecruit : manifest.slots.bgmCombat;
  if (!rawUrl || typeof fetch === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return Promise.resolve(null);
  }
  const task = fetch(assetUrl(rawUrl))
    .then((r) => (r.ok ? r.blob() : null))
    .then((blob) => {
      bgmBlobLoading.delete(kind);
      if (!blob) return null;
      const objUrl = URL.createObjectURL(blob);
      bgmBlobUrls.set(kind, objUrl);
      return objUrl;
    })
    .catch(() => {
      bgmBlobLoading.delete(kind);
      return null;
    });
  bgmBlobLoading.set(kind, task);
  return task;
}

function ensureBgmElement(kind: 'recruit' | 'combat'): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  const cached = kind === 'recruit' ? bgmRecruitEl : bgmCombatEl;
  if (cached) return cached;
  const blobUrl = bgmBlobUrls.get(kind);
  if (!blobUrl) {
    void loadBgmBlobUrl(kind).then((loaded) => {
      if (!loaded) return;
      if (bgmMode !== kind || !unlocked || volumes.muted || volumes.bgmVolume <= 0) return;
      applyBgmVolumes();
    });
    return null;
  }
  const el = new Audio(blobUrl);
  el.loop = true;
  el.preload = 'none';
  if (kind === 'recruit') bgmRecruitEl = el;
  else bgmCombatEl = el;
  return el;
}

function stopRopeNode(): void {
  if (ropeSource) {
    try {
      ropeSource.stop();
    } catch {
      // ignore already stopped
    }
    try {
      ropeSource.disconnect();
    } catch {
      // ignore
    }
    ropeSource = null;
  }
  if (ropeGain) {
    try {
      ropeGain.disconnect();
    } catch {
      // ignore
    }
    ropeGain = null;
  }
}

function stopVoiceNode(): void {
  if (voiceSource) {
    try {
      voiceSource.stop();
    } catch {
      // ignore
    }
    try {
      voiceSource.disconnect();
    } catch {
      // ignore
    }
    voiceSource = null;
  }
  if (voiceGain) {
    try {
      voiceGain.disconnect();
    } catch {
      // ignore
    }
    voiceGain = null;
  }
}

function syncRopeState(): void {
  const shouldPlay = ropeDesired && unlocked && !volumes.muted && volumes.sfxVolume > 0;
  if (!shouldPlay) {
    stopRopeNode();
    return;
  }
  const targetVol = curveVol(volumes.sfxVolume, MASTER_ROPE_BUS);
  if (ropeSource && ropeGain) {
    ropeGain.gain.value = targetVol;
    return;
  }
  const url = manifest.slots.rope;
  if (!url) return;
  const startRopeWithBuf = (buf: AudioBuffer) => {
    if (!ropeDesired || !unlocked || volumes.muted || volumes.sfxVolume <= 0) return;
    if (ropeSource) return;
    const ctx = getCtx();
    if (!ctx) return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = curveVol(volumes.sfxVolume, MASTER_ROPE_BUS);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (ropeSource === src) {
          ropeSource = null;
          ropeGain = null;
        }
      };
      ropeSource = src;
      ropeGain = gain;
      src.start();
    } catch {
      ropeSource = null;
      ropeGain = null;
    }
  };
  const cached = bufferCache.get(url);
  if (cached) {
    startRopeWithBuf(cached);
    return;
  }
  if (ropeLoading) return;
  ropeLoading = true;
  void loadBuffer(url).then((buf) => {
    ropeLoading = false;
    if (buf) startRopeWithBuf(buf);
  });
}

function applyBgmVolumes(): void {
  const targetVol = volumes.muted ? 0 : curveVol(volumes.bgmVolume, MASTER_BGM_BUS);
  if (bgmMode === 'recruit' && unlocked && targetVol > 0) {
    const recruit = ensureBgmElement('recruit');
    if (recruit) {
      recruit.volume = targetVol;
      if (recruit.paused) void recruit.play().catch(() => {});
    }
  } else if (bgmRecruitEl) {
    bgmRecruitEl.volume = 0;
    if (!bgmRecruitEl.paused && (bgmMode !== 'recruit' || volumes.muted || targetVol === 0)) {
      bgmRecruitEl.pause();
    }
  }
  if (bgmMode === 'combat' && unlocked && targetVol > 0) {
    const combat = ensureBgmElement('combat');
    if (combat) {
      combat.volume = targetVol;
      if (combat.paused) void combat.play().catch(() => {});
    }
  } else if (bgmCombatEl) {
    bgmCombatEl.volume = 0;
    if (!bgmCombatEl.paused && (bgmMode !== 'combat' || volumes.muted || targetVol === 0)) {
      bgmCombatEl.pause();
    }
  }
  syncRopeState();
  if (voiceGain) {
    if (volumes.muted || volumes.voiceVolume <= 0) {
      stopVoiceNode();
    } else {
      voiceGain.gain.value = curveVol(volumes.voiceVolume, MASTER_VOICE_BUS);
    }
  }
}

async function loadBuffer(url: string): Promise<AudioBuffer | null> {
  if (bufferCache.has(url)) return bufferCache.get(url)!;
  if (loadingUrls.has(url)) return loadingUrls.get(url)!;
  const ctx = getCtx();
  if (!ctx) return null;

  const task = fetch(assetUrl(url))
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
      if (buf && !volumes.muted && volumes.sfxVolume > 0) playBuf(buf);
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
  if (ropeDesired === active && (active ? !!ropeSource : !ropeSource)) return;
  ropeDesired = active;
  syncRopeState();
}

export function setBobVoiceDisabledByLang(disabled: boolean): void {
  bobVoiceDisabledByLang = disabled;
  if (disabled) stopVoiceNode();
}

export function playBobVoice(kind: BobVoiceKind, opts?: { chance?: number; cooldownMs?: number; force?: boolean }): void {
  if (bobVoiceDisabledByLang || !unlocked || volumes.muted || volumes.voiceVolume <= 0) return;
  const pool = manifest.voices[kind];
  if (!pool || pool.length === 0) return;

  const now = Date.now();
  const cooldown = opts?.cooldownMs ?? (kind === 'bobBuy' || kind === 'bobSell' ? 7500 : 2500);
  if (!opts?.force) {
    if (now - (lastBobTimeByKind[kind] ?? 0) < cooldown) return;
    if (opts?.chance !== undefined && Math.random() > opts.chance) return;
    if (voiceSource) return;
  }

  lastBobTimeByKind[kind] = now;
  const url = pool[Math.floor(Math.random() * pool.length)];
  const playBuf = (buf: AudioBuffer) => {
    if (!unlocked || volumes.muted || volumes.voiceVolume <= 0) return;
    const ctx = getCtx();
    if (!ctx) return;
    stopVoiceNode();
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = curveVol(volumes.voiceVolume, MASTER_VOICE_BUS);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (voiceSource === src) {
          voiceSource = null;
          voiceGain = null;
        }
      };
      voiceSource = src;
      voiceGain = gain;
      src.start();
    } catch {
      voiceSource = null;
      voiceGain = null;
    }
  };
  const cached = bufferCache.get(url);
  if (cached) {
    playBuf(cached);
  } else {
    void loadBuffer(url).then((buf) => {
      if (buf && !volumes.muted && volumes.voiceVolume > 0) playBuf(buf);
    });
  }
}

export const sfx = {
  unlockAudio,
  setAudioVolumes,
  setBobVoiceDisabledByLang,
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
