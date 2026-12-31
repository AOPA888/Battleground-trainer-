import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ALL_LIVE_TRIBES_10,
  APM_BANNED_HERO_IDS,
  TRIBE_COLORS,
  TRIBE_LABELS_ZH,
  getHeroLobbyIneligibilityReason,
  isHeroAvailableInSeason,
  isHeroLegalForLobby,
  rollRandomTribesForHero,
} from '../engine/constants';
import { getMinionDef } from '../engine/enchantments';
import { isMinionLegalForLobby } from '../engine/pool';
import { isBuddyLegalForLobby } from '../engine/scripts/buddies';
import { isTimewarpedCardLegalForLobby } from '../engine/timewarped';
import type { ActiveCatalog, AidDifficulty, HeroSelectMode, MatchConfig } from '../engine/types';
import {
  locCardName,
  locCardText,
  locDifficulty,
  locHeroName,
  locHeroPowerName,
  locHeroPowerText,
  locTribe,
  matchesCardSearch,
  useLanguage,
} from '../i18n';
import {
  type LocalUpdaterStatus,
  fetchUpdaterStatus,
  runLocalUpdate,
  setLocalAutoUpdate,
} from '../utils/localUpdater';
import { CardArt } from './CardArt';

const APM_HERO_DERIVATIVE_IDS = [
  'TB_BaconShop_HP_105t', // 恩佐斯的鱼
  'TB_BaconShop_HP_033t', // 馆长融合怪
  'BG31_HERO_802pt',      // 巨像（星灵）
  'BG31_HERO_802pt1',     // 航母（星灵）
  'BG31_HERO_802pt4',     // 不朽者（星灵）
  'BG31_HERO_802pt5',     // 虚空辉光舰（星灵）
  'BG31_HERO_802pt7',     // 母舰（星灵）
] as const;

export interface AutosaveSummary {
  heroName: string;
  turn: number;
  modeLabel: string;
  health: number;
  armor: number;
}

interface SetupScreenProps {
  catalog: ActiveCatalog;
  hasAutosave: boolean;
  autosaveSummary?: AutosaveSummary | null;
  onStart: (config: MatchConfig) => void;
  onResume: () => void;
  onClearAutosave?: () => void;
}

/* --- PURE VECTOR SVG EMBLEMS (ZERO EMOJIS) --- */

const StandardCrestSvg: React.FC = () => (
  <svg viewBox="0 0 36 36" className="setup-mode-svg" aria-hidden="true">
    <path d="M18 3l12 4.5v9.8c0 7.6-5 12.9-12 15.7C11 30.2 6 24.9 6 17.3V7.5L18 3z" fill="#3a2410" stroke="#f0ca72" strokeWidth="2.2" />
    <path d="M11.5 23.5L23.5 11.5M24.5 23.5L12.5 11.5" stroke="#fef3c7" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M21 10.5l4-1-.9 4M15 10.5l-4-1 .9 4" fill="#f0ca72" />
    <circle cx="18" cy="18" r="3" fill="#ca8a04" stroke="#fef08a" strokeWidth="1.2" />
  </svg>
);

const MaxCapCrestSvg: React.FC = () => (
  <svg viewBox="0 0 36 36" className="setup-mode-svg" aria-hidden="true">
    <polygon points="18,3 30,11 26,28 18,33 10,28 6,11" fill="#2e1065" stroke="#e9d5ff" strokeWidth="2" />
    <polygon points="18,6 25,13 18,26 11,13" fill="#a855f7" stroke="#fde047" strokeWidth="1.6" />
    <polygon points="18,6 22,13 18,17 14,13" fill="#f3e8ff" opacity="0.85" />
    <path d="M18 2v4M31 11l3-1M5 11l-3-1" stroke="#fde047" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

const ApmCrestSvg: React.FC = () => (
  <svg viewBox="0 0 36 36" className="setup-mode-svg" aria-hidden="true">
    <circle cx="18" cy="18" r="14" fill="#0f2942" stroke="#7dd3fc" strokeWidth="2.2" />
    <path d="M12 9h12M12 27h12" stroke="#fde047" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M13 9c0 5 5 6.5 5 9s-5 4-5 9M23 9c0 5-5 6.5-5 9s5 4 5 9" fill="rgba(56,189,248,0.28)" stroke="#bae6fd" strokeWidth="1.6" />
    <polygon points="18,19 21,25.5 15,25.5" fill="#fde047" />
    <circle cx="18" cy="13" r="2" fill="#38bdf8" />
  </svg>
);

const ShieldBadgeSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path d="M12 2l8 3v6.5c0 5.1-3.3 8.8-8 10.5-4.7-1.7-8-5.4-8-10.5V5l8-3z" fill="#64748b" stroke="#e2e8f0" strokeWidth="1.8" />
    <path d="M12 4.2l5.8 2.2v4.9c0 3.7-2.4 6.5-5.8 8-3.4-1.5-5.8-4.3-5.8-8V6.4L12 4.2z" fill="#334155" />
  </svg>
);

const HeartIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
    <path d="M10 17.2s-7-4.3-7-9.4A4.1 4.1 0 0 1 10 5a4.1 4.1 0 0 1 7 2.8c0 5.1-7 9.4-7 9.4z" fill="#dc2626" stroke="#fecaca" strokeWidth="1.2" />
  </svg>
);

const CoinIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
    <circle cx="10" cy="10" r="8" fill="#eab308" stroke="#fef08a" strokeWidth="1.6" />
    <circle cx="10" cy="10" r="5" fill="none" stroke="#854d0e" strokeWidth="1.4" />
  </svg>
);

const StarIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
    <polygon points="10,1.8 12.6,7.1 18.4,7.9 14.2,12 15.2,17.8 10,15 4.8,17.8 5.8,12 1.6,7.9 7.4,7.1" fill="#facc15" stroke="#78350f" strokeWidth="1.2" />
  </svg>
);

const CheckIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
    <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const CloseIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

const PlayArrowSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
    <polygon points="4,2.5 13.5,8 4,13.5" fill="currentColor" />
  </svg>
);

const SearchIconSvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 18 18" className={className} aria-hidden="true">
    <circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M12 12l4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

const HearthstoneSwirlSvg: React.FC = () => (
  <svg viewBox="0 0 48 48" className="setup-cardback-swirl" aria-hidden="true">
    <circle cx="24" cy="24" r="18" fill="none" stroke="#f0ca72" strokeWidth="2" opacity="0.85" />
    <path
      d="M24 10c7.7 0 14 6.3 14 14 0 6.5-5.2 11.7-11.7 11.7-5.4 0-9.7-4.3-9.7-9.7 0-4.4 3.5-7.9 7.9-7.9 3.5 0 6.3 2.8 6.3 6.3 0 2.7-2.2 4.8-4.8 4.8-2 0-3.6-1.6-3.6-3.6"
      fill="none"
      stroke="#38bdf8"
      strokeWidth="3.2"
      strokeLinecap="round"
    />
    <circle cx="24" cy="24" r="2.8" fill="#fef08a" />
  </svg>
);

