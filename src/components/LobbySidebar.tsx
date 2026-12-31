import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { computeEffectiveStats, getEffectiveHeroId, getMinionName, getMinionRaces, getMinionTechLevel } from '../engine/enchantments';
import type { ActiveCatalog, BoardSnapshotSummary, GameState, Keyword, PlayerState } from '../engine/types';
import { locCardName, locHeroName, locHeroPowerName, locKeyword, locTribe, useLanguage } from '../i18n';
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

const CrossedSwordsIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path d="M4.5 19.5l5.2-5.2M14.3 9.7l4.2-4.2 1.2-1.2-1.2 1.2-4.2 4.2M19.5 19.5l-5.2-5.2M9.7 9.7L5.5 5.5 4.3 4.3" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <path d="M16.6 3.5l3.9.1-.1 3.9-5.9 5.9-3.8-3.8 5.9-6.1z" fill="#e2e8f0" stroke="#1e293b" strokeWidth="1.2" />
    <path d="M7.4 3.5l-3.9.1.1 3.9 5.9 5.9 3.8-3.8-5.9-6.1z" fill="#cbd5e1" stroke="#1e293b" strokeWidth="1.2" />
    <path d="M4.8 16.3l2.9 2.9M19.2 16.3l-2.9 2.9" stroke="#f59e0b" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);

const HitSplatBadge: React.FC<{ damage: number }> = ({ damage }) => (
  <span className="hs-combat-splat" aria-label={`-${damage}`}>
    <svg viewBox="0 0 40 40" className="hs-combat-splat-svg" aria-hidden="true">
      <polygon
        points="20,1 25,9 35,5 32,15 39,20 31,26 35,35 25,32 20,39 15,31 5,35 9,25 1,20 9,14 5,5 15,9"
        fill="#dc2626"
        stroke="#fef08a"
        strokeWidth="1.8"
      />
    </svg>
    <span className="hs-combat-splat-num">-{damage}</span>
  </span>
);

const GhostSkullBadge: React.FC = () => (
  <span className="hs-combat-ghost-badge" aria-label="Ghost">
    <svg viewBox="0 0 24 24" className="hs-combat-ghost-svg" aria-hidden="true">
      <path d="M12 2.5a7.5 7.5 0 0 0-7.5 7.5c0 2.7 1.4 4.8 2.8 5.9V19a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5v-3.1c1.4-1.1 2.8-3.2 2.8-5.9A7.5 7.5 0 0 0 12 2.5z" fill="#e2e8f0" stroke="#0f172a" strokeWidth="1.5" />
      <circle cx="9.2" cy="10.8" r="1.7" fill="#0f172a" />
      <circle cx="14.8" cy="10.8" r="1.7" fill="#0f172a" />
      <path d="M10 17.5v3M14 17.5v3" stroke="#0f172a" strokeWidth="1.4" />
    </svg>
  </span>
);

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

function getPublicCompositionLabel(
  p: PlayerState,
  catalog: ActiveCatalog,
  lang: 'zh' | 'en',
  t: (zh: string, en: string) => string,
): string | null {
  const counts: Record<string, number> = {};
  let totalMinions = 0;
  let hasSnapshot = false;

  if (p.isHuman) {
    hasSnapshot = true;
    totalMinions = p.board.length;
    for (const m of p.board) {
      for (const r of getMinionRaces(m, catalog)) {
        if (r !== 'NEUTRAL' && r !== 'ALL' && r !== 'INVALID') {
          counts[r] = (counts[r] ?? 0) + 1;
        }
      }
    }
  } else if (p.lastKnownBoard) {
    hasSnapshot = true;
    totalMinions = p.lastKnownBoard.minions.length;
    for (const [r, n] of Object.entries(p.lastKnownBoard.tribeCounts ?? {})) {
      if (r !== 'NEUTRAL' && r !== 'ALL' && r !== 'INVALID' && n > 0) {
        counts[r] = n;
      }
    }
  }

  if (!hasSnapshot) return null;
  if (totalMinions === 0) return t('无随从', 'No Minions');

  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) {
    return t(`混合随从 ${totalMinions}`, `Mixed (${totalMinions})`);
  }
  const [topTribe, topCount] = ranked[0];
  const isUniqueTop = ranked.length === 1 || ranked[1][1] < topCount;
  if (isUniqueTop && topCount >= 1) {
    return `${locTribe(topTribe, lang, TRIBE_LABELS_ZH)} ${topCount}`;
  }
  return t(`混合随从 ${totalMinions}`, `Mixed (${totalMinions})`);
}

