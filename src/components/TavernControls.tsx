import React from 'react';
import { useLanguage } from '../i18n';
import { sfx } from '../utils/sfx';

interface TavernUpgradeButtonProps {
  currentTier: number;
  upgradeCost: number;
  gold: number;
  flashKey: number;
  onClick: () => void;
}

export const TavernUpgradeButton: React.FC<TavernUpgradeButtonProps> = ({
  currentTier,
  upgradeCost,
  gold,
  flashKey,
  onClick,
}) => {
  const { t } = useLanguage();
  const maxed = currentTier >= 6;
  const affordable = !maxed && gold >= upgradeCost;
  const nextTier = Math.min(6, currentTier + 1);

  return (
    <button
      key={flashKey > 0 ? `up-${flashKey}` : 'up-init'}
      type="button"
      className={`hs-tavern-upgrade-plaque ${affordable ? 'is-affordable' : ''} ${maxed ? 'is-maxed' : ''} ${flashKey > 0 ? 'is-flashing' : ''}`}
      disabled={maxed || !affordable}
      onClick={onClick}
      onMouseEnter={() => {
        if (affordable) sfx.hover();
      }}
      title={maxed ? t('酒馆已满级（6星）', 'Tavern at Max Tier (6)') : t(`升级酒馆至 ${nextTier} 星（消耗 ${upgradeCost} 铸币）`, `Upgrade Tavern to Tier ${nextTier} (${upgradeCost} Gold)`)}
      aria-label={maxed ? t('酒馆已满级', 'Tavern Max Tier') : t(`升级酒馆至${nextTier}星`, `Upgrade Tavern to Tier ${nextTier}`)}
    >
      {/* Sculpted hexagonal mahogany & hammered gold shield plaque */}
      <svg className="hs-upgrade-svg" viewBox="0 0 88 92" aria-hidden="true">
        <defs>
          <linearGradient id="upBrassRim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fff3b0" />
            <stop offset="28%" stopColor="#d99f33" />
            <stop offset="72%" stopColor="#855210" />
            <stop offset="100%" stopColor="#f5c961" />
          </linearGradient>
          <linearGradient id="upWoodFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6b3e1f" />
            <stop offset="52%" stopColor="#432510" />
            <stop offset="100%" stopColor="#261306" />
          </linearGradient>
          <radialGradient id="upInnerGlow" cx="50%" cy="38%" r="55%">
            <stop offset="0%" stopColor={affordable ? 'rgba(96, 165, 250, 0.42)' : 'rgba(245, 195, 75, 0.16)'} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
          <linearGradient id="upArrowGold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fef9c3" />
            <stop offset="48%" stopColor="#f5b93a" />
            <stop offset="100%" stopColor="#a16207" />
          </linearGradient>
          <radialGradient id="upStarGem" cx="40%" cy="30%" r="65%">
            <stop offset="0%" stopColor="#dbeafe" />
            <stop offset="45%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#1e3a8a" />
          </radialGradient>
        </defs>

        {/* Outer bevelled shield frame */}
        <path
          d="M44 4 L80 20 L80 56 Q78 74 44 88 Q10 74 8 56 L8 20 Z"
          fill="url(#upBrassRim)"
          stroke="#211206"
          strokeWidth="3"
        />
        {/* Recessed mahogany wood plate */}
        <path
          d="M44 10 L74 24 L74 54 Q72 69 44 81 Q16 69 14 54 L14 24 Z"
          fill="url(#upWoodFill)"
          stroke="#3b200c"
          strokeWidth="1.6"
        />
        {/* Subtle tavern glow */}
        <path
          d="M44 10 L74 24 L74 54 Q72 69 44 81 Q16 69 14 54 L14 24 Z"
          fill="url(#upInnerGlow)"
        />
        {/* Corner brass rivets */}
        <circle cx="20" cy="26" r="2.2" fill="#f7d378" stroke="#3b2209" strokeWidth="0.9" />
        <circle cx="68" cy="26" r="2.2" fill="#f7d378" stroke="#3b2209" strokeWidth="0.9" />
        <circle cx="20" cy="54" r="2.2" fill="#f7d378" stroke="#3b2209" strokeWidth="0.9" />
        <circle cx="68" cy="54" r="2.2" fill="#f7d378" stroke="#3b2209" strokeWidth="0.9" />

        {/* Embossed upward golden Tavern Arrow */}
        <path
          d="M44 16 L66 40 L55 40 L55 52 L33 52 L33 40 L22 40 Z"
          fill="url(#upArrowGold)"
          stroke="#2b1605"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M44 21 L57 36 L49 36 L49 48 L39 48 L39 36 L31 36 Z" fill="rgba(255,255,220,0.22)" />

        {/* Next-tier glowing star crest */}
        <path
          d="M44 43 L49.2 53.5 L60.8 55.2 L52.4 63.3 L54.4 74.8 L44 69.3 L33.6 74.8 L35.6 63.3 L27.2 55.2 L38.8 53.5 Z"
          fill={maxed ? '#d97706' : 'url(#upStarGem)'}
          stroke="#fef08a"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <text
          x="44"
          y="64"
          textAnchor="middle"
          fontSize="15"
          fontWeight="900"
          fill="#ffffff"
          stroke="#0f172a"
          strokeWidth="2.5"
          paintOrder="stroke"
          style={{ fontFamily: 'system-ui, sans-serif' }}
        >
          {maxed ? '6' : nextTier}
        </text>
      </svg>

      <span className="hs-plaque-caption">{maxed ? t('已满级', 'MAX') : t(`升本 ${nextTier}★`, `Tier ${nextTier}★`)}</span>

      {!maxed && (
        <span className="hs-tavern-coin-orb" aria-label={t(`消耗 ${upgradeCost} 铸币`, `Cost ${upgradeCost} Gold`)}>
          <span className="hs-orb-num">{upgradeCost}</span>
        </span>
      )}
    </button>
  );
};

