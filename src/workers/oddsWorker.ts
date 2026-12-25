import { getActiveCatalog } from '../data/catalogLoader';
import { simulateCombat } from '../engine/combat';
import { reconstructGhostPlayer } from '../engine/match';
import { createRngState } from '../engine/rng';
import { M1_SCRIPT_REGISTRY } from '../engine/scripts';
import type { OddsSimulationResult, PlayerState } from '../engine/types';

export interface OddsWorkerRequest {
  requestId: number;
  playerA: PlayerState;
  playerB: PlayerState;
  turn: number;
  livingPlayerCount: number;
  simulations: number;
  seed: number;
  isGhost?: boolean;
  activeTribes?: string[];
}

export interface OddsWorkerResponse {
  requestId: number;
  result: OddsSimulationResult;
}

const catalog = getActiveCatalog();

self.onmessage = (evt: MessageEvent<OddsWorkerRequest>) => {
  const { requestId, playerA, playerB, turn, livingPlayerCount, simulations, seed, isGhost, activeTribes } = evt.data;
  const start = performance.now();
  const n = Math.max(50, Math.min(2000, simulations || 500));

  let wins = 0;
  let ties = 0;
  let losses = 0;
  let lethalWins = 0;
  let lethalLosses = 0;
  let sumDmgDealt = 0;
  let sumDmgTaken = 0;

  const hpA = playerA.health + playerA.armor;
  const hpB = playerB.health + playerB.armor;
  const effectiveB = isGhost ? reconstructGhostPlayer(playerB, turn, catalog) : playerB;

  for (let i = 0; i < n; i++) {
    const rng = createRngState((seed + i * 2654435761) >>> 0);
    const res = simulateCombat(playerA, effectiveB, catalog, M1_SCRIPT_REGISTRY, rng, turn, livingPlayerCount, {
      recordEvents: false,
      isGhost,
      activeTribes,
    });
    if (res.winnerId === null) {
      ties++;
    } else if (res.winnerId === playerA.id) {
      wins++;
      sumDmgDealt += res.cappedDamage;
      if (!isGhost && !playerB.infiniteHealth && !playerB.persistentData.iceBlockActive && res.cappedDamage >= hpB) lethalWins++;
    } else {
      losses++;
      sumDmgTaken += res.cappedDamage;
      if (!playerA.infiniteHealth && !playerA.persistentData.iceBlockActive && res.cappedDamage >= hpA) lethalLosses++;
    }
  }

  const elapsedMs = Math.round(performance.now() - start);
  const response: OddsWorkerResponse = {
    requestId,
    result: {
      winPct: (wins / n) * 100,
      tiePct: (ties / n) * 100,
      lossPct: (losses / n) * 100,
      lethalWinPct: (lethalWins / n) * 100,
      lethalLossPct: (lethalLosses / n) * 100,
      avgDamageDealt: wins > 0 ? sumDmgDealt / wins : 0,
      avgDamageTaken: losses > 0 ? sumDmgTaken / losses : 0,
      simulations: n,
      elapsedMs,
    },
  };
  self.postMessage(response);
};
