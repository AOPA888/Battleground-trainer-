import type { GameState, MatchHistoryEntry, SavedSnapshot } from '../engine/types';

const AUTOSAVE_KEY = 'bg_trainer_autosave_v1';
const HISTORY_KEY = 'bg_trainer_history_v1';
const SNAPSHOTS_KEY = 'bg_trainer_snapshots_v1';
const SETTINGS_KEY = 'bg_trainer_settings_v2';
const LEGACY_SETTINGS_KEY = 'bg_trainer_settings_v1';

const DEFAULT_SETTINGS: UserSettings = {
  muted: false,
  combatSpeed: 2,
  sfxVolume: 0.48,
  bgmVolume: 0.32,
  voiceVolume: 0.55,
};

export interface UserSettings {
  muted: boolean;
  combatSpeed: 1 | 2 | 4;
  sfxVolume: number;
  bgmVolume: number;
  voiceVolume: number;
}

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      // Carry over mute/combatSpeed from v1, while resetting loud v1 volumes to comfortable v2 defaults
      const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (legacyRaw) {
        const lp = JSON.parse(legacyRaw) as Partial<UserSettings>;
        return {
          ...DEFAULT_SETTINGS,
          muted: !!lp.muted,
          combatSpeed: lp.combatSpeed === 1 || lp.combatSpeed === 4 ? lp.combatSpeed : 2,
        };
      }
      return { ...DEFAULT_SETTINGS };
    }
    const p = JSON.parse(raw) as Partial<UserSettings>;
    return {
      muted: !!p.muted,
      combatSpeed: p.combatSpeed === 1 || p.combatSpeed === 4 ? p.combatSpeed : 2,
      sfxVolume: typeof p.sfxVolume === 'number' ? Math.max(0, Math.min(1, p.sfxVolume)) : DEFAULT_SETTINGS.sfxVolume,
      bgmVolume: typeof p.bgmVolume === 'number' ? Math.max(0, Math.min(1, p.bgmVolume)) : DEFAULT_SETTINGS.bgmVolume,
      voiceVolume: typeof p.voiceVolume === 'number' ? Math.max(0, Math.min(1, p.voiceVolume)) : DEFAULT_SETTINGS.voiceVolume,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

export function saveAutosave(state: GameState): void {
  try {
    if (state.phase === 'GAME_OVER') {
      localStorage.removeItem(AUTOSAVE_KEY);
      return;
    }
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function loadAutosave(): GameState | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<GameState>;
    if (
      !p ||
      typeof p !== 'object' ||
      !Array.isArray(p.players) ||
      p.players.length < 2 ||
      !p.phase ||
      p.phase === 'GAME_OVER' ||
      !p.rng ||
      !Array.isArray(p.activeTribes)
    ) {
      return null;
    }
    const validPlayers = p.players.every(
      (pl) => pl && typeof pl === 'object' && Array.isArray(pl.board) && Array.isArray(pl.hand) && Array.isArray(pl.shop) && pl.persistentData && pl.turnCounters,
    );
    if (!validPlayers) return null;
    return p as GameState;
  } catch {
    return null;
  }
}

export function clearAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    // ignore
  }
}

export function loadMatchHistory(): MatchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendMatchHistory(entry: MatchHistoryEntry): MatchHistoryEntry[] {
  const prev = loadMatchHistory();
  const next = [entry, ...prev].slice(0, 100);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadSnapshots(): SavedSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSnapshots(snapshots: SavedSnapshot[]): void {
  try {
    localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots.slice(0, 30)));
  } catch {
    // ignore
  }
}
