import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getActiveCatalog } from './data/catalogLoader';
import { runAiRecruitTurn } from './engine/ai';
import { COLORFUL_WHELP_SET, KEYWORD_LABELS_ZH, MAX_BOARD_SIZE, TRIBE_COLORS, TRIBE_LABELS_ZH, getDamageCap } from './engine/constants';
import { AKAZ_SECRET_BY_ID } from './engine/scripts/heroesSpecial6';
import {
  computeEffectiveStats,
  getAttachedDeathrattleDescriptions,
  getBattlecryMultiplier,
  getEffectiveHeroId,
  getEndOfTurnMultiplier,
  getMinionName,
  hasKeyword,
  hasTribe,
} from './engine/enchantments';
import {
  continueApmPracticeAfterVictory,
  createMatch,
  endHumanRecruitAndRunCombats,
  finishCombatAndAdvanceTurn,
  getHumanOpponent,
  selectHumanHero,
} from './engine/match';
import {
  activateMinionAbility,
  applyCustomShop,
  buyOffer,
  getBattlecryTargetRequirement,
  getHeroPowerEffectiveCost,
  getOfferEffectiveCost,
  getRefreshEffectiveCost,
  getUpgradeEffectiveCost,
  hasAnyValidTarget,
  isValidTarget,
  playHandCard,
  refreshShop,
  reorderBoard,
  previewEndOfTurnSteps,
  resolvePendingChoice,
  runEndOfTurnEffects,
  sellMinion,
  toggleFreezeShop,
  upgradeTavern,
  useHeroPower,
} from './engine/recruit';
import {
  deepCloneState,
  sandboxClearBoard,
  sandboxSetPlayerStats,
  sandboxSpawnMinion,
  sandboxSpawnSpell,
} from './engine/sandbox';
import { M1_SCRIPT_REGISTRY } from './engine/scripts';
import { getBloodGemBonus, getDemonFeedQueue, getSpellStatBonus } from './engine/scripts/helpers';
import {
  buyTimewarpOffer,
  closeTimewarpSession,
  getSecondHeroPowerEffectiveCost,
  getSecondHeroPowerTargetReq,
  openTimewarpSession,
  useSecondHeroPower,
} from './engine/timewarped';
import { TRINKET_BY_ID } from './engine/trinkets';
import type {
  GameState,
  HandCard,
  MatchConfig,
  MatchHistoryEntry,
  MinionInstance,
  OddsSimulationResult,
  SavedSnapshot,
  ShopOffer,
  TargetRequirement,
} from './engine/types';
import { CardArt } from './components/CardArt';
import { CardTooltip, type TooltipPayload } from './components/CardTooltip';
import { CombatStage } from './components/CombatStage';
import { CustomShopModal } from './components/CustomShopModal';
import { DiscoverModal } from './components/DiscoverModal';
import { GameOverModal } from './components/GameOverModal';
import { TimewarpModal } from './components/TimewarpModal';
import { CardCoinBadge, HearthstoneCard, TavernStarBadge } from './components/HearthstoneCard';
import { HeroPlaque, HeroPowerCoin } from './components/HeroPlaque';
import { HeroSelectModal } from './components/HeroSelectModal';
import { LobbySidebar } from './components/LobbySidebar';
import { MinionToken } from './components/MinionToken';
import { SetupScreen } from './components/SetupScreen';
import { GoldCoinIcon, TavernFreezeButton, TavernRefreshButton, TavernUpgradeButton } from './components/TavernControls';
import { TrainingDrawer, type DrawerTab } from './components/TrainingDrawer';
import {
  VfxOverlay,
  type BattlecryVfx,
  type DiceRollVfx,
  type EndOfTurnLightningVfx,
  type FloatingTextVfx,
  type FlyingCoinVfx,
  type PointBurstVfx,
  type TripleBurstVfx,
  type RandomSpellCastItem,
  type RandomSpellCastVfx,
  type UpgradeBurstVfx,
  type WisdomballVfx,
} from './components/VfxOverlay';
import { sfx } from './utils/sfx';
import {
  appendMatchHistory,
  clearAutosave,
  loadAutosave,
  loadMatchHistory,
  loadSettings,
  loadSnapshots,
  saveAutosave,
  saveSettings,
  saveSnapshots,
} from './utils/storage';
import { locCardName, locCardText, locEngineMessage, locHeroName, locHeroPowerName, locKeyword, locTribe, useLanguage } from './i18n';
import type { OddsWorkerRequest, OddsWorkerResponse } from './workers/oddsWorker';

type DragBase = {
  pointerId?: number;
  pointerType?: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  vx: number;
  vy: number;
  tiltX: number;
  tiltY: number;
  tiltZ: number;
};

type DragState =
  | (DragBase & { kind: 'SHOP_OFFER'; offer: ShopOffer })
  | (DragBase & { kind: 'HAND_CARD'; card: HandCard })
  | (DragBase & { kind: 'BOARD_MINION'; minion: MinionInstance; fromIndex: number });

type TargetingState = {
  sourceKind: 'HAND_SPELL' | 'HAND_BATTLECRY' | 'HERO_POWER' | 'SECOND_HERO_POWER' | 'MINION_ACTIVATE';
  sourceUid: string;
  req: TargetRequirement;
  label: string;
  startX: number;
  startY: number;
  x: number;
  y: number;
  insertIndex?: number;
};

const BOB_QUOTES = [
  '欢迎来到酒馆，朋友！',
  '看起来你今天运气不错！',
  '别告诉别人，我最看好你。',
  '这套阵容很有潜力啊！',
  '需要的话，随时刷新看看。',
  '好酒好菜，尽情招募吧！',
];

const BOB_QUOTES_EN = [
  'Welcome to the Tavern, friend!',
  'Looks like luck is on your side!',
  "Don't tell the others—I'm rooting for you!",
  'That warband has real potential!',
  'Refresh anytime if you need fresh faces.',
  'Good drinks, good minions—recruit away!',
];

