import React, { forwardRef, useId } from 'react';
import {
  computeEffectiveStats,
  getAttachedDeathrattleDescriptions,
  getMinionDef,
  getMinionName,
  getMinionRaces,
  getMinionTechLevel,
} from '../engine/enchantments';
import type { ActiveCatalog, Keyword, MinionInstance, PlayerState } from '../engine/types';
import { locCardName, useLanguage } from '../i18n';
import { CardArt } from './CardArt';
import {
  AttackSwordBadge,
  CardCoinBadge,
  GoldenDragonCrest,
  HealthDropBadge,
  TavernStarBadge,
} from './HearthstoneCard';

export interface MinionTokenProps {
  minion?: MinionInstance;
  /** Alternative lightweight snapshot props used by CombatStage / GameOverModal */
  snapshot?: {
    uid: string;
    cardId: string;
    name: string;
    isGolden: boolean;
    attack: number;
    health: number;
    maxHealth: number;
    keywords: Keyword[];
    techLevel: number;
    races: string[];
  };
  catalog: ActiveCatalog;
  player?: PlayerState;
  board?: MinionInstance[];
  inCombat?: boolean;
  size?: 'normal' | 'small';
  frozen?: boolean;
  costBadge?: number;
  showTierBadge?: boolean;
  selected?: boolean;
  validTarget?: boolean;
  magneticTarget?: boolean;
  tripleReady?: boolean;
  darkmoonTicket?: boolean;
  conditionGlow?: boolean;
  conditionBadge?: string;
  isDraggingSource?: boolean;
  isActor?: boolean;
  isTarget?: boolean;
  lungeStyle?: React.CSSProperties;
  damagePopup?: number | null;
  vfxType?: 'SHIELD_BREAK' | 'VENOM_KILL' | 'DEATHRATTLE' | 'REBORN' | 'BUFF' | null;
  recruitEnter?: boolean;
  onPointerDown?: (e: React.PointerEvent) => void;
  onDoubleClick?: () => void;
  onClick?: () => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseMove?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
  combatUid?: string;
  boardUid?: string;
}

const TRIGGER_MECHANICS = new Set([
  'TRIGGER_VISUAL',
  'AURA',
  'BACON_MISSION',
  'END_OF_TURN_TRIGGER',
  'START_OF_COMBAT',
  'AVENGE',
  'BACON_RALLY',
]);