interface TavernRefreshButtonProps {
  refreshCost: number;
  healthRefreshes: number;
  gold: number;
  spinKey: number;
  onClick: () => void;
}

export const TavernRefreshButton: React.FC<TavernRefreshButtonProps> = ({
  refreshCost,
  healthRefreshes,
  gold,
  spinKey,
  onClick,
}) => {
  const { t } = useLanguage();
  const affordable = gold >= refreshCost || healthRefreshes > 0;
  const usesHealth = healthRefreshes > 0;

  return (
    <button
      type="button"
      className={`hs-tavern-refresh-medallion ${affordable ? 'is-affordable' : ''}`}
      disabled={!affordable}
      onClick={onClick}
      onMouseEnter={() => {
        if (affordable) sfx.hover();
      }}
      title={usesHealth ? t('刷新酒馆（消耗 1 生命值）', 'Refresh Tavern (Costs 1 Health)') : t(`刷新酒馆（消耗 ${refreshCost} 铸币）`, `Refresh Tavern (${refreshCost} Gold)`)}
      aria-label={t('刷新酒馆', 'Refresh Tavern')}
    >
      <div className="hs-medallion-socket">
        <div key={spinKey} className={`hs-refresh-rotor ${spinKey > 0 ? 'do-spin' : ''}`}>
          <svg viewBox="0 0 64 64" className="hs-medallion-svg" aria-hidden="true">
            <defs>
              <linearGradient id="refArrowGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#fefce8" />
                <stop offset="45%" stopColor="#d9f99d" />
                <stop offset="100%" stopColor="#65a30d" />
              </linearGradient>
            </defs>
            {/* Top curved arrow */}
            <path
              d="M16 28 A17 17 0 0 1 46 20 L49 15 L52 29 L38 27 L41 23 A12 12 0 0 0 21 29 Z"
              fill="url(#refArrowGrad)"
              stroke="#0c2614"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            {/* Bottom curved arrow */}
            <path
              d="M48 36 A17 17 0 0 1 18 44 L15 49 L12 35 L26 37 L23 41 A12 12 0 0 0 43 35 Z"
              fill="url(#refArrowGrad)"
              stroke="#0c2614"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <circle cx="32" cy="32" r="4.2" fill="#f7e29a" stroke="#14331d" strokeWidth="1.5" />
          </svg>
        </div>
      </div>

      <span className="hs-plaque-caption">{t('刷新', 'Refresh')}</span>

      {usesHealth ? (
        <span className="hs-tavern-coin-orb is-health" aria-label={t('消耗 1 点生命值', 'Costs 1 Health')}>
          <span className="hs-orb-num is-light">1</span>
        </span>
      ) : (
        <span className="hs-tavern-coin-orb" aria-label={t(`消耗 ${refreshCost} 铸币`, `Cost ${refreshCost} Gold`)}>
          <span className="hs-orb-num">{refreshCost}</span>
        </span>
      )}
    </button>
  );
};