export const SetupScreen: React.FC<SetupScreenProps> = ({
  catalog,
  hasAutosave,
  autosaveSummary,
  onStart,
  onResume,
  onClearAutosave,
}) => {
  const { lang, isEn, setLang, t } = useLanguage();
  const [heroSelectMode, setHeroSelectMode] = useState<HeroSelectMode>('pick4');
  const [preselectedHeroId, setPreselectedHeroId] = useState<string>(catalog.heroes[0]?.id ?? '');
  const [heroSearch, setHeroSearch] = useState<string>('');
  const [aiDifficulty, setAiDifficulty] = useState<AidDifficulty>('standard');
  const [trainingMode, setTrainingMode] = useState<boolean>(true);
  const [turnTimerSeconds, setTurnTimerSeconds] = useState<number | null>(null);
  const lastNonApmTimerRef = useRef<number | null>(null);
  const [seedInput, setSeedInput] = useState<string>('');
  const [tribeMode, setTribeMode] = useState<'random' | 'manual'>('random');
  const [selectedTribes, setSelectedTribes] = useState<string[]>(['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE']);
  const [gameMode, setGameMode] = useState<'standard' | 'maxcap' | 'apm'>('standard');
  const [preselectedOldGodId, setPreselectedOldGodId] = useState<string>('');
  const [updaterStatus, setUpdaterStatus] = useState<LocalUpdaterStatus | null>(null);
  const [updaterChecking, setUpdaterChecking] = useState<boolean>(false);
  const [updaterUpdating, setUpdaterUpdating] = useState<boolean>(false);
  const [updaterMsg, setUpdaterMsg] = useState<string | null>(null);
  const [updaterMsgOk, setUpdaterMsgOk] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setUpdaterChecking(true);
    void fetchUpdaterStatus(true).then((st) => {
      if (cancelled) return;
      setUpdaterStatus(st);
      setUpdaterChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckUpdate = async () => {
    if (updaterChecking || updaterUpdating) return;
    setUpdaterChecking(true);
    setUpdaterMsg(null);
    const st = await fetchUpdaterStatus(true);
    setUpdaterStatus(st);
    setUpdaterChecking(false);
    if (!st) {
      setUpdaterMsgOk(false);
      setUpdaterMsg(t('当前不是本地离线版启动器', 'Not running from offline launcher'));
    }
  };

  const handleToggleAutoUpdate = async (next: boolean) => {
    setUpdaterMsg(null);
    const res = await setLocalAutoUpdate(next);
    if (res.ok) {
      setUpdaterStatus((prev) => (prev ? { ...prev, autoUpdate: !!res.autoUpdate } : prev));
    } else {
      setUpdaterMsgOk(false);
      setUpdaterMsg(t(`切换失败：${res.error ?? '未知错误'}`, `Toggle failed: ${res.error ?? 'Unknown error'}`));
    }
  };

  const handleRunUpdate = async () => {
    if (updaterUpdating) return;
    setUpdaterUpdating(true);
    setUpdaterMsg(null);
    const res = await runLocalUpdate();
    if (res.ok) {
      setUpdaterMsgOk(true);
      setUpdaterMsg(t('更新完成，正在刷新页面...', 'Update complete, reloading...'));
      window.setTimeout(() => window.location.reload(), 350);
    } else {
      setUpdaterUpdating(false);
      setUpdaterMsgOk(false);
      setUpdaterMsg(t(`更新失败：${res.error ?? '请稍后重试'}`, `Update failed: ${res.error ?? 'Please retry'}`));
    }
  };

  const [apmStartTier, setApmStartTier] = useState<number>(5);
  const [apmStartGold, setApmStartGold] = useState<number>(10);
  const [apmStartBoard, setApmStartBoard] = useState<Array<{ cardId: string; isGolden: boolean }>>([]);
  const [apmStartSpells, setApmStartSpells] = useState<string[]>([]);
  const [apmPoolTab, setApmPoolTab] = useState<'NORMAL' | 'TIER7' | 'DERIVATIVE' | 'BUDDY' | 'TIMEWARP' | 'TIMEWARP_SPELL'>('NORMAL');
  const [apmMinionSearch, setApmMinionSearch] = useState<string>('');
  const [apmTierFilter, setApmTierFilter] = useState<number>(0);
  const [apmTribeFilter, setApmTribeFilter] = useState<string>('ALL');

  const maxCapMode = gameMode === 'maxcap';
  const apmPracticeMode = gameMode === 'apm';

  const selectGameMode = (mode: 'standard' | 'maxcap' | 'apm') => {
    if (mode === 'apm' && gameMode !== 'apm') {
      lastNonApmTimerRef.current = turnTimerSeconds;
      if (turnTimerSeconds === null || turnTimerSeconds < 100) {
        setTurnTimerSeconds(100);
      }
    } else if (mode !== 'apm' && gameMode === 'apm') {
      const prev = lastNonApmTimerRef.current;
      const validStandard = prev === null || prev === 60 || prev === 90 || prev === 120;
      setTurnTimerSeconds(validStandard ? prev : null);
    }
    setGameMode(mode);
    if (mode === 'maxcap' || mode === 'apm') {
      setHeroSelectMode('any');
      setTribeMode('manual');
    }
  };

  const toggleTribe = (tribe: string) => {
    setSelectedTribes((prev) => {
      if (prev.includes(tribe)) return prev.filter((tr) => tr !== tribe);
      if (prev.length >= 5) return prev;
      return [...prev, tribe];
    });
  };

  const filteredHeroes = useMemo(() => {
    return catalog.heroes.filter((h) =>
      matchesCardSearch(heroSearch, h.id, h.name, `${h.heroPowerName} ${h.heroPowerText}`),
    );
  }, [catalog.heroes, heroSearch]);

  const selectedHero = catalog.heroById[preselectedHeroId] ?? catalog.heroes[0];

  const apmTimewarpedMinions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      id: string;
      name: string;
      techLevel: number;
      attack: number;
      health: number;
      text: string;
      races: string[];
      assocRaces: string[];
      timewarpTier: 'MINOR' | 'MAJOR';
    }> = [];
    for (const c of [...catalog.timewarpedMinor, ...catalog.timewarpedMajor]) {
      if (c.kind !== 'MINION' || seen.has(c.id)) continue;
      seen.add(c.id);
      list.push({
        id: c.id,
        name: c.name,
        techLevel: c.techLevel,
        attack: c.attack ?? 1,
        health: c.health ?? 1,
        text: c.text,
        races: c.races,
        assocRaces: c.assocRaces,
        timewarpTier: c.timewarpTier,
      });
    }
    return list;
  }, [catalog.timewarpedMinor, catalog.timewarpedMajor]);

  const manualTribesReady = tribeMode === 'manual' && selectedTribes.length === 5;
  const isHeroBannedInApm = (heroId: string): boolean => apmPracticeMode && APM_BANNED_HERO_IDS.has(heroId);
  const isHeroLegalForTribes = (heroId: string): boolean => {
    if (isHeroBannedInApm(heroId)) return false;
    if (!isHeroAvailableInSeason(heroId)) return false;
    if (!manualTribesReady) return true;
    return isHeroLegalForLobby(heroId, selectedTribes);
  };

  useEffect(() => {
    if (!manualTribesReady && !apmPracticeMode) return;
    if (!isHeroLegalForTribes(preselectedHeroId)) {
      const firstLegal = catalog.heroes.find((h) => isHeroLegalForTribes(h.id));
      if (firstLegal) setPreselectedHeroId(firstLegal.id);
    }
  }, [manualTribesReady, apmPracticeMode, selectedTribes, preselectedHeroId, catalog.heroes]);

  const matchesTribeFilter = (races: string[], assocRaces: string[] = []): boolean => {
    if (apmTribeFilter === 'ALL') return true;
    if (apmTribeFilter === 'NEUTRAL') {
      return races.length === 0 || races.every((r) => r === 'NEUTRAL' || r === 'INVALID');
    }
    if (apmTribeFilter === 'ALL_TRIBE') {
      return races.includes('ALL');
    }
    return races.includes('ALL') || races.includes(apmTribeFilter) || assocRaces.includes(apmTribeFilter);
  };

  const apmAvailableNormalMinions = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : [...ALL_LIVE_TRIBES_10];
    return catalog.minions
      .filter((m) => {
        if (!isMinionLegalForLobby(m, activeSet)) return false;
        if (!matchesTribeFilter(m.races)) return false;
        if (apmTierFilter > 0 && m.techLevel !== apmTierFilter) return false;
        if (!matchesCardSearch(apmMinionSearch, m.id, m.name, m.text)) return false;
        return true;
      })
      .sort((a, b) => a.techLevel - b.techLevel || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.minions, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch, lang]);

  const apmAvailableTier7Minions = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : null;
    return catalog.tier7Minions
      .filter((m) => {
        if (activeSet && !isMinionLegalForLobby(m, activeSet)) return false;
        if (!matchesTribeFilter(m.races)) return false;
        if (!matchesCardSearch(apmMinionSearch, m.id, m.name, m.text)) return false;
        return true;
      })
      .sort((a, b) => locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.tier7Minions, tribeMode, selectedTribes, apmTribeFilter, apmMinionSearch, lang]);

  const apmAvailableDerivatives = useMemo(() => {
    return APM_HERO_DERIVATIVE_IDS
      .map((id) => catalog.tokenById[id])
      .filter((d): d is NonNullable<typeof d> => {
        if (!d) return false;
        const races = d.races ?? [];
        if (!matchesTribeFilter(races)) return false;
        if (!matchesCardSearch(apmMinionSearch, d.id, d.name, d.text)) return false;
        return true;
      });
  }, [catalog.tokenById, apmTribeFilter, apmMinionSearch]);

  const apmAvailableBuddies = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : null;
    return catalog.buddies
      .filter((b) => {
        if (activeSet && !isBuddyLegalForLobby(b, activeSet)) return false;
        if (!matchesTribeFilter(b.races)) return false;
        if (apmTierFilter > 0 && b.techLevel !== apmTierFilter) return false;
        if (!matchesCardSearch(apmMinionSearch, b.id, b.name, b.text)) return false;
        return true;
      })
      .sort((a, b) => a.techLevel - b.techLevel || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.buddies, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch, lang]);

  const apmAvailableTimewarpMinions = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : [...ALL_LIVE_TRIBES_10];
    return apmTimewarpedMinions
      .filter((m) => {
        if (
          !isTimewarpedCardLegalForLobby(
            { ...m, id: m.id, kind: 'MINION', cost: 1, dbfId: 0, goldenText: m.text, mechanics: [] } as never,
            activeSet,
            true,
          )
        ) {
          return false;
        }
        if (!matchesTribeFilter(m.races, m.assocRaces)) return false;
        if (apmTierFilter === 3 && m.timewarpTier !== 'MINOR') return false;
        if (apmTierFilter === 5 && m.timewarpTier !== 'MAJOR') return false;
        if (!matchesCardSearch(apmMinionSearch, m.id, m.name, m.text)) return false;
        return true;
      })
      .sort((a, b) => a.techLevel - b.techLevel || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [apmTimewarpedMinions, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch, lang]);

  const apmAvailableTimewarpSpells = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : [...ALL_LIVE_TRIBES_10];
    const seen = new Set<string>();
    return [...catalog.timewarpedMinor, ...catalog.timewarpedMajor]
      .filter((c) => {
        if (c.kind !== 'SPELL' || seen.has(c.id)) return false;
        seen.add(c.id);
        if (!isTimewarpedCardLegalForLobby(c, activeSet, true)) return false;
        if (!matchesTribeFilter(c.races, c.assocRaces)) return false;
        if (apmTierFilter === 3 && c.timewarpTier !== 'MINOR') return false;
        if (apmTierFilter === 5 && c.timewarpTier !== 'MAJOR') return false;
        if (!matchesCardSearch(apmMinionSearch, c.id, c.name, c.text)) return false;
        return true;
      })
      .sort((a, b) => (a.timewarpTier === 'MINOR' ? 0 : 1) - (b.timewarpTier === 'MINOR' ? 0 : 1) || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.timewarpedMinor, catalog.timewarpedMajor, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch, lang]);

  const addApmMinion = (cardId: string) => {
    setApmStartBoard((prev) => (prev.length >= 7 ? prev : [...prev, { cardId, isGolden: false }]));
  };

  const addApmSpell = (cardId: string) => {
    setApmStartSpells((prev) => (prev.length >= 10 ? prev : [...prev, cardId]));
  };

  const removeApmSpell = (idx: number) => {
    setApmStartSpells((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleApmMinionGolden = (idx: number) => {
    setApmStartBoard((prev) => prev.map((item, i) => (i === idx ? { ...item, isGolden: !item.isGolden } : item)));
  };

  const removeApmMinion = (idx: number) => {
    setApmStartBoard((prev) => prev.filter((_, i) => i !== idx));
  };

  const isApmMinionLegalForTribes = (cardId: string, tribes: string[]): boolean => {
    const norm = catalog.minionById[cardId];
    if (norm) return isMinionLegalForLobby(norm, tribes);
    const t7 = catalog.tier7ById[cardId];
    if (t7) return isMinionLegalForLobby(t7, tribes);
    const buddy = catalog.buddyById[cardId];
    if (buddy) return isBuddyLegalForLobby(buddy, tribes);
    const tw = catalog.timewarpedMinionById[cardId];
    if (tw) return isTimewarpedCardLegalForLobby(tw, tribes, true);
    return Boolean(catalog.tokenById[cardId]);
  };

  useEffect(() => {
    if (!apmPracticeMode || !manualTribesReady) return;
    setApmStartBoard((prev) => {
      const next = prev.filter((item) => isApmMinionLegalForTribes(item.cardId, selectedTribes));
      return next.length === prev.length ? prev : next;
    });
    setApmStartSpells((prev) => {
      const next = prev.filter((spId) => {
        const sp = catalog.timewarpedSpellById[spId];
        return !!sp && isTimewarpedCardLegalForLobby(sp, selectedTribes, true);
      });
      return next.length === prev.length ? prev : next;
    });
  }, [apmPracticeMode, manualTribesReady, selectedTribes, catalog]);

  const handleStart = () => {
    const parsedSeed = seedInput.trim() ? Number(seedInput.trim()) : Date.now() & 0xffffffff;
    const seed = Number.isFinite(parsedSeed) && parsedSeed !== 0 ? parsedSeed >>> 0 : Date.now() >>> 0;
    const usingPreselectedHero = heroSelectMode === 'any' || apmPracticeMode;
    const safePreselectedHeroId =
      usingPreselectedHero && !isHeroLegalForTribes(preselectedHeroId)
        ? (catalog.heroes.find((h) => isHeroLegalForTribes(h.id))?.id ?? preselectedHeroId)
        : preselectedHeroId;
    let activeTribes: string[];
    if (tribeMode === 'manual' && selectedTribes.length === 5) {
      activeTribes = [...selectedTribes];
    } else {
      activeTribes = rollRandomTribesForHero(seed, usingPreselectedHero ? safePreselectedHeroId : undefined);
    }
    const finalHeroId =
      usingPreselectedHero && !isHeroLegalForLobby(safePreselectedHeroId, activeTribes)
        ? (catalog.heroes.find((h) => !isHeroBannedInApm(h.id) && isHeroLegalForLobby(h.id, activeTribes))?.id ?? safePreselectedHeroId)
        : safePreselectedHeroId;
    const legalApmBoard = apmPracticeMode
      ? apmStartBoard.filter((item) => isApmMinionLegalForTribes(item.cardId, activeTribes))
      : undefined;
    const legalApmSpells = apmPracticeMode
      ? apmStartSpells.filter((spId) => {
          const sp = catalog.timewarpedSpellById[spId];
          return !!sp && isTimewarpedCardLegalForLobby(sp, activeTribes, true);
        })
      : undefined;
    onStart({
      seed,
      heroSelectMode: apmPracticeMode ? 'any' : heroSelectMode,
      aiDifficulty: maxCapMode || apmPracticeMode ? 'high' : aiDifficulty,
      trainingMode,
      turnTimerSeconds: apmPracticeMode && turnTimerSeconds !== null ? Math.max(100, turnTimerSeconds) : turnTimerSeconds,
      activeTribes,
      preselectedHeroId: heroSelectMode === 'any' || apmPracticeMode ? finalHeroId : undefined,
      preselectedOldGodId:
        maxCapMode && activeTribes.includes('ABERRATION') && preselectedOldGodId
          ? preselectedOldGodId
          : undefined,
      maxCapMode,
      apmPracticeMode,
      apmStartTier: apmPracticeMode ? apmStartTier : undefined,
      apmStartGold: apmPracticeMode ? Math.min(10, Math.max(3, apmStartGold)) : undefined,
      apmStartBoard: legalApmBoard,
      apmStartSpells: legalApmSpells,
      keepSeedOnUndo: true,
    });
  };

  const blindPickCount = heroSelectMode === 'pick2' ? 2 : 4;
  const startDisabled = tribeMode === 'manual' && selectedTribes.length !== 5;

  return (
    <div className="setup-screen">
      <div className="setup-lobby-frame">
        <span className="setup-rivet setup-rivet-tl" aria-hidden="true" />
        <span className="setup-rivet setup-rivet-tr" aria-hidden="true" />
        <span className="setup-rivet setup-rivet-bl" aria-hidden="true" />
        <span className="setup-rivet setup-rivet-br" aria-hidden="true" />

        {/* TOP HEADER BANNER */}
        <header className="setup-header-banner">
          <div className="setup-brand-cluster">
            <div className="setup-bob-emblem">
              <CardArt cardId="TB_BaconShopBob" name={t('鲍勃', 'Bob')} />
            </div>
            <div className="setup-brand-text">
              <div className="setup-eyebrow">{t('炉石传说', 'HEARTHSTONE')}</div>
              <h1 className="setup-title">{t('酒馆战棋', 'BATTLEGROUNDS')}</h1>
              <div className="setup-brass-rule" aria-hidden="true" />
              <div className="setup-pool-meta">
                <span>{t('单人八人训练场', 'Solo 8-Player Trainer')}</span>
                <span className="setup-meta-sep" aria-hidden="true" />
                <span>{t(`随从 ${catalog.minions.length}`, `${catalog.minions.length} Minions`)}</span>
                <span className="setup-meta-sep" aria-hidden="true" />
                <span>{t(`法术 ${catalog.tavernSpells.length}`, `${catalog.tavernSpells.length} Spells`)}</span>
                <span className="setup-meta-sep" aria-hidden="true" />
                <span>{t(`英雄 ${catalog.heroes.length}`, `${catalog.heroes.length} Heroes`)}</span>
                <span className="setup-meta-sep" aria-hidden="true" />
                <span>{t('Patch 37.2 官方卡池', 'Patch 37.2')}</span>
              </div>
            </div>
          </div>

          <div className="setup-lang-switch" role="group" aria-label={t('语言切换', 'Language')}>
            <button
              type="button"
              className={`setup-lang-btn ${!isEn ? 'active' : ''}`}
              onClick={() => setLang('zh')}
            >
              中文
            </button>
            <button
              type="button"
              className={`setup-lang-btn ${isEn ? 'active' : ''}`}
              onClick={() => setLang('en')}
            >
              EN
            </button>
          </div>
        </header>

        {/* NOTICE PLAQUES (OFFLINE UPDATER & AUTOSAVE) */}
        {updaterStatus?.supported && (
          <div className={`setup-notice-bar ${updaterStatus.hasUpdate ? 'is-highlight-green' : ''}`}>
            <div className="setup-notice-main">
              <span className="setup-version-tag">
                {t('离线版', 'Offline')} {updaterStatus.local?.shortCommit ?? 'local'}
              </span>
              <span className="setup-notice-text">
                {updaterUpdating
                  ? t('正在下载并更新（完成后自动刷新，存档保留）...', 'Downloading & updating (saves preserved, reloading)...')
                  : updaterChecking
                    ? t('正在检查更新...', 'Checking for updates...')
                    : updaterStatus.hasUpdate
                      ? t(`发现新版本 ${updaterStatus.remote?.shortCommit ?? ''}（存档自动保留）`, `Update available: ${updaterStatus.remote?.shortCommit ?? ''} (saves preserved)`)
                      : updaterStatus.offline
                        ? t('离线模式（暂未连接 GitHub）', 'Offline mode (GitHub unreachable)')
                        : t('已是最新版本', 'Up to date')}
              </span>
              {updaterMsg && (
                <span className={`setup-notice-msg ${updaterMsgOk ? 'is-ok' : 'is-err'}`}>{updaterMsg}</span>
              )}
            </div>
            <div className="setup-notice-actions">
              <label className="setup-checkbox-label">
                <input
                  type="checkbox"
                  checked={updaterStatus.autoUpdate}
                  disabled={updaterUpdating}
                  onChange={(e) => void handleToggleAutoUpdate(e.target.checked)}
                />
                <span>{t('启动时自动更新', 'Auto-update')}</span>
              </label>
              {updaterStatus.hasUpdate && (
                <button
                  type="button"
                  className="setup-action-btn is-gold"
                  disabled={updaterUpdating}
                  onClick={() => void handleRunUpdate()}
                >
                  {updaterUpdating ? t('更新中...', 'Updating...') : t('立即更新', 'Update Now')}
                </button>
              )}
              <button
                type="button"
                className="setup-action-btn"
                disabled={updaterChecking || updaterUpdating}
                onClick={() => void handleCheckUpdate()}
              >
                {t('检查更新', 'Check Updates')}
              </button>
            </div>
          </div>
        )}

        {hasAutosave && (
          <div className="setup-notice-bar is-highlight-gold">
            <div className="setup-notice-main">
              <span className="setup-version-tag is-amber">{t('已保存对局', 'Saved Match')}</span>
              {autosaveSummary ? (
                <span className="setup-notice-text setup-save-stats">
                  <strong>{autosaveSummary.heroName}</strong>
                  <span>{t(`第 ${autosaveSummary.turn} 回合`, `Turn ${autosaveSummary.turn}`)}</span>
                  <span>{autosaveSummary.modeLabel}</span>
                  <span className="setup-inline-stat">
                    <HeartIconSvg className="setup-inline-svg" />
                    {autosaveSummary.health}
                  </span>
                  {autosaveSummary.armor > 0 && (
                    <span className="setup-inline-stat">
                      <ShieldBadgeSvg className="setup-inline-svg" />
                      {autosaveSummary.armor}
                    </span>
                  )}
                </span>
              ) : (
                <span className="setup-notice-text">{t('可随时回到上次离开的对局进度', 'Resume your previous match anytime')}</span>
              )}
            </div>
            <div className="setup-notice-actions">
              <button type="button" className="setup-action-btn is-gold" onClick={onResume}>
                <PlayArrowSvg className="setup-btn-svg" />
                <span>{t('继续上次对局', 'Resume Match')}</span>
              </button>
              {onClearAutosave && (
                <button type="button" className="setup-action-btn is-subtle" onClick={onClearAutosave}>
                  {t('删除存档', 'Delete')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* THREE SCULPTED MODE PLAQUES */}
        <section className="setup-mode-cards" aria-label={t('对局模式', 'Game Mode')}>
          <button
            type="button"
            className={`setup-mode-card is-standard ${gameMode === 'standard' ? 'active' : ''}`}
            onClick={() => selectGameMode('standard')}
          >
            <div className="setup-mode-crest">
              <StandardCrestSvg />
            </div>
            <div className="setup-mode-copy">
              <div className="setup-mode-title">{t('标准对局', 'Standard Match')}</div>
              <div className="setup-mode-desc">
                {t('八人共享牌池 · 真实节奏对抗', '8-player shared pool · Authentic pacing')}
              </div>
            </div>
            {gameMode === 'standard' && <span className="setup-mode-active-pip" aria-hidden="true" />}
          </button>

          <button
            type="button"
            className={`setup-mode-card is-maxcap ${gameMode === 'maxcap' ? 'active' : ''}`}
            onClick={() => selectGameMode('maxcap')}
          >
            <div className="setup-mode-crest">
              <MaxCapCrestSvg />
            </div>
            <div className="setup-mode-copy">
              <div className="setup-mode-title">{t('上限模式', 'Max-Cap Mode')}</div>
              <div className="setup-mode-desc">
                {t('自选酒馆与全池发现 · 高阶对手', 'Custom tavern rolls & full Discover pool')}
              </div>
            </div>
            {gameMode === 'maxcap' && <span className="setup-mode-active-pip" aria-hidden="true" />}
          </button>

          <button
            type="button"
            className={`setup-mode-card is-apm ${gameMode === 'apm' ? 'active' : ''}`}
            onClick={() => selectGameMode('apm')}
          >
            <div className="setup-mode-crest">
              <ApmCrestSvg />
            </div>
            <div className="setup-mode-copy">
              <div className="setup-mode-title">{t('倒转练习（1v1）', 'APM Drill (1v1)')}</div>
              <div className="setup-mode-desc">
                {t('自选等级、阵容与时空法术 · 单挑成长强敌', 'Custom start board & spells vs 60 HP boss')}
              </div>
            </div>
            {gameMode === 'apm' && <span className="setup-mode-active-pip" aria-hidden="true" />}
          </button>
        </section>

        {/* MODE DETAIL STRIP */}
        {maxCapMode && (
          <div className="setup-mode-note is-maxcap">
            {t(
              '每回合可自选酒馆随从与法术，所有发现与三连奖励支持全池自选；AI 对手已自动强化为高阶水平。',
              'Choose your tavern rolls each turn and pick freely from the full legal pool on Discover/Triples. AI opponents are locked to High-MMR.',
            )}
          </div>
        )}
        {apmPracticeMode && (
          <div className="setup-mode-note is-apm">
            {t(
              '1v1 倒转专练：先选本局 5 个种族，再选适配种族的英雄、酒馆等级、铸币数（上限 10）、1–7 个初始随从与时空法术；对手为 60 血持续成长强敌。',
              '1v1 APM drill: pick 5 lobby tribes, a legal hero, starting Tier, Gold (max 10), 1–7 starting minions and Timewarped spells vs a scaling 60 HP boss.',
            )}
          </div>
        )}

        {/* TWO-COLUMN TAVERN LOBBY BODY */}
        <div className="setup-main-columns">
          {/* LEFT COLUMN: TAVERN LEDGER (TRIBES + MATCH RULES) */}
          <div className="setup-col-ledger">
            {/* PANEL A: TRIBE POOL */}
            <section className="setup-panel">
              <div className="setup-panel-head">
                <h2 className="setup-panel-title">{t('本局种族池', 'Lobby Tribes')}</h2>
                <span className={`setup-count-pill ${tribeMode === 'manual' && selectedTribes.length !== 5 ? 'is-warn' : ''}`}>
                  {tribeMode === 'random'
                    ? t('随机分配 5 族', 'Random 5')
                    : t(`已选 ${selectedTribes.length} / 5`, `${selectedTribes.length} / 5`)}
                </span>
              </div>

              <div className="setup-segmented">
                <button
                  type="button"
                  className={`setup-seg-btn ${tribeMode === 'random' ? 'active' : ''}`}
                  onClick={() => setTribeMode('random')}
                >
                  {t('随机五族', 'Random 5')}
                </button>
                <button
                  type="button"
                  className={`setup-seg-btn ${tribeMode === 'manual' ? 'active' : ''}`}
                  onClick={() => setTribeMode('manual')}
                >
                  {t('自选五族', 'Choose 5')}
                </button>
              </div>

              <div className="setup-tribe-grid">
                {ALL_LIVE_TRIBES_10.map((tr) => {
                  const isSelected = tribeMode === 'manual' && selectedTribes.includes(tr);
                  const gemColor = TRIBE_COLORS[tr] ?? '#64748b';
                  const isRandomState = tribeMode === 'random';
                  return (
                    <button
                      key={tr}
                      type="button"
                      className={`setup-tribe-medallion ${isSelected ? 'is-selected' : ''} ${isRandomState ? 'is-random' : ''}`}
                      onClick={() => {
                        if (tribeMode !== 'manual') setTribeMode('manual');
                        toggleTribe(tr);
                      }}
                    >
                      <span
                        className="setup-tribe-gem"
                        style={{ backgroundColor: gemColor }}
                        aria-hidden="true"
                      />
                      <span className="setup-tribe-label">{locTribe(tr, lang, TRIBE_LABELS_ZH)}</span>
                      <span className="setup-tribe-indicator" aria-hidden="true">
                        {isSelected ? <CheckIconSvg className="setup-tribe-check-svg" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              {maxCapMode && tribeMode === 'manual' && selectedTribes.includes('ABERRATION') && (
                <div className="setup-oldgod-box">
                  <div className="setup-sub-heading">{t('开局古神（畸变怪专属）', 'Starting Old God (Aberration)')}</div>
                  <div className="setup-pill-row">
                    {([
                      ['', t('随机', 'Random')],
                      ['BGFYM_000', t('克苏恩（死4醒）', "C'Thun (4)")],
                      ['BGFYM_009', t('恩佐斯（死3醒）', "N'Zoth (3)")],
                      ['BGFYM_011', t('亚煞极（死4醒）', "Y'Shaarj (4)")],
                    ] as const).map(([val, lbl]) => (
                      <button
                        key={val || 'rand'}
                        type="button"
                        className={`pill-btn ${preselectedOldGodId === val ? 'active' : ''}`}
                        onClick={() => setPreselectedOldGodId(val)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* PANEL B: MATCH PARAMETERS */}
            <section className="setup-panel">
              <div className="setup-panel-head">
                <h2 className="setup-panel-title">{t('对局参数', 'Match Rules')}</h2>
              </div>

              <div className="setup-rules-grid">
                {!apmPracticeMode && (
                  <div className="setup-rule-cell">
                    <div className="setup-sub-heading">
                      {t('AI 对手强度', 'AI Difficulty')}
                      {maxCapMode ? ` (${t('锁定高阶', 'Locked High')})` : ''}
                    </div>
                    <div className="setup-pill-row">
                      {(['casual', 'standard', 'high'] as const).map((diff) => (
                        <button
                          key={diff}
                          type="button"
                          className={`pill-btn ${(maxCapMode ? diff === 'high' : aiDifficulty === diff) ? 'active' : ''}`}
                          disabled={maxCapMode}
                          onClick={() => setAiDifficulty(diff)}
                        >
                          {locDifficulty(diff, lang)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="setup-rule-cell">
                  <div className="setup-sub-heading">{t('训练视野', 'Training Assists')}</div>
                  <div className="setup-pill-row">
                    <button
                      type="button"
                      className={`pill-btn ${trainingMode ? 'active' : ''}`}
                      onClick={() => setTrainingMode(true)}
                    >
                      {t('训练辅助', 'Assists On')}
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${!trainingMode ? 'active' : ''}`}
                      onClick={() => setTrainingMode(false)}
                    >
                      {t('纯真模拟', 'Pure Sim')}
                    </button>
                  </div>
                  <div className="setup-rule-hint">
                    {trainingMode
                      ? t('记牌 / 悔棋 / 胜率 / 交手阵容', 'Pool, Undo, Odds & Scouted Boards')
                      : t('还原原版客户端公开信息视野', 'Vanilla Battlegrounds visibility')}
                  </div>
                </div>

                <div className="setup-rule-cell">
                  <div className="setup-sub-heading">
                    {t('回合时限', 'Turn Timer')}
                    {apmPracticeMode ? ` (${t('最低 100 秒', 'min 100s')})` : ''}
                  </div>
                  <div className="setup-pill-row">
                    {(apmPracticeMode
                      ? ([
                          [null, t('无限', 'Inf')],
                          [100, t('100秒', '100s')],
                          [120, t('120秒', '120s')],
                          [150, t('150秒', '150s')],
                          [180, t('180秒', '180s')],
                        ] as const)
                      : ([
                          [null, t('无限', 'Inf')],
                          [60, t('60秒', '60s')],
                          [90, t('90秒', '90s')],
                          [120, t('120秒', '120s')],
                        ] as const)
                    ).map(([val, lbl]) => (
                      <button
                        key={String(val)}
                        type="button"
                        className={`pill-btn ${turnTimerSeconds === val ? 'active' : ''}`}
                        onClick={() => setTurnTimerSeconds(val)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setup-rule-cell">
                  <div className="setup-sub-heading">{t('对局种子', 'RNG Seed')}</div>
                  <input
                    type="text"
                    className="setup-input"
                    placeholder={t('留空则随机生成', 'Leave blank for random')}
                    value={seedInput}
                    onChange={(e) => setSeedInput(e.target.value)}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN: HERO PEDESTAL */}
          <section className="setup-panel setup-col-pedestal">
            <div className="setup-panel-head">
              <h2 className="setup-panel-title">{t('英雄席位', 'Hero Pedestal')}</h2>
              {manualTribesReady && (
                <span className="setup-count-pill">{t('已过滤不适配种族英雄', 'Tribe-locked filtered')}</span>
              )}
            </div>

            {!apmPracticeMode && (
              <div className="setup-segmented">
                {([
                  ['pick4', t('四选一', 'Pick 1 of 4')],
                  ['pick2', t('二选一', 'Pick 1 of 2')],
                  ['any', t('指定英雄', 'Choose Hero')],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`setup-seg-btn ${heroSelectMode === val ? 'active' : ''}`}
                    onClick={() => setHeroSelectMode(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            {heroSelectMode !== 'any' && !apmPracticeMode ? (
              <div className="setup-blind-pedestal">
                <div className={`setup-cardback-fan count-${blindPickCount}`} aria-hidden="true">
                  {Array.from({ length: blindPickCount }).map((_, idx) => (
                    <div key={idx} className={`setup-cardback-arch slot-${idx}`}>
                      <div className="setup-cardback-inner">
                        <HearthstoneSwirlSvg />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="setup-pedestal-caption">
                  <div className="setup-pedestal-headline">
                    {t(`开局 ${blindPickCount} 选 1 英雄席位`, `Draft 1 of ${blindPickCount} Heroes`)}
                  </div>
                  <div className="setup-pedestal-sub">
                    {t(
                      `对局开始时从 ${blindPickCount} 位适配本局种族的英雄中择一登台，保留原版随机发牌体验。`,
                      `At match start, pick 1 hero from ${blindPickCount} legal choices matching your lobby tribes.`,
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="setup-hero-picker">
                {selectedHero && (
                  <div className="setup-hero-showcase">
                    <div className="setup-showcase-arch-wrap">
                      <div className="setup-showcase-arch">
                        <CardArt cardId={selectedHero.id} name={locHeroName(selectedHero.id, selectedHero.name, lang)} />
                      </div>
                      <span className="setup-showcase-armor" title={t('初始护甲', 'Starting Armor')}>
                        <ShieldBadgeSvg className="setup-armor-svg" />
                        <span className="setup-armor-num">{selectedHero.armor}</span>
                      </span>
                    </div>

                    <div className="setup-showcase-body">
                      <div className="setup-showcase-name-row">
                        <div className="setup-showcase-name">
                          {locHeroName(selectedHero.id, selectedHero.name, lang)}
                        </div>
                        <div className="setup-hp-coin-wrap" title={locHeroPowerName(selectedHero.id, selectedHero.heroPowerName, lang)}>
                          <div className="setup-hp-coin">
                            <CardArt cardId={selectedHero.heroPowerId ?? selectedHero.id} name={locHeroPowerName(selectedHero.id, selectedHero.heroPowerName, lang)} />
                          </div>
                          <span className="setup-hp-cost">{selectedHero.heroPowerCost}</span>
                        </div>
                      </div>
                      <div className="setup-showcase-hp-title">
                        {locHeroPowerName(selectedHero.id, selectedHero.heroPowerName, lang)}
                      </div>
                      <div className="setup-showcase-parchment">
                        {locHeroPowerText(selectedHero.id, selectedHero.heroPowerText, lang)}
                      </div>
                    </div>
                  </div>
                )}

                <div className="setup-hero-search-row">
                  <div className="setup-search-wrap">
                    <SearchIconSvg className="setup-search-ico" />
                    <input
                      type="text"
                      className="setup-hero-search"
                      placeholder={t(
                        '搜索英雄或技能（如 马林、扣子、阮大师、蛇眼）...',
                        'Search hero or Hero Power...',
                      )}
                      value={heroSearch}
                      onChange={(e) => setHeroSearch(e.target.value)}
                    />
                  </div>
                  {heroSearch && (
                    <button type="button" className="pill-btn" onClick={() => setHeroSearch('')}>
                      {t('清空', 'Clear')}
                    </button>
                  )}
                  <span className="setup-hero-count">
                    {filteredHeroes.length} / {catalog.heroes.length}
                  </span>
                </div>

                <div className="setup-hero-grid">
                  {filteredHeroes.map((h) => {
                    const isSel = h.id === preselectedHeroId;
                    const bannedApm = isHeroBannedInApm(h.id);
                    const legal = isHeroLegalForTribes(h.id);
                    const seasonBlocked = !isHeroAvailableInSeason(h.id);
                    const lobbyReason = seasonBlocked
                      ? t('本赛季暂未开放对应种族', 'Tribe unavailable this season')
                      : (manualTribesReady ? getHeroLobbyIneligibilityReason(h.id, selectedTribes) : null);
                    const banReason = bannedApm
                      ? t('倒转模式禁用', 'Banned in APM mode')
                      : seasonBlocked
                        ? t('本赛季暂未开放对应种族，不可选择', 'Tribe unavailable this season')
                        : (lobbyReason ? t(`当前种族池${lobbyReason}，不可选择`, 'Unavailable for selected tribes') : '');
                    const hName = locHeroName(h.id, h.name, lang);
                    const hpName = locHeroPowerName(h.id, h.heroPowerName, lang);
                    const hpText = locHeroPowerText(h.id, h.heroPowerText, lang);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        disabled={!legal}
                        className={`setup-hero-tile ${isSel ? 'active' : ''} ${!legal ? 'is-locked' : ''}`}
                        onClick={() => legal && setPreselectedHeroId(h.id)}
                        title={`${hName} (${h.armor} ${t('甲', 'Armor')})${!legal ? `\n[${banReason}]` : ''}\n${hpName} (${h.heroPowerCost}): ${hpText}`}
                      >
                        <div className="setup-hero-tile-avatar">
                          <CardArt cardId={h.id} name={hName} />
                          <span className="setup-hero-tile-armor">{h.armor}</span>
                        </div>
                        <div className="setup-hero-tile-name">{hName}</div>
                        {!legal && (
                          <div className="setup-hero-tile-lock">
                            {bannedApm ? t('倒转禁用', 'Banned') : t('不可选', 'Locked')}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* FULL-WIDTH APM WORKBENCH */}
        {apmPracticeMode && (
          <section className="setup-panel setup-apm-workbench">
            <div className="setup-panel-head">
              <h2 className="setup-panel-title">{t('倒转练习初始配队台（1v1）', 'APM Practice Workbench (1v1)')}</h2>
              <span className="setup-count-pill">
                {t(`已配 ${apmStartBoard.length} / 7 随从 · ${apmStartSpells.length} / 10 法术`, `${apmStartBoard.length}/7 Minions · ${apmStartSpells.length}/10 Spells`)}
              </span>
            </div>

            <div className="apm-config-row">
              <div className="setup-rule-cell">
                <div className="apm-sub-label">
                  <StarIconSvg className="setup-inline-svg" />
                  <span>{t('初始酒馆等级', 'Starting Tier')}</span>
                </div>
                <div className="pill-row">
                  {[1, 2, 3, 4, 5, 6].map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      className={`pill-btn ${apmStartTier === lv ? 'active' : ''}`}
                      onClick={() => setApmStartTier(lv)}
                    >
                      {t(`${lv} 级`, `T${lv}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="setup-rule-cell">
                <div className="apm-sub-label">
                  <CoinIconSvg className="setup-inline-svg" />
                  <span>{t('初始铸币（上限 10）', 'Starting Gold (max 10)')}</span>
                </div>
                <div className="pill-row">
                  {[3, 5, 6, 7, 8, 9, 10].map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`pill-btn ${apmStartGold === g ? 'active' : ''}`}
                      onClick={() => setApmStartGold(g)}
                    >
                      {t(`${g} 币`, `${g}g`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="apm-board-section">
              <div className="apm-sub-label setup-apm-tray-head">
                <span>
                  {t(
                    '初始阵容（点击下方随从加入，支持切换普通 / 金色；局内不触发大小时空）',
                    'Starting Warband (click below to add, toggle Normal / Golden; Timewarp disabled in-match)',
                  )}
                </span>
                {apmStartBoard.length > 0 && (
                  <button type="button" className="pill-btn" onClick={() => setApmStartBoard([])}>
                    {t('清空阵容', 'Clear Board')}
                  </button>
                )}
              </div>

              <div className="apm-selected-strip">
                {apmStartBoard.length === 0 ? (
                  <div className="apm-selected-empty">
                    {t(
                      '从下方分类点击随从加入初始阵容（可选 1–7 个，支持指定金色）',
                      'Click minions below to build your starting warband (1–7 minions, toggle Golden)',
                    )}
                  </div>
                ) : (
                  apmStartBoard.map((item, idx) => {
                    const m = getMinionDef(catalog, item.cardId);
                    const isTw = !!catalog.timewarpedMinionById[item.cardId] && !catalog.minionById[item.cardId];
                    const isT7 = !!catalog.tier7ById[item.cardId];
                    const isBuddy = !!catalog.buddyById[item.cardId];
                    const isDeriv = !isTw && !isT7 && !isBuddy && !catalog.minionById[item.cardId];
                    if (!m) return null;
                    const mName = locCardName(m.id, m.name, lang);
                    const badge = isTw ? t('时', 'TW') : isT7 ? 'T7' : isBuddy ? t('伙', 'B') : isDeriv ? t('衍', 'D') : `T${m.techLevel}`;
                    return (
                      <div key={`${item.cardId}_${idx}`} className={`apm-slot-card ${item.isGolden ? 'is-golden' : ''} ${isTw || isT7 ? 'is-timewarp' : ''}`}>
                        <div className="apm-slot-art">
                          <CardArt cardId={m.id} name={mName} />
                          <span className="apm-slot-tier">{badge}</span>
                        </div>
                        <div className="apm-slot-name" title={mName}>{mName}</div>
                        <div className="apm-slot-actions">
                          <button
                            type="button"
                            className={`apm-gold-btn ${item.isGolden ? 'active' : ''}`}
                            onClick={() => toggleApmMinionGolden(idx)}
                            title={t('切换普通 / 金色', 'Toggle Normal / Golden')}
                          >
                            {item.isGolden ? t('金色', 'Gold') : t('普通', 'Norm')}
                          </button>
                          <button
                            type="button"
                            className="apm-del-btn"
                            onClick={() => removeApmMinion(idx)}
                            title={t('移除', 'Remove')}
                            aria-label={t('移除', 'Remove')}
                          >
                            <CloseIconSvg className="setup-del-svg" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {apmStartSpells.length > 0 && (
                <div className="apm-selected-strip" style={{ marginTop: 6 }}>
                  {apmStartSpells.map((spellId, idx) => {
                    const sp = catalog.timewarpedSpellById[spellId];
                    if (!sp) return null;
                    const spName = locCardName(sp.id, sp.name, lang);
                    return (
                      <div key={`${spellId}_${idx}`} className="apm-slot-card is-timewarp">
                        <div className="apm-slot-art">
                          <CardArt cardId={sp.id} name={spName} tribe="NAGA" />
                          <span className="apm-slot-tier">{t('法', 'S')}</span>
                        </div>
                        <div className="apm-slot-name" title={spName}>{spName}</div>
                        <div className="apm-slot-actions">
                          <button
                            type="button"
                            className="apm-del-btn"
                            onClick={() => removeApmSpell(idx)}
                            title={t('移除法术', 'Remove Spell')}
                            aria-label={t('移除法术', 'Remove Spell')}
                          >
                            <CloseIconSvg className="setup-del-svg" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="apm-pool-tabs">
                <button
                  type="button"
                  className={`pill-btn ${apmPoolTab === 'NORMAL' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('NORMAL');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`普通酒馆 (${apmAvailableNormalMinions.length})`, `Tavern (${apmAvailableNormalMinions.length})`)}
                </button>
                <button
                  type="button"
                  className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIER7' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('TIER7');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`七本随从 (${apmAvailableTier7Minions.length})`, `Tier 7 (${apmAvailableTier7Minions.length})`)}
                </button>
                <button
                  type="button"
                  className={`pill-btn ${apmPoolTab === 'DERIVATIVE' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('DERIVATIVE');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`英雄衍生物 (${apmAvailableDerivatives.length})`, `Derivatives (${apmAvailableDerivatives.length})`)}
                </button>
                <button
                  type="button"
                  className={`pill-btn ${apmPoolTab === 'BUDDY' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('BUDDY');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`英雄伙伴 (${apmAvailableBuddies.length})`, `Buddies (${apmAvailableBuddies.length})`)}
                </button>
                <button
                  type="button"
                  className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('TIMEWARP');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`时空随从 (${apmAvailableTimewarpMinions.length})`, `Timewarped Minions (${apmAvailableTimewarpMinions.length})`)}
                </button>
                <button
                  type="button"
                  className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP_SPELL' ? 'active' : ''}`}
                  onClick={() => {
                    setApmPoolTab('TIMEWARP_SPELL');
                    setApmTierFilter(0);
                  }}
                >
                  {t(`时空法术 (${apmAvailableTimewarpSpells.length})`, `Timewarped Spells (${apmAvailableTimewarpSpells.length})`)}
                </button>
              </div>

              <div className="apm-tribe-row">
                <button
                  type="button"
                  className={`pill-btn ${apmTribeFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setApmTribeFilter('ALL')}
                >
                  {t('全部', 'All')}
                </button>
                {ALL_LIVE_TRIBES_10.map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    className={`pill-btn ${apmTribeFilter === tr ? 'active' : ''}`}
                    onClick={() => setApmTribeFilter(tr)}
                  >
                    {locTribe(tr, lang, TRIBE_LABELS_ZH)}
                  </button>
                ))}
                <button
                  type="button"
                  className={`pill-btn ${apmTribeFilter === 'NEUTRAL' ? 'active' : ''}`}
                  onClick={() => setApmTribeFilter('NEUTRAL')}
                >
                  {t('中立', 'Neutral')}
                </button>
                <button
                  type="button"
                  className={`pill-btn ${apmTribeFilter === 'ALL_TRIBE' ? 'active' : ''}`}
                  onClick={() => setApmTribeFilter('ALL_TRIBE')}
                >
                  {t('全部种族', 'All Types')}
                </button>
              </div>

              <div className="setup-hero-search-row" style={{ marginTop: 8 }}>
                <div className="setup-search-wrap">
                  <SearchIconSvg className="setup-search-ico" />
                  <input
                    type="text"
                    className="setup-hero-search"
                    placeholder={
                      apmPoolTab === 'NORMAL'
                        ? t('搜索普通酒馆随从名称或效果...', 'Search Tavern minions...')
                        : apmPoolTab === 'TIER7'
                          ? t('搜索七本随从名称或效果...', 'Search Tier 7 minions...')
                          : apmPoolTab === 'DERIVATIVE'
                            ? t('搜索英雄衍生物...', 'Search hero derivatives...')
                            : apmPoolTab === 'BUDDY'
                              ? t('搜索官方伙伴名称或效果...', 'Search Buddies...')
                              : apmPoolTab === 'TIMEWARP'
                                ? t('搜索时空酒馆随从名称或效果...', 'Search Timewarped minions...')
                                : t(`搜索时空法术（已选 ${apmStartSpells.length}/10）...`, `Search Timewarped spells (${apmStartSpells.length}/10)...`)
                    }
                    value={apmMinionSearch}
                    onChange={(e) => setApmMinionSearch(e.target.value)}
                  />
                </div>
                <div className="pill-row">
                  {apmPoolTab === 'NORMAL' || apmPoolTab === 'BUDDY'
                    ? [0, 1, 2, 3, 4, 5, 6].map((lv) => (
                        <button
                          key={lv}
                          type="button"
                          className={`pill-btn ${apmTierFilter === lv ? 'active' : ''}`}
                          onClick={() => setApmTierFilter(lv)}
                        >
                          {lv === 0 ? t('全部', 'All') : t(`${lv}本`, `T${lv}`)}
                        </button>
                      ))
                    : apmPoolTab === 'TIER7' || apmPoolTab === 'DERIVATIVE'
                      ? null
                      : ([
                          [0, t('全部', 'All')],
                          [3, t('小时空', 'Minor')],
                          [5, t('大时空', 'Major')],
                        ] as const).map(([lv, label]) => (
                          <button
                            key={lv}
                            type="button"
                            className={`pill-btn ${apmTierFilter === lv ? 'active' : ''}`}
                            onClick={() => setApmTierFilter(lv)}
                          >
                            {label}
                          </button>
                        ))}
                </div>
              </div>

              <div className="apm-minion-grid">
                {apmPoolTab === 'TIMEWARP_SPELL'
                  ? apmAvailableTimewarpSpells.map((sp) => {
                      const twLabel = sp.timewarpTier === 'MINOR' ? t('小时空', 'Minor') : t('大时空', 'Major');
                      const spName = locCardName(sp.id, sp.name, lang);
                      const spText = locCardText(sp.id, sp.text, false, lang);
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          className="apm-minion-tile is-timewarp"
                          disabled={apmStartSpells.length >= 10}
                          onClick={() => addApmSpell(sp.id)}
                          title={`${spName} (${twLabel})\n${spText}`}
                        >
                          <div className="apm-minion-tile-art">
                            <CardArt cardId={sp.id} name={spName} tribe="NAGA" />
                            <span className="apm-slot-tier">{sp.timewarpTier === 'MINOR' ? t('小法', 'mS') : t('大法', 'MS')}</span>
                          </div>
                          <div className="apm-minion-tile-name">{spName}</div>
                        </button>
                      );
                    })
                  : (apmPoolTab === 'NORMAL'
                      ? apmAvailableNormalMinions
                      : apmPoolTab === 'TIER7'
                        ? apmAvailableTier7Minions
                        : apmPoolTab === 'DERIVATIVE'
                          ? apmAvailableDerivatives
                          : apmPoolTab === 'BUDDY'
                            ? apmAvailableBuddies
                            : apmAvailableTimewarpMinions
                    ).map((m) => {
                      const isTw = apmPoolTab === 'TIMEWARP';
                      const isT7 = apmPoolTab === 'TIER7';
                      const isDeriv = apmPoolTab === 'DERIVATIVE';
                      const isBuddy = apmPoolTab === 'BUDDY';
                      const isMinorTw = isTw && 'timewarpTier' in m && m.timewarpTier === 'MINOR';
                      const badgeText = isTw
                        ? isMinorTw ? t('小', 'm') : t('大', 'M')
                        : isT7
                          ? 'T7'
                          : isDeriv
                            ? t('衍生', 'Deriv')
                            : isBuddy
                              ? `B${m.techLevel}`
                              : `T${m.techLevel}`;
                      const atk = m.attack ?? 1;
                      const hp = m.health ?? 1;
                      const mName = locCardName(m.id, m.name, lang);
                      const mText = locCardText(m.id, m.text, false, lang);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`apm-minion-tile ${isTw || isT7 ? 'is-timewarp' : ''}`}
                          disabled={apmStartBoard.length >= 7}
                          onClick={() => addApmMinion(m.id)}
                          title={`${mName} (${badgeText} ${atk}/${hp})\n${mText}`}
                        >
                          <div className="apm-minion-tile-art">
                            <CardArt cardId={m.id} name={mName} />
                            <span className="apm-slot-tier">{badgeText}</span>
                          </div>
                          <div className="apm-minion-tile-name">{mName}</div>
                        </button>
                      );
                    })}
              </div>
            </div>
          </section>
        )}

        {/* FOOTER SIGNATURE HEARTHSTONE PLAY DOCK */}
        <footer className="setup-footer-bar">
          <div className="setup-footer-hint">
            {startDisabled
              ? t('请选择正好 5 个种族后再开始对局', 'Please select exactly 5 tribes to start')
              : t('纯鼠标或触控操作 · 无键盘快捷键', 'Mouse / Touch UI · No keyboard shortcuts')}
          </div>
          <div className="setup-footer-actions">
            {hasAutosave && (
              <button type="button" className="setup-resume-btn" onClick={onResume}>
                <PlayArrowSvg className="setup-btn-svg" />
                <span>{t('继续上次对局', 'Resume Match')}</span>
              </button>
            )}
            <button
              type="button"
              className="setup-play-jewel"
              disabled={startDisabled}
              onClick={handleStart}
            >
              <span className="setup-play-jewel-label">{t('开始对局', 'PLAY')}</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
