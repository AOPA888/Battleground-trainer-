import React from 'react';
import type { OddsSimulationResult } from '../engine/types';
import { useLanguage } from '../i18n';

interface OddsBarProps {
  odds: OddsSimulationResult | null;
  loading?: boolean;
}

export const OddsBar: React.FC<OddsBarProps> = ({ odds, loading }) => {
  const { t } = useLanguage();
  if (loading) {
    return (
      <div className="odds-bar-wrap">
        <div style={{ fontSize: 11, color: '#c2b293', textAlign: 'center' }}>
          {t('正在后台模拟战斗胜率（Monte Carlo）...', 'Simulating combat odds (Monte Carlo)...')}
        </div>
      </div>
    );
  }
  if (!odds) return null;

  return (
    <div className="odds-bar-wrap">
      <div className="odds-bar">
        {odds.winPct >= 1 && (
          <div className="odds-win" style={{ width: `${odds.winPct}%` }}>
            {odds.winPct >= 12 ? `${t('胜', 'W')} ${odds.winPct.toFixed(1)}%` : ''}
          </div>
        )}
        {odds.tiePct >= 1 && (
          <div className="odds-tie" style={{ width: `${odds.tiePct}%` }}>
            {odds.tiePct >= 12 ? `${t('平', 'T')} ${odds.tiePct.toFixed(1)}%` : ''}
          </div>
        )}
        {odds.lossPct >= 1 && (
          <div className="odds-loss" style={{ width: `${odds.lossPct}%` }}>
            {odds.lossPct >= 12 ? `${t('负', 'L')} ${odds.lossPct.toFixed(1)}%` : ''}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '2px 8px', fontSize: 10.5, color: '#c2b293', lineHeight: 1.35 }}>
        <span style={{ color: '#86efac' }}>
          {t(
            `胜 ${odds.winPct.toFixed(1)}%（斩 ${odds.lethalWinPct.toFixed(1)}% · 均入 ${odds.avgDamageDealt.toFixed(1)}）`,
            `Win ${odds.winPct.toFixed(1)}% (Lethal ${odds.lethalWinPct.toFixed(1)}% · Avg ${odds.avgDamageDealt.toFixed(1)})`,
          )}
        </span>
        <span>{t(`平 ${odds.tiePct.toFixed(1)}%`, `Tie ${odds.tiePct.toFixed(1)}%`)}</span>
        <span style={{ color: '#fca5a5' }}>
          {t(
            `负 ${odds.lossPct.toFixed(1)}%（被斩 ${odds.lethalLossPct.toFixed(1)}% · 均掉 ${odds.avgDamageTaken.toFixed(1)}）`,
            `Loss ${odds.lossPct.toFixed(1)}% (Die ${odds.lethalLossPct.toFixed(1)}% · Avg -${odds.avgDamageTaken.toFixed(1)})`,
          )}
        </span>
        <span style={{ color: '#94a3b8' }}>
          {odds.simulations}{t('次', ' sims')} / {odds.elapsedMs}ms
        </span>
      </div>
    </div>
  );
};
