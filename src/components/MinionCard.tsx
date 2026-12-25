import React from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { computeEffectiveStats, getMinionName, getMinionRaces, getMinionTechLevel } from '../engine/enchantments';
import type { ActiveCatalog, Keyword, MinionInstance, PlayerState } from '../engine/types';
import { locCardName, locKeyword, locTribe, useLanguage } from '../i18n';
import { CardArt } from './CardArt';

interface MinionCardProps {
  minion: MinionInstance;
  catalog: ActiveCatalog;
  player?: PlayerState;
  board?: MinionInstance[];
  inCombat?: boolean;
  compact?: boolean;
  frozen?: boolean;
  costBadge?: number;
  selected?: boolean;
  validTarget?: boolean;
  animClass?: string;
  onPointerDown?: (e: React.PointerEvent) => void;
  onDoubleClick?: () => void;
  onClick?: () => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
  extraAttributes?: Record<string, string>;
}

const KW_BADGE_MAP: Partial<Record<Keyword, { text: string; en: string; bg: string }>> = {
  DIVINE_SHIELD: { text: '盾', en: 'DS', bg: '#fde047' },
  REBORN: { text: '复', en: 'Rb', bg: '#38bdf8' },
  VENOMOUS: { text: '烈', en: 'Vn', bg: '#22c55e' },
  POISONOUS: { text: '毒', en: 'Po', bg: '#16a34a' },
  RESILIENT: { text: '韧', en: 'Rs', bg: '#2dd4bf' },
  WINDFURY: { text: '风', en: 'Wf', bg: '#fb923c' },
  STEALTH: { text: '潜', en: 'St', bg: '#94a3b8' },
  MAGNETIC: { text: '磁', en: 'Mg', bg: '#60a5fa' },
  CLEAVE: { text: '顺', en: 'Cl', bg: '#f87171' },
};

export const MinionCard: React.FC<MinionCardProps> = ({
  minion,
  catalog,
  player,
  board,
  inCombat = false,
  compact = false,
  frozen = false,
  costBadge,
  selected = false,
  validTarget = false,
  animClass = '',
  onPointerDown,
  onDoubleClick,
  onClick,
  onMouseEnter,
  onMouseMove,
  onMouseLeave,
  extraAttributes,
}) => {
  const { lang, t } = useLanguage();
  const name = locCardName(minion.cardId, getMinionName(minion, catalog), lang);
  const races = getMinionRaces(minion, catalog);
  const tier = getMinionTechLevel(minion, catalog);
  const stats = computeEffectiveStats(minion, player, board, inCombat, catalog);
  const hasTaunt = stats.keywords.includes('TAUNT');
  const hasDS = stats.keywords.includes('DIVINE_SHIELD');
  const hasReborn = stats.keywords.includes('REBORN');

  const cls = [
    'bg-card',
    compact ? 'compact' : '',
    minion.isGolden ? 'golden' : '',
    hasTaunt ? 'taunt' : '',
    hasDS ? 'divine-shield' : '',
    hasReborn ? 'reborn' : '',
    frozen ? 'frozen' : '',
    selected ? 'selected' : '',
    validTarget ? 'valid-target' : '',
    animClass,
  ]
    .filter(Boolean)
    .join(' ');

  const atkBuffed = stats.attack > minion.baseAttack;
  const hpBuffed = stats.health > minion.baseHealth;
  const hpDamaged = inCombat && stats.health < stats.maxHealth;

  const raceLabel = races.length > 0 ? races.map((r) => locTribe(r, lang, TRIBE_LABELS_ZH)).join('/') : t('中立', 'Neutral');
  const badges = stats.keywords
    .map((k) => ({ k, cfg: KW_BADGE_MAP[k] }))
    .filter((x): x is { k: Keyword; cfg: { text: string; en: string; bg: string } } => !!x.cfg)
    .slice(0, 4);

  return (
    <div
      className={cls}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      {...extraAttributes}
    >
      <div className="card-tier-badge">★{tier}</div>
      {costBadge !== undefined && <div className="card-cost-badge">{costBadge}</div>}

      <div className="card-art-frame">
        <CardArt cardId={minion.cardId} name={name} tribe={races[0] ?? 'NEUTRAL'} />
        {badges.length > 0 && (
          <div className="card-kw-icons">
            {badges.map((b) => (
              <span key={b.k} className="kw-dot" style={{ background: b.cfg.bg }} title={locKeyword(b.k, lang)}>
                {lang === 'en' ? b.cfg.en : b.cfg.text}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="card-name" title={name}>
        {minion.isGolden ? `✦${name}` : name}
      </div>
      <div className="card-tribe-bar">{raceLabel}</div>

      <div className={`card-stat atk ${atkBuffed ? 'buffed' : ''}`}>{stats.attack}</div>
      <div className={`card-stat hp ${hpDamaged ? 'damaged' : hpBuffed ? 'buffed' : ''}`}>{stats.health}</div>
    </div>
  );
};