export const MinionToken = forwardRef<HTMLDivElement, MinionTokenProps>(
  (
    {
      minion,
      snapshot,
      catalog,
      player,
      board,
      inCombat = false,
      size = 'normal',
      frozen = false,
      costBadge,
      showTierBadge = false,
      selected = false,
      validTarget = false,
      magneticTarget = false,
      tripleReady = false,
      darkmoonTicket = false,
      conditionGlow = false,
      conditionBadge,
      isDraggingSource = false,
      lungeStyle,
      damagePopup,
      vfxType,
      recruitEnter = false,
      onPointerDown,
      onDoubleClick,
      onClick,
      onMouseEnter,
      onMouseMove,
      onMouseLeave,
      combatUid,
      boardUid,
    },
    ref,
  ) => {
    const { lang, t } = useLanguage();
    const svgUid = useId();
    const tauntStoneId = `tauntStone_${svgUid}`;
    const tauntRimId = `tauntRim_${svgUid}`;
    const cardId = snapshot?.cardId ?? minion?.cardId ?? '';
    const isGolden = snapshot?.isGolden ?? minion?.isGolden ?? false;
    const rawName = snapshot?.name ?? (minion ? getMinionName(minion, catalog) : cardId);
    const name = locCardName(cardId, rawName, lang);
    const races = snapshot?.races ?? (minion ? getMinionRaces(minion, catalog) : []);
    const tier = snapshot?.techLevel ?? (minion ? getMinionTechLevel(minion, catalog) : 1);

    const eff = snapshot
      ? {
          attack: snapshot.attack,
          health: snapshot.health,
          maxHealth: snapshot.maxHealth,
          keywords: snapshot.keywords,
        }
      : minion
        ? computeEffectiveStats(minion, player, board, inCombat, catalog)
        : { attack: 0, health: 0, maxHealth: 0, keywords: [] as Keyword[] };

    const baseAtk = minion?.baseAttack ?? snapshot?.attack ?? 0;
    const baseHp = minion?.baseHealth ?? snapshot?.maxHealth ?? 0;
    const atkBuffed = !snapshot && eff.attack > baseAtk;
    const hpBuffed = !snapshot && eff.health > baseHp;
    const hpDamaged = inCombat && eff.health < eff.maxHealth;

    const kwSet = new Set<Keyword>(eff.keywords);
    const hasTaunt = kwSet.has('TAUNT');
    const hasDS = kwSet.has('DIVINE_SHIELD');
    const hasReborn = kwSet.has('REBORN');
    const hasMegaWindfury = kwSet.has('MEGA_WINDFURY');
    const hasWindfury = kwSet.has('WINDFURY') || hasMegaWindfury;
    const hasStealth = kwSet.has('STEALTH');
    const hasResilient = kwSet.has('RESILIENT');
    const hasVenomous = kwSet.has('VENOMOUS');
    const hasPoisonous = kwSet.has('POISONOUS');
    const hasMagnetic = kwSet.has('MAGNETIC');
    const hasCleave = kwSet.has('CLEAVE');
    const hasCantAttack = kwSet.has('CANT_ATTACK');

    const def = getMinionDef(catalog, cardId);
    const isMorphedZerus = Boolean(minion?.customData.isTimewarpedZerus && cardId !== 'BG34_Giant_671');
    const mechanics = def?.mechanics ?? [];
    const attachedDRs = minion ? getAttachedDeathrattleDescriptions(minion, catalog) : [];
    const hasDeathrattle = mechanics.includes('DEATHRATTLE') || attachedDRs.length > 0;
    const isOneTimeMissionDone = !!minion?.missionCompleted && Boolean(def?.text?.includes('使命：'));
    const hasTrigger = !isOneTimeMissionDone && mechanics.some((m) => TRIGGER_MECHANICS.has(m));

    const badgeSize = size === 'small' ? 'sm' : 'md';

    const wrapCls = [
      'hs-token',
      size === 'small' ? 'hs-token-sm' : '',
      isGolden ? 'is-golden' : '',
      hasTaunt ? 'has-taunt' : '',
      hasDS ? 'has-ds' : '',
      hasReborn ? 'has-reborn' : '',
      hasStealth ? 'has-stealth' : '',
      hasResilient ? 'has-resilient' : '',
      hasMagnetic ? 'has-magnetic' : '',
      hasCantAttack ? 'has-cant-attack' : '',
      frozen ? 'is-frozen' : '',
      selected ? 'is-selected' : '',
      validTarget ? 'is-valid-target' : '',
      magneticTarget ? 'is-magnetic-target' : '',
      tripleReady ? 'is-triple-ready' : '',
      conditionGlow ? 'is-condition-glow' : '',
      isDraggingSource ? 'is-dragging-source' : '',
      recruitEnter ? 'is-entering' : '',
    ]
      .filter(Boolean)
      .join(' ');

    // Build up to 3 simultaneous bottom medallions so overlapping keywords stay visible
    const medallions: React.ReactNode[] = [];
    if (hasVenomous) {
      medallions.push(
        <div key="venom" className="hs-token-medallion med-venom" title={t('烈毒：首次造成伤害时消灭目标', 'Venomous: Destroy the first minion this deals damage to')}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={t('烈毒', 'Venomous')}>
            <path d="M9 3h6v3l4 8a6 6 0 0 1-5.4 8.6h-3.2A6 6 0 0 1 5 14l4-8V3z" fill="#a855f7" stroke="#2e1065" strokeWidth="1.8" />
            <path d="M7.2 14.5 Q12 12 16.8 14.5 A4.6 4.6 0 0 1 13.4 20.8 h-2.8 A4.6 4.6 0 0 1 7.2 14.5 Z" fill="#4ade80" />
            <circle cx="10.5" cy="16" r="1.4" fill="#dcfce7" />
          </svg>
        </div>,
      );
    } else if (hasPoisonous) {
      medallions.push(
        <div key="poison" className="hs-token-medallion med-poison" title={t('剧毒：消灭任何受到其伤害的随从', 'Poisonous: Destroy any minion damaged by this')}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={t('剧毒', 'Poisonous')}>
            <path d="M9 3h6v3l4 8a6 6 0 0 1-5.4 8.6h-3.2A6 6 0 0 1 5 14l4-8V3z" fill="#22c55e" stroke="#052e16" strokeWidth="1.8" />
            <circle cx="10" cy="14" r="1.8" fill="#bbf7d0" />
            <circle cx="14.5" cy="17" r="1.2" fill="#dcfce7" />
          </svg>
        </div>,
      );
    }
    if (hasDeathrattle) {
      const drLabel = t('亡语', 'Deathrattle');
      const drTitle = attachedDRs.length > 0 ? `${drLabel}\n${attachedDRs.join('\n')}` : drLabel;
      medallions.push(
        <div key="dr" className="hs-token-medallion med-deathrattle" title={drTitle}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={drLabel}>
            <path d="M12 2a8 8 0 0 0-8 8c0 3 1.5 5 3 6v4h10v-4c1.5-1 3-3 3-6a8 8 0 0 0-8-8z" fill="#f1f5f9" stroke="#1e1b4b" strokeWidth="1.8" />
            <circle cx="9" cy="10" r="1.8" fill="#1e1b4b" />
            <circle cx="15" cy="10" r="1.8" fill="#1e1b4b" />
            <path d="M10 17v3M14 17v3" stroke="#1e1b4b" strokeWidth="1.5" />
          </svg>
        </div>,
      );
    }
    if (hasMagnetic) {
      medallions.push(
        <div key="mag" className="hs-token-medallion med-magnetic" title={t('磁力：可融合至友方机械左侧', 'Magnetic: Fuse to the left of a friendly Mech')}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={t('磁力', 'Magnetic')}>
            <path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4H6z" fill="#38bdf8" stroke="#082f49" strokeWidth="1.8" />
            <rect x="6" y="3" width="4" height="3" fill="#e0f2fe" />
            <rect x="14" y="3" width="4" height="3" fill="#e0f2fe" />
          </svg>
        </div>,
      );
    }
    if (hasCleave) {
      medallions.push(
        <div key="cleave" className="hs-token-medallion med-cleave" title={t('顺劈：同时对目标相邻随从造成伤害', 'Cleave: Also damages minions adjacent to the target')}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={t('顺劈', 'Cleave')}>
            <path d="M4 18 L18 4 L20 6 L6 20 Z" fill="#fef08a" stroke="#78350f" strokeWidth="1.4" />
            <path d="M20 18 L6 4 L4 6 L18 20 Z" fill="#e2e8f0" stroke="#334155" strokeWidth="1.4" />
          </svg>
        </div>,
      );
    }
    if (hasTrigger && medallions.length < 3) {
      medallions.push(
        <div key="trig" className="hs-token-medallion med-trigger" title={t('触发效果 / 光环', 'Triggered / Aura Effect')}>
          <svg viewBox="0 0 24 24" className="med-svg" aria-label={t('效果', 'Effect')}>
            <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" fill="#fde047" stroke="#713f12" strokeWidth="1.6" />
          </svg>
        </div>,
      );
    }

    return (
      <div
        ref={ref}
        className={wrapCls}
        style={lungeStyle}
        data-combat-uid={combatUid}
        data-board-uid={boardUid ?? minion?.uid}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        {/* Sculpted Taunt Heavy Grey-Stone Medieval Shield Crest */}
        {hasTaunt && (
          <svg className="hs-taunt-shield" viewBox="0 0 124 152" aria-hidden="true">
            <defs>
              <linearGradient id={tauntStoneId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#e5dfd5" />
                <stop offset="46%" stopColor="#908a80" />
                <stop offset="100%" stopColor="#46423c" />
              </linearGradient>
              <linearGradient id={tauntRimId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f5f0e6" />
                <stop offset="100%" stopColor="#57534e" />
              </linearGradient>
            </defs>
            <path
              d="M62 3 L114 21 L118 78 Q114 126 62 148 Q10 126 6 78 L10 21 Z"
              fill={`url(#${tauntStoneId})`}
              stroke="#24211d"
              strokeWidth="4.2"
              strokeLinejoin="round"
            />
            <path
              d="M62 11 L106 27 L109 76 Q106 118 62 138 Q18 118 15 76 L18 27 Z"
              fill="none"
              stroke={`url(#${tauntRimId})`}
              strokeWidth="2.4"
              opacity="0.7"
            />
            {/* Top shield crest notch & side iron rivets */}
            <polygon points="56,9 68,9 62,19" fill="#d6d3d1" stroke="#292524" strokeWidth="1.2" />
            <circle cx="19" cy="34" r="2.6" fill="#e7e5e4" stroke="#292524" strokeWidth="1" />
            <circle cx="105" cy="34" r="2.6" fill="#e7e5e4" stroke="#292524" strokeWidth="1" />
            <circle cx="18" cy="84" r="2.6" fill="#e7e5e4" stroke="#292524" strokeWidth="1" />
            <circle cx="106" cy="84" r="2.6" fill="#e7e5e4" stroke="#292524" strokeWidth="1" />
          </svg>
        )}

        {/* Golden ornate winged dragon crown crest */}
        {isGolden && <GoldenDragonCrest className="hs-golden-dragon-crest" />}

        {/* Magnetic target electric cyan halo ring */}
        {magneticTarget && <div className="hs-magnetic-target-ring" />}

        {/* Shop triple-ready golden aura + badge */}
        {tripleReady && <div className="hs-triple-ready-ring" />}
        {tripleReady && <div className="hs-triple-ready-badge">{t('★ 三连', '★ Triple')}</div>}
        {darkmoonTicket && <div className="hs-darkmoon-ticket-badge">{t('🎟️ 奖券', '🎟️ Prize')}</div>}

        {/* Conditional trigger glow (e.g. 蓝壳始祖龟 lost last combat -> 5 gold) */}
        {!tripleReady && conditionGlow && <div className="hs-condition-glow-ring" />}
        {!tripleReady && conditionGlow && conditionBadge && <div className="hs-condition-glow-badge">{conditionBadge}</div>}

        {/* Main Oval Frame + Art */}
        <div className="hs-token-oval-frame">
          <div className="hs-token-portrait">
            <CardArt cardId={cardId} name={name} tribe={races[0] ?? 'NEUTRAL'} />
          </div>

          {/* Stealth drifting shadow mist */}
          {hasStealth && <div className="hs-stealth-mist" />}

          {/* Resilient faceted jade-teal shimmer */}
          {hasResilient && <div className="hs-resilient-veil" />}

          {/* Windfury / Mega-Windfury animated swirling wind ribbons */}
          {hasWindfury && (
            <svg
              className={`hs-windfury-arcs ${hasMegaWindfury ? 'mega' : ''}`}
              viewBox="0 0 100 128"
              aria-hidden="true"
            >
              <path
                className="wf-ribbon r1"
                d="M8 38 Q48 10 92 36"
                fill="none"
                stroke={hasMegaWindfury ? 'rgba(254,240,138,0.9)' : 'rgba(255,255,255,0.82)'}
                strokeWidth={hasMegaWindfury ? '3.4' : '2.6'}
                strokeLinecap="round"
              />
              <path
                className="wf-ribbon r2"
                d="M10 82 Q52 108 92 78"
                fill="none"
                stroke={hasMegaWindfury ? 'rgba(254,240,138,0.85)' : 'rgba(241,245,249,0.72)'}
                strokeWidth={hasMegaWindfury ? '3.1' : '2.2'}
                strokeLinecap="round"
              />
              <path
                className="wf-ribbon r3"
                d="M18 58 Q50 42 84 62"
                fill="none"
                stroke="rgba(224,242,254,0.58)"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          )}

          {/* Golden animated shimmer sweep */}
          {isGolden && <div className="hs-golden-sheen" />}

          {/* Cant-Attack subtle iron chain bar */}
          {hasCantAttack && (
            <svg className="hs-cant-attack-chains" viewBox="0 0 100 128" aria-hidden="true">
              <line x1="8" y1="22" x2="92" y2="106" stroke="#334155" strokeWidth="4" strokeDasharray="7 5" opacity="0.72" />
              <line x1="92" y1="22" x2="8" y2="106" stroke="#334155" strokeWidth="4" strokeDasharray="7 5" opacity="0.72" />
            </svg>
          )}
        </div>

        {/* Magnetic electric cyan side arcs */}
        {hasMagnetic && (
          <svg className="hs-magnetic-sparks" viewBox="0 0 116 140" aria-hidden="true">
            <path d="M9 52 L3 62 L10 68 L4 79" fill="none" stroke="#38bdf8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M107 52 L113 62 L106 68 L112 79" fill="none" stroke="#38bdf8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}

        {/* Divine Shield Glossy Iridescent Bubble Dome with orbiting gloss */}
        {hasDS && (
          <div className="hs-ds-bubble">
            <div className="hs-ds-orbit" />
          </div>
        )}

        {/* Reborn Crackling Cyan Energy Aura Ring */}
        {hasReborn && <div className="hs-reborn-ring" />}

        {/* Frozen Faceted Crystalline Ice Shard Overlay */}
        {frozen && (
          <svg className="hs-ice-overlay" viewBox="0 0 114 142" aria-hidden="true">
            <ellipse cx="57" cy="71" rx="50" ry="64" fill="rgba(96,165,250,0.2)" stroke="#bae6fd" strokeWidth="3.2" />
            <polygon points="5,38 23,14 33,44 14,62" fill="rgba(186,230,253,0.74)" stroke="#f0f9ff" strokeWidth="1.3" />
            <polygon points="109,40 90,15 81,46 100,66" fill="rgba(147,197,253,0.72)" stroke="#f0f9ff" strokeWidth="1.3" />
            <polygon points="16,108 38,94 46,122 25,130" fill="rgba(224,242,254,0.72)" stroke="#f0f9ff" strokeWidth="1.3" />
            <polygon points="97,108 75,94 67,122 89,130" fill="rgba(191,219,254,0.72)" stroke="#f0f9ff" strokeWidth="1.3" />
            <line x1="28" y1="30" x2="72" y2="96" stroke="rgba(255,255,255,0.42)" strokeWidth="2" />
            <line x1="76" y1="28" x2="48" y2="80" stroke="rgba(255,255,255,0.34)" strokeWidth="1.5" />
          </svg>
        )}

        {/* Top-left Sculpted 5-Point Tavern Star */}
        {showTierBadge && <TavernStarBadge tier={tier} size={badgeSize} className="hs-token-star-pos" />}

        {/* Top-right Sculpted Gold Coin Cost */}
        {costBadge !== undefined && <CardCoinBadge cost={costBadge} size={badgeSize} className="hs-token-coin-pos" />}

        {/* Subtle Resilient jade hexagon crest top-left if not showing tier */}
        {hasResilient && !showTierBadge && (
          <div className="hs-token-resilient-badge" title={t('坚韧：受攻击伤害减半（向上取整）', 'Resilient: Takes half damage from attacks (rounded up)')}>
            <svg viewBox="0 0 24 24" className="hs-emblem-svg" aria-hidden="true">
              <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="#0d9488" stroke="#99f6e4" strokeWidth="2" />
            </svg>
            <span>{t('韧', 'Rs')}</span>
          </div>
        )}

        {/* Unobtrusive curved name micro-ribbon */}
        <div className="hs-token-name-ribbon" title={name}>
          {name}
        </div>
        {isMorphedZerus && (
          <div className="hs-token-shift-badge" title={t('变幻（时空扭曲泽鲁斯）：每回合开始时变形', 'Shifting (Timewarped Zerus): Transforms each turn')}>
            {t('变幻', 'Shift')}
          </div>
        )}

        {/* Bottom-Center Multi-Medallion Keyword Bar */}
        {medallions.length > 0 && <div className="hs-token-medallion-row">{medallions}</div>}

        {/* Bottom-Left Sculpted Sword Attack Badge */}
        <AttackSwordBadge value={eff.attack} buffed={atkBuffed} size={badgeSize} className="hs-token-atk-pos" />

        {/* Bottom-Right Sculpted Crimson Blood-Drop Health Badge */}
        <HealthDropBadge
          value={eff.health}
          buffed={hpBuffed}
          damaged={hpDamaged}
          size={badgeSize}
          className="hs-token-hp-pos"
        />

        {/* Combat Damage Splash */}
        {damagePopup !== undefined && damagePopup !== null && damagePopup > 0 && (
          <div className="hs-dmg-splash">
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

        {/* Combat Keyword VFX Burst */}
        {vfxType === 'SHIELD_BREAK' && <div className="hs-vfx-shield-break" />}
        {vfxType === 'VENOM_KILL' && <div className="hs-vfx-venom" />}
        {vfxType === 'DEATHRATTLE' && <div className="hs-vfx-deathrattle">☠</div>}
        {vfxType === 'REBORN' && <div className="hs-vfx-reborn" />}
        {vfxType === 'BUFF' && <div className="hs-vfx-buff" />}
      </div>
    );
  },
);

MinionToken.displayName = 'MinionToken';
