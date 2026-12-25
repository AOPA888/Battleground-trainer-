import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createMinionInstance } from '../engine/enchantments';
import type { ActiveCatalog, CombatResult, MinionInstance, OddsSimulationResult, PlayerState } from '../engine/types';
import { locCombatEvent, locHeroName, useLanguage } from '../i18n';
import { sfx } from '../utils/sfx';
import { HeroPlaque } from './HeroPlaque';
import { MinionToken } from './MinionToken';
import { OddsBar } from './OddsBar';

interface CombatStageProps {
  combat: CombatResult;
  catalog: ActiveCatalog;
  human: PlayerState;
  enemyPlayer: PlayerState | null;
  enemyName: string;
  speed: 1 | 2 | 4;
  odds: OddsSimulationResult | null;
  oddsLoading: boolean;
  showOdds: boolean;
  onSpeedChange: (s: 1 | 2 | 4) => void;
  onActiveEventChange: (idx: number) => void;
  onInspectMinion?: (minion: MinionInstance, owner: PlayerState | undefined, x: number, y: number) => void;
  onLeaveMinion?: () => void;
  onFinish: () => void;
}

interface LungeVector {
  uid: string;
  dx: number;
  dy: number;
}

interface MissileState {
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  launched: boolean;
}

export const CombatStage: React.FC<CombatStageProps> = ({
  combat,
  catalog,
  human,
  enemyPlayer,
  enemyName,
  speed,
  odds,
  oddsLoading,
  showOdds,
  onSpeedChange,
  onActiveEventChange,
  onInspectMinion,
  onLeaveMinion,
  onFinish,
}) => {
  const { lang, t } = useLanguage();
  const buildInspectMinion = (
    snap: CombatResult['events'][number]['boardA'][number],
    owner: PlayerState | null,
  ): MinionInstance => {
    const orig = owner?.board.find((bm) => (snap.originUid && bm.uid === snap.originUid) || bm.uid === snap.uid);
    if (orig) {
      return {
        ...orig,
        permanentEnchantments: [...orig.permanentEnchantments],
      };
    }
    const inst = createMinionInstance(snap.uid, catalog, snap.cardId, snap.isGolden);
    inst.baseAttack = snap.attack;
    inst.baseHealth = snap.maxHealth;
    inst.baseKeywords = [...snap.keywords];
    return inst;
  };
  const [visualIdx, setVisualIdx] = useState(0);
  const [lunge, setLunge] = useState<LungeVector | null>(null);
  const [shake, setShake] = useState(false);
  const [missile, setMissile] = useState<MissileState | null>(null);
  const [heroHitSide, setHeroHitSide] = useState<'A' | 'B' | null>(null);

  const tokenRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const heroARef = useRef<HTMLDivElement | null>(null);
  const heroBRef = useRef<HTMLDivElement | null>(null);

  // Merge consecutive BUFF events so stat buffs animate simultaneously instead of one-by-one
  const visualSteps = useMemo(() => {
    const steps: Array<{ startIdx: number; endIdx: number; buffedUids: Set<string>; textZh: string }> = [];
    const events = combat.events;
    let i = 0;
    while (i < events.length) {
      if (events[i].type === 'BUFF') {
        let j = i;
        const buffedUids = new Set<string>();
        const sources = new Set<string>();
        while (j < events.length && events[j].type === 'BUFF') {
          const uid = events[j].targetUid ?? events[j].actorUid;
          if (uid) buffedUids.add(uid);
          const m = events[j].textZh.match(/（([^）]+)）$/);
          if (m?.[1]) sources.add(m[1]);
          j++;
        }
        const endIdx = j - 1;
        const count = endIdx - i + 1;
        const srcLabel = [...sources].slice(0, 2).join(' / ');
        const textZh =
          count === 1
            ? events[i].textZh
            : srcLabel
              ? t(`同时强化：${srcLabel}（×${count}）`, `Simultaneous Buffs: ${srcLabel} (×${count})`)
              : t(`同时强化生效（×${count}）`, `Simultaneous Buffs (×${count})`);
        steps.push({ startIdx: i, endIdx, buffedUids, textZh });
        i = j;
      } else {
        steps.push({ startIdx: i, endIdx: i, buffedUids: new Set(), textZh: events[i].textZh });
        i++;
      }
    }
    return steps;
  }, [combat.events]);

  const done = visualIdx >= Math.max(0, visualSteps.length - 1);
  const currentStep = visualSteps[Math.min(visualIdx, Math.max(0, visualSteps.length - 1))];
  const ev = currentStep ? combat.events[currentStep.endIdx] : undefined;

  useEffect(() => {
    setVisualIdx(0);
    setHeroHitSide(null);
    setMissile(null);
  }, [combat]);

  // Point-to-point real physical lunge calculation
  useLayoutEffect(() => {
    if (!ev) return;
    if (ev.type === 'ATTACK' && ev.actorUid && ev.targetUid) {
      const aEl = tokenRefs.current.get(ev.actorUid);
      const tEl = tokenRefs.current.get(ev.targetUid);
      if (aEl && tEl) {
        const ar = aEl.getBoundingClientRect();
        const tr = tEl.getBoundingClientRect();
        const dx = (tr.left + tr.width / 2) - (ar.left + ar.width / 2);
        const dy = (tr.top + tr.height / 2) - (ar.top + ar.height / 2);
        setLunge({ uid: ev.actorUid, dx: dx * 0.72, dy: dy * 0.72 });
        setShake(true);
        const t = window.setTimeout(() => {
          setLunge(null);
          setShake(false);
        }, speed === 4 ? 110 : 210);
        return () => window.clearTimeout(t);
      }
    }
    setLunge(null);

    if (ev.type === 'HERO_DAMAGE' && ev.side && ev.value && ev.value > 0) {
      const srcEl = ev.side === 'B' ? heroARef.current : heroBRef.current;
      const dstEl = ev.side === 'B' ? heroBRef.current : heroARef.current;
      if (srcEl && dstEl) {
        const sr = srcEl.getBoundingClientRect();
        const dr = dstEl.getBoundingClientRect();
        const sx = sr.left + sr.width / 2;
        const sy = sr.top + sr.height / 2;
        const dx = dr.left + dr.width / 2 - sx;
        const dy = dr.top + dr.height / 2 - sy;
        setMissile({ startX: sx, startY: sy, dx, dy, launched: false });
        const raf = requestAnimationFrame(() => {
          setMissile((prev) => (prev ? { ...prev, launched: true } : null));
        });
        const hitDelay = speed === 1 ? 360 : speed === 2 ? 210 : 110;
        const hitTimer = window.setTimeout(() => {
          setHeroHitSide(ev.side ?? null);
          setMissile(null);
          sfx.hit();
        }, hitDelay);
        return () => {
          cancelAnimationFrame(raf);
          window.clearTimeout(hitTimer);
        };
      }
      setHeroHitSide(ev.side);
    }
    return undefined;
  }, [visualIdx, ev, speed]);

  useEffect(() => {
    if (currentStep) onActiveEventChange(currentStep.endIdx);
    if (!ev) return;
    if (ev.type === 'ATTACK') sfx.playAttack(ev.value ?? 3);
    else if (ev.type === 'SHIELD_BREAK') sfx.shieldBreak();
    else if (ev.type === 'VENOM_KILL') sfx.venom();
    else if (ev.type === 'DEATHRATTLE') sfx.deathrattle();
    else if (ev.type === 'REBORN') sfx.reborn();
    else if (ev.type === 'BUFF' || ev.type === 'START_OF_COMBAT') sfx.buff();
    else if (ev.type === 'DEATH') sfx.death();
    else if (ev.type === 'HERO_DAMAGE') sfx.heroHit();
    else if (ev.type === 'COMBAT_END') {
      if (combat.winnerId === combat.playerAId) {
        sfx.victory();
        sfx.playBob('bobWin', { force: true });
      } else if (combat.winnerId !== null) {
        sfx.defeat();
        sfx.playBob('bobLoss', { force: true });
      }
    }
  }, [visualIdx, currentStep, ev, combat, onActiveEventChange]);

  useEffect(() => {
    if (done) return;
    const baseMs = speed === 1 ? 680 : speed === 2 ? 340 : 155;
    const timer = window.setTimeout(() => {
      setVisualIdx((prev) => Math.min(visualSteps.length - 1, prev + 1));
    }, baseMs);
    return () => window.clearTimeout(timer);
  }, [visualIdx, speed, done, visualSteps.length]);

  const humanHeroDef = catalog.heroById[human.heroId];
  const enemyHeroId = enemyPlayer?.heroId ?? '';
  const enemyHeroName = enemyPlayer ? locHeroName(enemyPlayer.heroId, enemyName, lang) : enemyName;

  const setTokenRef = (uid: string) => (el: HTMLDivElement | null) => {
    if (el) tokenRefs.current.set(uid, el);
    else tokenRefs.current.delete(uid);
  };

  return (
    <div className={`bg-arena-surface hs-combat-arena ${shake ? 'arena-shake' : ''}`}>
      {/* TOP ENEMY HERO + HDT ODDS BAR */}
      <div className="hs-combat-top-stage">
        <div className="hs-combat-enemy-hero-wrap">
          <HeroPlaque
            ref={heroBRef}
            cardId={enemyHeroId}
            name={enemyHeroName}
            health={enemyPlayer?.health}
            armor={enemyPlayer?.armor ?? 0}
            infiniteHealth={enemyPlayer?.infiniteHealth}
            tier={enemyPlayer?.tavernTier}
            size="md"
            isDamagedFlash={heroHitSide === 'B'}
            damagePopup={heroHitSide === 'B' ? combat.cappedDamage : null}
          />
        </div>
        {showOdds && <OddsBar odds={odds} loading={oddsLoading} />}
      </div>

      {/* ENEMY BOARD */}
      <div className="hs-board-zone">
        {ev && ev.boardB.length > 0 ? (
          ev.boardB.map((m) => {
            const isLunge = lunge?.uid === m.uid;
            const dmgVal = ev.type === 'DAMAGE' && ev.targetUid === m.uid ? ev.value : null;
            const vfx =
              ev.targetUid === m.uid && ev.type === 'SHIELD_BREAK'
                ? 'SHIELD_BREAK'
                : ev.targetUid === m.uid && ev.type === 'VENOM_KILL'
                  ? 'VENOM_KILL'
                  : ev.actorUid === m.uid && ev.type === 'DEATHRATTLE'
                    ? 'DEATHRATTLE'
                    : ev.actorUid === m.uid && ev.type === 'REBORN'
                      ? 'REBORN'
                      : currentStep?.buffedUids.has(m.uid)
                        ? 'BUFF'
                        : null;
            return (
              <MinionToken
                key={m.uid}
                ref={setTokenRef(m.uid)}
                combatUid={m.uid}
                snapshot={m}
                catalog={catalog}
                inCombat
                damagePopup={dmgVal}
                vfxType={vfx}
                onMouseEnter={(e) => onInspectMinion?.(buildInspectMinion(m, enemyPlayer), enemyPlayer ?? undefined, e.clientX, e.clientY)}
                onMouseMove={(e) => onInspectMinion?.(buildInspectMinion(m, enemyPlayer), enemyPlayer ?? undefined, e.clientX, e.clientY)}
                onMouseLeave={() => onLeaveMinion?.()}
                lungeStyle={
                  isLunge
                    ? { transform: `translate(${lunge.dx}px, ${lunge.dy}px) scale(1.16)`, zIndex: 50, transition: 'transform 0.14s ease-out' }
                    : { transition: 'transform 0.18s ease' }
                }
              />
            );
          })
        ) : (
          <div className="hs-zone-hint">{t('敌方已空场', 'Enemy Board Empty')}</div>
        )}
      </div>

      {/* CENTER DIVIDER + LIVE EVENT PILL */}
      <div className="bg-board-divider">
        <div className="bg-board-divider-line" />
        <div className="hs-combat-event-toast" style={{ position: 'absolute' }}>
          {locCombatEvent(currentStep?.textZh ?? t('战斗进行中...', 'Combat in progress...'), lang)}
        </div>
      </div>

      {/* PLAYER BOARD */}
      <div className="hs-board-zone">
        {ev && ev.boardA.length > 0 ? (
          ev.boardA.map((m) => {
            const isLunge = lunge?.uid === m.uid;
            const dmgVal = ev.type === 'DAMAGE' && ev.targetUid === m.uid ? ev.value : null;
            const vfx =
              ev.targetUid === m.uid && ev.type === 'SHIELD_BREAK'
                ? 'SHIELD_BREAK'
                : ev.targetUid === m.uid && ev.type === 'VENOM_KILL'
                  ? 'VENOM_KILL'
                  : ev.actorUid === m.uid && ev.type === 'DEATHRATTLE'
                    ? 'DEATHRATTLE'
                    : ev.actorUid === m.uid && ev.type === 'REBORN'
                      ? 'REBORN'
                      : currentStep?.buffedUids.has(m.uid)
                        ? 'BUFF'
                        : null;
            return (
              <MinionToken
                key={m.uid}
                ref={setTokenRef(m.uid)}
                combatUid={m.uid}
                snapshot={m}
                catalog={catalog}
                inCombat
                damagePopup={dmgVal}
                vfxType={vfx}
                onMouseEnter={(e) => onInspectMinion?.(buildInspectMinion(m, human), human, e.clientX, e.clientY)}
                onMouseMove={(e) => onInspectMinion?.(buildInspectMinion(m, human), human, e.clientX, e.clientY)}
                onMouseLeave={() => onLeaveMinion?.()}
                lungeStyle={
                  isLunge
                    ? { transform: `translate(${lunge.dx}px, ${lunge.dy}px) scale(1.16)`, zIndex: 50, transition: 'transform 0.14s ease-out' }
                    : { transition: 'transform 0.18s ease' }
                }
              />
            );
          })
        ) : (
          <div className="hs-zone-hint">{t('我方已空场', 'Your Board Empty')}</div>
        )}
      </div>

      {/* BOTTOM PLAYER HERO */}
      <div className="hs-bottom-stage hs-combat-bottom-stage">
        <div className="hs-combat-player-hero-wrap">
          <HeroPlaque
            ref={heroARef}
            cardId={human.heroId}
            name={locHeroName(human.heroId, humanHeroDef?.name ?? t('你', 'You'), lang)}
            health={human.health}
            armor={human.armor}
            tier={human.tavernTier}
            size="lg"
            isDamagedFlash={heroHitSide === 'A'}
            damagePopup={heroHitSide === 'A' ? combat.cappedDamage : null}
          />
        </div>
      </div>

      {/* RIGHT-CENTER COMBAT ACTION BUTTON */}
      <div className="hs-end-turn-anchor">
        <div className="hs-end-turn-socket">
          <button
            className={`hs-end-turn-btn ${done ? 'ready-glow' : ''}`}
            onMouseEnter={() => sfx.hover()}
            onClick={() => {
              sfx.buttonClick();
              if (done) onFinish();
              else setVisualIdx(Math.max(0, visualSteps.length - 1));
            }}
          >
            {done ? t('继续招揽', 'Continue') : t('跳过战斗', 'Skip Combat')}
          </button>
        </div>
        <div className="hs-speed-stack">
          {([1, 2, 4] as const).map((s) => (
            <button
              key={s}
              className={`btn-sm ${speed === s ? 'btn-primary' : ''}`}
              style={{ padding: '2px 6px', fontSize: 10 }}
              onClick={() => {
                sfx.buttonClick();
                onSpeedChange(s);
              }}
            >
              {s}x
            </button>
          ))}
        </div>
        <span style={{ fontSize: 10, color: '#e5d4b3', textShadow: '0 1px 3px #000' }}>
          {Math.min(visualIdx + 1, visualSteps.length)}/{visualSteps.length}
        </span>
      </div>

      {/* HERO DAMAGE FIREBALL MISSILE */}
      {missile && (
        <div
          className="hs-hero-missile"
          style={{
            left: missile.startX - 11,
            top: missile.startY - 11,
            transform: missile.launched ? `translate(${missile.dx}px, ${missile.dy}px) scale(1.4)` : 'translate(0, 0) scale(0.8)',
          }}
        />
      )}
    </div>
  );
};
