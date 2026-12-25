import React, { useId } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { getDynamicMinionText, getDynamicSpellText } from '../engine/dynamicCardText';
import { computeEffectiveStats, getMinionName, getMinionRaces, getMinionTechLevel, lookupMinionDef, lookupSpellDef } from '../engine/enchantments';
import type { ActiveCatalog, HandCard, Keyword, MinionInstance, PlayerState } from '../engine/types';
import { locCardName, locCardText, locTribe, useLanguage } from '../i18n';
import { CardArt } from './CardArt';

/* ================================================================
   REUSABLE 1:1 HEARTHSTONE BATTLEGROUNDS SVG EMBLEMS
   ================================================================ */

export const TavernStarBadge: React.FC<{ tier: number; size?: 'sm' | 'md' | 'lg'; className?: string }> = ({
  tier,
  size = 'md',
  className = '',
}) => {
  const uid = useId();
  const { t } = useLanguage();
  const rimId = `hsStarRim_${uid}`;
  const coreId = `hsStarCore_${uid}`;
  return (
    <div className={`hs-emblem-star hs-emblem-star-${size} ${className}`} title={t(`酒馆等级 ${tier}`, `Tavern Tier ${tier}`)}>
      <svg viewBox="0 0 40 40" className="hs-emblem-svg" aria-hidden="true">
        <defs>
          <linearGradient id={rimId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fef9c3" />
            <stop offset="48%" stopColor="#eab308" />
            <stop offset="100%" stopColor="#854d0e" />
          </linearGradient>
          <radialGradient id={coreId} cx="40%" cy="32%" r="65%">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="65%" stopColor="#d97706" />
            <stop offset="100%" stopColor="#713f12" />
          </radialGradient>
        </defs>
        <path
          d="M20 2 L25.2 13.4 L37.6 15 L28.5 23.6 L30.8 36 L20 29.8 L9.2 36 L11.5 23.6 L2.4 15 L14.8 13.4 Z"
          fill={`url(#${rimId})`}
          stroke="#271406"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <path
          d="M20 7.2 L23.8 15.6 L32.9 16.8 L26.2 23.1 L27.9 32.1 L20 27.6 L12.1 32.1 L13.8 23.1 L7.1 16.8 L16.2 15.6 Z"
          fill={`url(#${coreId})`}
          opacity="0.72"
        />
      </svg>
      <span className="hs-emblem-star-num">{tier}</span>
    </div>
  );
};

export const CardCoinBadge: React.FC<{ cost: number; size?: 'sm' | 'md' | 'lg'; className?: string }> = ({
  cost,
  size = 'md',
  className = '',
}) => {
  const uid = useId();
  const { t } = useLanguage();
  const coinId = `hsCardCoin_${uid}`;
  return (
    <div className={`hs-emblem-coin hs-emblem-coin-${size} ${className}`} title={t(`花费 ${cost} 铸币`, `Cost ${cost} Gold`)}>
      <svg viewBox="0 0 36 36" className="hs-emblem-svg" aria-hidden="true">
        <defs>
          <radialGradient id={coinId} cx="35%" cy="28%" r="70%">
            <stop offset="0%" stopColor="#fefce8" />
            <stop offset="48%" stopColor="#f5b93a" />
            <stop offset="100%" stopColor="#92400e" />
          </radialGradient>
        </defs>
        <circle cx="18" cy="18" r="15.5" fill={`url(#${coinId})`} stroke="#3b1d06" strokeWidth="2.6" />
        <circle cx="18" cy="18" r="11.5" fill="none" stroke="#fef08a" strokeWidth="1.3" opacity="0.75" />
      </svg>
      <span className="hs-emblem-coin-num">{cost}</span>
    </div>
  );
};

export const AttackSwordBadge: React.FC<{
  value: number;
  buffed?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ value, buffed = false, size = 'md', className = '' }) => {
  const uid = useId();
  const bladeId = `hsBlade_${uid}`;
  const discId = `hsAtkDisc_${uid}`;
  return (
    <div className={`hs-emblem-atk hs-emblem-atk-${size} ${buffed ? 'buffed' : ''} ${className}`}>
      <svg viewBox="0 0 46 46" className="hs-emblem-svg" aria-hidden="true">
        <defs>
          <linearGradient id={bladeId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="50%" stopColor="#cbd5e1" />
            <stop offset="100%" stopColor="#64748b" />
          </linearGradient>
          <radialGradient id={discId} cx="35%" cy="28%" r="70%">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="55%" stopColor="#d97706" />
            <stop offset="100%" stopColor="#78350f" />
          </radialGradient>
        </defs>
        {/* Diagonal sword blade peeking from top-left behind the amber attack medallion */}
        <path d="M5 4 L14 8 L24 22 L19 26 L7 13 Z" fill={`url(#${bladeId})`} stroke="#1e293b" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M32 31 L39 38 L36 41 L29 34 Z" fill="#92400e" stroke="#1c1208" strokeWidth="1.6" />
        <circle cx="24" cy="25" r="15.5" fill={`url(#${discId})`} stroke="#2b1605" strokeWidth="2.8" />
        <circle cx="24" cy="25" r="11.5" fill="none" stroke="rgba(255,252,215,0.48)" strokeWidth="1.3" />
      </svg>
      <span className="hs-emblem-atk-num">{value}</span>
    </div>
  );
};

export const HealthDropBadge: React.FC<{
  value: number;
  buffed?: boolean;
  damaged?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ value, buffed = false, damaged = false, size = 'md', className = '' }) => {
  const uid = useId();
  const dropId = `hsBloodDrop_${uid}`;
  return (
    <div className={`hs-emblem-hp hs-emblem-hp-${size} ${damaged ? 'damaged' : buffed ? 'buffed' : ''} ${className}`}>
      <svg viewBox="0 0 40 46" className="hs-emblem-svg" aria-hidden="true">
        <defs>
          <radialGradient id={dropId} cx="38%" cy="32%" r="70%">
            <stop offset="0%" stopColor="#ff6b6b" />
            <stop offset="56%" stopColor="#c91d1d" />
            <stop offset="100%" stopColor="#5c0808" />
          </radialGradient>
        </defs>
        <path
          d="M20 2 C20 2 36 19 36 29 C36 38 29 44 20 44 C11 44 4 38 4 29 C4 19 20 2 20 2 Z"
          fill={`url(#${dropId})`}
          stroke="#2a0808"
          strokeWidth="2.8"
        />
        <ellipse cx="14.5" cy="24" rx="3.2" ry="6" transform="rotate(-18 14.5 24)" fill="rgba(255,255,255,0.28)" />
      </svg>
      <span className="hs-emblem-hp-num">{value}</span>
    </div>
  );
};

