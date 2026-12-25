import React, { useEffect, useMemo, useState } from 'react';
import { ALL_LIVE_TRIBES_10, APM_BANNED_HERO_IDS, TRIBE_COLORS, TRIBE_LABELS_ZH, getHeroLobbyIneligibilityReason, isHeroAvailableInSeason, isHeroLegalForLobby, rollRandomTribesForHero } from '../engine/constants';
import { getMinionDef } from '../engine/enchantments';
import { isMinionLegalForLobby } from '../engine/pool';
import { isBuddyLegalForLobby } from '../engine/scripts/buddies';
import { isTimewarpedCardLegalForLobby } from '../engine/timewarped';

const APM_HERO_DERIVATIVE_IDS = [
  'TB_BaconShop_HP_105t', // 恩佐斯的鱼
  'TB_BaconShop_HP_033t', // 馆长融合怪
  'BG31_HERO_802pt',      // 巨像（星灵）
  'BG31_HERO_802pt1',     // 航母（星灵）
  'BG31_HERO_802pt4',     // 不朽者（星灵）
  'BG31_HERO_802pt5',     // 虚空辉光舰（星灵）
  'BG31_HERO_802pt7',     // 母舰（星灵）
] as const;
import type { ActiveCatalog, AidDifficulty, HeroSelectMode, MatchConfig } from '../engine/types';
import { locCardName, locCardText, locDifficulty, locHeroName, locHeroPowerName, locHeroPowerText, locTribe, matchesCardSearch, useLanguage } from '../i18n';
import {
  type LocalUpdaterStatus,
  fetchUpdaterStatus,
  runLocalUpdate,
  setLocalAutoUpdate,
} from '../utils/localUpdater';
import { CardArt } from './CardArt';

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
  const [seedInput, setSeedInput] = useState<string>('');
  const [tribeMode, setTribeMode] = useState<'random' | 'manual'>('random');
  const [selectedTribes, setSelectedTribes] = useState<string[]>(['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE']);
  const [gameMode, setGameMode] = useState<'standard' | 'maxcap' | 'apm'>('standard');
  const [preselectedOldGodId, setPreselectedOldGodId] = useState<string>('');
  const [updaterStatus, setUpdaterStatus] = useState<LocalUpdaterStatus | null>(null);
  const [updaterChecking, setUpdaterChecking] = useState<boolean>(false);
  const [updaterUpdating, setUpdaterUpdating] = useState<boolean>(false);
  const [updaterMsg, setUpdaterMsg] = useState<string | null>(null);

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
    if (!st) setUpdaterMsg(t('当前不是本地离线版启动器', 'Not running from offline launcher'));
  };

  const handleToggleAutoUpdate = async (next: boolean) => {
    setUpdaterMsg(null);
    const res = await setLocalAutoUpdate(next);
    if (res.ok) {
      setUpdaterStatus((prev) => (prev ? { ...prev, autoUpdate: !!res.autoUpdate } : prev));
    } else {
      setUpdaterMsg(t(`切换失败：${res.error ?? '未知错误'}`, `Toggle failed: ${res.error ?? 'Unknown error'}`));
    }
  };

  const handleRunUpdate = async () => {
    if (updaterUpdating) return;
    setUpdaterUpdating(true);
    setUpdaterMsg(null);
    const res = await runLocalUpdate();
    if (res.ok) {
      setUpdaterMsg(t('✅ 更新完成，正在刷新页面...', '✅ Update complete, reloading...'));
      window.setTimeout(() => window.location.reload(), 350);
    } else {
      setUpdaterUpdating(false);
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
    setGameMode(mode);
    if (mode === 'maxcap' || mode === 'apm') {
      setHeroSelectMode('any');
      setTribeMode('manual');
    }
    if (mode === 'apm' && (turnTimerSeconds === null || turnTimerSeconds < 100)) {
      setTurnTimerSeconds(100);
    }
  };

  const toggleTribe = (tribe: string) => {
    setSelectedTribes((prev) => {
      if (prev.includes(tribe)) return prev.filter((t) => t !== tribe);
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
    const activeSet = new Set(tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : ALL_LIVE_TRIBES_10);
    return catalog.minions
      .filter((m) => {
        const legalTribe =
          m.races.length === 0 ||
          m.races.includes('NEUTRAL') ||
          m.races.includes('ALL') ||
          m.races.some((r) => activeSet.has(r));
        if (!legalTribe) return false;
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
      // 自选英雄 + 随机种族时，自动保证随机出的 5 个种族严格满足该英雄的必选与禁用规则
      activeTribes = rollRandomTribesForHero(seed, usingPreselectedHero ? safePreselectedHeroId : undefined);
    }
    const finalHeroId =
      usingPreselectedHero && !isHeroLegalForLobby(safePreselectedHeroId, activeTribes)
        ? (catalog.heroes.find((h) => !isHeroBannedInApm(h.id) && isHeroLegalForLobby(h.id, activeTribes))?.id ?? safePreselectedHeroId)
        : safePreselectedHeroId;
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
      apmStartBoard: apmPracticeMode ? apmStartBoard : undefined,
      apmStartSpells: apmPracticeMode ? apmStartSpells : undefined,
      keepSeedOnUndo: true,
    });
  };

  return (
    <div className="setup-screen">
      <div className="setup-card" style={{ position: 'relative' }}>
        <div
          style={{
            position: 'absolute',
            top: 16,
            right: 18,
            display: 'flex',
            gap: 4,
            background: 'rgba(15, 23, 42, 0.72)',
            padding: 3,
            borderRadius: 999,
            border: '1px solid rgba(251, 191, 36, 0.45)',
            zIndex: 5,
          }}
        >
          <button
            type="button"
            className={`btn-sm ${!isEn ? 'btn-primary' : ''}`}
            style={{ borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}
            onClick={() => setLang('zh')}
          >
            中文
          </button>
          <button
            type="button"
            className={`btn-sm ${isEn ? 'btn-primary' : ''}`}
            style={{ borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}
            onClick={() => setLang('en')}
          >
            EN
          </button>
        </div>

        <div className="setup-crest-row" style={{ paddingRight: 110 }}>
          <div className="setup-bob-emblem">
            <CardArt cardId="TB_BaconShopBob" name={t('鲍勃', 'Bob')} />
          </div>
          <div>
            <div className="setup-title">{t('炉石传说：酒馆战棋', 'Hearthstone: Battlegrounds')}</div>
            <div className="setup-subtitle">
              {t(
                `单人 8 人个人训练器 · Patch 37.2 官方简体中文卡池（${catalog.minions.length} 随从 / ${catalog.tavernSpells.length} 法术 / ${catalog.heroes.length} 英雄）· 纯鼠标操作`,
                `Solo 8-Player Trainer · Official Patch 37.2 enUS Pool (${catalog.minions.length} Minions / ${catalog.tavernSpells.length} Spells / ${catalog.heroes.length} Heroes) · Mouse/Touch`,
              )}
            </div>
          </div>
        </div>

        {updaterStatus?.supported && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 14px',
              marginBottom: 12,
              borderRadius: 10,
              background: updaterStatus.hasUpdate
                ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.2), rgba(5, 150, 105, 0.16))'
                : 'rgba(15, 23, 42, 0.45)',
              border: updaterStatus.hasUpdate
                ? '1px solid rgba(52, 211, 153, 0.55)'
                : '1px solid rgba(148, 163, 184, 0.28)',
              fontSize: 12.5,
              color: '#e2e8f0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                style={{
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(30, 41, 59, 0.85)',
                  color: '#fde68a',
                  fontWeight: 700,
                }}
              >
                📦 {t('离线版', 'Offline')} {updaterStatus.local?.shortCommit ?? 'local'}
              </span>
              <span>
                {updaterUpdating
                  ? t('⏳ 正在下载并更新（完成后自动刷新，存档保留）...', '⏳ Downloading & updating (saves preserved, reloads automatically)...')
                  : updaterChecking
                    ? t('🔍 正在检查更新...', '🔍 Checking for updates...')
                    : updaterStatus.hasUpdate
                      ? t(`✨ 发现新版本 ${updaterStatus.remote?.shortCommit ?? ''}（存档自动保留）`, `✨ Update available: ${updaterStatus.remote?.shortCommit ?? ''} (saves preserved)`)
                      : updaterStatus.offline
                        ? t('🌐 离线模式（暂未连接 GitHub）', '🌐 Offline (GitHub unreachable)')
                        : t('✅ 已是最新版本', '✅ Up to date')}
              </span>
              {updaterMsg && (
                <span style={{ color: updaterMsg.startsWith('✅') ? '#86efac' : '#fca5a5' }}>{updaterMsg}</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', userSelect: 'none' }}>
                <input
                  type="checkbox"
                  checked={updaterStatus.autoUpdate}
                  disabled={updaterUpdating}
                  onChange={(e) => void handleToggleAutoUpdate(e.target.checked)}
                />
                <span>{t('启动时自动更新', 'Auto-update on launch')}</span>
              </label>
              {updaterStatus.hasUpdate && (
                <button
                  className="btn-primary"
                  style={{ padding: '5px 14px', fontSize: 12, borderRadius: 999 }}
                  disabled={updaterUpdating}
                  onClick={() => void handleRunUpdate()}
                >
                  {updaterUpdating ? t('更新中...', 'Updating...') : t('⬇ 立即更新', '⬇ Update Now')}
                </button>
              )}
              <button
                style={{ padding: '5px 12px', fontSize: 12, borderRadius: 999 }}
                disabled={updaterChecking || updaterUpdating}
                onClick={() => void handleCheckUpdate()}
              >
                {t('🔄 检查更新', '🔄 Check for Updates')}
              </button>
            </div>
          </div>
        )}

        {hasAutosave && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              padding: '10px 14px',
              marginBottom: 14,
              borderRadius: 12,
              background: 'linear-gradient(135deg, rgba(251, 191, 36, 0.16), rgba(180, 83, 9, 0.18))',
              border: '1px solid rgba(251, 191, 36, 0.5)',
            }}
          >
            <div style={{ fontSize: 13, color: '#fef3c7', lineHeight: 1.45 }}>
              <strong style={{ color: '#fde047' }}>{t('💾 检测到已保存对局：', '💾 Saved Match Found: ')}</strong>
              {autosaveSummary
                ? t(
                    `${autosaveSummary.heroName} · 第 ${autosaveSummary.turn} 回合 · ${autosaveSummary.modeLabel}（♥${autosaveSummary.health}${autosaveSummary.armor > 0 ? ` + 🛡️${autosaveSummary.armor}` : ''}）`,
                    `${autosaveSummary.heroName} · Turn ${autosaveSummary.turn} · ${autosaveSummary.modeLabel} (♥${autosaveSummary.health}${autosaveSummary.armor > 0 ? ` + 🛡️${autosaveSummary.armor}` : ''})`,
                  )
                : t('可随时回到上次离开的对局进度', 'Resume your previous match anytime')}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                className="btn-primary"
                style={{ padding: '7px 18px', fontSize: 13, borderRadius: 999 }}
                onClick={onResume}
              >
                {t('▶ 继续上次对局', '▶ Resume Match')}
              </button>
              {onClearAutosave && (
                <button
                  style={{ padding: '6px 12px', fontSize: 12, borderRadius: 999, opacity: 0.85 }}
                  onClick={onClearAutosave}
                >
                  {t('删除存档', 'Delete Save')}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="setup-grid">
          <div className="setup-group" style={{ gridColumn: '1 / -1' }}>
            <label>{t('对局模式', 'Game Mode')}</label>
            <div className="pill-row">
              <button className={`pill-btn ${gameMode === 'standard' ? 'active' : ''}`} onClick={() => selectGameMode('standard')}>
                {t('标准对局', 'Standard')}
              </button>
              <button className={`pill-btn ${gameMode === 'maxcap' ? 'active' : ''}`} onClick={() => selectGameMode('maxcap')}>
                {t('✨ 上限模式', '✨ Max-Cap')}
              </button>
              <button className={`pill-btn ${gameMode === 'apm' ? 'active' : ''}`} onClick={() => selectGameMode('apm')}>
                {t('⚡ 倒转练习（1v1）', '⚡ APM Practice (1v1)')}
              </button>
            </div>
            {maxCapMode && (
              <div style={{ marginTop: 6, fontSize: 11.5, color: '#fde68a', lineHeight: 1.5 }}>
                {t(
                  '每回合可自选酒馆随从与法术，所有「发现/三连奖励」支持全池自选；AI 对手已自动强化为高阶水平。',
                  'Choose your tavern rolls each turn and pick freely from the full legal pool on Discover/Triples. AI opponents are automatically set to High-MMR.',
                )}
              </div>
            )}
            {apmPracticeMode && (
              <div style={{ marginTop: 6, fontSize: 11.5, color: '#93c5fd', lineHeight: 1.5 }}>
                {t(
                  '1v1 倒转专练：先选本局 5 个种族，再选适配种族的英雄、酒馆等级、铸币数（上限 10）、1–7 个初始随从与时空法术；每局为对手随机锁定一套真实发育阵容（瞎眼宝石猪、鹦鹉挤爆流、瞎眼黑客鱼、虚空发育龙），从第 1 回合起持续成长，对手固定 60 血，击杀即胜利并可选择继续玩。',
                  '1v1 APM drill: pick 5 lobby tribes, a legal hero, starting Tier, Gold (max 10), 1–7 starting minions and Timewarped spells. Face a scaling 60 HP boss warband from Turn 1.',
                )}
              </div>
            )}
          </div>

          <div className="setup-group" style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                {t(
                  '① 本局种族池（先选种族，再选英雄；从 10 个现役种族中选 5 个）',
                  '① Lobby Tribes (pick 5 of 10 active tribes)',
                )}
              </span>
              <span style={{ fontSize: 11, color: tribeMode === 'manual' && selectedTribes.length !== 5 ? '#fca5a5' : '#fde68a' }}>
                {tribeMode === 'random'
                  ? t('开局随机 5 种族（含畸变怪时随机分配古神）', 'Random 5 tribes on start')
                  : t(`已选 ${selectedTribes.length} / 5`, `Selected ${selectedTribes.length} / 5`)}
              </span>
            </label>
            <div className="pill-row" style={{ marginBottom: 8 }}>
              <button className={`pill-btn ${tribeMode === 'random' ? 'active' : ''}`} onClick={() => setTribeMode('random')}>
                {t('随机 5 种族（默认）', 'Random 5 Tribes')}
              </button>
              <button className={`pill-btn ${tribeMode === 'manual' ? 'active' : ''}`} onClick={() => setTribeMode('manual')}>
                {t('自选 5 种族', 'Choose 5 Tribes')}
              </button>
            </div>
            <div className="tribe-chips" style={{ flexWrap: 'wrap', gap: 6 }}>
              {ALL_LIVE_TRIBES_10.map((tr) => {
                const isSelected = tribeMode === 'manual' && selectedTribes.includes(tr);
                const bg = TRIBE_COLORS[tr] ?? '#64748b';
                return (
                  <button
                    key={tr}
                    type="button"
                    className="tribe-chip"
                    onClick={() => {
                      if (tribeMode !== 'manual') setTribeMode('manual');
                      toggleTribe(tr);
                    }}
                    style={{
                      background: tribeMode === 'random' ? bg : isSelected ? bg : 'rgba(30, 24, 18, 0.72)',
                      opacity: tribeMode === 'random' ? 0.88 : isSelected ? 1 : 0.45,
                      border: isSelected ? '2px solid #fde047' : '1px solid rgba(255,255,255,0.2)',
                      cursor: 'pointer',
                    }}
                  >
                    {isSelected ? '✓ ' : ''}
                    {locTribe(tr, lang, TRIBE_LABELS_ZH)}
                  </button>
                );
              })}
            </div>
            {maxCapMode && tribeMode === 'manual' && selectedTribes.includes('ABERRATION') && (
              <div style={{ marginTop: 10 }}>
                <label style={{ display: 'block', marginBottom: 6, color: '#e9d5ff' }}>
                  {t('✨ 开局自选神明（畸变怪专属）', '✨ Starting Old God (Aberration)')}
                </label>
                <div className="pill-row">
                  {([
                    ['', t('随机', 'Random')],
                    ['BGFYM_000', t('克苏恩（死4醒）', "C'Thun (4 Deaths)")],
                    ['BGFYM_009', t('恩佐斯（死3醒）', "N'Zoth (3 Deaths)")],
                    ['BGFYM_011', t('亚煞极（死4醒）', "Y'Shaarj (4 Deaths)")],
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
          </div>

          <div className="setup-group" style={heroSelectMode === 'any' ? { gridColumn: '1 / -1' } : undefined}>
            <label>
              {t('② 开局英雄选择模式', '② Hero Select Mode')}
              {manualTribesReady ? t('（已按所选种族自动禁用不适配英雄）', ' (tribe-locked heroes disabled)') : ''}
            </label>
            <div className="pill-row">
              {([
                ['pick4', t('4 选 1', 'Pick 1 of 4')],
                ['pick2', t('2 选 1', 'Pick 1 of 2')],
                ['any', t('自选任意英雄', 'Choose Any Hero')],
              ] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  className={`pill-btn ${heroSelectMode === val ? 'active' : ''}`}
                  onClick={() => setHeroSelectMode(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            {heroSelectMode === 'any' && (
              <div className="setup-hero-picker">
                {selectedHero && (
                  <div className="setup-hero-preview">
                    <div className="setup-hero-preview-avatar">
                      <CardArt cardId={selectedHero.id} name={locHeroName(selectedHero.id, selectedHero.name, lang)} />
                      <span className="setup-hero-armor-badge">🛡️{selectedHero.armor}</span>
                    </div>
                    <div className="setup-hero-preview-info">
                      <div className="setup-hero-preview-name">
                        {locHeroName(selectedHero.id, selectedHero.name, lang)}
                        <span className="setup-hero-preview-hp">
                          <span className="setup-hero-preview-hp-icon">
                            <CardArt cardId={selectedHero.heroPowerId ?? selectedHero.id} name={locHeroPowerName(selectedHero.id, selectedHero.heroPowerName, lang)} />
                          </span>
                          {locHeroPowerName(selectedHero.id, selectedHero.heroPowerName, lang)} ({selectedHero.heroPowerCost} {t('费', 'Cost')})
                        </span>
                      </div>
                      <div className="setup-hero-preview-desc">{locHeroPowerText(selectedHero.id, selectedHero.heroPowerText, lang)}</div>
                    </div>
                  </div>
                )}
                <div className="setup-hero-search-row">
                  <input
                    type="text"
                    className="setup-hero-search"
                    placeholder={t(
                      '搜索英雄名称或技能关键词（如 马林、扣子、阮大师、蛇眼）...',
                      'Search hero or Hero Power (e.g. Marin, Buttons, Nguyen, Snake Eyes)...',
                    )}
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                  />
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
                      ? t('倒转模式禁用（第1回合跳过/挂机）', 'Banned in APM mode')
                      : (lobbyReason ? t(`当前种族池${lobbyReason}，不可选择`, `Unavailable for selected tribes`) : '');
                    const hName = locHeroName(h.id, h.name, lang);
                    const hpName = locHeroPowerName(h.id, h.heroPowerName, lang);
                    const hpText = locHeroPowerText(h.id, h.heroPowerText, lang);
                    return (
                      <button
                        key={h.id}
                        type="button"
                        disabled={!legal}
                        className={`setup-hero-tile ${isSel ? 'active' : ''}`}
                        onClick={() => legal && setPreselectedHeroId(h.id)}
                        style={!legal ? { opacity: 0.35, filter: 'grayscale(1)', cursor: 'not-allowed' } : undefined}
                        title={`${hName} (${h.armor} ${t('甲', 'Armor')})${!legal ? `\n[${banReason}]` : ''}\n${hpName} (${h.heroPowerCost}): ${hpText}`}
                      >
                        <div className="setup-hero-tile-avatar">
                          <CardArt cardId={h.id} name={hName} />
                          <span className="setup-hero-tile-armor">{h.armor}</span>
                        </div>
                        <div className="setup-hero-tile-name">{hName}</div>
                        {!legal && (
                          <div style={{ fontSize: 10, color: '#fca5a5', lineHeight: 1.1 }}>
                            {bannedApm ? t('倒转禁用', 'Banned') : t('不可选', 'Locked')}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {apmPracticeMode && (
            <div className="setup-group" style={{ gridColumn: '1 / -1' }}>
              <label>{t('⚡ 倒转练习初始配置（1v1）', '⚡ APM Practice Starting Setup (1v1)')}</label>
              <div className="apm-config-row">
                <div>
                  <div className="apm-sub-label">{t('初始酒馆等级', 'Starting Tier')}</div>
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
                <div>
                  <div className="apm-sub-label">{t('初始铸币（上限 10）', 'Starting Gold (max 10)')}</div>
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
                <div className="apm-sub-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>
                    {t(
                      `初始阵容（已选 ${apmStartBoard.length} / 7 个随从，普通/时空随从均可任选；局内不触发大小时空）`,
                      `Starting Warband (${apmStartBoard.length} / 7 minions; Timewarp disabled in-match)`,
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
                        '从下方普通酒馆或时空酒馆点击随从加入初始阵容（可选 1–7 个，支持指定金色）',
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
                      const badge = isTw ? '⏳' : isT7 ? '★7' : isBuddy ? t('伙', 'B') : isDeriv ? t('衍', 'D') : `★${m.techLevel}`;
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
                              {item.isGolden ? t('★金', '★Gold') : t('普通', 'Norm')}
                            </button>
                            <button
                              type="button"
                              className="apm-del-btn"
                              onClick={() => removeApmMinion(idx)}
                              title={t('移除', 'Remove')}
                            >
                              ✕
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
                            >
                              ✕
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
                    {t(`🍺 普通酒馆（${apmAvailableNormalMinions.length}）`, `🍺 Tavern (${apmAvailableNormalMinions.length})`)}
                  </button>
                  <button
                    type="button"
                    className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIER7' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('TIER7');
                      setApmTierFilter(0);
                    }}
                  >
                    {t(`🌟 七本随从（${apmAvailableTier7Minions.length}）`, `🌟 Tier 7 (${apmAvailableTier7Minions.length})`)}
                  </button>
                  <button
                    type="button"
                    className={`pill-btn ${apmPoolTab === 'DERIVATIVE' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('DERIVATIVE');
                      setApmTierFilter(0);
                    }}
                  >
                    {t(`🧬 英雄衍生物（${apmAvailableDerivatives.length}）`, `🧬 Derivatives (${apmAvailableDerivatives.length})`)}
                  </button>
                  <button
                    type="button"
                    className={`pill-btn ${apmPoolTab === 'BUDDY' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('BUDDY');
                      setApmTierFilter(0);
                    }}
                  >
                    {t(`🤝 英雄伙伴（${apmAvailableBuddies.length}）`, `🤝 Buddies (${apmAvailableBuddies.length})`)}
                  </button>
                  <button
                    type="button"
                    className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('TIMEWARP');
                      setApmTierFilter(0);
                    }}
                  >
                    {t(`⏳ 时空随从（${apmAvailableTimewarpMinions.length}）`, `⏳ Timewarped Minions (${apmAvailableTimewarpMinions.length})`)}
                  </button>
                  <button
                    type="button"
                    className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP_SPELL' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('TIMEWARP_SPELL');
                      setApmTierFilter(0);
                    }}
                  >
                    {t(`✨ 时空法术（${apmAvailableTimewarpSpells.length}）`, `✨ Timewarped Spells (${apmAvailableTimewarpSpells.length})`)}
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

                <div className="setup-hero-search-row" style={{ marginTop: 6 }}>
                  <input
                    type="text"
                    className="setup-hero-search"
                    placeholder={
                      apmPoolTab === 'NORMAL'
                        ? t('搜索普通酒馆随从名称或效果（如 铜须、海盗、元素）...', 'Search Tavern minions (e.g. Brann, Pirate, Elemental)...')
                        : apmPoolTab === 'TIER7'
                          ? t('搜索七本随从名称或效果（如 缝合、杉德尔、最后的生物）...', 'Search Tier 7 minions...')
                          : apmPoolTab === 'DERIVATIVE'
                            ? t('搜索英雄衍生物（恩佐斯的鱼、融合怪、星灵机械）...', 'Search hero derivatives (Fish, Amalgam, Protoss)...')
                            : apmPoolTab === 'BUDDY'
                              ? t('搜索官方伙伴名称或效果（如 星探、副厨师长、鲨鱼饵）...', 'Search Buddies (e.g. Talent Scout, Sous Chef)...')
                              : apmPoolTab === 'TIMEWARP'
                                ? t('搜索时空酒馆随从名称或效果...', 'Search Timewarped minions...')
                                : t(`搜索时空法术名称或效果（已选 ${apmStartSpells.length}/10）...`, `Search Timewarped spells (${apmStartSpells.length}/10)...`)
                    }
                    value={apmMinionSearch}
                    onChange={(e) => setApmMinionSearch(e.target.value)}
                  />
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
                            ? '★7'
                            : isDeriv
                              ? t('衍生', 'Deriv')
                              : isBuddy
                                ? t(`伙${m.techLevel}`, `B${m.techLevel}`)
                                : `★${m.techLevel}`;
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
            </div>
          )}

          {!apmPracticeMode && (
            <div className="setup-group">
              <label>
                {t('AI 对手强度', 'AI Difficulty')} ({maxCapMode ? t('上限模式已自动强化为高阶', 'forced High-MMR in Max-Cap') : t('共享真实牌池', 'shared real pool')})
              </label>
              <div className="pill-row">
                {(['casual', 'standard', 'high'] as const).map((diff) => (
                  <button
                    key={diff}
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

          <div className="setup-group">
            <label>{t('辅助工具模式', 'Training Assists')}</label>
            <div className="pill-row">
              <button className={`pill-btn ${trainingMode ? 'active' : ''}`} onClick={() => setTrainingMode(true)}>
                {t('训练辅助（记牌/悔棋/胜率）', 'Assists (Pool/Undo/Odds)')}
              </button>
              <button className={`pill-btn ${!trainingMode ? 'active' : ''}`} onClick={() => setTrainingMode(false)}>
                {t('纯真模拟', 'Pure Sim')}
              </button>
            </div>
          </div>

          <div className="setup-group">
            <label>{t('招揽回合倒计时', 'Recruit Turn Timer')}{apmPracticeMode ? t('（倒转模式最低 100 秒）', ' (min 100s in APM)') : ''}</label>
            <div className="pill-row">
              {(apmPracticeMode
                ? ([
                    [null, t('无限', 'Inf')],
                    [100, t('100 秒', '100s')],
                    [120, t('120 秒', '120s')],
                    [150, t('150 秒', '150s')],
                    [180, t('180 秒', '180s')],
                  ] as const)
                : ([
                    [null, t('无限', 'Inf')],
                    [60, t('60 秒', '60s')],
                    [90, t('90 秒', '90s')],
                    [120, t('120 秒', '120s')],
                  ] as const)
              ).map(([val, lbl]) => (
                <button
                  key={String(val)}
                  className={`pill-btn ${turnTimerSeconds === val ? 'active' : ''}`}
                  onClick={() => setTurnTimerSeconds(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="setup-group">
            <label>{t('可选随机种子（复盘同局发牌）', 'Optional RNG Seed')}</label>
            <input
              type="text"
              placeholder={t('留空则每次随机', 'Leave blank for random')}
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', alignItems: 'center' }}>
          {hasAutosave && (
            <button style={{ padding: '10px 22px', fontSize: 14, borderRadius: 999 }} onClick={onResume}>
              {t('▶ 继续上次对局', '▶ Resume Match')}
            </button>
          )}
          <button
            className="btn-primary"
            style={{ padding: '11px 34px', fontSize: 16, borderRadius: 999 }}
            disabled={tribeMode === 'manual' && selectedTribes.length !== 5}
            onClick={handleStart}
          >
            {t('开始对局', 'Start Match')}
          </button>
        </div>
      </div>
    </div>
  );
};