export const LobbySidebar: React.FC<LobbySidebarProps> = ({ state, catalog, nextOpponentId }) => {
  const { lang, t } = useLanguage();
  const [hovered, setHovered] = useState<{ playerId: string; y: number } | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [measuredTop, setMeasuredTop] = useState<number>(46);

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
  const hoveredHero = hoveredPlayer ? catalog.heroById[hoveredPlayer.heroId] : undefined;
  const effHeroId = hoveredPlayer ? getEffectiveHeroId(hoveredPlayer) : '';
  const hpHero = effHeroId ? (catalog.heroById[effHeroId] ?? hoveredHero) : hoveredHero;
  const hoveredHeroName = hoveredPlayer
    ? locHeroName(hoveredPlayer.heroId, hoveredHero?.name ?? hoveredPlayer.name, lang)
    : '';
  const kerriganTier = hoveredPlayer && effHeroId === 'BG31_HERO_811' ? Number(hoveredPlayer.heroPowerCustomData?.zergTier ?? 1) : 1;
  const hoveredHeroPowerArtId = hoveredPlayer
    ? effHeroId === 'BG31_HERO_811'
      ? (kerriganTier >= 3 ? 'BG31_HERO_811p3' : kerriganTier >= 2 ? 'BG31_HERO_811p2' : (hpHero?.heroPowerId ?? effHeroId))
      : (hpHero?.heroPowerId ?? effHeroId)
    : '';
  const hoveredHeroPowerName = hoveredPlayer && hpHero
    ? locHeroPowerName(effHeroId, hpHero.heroPowerName, lang)
    : '';
  const showWarbandScout = Boolean(state.config.trainingMode);
  const visibleBoard = hoveredPlayer && showWarbandScout ? getVisibleBoardForPlayer(state, hoveredPlayer, catalog) : null;
  const compositionLabel = hoveredPlayer ? getPublicCompositionLabel(hoveredPlayer, catalog, lang, t) : null;
  const recentCombats = hoveredPlayer ? (hoveredPlayer.recentCombats ?? []).slice(0, 3) : [];

  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  useLayoutEffect(() => {
    if (!hovered) return;
    const el = popupRef.current;
    const h = el ? el.getBoundingClientRect().height : 280;
    const desired = hovered.y > vh * 0.55 ? hovered.y - h + 60 : hovered.y;
    setMeasuredTop(Math.max(8, Math.min(Math.max(8, vh - h - 8), desired)));
  }, [hovered, vh, recentCombats.length, visibleBoard?.minions.length]);

  return (
    <aside
      className="hs-lobby-strip"
      aria-label={t('大厅8人排行', 'Lobby Leaderboard')}
      onMouseLeave={() => setHovered(null)}
    >
      {sorted.map((p) => {
        const hero = catalog.heroById[p.heroId];
        const isNext = p.id === nextOpponentId;
        const hpPct = Math.max(0, Math.min(100, (p.health / Math.max(1, p.maxHealth)) * 100));
        return (
          <div
            key={p.id}
            className={`hs-lobby-slot ${p.isHuman ? 'is-human' : ''} ${isNext ? 'is-next-opp' : ''} ${p.eliminatedTurn !== null ? 'is-dead' : ''}`}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') {
                setHovered({ playerId: p.id, y: e.currentTarget.getBoundingClientRect().top });
              }
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') setHovered(null);
            }}
            onPointerDown={(e) => setHovered({ playerId: p.id, y: e.currentTarget.getBoundingClientRect().top })}
            onPointerUp={() => setHovered(null)}
            onPointerCancel={() => setHovered(null)}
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
              </>
            )}
            {isNext && (
              <div
                className="hs-lobby-swords"
                title={p.eliminatedTurn !== null ? t('下一场对手（幽灵）', 'Next Opponent (Ghost)') : t('下一场对手', 'Next Opponent')}
              >
                ⚔
              </div>
            )}
          </div>
        );
      })}

      {hovered && hoveredPlayer && (
        <div
          ref={popupRef}
          className="hs-scout-scroll"
          style={{
            top: measuredTop,
          }}
        >
          <div className="hs-scout-header">
            <div className="hs-scout-hero-thumb">
              <CardArt cardId={hoveredPlayer.heroId} name={hoveredHeroName} />
            </div>
            <div className="hs-scout-hp-coin" title={hoveredHeroPowerName}>
              <CardArt cardId={hoveredHeroPowerArtId} name={hoveredHeroPowerName} />
            </div>
            <div className="hs-scout-hero-meta">
              <div className="hs-scout-hero-name">
                {hoveredHeroName}
                {hoveredPlayer.isHuman ? t('（你）', ' (You)') : ''}
                {hoveredPlayer.eliminatedTurn !== null ? ` · #${hoveredPlayer.placement}` : ''}
              </div>
              {hoveredHeroPowerName && (
                <div className="hs-scout-hp-name">{hoveredHeroPowerName}</div>
              )}
              <div className="hs-scout-stat-pills">
                <span className="hs-scout-pill is-hp">
                  <svg viewBox="0 0 16 16" className="hs-scout-pill-ico" aria-hidden="true">
                    <path d="M8 14s-5.5-3.4-5.5-7.4A3.2 3.2 0 0 1 8 4.4a3.2 3.2 0 0 1 5.5 2.2C13.5 10.6 8 14 8 14z" fill="#ef4444" stroke="#450a0a" strokeWidth="1" />
                  </svg>
                  {hoveredPlayer.infiniteHealth || hoveredPlayer.health >= 9999 ? '∞' : hoveredPlayer.health}
                </span>
                <span className="hs-scout-pill is-armor">
                  <svg viewBox="0 0 16 16" className="hs-scout-pill-ico" aria-hidden="true">
                    <path d="M8 1.5l5.5 2v4.4c0 3.3-2.3 5.5-5.5 6.6-3.2-1.1-5.5-3.3-5.5-6.6V3.5L8 1.5z" fill="#cbd5e1" stroke="#334155" strokeWidth="1.2" />
                  </svg>
                  {hoveredPlayer.armor}
                </span>
                <span className="hs-scout-pill is-tier">★{hoveredPlayer.tavernTier}</span>
                <span className="hs-scout-pill is-triple">
                  {t(`三连 ${hoveredPlayer.triplesCount}`, `Triples ${hoveredPlayer.triplesCount}`)}
                </span>
                {hoveredPlayer.winStreak > 0 && (
                  <span className="hs-scout-pill is-streak">
                    {t(`${hoveredPlayer.winStreak} 连胜`, `${hoveredPlayer.winStreak} Streak`)}
                  </span>
                )}
                {compositionLabel && (
                  <span className="hs-scout-pill is-comp">{compositionLabel}</span>
                )}
              </div>
            </div>
          </div>

          <div className="hs-scout-history-wrap">
            <div className="hs-scout-section-caption">
              {t('最近交战', 'Recent Opponents')}
              <span className="hs-scout-section-sub">
                {t(`（最多 3 场）`, `(Last 3)`)}
              </span>
            </div>
            {recentCombats.length === 0 ? (
              <div className="hs-scout-empty">{t('尚无交战记录', 'No combats yet')}</div>
            ) : (
              <div className="hs-scout-history-list">
                {recentCombats.map((entry, idx) => {
                  const oppHero = catalog.heroById[entry.opponentHeroId];
                  const oppName = locHeroName(entry.opponentHeroId, oppHero?.name ?? entry.opponentName, lang);
                  const isWin = entry.outcome === 'WIN';
                  const isLoss = entry.outcome === 'LOSS';
                  const isTie = entry.outcome === 'TIE';
                  const outcomeLabel = isWin ? t('胜', 'W') : isLoss ? t('负', 'L') : t('平', 'T');
                  return (
                    <div key={`${entry.turn}_${idx}`} className={`hs-combat-row is-${entry.outcome.toLowerCase()}`}>
                      <span className="hs-combat-turn">{t(`T${entry.turn}`, `T${entry.turn}`)}</span>
                      <div className="hs-combat-pair">
                        <div className="hs-combat-avatar-wrap">
                          <div className={`hs-combat-avatar ${isLoss ? 'is-hurt' : isWin ? 'is-winner' : ''}`}>
                            <CardArt cardId={hoveredPlayer.heroId} name={hoveredHeroName} />
                          </div>
                          {isLoss && entry.damage > 0 && <HitSplatBadge damage={entry.damage} />}
                        </div>

                        <div className="hs-combat-mid">
                          {isTie || entry.damage === 0 ? (
                            <span className="hs-combat-tie-shield" title={t('平局 / 0 伤害', 'Tie / 0 Damage')}>0</span>
                          ) : (
                            <CrossedSwordsIcon className="hs-combat-swords-svg" />
                          )}
                        </div>

                        <div className="hs-combat-avatar-wrap">
                          <div className={`hs-combat-avatar ${entry.isGhost ? 'is-ghost' : ''} ${isWin ? 'is-hurt' : isLoss ? 'is-winner' : ''}`}>
                            <CardArt cardId={entry.opponentHeroId} name={oppName} />
                          </div>
                          {entry.isGhost && <GhostSkullBadge />}
                          {isWin && entry.damage > 0 && <HitSplatBadge damage={entry.damage} />}
                        </div>
                      </div>

                      <div className="hs-combat-opp-info">
                        <span className="hs-combat-opp-name" title={oppName}>
                          {oppName}
                          {entry.isGhost ? t('（尸体）', ' (Ghost)') : ''}
                        </span>
                      </div>

                      <span className={`hs-combat-result-pill is-${entry.outcome.toLowerCase()}`}>
                        {outcomeLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {showWarbandScout && (
            visibleBoard ? (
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
            )
          )}
        </div>
      )}
    </aside>
  );
};