interface TavernFreezeButtonProps {
  frozen: boolean;
  onClick: () => void;
}

export const TavernFreezeButton: React.FC<TavernFreezeButtonProps> = ({ frozen, onClick }) => {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      className={`hs-tavern-freeze-medallion ${frozen ? 'is-frozen' : ''}`}
      onClick={onClick}
      onMouseEnter={() => sfx.hover()}
      title={frozen ? t('解冻酒馆', 'Unfreeze Tavern') : t('冻结酒馆（保留本回合商店）', 'Freeze Tavern (Keep offers next turn)')}
      aria-label={frozen ? t('解冻酒馆', 'Unfreeze Tavern') : t('冻结酒馆', 'Freeze Tavern')}
    >
      <div className="hs-medallion-socket freeze">
        <svg viewBox="0 0 64 64" className="hs-medallion-svg" aria-hidden="true">
          <defs>
            <linearGradient id="iceCrystal" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#bae6fd" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
          </defs>
          <g stroke="url(#iceCrystal)" strokeWidth="3.6" strokeLinecap="round" fill="none">
            <line x1="32" y1="10" x2="32" y2="54" />
            <line x1="13" y1="21" x2="51" y2="43" />
            <line x1="51" y1="21" x2="13" y2="43" />
          </g>
          <g stroke="#e0f2fe" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <polyline points="26,16 32,21 38,16" />
            <polyline points="26,48 32,43 38,48" />
            <polyline points="17,28 23,26 22,19" />
            <polyline points="47,36 41,38 42,45" />
            <polyline points="42,19 41,26 47,28" />
            <polyline points="22,45 23,38 17,36" />
          </g>
          <polygon
            points="32,25 38,28.5 38,35.5 32,39 26,35.5 26,28.5"
            fill="#e0f2fe"
            stroke="#0284c7"
            strokeWidth="1.6"
          />
        </svg>
      </div>

      <span className="hs-plaque-caption">{frozen ? t('解冻', 'Unfreeze') : t('冻结', 'Freeze')}</span>
    </button>
  );
};

export const GoldCoinIcon: React.FC<{ size?: number; className?: string }> = ({ size = 18, className = '' }) => (
  <svg
    viewBox="0 0 32 32"
    width={size}
    height={size}
    className={className}
    aria-hidden="true"
    style={{ display: 'block', flexShrink: 0 }}
  >
    <defs>
      <radialGradient id="hsCoinBody" cx="35%" cy="30%" r="68%">
        <stop offset="0%" stopColor="#fef9c3" />
        <stop offset="48%" stopColor="#f5b93a" />
        <stop offset="100%" stopColor="#92400e" />
      </radialGradient>
    </defs>
    <circle cx="16" cy="16" r="14" fill="url(#hsCoinBody)" stroke="#451a03" strokeWidth="2.2" />
    <circle cx="16" cy="16" r="10" fill="none" stroke="#fef08a" strokeWidth="1.4" opacity="0.78" />
    <path
      d="M16 9 A7 7 0 1 1 10.6 20.4 A4.6 4.6 0 1 0 17.6 11.4"
      fill="none"
      stroke="#78350f"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);
