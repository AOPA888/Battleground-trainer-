import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { createMinionInstance } from '../enchantments';
import { createMatch, selectHumanHero } from '../match';
import { buildRecruitContext, makeUid } from '../recruit';
import { M1_SCRIPT_REGISTRY } from '../scripts';

const catalog = getActiveCatalog();

describe('Strict Purity Gate & Card Script Smoke Tests', () => {
  it('ensures every exposed active minion, spell, and hero has a registered script', () => {
    expect(catalog.minions.length).toBeGreaterThanOrEqual(85);
    expect(catalog.tavernSpells.length).toBeGreaterThanOrEqual(40);
    expect(catalog.heroes.length).toBeGreaterThanOrEqual(18);

    for (const m of catalog.minions) {
      expect(m.id.startsWith('BGDUO')).toBe(false);
      expect(M1_SCRIPT_REGISTRY.minions[m.id]).toBeDefined();
    }
    for (const s of catalog.tavernSpells) {
      expect(s.id.startsWith('BGDUO')).toBe(false);
      expect(M1_SCRIPT_REGISTRY.spells[s.id]).toBeDefined();
    }
    for (const h of catalog.heroes) {
      expect(h.heroPowerId).toBeTruthy();
      expect(M1_SCRIPT_REGISTRY.heroes[h.id]).toBeDefined();
    }
  });

  it('smoke-tests every scripted minion battlecry/EoT/sell hook (normal & golden) without throwing', () => {
    const state = createMatch(
      {
        seed: 2026,
        heroSelectMode: 'pick4',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: catalog.activeTribes,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
    const p = state.players[0];
    const ctx = buildRecruitContext(state, p, catalog, M1_SCRIPT_REGISTRY);

    for (const def of catalog.minions) {
      const sc = M1_SCRIPT_REGISTRY.minions[def.id];
      for (const isGolden of [false, true]) {
        p.board = [createMinionInstance(makeUid(state, 'dummy'), catalog, 'BG37_005', false)];
        const m = createMinionInstance(makeUid(state, 'smk'), catalog, def.id, isGolden);
        p.board.push(m);
        p.hand = [];
        p.pendingChoices = [];
        p.gold = 20;

        expect(() => sc.onSelfPlayed?.(ctx, m)).not.toThrow();
        expect(() => sc.onBattlecry?.(ctx, m, p.board[0].uid)).not.toThrow();
        expect(() => sc.onStartOfTurn?.(ctx, m)).not.toThrow();
        expect(() => sc.onEndOfTurn?.(ctx, m)).not.toThrow();
        expect(() => sc.onSell?.(ctx, m)).not.toThrow();
      }
    }
  });

  it('smoke-tests every scripted tavern spell without throwing', () => {
    const state = createMatch(
      {
        seed: 2027,
        heroSelectMode: 'pick4',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: catalog.activeTribes,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
    const p = state.players[0];
    const ctx = buildRecruitContext(state, p, catalog, M1_SCRIPT_REGISTRY);

    for (const sp of catalog.tavernSpells) {
      const target = createMinionInstance(makeUid(state, 'tg'), catalog, 'BG_CFM_315', false);
      p.board = [target];
      p.hand = [];
      p.pendingChoices = [];
      p.gold = 20;
      expect(() => ctx.castSpellEffect(p, sp.id, target.uid, false)).not.toThrow();
    }
  });
});
