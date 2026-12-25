import React from 'react';
import { useLanguage } from '../i18n';
import { CardArt } from './CardArt';

export interface DiceRollVfx {
  id: number;
  roll: number; // 1..6
  label?: string;
}

export interface TripleBurstVfx {
  id: number;
}

export interface UpgradeBurstVfx {
  id: number;
  tier: number;
}

export interface PointBurstVfx {
  id: number;
  x: number;
  y: number;
  kind: 'spell' | 'bloodgem' | 'heropower' | 'magnetic' | 'deathrattle';
  label?: string;
}

export interface FlyingCoinVfx {
  id: number;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  delayMs: number;
}

export interface FloatingTextVfx {
  id: number;
  x: number;
  y: number;
  text: string;
  tone: 'buff' | 'eot-buff' | 'deathrattle' | 'keyword' | 'gold' | 'magnetic';
  delayMs?: number;
}

export interface BattlecryVfx {
  id: number;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  multiplier: number;
  label?: string;
}

export interface WisdomballVfx {
  id: number;
  title: string;
  subtitle: string;
}

export interface RandomSpellCastItem {
  cardId: string;
  name: string;
  text: string;
  cost: number;
  targetName: string;
  repeat: number;
}

export interface RandomSpellCastVfx {
  id: number;
  sourceName: string;
  spells: RandomSpellCastItem[];
}

export interface EndOfTurnLightningVfx {
  id: number;
  x: number;
  y: number;
  name?: string;
  multiplier: number;
  delayMs: number;
}

interface VfxOverlayProps {
  diceRoll: DiceRollVfx | null;
  tripleBurst: TripleBurstVfx | null;
  upgradeBurst: UpgradeBurstVfx | null;
  wisdomball?: WisdomballVfx | null;
  randomSpellCast?: RandomSpellCastVfx | null;
  pointBursts: PointBurstVfx[];
  flyingCoins: FlyingCoinVfx[];
  floatingTexts: FloatingTextVfx[];
  battlecries?: BattlecryVfx[];
  endOfTurnBolts?: EndOfTurnLightningVfx[];
}

/** Final 3D cube rotation (deg) so the rolled face (1..6) faces the viewer cleanly */
const DICE_FINAL_ROTATION: Record<number, { rx: number; ry: number }> = {
  1: { rx: 0, ry: 0 },
  2: { rx: -90, ry: 0 },
  3: { rx: 0, ry: -90 },
  4: { rx: 0, ry: 90 },
  5: { rx: 90, ry: 0 },
  6: { rx: 0, ry: 180 },
};

/** 3x3 grid pip positions (0..8) for each die face */
const DICE_PIPS: Record<number, number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

const DieFace: React.FC<{ face: number; className: string }> = ({ face, className }) => {
  const pips = DICE_PIPS[face] ?? [4];
  return (
    <div className={`hs-die-face ${className}`}>
      {Array.from({ length: 9 }, (_, i) => (
        <span
          key={i}
          className={
            pips.includes(i)
              ? `hs-die-pip ${face === 1 ? 'is-ace' : ''}`
              : 'hs-die-pip-empty'
          }
        />
      ))}
    </div>
  );
};

