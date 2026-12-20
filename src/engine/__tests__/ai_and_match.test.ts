import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { runAiRecruitTurn } from '../ai';
import { createMatch, endHumanRecruitAndRunCombats, finishCombatAndAdvanceTurn, selectHumanHero } from '../match';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import type { AidDifficulty } from '../types';

const catalog = getActiveCatalog();

describe('Full 8-Player Solo Match & AI Integration', () => {
  for (const difficulty of ['casual', 'standard', 'high'] as AidDifficulty[]) {
    it(`simulates a complete 8-player match (${difficulty}) to Top 1 without errors`, () => {
      const state = createMatch(
        {
          seed: difficulty === 'casual' ? 111 : difficulty === 'standard' ? 222 : 333,
          heroSelectMode: 'pick4',
          aiDifficulty: difficulty,
          trainingMode: false,
          turnTimerSeconds: null,
          activeTribes: catalog.activeTribes,
          keepSeedOnUndo: true,
        },
        catalog,
        M1_SCRIPT_REGISTRY,
      );
      selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);

      let safety = 0;
      while (state.phase !== 'GAME_OVER' && safety++ < 30) {
        // Also let human seat play via AI heuristic for integration testing
        const human = state.players[0];
        human.isHuman = false;
        human.aiDifficulty = difficulty;
        runAiRecruitTurn(state, human, catalog, M1_SCRIPT_REGISTRY);
        human.isHuman = true;

        endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
        if (state.phase === 'COMBAT') {
          finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
        }
      }

      if (state.phase !== 'GAME_OVER') {
        const alive = state.players.filter((p) => p.eliminatedTurn === null).map((p) => `${p.name}(${p.health}+${p.armor},T${p.tavernTier},b=${p.board.length},h=${p.hand.length},g=${p.gold},s=${p.shop.length})`);
        console.log(`[${difficulty}] Turn ${state.turn} alive:`, alive.join(', '));
        console.log('P0 hand:', state.players[0].hand.map((h) => h.cardId));
        console.log('P0 shop:', state.players[0].shop.map((o) => `${o.kind}:${o.cardId}:${o.cost}`));
      }
      expect(state.phase).toBe('GAME_OVER');
      const human = state.players[0];
      expect(human.placement).toBeGreaterThanOrEqual(1);
      expect(human.placement).toBeLessThanOrEqual(8);
    });
  }
});
