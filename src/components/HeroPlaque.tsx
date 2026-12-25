import React, { forwardRef, useId } from 'react';
import { useLanguage } from '../i18n';
import { CardArt } from './CardArt';

interface HeroPlaqueProps {
  cardId: string;
  name: string;
  health?: number;
  armor?: number;
  infiniteHealth?: boolean;
  tier?: number;
  size?: 'lg' | 'md' | 'bob';
  isDamagedFlash?: boolean;
  damagePopup?: number | null;
  speechText?: string | null;
  className?: string;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
}

export const HeroPlaque = forwardRef<HTMLDivElement, HeroPlaqueProps>(
  (
    {
      cardId,
      name,
      health,
      armor = 0,
      infiniteHealth = false,
      tier,
      size = 'lg',
      isDamagedFlash = false,
      damagePopup,
      speechText,
      className = '',
      onMouseEnter,
      onMouseMove,
      onMouseLeave,
    },
    ref,
  ) => {
    const { t } = useLanguage();
    const uid = useId();
    const armorId = `armorMetal_${uid}`;
    const dropId = `heroDropGrad_${uid}`;
    return (
      <div
        ref={ref}
        className={`hs-hero-plaque hs-hero-${size} ${isDamagedFlash ? 'hero-shake' : ''} ${className}`}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        <div className="hs-hero-arch">
          <CardArt cardId={cardId} name={name} />
          <div className="hs-hero-arch-gloss" />
        </div>

        {/* Tavern Tier crest badge (top-center) */}
        {tier !== undefined && (
          <div className="hs-hero-tier-crown" title={t(`酒馆等级 ${tier} 星`, `Tavern Tier ${tier}`)}>
            <span className="hs-tier-crest-stars" aria-hidden="true">
              {Array.from({ length: Math.min(6, tier) }, (_, idx) => (
                <svg key={idx} viewBox="0 0 16 16" className="hs-tier-star-svg">
                  <path
                    d="M8 1 L10.2 5.4 L15 6.1 L11.5 9.5 L12.3 14.3 L8 12 L3.7 14.3 L4.5 9.5 L1 6.1 L5.8 5.4 Z"
                    fill="#fde047"
                    stroke="#713f12"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                </svg>
              ))}
            </span>
          </div>
        )}

        {/* Bob / Hero name ribbon */}
        <div className="hs-hero-name-tag">{name}</div>

        {/* Silver Armor Shield stacked above HP drop */}
        {armor > 0 && (
          <div className="hs-hero-armor">
            <svg viewBox="0 0 32 36" className="hs-armor-svg" aria-hidden="true">
              <defs>
                <linearGradient id={armorId} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#f1f5f9" />
                  <stop offset="50%" stopColor="#94a3b8" />
                  <stop offset="100%" stopColor="#334155" />
                </linearGradient>
              </defs>
              <path
                d="M16 2 L29 7 L29 19 Q29 28 16 34 Q3 28 3 19 L3 7 Z"
                fill={`url(#${armorId})`}
                stroke="#0f172a"
                strokeWidth="2.2"
              />
            </svg>
            <span>{armor}</span>
          </div>
        )}

        {/* Crimson HP Blood Drop */}
        {health !== undefined && (
          <div className="hs-hero-hp">
            <svg viewBox="0 0 36 42" className="hs-drop-svg" aria-hidden="true">
              <defs>
                <radialGradient id={dropId} cx="38%" cy="32%" r="70%">
                  <stop offset="0%" stopColor="#ff5757" />
                  <stop offset="65%" stopColor="#b91c1c" />
                  <stop offset="100%" stopColor="#5c0b0b" />
                </radialGradient>
              </defs>
              <path
                d="M18 2 C18 2 33 18 33 27 C33 35 26 40 18 40 C10 40 3 35 3 27 C3 18 18 2 18 2 Z"
                fill={`url(#${dropId})`}
                stroke="#2a0a0a"
                strokeWidth="2.4"
              />
            </svg>
            <span className="hs-drop-num">{infiniteHealth || health >= 9999 ? '∞' : health}</span>
          </div>
        )}

        {/* Bob speech bubble */}
        {speechText && (
          <div className="hs-bob-bubble">
            <span>{speechText}</span>
          </div>
        )}

        {/* Hero Combat Damage Splash */}
        {damagePopup !== undefined && damagePopup !== null && damagePopup > 0 && (
          <div className="hs-dmg-splash hs-hero-dmg-splash">
            <svg viewBox="0 0 64 64" className="hs-splash-svg">
              <polygon
                points="32,2 41,16 58,10 50,26 62,36 46,42 48,60 32,49 16,60 18,42 2,36 14,26 6,10 23,16"
                fill="#dc2626"
                stroke="#450a0a"
                strokeWidth="2.4"
              />
            </svg>
            <span>-{damagePopup}</span>
          </div>
        )}
      </div>
    );
  },
);

HeroPlaque.displayName = 'HeroPlaque';

interface HeroPowerCoinProps {
  cardId: string;
  name: string;
  cost: number;
  isPassive: boolean;
  usable: boolean;
  used: boolean;
  badgeText?: string | null;
  onClick?: (e: React.MouseEvent) => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
}

export const HeroPowerCoin: React.FC<HeroPowerCoinProps> = ({
  cardId,
  name,
  cost,
  isPassive,
  usable,
  used,
  badgeText,
  onClick,
  onMouseEnter,
  onMouseMove,
  onMouseLeave,
}) => {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      className={`hs-hp-coin ${usable ? 'usable' : ''} ${used && !isPassive ? 'flipped' : ''} ${isPassive ? 'passive' : ''}`}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      aria-label={name}
    >
      <div className="hs-hp-coin-inner">
        <div className="hs-hp-coin-front">
          <div className="hs-hp-coin-art">
            <CardArt cardId={cardId} name={name} />
          </div>
          <div className="hs-hp-coin-ring" />
          <div className="hs-hp-coin-cost">{isPassive ? t('被', 'P') : cost}</div>
          {badgeText && <div className="hs-hp-coin-badge">{badgeText}</div>}
        </div>
        <div className="hs-hp-coin-back">
          <span className="hs-hp-used-mark">✦</span>
        </div>
      </div>
    </button>
  );
};
