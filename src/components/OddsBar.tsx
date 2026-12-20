import React from 'react';
import type { OddsSimulationResult } from '../engine/types';

interface OddsBarProps {
  odds: OddsSimulationResult | null;
  loading?: boolean;
}

export const OddsBar: React.FC<OddsBarProps> = ({ odds, loading }) => {
  if (loading) {
    return (
      <div className="odds-bar-wrap">
        <div style={{ fontSize: 11, color: '#c2b293', textAlign: 'center' }}>正在后台模拟战斗胜率（Monte Carlo）...</div>
      </div>
    );
  }
  if (!odds) return null;

  return (
    <div className="odds-bar-wrap">
      <div className="odds-bar">
        {odds.winPct >= 1 && (
          <div className="odds-win" style={{ width: `${odds.winPct}%` }}>
            {odds.winPct >= 12 ? `胜 ${odds.winPct.toFixed(1)}%` : ''}
          </div>
        )}
        {odds.tiePct >= 1 && (
          <div className="odds-tie" style={{ width: `${odds.tiePct}%` }}>
            {odds.tiePct >= 12 ? `平 ${odds.tiePct.toFixed(1)}%` : ''}
          </div>
        )}
        {odds.lossPct >= 1 && (
          <div className="odds-loss" style={{ width: `${odds.lossPct}%` }}>
            {odds.lossPct >= 12 ? `负 ${odds.lossPct.toFixed(1)}%` : ''}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '2px 8px', fontSize: 10.5, color: '#c2b293', lineHeight: 1.35 }}>
        <span style={{ color: '#86efac' }}>胜 {odds.winPct.toFixed(1)}%（斩 {odds.lethalWinPct.toFixed(1)}% · 均入 {odds.avgDamageDealt.toFixed(1)}）</span>
        <span>平 {odds.tiePct.toFixed(1)}%</span>
        <span style={{ color: '#fca5a5' }}>负 {odds.lossPct.toFixed(1)}%（被斩 {odds.lethalLossPct.toFixed(1)}% · 均掉 {odds.avgDamageTaken.toFixed(1)}）</span>
        <span style={{ color: '#94a3b8' }}>{odds.simulations}次 / {odds.elapsedMs}ms</span>
      </div>
    </div>
  );
};
