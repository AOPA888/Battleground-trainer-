import React, { useEffect, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { computeEffectiveStats, getMinionName, getMinionRaces, getMinionTechLevel } from '../engine/enchantments';
import type { ActiveCatalog, BoardSnapshotSummary, GameState, Keyword, PlayerState } from '../engine/types';
import { locCardName, locHeroName, locKeyword, locTribe, useLanguage } from '../i18n';
import { CardArt } from './CardArt';

interface LobbySidebarProps {
  state: GameState;
  catalog: ActiveCatalog;
  nextOpponentId: string | null;
}

const KW_PIP: Partial<Record<Keyword, { icon: string; cls: string; title: string }>> = {
  TAUNT: { icon: '🛡', cls: 'kw-taunt', title: '嘲讽' },
  DIVINE_SHIELD: { icon: '✦', cls: 'kw-ds', title: '圣盾' },
  VENOMOUS: { icon: '☠', cls: 'kw-venom', title: '烈毒' },
  POISONOUS: { icon: '☠', cls: 'kw-venom', title: '剧毒' },
  REBORN: { icon: '⟳', cls: 'kw-reborn', title: '复生' },
  WINDFURY: { icon: '⚡', cls: 'kw-wf', title: '风怒' },
  STEALTH: { icon: '◈', cls: 'kw-stealth', title: '潜行' },
};

function getVisibleBoardForPlayer(state: GameState, p: PlayerState, catalog: ActiveCatalog): BoardSnapshotSummary | null {
  if (p.isHuman) {
    return {
      turn: state.turn,
      primaryTribe: p.lastKnownBoard?.primaryTribe ?? null,
      tribeCounts: p.lastKnownBoard?.tribeCounts ?? {},
      minions: p.board.map((m) => {
        const s = computeEffectiveStats(m, p, p.board, false, catalog);
        return {
          cardId: m.cardId,
          name: getMinionName(m, catalog),
          isGolden: m.isGolden,
          attack: s.attack,
          health: s.health,
          keywords: [...s.keywords],
          techLevel: getMinionTechLevel(m, catalog),
          races: [...getMinionRaces(m, catalog)],
        };
      }),
    };
  }
  // Only reveal opponent board after human has directly fought them
  return p.scoutedByHumanBoard ?? null;
}

export const LobbySidebar: React.FC<LobbySidebarProps> = ({ state, catalog, nextOpponentId }) => {
  const { lang, t } = useLanguage();
  const [hovered, setHovered] = useState<{ playerId: string; y: number } | null>(null);

  // Immediately dismiss floating scout popup on pointer release or window blur ("手松就关闭")
  useEffect(() => {
    if (!hovered) return;
    const dismiss = () => setHovered(null);
    window.addEventListener('pointerup', dismiss);
    window.addEventListener('pointercancel', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerup', dismiss);
      window.removeEventListener('pointercancel', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [hovered]);

  const sorted = state.players.slice().sort((a, b) => {
    if ((a.eliminatedTurn !== null) !== (b.eliminatedTurn !== null)) {
      return a.eliminatedTurn !== null ? 1 : -1;
    }
    if (a.eliminatedTurn !== null && b.eliminatedTurn !== null) {
      return (a.placement ?? 8) - (b.placement ?? 8);
    }
    return (b.health + b.armor) - (a.health + a.armor);
  });

  const hoveredPlayer = hovered ? state.players.find((p) => p.id === hovered.playerId) ?? null : null;
  const visibleBoard = hoveredPlayer ? getVisibleBoardForPlayer(state, hoveredPlayer, catalog) : null;

  return (
    <aside
      className="hs-lobby-strip"
      aria-label={t('大厅8人排行', 'Lobby Leaderboard')}
      onMouseLeave={() => setHovered(null)}
    >
      {sorted.map((p) => {
        const hero = catalog.heroById[p.heroId];
        const isNext = p.id === nextOpponentId && p.eliminatedTurn === null;
        const hpPct = Math.max(0, Math.min(100, (p.health / Math.max(1, p.maxHealth)) * 100));
        return (
          <div
            key={p.id}
            className={`hs-lobby-slot ${p.isHuman ? 'is-human' : ''} ${isNext ? 'is-next-opp' : ''} ${p.eliminatedTurn !== null ? 'is-dead' : ''}`}
            onMouseEnter={(e) => setHovered({ playerId: p.id, y: e.currentTarget.getBoundingClientRect().top })}
            onMouseLeave={() => setHovered(null)}
            onPointerDown={(e) => setHovered({ playerId: p.id, y: e.currentTarget.getBoundingClientRect().top })}
            onPointerUp={() => setHovered(null)}
            onPointerCancel={() => setHovered(null)}
            onPointerLeave={() => setHovered(null)}
          >
            <div className="hs-lobby-arch">
              <CardArt cardId={p.heroId} name={hero?.name ?? p.name} />
              {p.eliminatedTurn === null ? (
                <div className="hs-lobby-hp-bar">
                  <div className={`hs-lobby-hp-fill ${hpPct <= 35 ? 'low' : ''}`} style={{ width: `${hpPct}%` }} />
                </div>
              ) : (
                <div className="hs-lobby-dead-rank">#{p.placement}</div>
              )}
            </div>

            {p.eliminatedTurn === null && (
              <>
                <div className="hs-lobby-tier-pip">★{p.tavernTier}</div>
                {p.armor > 0 && <div className="hs-lobby-armor-pip">{p.armor}</div>}
                <div className="hs-lobby-hp-pip">{p.infiniteHealth || p.health >= 9999 ? '∞' : p.health}</div>
                {isNext && <div className="hs-lobby-swords" title={t('下一场对手', 'Next Opponent')}>⚔</div>}
              </>
            )}
          </div>
        );
      })}

      {hovered && hoveredPlayer && (
        <div
          className="hs-scout-scroll"
          style={{
            top: Math.min(typeof window !== 'undefined' ? window.innerHeight - 250 : 460, Math.max(46, hovered.y)),
          }}
        >
          <div className="hs-scout-header">
            <div className="hs-scout-hero-thumb">
              <CardArt cardId={hoveredPlayer.heroId} name={locHeroName(hoveredPlayer.heroId, catalog.heroById[hoveredPlayer.heroId]?.name ?? hoveredPlayer.name, lang)} />
            </div>
            <div className="hs-scout-hero-meta">
              <div className="hs-scout-hero-name">
                {locHeroName(hoveredPlayer.heroId, catalog.heroById[hoveredPlayer.heroId]?.name ?? hoveredPlayer.name, lang)}
                {hoveredPlayer.isHuman ? t('（你）', ' (You)') : ''}
              </div>
              <div className="hs-scout-hero-stats">
                ❤ {hoveredPlayer.infiniteHealth || hoveredPlayer.health >= 9999 ? '∞' : hoveredPlayer.health} · 🛡 {hoveredPlayer.armor} · ★{hoveredPlayer.tavernTier} · {t('三连', 'Triples')} {hoveredPlayer.triplesCount}
                {hoveredPlayer.winStreak > 1 ? t(` · 🔥${hoveredPlayer.winStreak}连胜`, ` · 🔥${hoveredPlayer.winStreak} Win Streak`) : ''}
              </div>
            </div>
          </div>

          {visibleBoard ? (
            <div className="hs-scout-board-wrap">
              <div className="hs-scout-board-caption">
                {hoveredPlayer.isHuman ? t('当前己方阵容', 'Your Current Warband') : t(`第 ${visibleBoard.turn} 回合交手侦查`, `Scouted Turn ${visibleBoard.turn}`)}
                {visibleBoard.primaryTribe
                  ? ` · ${t('主力', 'Main')} ${locTribe(visibleBoard.primaryTribe, lang, TRIBE_LABELS_ZH)}`
                  : ''}
              </div>
              {visibleBoard.minions.length === 0 ? (
                <div className="hs-scout-empty">{t('空场', 'Empty Board')}</div>
              ) : (
                <div className="hs-scout-board-grid">
                  {visibleBoard.minions.map((m, i) => {
                    const pips = m.keywords
                      .map((kw) => ({ kw, pip: KW_PIP[kw] }))
                      .filter((x): x is { kw: Keyword; pip: NonNullable<typeof KW_PIP[Keyword]> } => !!x.pip)
                      .slice(0, 3);
                    const mName = locCardName(m.cardId, m.name, lang);
                    return (
                      <div key={i} className={`hs-scout-minion ${m.isGolden ? 'is-golden' : ''}`}>
                        <div className="hs-scout-minion-art">
                          <CardArt cardId={m.cardId} name={mName} />
                          {m.isGolden && <span className="hs-scout-gold-star">✦</span>}
                          {pips.length > 0 && (
                            <div className="hs-scout-kw-row">
                              {pips.map(({ kw, pip }, pi) => (
                                <span key={pi} className={`hs-scout-kw ${pip.cls}`} title={locKeyword(kw, lang)}>
                                  {pip.icon}
                                </span>
                              ))}
                            </div>
                          )}
                          <span className="hs-scout-stat hs-scout-atk">{m.attack}</span>
                          <span className="hs-scout-stat hs-scout-hp">{m.health}</span>
                        </div>
                        <div className="hs-scout-minion-name">{mName}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="hs-scout-unknown">
              <span className="hs-scout-unknown-icon">?</span>
              <span>{t('尚未交手 · 未知阵容', 'Not fought yet · Unknown warband')}</span>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
