import React, { useEffect, useMemo, useState } from 'react';
import { AI_DIFFICULTY_LABELS_ZH, ALL_LIVE_TRIBES_10, APM_BANNED_HERO_IDS, TRIBE_COLORS, TRIBE_LABELS_ZH, getHeroLobbyIneligibilityReason, isHeroAvailableInSeason, isHeroLegalForLobby, rollRandomTribesForHero } from '../engine/constants';
import { isTimewarpedCardLegalForLobby } from '../engine/timewarped';
import type { ActiveCatalog, AidDifficulty, HeroSelectMode, MatchConfig } from '../engine/types';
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
    if (!st) setUpdaterMsg('当前不是本地离线版启动器');
  };

  const handleToggleAutoUpdate = async (next: boolean) => {
    setUpdaterMsg(null);
    const res = await setLocalAutoUpdate(next);
    if (res.ok) {
      setUpdaterStatus((prev) => (prev ? { ...prev, autoUpdate: !!res.autoUpdate } : prev));
    } else {
      setUpdaterMsg(`切换失败：${res.error ?? '未知错误'}`);
    }
  };

  const handleRunUpdate = async () => {
    if (updaterUpdating) return;
    setUpdaterUpdating(true);
    setUpdaterMsg(null);
    const res = await runLocalUpdate();
    if (res.ok) {
      setUpdaterMsg('✅ 更新完成，正在刷新页面...');
      window.setTimeout(() => window.location.reload(), 350);
    } else {
      setUpdaterUpdating(false);
      setUpdaterMsg(`更新失败：${res.error ?? '请稍后重试'}`);
    }
  };
  const [apmStartTier, setApmStartTier] = useState<number>(5);
  const [apmStartGold, setApmStartGold] = useState<number>(10);
  const [apmStartBoard, setApmStartBoard] = useState<Array<{ cardId: string; isGolden: boolean }>>([]);
  const [apmStartSpells, setApmStartSpells] = useState<string[]>([]);
  const [apmPoolTab, setApmPoolTab] = useState<'NORMAL' | 'TIMEWARP' | 'TIMEWARP_SPELL'>('NORMAL');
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
    const q = heroSearch.trim().toLowerCase();
    if (!q) return catalog.heroes;
    return catalog.heroes.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.heroPowerName.toLowerCase().includes(q) ||
        h.heroPowerText.toLowerCase().includes(q),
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
    const q = apmMinionSearch.trim().toLowerCase();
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
        if (q && !m.name.toLowerCase().includes(q) && !m.text.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => a.techLevel - b.techLevel || a.name.localeCompare(b.name, 'zh-CN'));
  }, [catalog.minions, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch]);

  const apmAvailableTimewarpMinions = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : [...ALL_LIVE_TRIBES_10];
    const q = apmMinionSearch.trim().toLowerCase();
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
        if (q && !m.name.toLowerCase().includes(q) && !m.text.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => a.techLevel - b.techLevel || a.name.localeCompare(b.name, 'zh-CN'));
  }, [apmTimewarpedMinions, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch]);

  const apmAvailableTimewarpSpells = useMemo(() => {
    const activeSet = tribeMode === 'manual' && selectedTribes.length === 5 ? selectedTribes : [...ALL_LIVE_TRIBES_10];
    const q = apmMinionSearch.trim().toLowerCase();
    const seen = new Set<string>();
    return [...catalog.timewarpedMinor, ...catalog.timewarpedMajor]
      .filter((c) => {
        if (c.kind !== 'SPELL' || seen.has(c.id)) return false;
        seen.add(c.id);
        if (!isTimewarpedCardLegalForLobby(c, activeSet, true)) return false;
        if (!matchesTribeFilter(c.races, c.assocRaces)) return false;
        if (apmTierFilter === 3 && c.timewarpTier !== 'MINOR') return false;
        if (apmTierFilter === 5 && c.timewarpTier !== 'MAJOR') return false;
        if (q && !c.name.toLowerCase().includes(q) && !c.text.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (a.timewarpTier === 'MINOR' ? 0 : 1) - (b.timewarpTier === 'MINOR' ? 0 : 1) || a.name.localeCompare(b.name, 'zh-CN'));
  }, [catalog.timewarpedMinor, catalog.timewarpedMajor, tribeMode, selectedTribes, apmTribeFilter, apmTierFilter, apmMinionSearch]);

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
      <div className="setup-card">
        <div className="setup-crest-row">
          <div className="setup-bob-emblem">
            <CardArt cardId="TB_BaconShopBob" name="鲍勃" />
          </div>
          <div>
            <div className="setup-title">炉石传说：酒馆战棋</div>
            <div className="setup-subtitle">
              单人 8 人个人训练器 · Patch 37.2 官方简体中文卡池（{catalog.minions.length} 随从 / {catalog.tavernSpells.length} 法术 / {catalog.heroes.length} 英雄）· 纯鼠标操作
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
                📦 离线版 {updaterStatus.local?.shortCommit ?? 'local'}
              </span>
              <span>
                {updaterUpdating
                  ? '⏳ 正在下载并更新（完成后自动刷新，存档保留）...'
                  : updaterChecking
                    ? '🔍 正在检查更新...'
                    : updaterStatus.hasUpdate
                      ? `✨ 发现新版本 ${updaterStatus.remote?.shortCommit ?? ''}（存档自动保留）`
                      : updaterStatus.offline
                        ? '🌐 离线模式（暂未连接 GitHub）'
                        : '✅ 已是最新版本'}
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
                <span>启动时自动更新</span>
              </label>
              {updaterStatus.hasUpdate && (
                <button
                  className="btn-primary"
                  style={{ padding: '5px 14px', fontSize: 12, borderRadius: 999 }}
                  disabled={updaterUpdating}
                  onClick={() => void handleRunUpdate()}
                >
                  {updaterUpdating ? '更新中...' : '⬇ 立即更新'}
                </button>
              )}
              <button
                style={{ padding: '5px 12px', fontSize: 12, borderRadius: 999 }}
                disabled={updaterChecking || updaterUpdating}
                onClick={() => void handleCheckUpdate()}
              >
                🔄 检查更新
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
              <strong style={{ color: '#fde047' }}>💾 检测到已保存对局：</strong>
              {autosaveSummary
                ? `${autosaveSummary.heroName} · 第 ${autosaveSummary.turn} 回合 · ${autosaveSummary.modeLabel}（♥${autosaveSummary.health}${autosaveSummary.armor > 0 ? ` + 🛡️${autosaveSummary.armor}` : ''}）`
                : '可随时回到上次离开的对局进度'}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                className="btn-primary"
                style={{ padding: '7px 18px', fontSize: 13, borderRadius: 999 }}
                onClick={onResume}
              >
                ▶ 继续上次对局
              </button>
              {onClearAutosave && (
                <button
                  style={{ padding: '6px 12px', fontSize: 12, borderRadius: 999, opacity: 0.85 }}
                  onClick={onClearAutosave}
                >
                  删除存档
                </button>
              )}
            </div>
          </div>
        )}

        <div className="setup-grid">
          <div className="setup-group" style={{ gridColumn: '1 / -1' }}>
            <label>对局模式</label>
            <div className="pill-row">
              <button className={`pill-btn ${gameMode === 'standard' ? 'active' : ''}`} onClick={() => selectGameMode('standard')}>
                标准对局
              </button>
              <button className={`pill-btn ${gameMode === 'maxcap' ? 'active' : ''}`} onClick={() => selectGameMode('maxcap')}>
                ✨ 上限模式
              </button>
              <button className={`pill-btn ${gameMode === 'apm' ? 'active' : ''}`} onClick={() => selectGameMode('apm')}>
                ⚡ 倒转练习（1v1）
              </button>
            </div>
            {maxCapMode && (
              <div style={{ marginTop: 6, fontSize: 11.5, color: '#fde68a', lineHeight: 1.5 }}>
                每回合可自选酒馆随从与法术，所有「发现/三连奖励」支持全池自选；AI 对手已自动强化为高阶水平。
              </div>
            )}
            {apmPracticeMode && (
              <div style={{ marginTop: 6, fontSize: 11.5, color: '#93c5fd', lineHeight: 1.5 }}>
                1v1 倒转专练：先选本局 5 个种族，再选适配种族的英雄、酒馆等级、铸币数（上限 10）、1–7 个初始随从与时空法术；每局为对手随机锁定一套真实发育阵容（瞎眼宝石猪、鹦鹉挤爆流、瞎眼黑客鱼、虚空发育龙），从第 1 回合起持续成长，对手固定 60 血，击杀即胜利并可选择继续玩。
              </div>
            )}
          </div>

          <div className="setup-group" style={{ gridColumn: '1 / -1' }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>① 本局种族池（先选种族，再选英雄；从 10 个现役种族中选 5 个）</span>
              <span style={{ fontSize: 11, color: tribeMode === 'manual' && selectedTribes.length !== 5 ? '#fca5a5' : '#fde68a' }}>
                {tribeMode === 'random' ? '开局随机 5 种族（含畸变怪时随机分配古神）' : `已选 ${selectedTribes.length} / 5`}
              </span>
            </label>
            <div className="pill-row" style={{ marginBottom: 8 }}>
              <button className={`pill-btn ${tribeMode === 'random' ? 'active' : ''}`} onClick={() => setTribeMode('random')}>
                随机 5 种族（默认）
              </button>
              <button className={`pill-btn ${tribeMode === 'manual' ? 'active' : ''}`} onClick={() => setTribeMode('manual')}>
                自选 5 种族
              </button>
            </div>
            <div className="tribe-chips" style={{ flexWrap: 'wrap', gap: 6 }}>
              {ALL_LIVE_TRIBES_10.map((t) => {
                const isSelected = tribeMode === 'manual' && selectedTribes.includes(t);
                const bg = TRIBE_COLORS[t] ?? '#64748b';
                return (
                  <button
                    key={t}
                    type="button"
                    className="tribe-chip"
                    onClick={() => {
                      if (tribeMode !== 'manual') setTribeMode('manual');
                      toggleTribe(t);
                    }}
                    style={{
                      background: tribeMode === 'random' ? bg : isSelected ? bg : 'rgba(30, 24, 18, 0.72)',
                      opacity: tribeMode === 'random' ? 0.88 : isSelected ? 1 : 0.45,
                      border: isSelected ? '2px solid #fde047' : '1px solid rgba(255,255,255,0.2)',
                      cursor: 'pointer',
                    }}
                  >
                    {isSelected ? '✓ ' : ''}
                    {TRIBE_LABELS_ZH[t] ?? t}
                  </button>
                );
              })}
            </div>
            {maxCapMode && tribeMode === 'manual' && selectedTribes.includes('ABERRATION') && (
              <div style={{ marginTop: 10 }}>
                <label style={{ display: 'block', marginBottom: 6, color: '#e9d5ff' }}>✨ 开局自选神明（畸变怪专属）</label>
                <div className="pill-row">
                  {([
                    ['', '随机'],
                    ['BGFYM_000', '克苏恩（死4醒）'],
                    ['BGFYM_009', '恩佐斯（死3醒）'],
                    ['BGFYM_011', '亚煞极（死4醒）'],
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
            <label>② 开局英雄选择模式{manualTribesReady ? '（已按所选种族自动禁用不适配英雄）' : ''}</label>
            <div className="pill-row">
              {([
                ['pick4', '4 选 1'],
                ['pick2', '2 选 1'],
                ['any', '自选任意英雄'],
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
                      <CardArt cardId={selectedHero.id} name={selectedHero.name} />
                      <span className="setup-hero-armor-badge">🛡️{selectedHero.armor}</span>
                    </div>
                    <div className="setup-hero-preview-info">
                      <div className="setup-hero-preview-name">
                        {selectedHero.name}
                        <span className="setup-hero-preview-hp">
                          <span className="setup-hero-preview-hp-icon">
                            <CardArt cardId={selectedHero.heroPowerId ?? selectedHero.id} name={selectedHero.heroPowerName} />
                          </span>
                          {selectedHero.heroPowerName}（{selectedHero.heroPowerCost}费）
                        </span>
                      </div>
                      <div className="setup-hero-preview-desc">{selectedHero.heroPowerText}</div>
                    </div>
                  </div>
                )}
                <div className="setup-hero-search-row">
                  <input
                    type="text"
                    className="setup-hero-search"
                    placeholder="搜索英雄名称或技能关键词（如 马林、扣子、阮大师、蛇眼）..."
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                  />
                  {heroSearch && (
                    <button type="button" className="pill-btn" onClick={() => setHeroSearch('')}>
                      清空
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
                      ? '本赛季暂未开放对应种族'
                      : (manualTribesReady ? getHeroLobbyIneligibilityReason(h.id, selectedTribes) : null);
                    const banReason = bannedApm ? '倒转模式禁用（第1回合跳过/挂机）' : (lobbyReason ? `当前种族池${lobbyReason}，不可选择` : '');
                    return (
                      <button
                        key={h.id}
                        type="button"
                        disabled={!legal}
                        className={`setup-hero-tile ${isSel ? 'active' : ''}`}
                        onClick={() => legal && setPreselectedHeroId(h.id)}
                        style={!legal ? { opacity: 0.35, filter: 'grayscale(1)', cursor: 'not-allowed' } : undefined}
                        title={`${h.name}（${h.armor}甲）${!legal ? `\n【${banReason}】` : ''}\n${h.heroPowerName}（${h.heroPowerCost}费）：${h.heroPowerText}`}
                      >
                        <div className="setup-hero-tile-avatar">
                          <CardArt cardId={h.id} name={h.name} />
                          <span className="setup-hero-tile-armor">{h.armor}</span>
                        </div>
                        <div className="setup-hero-tile-name">{h.name}</div>
                        {!legal && (
                          <div style={{ fontSize: 10, color: '#fca5a5', lineHeight: 1.1 }}>{bannedApm ? '倒转禁用' : (lobbyReason ?? '不可选')}</div>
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
              <label>⚡ 倒转练习初始配置（1v1）</label>
              <div className="apm-config-row">
                <div>
                  <div className="apm-sub-label">初始酒馆等级</div>
                  <div className="pill-row">
                    {[1, 2, 3, 4, 5, 6].map((lv) => (
                      <button
                        key={lv}
                        type="button"
                        className={`pill-btn ${apmStartTier === lv ? 'active' : ''}`}
                        onClick={() => setApmStartTier(lv)}
                      >
                        {lv} 级
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="apm-sub-label">初始铸币（上限 10）</div>
                  <div className="pill-row">
                    {[3, 5, 6, 7, 8, 9, 10].map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={`pill-btn ${apmStartGold === g ? 'active' : ''}`}
                        onClick={() => setApmStartGold(g)}
                      >
                        {g} 币
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="apm-board-section">
                <div className="apm-sub-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>初始阵容（已选 {apmStartBoard.length} / 7 个随从，普通/时空随从均可任选；局内不触发大小时空）</span>
                  {apmStartBoard.length > 0 && (
                    <button type="button" className="pill-btn" onClick={() => setApmStartBoard([])}>
                      清空阵容
                    </button>
                  )}
                </div>
                <div className="apm-selected-strip">
                  {apmStartBoard.length === 0 ? (
                    <div className="apm-selected-empty">从下方普通酒馆或时空酒馆点击随从加入初始阵容（可选 1–7 个，支持指定金色）</div>
                  ) : (
                    apmStartBoard.map((item, idx) => {
                      const m = catalog.minionById[item.cardId] ?? catalog.timewarpedMinionById[item.cardId];
                      const isTw = !!catalog.timewarpedMinionById[item.cardId] && !catalog.minionById[item.cardId];
                      if (!m) return null;
                      return (
                        <div key={`${item.cardId}_${idx}`} className={`apm-slot-card ${item.isGolden ? 'is-golden' : ''} ${isTw ? 'is-timewarp' : ''}`}>
                          <div className="apm-slot-art">
                            <CardArt cardId={m.id} name={m.name} />
                            <span className="apm-slot-tier">{isTw ? '⏳' : `★${m.techLevel}`}</span>
                          </div>
                          <div className="apm-slot-name" title={m.name}>{m.name}</div>
                          <div className="apm-slot-actions">
                            <button
                              type="button"
                              className={`apm-gold-btn ${item.isGolden ? 'active' : ''}`}
                              onClick={() => toggleApmMinionGolden(idx)}
                              title="切换普通 / 金色"
                            >
                              {item.isGolden ? '★金' : '普通'}
                            </button>
                            <button
                              type="button"
                              className="apm-del-btn"
                              onClick={() => removeApmMinion(idx)}
                              title="移除"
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
                      return (
                        <div key={`${spellId}_${idx}`} className="apm-slot-card is-timewarp">
                          <div className="apm-slot-art">
                            <CardArt cardId={sp.id} name={sp.name} tribe="NAGA" />
                            <span className="apm-slot-tier">法</span>
                          </div>
                          <div className="apm-slot-name" title={sp.name}>{sp.name}</div>
                          <div className="apm-slot-actions">
                            <button
                              type="button"
                              className="apm-del-btn"
                              onClick={() => removeApmSpell(idx)}
                              title="移除法术"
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
                    🍺 普通酒馆（{apmAvailableNormalMinions.length}）
                  </button>
                  <button
                    type="button"
                    className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('TIMEWARP');
                      setApmTierFilter(0);
                    }}
                  >
                    ⏳ 时空随从（{apmAvailableTimewarpMinions.length}）
                  </button>
                  <button
                    type="button"
                    className={`pill-btn apm-tw-tab ${apmPoolTab === 'TIMEWARP_SPELL' ? 'active' : ''}`}
                    onClick={() => {
                      setApmPoolTab('TIMEWARP_SPELL');
                      setApmTierFilter(0);
                    }}
                  >
                    ✨ 时空法术（{apmAvailableTimewarpSpells.length}）
                  </button>
                </div>

                <div className="apm-tribe-row">
                  <button
                    type="button"
                    className={`pill-btn ${apmTribeFilter === 'ALL' ? 'active' : ''}`}
                    onClick={() => setApmTribeFilter('ALL')}
                  >
                    全部
                  </button>
                  {ALL_LIVE_TRIBES_10.map((tr) => (
                    <button
                      key={tr}
                      type="button"
                      className={`pill-btn ${apmTribeFilter === tr ? 'active' : ''}`}
                      onClick={() => setApmTribeFilter(tr)}
                    >
                      {TRIBE_LABELS_ZH[tr] ?? tr}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`pill-btn ${apmTribeFilter === 'NEUTRAL' ? 'active' : ''}`}
                    onClick={() => setApmTribeFilter('NEUTRAL')}
                  >
                    中立
                  </button>
                  <button
                    type="button"
                    className={`pill-btn ${apmTribeFilter === 'ALL_TRIBE' ? 'active' : ''}`}
                    onClick={() => setApmTribeFilter('ALL_TRIBE')}
                  >
                    全部种族
                  </button>
                </div>

                <div className="setup-hero-search-row" style={{ marginTop: 6 }}>
                  <input
                    type="text"
                    className="setup-hero-search"
                    placeholder={
                      apmPoolTab === 'NORMAL'
                        ? '搜索普通酒馆随从名称或效果（如 铜须、海盗、元素）...'
                        : apmPoolTab === 'TIMEWARP'
                          ? '搜索时空酒馆随从名称或效果...'
                          : '搜索时空法术名称或效果（已选 ' + apmStartSpells.length + '/10）...'
                    }
                    value={apmMinionSearch}
                    onChange={(e) => setApmMinionSearch(e.target.value)}
                  />
                  <div className="pill-row">
                    {apmPoolTab === 'NORMAL'
                      ? [0, 1, 2, 3, 4, 5, 6].map((lv) => (
                          <button
                            key={lv}
                            type="button"
                            className={`pill-btn ${apmTierFilter === lv ? 'active' : ''}`}
                            onClick={() => setApmTierFilter(lv)}
                          >
                            {lv === 0 ? '全部' : `${lv}本`}
                          </button>
                        ))
                      : ([
                          [0, '全部'],
                          [3, '小时空'],
                          [5, '大时空'],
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
                        const twLabel = sp.timewarpTier === 'MINOR' ? '小时空' : '大时空';
                        return (
                          <button
                            key={sp.id}
                            type="button"
                            className="apm-minion-tile is-timewarp"
                            disabled={apmStartSpells.length >= 10}
                            onClick={() => addApmSpell(sp.id)}
                            title={`${sp.name}（${twLabel}法术）\n${sp.text}`}
                          >
                            <div className="apm-minion-tile-art">
                              <CardArt cardId={sp.id} name={sp.name} tribe="NAGA" />
                              <span className="apm-slot-tier">{twLabel === '小时空' ? '小法' : '大法'}</span>
                            </div>
                            <div className="apm-minion-tile-name">{sp.name}</div>
                          </button>
                        );
                      })
                    : (apmPoolTab === 'NORMAL' ? apmAvailableNormalMinions : apmAvailableTimewarpMinions).map((m) => {
                        const isTw = apmPoolTab === 'TIMEWARP';
                        const twLabel = isTw && 'timewarpTier' in m ? (m.timewarpTier === 'MINOR' ? '小时空' : '大时空') : null;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className={`apm-minion-tile ${isTw ? 'is-timewarp' : ''}`}
                            disabled={apmStartBoard.length >= 7}
                            onClick={() => addApmMinion(m.id)}
                            title={`${m.name}（${twLabel ?? `${m.techLevel}本`} ${m.attack}/${m.health}）\n${m.text}`}
                          >
                            <div className="apm-minion-tile-art">
                              <CardArt cardId={m.id} name={m.name} />
                              <span className="apm-slot-tier">{twLabel ? (twLabel === '小时空' ? '小' : '大') : `★${m.techLevel}`}</span>
                            </div>
                            <div className="apm-minion-tile-name">{m.name}</div>
                          </button>
                        );
                      })}
                </div>
              </div>
            </div>
          )}

          {!apmPracticeMode && (
            <div className="setup-group">
              <label>AI 对手强度（{maxCapMode ? '上限模式已自动强化为高阶' : '共享真实牌池'}）</label>
              <div className="pill-row">
                {(['casual', 'standard', 'high'] as const).map((diff) => (
                  <button
                    key={diff}
                    className={`pill-btn ${(maxCapMode ? diff === 'high' : aiDifficulty === diff) ? 'active' : ''}`}
                    disabled={maxCapMode}
                    onClick={() => setAiDifficulty(diff)}
                  >
                    {AI_DIFFICULTY_LABELS_ZH[diff]}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="setup-group">
            <label>辅助工具模式</label>
            <div className="pill-row">
              <button className={`pill-btn ${trainingMode ? 'active' : ''}`} onClick={() => setTrainingMode(true)}>
                训练辅助（记牌/悔棋/胜率）
              </button>
              <button className={`pill-btn ${!trainingMode ? 'active' : ''}`} onClick={() => setTrainingMode(false)}>
                纯真模拟
              </button>
            </div>
          </div>

          <div className="setup-group">
            <label>招揽回合倒计时{apmPracticeMode ? '（倒转模式最低 100 秒）' : ''}</label>
            <div className="pill-row">
              {(apmPracticeMode
                ? ([
                    [null, '无限'],
                    [100, '100 秒'],
                    [120, '120 秒'],
                    [150, '150 秒'],
                    [180, '180 秒'],
                  ] as const)
                : ([
                    [null, '无限'],
                    [60, '60 秒'],
                    [90, '90 秒'],
                    [120, '120 秒'],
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
            <label>可选随机种子（复盘同局发牌）</label>
            <input
              type="text"
              placeholder="留空则每次随机"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end', alignItems: 'center' }}>
          {hasAutosave && (
            <button style={{ padding: '10px 22px', fontSize: 14, borderRadius: 999 }} onClick={onResume}>
              ▶ 继续上次对局
            </button>
          )}
          <button
            className="btn-primary"
            style={{ padding: '11px 34px', fontSize: 16, borderRadius: 999 }}
            disabled={tribeMode === 'manual' && selectedTribes.length !== 5}
            onClick={handleStart}
          >
            开始对局
          </button>
        </div>
      </div>
    </div>
  );
};