export const VfxOverlay: React.FC<VfxOverlayProps> = ({
  diceRoll,
  tripleBurst,
  upgradeBurst,
  wisdomball = null,
  randomSpellCast = null,
  pointBursts,
  flyingCoins,
  floatingTexts,
  battlecries = [],
  endOfTurnBolts = [],
}) => {
  const { t } = useLanguage();
  const finalRot = diceRoll ? DICE_FINAL_ROTATION[Math.min(6, Math.max(1, diceRoll.roll))] ?? DICE_FINAL_ROTATION[1] : null;

  return (
    <div className="hs-vfx-layer" aria-hidden="true">
      {/* 1. Snake Eyes 3D Casino Dice Roll */}
      {diceRoll && finalRot && (
        <div key={diceRoll.id} className="hs-dice-stage">
          <div className="hs-dice-shadow" />
          <div className="hs-dice-shockwave" />
          <div className="hs-dice-scene">
            <div
              className="hs-die-cube"
              style={
                {
                  '--rx-end': `${finalRot.rx + 720}deg`,
                  '--ry-end': `${finalRot.ry + 1080}deg`,
                } as React.CSSProperties
              }
            >
              <DieFace face={1} className="f-front" />
              <DieFace face={6} className="f-back" />
              <DieFace face={3} className="f-right" />
              <DieFace face={4} className="f-left" />
              <DieFace face={2} className="f-top" />
              <DieFace face={5} className="f-bottom" />
            </div>
          </div>
          <div className="hs-dice-sparkles">
            {Array.from({ length: 10 }, (_, idx) => (
              <span
                key={idx}
                className="hs-vfx-spark"
                style={{ '--ang': `${idx * 36}deg` } as React.CSSProperties}
              />
            ))}
          </div>
          <div className="hs-dice-callout">
            <div className="hs-dice-callout-main">{t(`🎲 掷出 ${diceRoll.roll} 点！`, `🎲 Rolled a ${diceRoll.roll}!`)}</div>
            <div className="hs-dice-callout-sub">
              {t(`+${diceRoll.roll} 铸币 · 冷却 ${diceRoll.roll} 回合`, `+${diceRoll.roll} Gold · Cooldown ${diceRoll.roll} Turn(s)`)}
            </div>
          </div>
        </div>
      )}

      {/* 2. Golden Triple Celebration */}
      {tripleBurst && (
        <div key={tripleBurst.id} className="hs-triple-vfx-stage">
          <div className="hs-triple-vfx-rays" />
          <div className="hs-triple-vfx-ring r1" />
          <div className="hs-triple-vfx-ring r2" />
          <div className="hs-triple-vfx-sparks">
            {Array.from({ length: 12 }, (_, idx) => (
              <span
                key={idx}
                className="hs-vfx-spark gold"
                style={{ '--ang': `${idx * 30}deg` } as React.CSSProperties}
              />
            ))}
          </div>
          <div className="hs-triple-vfx-banner">{t('✦ 金色三连！✦', '✦ GOLDEN TRIPLE! ✦')}</div>
        </div>
      )}

      {/* 3. Tavern Upgrade Celebration */}
      {upgradeBurst && (
        <div key={upgradeBurst.id} className="hs-upgrade-vfx-stage">
          <div className="hs-upgrade-vfx-ring" />
          <div className="hs-upgrade-vfx-banner">{t(`★ 升至 ${upgradeBurst.tier} 级酒馆 ★`, `★ TAVERN TIER ${upgradeBurst.tier} ★`)}</div>
        </div>
      )}

      {/* 3b. Khadgar's Wisdomball Helpful Refresh Arcane Surge */}
      {wisdomball && (
        <div key={wisdomball.id} className="hs-wisdomball-vfx-stage">
          <div className="hs-wb-wash" />
          <div className="hs-wb-orb-wrap">
            <div className="hs-wb-rune-ring r1" />
            <div className="hs-wb-rune-ring r2" />
            <div className="hs-wb-orb-core">
              <div className="hs-wb-orb-eye" />
            </div>
            <div className="hs-wb-sparks">
              {Array.from({ length: 14 }, (_, idx) => (
                <span
                  key={idx}
                  className="hs-wb-spark"
                  style={{ '--ang': `${Math.round((idx * 360) / 14)}deg` } as React.CSSProperties}
                />
              ))}
            </div>
          </div>
          <div className="hs-wb-banner">
            <div className="hs-wb-banner-title">{t(`🔮 神奇的智慧之球 · ${wisdomball.title}`, `🔮 Wondrous Wisdomball · ${wisdomball.title}`)}</div>
            <div className="hs-wb-banner-sub">{wisdomball.subtitle}</div>
          </div>
        </div>
      )}

      {/* 4. Targeted Point Bursts (Spell / Blood Gem / Hero Power / Magnetic / Deathrattle) */}
      {pointBursts.map((b) => (
        <div
          key={b.id}
          className={`hs-point-burst kind-${b.kind}`}
          style={{ left: b.x, top: b.y }}
        >
          <div className="hs-pb-ring" />
          <div className="hs-pb-core" />
          <div className="hs-pb-sparks">
            {Array.from({ length: 8 }, (_, idx) => (
              <span
                key={idx}
                className="hs-pb-shard"
                style={{ '--ang': `${idx * 45}deg` } as React.CSSProperties}
              />
            ))}
          </div>
          {b.label && <div className="hs-pb-label">{b.label}</div>}
        </div>
      ))}

      {/* 5. Flying Gold Coins arcing into the Gold Tray */}
      {flyingCoins.map((c) => (
        <div
          key={c.id}
          className="hs-flying-coin"
          style={
            {
              left: c.startX,
              top: c.startY,
              '--dx': `${c.dx}px`,
              '--dy': `${c.dy}px`,
              animationDelay: `${c.delayMs}ms`,
            } as React.CSSProperties
          }
        >
          <span>$</span>
        </div>
      ))}

      {/* 6. Simultaneous Floating Board Stat/Keyword/Deathrattle Popups */}
      {floatingTexts.map((ft) => (
        <div
          key={ft.id}
          className={`hs-float-text tone-${ft.tone}`}
          style={{
            left: ft.x,
            top: ft.y,
            animationDelay: `${ft.delayMs ?? 0}ms`,
          }}
        >
          {ft.text}
        </div>
      ))}

      {/* 7. Hearthstone-style Battlecry Roar Shockwave + Optional Target Beam */}
      {battlecries.map((bc) => {
        const hasTarget = bc.targetX !== undefined && bc.targetY !== undefined;
        const midX = hasTarget ? (bc.x + bc.targetX!) / 2 : bc.x;
        const midY = hasTarget ? Math.min(bc.y, bc.targetY!) - 58 : bc.y;
        return (
          <React.Fragment key={bc.id}>
            <div className={`hs-bc-stage ${bc.multiplier > 1 ? 'is-multi' : ''}`} style={{ left: bc.x, top: bc.y }}>
              <div className="hs-bc-rays" />
              <div className="hs-bc-flash" />
              <div className="hs-bc-ring r1" />
              <div className="hs-bc-ring r2" />
              {bc.multiplier >= 2 && <div className="hs-bc-ring r3" />}
              <div className="hs-bc-sparks">
                {Array.from({ length: 12 }, (_, idx) => (
                  <span
                    key={idx}
                    className="hs-bc-spark"
                    style={{ '--ang': `${idx * 30}deg` } as React.CSSProperties}
                  />
                ))}
              </div>
              <div className="hs-bc-banner">
                {t('📣 战吼', '📣 Battlecry')}{bc.multiplier > 1 ? ` ×${bc.multiplier}` : ''}
                {bc.label ? ` · ${bc.label}` : ''}
              </div>
            </div>
            {hasTarget && (
              <svg className="hs-bc-beam-svg" viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`}>
                <defs>
                  <linearGradient id={`bcGrad_${bc.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#fde047" />
                    <stop offset="50%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#fef08a" />
                  </linearGradient>
                </defs>
                <path
                  className="hs-bc-beam-glow"
                  d={`M ${bc.x} ${bc.y} Q ${midX} ${midY} ${bc.targetX} ${bc.targetY}`}
                  stroke={`url(#bcGrad_${bc.id})`}
                />
                <path
                  className="hs-bc-beam-core"
                  d={`M ${bc.x} ${bc.y} Q ${midX} ${midY} ${bc.targetX} ${bc.targetY}`}
                />
              </svg>
            )}
            {hasTarget && (
              <div className="hs-bc-target-hit" style={{ left: bc.targetX, top: bc.targetY }}>
                <div className="hs-bc-target-ring" />
              </div>
            )}
          </React.Fragment>
        );
      })}

      {/* 8. Hearthstone-style End-of-Turn Lightning Bolt Trigger beneath minion */}
      {endOfTurnBolts.map((bolt) => (
        <div
          key={bolt.id}
          className={`hs-eot-lightning-stage ${bolt.multiplier > 1 ? 'is-multi' : ''}`}
          style={{
            left: bolt.x,
            top: bolt.y,
            animationDelay: `${bolt.delayMs}ms`,
          }}
        >
          <div className="hs-eot-bolt-glow" style={{ animationDelay: `${bolt.delayMs}ms` }} />
          <div className="hs-eot-bolt-ring" style={{ animationDelay: `${bolt.delayMs}ms` }} />
          <svg
            viewBox="0 0 40 48"
            className="hs-eot-bolt-svg"
            style={{ animationDelay: `${bolt.delayMs}ms` }}
            aria-hidden="true"
          >
            <path
              d="M24 2 L6 26 H19 L15 46 L34 20 H21 Z"
              fill="#fde047"
              stroke="#451a03"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            <path
              d="M22.5 8 L11 23 H20.5 L18 37 L29 22 H19.5 Z"
              fill="#fef9c3"
              opacity="0.92"
            />
          </svg>
          {bolt.multiplier > 1 && (
            <div className="hs-eot-bolt-mult" style={{ animationDelay: `${bolt.delayMs}ms` }}>
              ×{bolt.multiplier}
            </div>
          )}
        </div>
      ))}

      {/* 9. Hearthstone-style Random Spell Cast Showcase (e.g., 剧烈生长 BG37_901) */}
      {randomSpellCast && randomSpellCast.spells.length > 0 && (
        <div key={randomSpellCast.id} className="hs-random-spell-vfx-stage">
          <div className="hs-random-spell-header">
            {t(
              `✨ ${randomSpellCast.sourceName} · 随机施放 ${randomSpellCast.spells.length} 个酒馆法术`,
              `✨ ${randomSpellCast.sourceName} · Cast ${randomSpellCast.spells.length} Random Tavern Spell(s)`,
            )}
          </div>
          <div className="hs-random-spell-row">
            {randomSpellCast.spells.map((sp, idx) => (
              <div
                key={`${sp.cardId}_${idx}`}
                className={`hs-random-spell-card ${sp.repeat > 1 ? 'is-doubled' : ''}`}
                style={{ animationDelay: `${idx * 240}ms` }}
              >
                <div className="hs-random-spell-art-wrap">
                  <CardArt cardId={sp.cardId} name={sp.name} className="hs-random-spell-art" />
                  <div className="hs-random-spell-cost">{sp.cost}</div>
                  {sp.repeat > 1 && <div className="hs-random-spell-repeat">{t(`巴琳达 ×${sp.repeat}`, `Balinda ×${sp.repeat}`)}</div>}
                </div>
                <div className="hs-random-spell-body">
                  <div className="hs-random-spell-name">{sp.name}</div>
                  <div className="hs-random-spell-desc">{sp.text}</div>
                  <div className="hs-random-spell-target">➜ {sp.targetName}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
