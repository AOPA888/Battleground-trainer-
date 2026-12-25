import React from 'react';
import type { ActiveCatalog, GameState } from '../engine/types';
import { locHeroName, useLanguage } from '../i18n';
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
  const { lang, t } = useLanguage();
  const human = state.players.find((p) => p.isHuman)!;
  const hero = catalog.heroById[human.heroId];
  const heroDisplayName = locHeroName(human.heroId, hero?.name ?? t('英雄', 'Hero'), lang);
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
            ? t('🏆 倒转试炼胜利 · 击败 60 血强敌！', '🏆 APM Trial Victory — Defeated the 60 HP Boss!')
            : placement === 1
              ? t('👑 第 1 名 · 荣耀吃鸡！', '👑 1st Place — Crown Victory!')
              : state.config.apmPracticeMode
                ? t('⚔ 倒转试炼惜败 · 再接再厉', '⚔ APM Trial Defeat — Try Again!')
                : placement <= 4
                  ? t(`🏅 第 ${placement} 名 · 前四晋级`, `🏅 #${placement} Place — Top 4 Finish`)
                  : t(`⚔ 第 ${placement} 名 · 再接再厉`, `⚔ #${placement} Place — Better Luck Next Time`)}
        </div>

        <div className="hs-gameover-hero" style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
          <HeroPlaque cardId={human.heroId} name={heroDisplayName} health={human.health} armor={human.armor} tier={human.tavernTier} size="lg" />
        </div>

        <div className="hs-gameover-meta" style={{ fontSize: 13, color: '#c9b591', marginBottom: 18 }}>
          {t(
            `存活至第 ${state.turn} 回合 · 达成三连 ${human.triplesCount} 次`,
            `Survived to Turn ${state.turn} · ${human.triplesCount} Triple(s)`,
          )}
          {opp ? t(` · 本轮对手：${opp.name}`, ` · Opponent: ${opp.name}`) : ''}
        </div>

        <div className="hs-gameover-board" style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 22, minHeight: 112, alignItems: 'center' }}>
          {human.board.length === 0 ? (
            <span style={{ color: '#94a3b8' }}>{t('空场', 'Empty Board')}</span>
          ) : (
            human.board.map((m) => (
              <MinionToken key={m.uid} minion={m} player={human} board={human.board} catalog={catalog} size="small" />
            ))
          )}
        </div>

        <div className="hs-gameover-actions" style={{ display: 'flex', justifyContent: 'center', gap: 14, flexWrap: 'wrap' }}>
          <button style={{ borderRadius: 999, padding: '8px 22px' }} onClick={onBackToSetup}>
            {t('返回菜单', 'Main Menu')}
          </button>
          <button style={{ borderRadius: 999, padding: '8px 22px' }} onClick={onNewMatch}>
            {t('再来一局', 'Play Again')}
          </button>
          {isApmWin && onContinueApm && (
            <button
              className="btn-primary"
              style={{ borderRadius: 999, padding: '9px 28px', fontSize: 14 }}
              onClick={onContinueApm}
            >
              {t('⚡ 继续玩（对手切换为 ∞ 无限血继续互拼）', '⚡ Keep Playing (Opponent becomes ∞ HP)')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
