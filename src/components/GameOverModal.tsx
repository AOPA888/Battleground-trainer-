import React from 'react';
import type { ActiveCatalog, GameState } from '../engine/types';
import { HeroPlaque } from './HeroPlaque';
import { MinionToken } from './MinionToken';

interface GameOverModalProps {
  state: GameState;
  catalog: ActiveCatalog;
  onNewMatch: () => void;
  onBackToSetup: () => void;
  onContinueApm?: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  state,
  catalog,
  onNewMatch,
  onBackToSetup,
  onContinueApm,
}) => {
  const human = state.players.find((p) => p.isHuman)!;
  const hero = catalog.heroById[human.heroId];
  const placement = human.placement ?? (state.config.apmPracticeMode ? 2 : 8);
  const isApmWin = !!state.config.apmPracticeMode && placement === 1;
  const opp = state.config.apmPracticeMode ? state.players.find((p) => !p.isHuman) : null;

  return (
    <div className="modal-backdrop hs-gameover-backdrop">
      <div className="modal-box hs-gameover-box" style={{ maxWidth: 820, textAlign: 'center' }}>
        <div
          className="hs-gameover-title"
          style={{
            fontSize: 34,
            fontWeight: 900,
            color: placement === 1 ? '#fde047' : placement <= 4 ? '#4ade80' : '#fca5a5',
            textShadow: '0 3px 12px #000',
            marginBottom: 8,
          }}
        >
          {isApmWin
            ? '🏆 倒转试炼胜利 · 击败 60 血强敌！'
            : placement === 1
              ? '👑 第 1 名 · 荣耀吃鸡！'
              : state.config.apmPracticeMode
                ? '⚔ 倒转试炼惜败 · 再接再厉'
                : placement <= 4
                  ? `🏅 第 ${placement} 名 · 前四晋级`
                  : `⚔ 第 ${placement} 名 · 再接再厉`}
        </div>

        <div className="hs-gameover-hero" style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
          <HeroPlaque cardId={human.heroId} name={hero?.name ?? '英雄'} health={human.health} armor={human.armor} tier={human.tavernTier} size="lg" />
        </div>

        <div className="hs-gameover-meta" style={{ fontSize: 13, color: '#c9b591', marginBottom: 18 }}>
          存活至第 {state.turn} 回合 · 达成三连 {human.triplesCount} 次
          {opp ? ` · 本轮对手：${opp.name}` : ''}
        </div>

        <div className="hs-gameover-board" style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 22, minHeight: 112, alignItems: 'center' }}>
          {human.board.length === 0 ? (
            <span style={{ color: '#94a3b8' }}>空场</span>
          ) : (
            human.board.map((m) => (
              <MinionToken key={m.uid} minion={m} player={human} board={human.board} catalog={catalog} size="small" />
            ))
          )}
        </div>

        <div className="hs-gameover-actions" style={{ display: 'flex', justifyContent: 'center', gap: 14, flexWrap: 'wrap' }}>
          <button style={{ borderRadius: 999, padding: '8px 22px' }} onClick={onBackToSetup}>
            返回菜单
          </button>
          <button style={{ borderRadius: 999, padding: '8px 22px' }} onClick={onNewMatch}>
            再来一局
          </button>
          {isApmWin && onContinueApm && (
            <button
              className="btn-primary"
              style={{ borderRadius: 999, padding: '9px 28px', fontSize: 14 }}
              onClick={onContinueApm}
            >
              ⚡ 继续玩（对手切换为 ∞ 无限血继续互拼）
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