export default function App() {
  const { lang, isEn, toggleLang, t } = useLanguage();
  const catalog = useMemo(() => getActiveCatalog(), []);
  const initialSettings = useMemo(() => loadSettings(), []);

  const [state, setState] = useState<GameState | null>(null);
  const [undoStack, setUndoStack] = useState<GameState[]>([]);
  const [hasAutosave, setHasAutosave] = useState<boolean>(() => !!loadAutosave());
  const [snapshots, setSnapshots] = useState<SavedSnapshot[]>(() => loadSnapshots());
  const [history, setHistory] = useState<MatchHistoryEntry[]>(() => loadMatchHistory());
  const [muted, setMuted] = useState<boolean>(initialSettings.muted);
  const [sfxVolume, setSfxVolume] = useState<number>(initialSettings.sfxVolume);
  const [bgmVolume, setBgmVolume] = useState<number>(initialSettings.bgmVolume);
  const [voiceVolume, setVoiceVolume] = useState<number>(initialSettings.voiceVolume);
  const [audioMenuOpen, setAudioMenuOpen] = useState<boolean>(false);
  const [combatSpeed, setCombatSpeed] = useState<1 | 2 | 4>(initialSettings.combatSpeed);
  // Default CLOSED so players land on 100% pure unobstructed Battlegrounds board!
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('controls');
  const [tooltip, setTooltip] = useState<{ payload: TooltipPayload; x: number; y: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [bobSpeech, setBobSpeech] = useState<string | null>(null);
  const [phaseBanner, setPhaseBanner] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [targeting, setTargeting] = useState<TargetingState | null>(null);
  const [selectedBoardUid, setSelectedBoardUid] = useState<string | null>(null);
  const [hoverInsertIdx, setHoverInsertIdx] = useState<number | null>(null);
  const [hoverSellZone, setHoverSellZone] = useState<boolean>(false);
  const [hoverBuyZone, setHoverBuyZone] = useState<boolean>(false);
  const [dragOverBoard, setDragOverBoard] = useState<boolean>(false);
  const [magneticHostUid, setMagneticHostUid] = useState<string | null>(null);
  const [magneticAnchor, setMagneticAnchor] = useState<{ x: number; y: number } | null>(null);
  const prevMagUidRef = useRef<string | null>(null);
  const dragMovedRef = useRef<boolean>(false);
  const [timerRemaining, setTimerRemaining] = useState<number | null>(null);
  const [timerPaused, setTimerPaused] = useState<boolean>(false);
  const [activeCombatEventIdx, setActiveCombatEventIdx] = useState<number>(0);
  const [customShopMode, setCustomShopMode] = useState<'INITIAL' | 'REFRESH' | null>(null);
  const [refreshAnimKey, setRefreshAnimKey] = useState<number>(0);
  const [upgradeFlashKey, setUpgradeFlashKey] = useState<number>(0);
  const [brazierFlare, setBrazierFlare] = useState<{ left: number; right: number }>({ left: 0, right: 0 });
  const [floorRipples, setFloorRipples] = useState<Array<{ id: number; x: number; y: number; kind: 'sand' | 'wood' }>>([]);
  const rippleIdRef = useRef<number>(1);
  const vfxIdRef = useRef<number>(1);
  const [diceRollVfx, setDiceRollVfx] = useState<DiceRollVfx | null>(null);
  const [tripleBurstVfx, setTripleBurstVfx] = useState<TripleBurstVfx | null>(null);
  const [upgradeBurstVfx, setUpgradeBurstVfx] = useState<UpgradeBurstVfx | null>(null);
  const [wisdomballVfx, setWisdomballVfx] = useState<WisdomballVfx | null>(null);
  const [randomSpellCastVfx, setRandomSpellCastVfx] = useState<RandomSpellCastVfx | null>(null);
  const [pointBursts, setPointBursts] = useState<PointBurstVfx[]>([]);
  const [flyingCoins, setFlyingCoins] = useState<FlyingCoinVfx[]>([]);
  const [floatingTexts, setFloatingTexts] = useState<FloatingTextVfx[]>([]);
  const [battlecries, setBattlecries] = useState<BattlecryVfx[]>([]);
  const [endOfTurnBolts, setEndOfTurnBolts] = useState<EndOfTurnLightningVfx[]>([]);
  const [isEndingTurn, setIsEndingTurn] = useState<boolean>(false);
  const endingTurnRef = useRef<boolean>(false);
  const [enteringUids, setEnteringUids] = useState<Set<string>>(() => new Set());
  const [recruitBuffUids, setRecruitBuffUids] = useState<Set<string>>(() => new Set());
  const [goldTrayPulse, setGoldTrayPulse] = useState<boolean>(false);

  const [odds, setOdds] = useState<OddsSimulationResult | null>(null);
  const [oddsLoading, setOddsLoading] = useState<boolean>(false);
  const workerRef = useRef<Worker | null>(null);
  const workerReqIdRef = useRef<number>(1);
  const recordedGameOverRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const bobTimerRef = useRef<number | null>(null);
  const endTurnTimerRef = useRef<number | null>(null);
  const lastChoiceUidRef = useRef<string | null>(null);
  const stateRef = useRef<GameState | null>(null);
  stateRef.current = state;

  const cancelPendingEndTurn = useCallback(() => {
    if (endTurnTimerRef.current !== null) {
      window.clearTimeout(endTurnTimerRef.current);
      endTurnTimerRef.current = null;
    }
    endingTurnRef.current = false;
    setIsEndingTurn(false);
    setEndOfTurnBolts([]);
  }, []);

  useEffect(() => {
    return () => {
      if (endTurnTimerRef.current !== null) {
        window.clearTimeout(endTurnTimerRef.current);
        endTurnTimerRef.current = null;
      }
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (bobTimerRef.current !== null) window.clearTimeout(bobTimerRef.current);
    };
  }, []);

  const shopZoneRef = useRef<HTMLDivElement | null>(null);
  const boardZoneRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    sfx.setAudioVolumes({ muted, sfxVolume, bgmVolume, voiceVolume });
    saveSettings({ muted, combatSpeed, sfxVolume, bgmVolume, voiceVolume });
  }, [muted, combatSpeed, sfxVolume, bgmVolume, voiceVolume]);

  // Unlock Web Audio + BGM on first user pointer interaction
  useEffect(() => {
    const onFirstPointer = () => {
      sfx.unlockAudio();
      window.removeEventListener('pointerdown', onFirstPointer);
    };
    window.addEventListener('pointerdown', onFirstPointer);
    return () => window.removeEventListener('pointerdown', onFirstPointer);
  }, []);

  // Sync official Battlegrounds BGM track with match phase
  useEffect(() => {
    if (!state || state.phase === 'HERO_SELECT' || state.phase === 'GAME_OVER') {
      sfx.setBgmMode('none');
    } else if (state.phase === 'COMBAT') {
      sfx.setBgmMode('combat');
    } else {
      sfx.setBgmMode('recruit');
    }
  }, [state?.phase]);

  // Auto-play Discover sound whenever a new pending choice modal opens
  const activeHumanChoiceUid = state?.phase === 'RECRUIT'
    ? (state.players.find((p) => p.isHuman)?.pendingChoices[0]?.uid ?? null)
    : null;
  const activeHumanModalLock = state?.phase === 'RECRUIT'
    ? !!(state.players.find((p) => p.isHuman)?.pendingChoices.length || state.players.find((p) => p.isHuman)?.timewarpSession)
    : false;
  useEffect(() => {
    if (activeHumanChoiceUid && activeHumanChoiceUid !== lastChoiceUidRef.current) {
      sfx.discover();
    }
    lastChoiceUidRef.current = activeHumanChoiceUid;
  }, [activeHumanChoiceUid]);

  // Immediately cancel any active drag or targeting arrow when Discover or Timewarp modal opens
  useEffect(() => {
    if (activeHumanModalLock) {
      setDrag(null);
      setTargeting(null);
      setSelectedBoardUid(null);
      setTooltip(null);
    }
  }, [activeHumanModalLock]);

  // Sync official burning rope fuse audio (depend only on boolean so it doesn't restart every second!)
  const isRopePlaying = !!state && state.phase === 'RECRUIT' && timerRemaining !== null && timerRemaining <= 20 && !timerPaused;
  useEffect(() => {
    sfx.setRopeActive(isRopePlaying);
    return () => sfx.setRopeActive(false);
  }, [isRopePlaying]);

  useEffect(() => {
    if (!state || isEndingTurn) return;
    saveAutosave(state);
    setHasAutosave(state.phase !== 'GAME_OVER');
  }, [state, isEndingTurn]);

  // Phase transition swoop banner + Bob greeting + official phase sounds
  useEffect(() => {
    if (!state) return;
    if (state.phase === 'RECRUIT') {
      setPhaseBanner(t(`招揽阶段 · 第 ${state.turn} 回合`, `Recruit Phase · Turn ${state.turn}`));
      sfx.phaseRecruit();
      if (state.turn === 1) sfx.playBob('bobRecruit', { force: true });
      const quotes = isEn ? BOB_QUOTES_EN : BOB_QUOTES;
      const q = quotes[(state.turn - 1) % quotes.length];
      setBobSpeech(q);
      if (bobTimerRef.current) window.clearTimeout(bobTimerRef.current);
      bobTimerRef.current = window.setTimeout(() => setBobSpeech(null), 4200);
      const timer = window.setTimeout(() => setPhaseBanner(null), 1200);
      return () => window.clearTimeout(timer);
    }
    if (state.phase === 'COMBAT') {
      setPhaseBanner(t('战斗阶段', 'Combat Phase'));
      sfx.phaseCombat();
      setBobSpeech(null);
      const timer = window.setTimeout(() => setPhaseBanner(null), 1150);
      return () => window.clearTimeout(timer);
    }
    if (state.phase === 'GAME_OVER') {
      const h = state.players.find((p) => p.isHuman);
      if (h?.placement === 1) {
        sfx.victoryFirst();
        sfx.playBob('bobFirstPlace', { force: true });
      }
    }
    return undefined;
  }, [state?.phase, state?.turn]);

  // Record match history once on GAME_OVER
  useEffect(() => {
    if (!state || state.phase !== 'GAME_OVER') {
      recordedGameOverRef.current = false;
      return;
    }
    if (recordedGameOverRef.current) return;
    recordedGameOverRef.current = true;
    const human = state.players.find((p) => p.isHuman)!;
    const entry: MatchHistoryEntry = {
      id: `match_${Date.now()}`,
      finishedAt: new Date().toISOString(),
      heroId: human.heroId,
      heroName: catalog.heroById[human.heroId]?.name ?? '未知英雄',
      placement: human.placement ?? 8,
      turn: state.turn,
      aiDifficulty: state.config.aiDifficulty,
      trainingMode: state.config.trainingMode,
      triplesCount: human.triplesCount,
      finalBoard: human.board.map((m) => ({
        cardId: m.cardId,
        name: getMinionName(m, catalog),
        isGolden: m.isGolden,
        attack: m.baseAttack + m.permanentEnchantments.reduce((s, e) => s + e.attack, 0),
        health: m.baseHealth + m.permanentEnchantments.reduce((s, e) => s + e.health, 0),
        races: catalog.minionById[m.cardId]?.races ?? [],
      })),
    };
    setHistory(appendMatchHistory(entry));
  }, [state, catalog]);

  // Initialize Odds Worker
  useEffect(() => {
    try {
      const w = new Worker(new URL('./workers/oddsWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (evt: MessageEvent<OddsWorkerResponse>) => {
        if (evt.data.requestId === workerReqIdRef.current) {
          setOdds(evt.data.result);
          setOddsLoading(false);
        }
      };
      workerRef.current = w;
      return () => {
        w.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(locEngineMessage(msg, lang));
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2200);
  }, [lang]);

  const sayBob = useCallback((msg: string) => {
    setBobSpeech(msg);
    if (bobTimerRef.current) window.clearTimeout(bobTimerRef.current);
    bobTimerRef.current = window.setTimeout(() => setBobSpeech(null), 3200);
  }, []);

  const runOddsForCurrentMatchup = useCallback((curState: GameState) => {
    const w = workerRef.current;
    if (!w) return;
    const human = curState.players.find((p) => p.isHuman);
    const { opponent, isGhost } = getHumanOpponent(curState);
    if (!human || !opponent) return;
    const reqId = ++workerReqIdRef.current;
    setOddsLoading(true);
    setOdds(null);
    const livingCount = curState.players.filter((p) => p.eliminatedTurn === null).length;
    const payload: OddsWorkerRequest = {
      requestId: reqId,
      playerA: human,
      playerB: opponent,
      turn: curState.turn,
      livingPlayerCount: livingCount,
      simulations: 500,
      seed: (curState.rng.seed ^ (curState.turn * 997)) >>> 0,
      isGhost,
      activeTribes: curState.activeTribes,
    };
    w.postMessage(payload);
  }, []);

  useEffect(() => {
    if (!state || state.phase !== 'COMBAT') return;
    if (state.config.trainingMode && !odds && !oddsLoading) {
      runOddsForCurrentMatchup(state);
    }
  }, [state?.phase, state?.turn]);

  useEffect(() => {
    if (!state || state.phase !== 'RECRUIT' || state.config.turnTimerSeconds === null) {
      setTimerRemaining(null);
      return;
    }
    setTimerRemaining(state.config.turnTimerSeconds);
  }, [state?.turn, state?.phase, state?.config.turnTimerSeconds]);

  const spawnPointBurst = useCallback(
    (x: number, y: number, kind: PointBurstVfx['kind'], label?: string) => {
      const id = vfxIdRef.current++;
      setPointBursts((prev) => [...prev.slice(-10), { id, x, y, kind, label }]);
      window.setTimeout(() => {
        setPointBursts((prev) => prev.filter((b) => b.id !== id));
      }, 860);
    },
    [],
  );

  const spawnFlyingCoins = useCallback((startX: number, startY: number, count: number, baseDelayMs = 0) => {
    const n = Math.min(6, Math.max(1, count));
    const tray = document.querySelector('.hs-gold-tray');
    const tr = tray?.getBoundingClientRect();
    const targetX = tr ? tr.left + tr.width * 0.5 : window.innerWidth - 86;
    const targetY = tr ? tr.top + tr.height * 0.5 : window.innerHeight - 44;
    const created: FlyingCoinVfx[] = [];
    for (let i = 0; i < n; i++) {
      const jitterX = (i - (n - 1) / 2) * 14;
      const jitterY = (i % 2 === 0 ? -1 : 1) * 10;
      created.push({
        id: vfxIdRef.current++,
        startX: startX + jitterX,
        startY: startY + jitterY,
        dx: targetX - (startX + jitterX),
        dy: targetY - (startY + jitterY),
        delayMs: baseDelayMs + i * 70,
      });
    }
    const ids = new Set(created.map((c) => c.id));
    setFlyingCoins((prev) => [...prev.slice(-18), ...created]);
    window.setTimeout(() => {
      setGoldTrayPulse(true);
      window.setTimeout(() => setGoldTrayPulse(false), 380);
    }, baseDelayMs + 420);
    window.setTimeout(() => {
      setFlyingCoins((prev) => prev.filter((c) => !ids.has(c.id)));
    }, baseDelayMs + n * 70 + 720);
  }, []);

  const spawnBattlecryVfx = useCallback(
    (sourceUid: string | undefined, targetUid: string | undefined, multiplier: number, label?: string) => {
      window.requestAnimationFrame(() => {
        const srcEl = sourceUid ? document.querySelector(`[data-board-uid="${sourceUid}"]`) : null;
        const srcRect = srcEl?.getBoundingClientRect();
        const x = srcRect ? srcRect.left + srcRect.width / 2 : window.innerWidth * 0.5;
        const y = srcRect ? srcRect.top + srcRect.height / 2 : window.innerHeight * 0.56;
        let targetX: number | undefined;
        let targetY: number | undefined;
        if (targetUid && targetUid !== sourceUid) {
          const tEl = document.querySelector(`[data-board-uid="${targetUid}"]`);
          const tRect = tEl?.getBoundingClientRect();
          if (tRect) {
            targetX = tRect.left + tRect.width / 2;
            targetY = tRect.top + tRect.height / 2;
          }
        }
        const id = vfxIdRef.current++;
        setBattlecries((prev) => [...prev.slice(-5), { id, x, y, targetX, targetY, multiplier, label }]);
        window.setTimeout(() => {
          setBattlecries((prev) => prev.filter((b) => b.id !== id));
        }, multiplier > 1 ? 1280 : 1020);
      });
    },
    [],
  );

  const triggerSnakeEyesDice = useCallback(
    (roll: number) => {
      const id = vfxIdRef.current++;
      setDiceRollVfx({ id, roll });
      spawnFlyingCoins(window.innerWidth * 0.5, window.innerHeight * 0.46, roll, 860);
      window.setTimeout(() => {
        setDiceRollVfx((curr) => (curr && curr.id === id ? null : curr));
      }, 1950);
    },
    [spawnFlyingCoins],
  );

  const runRecruitDiffVfx = useCallback(
    (prev: GameState, next: GameState) => {
      if (prev.phase !== 'RECRUIT' || next.phase !== 'RECRUIT') return;
      const pH = prev.players.find((p) => p.isHuman);
      const nH = next.players.find((p) => p.isHuman);
      if (!pH || !nH) return;

      const newLogs = next.recruitLog.slice(prev.recruitLog.length);
      let snakeEyesRoll: number | null = null;
      for (const line of newLogs) {
        const m = line.match(/(?:蛇眼|好运当投)：掷出\s*(\d+)\s*点/);
        if (m) {
          snakeEyesRoll = Number(m[1]);
          break;
        }
      }
      if (snakeEyesRoll && snakeEyesRoll >= 1 && snakeEyesRoll <= 6) {
        triggerSnakeEyesDice(snakeEyesRoll);
      } else if (nH.gold > pH.gold) {
        const gained = nH.gold - pH.gold;
        const soldMinion = pH.board.find((m) => !nH.board.some((nm) => nm.uid === m.uid));
        const soldEl = soldMinion ? document.querySelector(`[data-board-uid="${soldMinion.uid}"]`) : null;
        const r = soldEl?.getBoundingClientRect();
        spawnFlyingCoins(
          r ? r.left + r.width / 2 : window.innerWidth * 0.5,
          r ? r.top + r.height / 2 : window.innerHeight * 0.56,
          gained,
        );
      }

      if (nH.triplesCount > pH.triplesCount) {
        const id = vfxIdRef.current++;
        setTripleBurstVfx({ id });
        window.setTimeout(() => {
          setTripleBurstVfx((curr) => (curr && curr.id === id ? null : curr));
        }, 1450);
      }

      if (nH.tavernTier > pH.tavernTier) {
        const id = vfxIdRef.current++;
        setUpgradeBurstVfx({ id, tier: nH.tavernTier });
        window.setTimeout(() => {
          setUpgradeBurstVfx((curr) => (curr && curr.id === id ? null : curr));
        }, 1250);
      }

      const prevWbNonce = Number(pH.persistentData.helpfulRefreshNonce ?? 0);
      const nextWbNonce = Number(nH.persistentData.helpfulRefreshNonce ?? 0);
      if (nextWbNonce > prevWbNonce) {
        const id = vfxIdRef.current++;
        const title = String(nH.persistentData.lastHelpfulRefreshTitle ?? '有用的刷新');
        const subtitle = String(nH.persistentData.lastHelpfulRefreshSubtitle ?? '智慧之球为你带来了惊喜酒馆！');
        setWisdomballVfx({ id, title, subtitle });
        sfx.triple();
        sayBob(t(`智慧之球显灵：${title}！`, `Wisdomball shines: ${title}!`));
        window.setTimeout(() => {
          setWisdomballVfx((curr) => (curr && curr.id === id ? null : curr));
        }, 2200);
      }

      const prevRandomSpellNonce = Number(pH.persistentData.randomCastSpellNonce ?? 0);
      const nextRandomSpellNonce = Number(nH.persistentData.randomCastSpellNonce ?? 0);
      if (nextRandomSpellNonce > prevRandomSpellNonce) {
        const rawSpells = nH.persistentData.lastRandomCastSpells;
        if (typeof rawSpells === 'string' && rawSpells.length > 2) {
          try {
            const spells = JSON.parse(rawSpells) as RandomSpellCastItem[];
            if (Array.isArray(spells) && spells.length > 0) {
              const id = vfxIdRef.current++;
              setRandomSpellCastVfx({ id, sourceName: t('剧烈生长', 'Vigorous Growth'), spells });
              sfx.playSpell();
              spells.forEach((_, idx) => {
                if (idx > 0) {
                  window.setTimeout(() => sfx.playSpell(), idx * 240);
                }
              });
              const durationMs = 2600 + spells.length * 240;
              window.setTimeout(() => {
                setRandomSpellCastVfx((curr) => (curr && curr.id === id ? null : curr));
              }, durationMs);
            }
          } catch {
            // ignore malformed JSON
          }
        }
      }

      const prevBoardMap = new Map(pH.board.map((m) => [m.uid, m]));
      const addedUids: string[] = [];
      const buffedUids: string[] = [];
      const pendingFloats: Array<{ uid: string; text: string; tone: FloatingTextVfx['tone']; delayMs: number }> = [];

      for (const nm of nH.board) {
        const pm = prevBoardMap.get(nm.uid);
        if (!pm) {
          addedUids.push(nm.uid);
          continue;
        }
        const pSt = computeEffectiveStats(pm, pH, pH.board, false, catalog);
        const nSt = computeEffectiveStats(nm, nH, nH.board, false, catalog);
        const dAtk = nSt.attack - pSt.attack;
        const dHp = nSt.health - pSt.health;
        if (dAtk > 0 || dHp > 0) {
          buffedUids.push(nm.uid);
          pendingFloats.push({
            uid: nm.uid,
            text: `${dAtk >= 0 ? `+${dAtk}` : dAtk}/${dHp >= 0 ? `+${dHp}` : dHp}`,
            tone: 'buff',
            delayMs: 0,
          });
        }
        const pDR = getAttachedDeathrattleDescriptions(pm, catalog).length;
        const nDR = getAttachedDeathrattleDescriptions(nm, catalog).length;
        if (nDR > pDR) {
          buffedUids.push(nm.uid);
          pendingFloats.push({
            uid: nm.uid,
            text: t('☠ +附加亡语', '☠ +Deathrattle'),
            tone: 'deathrattle',
            delayMs: dAtk > 0 || dHp > 0 ? 110 : 0,
          });
        }
        const newKws = nSt.keywords.filter((k) => !pSt.keywords.includes(k));
        if (newKws.length > 0) {
          buffedUids.push(nm.uid);
          pendingFloats.push({
            uid: nm.uid,
            text: `+${newKws.slice(0, 2).map((k) => locKeyword(k, lang) || KEYWORD_LABELS_ZH[k] || k).join('/')}`,
            tone: 'keyword',
            delayMs: 90,
          });
        }
      }

      if (addedUids.length > 0) {
        setEnteringUids((prevSet) => {
          const nextSet = new Set(prevSet);
          for (const u of addedUids) nextSet.add(u);
          return nextSet;
        });
        window.setTimeout(() => {
          setEnteringUids((prevSet) => {
            const nextSet = new Set(prevSet);
            for (const u of addedUids) nextSet.delete(u);
            return nextSet;
          });
        }, 420);
      }

      if (buffedUids.length > 0) {
        const uniq = [...new Set(buffedUids)];
        setRecruitBuffUids((prevSet) => {
          const nextSet = new Set(prevSet);
          for (const u of uniq) nextSet.add(u);
          return nextSet;
        });
        window.setTimeout(() => {
          setRecruitBuffUids((prevSet) => {
            const nextSet = new Set(prevSet);
            for (const u of uniq) nextSet.delete(u);
            return nextSet;
          });
        }, 620);
      }

      if (pendingFloats.length > 0) {
        requestAnimationFrame(() => {
          const created: FloatingTextVfx[] = [];
          for (const pf of pendingFloats) {
            const el = document.querySelector(`[data-board-uid="${pf.uid}"]`);
            const r = el?.getBoundingClientRect();
            if (!r) continue;
            created.push({
              id: vfxIdRef.current++,
              x: r.left + r.width / 2,
              y: r.top + 8,
              text: pf.text,
              tone: pf.tone,
              delayMs: pf.delayMs,
            });
          }
          if (created.length === 0) return;
          const ids = new Set(created.map((f) => f.id));
          setFloatingTexts((prevF) => [...prevF.slice(-20), ...created]);
          window.setTimeout(() => {
            setFloatingTexts((prevF) => prevF.filter((f) => !ids.has(f.id)));
          }, 1150);
        });
      }
    },
    [catalog, spawnFlyingCoins, triggerSnakeEyesDice],
  );

  const mutateWithUndo = useCallback(
    (mutator: (draft: GameState) => { ok: boolean; error?: string }, pushUndo = true, onOk?: () => void) => {
      const prev = stateRef.current;
      if (!prev) return;
      const snapshot = pushUndo ? deepCloneState(prev) : null;
      const next = deepCloneState(prev);
      const res = mutator(next);
      if (!res.ok) {
        sfx.error();
        if (res.error) showToast(res.error);
        return;
      }
      if (snapshot) {
        setUndoStack((st) => [...st.slice(-49), snapshot]);
      }
      setState(next);
      runRecruitDiffVfx(prev, next);
      onOk?.();
    },
    [runRecruitDiffVfx, showToast],
  );

  const handleEndTurn = useCallback(() => {
    const prev = stateRef.current;
    const prevHuman = prev?.players.find((p) => p.isHuman);
    if (
      !prev ||
      prev.phase !== 'RECRUIT' ||
      endingTurnRef.current ||
      prevHuman?.pendingChoices.length ||
      prevHuman?.timewarpSession
    ) {
      return;
    }
    sfx.endTurn();
    setTargeting(null);
    setSelectedBoardUid(null);
    setDrag(null);
    setTooltip(null);

    const finalizeEndTurn = () => {
      endingTurnRef.current = false;
      setIsEndingTurn(false);
      setEndOfTurnBolts([]);
      const latest = stateRef.current;
      if (!latest || latest.phase !== 'RECRUIT') return;
      try {
        const preCombatSnapshot = deepCloneState(latest);
        if (preCombatSnapshot.config.trainingMode) {
          runOddsForCurrentMatchup(preCombatSnapshot);
        }
        const next = deepCloneState(latest);
        endHumanRecruitAndRunCombats(next, catalog, M1_SCRIPT_REGISTRY);
        setUndoStack([]);
        setState(next);
      } catch (err) {
        console.error('[bg-trainer] handleEndTurn failed:', err);
        sfx.error();
        showToast(`战斗结算出错：${err instanceof Error ? err.message : String(err)}`);
      }
    };

    const humanPlayer = prev.players.find((p) => p.isHuman);
    if (humanPlayer) {
      const preview = deepCloneState(prev);
      const previewHuman = preview.players.find((p) => p.isHuman);
      const eotSteps = previewHuman
        ? previewEndOfTurnSteps(preview, previewHuman, catalog, M1_SCRIPT_REGISTRY)
        : [];

      if (eotSteps.length > 0) {
        endingTurnRef.current = true;
        setIsEndingTurn(true);
        // Apply End-of-Turn effects immediately on the Recruit screen so EoT-generated cards appear in hand THIS turn
        const eotApplied = deepCloneState(prev);
        const eotHuman = eotApplied.players.find((p) => p.isHuman);
        if (eotHuman) {
          runEndOfTurnEffects(eotApplied, eotHuman, catalog, M1_SCRIPT_REGISTRY);
          eotHuman.persistentData._eotAlreadyRanThisTurn = true;
          setState(eotApplied);
        }
        const STEP_MS = 680;
        const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

        eotSteps.forEach((step, idx) => {
          const stepStart = idx * STEP_MS;
          // 1) Pop golden lightning bolt beneath THIS minion
          window.setTimeout(() => {
            const srcEl = document.querySelector(`[data-board-uid="${step.sourceUid}"]`) as HTMLElement | null;
            if (srcEl) {
              const r = srcEl.getBoundingClientRect();
              const boltId = vfxIdRef.current++;
              setEndOfTurnBolts((p) => [
                ...p.slice(-6),
                {
                  id: boltId,
                  x: r.left + r.width / 2,
                  y: r.bottom - 10,
                  name: step.sourceName,
                  multiplier: step.multiplier,
                  delayMs: 0,
                },
              ]);
              sfx.buff();
              window.setTimeout(() => {
                setEndOfTurnBolts((p) => p.filter((b) => b.id !== boltId));
              }, 700);
            }
            // If Young Murk-Eye (BG22_403) triggered adjacent Battlecries, fire the Battlecry
            // shockwave + arc beam directly on each adjacent Battlecry card!
            if (step.battlecryTargets && step.battlecryTargets.length > 0) {
              step.battlecryTargets.forEach((bt, bIdx) => {
                window.setTimeout(() => {
                  spawnBattlecryVfx(bt.uid, step.sourceUid, step.multiplier, bt.label);
                }, 90 + bIdx * 110);
              });
            }
          }, stepStart);

          // 2) Fire bursts + pulsing green +X/+Y numbers for THIS trigger's buffed minions
          if (step.deltas.length > 0) {
            window.setTimeout(() => {
              const stepBursts: PointBurstVfx[] = [];
              const stepFloats: FloatingTextVfx[] = [];
              const stepBuffUids: string[] = [];
              for (const d of step.deltas) {
                const el = document.querySelector(`[data-board-uid="${d.uid}"]`) as HTMLElement | null;
                if (!el) continue;
                const r = el.getBoundingClientRect();
                const cx = r.left + r.width / 2;
                const cy = r.top + r.height / 2;
                const kind: PointBurstVfx['kind'] = d.isGem
                  ? 'bloodgem'
                  : d.isDragon || d.isMusic
                    ? 'heropower'
                    : 'spell';
                const atkStr = d.dAtk >= 0 ? `+${fmt(d.dAtk)}` : `${d.dAtk}`;
                const hpStr = d.dHp >= 0 ? `+${fmt(d.dHp)}` : `${d.dHp}`;
                stepBuffUids.push(d.uid);
                stepBursts.push({
                  id: vfxIdRef.current++,
                  x: cx,
                  y: cy,
                  kind,
                  label: d.isGem ? t('♦ 宝石', '♦ Gem') : d.isMusic ? '♪' : undefined,
                });
                stepFloats.push({
                  id: vfxIdRef.current++,
                  x: cx,
                  y: cy - 12,
                  text: `${atkStr}/${hpStr}`,
                  tone: 'eot-buff',
                  delayMs: 0,
                });
              }
              if (stepBursts.length > 0) {
                sfx.buff();
                const bIds = new Set(stepBursts.map((b) => b.id));
                const fIds = new Set(stepFloats.map((f) => f.id));
                setPointBursts((p) => [...p.slice(-14), ...stepBursts]);
                setFloatingTexts((p) => [...p.slice(-20), ...stepFloats]);
                setRecruitBuffUids((prevSet) => {
                  const nextSet = new Set(prevSet);
                  for (const u of stepBuffUids) nextSet.add(u);
                  return nextSet;
                });
                window.setTimeout(() => {
                  setPointBursts((p) => p.filter((b) => !bIds.has(b.id)));
                  setFloatingTexts((p) => p.filter((f) => !fIds.has(f.id)));
                  setRecruitBuffUids((prevSet) => {
                    const nextSet = new Set(prevSet);
                    for (const u of stepBuffUids) nextSet.delete(u);
                    return nextSet;
                  });
                }, 880);
              }
            }, stepStart + 200);
          }
        });

        const waitMs = Math.min(5400, eotSteps.length * STEP_MS + 640);
        if (endTurnTimerRef.current !== null) window.clearTimeout(endTurnTimerRef.current);
        endTurnTimerRef.current = window.setTimeout(() => {
          endTurnTimerRef.current = null;
          finalizeEndTurn();
        }, waitMs);
        return;
      }
    }

    finalizeEndTurn();
  }, [catalog, showToast]);

  useEffect(() => {
    if (!state || state.phase !== 'RECRUIT' || timerRemaining === null || timerPaused) return;
    if (timerRemaining <= 0) {
      if (activeHumanModalLock || isEndingTurn) return;
      handleEndTurn();
      return;
    }
    const id = window.setTimeout(() => setTimerRemaining((v) => (v !== null ? v - 1 : null)), 1000);
    return () => window.clearTimeout(id);
  }, [timerRemaining, timerPaused, state?.phase, activeHumanModalLock, isEndingTurn, handleEndTurn]);

  const handleStartMatch = (config: MatchConfig) => {
    cancelPendingEndTurn();
    const match = createMatch(config, catalog, M1_SCRIPT_REGISTRY);
    if (match.phase === 'RECRUIT') {
      for (const p of match.players) {
        if (!p.isHuman && p.eliminatedTurn === null) {
          runAiRecruitTurn(match, p, catalog, M1_SCRIPT_REGISTRY);
        }
      }
    }
    setUndoStack([]);
    setOdds(null);
    setTargeting(null);
    setSelectedBoardUid(null);
    setTooltip(null);
    setState(match);
  };

  const handleSelectHero = (heroId: string) => {
    const prev = stateRef.current;
    if (!prev || prev.phase !== 'HERO_SELECT') return;
    try {
      const next = deepCloneState(prev);
      selectHumanHero(next, heroId, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
      setUndoStack([]);
      setState(next);
    } catch (err) {
      console.error('[bg-trainer] handleSelectHero failed:', err);
      sfx.error();
      showToast(`开局初始化出错：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleResume = () => {
    const saved = loadAutosave();
    if (!saved) {
      showToast('未找到可恢复的存档');
      return;
    }
    setState(saved);
    setUndoStack([]);
  };

  const handleAdvanceFromCombat = () => {
    const prev = stateRef.current;
    if (!prev || prev.phase !== 'COMBAT') return;
    setOdds(null);
    setTooltip(null);
    try {
      const next = deepCloneState(prev);
      finishCombatAndAdvanceTurn(next, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
      setUndoStack([]);
      setState(next);
    } catch (err) {
      console.error('[bg-trainer] handleAdvanceFromCombat failed:', err);
      sfx.error();
      showToast(`进入下回合出错：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleUndo = () => {
    if (!state || state.phase !== 'RECRUIT' || undoStack.length === 0 || isEndingTurn || endingTurnRef.current) return;
    cancelPendingEndTurn();
    const prevSnap = undoStack[undoStack.length - 1];
    setUndoStack((st) => st.slice(0, -1));
    const restored = deepCloneState(prevSnap);
    if (!state.config.keepSeedOnUndo) {
      restored.rng = { seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 };
    }
    setTargeting(null);
    setSelectedBoardUid(null);
    setTooltip(null);
    setState(restored);
    showToast('已撤销上一步操作');
  };

  const doBuyOffer = useCallback(
    (offerUid: string) => {
      mutateWithUndo((next) => {
        const human = next.players.find((p) => p.isHuman)!;
        const prevTriples = human.triplesCount;
        const res = buyOffer(next, human, offerUid, catalog, M1_SCRIPT_REGISTRY);
        if (res.ok) {
          if (human.triplesCount > prevTriples) {
            sfx.triple();
            sfx.playBob('bobTriple', { force: true });
            sayBob(t('哇哦！金色三连！', 'Whoa! A Golden Triple!'));
          } else {
            sfx.buy();
            sfx.playBob('bobBuy', { chance: 0.45 });
            sayBob(t('明智的选择！', 'Smart choice!'));
          }
        }
        return res;
      });
    },
    [catalog, mutateWithUndo, sayBob],
  );

  const doSellMinion = useCallback(
    (minionUid: string) => {
      setSelectedBoardUid(null);
      setTooltip(null);
      mutateWithUndo(
        (next) => sellMinion(next, next.players.find((p) => p.isHuman)!, minionUid, catalog, M1_SCRIPT_REGISTRY),
        true,
        () => {
          sfx.sell();
          sfx.playBob('bobSell', { chance: 0.45 });
          sayBob(t('好吧，我帮你收着它。', "I'll take it off your hands."));
        },
      );
    },
    [catalog, mutateWithUndo, sayBob],
  );

  const doRefresh = () => {
    setTargeting(null);
    mutateWithUndo(
      (next) => refreshShop(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY),
      true,
      () => {
        setRefreshAnimKey((k) => k + 1);
        sfx.refresh();
        sayBob(t('看看这批新随从！', 'Check out these fresh recruits!'));
      },
    );
  };

  const doUpgrade = () => {
    setTargeting(null);
    mutateWithUndo(
      (next) => upgradeTavern(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY),
      true,
      () => {
        setUpgradeFlashKey((k) => k + 1);
        sfx.upgrade();
        sfx.playBob('bobUpgrade', { force: true });
        sayBob(t('升本啦！更多好货等着你！', 'Tavern upgraded! Better minions await!'));
      },
    );
  };

  const handleFloorPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || targeting) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, input, select, a, .hs-token, .hs-shop-spell-plaque, .hs-card, .hs-hero-plaque, .hs-lobby-slot, .hs-gold-tray, .hs-drawer, .modal-card, .floating-hud-bar, .floating-turn-badge, .hs-brazier-prop, .hs-end-turn-socket',
      )
    ) {
      return;
    }
    if (selectedBoardUid) {
      setSelectedBoardUid(null);
    }
    const isWood =
      e.clientX < 26 ||
      e.clientX > window.innerWidth - 26 ||
      e.clientY < 26 ||
      e.clientY > window.innerHeight - 26;
    if (isWood) sfx.woodTap();
    else sfx.boardTap();
    const id = rippleIdRef.current++;
    setFloorRipples((prev) => [...prev.slice(-11), { id, x: e.clientX, y: e.clientY, kind: isWood ? 'wood' : 'sand' }]);
    window.setTimeout(() => {
      setFloorRipples((prev) => prev.filter((r) => r.id !== id));
    }, 450);
  };

  const handleBrazierClick = (side: 'left' | 'right') => {
    sfx.brazierTap();
    setBrazierFlare((prev) => ({ ...prev, [side]: prev[side] + 1 }));
    const id = rippleIdRef.current++;
    const x = side === 'left' ? 104 : window.innerWidth - 118;
    const y = 66;
    setFloorRipples((prev) => [...prev.slice(-11), { id, x, y, kind: 'sand' }]);
    window.setTimeout(() => {
      setFloorRipples((prev) => prev.filter((r) => r.id !== id));
    }, 450);
  };

  const doFreeze = () => {
    mutateWithUndo((next) => {
      const h = next.players.find((p) => p.isHuman)!;
      const res = toggleFreezeShop(h);
      if (res.ok) {
        sfx.freeze(h.shopFrozen);
        if (h.shopFrozen) sfx.playBob('bobFreeze', { chance: 0.65 });
      }
      return res;
    });
  };

  const doPlayHandCard = useCallback(
    (handUid: string, opts?: { insertIndex?: number; targetUid?: string; magneticHostUid?: string }) => {
      setTooltip(null);
      const prevCard = stateRef.current?.players.find((p) => p.isHuman)?.hand.find((h) => h.uid === handUid);
      mutateWithUndo(
        (next) => playHandCard(next, next.players.find((p) => p.isHuman)!, handUid, catalog, M1_SCRIPT_REGISTRY, opts),
        true,
        () => {
          const getTargetCoords = (uid?: string) => {
            const el = uid ? document.querySelector(`[data-board-uid="${uid}"]`) : null;
            const r = el?.getBoundingClientRect();
            return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth * 0.5, y: window.innerHeight * 0.54 };
          };
          if (opts?.magneticHostUid) {
            sfx.magnetic();
            const pos = getTargetCoords(opts.magneticHostUid);
            spawnPointBurst(pos.x, pos.y, 'magnetic', t('⚡ 磁力融合', '⚡ Magnetize'));
          } else if (prevCard?.kind === 'SPELL' || prevCard?.kind === 'CUSTOM_SPELL') {
            sfx.playSpell();
            const pos = getTargetCoords(opts?.targetUid);
            if (prevCard.cardId.startsWith('BG20_GEM')) {
              spawnPointBurst(pos.x, pos.y, 'bloodgem');
            } else if (prevCard.cardId === 'BG37_900') {
              spawnPointBurst(pos.x, pos.y, 'deathrattle', t('☠ 邪恶仪式', '☠ Unholy Ritual'));
            } else {
              spawnPointBurst(pos.x, pos.y, 'spell');
            }
          } else if (prevCard?.kind === 'TRIPLE_REWARD') {
            sfx.discover();
          } else {
            sfx.playMinion();
            if (prevCard?.kind === 'MINION' && prevCard.minion) {
              const cId = prevCard.minion.cardId;
              const isBc =
                !!M1_SCRIPT_REGISTRY.minions[cId]?.onBattlecry ||
                !!catalog.minionById[cId]?.mechanics.includes('BATTLECRY');
              if (isBc) {
                const curHuman = stateRef.current?.players.find((p) => p.isHuman);
                const mult = curHuman ? getBattlecryMultiplier(curHuman.board, curHuman) : 1;
                const mName = catalog.minionById[cId]?.name ?? catalog.timewarpedMinionById[cId]?.name ?? catalog.tier7ById[cId]?.name;
                spawnBattlecryVfx(prevCard.minion.uid, opts?.targetUid, mult, mName);
              }
            }
          }
        },
      );
    },
    [catalog, mutateWithUndo, spawnBattlecryVfx],
  );

  const handleHeroPowerClick = (e: React.MouseEvent) => {
    if (!state || state.phase !== 'RECRUIT' || !hpUsable) return;
    const human = state.players.find((p) => p.isHuman)!;
    const effHeroId = getEffectiveHeroId(human);
    const sc = M1_SCRIPT_REGISTRY.heroes[effHeroId];
    if (!sc || sc.isPassive) return;
    if (sc.needsTarget && sc.needsTarget !== 'none') {
      if (!hasAnyValidTarget(human, sc.needsTarget, catalog)) {
        const msg =
          sc.needsTarget === 'friendly_battlecry'
            ? '场上没有战吼随从，无法使用该技能'
            : sc.needsTarget === 'friendly_without_divine_shield'
              ? '所有友方随从均已有圣盾，无法重复添加'
              : sc.needsTarget === 'friendly_without_reborn'
                ? '所有友方随从均已有复生，无法重复添加'
                : '当前没有合法技能目标';
        showToast(msg);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      setTargeting({
        sourceKind: 'HERO_POWER',
        sourceUid: effHeroId,
        req: sc.needsTarget,
        label: locHeroPowerName(effHeroId, catalog.heroById[effHeroId]?.heroPowerName ?? '英雄技能', lang),
        startX: rect.left + rect.width / 2,
        startY: rect.top + rect.height / 2,
        x: e.clientX,
        y: e.clientY,
      });
      return;
    }
    const hpRect = e.currentTarget.getBoundingClientRect();
    const hpName = catalog.heroById[effHeroId]?.heroPowerName;
    mutateWithUndo(
      (next) => useHeroPower(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY),
      true,
      () => {
        sfx.heroPower();
        if (effHeroId !== 'BG28_HERO_400') {
          spawnPointBurst(hpRect.left + hpRect.width / 2, hpRect.top + hpRect.height / 2, 'heropower', hpName);
        }
      },
    );
  };

  const handleTargetClick = (targetUid: string) => {
    if (!targeting) return;
    const tgt = targeting;
    setTargeting(null);
    const el = document.querySelector(`[data-board-uid="${targetUid}"]`);
    const tr = el?.getBoundingClientRect();
    const tx = tr ? tr.left + tr.width / 2 : tgt.x;
    const ty = tr ? tr.top + tr.height / 2 : tgt.y;
    if (tgt.sourceKind === 'HERO_POWER') {
      mutateWithUndo(
        (next) => useHeroPower(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY, targetUid),
        true,
        () => {
          sfx.heroPower();
          if (tgt.sourceUid === 'TB_BaconShop_HERO_23') {
            const curHuman = stateRef.current?.players.find((p) => p.isHuman);
            const mult = curHuman ? getBattlecryMultiplier(curHuman.board, curHuman) : 1;
            spawnBattlecryVfx(targetUid, undefined, mult, t('奇诡尖啸', 'Snicker-Snack'));
          } else {
            spawnPointBurst(tx, ty, 'heropower', tgt.label);
          }
        },
      );
    } else if (tgt.sourceKind === 'SECOND_HERO_POWER') {
      mutateWithUndo(
        (next) => useSecondHeroPower(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY, targetUid),
        true,
        () => {
          sfx.heroPower();
          if (tgt.sourceUid === 'TB_BaconShop_HP_022') {
            const curHuman = stateRef.current?.players.find((p) => p.isHuman);
            const mult = curHuman ? getBattlecryMultiplier(curHuman.board, curHuman) : 1;
            spawnBattlecryVfx(targetUid, undefined, mult, t('奇诡尖啸', 'Snicker-Snack'));
          } else {
            spawnPointBurst(tx, ty, 'heropower', tgt.label);
          }
        },
      );
    } else if (tgt.sourceKind === 'HAND_SPELL') {
      doPlayHandCard(tgt.sourceUid, { targetUid });
    } else if (tgt.sourceKind === 'HAND_BATTLECRY') {
      doPlayHandCard(tgt.sourceUid, { insertIndex: tgt.insertIndex, targetUid });
    } else if (tgt.sourceKind === 'MINION_ACTIVATE') {
      setSelectedBoardUid(null);
      mutateWithUndo(
        (next) => activateMinionAbility(next, next.players.find((p) => p.isHuman)!, tgt.sourceUid, catalog, M1_SCRIPT_REGISTRY, targetUid),
        true,
        () => {
          sfx.buff();
          spawnPointBurst(tx, ty, 'deathrattle', tgt.label);
        },
      );
    }
  };

  const computeBoardInsertIndex = useCallback((clientX: number, clientY?: number): number => {
    const zone = boardZoneRef.current;
    if (!zone) return 0;
    const cards = Array.from(zone.querySelectorAll('[data-board-idx]'));
    if (cards.length === 0) return 0;
    const items = cards.map((el, i) => {
      const rect = el.getBoundingClientRect();
      return {
        idx: i,
        rect,
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
      };
    });
    // Group into visual rows (mobile wraps 6th/7th minions onto a second row)
    const rows: Array<{ cy: number; items: typeof items }> = [];
    for (const it of items) {
      const tol = Math.max(24, it.rect.height * 0.45);
      const row = rows.find((r) => Math.abs(r.cy - it.cy) <= tol);
      if (row) {
        row.items.push(it);
        row.cy = row.items.reduce((s, x) => s + x.cy, 0) / row.items.length;
      } else {
        rows.push({ cy: it.cy, items: [it] });
      }
    }
    if (rows.length <= 1 || clientY === undefined) {
      for (const it of items) {
        if (clientX < it.cx) return it.idx;
      }
      return items.length;
    }
    // Multi-row layout: pick the visual row closest to clientY, then compare clientX within that row
    let bestRow = rows[0];
    let bestDist = Math.abs(clientY - bestRow.cy);
    for (let r = 1; r < rows.length; r++) {
      const d = Math.abs(clientY - rows[r].cy);
      if (d < bestDist) {
        bestDist = d;
        bestRow = rows[r];
      }
    }
    for (const it of bestRow.items) {
      if (clientX < it.cx) return it.idx;
    }
    return bestRow.items[bestRow.items.length - 1].idx + 1;
  }, []);

  // Pure mouse pointer events drag & drop (NO keyboard shortcuts!)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (targeting) {
        setTargeting((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
      }
      if (!drag) return;
      if (drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      const totalDx = e.clientX - drag.startX;
      const totalDy = e.clientY - drag.startY;
      // On mobile touch, let predominantly horizontal swipes on hand cards natively scroll the hand strip
      if (drag.kind === 'HAND_CARD' && drag.pointerType === 'touch' && !drag.moved) {
        if (Math.abs(totalDx) > 10 && Math.abs(totalDx) > Math.abs(totalDy) * 1.15) {
          setDrag(null);
          dragMovedRef.current = false;
          return;
        }
      }
      const moveThreshold = drag.kind === 'HAND_CARD' && drag.pointerType === 'touch' ? 14 : 7;
      const moved = drag.moved || (drag.kind === 'HAND_CARD' && drag.pointerType === 'touch' ? -totalDy > moveThreshold : Math.hypot(totalDx, totalDy) > moveThreshold);
      if (moved && !dragMovedRef.current) {
        dragMovedRef.current = true;
        sfx.cardPickup();
      }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      const vx = drag.vx * 0.55 + dx * 0.45;
      const vy = drag.vy * 0.55 + dy * 0.45;
      const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
      const tiltY = clamp(vx * 1.45, -24, 24);
      const tiltX = clamp(-vy * 0.95, -18, 18);
      const tiltZ = clamp(vx * 0.45, -9, 9);

      setDrag((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY, moved, vx, vy, tiltX, tiltY, tiltZ } : null));

      if (!moved || !state) return;
      const human = state.players.find((p) => p.isHuman)!;
      const sr = shopZoneRef.current?.getBoundingClientRect();
      const br = boardZoneRef.current?.getBoundingClientRect();

      if (drag.kind === 'SHOP_OFFER') {
        setHoverBuyZone(!!sr && e.clientY > sr.bottom - 10);
        setHoverSellZone(false);
        setDragOverBoard(false);
        setMagneticHostUid(null);
        setMagneticAnchor(null);
      } else if (drag.kind === 'BOARD_MINION') {
        setHoverBuyZone(false);
        setHoverSellZone(!!sr && e.clientY >= sr.top - 40 && e.clientY <= sr.bottom && e.clientX >= sr.left && e.clientX <= sr.right);
        setDragOverBoard(true);
        setHoverInsertIdx(computeBoardInsertIndex(e.clientX, e.clientY));
        setMagneticHostUid(null);
        setMagneticAnchor(null);
      } else if (drag.kind === 'HAND_CARD') {
        setHoverBuyZone(false);
        setHoverSellZone(false);
        if (drag.card.kind === 'MINION' && drag.card.minion) {
          const overBoard = !!br && e.clientY >= br.top - 52 && e.clientY <= br.bottom + 42;
          setDragOverBoard(overBoard);
          if (overBoard) {
            const insertIdx = computeBoardInsertIndex(e.clientX, e.clientY);
            setHoverInsertIdx(insertIdx);
            const rightNeighbor = insertIdx < human.board.length ? human.board[insertIdx] : null;
            const isMag =
              hasKeyword(drag.card.minion, 'MAGNETIC') &&
              !!rightNeighbor &&
              (hasTribe(rightNeighbor, 'MECHANICAL', catalog) ||
                (drag.card.minion.cardId === 'BG_DEEP_015' && hasTribe(rightNeighbor, 'UNDEAD', catalog)));
            if (isMag && rightNeighbor) {
              if (prevMagUidRef.current !== rightNeighbor.uid) {
                prevMagUidRef.current = rightNeighbor.uid;
                sfx.magneticLink();
              }
              setMagneticHostUid(rightNeighbor.uid);
              const hostEl = boardZoneRef.current?.querySelector(`[data-board-uid="${rightNeighbor.uid}"]`);
              if (hostEl) {
                const hr = hostEl.getBoundingClientRect();
                setMagneticAnchor({ x: hr.left + hr.width / 2, y: hr.top + hr.height / 2 });
              }
            } else {
              prevMagUidRef.current = null;
              setMagneticHostUid(null);
              setMagneticAnchor(null);
            }
          } else {
            setHoverInsertIdx(null);
            prevMagUidRef.current = null;
            setMagneticHostUid(null);
            setMagneticAnchor(null);
          }
        } else {
          setDragOverBoard(e.clientY < window.innerHeight - 135);
          setHoverInsertIdx(null);
          prevMagUidRef.current = null;
          setMagneticHostUid(null);
          setMagneticAnchor(null);
        }
      }
    };

    const onUp = (e: PointerEvent) => {
      if (!drag || !state) return;
      if (drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      const d = drag;
      setDrag(null);
      dragMovedRef.current = false;
      prevMagUidRef.current = null;
      setHoverInsertIdx(null);
      setHoverSellZone(false);
      setHoverBuyZone(false);
      setDragOverBoard(false);
      setMagneticHostUid(null);
      setMagneticAnchor(null);

      if (!d.moved) {
        if (d.kind === 'BOARD_MINION') {
          if (targeting) return;
          setSelectedBoardUid((prev) => (prev === d.minion.uid ? null : d.minion.uid));
        } else if (d.kind === 'HAND_CARD') {
          const human = state.players.find((p) => p.isHuman)!;
          if (!human.hand.some((h) => h.uid === d.card.uid)) return;
          if (d.card.kind === 'TRIPLE_REWARD') {
            doPlayHandCard(d.card.uid);
          } else if (d.card.kind === 'SPELL' || d.card.kind === 'CUSTOM_SPELL') {
            if (d.card.cardId === 'BG36_520t') {
              showToast('上锁宝箱无法手动使用，倒计时结束后自动开启');
              return;
            }
            const sc = M1_SCRIPT_REGISTRY.spells[d.card.cardId];
            if (sc?.needsTarget && sc.needsTarget !== 'none') {
              if (!hasAnyValidTarget(human, sc.needsTarget, catalog)) {
                showToast('当前没有合法的法术目标');
                return;
              }
              setTargeting({
                sourceKind: 'HAND_SPELL',
                sourceUid: d.card.uid,
                req: sc.needsTarget,
                label: d.card.nameOverride
                  ? locCardName(d.card.cardId, d.card.nameOverride, lang)
                  : locCardName(d.card.cardId, catalog.spellById[d.card.cardId]?.name ?? t('法术', 'Spell'), lang),
                startX: d.startX,
                startY: d.startY,
                x: e.clientX,
                y: e.clientY,
              });
            } else {
              doPlayHandCard(d.card.uid);
            }
          } else if (d.card.kind === 'MINION' && d.card.minion) {
            const sc = M1_SCRIPT_REGISTRY.minions[d.card.cardId];
            const bcReq = getBattlecryTargetRequirement(d.card.minion, M1_SCRIPT_REGISTRY);
            if (sc?.onBattlecry && bcReq && bcReq !== 'none' && hasAnyValidTarget(human, bcReq, catalog)) {
              setTargeting({
                sourceKind: 'HAND_BATTLECRY',
                sourceUid: d.card.uid,
                req: bcReq,
                label: getMinionName(d.card.minion, catalog),
                startX: d.startX,
                startY: d.startY,
                x: e.clientX,
                y: e.clientY,
                insertIndex: human.board.length,
              });
            } else {
              doPlayHandCard(d.card.uid, { insertIndex: human.board.length });
            }
          }
        }
        return;
      }

      const human = state.players.find((p) => p.isHuman)!;
      if (d.kind === 'SHOP_OFFER') {
        const sr = shopZoneRef.current?.getBoundingClientRect();
        if (sr && e.clientY > sr.bottom - 10) {
          doBuyOffer(d.offer.uid);
        }
      } else if (d.kind === 'BOARD_MINION') {
        const sr = shopZoneRef.current?.getBoundingClientRect();
        if (sr && e.clientY >= sr.top - 40 && e.clientY <= sr.bottom && e.clientX >= sr.left && e.clientX <= sr.right) {
          doSellMinion(d.minion.uid);
          return;
        }
        const rawIdx = computeBoardInsertIndex(e.clientX, e.clientY);
        const targetIdx = rawIdx > d.fromIndex ? rawIdx - 1 : rawIdx;
        if (targetIdx !== d.fromIndex) {
          mutateWithUndo((next) => reorderBoard(next.players.find((p) => p.isHuman)!, d.fromIndex, targetIdx));
        }
      } else if (d.kind === 'HAND_CARD') {
        const br = boardZoneRef.current?.getBoundingClientRect();
        if (d.card.kind === 'MINION' && d.card.minion) {
          const insertIdx = computeBoardInsertIndex(e.clientX, e.clientY);
          const sc = M1_SCRIPT_REGISTRY.minions[d.card.cardId];
          const rightNeighbor = insertIdx < human.board.length ? human.board[insertIdx] : null;
          const isMagneticDrop =
            hasKeyword(d.card.minion, 'MAGNETIC') &&
            !!rightNeighbor &&
            (hasTribe(rightNeighbor, 'MECHANICAL', catalog) ||
              (d.card.minion.cardId === 'BG_DEEP_015' && hasTribe(rightNeighbor, 'UNDEAD', catalog)));
          if (br && e.clientY <= br.bottom + 36) {
            const bcReq = getBattlecryTargetRequirement(d.card.minion, M1_SCRIPT_REGISTRY);
            if (!isMagneticDrop && sc?.onBattlecry && bcReq && bcReq !== 'none' && hasAnyValidTarget(human, bcReq, catalog)) {
              setTargeting({
                sourceKind: 'HAND_BATTLECRY',
                sourceUid: d.card.uid,
                req: bcReq,
                label: getMinionName(d.card.minion, catalog),
                startX: d.startX,
                startY: d.startY,
                x: e.clientX,
                y: e.clientY,
                insertIndex: insertIdx,
              });
            } else {
              doPlayHandCard(d.card.uid, {
                insertIndex: insertIdx,
                magneticHostUid: isMagneticDrop ? rightNeighbor?.uid : undefined,
              });
            }
          }
        } else if (d.card.kind === 'SPELL' || d.card.kind === 'CUSTOM_SPELL') {
          if (d.card.cardId === 'BG36_520t') {
            showToast('上锁宝箱无法手动使用');
            return;
          }
          if (!human.hand.some((h) => h.uid === d.card.uid)) return;
          const sc = M1_SCRIPT_REGISTRY.spells[d.card.cardId];
          if (sc?.needsTarget && sc.needsTarget !== 'none') {
            if (!hasAnyValidTarget(human, sc.needsTarget, catalog)) {
              showToast('当前没有合法的法术目标');
              return;
            }
            // Support direct drag-and-drop onto a valid minion target on mobile/desktop
            const els = document.elementsFromPoint(e.clientX, e.clientY);
            let droppedUid: string | undefined;
            for (const el of els) {
              const uid = el.getAttribute('data-board-uid') ?? el.getAttribute('data-shop-uid') ?? el.closest('[data-board-uid]')?.getAttribute('data-board-uid') ?? el.closest('[data-shop-uid]')?.getAttribute('data-shop-uid');
              if (uid && isValidTarget(human, sc.needsTarget, uid, catalog)) {
                droppedUid = uid;
                break;
              }
            }
            if (droppedUid) {
              doPlayHandCard(d.card.uid, { targetUid: droppedUid });
            } else if (e.clientY < window.innerHeight - 135) {
              setTargeting({
                sourceKind: 'HAND_SPELL',
                sourceUid: d.card.uid,
                req: sc.needsTarget,
                label: d.card.nameOverride
                  ? locCardName(d.card.cardId, d.card.nameOverride, lang)
                  : locCardName(d.card.cardId, catalog.spellById[d.card.cardId]?.name ?? t('法术', 'Spell'), lang),
                startX: d.startX,
                startY: d.startY,
                x: e.clientX,
                y: e.clientY,
              });
            }
          } else if (e.clientY < window.innerHeight - 135) {
            doPlayHandCard(d.card.uid);
          }
        } else if (d.card.kind === 'TRIPLE_REWARD' && e.clientY < window.innerHeight - 135) {
          doPlayHandCard(d.card.uid);
        }
      }
    };

    const onCancel = (e: PointerEvent) => {
      if (!drag) return;
      if (drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      setDrag(null);
      dragMovedRef.current = false;
      prevMagUidRef.current = null;
      setHoverInsertIdx(null);
      setHoverSellZone(false);
      setHoverBuyZone(false);
      setDragOverBoard(false);
      setMagneticHostUid(null);
      setMagneticAnchor(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [drag, targeting, state, catalog, computeBoardInsertIndex, doBuyOffer, doSellMinion, doPlayHandCard, mutateWithUndo, showToast]);

  if (!state) {
    const saved = hasAutosave ? loadAutosave() : null;
    const savedHuman = saved?.players.find((p) => p.isHuman);
    const autosaveSummary = saved && savedHuman
      ? {
          heroName: locHeroName(savedHuman.heroId, catalog.heroById[savedHuman.heroId]?.name ?? (saved.phase === 'HERO_SELECT' ? t('选英雄中', 'Picking Hero') : t('英雄', 'Hero')), lang),
          turn: saved.turn,
          modeLabel: saved.config.apmPracticeMode
            ? t('倒转练习（1v1）', 'APM Practice (1v1)')
            : saved.config.maxCapMode
              ? t('上限模式', 'Max-Cap')
              : t('标准对局', 'Standard'),
          health: savedHuman.health,
          armor: savedHuman.armor,
        }
      : null;
    return (
      <SetupScreen
        catalog={catalog}
        hasAutosave={hasAutosave}
        autosaveSummary={autosaveSummary}
        onStart={handleStartMatch}
        onResume={handleResume}
        onClearAutosave={() => {
          sfx.buttonClick();
          clearAutosave();
          setHasAutosave(false);
        }}
      />
    );
  }

  const human = state.players.find((p) => p.isHuman)!;
  const effectiveHeroId = getEffectiveHeroId(human);
  const heroDef = catalog.heroById[human.heroId];
  const heroHpDef = catalog.heroById[effectiveHeroId];
  const heroSc = M1_SCRIPT_REGISTRY.heroes[effectiveHeroId];
  const refreshCost = getRefreshEffectiveCost(human, M1_SCRIPT_REGISTRY);
  const upgradeCost = getUpgradeEffectiveCost(human, M1_SCRIPT_REGISTRY);
  const livingCount = state.players.filter((p) => p.eliminatedTurn === null).length;
  const damageCap = getDamageCap(state.turn, livingCount);
  const nextOpp = getHumanOpponent(state);
  const nextOppHeroName = nextOpp.opponent
    ? `${locHeroName(nextOpp.opponent.heroId, catalog.heroById[nextOpp.opponent.heroId]?.name ?? nextOpp.displayName, lang)}${nextOpp.isGhost ? t('（幽灵）', ' (Ghost)') : ''}`
    : nextOpp.displayName;
  const healthRefreshes = Number(human.persistentData.healthRefreshesLeft ?? 0);

  const isDragMagnetic =
    drag?.kind === 'HAND_CARD' &&
    drag.card.kind === 'MINION' &&
    !!drag.card.minion &&
    hasKeyword(drag.card.minion, 'MAGNETIC');

  const hpEffCost = getHeroPowerEffectiveCost(human, catalog, M1_SCRIPT_REGISTRY);
  const hpCd = Number(human.heroPowerCustomData.cooldown ?? 0);
  const isModalLocked = (state.phase === 'RECRUIT' && (human.pendingChoices.length > 0 || !!human.timewarpSession)) || isEndingTurn;

  const hpUsable =
    state.phase === 'RECRUIT' &&
    !isModalLocked &&
    !!heroSc &&
    !heroSc.isPassive &&
    hpCd <= 0 &&
    human.heroPowerUsesLeft > 0 &&
    !(heroSc.oneTimePerGame && human.heroPowerCustomData.usedOnce) &&
    (!heroSc.unlockTurn || state.turn >= heroSc.unlockTurn) &&
    (!heroSc.unlockTier || human.tavernTier >= heroSc.unlockTier) &&
    human.gold >= hpEffCost &&
    (!heroSc.needsTarget || heroSc.needsTarget === 'none' || hasAnyValidTarget(human, heroSc.needsTarget, catalog));

  const hpUsed = !heroSc?.isPassive && (hpCd > 0 || human.heroPowerUsesLeft <= 0 || !!(heroSc?.oneTimePerGame && human.heroPowerCustomData.usedOnce));

  const showRope = state.phase === 'RECRUIT' && timerRemaining !== null && timerRemaining <= 20;
  const ropePct = showRope && timerRemaining !== null ? Math.max(0, (timerRemaining / 20) * 100) : 0;

  return (
    <div
      className="bg-table-root"
      onPointerDown={handleFloorPointerDown}
      onContextMenu={(e) => {
        if (targeting) {
          e.preventDefault();
          setTargeting(null);
        }
      }}
    >
      {/* Subtle Battlegrounds emblem watermark */}
      <svg className="bg-arena-watermark" viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="88" fill="none" stroke="#f0ca72" strokeWidth="6" />
        <path d="M100 28 A72 72 0 1 1 36 130 A50 50 0 1 0 112 46 A30 30 0 1 1 78 106" fill="none" stroke="#f0ca72" strokeWidth="9" strokeLinecap="round" />
      </svg>

      {/* Clickable Tavern Corner Braziers */}
      <button
        key={`bz-l-${brazierFlare.left}`}
        type="button"
        className={`hs-brazier-prop left ${brazierFlare.left > 0 ? 'flare' : ''}`}
        onClick={() => handleBrazierClick('left')}
        title={t('酒馆火盆（点击互动）', 'Tavern Brazier')}
        aria-label={t('酒馆左侧火盆', 'Left Tavern Brazier')}
      >
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <defs>
            <radialGradient id="bzGlowL" cx="50%" cy="46%" r="50%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="45%" stopColor="#f97316" />
              <stop offset="100%" stopColor="#7c2d12" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="22" cy="22" r="20" fill="url(#bzGlowL)" opacity="0.65" />
          <circle cx="22" cy="23" r="12" fill="#3a2515" stroke="#c59642" strokeWidth="2.4" />
          <path d="M22 10 Q29 18 27 25 Q25 30 22 30 Q18 30 16 25 Q15 18 22 10 Z" fill="#f97316" />
          <path d="M22 15 Q26 20 25 24 Q24 27 22 27 Q20 27 19 24 Q18 20 22 15 Z" fill="#fde047" />
        </svg>
      </button>

      <button
        key={`bz-r-${brazierFlare.right}`}
        type="button"
        className={`hs-brazier-prop right ${brazierFlare.right > 0 ? 'flare' : ''}`}
        onClick={() => handleBrazierClick('right')}
        title={t('酒馆火盆（点击互动）', 'Tavern Brazier')}
        aria-label={t('酒馆右侧火盆', 'Right Tavern Brazier')}
      >
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <defs>
            <radialGradient id="bzGlowR" cx="50%" cy="46%" r="50%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="45%" stopColor="#f97316" />
              <stop offset="100%" stopColor="#7c2d12" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="22" cy="22" r="20" fill="url(#bzGlowR)" opacity="0.65" />
          <circle cx="22" cy="23" r="12" fill="#3a2515" stroke="#c59642" strokeWidth="2.4" />
          <path d="M22 10 Q29 18 27 25 Q25 30 22 30 Q18 30 16 25 Q15 18 22 10 Z" fill="#f97316" />
          <path d="M22 15 Q26 20 25 24 Q24 27 22 27 Q20 27 19 24 Q18 20 22 15 Z" fill="#fde047" />
        </svg>
      </button>

      {/* Top-Left minimal Turn, Cap, Active 5 Tribes & Live Spell/Gem Bonus Pills */}
      <div className="floating-turn-badge">
        <span className="hud-pill" style={{ color: '#fde047' }}>{t(`第 ${state.turn} 回合`, `Turn ${state.turn}`)}</span>
        <span className="hud-pill">
          {damageCap === null ? t('🔥 无锁血', '🔥 No Cap') : t(`🛡 限伤 ${damageCap}`, `🛡 Cap ${damageCap}`)}
        </span>
        <div className="hud-tribes-strip" title={t('本局 5 个种族', '5 Active Lobby Tribes')}>
          {state.activeTribes.map((tr) => (
            <span
              key={tr}
              className="hud-tribe-pill"
              style={{ borderColor: TRIBE_COLORS[tr] ?? '#c59642' }}
            >
              <span className="hud-tribe-dot" style={{ background: TRIBE_COLORS[tr] ?? '#c59642' }} />
              {locTribe(tr, lang, TRIBE_LABELS_ZH)}
            </span>
          ))}
        </div>
        {(() => {
          const sb = getSpellStatBonus(human);
          const gb = getBloodGemBonus(human);
          const extraGemAtk = gb.attack - 1;
          const extraGemHp = gb.health - 1;
          const showGem =
            state.activeTribes.includes('QUILBOAR') || extraGemAtk > 0 || extraGemHp > 0;
          const feedQueue = getDemonFeedQueue(human);
          const feedTotal = feedQueue.reduce((s, n) => s + n, 0);
          return (
            <div className="hud-buffs-strip">
              <span
                className={`hud-buff-pill hud-buff-spell ${sb.attack > 0 || sb.health > 0 ? 'is-active' : ''}`}
                title={t(`酒馆法术额外属性加成：+${sb.attack}/+${sb.health}（含光环）`, `Tavern Spell Bonus Stats: +${sb.attack}/+${sb.health} (incl. auras)`)}
              >
                {t(`✨ 法术 +${sb.attack}/+${sb.health}`, `✨ Spells +${sb.attack}/+${sb.health}`)}
              </span>
              {showGem && (
                <span
                  className={`hud-buff-pill hud-buff-gem ${extraGemAtk > 0 || extraGemHp > 0 ? 'is-active' : ''}`}
                  title={t(
                    `鲜血宝石当前效果：+${gb.attack}/+${gb.health}（基础 +1/+1，额外加成 +${extraGemAtk}/+${extraGemHp}）`,
                    `Blood Gems: +${gb.attack}/+${gb.health} (base +1/+1, bonus +${extraGemAtk}/+${extraGemHp})`,
                  )}
                >
                  {t(`💎 宝石 +${gb.attack}/+${gb.health}`, `💎 Gems +${gb.attack}/+${gb.health}`)}
                </span>
              )}
              {feedTotal > 0 && (
                <span
                  className="hud-buff-pill hud-buff-feed is-active"
                  title={t(
                    `待触发恶魔饲料：共 ${feedTotal} 个（后续刷新依次：${feedQueue.map((n, idx) => `第${idx + 1}次×${n}`).join('，')}）`,
                    `Pending Demon Feed: ${feedTotal} (${feedQueue.map((n, idx) => `Roll ${idx + 1}: ×${n}`).join(', ')})`,
                  )}
                >
                  {t(`🍖 饲料 ×${feedTotal}（下刷 +${feedQueue[0]}）`, `🍖 Feed ×${feedTotal} (next +${feedQueue[0]})`)}
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* Top-Right ultra-compact floating utility pills */}
      <div className="floating-hud-bar">
        {targeting && (
          <button className="hud-pill-btn btn-danger" onClick={() => setTargeting(null)}>
            {t('取消：', 'Cancel: ')}{targeting.label}
          </button>
        )}
        {timerRemaining !== null && state.phase === 'RECRUIT' && (
          <span className="hud-pill" style={{ color: timerRemaining <= 15 ? '#fca5a5' : '#fde68a' }}>
            ⏱ {timerRemaining}s
          </span>
        )}
        {state.config.maxCapMode && (
          <>
            <span className="hud-pill" style={{ color: '#fde047', borderColor: '#f59e0b', background: 'rgba(120, 53, 15, 0.72)' }}>
              {t('✨ 上限模式', '✨ Max-Cap')}
            </span>
            {state.phase === 'RECRUIT' && !human.timewarpSession && human.pendingChoices.length === 0 && (
              <>
                <button
                  className="hud-pill-btn"
                  style={{ color: '#bae6fd', borderColor: '#38bdf8' }}
                  title={t('打开小型时空扭曲酒馆（严格遵守本局种族规则）', 'Open Minor Timewarped Tavern')}
                  onClick={() => {
                    sfx.buttonClick();
                    mutateWithUndo((next) => {
                      const h = next.players.find((p) => p.isHuman)!;
                      openTimewarpSession(next, h, 'MINOR', catalog);
                      return { ok: true };
                    });
                  }}
                >
                  {t('⏳ 小时空', '⏳ Minor TW')}
                </button>
                <button
                  className="hud-pill-btn"
                  style={{ color: '#fde68a', borderColor: '#f59e0b' }}
                  title={t('打开大型时空扭曲酒馆（严格遵守本局种族规则）', 'Open Major Timewarped Tavern')}
                  onClick={() => {
                    sfx.buttonClick();
                    mutateWithUndo((next) => {
                      const h = next.players.find((p) => p.isHuman)!;
                      openTimewarpSession(next, h, 'MAJOR', catalog);
                      return { ok: true };
                    });
                  }}
                >
                  {t('⏳ 大时空', '⏳ Major TW')}
                </button>
              </>
            )}
          </>
        )}
        {state.config.trainingMode && state.phase === 'RECRUIT' && (
          <button
            className="hud-pill-btn"
            disabled={undoStack.length === 0}
            onClick={() => {
              sfx.buttonClick();
              handleUndo();
            }}
          >
            {t(`↶ 撤销 (${undoStack.length})`, `↶ Undo (${undoStack.length})`)}
          </button>
        )}
        <button
          className={`hud-pill-btn ${drawerOpen ? 'active' : ''}`}
          onClick={() => {
            sfx.buttonClick();
            setDrawerOpen((o) => !o);
          }}
        >
          {t('🛠 训练插件', '🛠 Tools')}
        </button>
        <button
          className="hud-pill-btn"
          title={t('切换语言 / Switch Language', 'Switch Language / 切换语言')}
          onClick={() => {
            sfx.buttonClick();
            toggleLang();
          }}
        >
          {isEn ? '中文' : 'EN'}
        </button>
        <div style={{ position: 'relative' }}>
          <button
            className={`hud-pill-btn ${audioMenuOpen ? 'active' : ''}`}
            onClick={() => {
              sfx.buttonClick();
              setAudioMenuOpen((o) => !o);
            }}
            title={t('原版音效 / BGM / 语音音量控制', 'Audio / BGM / Voice Volume')}
          >
            {muted ? '🔇' : '🔊'}
          </button>
          {audioMenuOpen && (
            <div
              style={{
                position: 'fixed',
                top: 40,
                right: 12,
                width: 224,
                background: 'rgba(22, 14, 9, 0.96)',
                border: '1.5px solid #c59642',
                zIndex: 220,
                borderRadius: 10,
                padding: '10px 12px',
                boxShadow: '0 12px 28px rgba(0,0,0,0.8)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 11.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b style={{ color: '#fde047' }}>{t('原版音频控制', 'Audio Controls')}</b>
                <button className="btn-sm" onClick={() => setMuted((m) => !m)}>
                  {muted ? t('取消静音', 'Unmute') : t('全部静音', 'Mute All')}
                </button>
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span>{t('游戏音效', 'SFX')}: {Math.round(sfxVolume * 100)}%</span>
                <input type="range" min={0} max={1} step={0.01} value={sfxVolume} onChange={(e) => setSfxVolume(Number(e.target.value))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span>{t('背景音乐', 'BGM')}: {Math.round(bgmVolume * 100)}%</span>
                <input type="range" min={0} max={1} step={0.01} value={bgmVolume} onChange={(e) => setBgmVolume(Number(e.target.value))} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, opacity: isEn ? 0.55 : 1 }}>
                <span>
                  {isEn ? 'Bob Voice (ZH only — muted)' : `鲍勃中文语音：${Math.round(voiceVolume * 100)}%`}
                </span>
                <input type="range" min={0} max={1} step={0.01} value={voiceVolume} disabled={isEn} onChange={(e) => setVoiceVolume(Number(e.target.value))} />
              </label>
            </div>
          )}
        </div>
        <button
          className="hud-pill-btn"
          title={t('保存当前对局进度（返回菜单或刷新页面后可继续）', 'Save current match progress')}
          onClick={() => {
            sfx.buttonClick();
            saveAutosave(state);
            setHasAutosave(state.phase !== 'GAME_OVER');
            showToast(t('💾 已保存当前对局进度', '💾 Match progress saved'));
          }}
        >
          {t('保存', 'Save')}
        </button>
        <button
          className="hud-pill-btn"
          title={t('保存并返回主菜单（可随时点击“继续上次对局”回来）', 'Save and return to main menu')}
          onClick={() => {
            sfx.buttonClick();
            saveAutosave(state);
            setHasAutosave(state.phase !== 'GAME_OVER');
            setState(null);
          }}
        >
          {t('菜单', 'Menu')}
        </button>
      </div>

      {/* LEFT 8-PLAYER FLOATING ARCHED STRIP */}
      <LobbySidebar state={state} catalog={catalog} nextOpponentId={nextOpp.opponent?.id ?? null} />

      {/* MAIN FULL-BLEED ARENA */}
      {state.phase === 'COMBAT' && state.lastHumanCombat ? (
        <CombatStage
          combat={state.lastHumanCombat}
          catalog={catalog}
          human={human}
          enemyPlayer={nextOpp.opponent}
          enemyName={nextOppHeroName}
          speed={combatSpeed}
          odds={odds}
          oddsLoading={oddsLoading}
          showOdds={state.config.trainingMode}
          onSpeedChange={setCombatSpeed}
          onActiveEventChange={setActiveCombatEventIdx}
          onInspectMinion={(minion, owner, x, y) => setTooltip({ payload: { kind: 'MINION', minion, player: owner }, x, y })}
          onLeaveMinion={() => setTooltip(null)}
          onFinish={handleAdvanceFromCombat}
        />
      ) : (
        <div className="bg-arena-surface">
          {/* TOP ROW: UPGRADE PLAQUE | BOB THE BARTENDER | REFRESH & FREEZE MEDALLIONS */}
          <div className="hs-bob-stage">
            <TavernUpgradeButton
              currentTier={human.tavernTier}
              upgradeCost={upgradeCost}
              gold={human.gold}
              flashKey={upgradeFlashKey}
              onClick={doUpgrade}
            />

            <HeroPlaque
              cardId="TB_BaconShopBob"
              name={t('鲍勃', 'Bob')}
              tier={human.tavernTier}
              size="bob"
              speechText={bobSpeech}
              className={upgradeFlashKey > 0 ? 'hs-bob-upgrade-pop' : ''}
            />

            <div className="hs-bob-right-controls">
              <TavernRefreshButton
                refreshCost={refreshCost}
                healthRefreshes={healthRefreshes}
                gold={human.gold}
                spinKey={refreshAnimKey}
                onClick={doRefresh}
              />

              <TavernFreezeButton
                frozen={human.shopFrozen}
                onClick={doFreeze}
              />

              {state.config.maxCapMode && state.phase === 'RECRUIT' && (
                <div className="maxcap-shop-controls">
                  {!human.turnCounters.initialShopCustomUsed &&
                    !human.turnCounters.shopBoughtThisTurn &&
                    human.turnCounters.refreshes === 0 && (
                      <button
                        className="maxcap-pill-btn initial"
                        title={t('每回合开始免费自选本页酒馆随从与法术（保留冻结）', 'Pick your starting tavern offers for free (keeps frozen)')}
                        onClick={() => {
                          sfx.buttonClick();
                          setCustomShopMode('INITIAL');
                        }}
                      >
                        {t('✨ 自选本回合酒馆', '✨ Custom Shop')}
                      </button>
                    )}
                  <button
                    className="maxcap-pill-btn"
                    title={t('消耗与普通刷新相同的铸币/免费刷新次数，自选本页刷出的卡牌', 'Choose the cards rolled on refresh (normal cost)')}
                    onClick={() => {
                      sfx.buttonClick();
                      setCustomShopMode('REFRESH');
                    }}
                  >
                    {t(
                      `✨ 自选刷新（${healthRefreshes > 0 ? '1血' : refreshCost === 0 ? '免费' : `${refreshCost}费`}）`,
                      `✨ Custom Roll (${healthRefreshes > 0 ? '1 HP' : refreshCost === 0 ? 'Free' : `${refreshCost}g`})`,
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* UPPER MIDDLE: BOB'S TAVERN (Oval Minion Tokens + Arched Spell Plaques) */}
          <div
            ref={shopZoneRef}
            className={`hs-shop-zone ${hoverSellZone ? 'sell-drop-active' : ''} ${human.shopFrozen ? 'frozen-glow' : ''}`}
          >
            {hoverSellZone && (
              <div className="hs-sell-drop-banner">{t('松开出售随从（+1 铸币）', 'Release to Sell (+1 Gold)')}</div>
            )}
            {(() => {
              const isDoubleSpeedShop =
                effectiveHeroId === 'BG34_HERO_002' ||
                human.secondHeroPowerId === 'BG34_HERO_002p' ||
                human.persistentData.denathriusRewardId === 'BG24_Reward_350';
              const tripleNeed = isDoubleSpeedShop ? 1 : 2;
              const tripleKey = (cid: string) => (COLORFUL_WHELP_SET.has(cid) ? '__COLORFUL_WHELP__' : cid);
              const ownedCopyCounts = new Map<string, number>();
              for (const m of human.board) {
                if (!m.isGolden && m.cardId !== 'BG25_HERO_100pt') {
                  const k = tripleKey(m.cardId);
                  ownedCopyCounts.set(k, (ownedCopyCounts.get(k) ?? 0) + 1);
                }
              }
              for (const hc of human.hand) {
                if (hc.kind === 'MINION' && hc.minion && !hc.minion.isGolden && hc.cardId !== 'BG25_HERO_100pt') {
                  const k = tripleKey(hc.cardId);
                  ownedCopyCounts.set(k, (ownedCopyCounts.get(k) ?? 0) + 1);
                }
              }
              return human.shop.map((offer, offerIdx) => {
              const effCost = getOfferEffectiveCost(human, offer, M1_SCRIPT_REGISTRY, catalog);
              const isSource = drag?.moved && drag.kind === 'SHOP_OFFER' && drag.offer.uid === offer.uid;
              const dealStyle: React.CSSProperties | undefined =
                refreshAnimKey > 0 ? { animationDelay: `${offerIdx * 36}ms` } : undefined;
              if (offer.kind === 'MINION' && offer.minion) {
                const isValid = !!targeting && isValidTarget(human, targeting.req, offer.minion.uid, catalog);
                const willTriple =
                  !offer.minion.isGolden &&
                  offer.cardId !== 'BG25_HERO_100pt' &&
                  !M1_SCRIPT_REGISTRY.minions[offer.cardId]?.alwaysGoldenNoReward &&
                  (ownedCopyCounts.get(tripleKey(offer.cardId)) ?? 0) >= tripleNeed;
                return (
                  <div
                    key={`${refreshAnimKey}-${offer.uid}`}
                    data-shop-uid={offer.minion.uid}
                    className={`hs-shop-offer-wrap ${refreshAnimKey > 0 ? 'hs-shop-deal-in' : ''} ${isSource ? 'is-dragging-source' : ''}`}
                    style={dealStyle}
                  >
                    <MinionToken
                      minion={offer.minion}
                      catalog={catalog}
                      player={human}
                      costBadge={effCost}
                      showTierBadge
                      frozen={offer.frozen}
                      validTarget={isValid}
                      tripleReady={willTriple}
                      darkmoonTicket={Boolean(offer.hasDarkmoonTicket || offer.minion.customData.hasDarkmoonTicket)}
                      conditionGlow={offer.cardId === 'BG24_018' && human.turnCounters.wonLastCombat === false}
                      conditionBadge={t('💰 5币', '💰 5g')}
                      isDraggingSource={!!isSource}
                      onClick={() => {
                        if (isValid && offer.minion) handleTargetClick(offer.minion.uid);
                      }}
                      onDoubleClick={() => {
                        if (!targeting && !isModalLocked) doBuyOffer(offer.uid);
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || targeting || isModalLocked) return;
                        dragMovedRef.current = false;
                        setDrag({
                          kind: 'SHOP_OFFER',
                          offer,
                          pointerId: e.pointerId,
                          pointerType: e.pointerType,
                          startX: e.clientX,
                          startY: e.clientY,
                          x: e.clientX,
                          y: e.clientY,
                          moved: false,
                          vx: 0,
                          vy: 0,
                          tiltX: 0,
                          tiltY: 0,
                          tiltZ: 0,
                        });
                      }}
                      onMouseEnter={(e) => setTooltip({ payload: { kind: 'MINION', minion: offer.minion!, player: human }, x: e.clientX, y: e.clientY })}
                      onMouseMove={(e) => setTooltip({ payload: { kind: 'MINION', minion: offer.minion!, player: human }, x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => setTooltip(null)}
                    />
                  </div>
                );
              }
              const spDef = catalog.spellById[offer.cardId];
              return (
                <div
                  key={`${refreshAnimKey}-${offer.uid}`}
                  className={`hs-shop-spell-plaque ${offer.frozen ? 'frozen' : ''} ${refreshAnimKey > 0 ? 'hs-shop-deal-in' : ''} ${isSource ? 'is-dragging-source' : ''}`}
                  style={dealStyle}
                  onDoubleClick={() => {
                    if (!targeting && !isModalLocked) doBuyOffer(offer.uid);
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || targeting || isModalLocked) return;
                    dragMovedRef.current = false;
                    setDrag({
                      kind: 'SHOP_OFFER',
                      offer,
                      pointerId: e.pointerId,
                      pointerType: e.pointerType,
                      startX: e.clientX,
                      startY: e.clientY,
                      x: e.clientX,
                      y: e.clientY,
                      moved: false,
                      vx: 0,
                      vy: 0,
                      tiltX: 0,
                      tiltY: 0,
                      tiltZ: 0,
                    });
                  }}
                  onMouseEnter={(e) => setTooltip({ payload: { kind: 'SPELL', cardId: offer.cardId, cost: effCost }, x: e.clientX, y: e.clientY })}
                  onMouseMove={(e) => setTooltip({ payload: { kind: 'SPELL', cardId: offer.cardId, cost: effCost }, x: e.clientX, y: e.clientY })}
                  onMouseLeave={() => setTooltip(null)}
                >
                  <TavernStarBadge tier={spDef?.techLevel ?? 1} size="sm" className="hs-token-star-pos" />
                  <CardCoinBadge cost={effCost} size="sm" className="hs-token-coin-pos" />
                  <div className="hs-shop-spell-art">
                    <CardArt cardId={offer.cardId} name={locCardName(offer.cardId, spDef?.name ?? offer.cardId, lang)} tribe="NAGA" />
                    <div className="hs-card-art-gloss" />
                  </div>
                  <div className="hs-shop-spell-ribbon">
                    <span>{locCardName(offer.cardId, spDef?.name ?? offer.cardId, lang)}</span>
                  </div>
                  <div className="hs-shop-spell-tag">{t('酒馆法术', 'Tavern Spell')}</div>
                  {offer.frozen && (
                    <svg className="hs-ice-overlay" viewBox="0 0 100 130" aria-hidden="true">
                      <rect x="3" y="3" width="94" height="124" rx="14" fill="rgba(96,165,250,0.2)" stroke="#bae6fd" strokeWidth="3" />
                      <polygon points="4,30 22,12 28,38 10,50" fill="rgba(186,230,253,0.72)" stroke="#f0f9ff" strokeWidth="1.2" />
                      <polygon points="96,94 78,118 70,88 88,78" fill="rgba(191,219,254,0.7)" stroke="#f0f9ff" strokeWidth="1.2" />
                    </svg>
                  )}
                </div>
              );
            });
            })()}
          </div>

          {/* CENTER HORIZONTAL DIVIDER + BURNING ROPE */}
          <div className="bg-board-divider">
            <div className="bg-board-divider-line" />
            {showRope && (
              <div className="hs-rope-track">
                <div className="hs-rope-burn" style={{ width: `${ropePct}%` }} />
              </div>
            )}
          </div>

          {/* LOWER MIDDLE: PLAYER BOARD (Oval Minion Tokens) */}
          <div ref={boardZoneRef} className="hs-board-zone">
            {human.board.length === 0 && (
              <div className="hs-zone-hint">{t(`拖拽或点击手牌中的随从上场（上限 ${MAX_BOARD_SIZE}）`, `Drag or click a minion from hand to play (max ${MAX_BOARD_SIZE})`)}</div>
            )}
            {human.board.map((m, idx) => {
              const isSelfExcluded =
                targeting?.sourceKind === 'MINION_ACTIVATE' &&
                (targeting.req.startsWith('other_') || targeting.req.startsWith('any_other_')) &&
                m.uid === targeting.sourceUid;
              const isValid = !!targeting && !isSelfExcluded && isValidTarget(human, targeting.req, m.uid, catalog);
              const showSlotBefore =
                (drag?.kind === 'HAND_CARD' && drag.card.kind === 'MINION') || drag?.kind === 'BOARD_MINION';
              const slotMag =
                showSlotBefore &&
                hoverInsertIdx === idx &&
                isDragMagnetic &&
                (hasTribe(m, 'MECHANICAL', catalog) ||
                  (drag?.kind === 'HAND_CARD' && drag.card.cardId === 'BG_DEEP_015' && hasTribe(m, 'UNDEAD', catalog)));
              const isSelected = selectedBoardUid === m.uid;
              const isBoardDragSource = drag?.moved && drag.kind === 'BOARD_MINION' && drag.minion.uid === m.uid;
              const isMagHost = magneticHostUid === m.uid;
              const mSc = M1_SCRIPT_REGISTRY.minions[m.cardId];
              const sellVal = m.cardId === 'BG24_018' && human.turnCounters.wonLastCombat === false ? (m.isGolden ? 10 : 5) : 1;

              return (
                <React.Fragment key={m.uid}>
                  {showSlotBefore && hoverInsertIdx === idx && (
                    <div className={`insert-slot ${slotMag ? 'magnetic' : 'active'}`} title={slotMag ? t('磁力融合', 'Magnetize') : t('插入位置', 'Insert here')} />
                  )}
                  <div data-board-idx={idx} data-board-uid={m.uid} style={{ position: 'relative' }}>
                    <MinionToken
                      minion={m}
                      boardUid={m.uid}
                      catalog={catalog}
                      player={human}
                      board={human.board}
                      selected={isSelected}
                      validTarget={isValid}
                      magneticTarget={isMagHost}
                      isDraggingSource={!!isBoardDragSource}
                      recruitEnter={enteringUids.has(m.uid)}
                      vfxType={recruitBuffUids.has(m.uid) ? 'BUFF' : null}
                      onClick={() => {
                        if (isValid) handleTargetClick(m.uid);
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || targeting || isModalLocked) return;
                        dragMovedRef.current = false;
                        setDrag({
                          kind: 'BOARD_MINION',
                          minion: m,
                          fromIndex: idx,
                          pointerId: e.pointerId,
                          pointerType: e.pointerType,
                          startX: e.clientX,
                          startY: e.clientY,
                          x: e.clientX,
                          y: e.clientY,
                          moved: false,
                          vx: 0,
                          vy: 0,
                          tiltX: 0,
                          tiltY: 0,
                          tiltZ: 0,
                        });
                      }}
                      onMouseEnter={(e) => setTooltip({ payload: { kind: 'MINION', minion: m, player: human }, x: e.clientX, y: e.clientY })}
                      onMouseMove={(e) => setTooltip({ payload: { kind: 'MINION', minion: m, player: human }, x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => setTooltip(null)}
                    />
                    {isSelected && (
                      <div className="hs-selected-actions">
                        <button className="btn-danger btn-sm" onClick={() => doSellMinion(m.uid)}>
                          {t(`出售 +${sellVal}费`, `Sell +${sellVal}g`)}
                        </button>
                        {mSc?.onActivate && (
                          <button
                            className="btn-primary btn-sm"
                            disabled={!!m.customData.activatedThisTurn || human.gold < (mSc.activateCost ?? 0)}
                            onClick={(e) => {
                              if (mSc.needsTarget && mSc.needsTarget !== 'none') {
                                const excludeSelf = mSc.needsTarget.startsWith('other_') || mSc.needsTarget.startsWith('any_other_');
                                const hasTarget = human.board.some(
                                  (cand) => (!excludeSelf || cand.uid !== m.uid) && isValidTarget(human, mSc.needsTarget!, cand.uid, catalog),
                                ) || human.shop.some(
                                  (o) => o.kind === 'MINION' && o.minion && isValidTarget(human, mSc.needsTarget!, o.minion.uid, catalog),
                                );
                                if (!hasTarget) {
                                  showToast(t('场上没有符合条件的发动目标', 'No valid target to activate'));
                                  return;
                                }
                                setSelectedBoardUid(null);
                                setTargeting({
                                  sourceKind: 'MINION_ACTIVATE',
                                  sourceUid: m.uid,
                                  req: mSc.needsTarget,
                                  label: `${locCardName(m.cardId, getMinionName(m, catalog), lang)}·${t('发动', 'Activate')}`,
                                  startX: e.clientX,
                                  startY: e.clientY,
                                  x: e.clientX,
                                  y: e.clientY,
                                });
                                return;
                              }
                              setSelectedBoardUid(null);
                              mutateWithUndo(
                                (next) => activateMinionAbility(next, next.players.find((p) => p.isHuman)!, m.uid, catalog, M1_SCRIPT_REGISTRY),
                                true,
                                () => sfx.buff(),
                              );
                            }}
                          >
                            {t(`⚡发动(${mSc.activateCost ?? 0}费)`, `⚡Activate (${mSc.activateCost ?? 0}g)`)}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
            {((drag?.kind === 'HAND_CARD' && drag.card.kind === 'MINION') || drag?.kind === 'BOARD_MINION') &&
              hoverInsertIdx === human.board.length &&
              human.board.length > 0 && <div className="insert-slot active" />}
          </div>

          {/* BOTTOM: [OLD GOD / TRINKETS / 2ND HP] | HERO PLAQUE | PRIMARY HERO POWER */}
          <div className="hs-bottom-stage">
            <div className="hs-player-hero-cluster">
              <div className="hs-hero-left-extras">
                {(() => {
                  const ogId = typeof human.persistentData.oldGodId === 'string' ? human.persistentData.oldGodId : '';
                  if (!ogId) return null;
                  const ogName =
                    ogId === 'BGFYM_000'
                      ? t('克苏恩', "C'Thun")
                      : ogId === 'BGFYM_009'
                        ? t('恩佐斯', "N'Zoth")
                        : ogId === 'BGFYM_011'
                          ? t('亚煞极', "Y'Shaarj")
                          : t('古神', 'Old God');
                  const ogWake = ogId === 'BGFYM_009' ? 3 : 4;
                  const ogAtk = Number(human.persistentData.oldGodAtk ?? 10);
                  const ogHp = Number(human.persistentData.oldGodHp ?? 10);
                  return (
                    <div
                      className="old-god-badge"
                      title={t(
                        `${ogName}：本场战斗中每有 ${ogWake} 个友方畸变怪死亡后苏醒登场（当前身材 ${ogAtk}/${ogHp}）`,
                        `${ogName}: Awakens after ${ogWake} friendly Aberrations die in combat (${ogAtk}/${ogHp})`,
                      )}
                    >
                      <div className="old-god-name">✦ {ogName}</div>
                      <div className="old-god-stats">
                        <span className="og-atk">{ogAtk}</span> / <span className="og-hp">{ogHp}</span>
                      </div>
                      <div className="old-god-sub">{t(`沉睡（死${ogWake}醒）`, `Dormant (${ogWake} deaths)`)}</div>
                    </div>
                  );
                })()}
                {(() => {
                  const lesser = human.lesserTrinketId ? TRINKET_BY_ID[human.lesserTrinketId] : null;
                  const greater = human.majorTrinketId ? TRINKET_BY_ID[human.majorTrinketId] : null;
                  if (!lesser && !greater) return null;
                  return (
                    <div className="hs-trinket-stack">
                      {lesser && (
                        <div className="tw-trinket-badge" title={`${locCardName(lesser.id, lesser.name, lang)} (${lesser.cost}g): ${locCardText(lesser.id, lesser.text, false, lang)}`}>
                          <div className="tw-trinket-title">🔮 {locCardName(lesser.id, lesser.name, lang)}</div>
                          <div className="tw-trinket-sub">{t('小型饰品', 'Lesser Trinket')}</div>
                        </div>
                      )}
                      {greater && (
                        <div className="tw-trinket-badge" title={`${locCardName(greater.id, greater.name, lang)} (${greater.cost}g): ${locCardText(greater.id, greater.text, false, lang)}`}>
                          <div className="tw-trinket-title">💎 {locCardName(greater.id, greater.name, lang)}</div>
                          <div className="tw-trinket-sub">{t('大型饰品', 'Greater Trinket')}</div>
                        </div>
                      )}
                    </div>
                  );
                })()}
                {(() => {
                  const hp2Id = human.secondHeroPowerId;
                  if (!hp2Id) return null;
                  const hp2Def = catalog.secondHeroPowerById[hp2Id];
                  if (!hp2Def) return null;
                  const hp2Cost = getSecondHeroPowerEffectiveCost(human, catalog);
                  const hp2Passive = hp2Def.cost < 0 || hp2Id === 'BG34_HERO_002p' || hp2Id === 'BG20_HERO_242p' || hp2Id === 'TB_BaconShop_HP_086' || hp2Id === 'BG34_HERO_000p' || hp2Id === 'BG32_HERO_002p';
                  const hp2Cd = Number(human.secondHeroPowerCustomData?.cooldown ?? 0);
                  const hp2Used = Boolean(human.secondHeroPowerUsedThisTurn) || (hp2Id === 'BG31_HERO_005p' && Boolean(human.secondHeroPowerCustomData?.usedOnce)) || hp2Cd > 0;
                  const hp2Usable = state.phase === 'RECRUIT' && !isModalLocked && !hp2Passive && !hp2Used && human.gold >= hp2Cost;
                  const handleSecondHpClick = (e: React.MouseEvent) => {
                    if (!hp2Usable) return;
                    const req = getSecondHeroPowerTargetReq(hp2Id);
                    if (req !== 'none') {
                      if (!hasAnyValidTarget(human, req, catalog)) {
                        showToast('当前没有合法第二技能目标');
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      setTargeting({
                        sourceKind: 'SECOND_HERO_POWER',
                        sourceUid: hp2Id,
                        req,
                        label: hp2Def.name,
                        startX: rect.left + rect.width / 2,
                        startY: rect.top + rect.height / 2,
                        x: e.clientX,
                        y: e.clientY,
                      });
                      return;
                    }
                    const hp2Rect = e.currentTarget.getBoundingClientRect();
                    mutateWithUndo(
                      (next) => useSecondHeroPower(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY),
                      true,
                      () => {
                        sfx.heroPower();
                        if (hp2Id !== 'BG28_HERO_400p') {
                          spawnPointBurst(hp2Rect.left + hp2Rect.width / 2, hp2Rect.top + hp2Rect.height / 2, 'heropower', hp2Def.name);
                        }
                      },
                    );
                  };
                  return (
                    <div className="tw-second-hp-wrap" title={`${locCardName(hp2Def.spellId || hp2Id, hp2Def.name, lang)}: ${locCardText(hp2Def.spellId || hp2Id, hp2Def.text, false, lang)}${hp2Cd > 0 ? t(`（冷却 ${hp2Cd} 回合）`, ` (Cooldown ${hp2Cd})`) : ''}`}>
                      <HeroPowerCoin
                        cardId={hp2Def.spellId || hp2Id}
                        name={locCardName(hp2Def.spellId || hp2Id, hp2Def.name, lang)}
                        cost={hp2Cost}
                        isPassive={hp2Passive}
                        usable={hp2Usable}
                        used={hp2Used}
                        onClick={handleSecondHpClick}
                      />
                      <span className="tw-second-hp-tag">{t('⏳二技', '⏳2nd')}</span>
                    </div>
                  );
                })()}
              </div>
              <div className="hs-hero-plaque-wrap">
                {(() => {
                  const activeSecId = String(human.persistentData.akazSecretId ?? '');
                  const activeSec = activeSecId ? AKAZ_SECRET_BY_ID[activeSecId] : null;
                  if (!activeSec) return null;
                  return (
                    <div
                      className="hs-secret-orb"
                      title={`${t('奥秘：', 'Secret: ')}${locCardName(activeSec.id, activeSec.name, lang)}`}
                      onMouseEnter={(e) => setTooltip({ payload: { kind: 'SPELL', cardId: activeSec.id, nameOverride: locCardName(activeSec.id, activeSec.name, lang), textOverride: locCardText(activeSec.id, activeSec.desc, false, lang), player: human }, x: e.clientX, y: e.clientY })}
                      onMouseMove={(e) => setTooltip({ payload: { kind: 'SPELL', cardId: activeSec.id, nameOverride: locCardName(activeSec.id, activeSec.name, lang), textOverride: locCardText(activeSec.id, activeSec.desc, false, lang), player: human }, x: e.clientX, y: e.clientY })}
                      onMouseLeave={() => setTooltip(null)}
                    >
                      <span>?</span>
                    </div>
                  );
                })()}
                <HeroPlaque
                  cardId={human.heroId}
                  name={locHeroName(human.heroId, heroDef?.name ?? t('你', 'You'), lang)}
                  health={human.health}
                  armor={human.armor}
                  size="lg"
                />
              </div>
              <HeroPowerCoin
                cardId={
                  effectiveHeroId === 'BG31_HERO_811'
                    ? Number(human.heroPowerCustomData.zergTier ?? 1) >= 3
                      ? 'BG31_HERO_811p3'
                      : Number(human.heroPowerCustomData.zergTier ?? 1) === 2
                        ? 'BG31_HERO_811p2'
                        : 'BG31_HERO_811p'
                    : (heroHpDef?.heroPowerId ?? effectiveHeroId)
                }
                name={
                  effectiveHeroId === 'BG31_HERO_811'
                    ? Number(human.heroPowerCustomData.zergTier ?? 1) >= 3
                      ? t('雷兽窟', 'Ultralisk Cavern')
                      : Number(human.heroPowerCustomData.zergTier ?? 1) === 2
                        ? t('进化腔', 'Evolution Chamber')
                        : t('孵化池', 'Spawning Pool')
                    : locHeroPowerName(effectiveHeroId, heroHpDef?.heroPowerName ?? t('技能', 'Hero Power'), lang)
                }
                cost={hpEffCost}
                isPassive={!!heroSc?.isPassive || (effectiveHeroId === 'BG31_HERO_811' && Number(human.heroPowerCustomData.zergTier ?? 1) >= 3)}
                usable={hpUsable}
                used={hpUsed}
                badgeText={
                  effectiveHeroId === 'TB_BaconShop_HERO_43'
                    ? human.heroPowerCustomData.brannDone
                      ? t('已完成', 'Done')
                      : t(`还剩${Math.max(0, 4 - Number(human.heroPowerCustomData.bcCnt ?? 0))}个`, `${Math.max(0, 4 - Number(human.heroPowerCustomData.bcCnt ?? 0))} left`)
                    : effectiveHeroId === 'BG37_HERO_300'
                      ? t(`等级${Math.min(6, 1 + (human.turnCounters.minionsBought ?? 0))}`, `T${Math.min(6, 1 + (human.turnCounters.minionsBought ?? 0))}`)
                      : null
                }
                onClick={handleHeroPowerClick}
                onMouseEnter={(e) => setTooltip({ payload: { kind: 'HERO_POWER', heroId: effectiveHeroId, player: human }, x: e.clientX, y: e.clientY })}
                onMouseMove={(e) => setTooltip({ payload: { kind: 'HERO_POWER', heroId: effectiveHeroId, player: human }, x: e.clientX, y: e.clientY })}
                onMouseLeave={() => setTooltip(null)}
              />
            </div>
          </div>

          {/* FANNED FULL HEARTHSTONE HAND ARC */}
          <div
            className={`hs-hand-fan ${isModalLocked ? 'is-modal-locked' : ''} ${human.hand.length >= 6 ? 'hand-crowded' : ''} ${human.hand.length >= 8 ? 'hand-full' : ''}`}
            style={{ '--hand-count': human.hand.length } as React.CSSProperties}
          >
            {human.hand.map((hc, i) => {
              const total = human.hand.length;
              const mid = (total - 1) / 2;
              const deg = (i - mid) * Math.min(4.5, 16 / Math.max(1, total));
              const lift = Math.abs(i - mid) * 3;
              const isHandDragSource = drag?.moved && drag.kind === 'HAND_CARD' && drag.card.uid === hc.uid;
              const isLocked = !!hc.lockedTurns && hc.lockedTurns > 0;
              const isCardPlayable =
                state.phase === 'RECRUIT' &&
                !isModalLocked &&
                !isLocked &&
                (hc.kind === 'TRIPLE_REWARD' ||
                  ((hc.kind === 'SPELL' || hc.kind === 'CUSTOM_SPELL') && hc.cardId !== 'BG36_520t') ||
                  (hc.kind === 'MINION' && (human.board.length < MAX_BOARD_SIZE || (!!hc.minion && hasKeyword(hc.minion, 'MAGNETIC')))));
              return (
                <div
                  key={hc.uid}
                  className={`hs-hand-card-slot ${isHandDragSource ? 'is-dragging-source' : ''} ${isLocked ? 'is-locked-card' : ''}`}
                  style={{
                    zIndex: 35 + i,
                    transform: `translateY(${lift}px) rotate(${deg}deg)`,
                  }}
                  onMouseEnter={() => {
                    if (!drag?.moved) sfx.cardHover();
                  }}
                >
                  {isLocked && <div className="hand-lock-badge">{t(`🔒 ${hc.lockedTurns}回合`, `🔒 ${hc.lockedTurns}T`)}</div>}
                  <HearthstoneCard
                    kind={hc.kind === 'CUSTOM_SPELL' ? 'SPELL' : hc.kind}
                    cardId={hc.cardId}
                    catalog={catalog}
                    minion={hc.minion}
                    player={human}
                    handCard={hc}
                    discoverTier={hc.discoverTier}
                    nameOverride={hc.nameOverride}
                    textOverride={hc.textOverride}
                    size="hand"
                    playable={isCardPlayable}
                    conditionGlow={hc.kind === 'MINION' && hc.cardId === 'BG24_018' && human.turnCounters.wonLastCombat === false}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || targeting || isModalLocked) return;
                      if (isLocked) {
                        showToast(`该卡牌已锁定，${hc.lockedTurns} 回合后解锁`);
                        return;
                      }
                      dragMovedRef.current = false;
                      setDrag({
                        kind: 'HAND_CARD',
                        card: hc,
                        pointerId: e.pointerId,
                        pointerType: e.pointerType,
                        startX: e.clientX,
                        startY: e.clientY,
                        x: e.clientX,
                        y: e.clientY,
                        moved: false,
                        vx: 0,
                        vy: 0,
                        tiltX: 0,
                        tiltY: 0,
                        tiltZ: 0,
                      });
                    }}
                    onMouseEnter={(e) => {
                      if (hc.kind === 'MINION' && hc.minion) {
                        setTooltip({ payload: { kind: 'MINION', minion: hc.minion, player: human }, x: e.clientX, y: e.clientY });
                      } else if (hc.kind === 'TRIPLE_REWARD') {
                        setTooltip({ payload: { kind: 'TRIPLE_REWARD', discoverTier: hc.discoverTier ?? Math.min(6, human.tavernTier + 1) }, x: e.clientX, y: e.clientY });
                      } else {
                        setTooltip({ payload: { kind: 'SPELL', cardId: hc.cardId, cost: 0, nameOverride: hc.nameOverride, textOverride: hc.textOverride, player: human, handCard: hc }, x: e.clientX, y: e.clientY });
                      }
                    }}
                    onMouseMove={(e) => {
                      if (hc.kind === 'MINION' && hc.minion) {
                        setTooltip({ payload: { kind: 'MINION', minion: hc.minion, player: human }, x: e.clientX, y: e.clientY });
                      } else if (hc.kind === 'TRIPLE_REWARD') {
                        setTooltip({ payload: { kind: 'TRIPLE_REWARD', discoverTier: hc.discoverTier ?? Math.min(6, human.tavernTier + 1) }, x: e.clientX, y: e.clientY });
                      } else {
                        setTooltip({ payload: { kind: 'SPELL', cardId: hc.cardId, cost: 0, nameOverride: hc.nameOverride, textOverride: hc.textOverride, player: human, handCard: hc }, x: e.clientX, y: e.clientY });
                      }
                    }}
                    onMouseLeave={() => setTooltip(null)}
                  />
                </div>
              );
            })}
          </div>

          {/* RIGHT-CENTER CLASSIC END TURN OVAL BUTTON IN CARVED SOCKET */}
          <div className="hs-end-turn-anchor">
            <div className="hs-end-turn-socket">
              <button
                className={`hs-end-turn-btn ${isEndingTurn ? 'is-ending' : human.gold === 0 ? 'ready-glow' : ''}`}
                disabled={isEndingTurn || isModalLocked}
                onMouseEnter={() => !isEndingTurn && !isModalLocked && sfx.hover()}
                onClick={handleEndTurn}
              >
                {isEndingTurn ? t('结算中...', 'Resolving...') : t('准备就绪', 'Ready')}
              </button>
            </div>
          </div>

          {/* BOTTOM-RIGHT 10-COIN GOLD TRAY */}
          <div className={`hs-gold-tray ${goldTrayPulse ? 'is-pulsing' : ''}`}>
            <div className="hs-gold-label">
              <GoldCoinIcon size={17} />
              <span>{human.gold} / {human.maxGold}</span>
            </div>
            <div className="hs-coin-slots">
              {Array.from({ length: 10 }, (_, idx) => {
                const status =
                  idx < human.gold ? 'filled' : idx < human.maxGold ? 'spent' : 'locked';
                return <div key={idx} className={`hs-coin-pip ${status}`} />;
              })}
            </div>
          </div>
        </div>
      )}

      {/* HDT-STYLE FLOATING OVERLAY TRAINING DRAWER (Collapsed by default!) */}
      {drawerOpen && (
        <TrainingDrawer
          state={state}
          catalog={catalog}
          tab={drawerTab}
          onTabChange={setDrawerTab}
          canUndo={undoStack.length > 0}
          undoDepth={undoStack.length}
          timerPaused={timerPaused}
          timerRemaining={timerRemaining}
          snapshots={snapshots}
          history={history}
          activeCombatEventIdx={activeCombatEventIdx}
          nextOdds={odds}
          nextOddsLoading={oddsLoading}
          onUndo={handleUndo}
          onToggleKeepSeedOnUndo={() =>
            setState((prev) => (prev ? { ...prev, config: { ...prev.config, keepSeedOnUndo: !prev.config.keepSeedOnUndo } } : prev))
          }
          onToggleTrainingMode={() =>
            setState((prev) => (prev ? { ...prev, config: { ...prev.config, trainingMode: !prev.config.trainingMode } } : prev))
          }
          onSetTimerSeconds={(sec) => {
            setTimerPaused(false);
            setState((prev) => (prev ? { ...prev, config: { ...prev.config, turnTimerSeconds: sec } } : prev));
          }}
          onToggleTimerPause={() => setTimerPaused((p) => !p)}
          onSaveSnapshot={(name) => {
            const snap: SavedSnapshot = {
              id: `snap_${Date.now()}`,
              name,
              savedAt: new Date().toISOString(),
              turn: state.turn,
              heroId: human.heroId,
              heroName: heroDef?.name ?? '未知英雄',
              state: deepCloneState(state),
            };
            const next = [snap, ...snapshots];
            setSnapshots(next);
            saveSnapshots(next);
            showToast(`已保存快照：${name}`);
          }}
          onLoadSnapshot={(snap) => {
            setUndoStack([]);
            setTargeting(null);
            setSelectedBoardUid(null);
            setTooltip(null);
            setState(deepCloneState(snap.state));
            showToast(`已读取快照：${snap.name}`);
          }}
          onDeleteSnapshot={(id) => {
            const next = snapshots.filter((s) => s.id !== id);
            setSnapshots(next);
            saveSnapshots(next);
          }}
          onImportSnapshot={(snap) => {
            const next = [snap, ...snapshots];
            setSnapshots(next);
            saveSnapshots(next);
            setState(deepCloneState(snap.state));
            setUndoStack([]);
            showToast(`已导入并加载快照：${snap.name}`);
          }}
          onRunNextOdds={() => runOddsForCurrentMatchup(state)}
          onSandboxSetStats={(updates) => mutateWithUndo((next) => sandboxSetPlayerStats(next, next.humanPlayerId, updates))}
          onSandboxSpawnMinion={(cardId, dest, golden) =>
            mutateWithUndo((next) => sandboxSpawnMinion(next, next.humanPlayerId, cardId, dest, golden, catalog))
          }
          onSandboxSpawnSpell={(cardId, dest) =>
            mutateWithUndo((next) => sandboxSpawnSpell(next, next.humanPlayerId, cardId, dest, catalog))
          }
          onSandboxClearBoard={(target) =>
            mutateWithUndo((next) => {
              const pid = target === 'human' ? next.humanPlayerId : nextOpp.opponent?.id;
              if (!pid) return { ok: false, error: '未找到对手' };
              return sandboxClearBoard(next, pid);
            })
          }
          onSandboxOpenTimewarp={(tier) =>
            mutateWithUndo((next) => {
              openTimewarpSession(next, next.players.find((p) => p.isHuman)!, tier, catalog);
              return { ok: true };
            })
          }
          onToast={showToast}
          onClose={() => setDrawerOpen(false)}
        />
      )}

      {/* LIVE MAGNETIC ELECTRIC ARC BEAM SVG */}
      {drag?.moved && magneticHostUid && magneticAnchor && (
        <svg className="target-svg-overlay hs-magnetic-beam-svg" aria-hidden="true">
          <defs>
            <linearGradient id="magArcGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" />
              <stop offset="50%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
          </defs>
          <path
            d={`M ${drag.x} ${drag.y} Q ${(drag.x + magneticAnchor.x) / 2 - 14} ${(drag.y + magneticAnchor.y) / 2 - 22} ${magneticAnchor.x} ${magneticAnchor.y}`}
            className="hs-mag-arc-outer"
            stroke="url(#magArcGrad)"
            strokeWidth="8"
            fill="none"
          />
          <path
            d={`M ${drag.x} ${drag.y} Q ${(drag.x + magneticAnchor.x) / 2 + 12} ${(drag.y + magneticAnchor.y) / 2 + 16} ${magneticAnchor.x} ${magneticAnchor.y}`}
            className="hs-mag-arc-core"
            stroke="#f0f9ff"
            strokeWidth="3"
            strokeDasharray="10 7"
            fill="none"
          />
          <circle cx={magneticAnchor.x} cy={magneticAnchor.y} r="10" fill="none" stroke="#38bdf8" strokeWidth="3" className="hs-mag-anchor-pulse" />
        </svg>
      )}

      {/* 3D VELOCITY-TILTED DRAG GHOST + MORPHING */}
      {drag && drag.moved && (
        <>
          <div
            className="drag-ghost-shadow"
            style={{
              left: drag.x + 8,
              top: drag.y + 18,
              width: drag.kind === 'HAND_CARD' && !dragOverBoard ? 116 : 92,
              height: drag.kind === 'HAND_CARD' && !dragOverBoard ? 156 : 114,
            }}
          />
          <div
            className={`drag-ghost ${hoverBuyZone ? 'is-buy-ready' : ''} ${hoverSellZone ? 'is-sell-ready' : ''} ${magneticHostUid ? 'is-magnetic-ready' : ''}`}
            style={{
              left: drag.x,
              top: drag.y,
              transform: `perspective(760px) translate(-50%, -50%) rotateY(${drag.tiltY}deg) rotateX(${drag.tiltX}deg) rotateZ(${drag.tiltZ}deg) scale(1.08)`,
            }}
          >
            {drag.kind === 'SHOP_OFFER' ? (
              drag.offer.minion ? (
                <MinionToken
                  minion={drag.offer.minion}
                  player={human}
                  catalog={catalog}
                  costBadge={getOfferEffectiveCost(human, drag.offer, M1_SCRIPT_REGISTRY, catalog)}
                  showTierBadge
                />
              ) : (
                <div className="hs-shop-spell-plaque" style={{ width: 92, height: 120 }}>
                  <TavernStarBadge tier={catalog.spellById[drag.offer.cardId]?.techLevel ?? 1} size="sm" className="hs-token-star-pos" />
                  <CardCoinBadge cost={getOfferEffectiveCost(human, drag.offer, M1_SCRIPT_REGISTRY, catalog)} size="sm" className="hs-token-coin-pos" />
                  <div className="hs-shop-spell-art">
                    <CardArt cardId={drag.offer.cardId} name={locCardName(drag.offer.cardId, catalog.spellById[drag.offer.cardId]?.name ?? drag.offer.cardId, lang)} tribe="NAGA" />
                  </div>
                  <div className="hs-shop-spell-ribbon">
                    <span>{locCardName(drag.offer.cardId, catalog.spellById[drag.offer.cardId]?.name ?? drag.offer.cardId, lang)}</span>
                  </div>
                  <div className="hs-shop-spell-tag">{t('酒馆法术', 'Tavern Spell')}</div>
                </div>
              )
            ) : drag.kind === 'BOARD_MINION' ? (
              <MinionToken minion={drag.minion} player={human} catalog={catalog} />
            ) : drag.card.kind === 'MINION' && drag.card.minion ? (
              dragOverBoard ? (
                <MinionToken minion={drag.card.minion} player={human} catalog={catalog} />
              ) : (
                <HearthstoneCard
                  kind="MINION"
                  cardId={drag.card.cardId}
                  minion={drag.card.minion}
                  player={human}
                  catalog={catalog}
                  size="hand"
                  playable
                />
              )
            ) : (
              <HearthstoneCard
                kind={drag.card.kind === 'TRIPLE_REWARD' ? 'TRIPLE_REWARD' : 'SPELL'}
                cardId={drag.card.cardId}
                catalog={catalog}
                discoverTier={drag.card.discoverTier}
                nameOverride={drag.card.nameOverride}
                textOverride={drag.card.textOverride}
                size="hand"
                playable={dragOverBoard}
              />
            )}

            {hoverBuyZone && drag.kind === 'SHOP_OFFER' && (
              <div className="drag-action-pill buy">
                {t('招募', 'Buy')} -{getOfferEffectiveCost(human, drag.offer, M1_SCRIPT_REGISTRY, catalog)}{t('费', 'g')}
              </div>
            )}
            {hoverSellZone && drag.kind === 'BOARD_MINION' && (
              <div className="drag-action-pill sell">{t('出售 +1费', 'Sell +1g')}</div>
            )}
            {magneticHostUid && <div className="drag-action-pill mag">{t('⚡ 磁力融合', '⚡ Magnetize')}</div>}
          </div>
        </>
      )}

      {/* UPGRADED HEARTHSTONE TARGETING RETICLE ARROW SVG */}
      {targeting && (
        <svg className="target-svg-overlay" aria-hidden="true">
          <defs>
            <linearGradient id="bgArrowGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="50%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#991b1b" />
            </linearGradient>
            <marker id="bg-arrowhead" markerWidth="11" markerHeight="11" refX="7" refY="3.5" orient="auto">
              <path d="M0,0 L0,7 L10,3.5 z" fill="#fde047" stroke="#7f1d1d" strokeWidth="0.6" />
            </marker>
          </defs>
          <path
            d={`M ${targeting.startX} ${targeting.startY} Q ${(targeting.startX + targeting.x) / 2} ${Math.min(targeting.startY, targeting.y) - 70} ${targeting.x} ${targeting.y}`}
            stroke="rgba(127, 29, 29, 0.72)"
            strokeWidth="11"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d={`M ${targeting.startX} ${targeting.startY} Q ${(targeting.startX + targeting.x) / 2} ${Math.min(targeting.startY, targeting.y) - 70} ${targeting.x} ${targeting.y}`}
            stroke="url(#bgArrowGrad)"
            strokeWidth="5.5"
            strokeDasharray="11 7"
            strokeLinecap="round"
            fill="none"
            className="hs-target-shaft"
            markerEnd="url(#bg-arrowhead)"
          />
          {/* Animated Hearthstone bullseye targeting reticle */}
          <g transform={`translate(${targeting.x}, ${targeting.y})`} className="hs-target-reticle">
            <circle r="22" fill="none" stroke="#ef4444" strokeWidth="3.2" opacity="0.92" />
            <circle r="13" fill="none" stroke="#fde047" strokeWidth="2" strokeDasharray="6 4" />
            <line x1="-28" y1="0" x2="-15" y2="0" stroke="#fde047" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="15" y1="0" x2="28" y2="0" stroke="#fde047" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="0" y1="-28" x2="0" y2="-15" stroke="#fde047" strokeWidth="2.8" strokeLinecap="round" />
            <line x1="0" y1="15" x2="0" y2="28" stroke="#fde047" strokeWidth="2.8" strokeLinecap="round" />
            <circle r="3.5" fill="#fde047" />
          </g>
        </svg>
      )}

      {/* GLOBAL VFX OVERLAY (3D Snake Eyes Dice, Triple Burst, Upgrade, Point Bursts, Flying Coins, Floating Stats) */}
      <VfxOverlay
        diceRoll={diceRollVfx}
        tripleBurst={tripleBurstVfx}
        upgradeBurst={upgradeBurstVfx}
        wisdomball={wisdomballVfx}
        randomSpellCast={randomSpellCastVfx}
        pointBursts={pointBursts}
        flyingCoins={flyingCoins}
        floatingTexts={floatingTexts}
        battlecries={battlecries}
        endOfTurnBolts={endOfTurnBolts}
      />

      {/* PHASE TRANSITION SWOOP BANNER */}
      {phaseBanner && <div key={phaseBanner} className="hs-phase-banner">{phaseBanner}</div>}

      {/* MODALS */}
      {state.phase === 'HERO_SELECT' && (
        <HeroSelectModal heroIds={state.heroSelectOptions} catalog={catalog} onSelect={handleSelectHero} />
      )}
      {state.phase === 'RECRUIT' && human.timewarpSession && human.pendingChoices.length === 0 && (
        <TimewarpModal
          state={state}
          human={human}
          catalog={catalog}
          onBuyOffer={(offerUid) => {
            sfx.buy();
            mutateWithUndo((next) =>
              buyTimewarpOffer(next, next.players.find((p) => p.isHuman)!, offerUid, catalog, M1_SCRIPT_REGISTRY),
            );
          }}
          onBuyFullPool={(cardId) => {
            sfx.buy();
            mutateWithUndo((next) =>
              buyTimewarpOffer(next, next.players.find((p) => p.isHuman)!, cardId, catalog, M1_SCRIPT_REGISTRY, {
                fromFullPool: true,
              }),
            );
          }}
          onClose={() => {
            sfx.buttonClick();
            mutateWithUndo((next) => {
              closeTimewarpSession(next.players.find((p) => p.isHuman)!);
              return { ok: true };
            });
          }}
        />
      )}
      {state.phase === 'RECRUIT' && human.pendingChoices.length > 0 && (
        <DiscoverModal
          key={human.pendingChoices[0].uid}
          choice={human.pendingChoices[0]}
          catalog={catalog}
          player={human}
          maxCapMode={!!state.config.maxCapMode}
          minionPool={state.minionPool}
          activeTribes={state.config.activeTribes}
          onSelect={(optionId) => {
            sfx.buttonClick();
            mutateWithUndo((next) =>
              resolvePendingChoice(next, next.players.find((p) => p.isHuman)!, optionId, catalog, M1_SCRIPT_REGISTRY),
            );
          }}
        />
      )}
      {state.phase === 'RECRUIT' && customShopMode && (
        <CustomShopModal
          mode={customShopMode}
          state={state}
          player={human}
          catalog={catalog}
          refreshCostLabel={
            customShopMode === 'INITIAL'
              ? t('免费', 'Free')
              : healthRefreshes > 0
                ? t('1 生命值', '1 Health')
                : refreshCost === 0
                  ? t('免费', 'Free')
                  : t(`${refreshCost} 铸币`, `${refreshCost} Gold`)
          }
          onCancel={() => {
            sfx.buttonClick();
            setCustomShopMode(null);
          }}
          onConfirm={(minionIds, spellId) => {
            let succeeded = false;
            mutateWithUndo((next) => {
              const res = applyCustomShop(next, next.players.find((p) => p.isHuman)!, catalog, M1_SCRIPT_REGISTRY, {
                mode: customShopMode,
                minionIds,
                spellId,
              });
              succeeded = res.ok;
              return res;
            });
            if (succeeded) {
              sfx.refresh();
              setRefreshAnimKey((k) => k + 1);
              setCustomShopMode(null);
            }
          }}
        />
      )}
      {state.phase === 'GAME_OVER' && (
        <GameOverModal
          state={state}
          catalog={catalog}
          onNewMatch={() => handleStartMatch(state.config)}
          onBackToSetup={() => {
            clearAutosave();
            setHasAutosave(false);
            setState(null);
          }}
          onContinueApm={state.config.apmPracticeMode && human.placement === 1 ? () => {
            sfx.buttonClick();
            const next = deepCloneState(state);
            continueApmPracticeAfterVictory(next, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
            setUndoStack([]);
            setTargeting(null);
            setState(next);
            setTimerRemaining(next.config.turnTimerSeconds);
            setTimerPaused(false);
            saveAutosave(next);
            setHasAutosave(true);
            const nextOppPlayer = next.players.find((p) => !p.isHuman);
            showToast(t(`已继续无限血量试炼：${nextOppPlayer?.name ?? '强敌'}`, `Continuing infinite-HP drill vs ${nextOppPlayer?.name ?? 'Boss'}`));
          } : undefined}
        />
      )}

      {/* HOVER FULL HEARTHSTONE CARD PREVIEW */}
      {!drag?.moved && !targeting && (
        <CardTooltip payload={tooltip?.payload ?? null} x={tooltip?.x ?? 0} y={tooltip?.y ?? 0} state={state} catalog={catalog} />
      )}

      {/* BOARD / FLOOR CLICK DUST RIPPLE VFX */}
      {floorRipples.map((r) => (
        <div
          key={r.id}
          className={`hs-board-ripple ${r.kind}`}
          style={{ left: r.x, top: r.y }}
          aria-hidden="true"
        >
          <span className="hs-ripple-ring" />
          <span className="hs-ripple-mote m1" />
          <span className="hs-ripple-mote m2" />
          <span className="hs-ripple-mote m3" />
          <span className="hs-ripple-mote m4" />
          <span className="hs-ripple-mote m5" />
        </div>
      ))}

      {/* TOAST */}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}