export const GoldenDragonCrest: React.FC<{ className?: string }> = ({ className = '' }) => {
  const uid = useId();
  const dragonId = `hsDragonGold_${uid}`;
  return (
    <svg className={className} viewBox="0 0 116 34" aria-hidden="true">
      <defs>
        <linearGradient id={dragonId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="48%" stopColor="#f5b93a" />
          <stop offset="100%" stopColor="#854d0e" />
        </linearGradient>
      </defs>
      {/* Left & right sculpted dragon wings */}
      <path
        d="M58 12 Q42 2 18 10 Q10 13 4 22 Q18 19 28 24 Q40 16 58 20 Z"
        fill={`url(#${dragonId})`}
        stroke="#451a03"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M58 12 Q74 2 98 10 Q106 13 112 22 Q98 19 88 24 Q76 16 58 20 Z"
        fill={`url(#${dragonId})`}
        stroke="#451a03"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Central crown crest */}
      <path d="M58 3 L65 13 L61 24 L55 24 L51 13 Z" fill={`url(#${dragonId})`} stroke="#451a03" strokeWidth="2" />
      <circle cx="58" cy="14" r="4.2" fill="#fef08a" stroke="#713f12" strokeWidth="1.6" />
    </svg>
  );
};

export const TripleChestArt: React.FC = () => {
  const uid = useId();
  const rayId = `tripleRayBg_${uid}`;
  const woodId = `chestWood_${uid}`;
  return (
    <svg viewBox="0 0 120 96" className="hs-triple-chest-svg" aria-hidden="true">
      <defs>
        <radialGradient id={rayId} cx="50%" cy="46%" r="58%">
          <stop offset="0%" stopColor="#fef9c3" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#78350f" />
        </radialGradient>
        <linearGradient id={woodId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#92400e" />
          <stop offset="100%" stopColor="#451a03" />
        </linearGradient>
      </defs>
      <rect width="120" height="96" fill={`url(#${rayId})`} />
      {/* Radiating golden light beams */}
      <g fill="rgba(255,252,215,0.28)">
        <polygon points="60,44 10,0 32,0" />
        <polygon points="60,44 88,0 110,0" />
        <polygon points="60,44 0,34 0,54" />
        <polygon points="60,44 120,34 120,54" />
      </g>
      {/* Treasure Chest */}
      <rect x="24" y="42" width="72" height="36" rx="5" fill={`url(#${woodId})`} stroke="#fef08a" strokeWidth="3.5" />
      <path d="M22 42 Q60 18 98 42 Z" fill="#b45309" stroke="#fef08a" strokeWidth="3.5" />
      <rect x="52" y="37" width="16" height="18" rx="3" fill="#fde047" stroke="#713f12" strokeWidth="2.5" />
      <circle cx="60" cy="46" r="3" fill="#713f12" />
      {/* Floating triple sparkles */}
      <path d="M36 22 L38 27 L43 29 L38 31 L36 36 L34 31 L29 29 L34 27 Z" fill="#fffbeb" />
      <path d="M84 18 L86 22 L90 24 L86 26 L84 30 L82 26 L78 24 L82 22 Z" fill="#fffbeb" />
    </svg>
  );
};

export interface HearthstoneCardProps {
  kind: 'MINION' | 'SPELL' | 'TRIPLE_REWARD';
  cardId: string;
  catalog: ActiveCatalog;
  minion?: MinionInstance;
  player?: PlayerState;
  handCard?: HandCard;
  cost?: number;
  discoverTier?: number;
  nameOverride?: string;
  textOverride?: string;
  size?: 'hand' | 'discover' | 'preview';
  playable?: boolean;
  conditionGlow?: boolean;
  style?: React.CSSProperties;
  className?: string;
  onPointerDown?: (e: React.PointerEvent) => void;
  onDoubleClick?: () => void;
  onClick?: () => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
}

const HIGHLIGHT_KEYWORDS = [
  '战吼：',
  '亡语：',
  '战斗开始时：',
  '进击：',
  '使命：',
  '抉择：',
  '塑造法术：',
  '圣盾',
  '嘲讽',
  '超级风怒',
  '风怒',
  '复生',
  '烈毒',
  '剧毒',
  '坚韧',
  '潜行',
  '磁力',
  '顺劈',
  'Battlecry:',
  'Deathrattle:',
  'Start of Combat:',
  'Rally:',
  'Choose One:',
  'Spellcraft:',
  'Avenge',
  'Divine Shield',
  'Taunt',
  'Mega-Windfury',
  'Windfury',
  'Reborn',
  'Venomous',
  'Poisonous',
  'Resilient',
  'Stealth',
  'Magnetic',
  'Cleave',
];

function renderHighlightedText(text: string): React.ReactNode {
  if (!text) return null;
  const escaped = HIGHLIGHT_KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(`(${escaped})`, 'g');
  const parts = text.split(re);
  return parts.map((p, i) => (HIGHLIGHT_KEYWORDS.includes(p) ? <strong key={i}>{p}</strong> : p));
}

export const HearthstoneCard: React.FC<HearthstoneCardProps> = ({
  kind,
  cardId,
  catalog,
  minion,
  player,
  handCard,
  cost,
  discoverTier,
  nameOverride,
  textOverride,
  size = 'hand',
  playable = false,
  conditionGlow = false,
  style,
  className = '',
  onPointerDown,
  onDoubleClick,
  onClick,
  onMouseEnter,
  onMouseMove,
  onMouseLeave,
}) => {
  const { lang, t } = useLanguage();
  const badgeSize = size === 'hand' ? 'sm' : 'lg';

  if (kind === 'TRIPLE_REWARD') {
    const tier = discoverTier ?? 1;
    return (
      <div
        className={`hs-card hs-card-${size} hs-card-triple is-golden ${playable ? 'is-playable-gold' : ''} ${className}`}
        style={style}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        <GoldenDragonCrest className="hs-card-dragon-crest" />
        <TavernStarBadge tier={tier} size={badgeSize} className="hs-card-star-pos" />
        <div className="hs-card-art-dome hs-card-art-triple">
          <TripleChestArt />
        </div>
        <div className="hs-card-ribbon golden-ribbon">
          <span>{t('三连奖励', 'Triple Reward')}</span>
        </div>
        <div className="hs-card-textbox">
          {lang === 'en' ? (
            <>
              <strong>Discover</strong> a Tier <strong>{tier}</strong> minion.
            </>
          ) : (
            <>
              <strong>发现</strong>一个等级 <strong>{tier}</strong> 的随从。
            </>
          )}
        </div>
        <div className="hs-card-tribe-plate golden-plate">{t('特殊奖励', 'Special Reward')}</div>
      </div>
    );
  }

  if (kind === 'SPELL') {
    const def = lookupSpellDef(catalog, cardId);
    const name = nameOverride ? locCardName(cardId, nameOverride, lang) : locCardName(cardId, def?.name ?? cardId, lang);
    const rawText = textOverride ? locCardText(cardId, textOverride, false, lang) : locCardText(cardId, def?.text ?? '', false, lang);
    const text = getDynamicSpellText(cardId, player, catalog, rawText, handCard, lang);
    const tier = def?.techLevel ?? 1;
    const effCost = cost ?? def?.cost ?? 0;

    return (
      <div
        className={`hs-card hs-card-${size} hs-card-spell ${playable ? 'is-playable-spell' : ''} ${className}`}
        style={style}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        <TavernStarBadge tier={tier} size={badgeSize} className="hs-card-star-pos" />
        {cost !== undefined && <CardCoinBadge cost={effCost} size={badgeSize} className="hs-card-coin-pos" />}
        <div className="hs-card-art-dome hs-card-art-spell">
          <CardArt cardId={cardId} name={name} tribe="NAGA" />
          <div className="hs-card-art-gloss" />
        </div>
        <div className="hs-card-ribbon spell-ribbon">
          <span>{name}</span>
        </div>
        <div className="hs-card-textbox">{renderHighlightedText(text)}</div>
        <div className="hs-card-tribe-plate spell-plate">{t('酒馆法术', 'Tavern Spell')}</div>
      </div>
    );
  }

  // MINION
  const def = lookupMinionDef(catalog, cardId);
  const isGolden = minion?.isGolden ?? false;
  const zhName = nameOverride ?? (minion ? getMinionName(minion, catalog) : def?.name ?? cardId);
  const name = locCardName(cardId, zhName, lang);
  const races = minion ? getMinionRaces(minion, catalog) : (def && 'races' in def && Array.isArray(def.races) ? def.races : []);
  const tier = minion ? getMinionTechLevel(minion, catalog) : def?.techLevel ?? 1;
  const st = minion
    ? computeEffectiveStats(minion, player, player?.board, false, catalog)
    : { attack: (def && 'attack' in def ? def.attack : 0) ?? 0, maxHealth: (def && 'health' in def ? def.health : 0) ?? 0, keywords: [] as Keyword[] };
  const goldenText = def && 'goldenText' in def ? def.goldenText : '';
  const zhRawText = textOverride ?? minion?.textOverride ?? (isGolden ? goldenText || def?.text : def?.text) ?? '';
  const rawText = lang === 'en' ? locCardText(cardId, zhRawText, isGolden, lang) : zhRawText;
  const text = minion ? getDynamicMinionText(minion, player, catalog, rawText, lang) : rawText;
  const raceLabel = races.length > 0 ? races.map((r) => locTribe(r, lang, TRIBE_LABELS_ZH)).join(' / ') : '';

  const kwSet = new Set<Keyword>(st.keywords ?? []);
  const hasDS = kwSet.has('DIVINE_SHIELD');
  const hasTaunt = kwSet.has('TAUNT');
  const hasReborn = kwSet.has('REBORN');
  const hasMagnetic = kwSet.has('MAGNETIC');

  return (
    <div
      className={`hs-card hs-card-${size} ${isGolden ? 'is-golden' : ''} ${conditionGlow ? 'is-condition-glow' : playable ? (isGolden ? 'is-playable-gold' : 'is-playable') : ''} ${hasTaunt ? 'has-card-taunt' : ''} ${className}`}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
    >
      {isGolden && <GoldenDragonCrest className="hs-card-dragon-crest" />}
      <TavernStarBadge tier={tier} size={badgeSize} className="hs-card-star-pos" />
      {cost !== undefined && <CardCoinBadge cost={cost} size={badgeSize} className="hs-card-coin-pos" />}

      <div className={`hs-card-art-dome ${hasDS ? 'kw-ds' : ''} ${hasReborn ? 'kw-reborn' : ''} ${hasMagnetic ? 'kw-magnetic' : ''}`}>
        <CardArt cardId={cardId} name={name} tribe={races[0] ?? 'NEUTRAL'} />
        <div className="hs-card-art-gloss" />
        {isGolden && <div className="hs-golden-sheen" />}
        {hasDS && <div className="hs-card-ds-sheen" />}
      </div>

      <div className={`hs-card-ribbon ${isGolden ? 'golden-ribbon' : ''}`}>
        <span>{name}</span>
      </div>

      <div className="hs-card-textbox">{renderHighlightedText(text)}</div>
      {raceLabel && <div className={`hs-card-tribe-plate ${isGolden ? 'golden-plate' : ''}`}>{raceLabel}</div>}

      <AttackSwordBadge
        value={st.attack}
        buffed={!!minion && st.attack > minion.baseAttack}
        size={badgeSize}
        className="hs-card-atk-pos"
      />
      <HealthDropBadge
        value={st.maxHealth}
        buffed={!!minion && st.maxHealth > minion.baseHealth}
        size={badgeSize}
        className="hs-card-hp-pos"
      />
    </div>
  );
};
