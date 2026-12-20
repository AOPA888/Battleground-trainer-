import React, { useMemo, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { getPoolTrackerSnapshot } from '../engine/pool';
import { exportSnapshotJson, parseSnapshotJson } from '../engine/sandbox';
import type {
  ActiveCatalog,
  GameState,
  MatchHistoryEntry,
  OddsSimulationResult,
  SavedSnapshot,
} from '../engine/types';
import { OddsBar } from './OddsBar';

export type DrawerTab = 'controls' | 'pool' | 'log' | 'sandbox' | 'history';

interface TrainingDrawerProps {
  state: GameState;
  catalog: ActiveCatalog;
  tab: DrawerTab;
  onTabChange: (t: DrawerTab) => void;
  canUndo: boolean;
  undoDepth: number;
  timerPaused: boolean;
  timerRemaining: number | null;
  snapshots: SavedSnapshot[];
  history: MatchHistoryEntry[];
  activeCombatEventIdx: number;
  nextOdds: OddsSimulationResult | null;
  nextOddsLoading: boolean;
  onUndo: () => void;
  onToggleKeepSeedOnUndo: () => void;
  onToggleTrainingMode: () => void;
  onSetTimerSeconds: (sec: number | null) => void;
  onToggleTimerPause: () => void;
  onSaveSnapshot: (name: string) => void;
  onLoadSnapshot: (snap: SavedSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
  onImportSnapshot: (snap: SavedSnapshot) => void;
  onRunNextOdds: () => void;
  onSandboxSetStats: (updates: { gold?: number; maxGold?: number; health?: number; armor?: number; tavernTier?: number }) => void;
  onSandboxSpawnMinion: (cardId: string, dest: 'hand' | 'board' | 'shop', golden: boolean) => void;
  onSandboxSpawnSpell: (cardId: string, dest: 'hand' | 'shop') => void;
  onSandboxClearBoard: (target: 'human' | 'opponent') => void;
  onSandboxOpenTimewarp?: (tier: 'MINOR' | 'MAJOR') => void;
  onToast: (msg: string) => void;
  onClose?: () => void;
}

export const TrainingDrawer: React.FC<TrainingDrawerProps> = ({
  state,
  catalog,
  tab,
  onTabChange,
  canUndo,
  undoDepth,
  timerPaused,
  timerRemaining,
  snapshots,
  history,
  activeCombatEventIdx,
  nextOdds,
  nextOddsLoading,
  onUndo,
  onToggleKeepSeedOnUndo,
  onToggleTrainingMode,
  onSetTimerSeconds,
  onToggleTimerPause,
  onSaveSnapshot,
  onLoadSnapshot,
  onDeleteSnapshot,
  onImportSnapshot,
  onRunNextOdds,
  onSandboxSetStats,
  onSandboxSpawnMinion,
  onSandboxSpawnSpell,
  onSandboxClearBoard,
  onSandboxOpenTimewarp,
  onToast,
  onClose,
}) => {
  const [poolTier, setPoolTier] = useState<number>(0);
  const [poolTribe, setPoolTribe] = useState<string>('ALL_FILTER');
  const [snapName, setSnapName] = useState<string>('');
  const [sandboxUnlocked, setSandboxUnlocked] = useState<boolean>(false);
  const [sbSearch, setSbSearch] = useState<string>('');
  const [sbGolden, setSbGolden] = useState<boolean>(false);
  const [sbDest, setSbDest] = useState<'hand' | 'board' | 'shop'>('hand');
  const [sbType, setSbType] = useState<'minion' | 'spell'>('minion');

  const human = state.players.find((p) => p.isHuman)!;
  const poolRows = useMemo(() => {
    return getPoolTrackerSnapshot(state, catalog).filter((r) => {
      if (r.max <= 0) return false;
      if (poolTier > 0 && r.techLevel !== poolTier) return false;
      if (poolTribe === 'NEUTRAL') return r.races.length === 0;
      if (poolTribe !== 'ALL_FILTER') return r.races.includes(poolTribe);
      return true;
    });
  }, [state, catalog, poolTier, poolTribe]);

  const sbResults = useMemo(() => {
    const q = sbSearch.trim().toLowerCase();
    if (sbType === 'minion') {
      const allMinions = [
        ...catalog.minions,
        ...catalog.tier7Minions,
        ...catalog.timewarpedMinor.filter((c) => c.kind === 'MINION'),
        ...catalog.timewarpedMajor.filter((c) => c.kind === 'MINION'),
      ];
      return allMinions
        .filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
        .slice(0, 40);
    }
    const allSpells = [
      ...catalog.tavernSpells,
      ...catalog.timewarpedMinor.filter((c) => c.kind !== 'MINION'),
      ...catalog.timewarpedMajor.filter((c) => c.kind !== 'MINION'),
    ];
    return allSpells
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      .slice(0, 40);
  }, [catalog, sbSearch, sbType]);

  const historyStats = useMemo(() => {
    const total = history.length;
    if (total === 0) return { total: 0, win1: 0, top4: 0, avg: 0 };
    const win1 = history.filter((h) => h.placement === 1).length;
    const top4 = history.filter((h) => h.placement <= 4).length;
    const avg = history.reduce((s, h) => s + h.placement, 0) / total;
    return { total, win1, top4, avg };
  }, [history]);

  const handleExport = (snap: SavedSnapshot) => {
    const text = exportSnapshotJson(snap);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snap.name || 'bg-snapshot'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseSnapshotJson(String(reader.result ?? ''));
      if (!parsed.ok) {
        onToast(parsed.error);
      } else {
        onImportSnapshot(parsed.snapshot);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <aside className="training-drawer">
      <div className="drawer-header-bar">
        <span>🛠 训练辅助插件</span>
        {onClose && (
          <button className="btn-sm" style={{ padding: '1px 7px', borderRadius: 999 }} onClick={onClose}>
            ✕
          </button>
        )}
      </div>
      <div className="drawer-tabs">
        {([
          ['controls', '训练控制'],
          ['pool', '牌池'],
          ['log', '日志'],
          ['sandbox', '沙盒'],
          ['history', '战绩'],
        ] as Array<[DrawerTab, string]>).map(([id, lbl]) => (
          <button
            key={id}
            className={`drawer-tab ${tab === id ? 'active' : ''}`}
            onClick={() => onTabChange(id)}
          >
            {lbl}
          </button>
        ))}
      </div>

      <div className="drawer-body">
        {tab === 'controls' && (
          <>
            <div className="panel-section">
              <div className="panel-section-title">模式与计时</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>训练辅助模式</span>
                <button className={`btn-sm ${state.config.trainingMode ? 'btn-primary' : ''}`} onClick={onToggleTrainingMode}>
                  {state.config.trainingMode ? '已开启' : '纯真模拟'}
                </button>
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {([
                  [null, '无限'],
                  [60, '60s'],
                  [90, '90s'],
                  [120, '120s'],
                ] as const).map(([v, lbl]) => (
                  <button
                    key={String(v)}
                    className={`btn-sm ${state.config.turnTimerSeconds === v ? 'btn-primary' : ''}`}
                    onClick={() => onSetTimerSeconds(v)}
                  >
                    {lbl}
                  </button>
                ))}
                {state.config.turnTimerSeconds !== null && (
                  <button className="btn-sm" onClick={onToggleTimerPause}>
                    {timerPaused ? '继续' : '暂停'}
                  </button>
                )}
              </div>
              {timerRemaining !== null && (
                <div style={{ fontSize: 11, color: timerRemaining <= 15 ? '#fca5a5' : '#fde68a' }}>
                  当前剩余思考时间：{timerRemaining} 秒
                </div>
              )}
            </div>

            <div className="panel-section">
              <div className="panel-section-title">悔棋（招揽阶段）</div>
              <button
                className="btn-primary"
                disabled={!canUndo || state.phase !== 'RECRUIT' || !state.config.trainingMode}
                onClick={onUndo}
              >
                ↶ 单步撤销（可回退 {undoDepth} 步）
              </button>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#c2b293', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={state.config.keepSeedOnUndo}
                  onChange={onToggleKeepSeedOnUndo}
                />
                撤销后保留原随机种子（复盘同结果）
              </label>
            </div>

            <div className="panel-section">
              <div className="panel-section-title">下场战斗胜率预测</div>
              <button
                className="btn-sm btn-primary"
                disabled={!state.config.trainingMode || state.phase !== 'RECRUIT'}
                onClick={onRunNextOdds}
              >
                计算胜率（500次 Monte Carlo）
              </button>
              <OddsBar odds={nextOdds} loading={nextOddsLoading} />
            </div>

            <div className="panel-section">
              <div className="panel-section-title">残局快照（收藏 / 导入导出）</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  style={{ flex: 1 }}
                  placeholder={`T${state.turn} 关键残局`}
                  value={snapName}
                  onChange={(e) => setSnapName(e.target.value)}
                />
                <button
                  className="btn-sm btn-primary"
                  onClick={() => {
                    onSaveSnapshot(snapName.trim() || `T${state.turn} 残局快照`);
                    setSnapName('');
                  }}
                >
                  保存
                </button>
              </div>
              <label style={{ display: 'inline-block', fontSize: 11, color: '#93c5fd', cursor: 'pointer' }}>
                📂 导入快照 .json 文件
                <input type="file" accept=".json,application/json" onChange={handleImportFile} style={{ display: 'none' }} />
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                {snapshots.length === 0 ? (
                  <div style={{ fontSize: 11, color: '#8c7c63' }}>暂无保存的快照</div>
                ) : (
                  snapshots.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        background: 'rgba(0,0,0,0.28)',
                        padding: '5px 7px',
                        borderRadius: 6,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 11 }}>
                        {s.name} · T{s.turn} ({s.heroName})
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="btn-sm" onClick={() => onLoadSnapshot(s)}>读取</button>
                        <button className="btn-sm" onClick={() => handleExport(s)}>导出</button>
                        <button className="btn-sm btn-danger" onClick={() => onDeleteSnapshot(s.id)}>删</button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'pool' && (
          <>
            <div className="panel-section">
              <div className="panel-section-title">公共随从牌池追踪</div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button className={`btn-sm ${poolTier === 0 ? 'btn-primary' : ''}`} onClick={() => setPoolTier(0)}>全部星</button>
                {[1, 2, 3, 4, 5, 6].map((t) => (
                  <button key={t} className={`btn-sm ${poolTier === t ? 'btn-primary' : ''}`} onClick={() => setPoolTier(t)}>
                    {t}★
                  </button>
                ))}
              </div>
              <select value={poolTribe} onChange={(e) => setPoolTribe(e.target.value)}>
                <option value="ALL_FILTER">全部种族</option>
                {state.config.activeTribes.map((tr) => (
                  <option key={tr} value={tr}>{TRIBE_LABELS_ZH[tr] ?? tr}</option>
                ))}
                <option value="NEUTRAL">中立</option>
              </select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {poolRows.map((r) => {
                const pct = r.max > 0 ? (r.remaining / r.max) * 100 : 0;
                return (
                  <div key={r.cardId} className="pool-row">
                    <span style={{ color: '#e7be6a', fontWeight: 700, width: 20 }}>★{r.techLevel}</span>
                    <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 11 }}>
                      {r.name}
                    </span>
                    <div className="pool-bar-track">
                      <div className="pool-bar-fill" style={{ width: `${pct}%`, background: r.remaining <= 2 ? '#ef4444' : undefined }} />
                    </div>
                    <span style={{ fontSize: 10, width: 34, textAlign: 'right', color: r.remaining <= 2 ? '#fca5a5' : '#cbd5e1' }}>
                      {r.remaining}/{r.max}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === 'log' && (
          <>
            <div className="panel-section">
              <div className="panel-section-title">最近战斗逐事件日志</div>
              {state.lastHumanCombat ? (
                <div className="combat-log-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
                  {state.lastHumanCombat.events.map((ev, i) => (
                    <div
                      key={i}
                      className={`combat-log-item ${state.phase === 'COMBAT' && i === activeCombatEventIdx ? 'active' : ''}`}
                    >
                      {ev.textZh}
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 11, color: '#8c7c63' }}>尚未进行战斗</div>
              )}
            </div>
            <div className="panel-section">
              <div className="panel-section-title">招揽操作记录</div>
              <div className="combat-log-list" style={{ maxHeight: 180, overflowY: 'auto' }}>
                {state.recruitLog.slice(-25).reverse().map((line, i) => (
                  <div key={i} className="combat-log-item">{line}</div>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === 'sandbox' && (
          <div className="panel-section">
            <div className="panel-section-title">自由沙盒模式</div>
            {!state.config.trainingMode ? (
              <div style={{ fontSize: 11, color: '#fca5a5' }}>请先在“训练控制”中开启训练辅助模式。</div>
            ) : (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sandboxUnlocked} onChange={(e) => setSandboxUnlocked(e.target.checked)} />
                  <b>启用自由修改（防误触开关）</b>
                </label>
                {sandboxUnlocked && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      <button className="btn-sm" onClick={() => onSandboxSetStats({ gold: human.gold + 10 })}>+10 铸币</button>
                      <button className="btn-sm" onClick={() => onSandboxSetStats({ maxGold: Math.min(20, human.maxGold + 2), gold: human.gold + 2 })}>上限 +2</button>
                      <button className="btn-sm" onClick={() => onSandboxSetStats({ tavernTier: Math.min(6, human.tavernTier + 1) })}>升 1 本</button>
                      <button className="btn-sm" onClick={() => onSandboxSetStats({ health: 30, armor: 15 })}>回满 30+15</button>
                      <button className="btn-sm btn-danger" onClick={() => onSandboxClearBoard('human')}>清空我方</button>
                      <button className="btn-sm btn-danger" onClick={() => onSandboxClearBoard('opponent')}>清空对手</button>
                      {onSandboxOpenTimewarp && (
                        <>
                          <button className="btn-sm btn-primary" onClick={() => onSandboxOpenTimewarp('MINOR')}>⏳ 打开小时空</button>
                          <button className="btn-sm btn-primary" onClick={() => onSandboxOpenTimewarp('MAJOR')}>⏳ 打开大时空</button>
                        </>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button className={`btn-sm ${sbType === 'minion' ? 'btn-primary' : ''}`} onClick={() => setSbType('minion')}>随从</button>
                      <button className={`btn-sm ${sbType === 'spell' ? 'btn-primary' : ''}`} onClick={() => setSbType('spell')}>法术</button>
                      <select value={sbDest} onChange={(e) => setSbDest(e.target.value as 'hand' | 'board' | 'shop')} style={{ flex: 1 }}>
                        <option value="hand">添加到手牌</option>
                        {sbType === 'minion' && <option value="board">添加到场面</option>}
                        <option value="shop">添加到酒馆</option>
                      </select>
                    </div>
                    {sbType === 'minion' && (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
                        <input type="checkbox" checked={sbGolden} onChange={(e) => setSbGolden(e.target.checked)} />
                        生成金色随从
                      </label>
                    )}
                    <input
                      placeholder="搜索卡名或ID..."
                      value={sbSearch}
                      onChange={(e) => setSbSearch(e.target.value)}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 240, overflowY: 'auto' }}>
                      {sbResults.map((c) => (
                        <button
                          key={c.id}
                          className="btn-sm"
                          style={{ textAlign: 'left', display: 'flex', justifyContent: 'space-between' }}
                          onClick={() => {
                            if (sbType === 'minion') onSandboxSpawnMinion(c.id, sbDest, sbGolden);
                            else onSandboxSpawnSpell(c.id, sbDest === 'board' ? 'hand' : sbDest);
                          }}
                        >
                          <span>★{c.techLevel} {c.name}</span>
                          <span style={{ color: '#94a3b8' }}>+</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'history' && (
          <>
            <div className="panel-section">
              <div className="panel-section-title">个人训练战绩总览</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 12 }}>
                <div>总对局数：<b>{historyStats.total}</b></div>
                <div>平均名次：<b>{historyStats.total ? historyStats.avg.toFixed(2) : '-'}</b></div>
                <div style={{ color: '#fde047' }}>吃鸡率：<b>{historyStats.total ? `${((historyStats.win1 / historyStats.total) * 100).toFixed(1)}%` : '-'}</b></div>
                <div style={{ color: '#4ade80' }}>前四率：<b>{historyStats.total ? `${((historyStats.top4 / historyStats.total) * 100).toFixed(1)}%` : '-'}</b></div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {history.length === 0 ? (
                <div style={{ fontSize: 11, color: '#8c7c63' }}>完成首场对局后将自动记录战绩</div>
              ) : (
                history.slice(0, 20).map((h) => (
                  <div key={h.id} className="panel-section" style={{ padding: 7, gap: 3 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                      <span style={{ color: h.placement === 1 ? '#fde047' : h.placement <= 4 ? '#4ade80' : '#fca5a5' }}>
                        第 {h.placement} 名 · {h.heroName}
                      </span>
                      <span style={{ fontSize: 10, color: '#94a3b8' }}>T{h.turn}</span>
                    </div>
                    <div style={{ fontSize: 10, color: '#c2b293' }}>
                      {h.finalBoard.map((m) => `${m.isGolden ? '✦' : ''}${m.name}(${m.attack}/${m.health})`).join(' · ')}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
