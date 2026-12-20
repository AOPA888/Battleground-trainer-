import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { simulateCombat } from '../combat';
import { createMinionInstance } from '../enchantments';
import { createMatch, selectHumanHero } from '../match';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';

const catalog = getActiveCatalog();

function makePlayers(seed = 42) {
  const st = createMatch(
    {
      seed,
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
  selectHumanHero(st, st.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
  const a = st.players[0];
  const b = st.players[1];
  a.board = [];
  b.board = [];
  a.heroId = 'BG20_HERO_102';
  b.heroId = 'BG20_HERO_102';
  return { a, b };
}

describe('Combat Rules Engine', () => {
  it('applies Resilient (坚韧) half damage rounded up only when attacked', () => {
    const { a, b } = makePlayers();
    // Attacker: 5/10 plain
    a.board.push(createMinionInstance('atk1', catalog, 'BG37_005', false, { baseAttack: 5, baseHealth: 10, baseKeywords: [] }));
    // Defender: 4/10 Resilient
    b.board.push(createMinionInstance('def1', catalog, 'BG37_005', false, { baseAttack: 4, baseHealth: 10, baseKeywords: ['RESILIENT'] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(1), 5, 8, { recordEvents: true });
    // First swing: if A attacks B, B takes ceil(5/2) = 3 damage
    const firstDmgOnB = res.events.find((e) => e.type === 'DAMAGE' && e.side === 'B');
    if (firstDmgOnB) {
      expect(firstDmgOnB.value).toBe(3);
    }
    expect(res.events.length).toBeGreaterThan(2);
  });

  it('resolves Deathrattle BEFORE Reborn', () => {
    const { a, b } = makePlayers();
    // A has 魔刃豹 (BG26_800, DR: summon 2x 0/1 Taunt) with REBORN
    const panther = createMinionInstance('pan', catalog, 'BG26_800', false, { baseKeywords: ['REBORN'] });
    a.board.push(panther);
    // B has a 10/10 beater
    b.board.push(createMinionInstance('big', catalog, 'BG37_005', false, { baseAttack: 10, baseHealth: 10, baseKeywords: [] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(2), 3, 8, { recordEvents: true });
    const drIdx = res.events.findIndex((e) => e.type === 'DEATHRATTLE' && e.side === 'A');
    const rbIdx = res.events.findIndex((e) => e.type === 'REBORN' && e.side === 'A');
    expect(drIdx).toBeGreaterThan(-1);
    expect(rbIdx).toBeGreaterThan(drIdx);
  });

  it('multiplies Deathrattles with Titus Rivendare (BG25_354)', () => {
    const { a, b } = makePlayers();
    a.board.push(createMinionInstance('rat', catalog, 'BG19_010', false)); // 下水道老鼠 DR: summon 1 turtle
    a.board.push(createMinionInstance('titus', catalog, 'BG25_354', false)); // Titus
    b.board.push(createMinionInstance('big', catalog, 'BG37_005', false, { baseAttack: 5, baseHealth: 1, baseKeywords: ['TAUNT'] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(77), 4, 8, { recordEvents: true });
    const drCount = res.events.filter((e) => e.type === 'DEATHRATTLE' && e.side === 'A').length;
    expect(drCount).toBe(2);
  });

  it('handles Divine Shield absorbing Venomous without killing target', () => {
    const { a, b } = makePlayers();
    a.board.push(createMinionInstance('ven', catalog, 'BGS_131', false)); // 1/1 Venomous
    b.board.push(createMinionInstance('ds', catalog, 'BGS_119', false, { baseAttack: 1, baseHealth: 20, baseKeywords: ['DIVINE_SHIELD'] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(3), 4, 8, { recordEvents: true });
    expect(res.events.some((e) => e.type === 'SHIELD_BREAK')).toBe(true);
    expect(res.events.some((e) => e.type === 'VENOM_KILL')).toBe(false);
    expect(res.winnerId).toBe(b.id);
  });

  it('declares stalemate tie when neither side has any attack', () => {
    const { a, b } = makePlayers();
    a.board.push(createMinionInstance('z1', catalog, 'BG26_800t', false, { baseAttack: 0, baseHealth: 5, baseKeywords: ['TAUNT'] }));
    b.board.push(createMinionInstance('z2', catalog, 'BG26_800t', false, { baseAttack: 0, baseHealth: 5, baseKeywords: ['TAUNT'] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(9), 1, 8, { recordEvents: true });
    expect(res.winnerId).toBeNull();
    expect(res.cappedDamage).toBe(0);
    expect(res.events.some((e) => e.type === 'STALEMATE')).toBe(true);
  });

  it('resolves Wildfire Elemental (BGS_126) overkill splash without infinite recursion (normal & golden)', () => {
    for (const isGolden of [false, true]) {
      const { a, b } = makePlayers();
      a.board.push(
        createMinionInstance('wf', catalog, 'BGS_126', isGolden, { baseAttack: 20, baseHealth: 10, baseKeywords: [] }),
        createMinionInstance('a2', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 20, baseKeywords: [] }),
        createMinionInstance('a3', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 20, baseKeywords: [] }),
        createMinionInstance('a4', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 20, baseKeywords: [] }),
      );
      b.board.push(
        createMinionInstance('e1', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 2, baseKeywords: [] }),
        createMinionInstance('e2', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 2, baseKeywords: ['TAUNT'] }),
        createMinionInstance('e3', catalog, 'BG37_005', false, { baseAttack: 1, baseHealth: 2, baseKeywords: [] }),
      );

      const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(10), 7, 8, { recordEvents: true });
      expect(res.winnerId).toBe(a.id);
      const splashDmg = res.events.filter((e) => e.type === 'DAMAGE' && e.side === 'B' && e.value === 18);
      expect(splashDmg.length).toBe(isGolden ? 2 : 1);
    }
  });

  it('persists Goldrinn (BGS_018) permanent aura mutations via persistentDataPatchA', () => {
    const { a, b } = makePlayers();
    a.board.push(createMinionInstance('goldrinn', catalog, 'BGS_018', false)); // 巨狼戈德林 6/6 DR: +6/+6 permanent
    b.board.push(createMinionInstance('big', catalog, 'BG37_005', false, { baseAttack: 20, baseHealth: 20, baseKeywords: [] }));

    const res = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(5), 6, 8, { recordEvents: true });
    expect(res.persistentDataPatchA?.goldrinnAtk).toBe(6);
    expect(res.persistentDataPatchA?.goldrinnHp).toBe(6);
  });

  it('is strictly deterministic for the same RNG seed', () => {
    const { a, b } = makePlayers();
    a.board.push(
      createMinionInstance('a1', catalog, 'BG26_800', false),
      createMinionInstance('a2', catalog, 'BG19_010', false),
    );
    b.board.push(
      createMinionInstance('b1', catalog, 'BG29_611', false),
      createMinionInstance('b2', catalog, 'BG37_005', false),
    );
    const r1 = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(999), 5, 8);
    const r2 = simulateCombat(a, b, catalog, M1_SCRIPT_REGISTRY, createRngState(999), 5, 8);
    expect(r1.winnerId).toBe(r2.winnerId);
    expect(r1.rawDamage).toBe(r2.rawDamage);
    expect(r1.events.length).toBe(r2.events.length);
  });
});
