import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { runAiRecruitTurn } from '../ai';
import { HERO_BANNED_TRIBES, HERO_REQUIRED_ANY_TRIBES, HERO_REQUIRED_TRIBE, NON_TRIPLABLE_CARD_IDS } from '../constants';
import { getDynamicMinionText } from '../dynamicCardText';
import { computeEffectiveStats, createMinionInstance, getEffectiveHeroId } from '../enchantments';
import {
  continueApmPracticeAfterVictory,
  createMatch,
  endHumanRecruitAndRunCombats,
  finishCombatAndAdvanceTurn,
  selectHumanHero,
} from '../match';
import {
  activateMinionAbility,
  buildRecruitContext,
  getHeroPowerEffectiveCost,
  isValidTarget,
  makeUid,
  playHandCard,
  refreshShop,
  resolvePendingChoice,
  useHeroPower,
} from '../recruit';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import { GREATER_TRINKETS, LESSER_TRINKETS, TRINKET_BY_ID } from '../trinkets';
import {
  buyTimewarpOffer,
  closeTimewarpSession,
  getSecondHeroPowerEffectiveCost,
  getSecondHeroPowerTargetReq,
  useSecondHeroPower,
} from '../timewarped';
import type { GameState, PlayerState, TargetRequirement } from '../types';

const catalog = getActiveCatalog();
const ALL_TRIBES = [
  'BEAST',
  'DEMON',
  'DRAGON',
  'ELEMENTAL',
  'MECHANICAL',
  'MURLOC',
  'NAGA',
  'PIRATE',
  'QUILBOAR',
  'UNDEAD',
  'ABERRATION',
];

function buildTribesForHero(heroId: string, idx: number): string[] {
  const req = HERO_REQUIRED_TRIBE[heroId];
  const reqAny = HERO_REQUIRED_ANY_TRIBES[heroId];
  const banned = new Set<string>(HERO_BANNED_TRIBES[heroId] ?? []);
  const tribes: string[] = req ? [req] : (reqAny && reqAny.length > 0 ? [reqAny[0]] : []);
  for (let offset = 0; tribes.length < 5 && offset < ALL_TRIBES.length; offset++) {
    const tr = ALL_TRIBES[(idx * 3 + offset) % ALL_TRIBES.length];
    if (!tribes.includes(tr) && !banned.has(tr)) tribes.push(tr);
  }
  return tribes;
}

function findValidTargetForReq(player: PlayerState, req: TargetRequirement | undefined): string | undefined {
  if (!req || req === 'none') return undefined;
  const candidates: string[] = [
    ...player.board.map((m) => m.uid),
    ...player.shop.filter((o) => o.kind === 'MINION' && o.minion).map((o) => o.minion!.uid),
    ...player.shop.map((o) => o.uid),
    ...player.hand.map((h) => h.uid),
  ];
  for (const uid of candidates) {
    if (isValidTarget(player, req, uid, catalog)) return uid;
  }
  return undefined;
}

function checkInvariants(state: GameState, heroLabel: string, issues: string[]): void {
  for (const p of state.players) {
    if (!Number.isFinite(p.health) || !Number.isFinite(p.armor) || !Number.isFinite(p.gold) || !Number.isFinite(p.maxGold)) {
      issues.push(`[${heroLabel} T${state.turn}] Non-finite hero numbers on ${p.name}`);
    }
    if (p.gold < 0) issues.push(`[${heroLabel} T${state.turn}] Negative gold on ${p.name}: ${p.gold}`);
    if (p.board.length > 7) issues.push(`[${heroLabel} T${state.turn}] Board overflow on ${p.name}: ${p.board.length}`);
    for (const m of p.board) {
      const st = computeEffectiveStats(m, p, p.board, false, catalog);
      if (!Number.isFinite(st.attack) || !Number.isFinite(st.maxHealth)) {
        issues.push(`[${heroLabel} T${state.turn}] Non-finite stats on ${m.cardId}`);
      }
    }
    for (const c of p.pendingChoices) {
      if (!c.options || c.options.length === 0) {
        issues.push(`[${heroLabel} T${state.turn}] Empty pendingChoice (${c.effectKey}) on ${p.name}`);
      }
    }
  }
  for (const [cid, cnt] of Object.entries(state.minionPool)) {
    if (cnt < 0) issues.push(`[${heroLabel} T${state.turn}] Negative minionPool for ${cid}: ${cnt}`);
  }
}

describe('All 113 Heroes Full-Game Audit & Regression', () => {
  it('verifies Eternus Turn-1 Timewarp card locking and Azshara Naga discovery', () => {
    // 1. Eternus (BG37_HERO_301): Turn-1 Major Timewarp purchase must be locked
    const etState = createMatch(
      {
        seed: 77101,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['BEAST', 'DEMON', 'DRAGON', 'MECHANICAL', 'PIRATE'],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(etState, 'BG37_HERO_301', catalog, M1_SCRIPT_REGISTRY);
    const etHuman = etState.players[0];
    expect(etHuman.timewarpSession?.tier).toBe('MAJOR');
    const minionOffer = etHuman.timewarpSession?.offers.find((o) => {
      const d = catalog.timewarpedById[o.cardId];
      return d?.kind === 'MINION' && o.cost <= (etHuman.timewarpSession?.chronum ?? 0);
    });
    if (minionOffer) {
      const buyRes = buyTimewarpOffer(etState, etHuman, minionOffer.uid, catalog, M1_SCRIPT_REGISTRY);
      expect(buyRes.ok).toBe(true);
      const lockedCard = etHuman.hand.find((h) => h.cardId === minionOffer.cardId);
      expect(lockedCard?.lockedTurns).toBeGreaterThanOrEqual(50);
      const playRes = playHandCard(etState, etHuman, lockedCard!.uid, catalog, M1_SCRIPT_REGISTRY);
      expect(playRes.ok).toBe(false);
    }

    // 2. Azshara (BG22_HERO_007): Naga Conquest discovers Naga
    const azState = createMatch(
      {
        seed: 77102,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['NAGA', 'BEAST', 'DEMON', 'DRAGON', 'PIRATE'],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(azState, 'BG22_HERO_007', catalog, M1_SCRIPT_REGISTRY);
    const azHuman = azState.players[0];
    azHuman.gold = 10;
    azHuman.tavernTier = 4;
    const big = createMinionInstance(makeUid(azState, 'b'), catalog, catalog.minions[0].id, false);
    big.baseAttack = 35;
    azHuman.board.push(big);
    const hpRes = useHeroPower(azState, azHuman, catalog, M1_SCRIPT_REGISTRY);
    expect(hpRes.ok).toBe(true);
    const choice = azHuman.pendingChoices[0];
    expect(choice?.options.length).toBeGreaterThan(0);
    for (const opt of choice.options) {
      const def = catalog.minionById[opt.cardId!];
      expect(def?.races).toContain('NAGA');
    }
  });

  it('plays all 113 heroes from Turn 1 to GAME_OVER without crashes or invariant bugs', () => {
    const heroes = catalog.heroes;
    const crashes: string[] = [];
    const invariantIssues: string[] = [];
    const unfinished: string[] = [];

    for (let idx = 0; idx < heroes.length; idx++) {
      const hero = heroes[idx];
      const heroLabel = `${hero.id}(${hero.name})`;
      const activeTribes = buildTribesForHero(hero.id, idx);

      try {
        const state = createMatch(
          {
            seed: 30000 + idx * 137,
            heroSelectMode: 'any',
            aiDifficulty: 'standard',
            trainingMode: false,
            turnTimerSeconds: null,
            activeTribes,
            keepSeedOnUndo: true,
          },
          catalog,
          M1_SCRIPT_REGISTRY,
        );
        selectHumanHero(state, hero.id, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);

        let safety = 0;
        while (state.phase !== 'GAME_OVER' && safety++ < 35) {
          const human = state.players[0];

          if (human.timewarpSession) {
            for (const offer of human.timewarpSession.offers.slice()) {
              if (!human.timewarpSession) break;
              if (!offer.purchased && offer.cost <= human.timewarpSession.chronum) {
                buyTimewarpOffer(state, human, offer.uid, catalog, M1_SCRIPT_REGISTRY);
              }
            }
            if (human.timewarpSession) {
              closeTimewarpSession(human);
            }
          }

          let guard = 0;
          while (human.pendingChoices.length > 0 && guard++ < 12) {
            const c = human.pendingChoices[0];
            if (!c.options.length) break;
            resolvePendingChoice(state, human, c.options[0].id, catalog, M1_SCRIPT_REGISTRY);
          }

          const tryUseHp = () => {
            const curScript = M1_SCRIPT_REGISTRY.heroes[getEffectiveHeroId(human)];
            if (!curScript || curScript.isPassive) return;
            const effCost = getHeroPowerEffectiveCost(human, catalog, M1_SCRIPT_REGISTRY);
            if (human.heroPowerUsesLeft <= 0 || human.gold < effCost) return;
            const targetUid = findValidTargetForReq(human, curScript.needsTarget);
            if (curScript.needsTarget && curScript.needsTarget !== 'none' && !targetUid) return;
            useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY, targetUid);
          };

          tryUseHp();

          guard = 0;
          while (human.pendingChoices.length > 0 && guard++ < 12) {
            const c = human.pendingChoices[0];
            if (!c.options.length) break;
            resolvePendingChoice(state, human, c.options[0].id, catalog, M1_SCRIPT_REGISTRY);
          }

          human.isHuman = false;
          human.aiDifficulty = 'standard';
          runAiRecruitTurn(state, human, catalog, M1_SCRIPT_REGISTRY);
          human.isHuman = true;

          tryUseHp();

          if (human.secondHeroPowerId && !human.secondHeroPowerUsedThisTurn) {
            const cost2 = getSecondHeroPowerEffectiveCost(human, catalog);
            if (human.gold >= cost2) {
              const req2 = getSecondHeroPowerTargetReq(human.secondHeroPowerId);
              const t2 = findValidTargetForReq(human, req2);
              if (!req2 || req2 === 'none' || t2) {
                useSecondHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY, t2);
              }
            }
          }

          for (const bm of human.board.slice()) {
            const ms = M1_SCRIPT_REGISTRY.minions[bm.cardId];
            if (ms?.activateCost !== undefined && !bm.customData.activatedThisTurn && human.gold >= ms.activateCost) {
              const tUid = findValidTargetForReq(human, ms.needsTarget);
              if (!ms.needsTarget || ms.needsTarget === 'none' || tUid) {
                activateMinionAbility(state, human, bm.uid, catalog, M1_SCRIPT_REGISTRY, tUid);
              }
            }
          }

          guard = 0;
          while (human.pendingChoices.length > 0 && guard++ < 12) {
            const c = human.pendingChoices[0];
            if (!c.options.length) break;
            resolvePendingChoice(state, human, c.options[0].id, catalog, M1_SCRIPT_REGISTRY);
          }

          checkInvariants(state, heroLabel, invariantIssues);

          endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
          if (state.phase === 'COMBAT') {
            finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
          }
        }

        if (state.phase !== 'GAME_OVER') {
          unfinished.push(`${heroLabel} stuck at Turn ${state.turn}`);
        }
      } catch (err) {
        crashes.push(`${heroLabel}: ${(err as Error)?.message || String(err)}`);
      }
    }

    expect(crashes).toEqual([]);
    expect(unfinished).toEqual([]);
    expect(invariantIssues).toEqual([]);
  }, 120000);

  it('aligns Marin (BG30_HERO_304) and Buttons (BG32_HERO_002) with the official Solo Trinket pool', () => {
    expect(LESSER_TRINKETS.length).toBe(98);
    expect(GREATER_TRINKETS.length).toBe(101);
    expect(LESSER_TRINKETS.every((t) => !t.id.startsWith('BGDUO_'))).toBe(true);
    expect(GREATER_TRINKETS.every((t) => !t.id.startsWith('BGDUO_'))).toBe(true);

    const activeTribes = ['BEAST', 'DEMON', 'DRAGON', 'MURLOC', 'PIRATE'];
    const advanceToTurn = (heroId: string, targetTurn: number) => {
      const state = createMatch(
        {
          seed: 77777,
          heroSelectMode: 'any',
          aiDifficulty: 'standard',
          trainingMode: false,
          turnTimerSeconds: null,
          activeTribes,
          keepSeedOnUndo: true,
        },
        catalog,
        M1_SCRIPT_REGISTRY,
      );
      selectHumanHero(state, heroId, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
      state.players[0].health = 999;
      state.players[0].armor = 999;
      while (state.turn < targetTurn && state.phase !== 'GAME_OVER') {
        const h = state.players[0];
        if (h.timewarpSession) closeTimewarpSession(h);
        while (h.pendingChoices.length > 0) {
          resolvePendingChoice(state, h, h.pendingChoices[0].options[0].id, catalog, M1_SCRIPT_REGISTRY);
        }
        endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
        if (state.phase === 'COMBAT') {
          finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
        }
      }
      return state;
    };

    // 经理马林 Turn 5: 4 official Lesser Trinkets filtered to lobby tribes
    const marinState = advanceToTurn('BG30_HERO_304', 5);
    const marinHuman = marinState.players[0];
    const marinChoice = marinHuman.pendingChoices.find((c) => c.effectKey === 'LESSER_TRINKET_PICK');
    expect(marinChoice).toBeDefined();
    expect(marinChoice!.options.length).toBe(4);
    for (const opt of marinChoice!.options) {
      const tr = TRINKET_BY_ID[opt.id];
      expect(tr).toBeDefined();
      expect(tr.tier).toBe('LESSER');
      if (tr.races.length > 0) {
        expect(tr.races.some((r) => activeTribes.includes(r))).toBe(true);
      }
    }
    const chosenLesserId = marinChoice!.options[0].id;
    resolvePendingChoice(marinState, marinHuman, chosenLesserId, catalog, M1_SCRIPT_REGISTRY);
    expect(marinHuman.lesserTrinketId).toBe(chosenLesserId);

    // 扣子 Turn 8: 4 official Greater Trinkets filtered to lobby tribes
    const buttonsState = advanceToTurn('BG32_HERO_002', 8);
    const buttonsHuman = buttonsState.players[0];
    const buttonsChoice = buttonsHuman.pendingChoices.find((c) => c.effectKey === 'MAJOR_TRINKET_PICK');
    expect(buttonsChoice).toBeDefined();
    expect(buttonsChoice!.options.length).toBe(4);
    for (const opt of buttonsChoice!.options) {
      const tr = TRINKET_BY_ID[opt.id];
      expect(tr).toBeDefined();
      expect(tr.tier).toBe('GREATER');
      if (tr.races.length > 0) {
        expect(tr.races.some((r) => activeTribes.includes(r))).toBe(true);
      }
    }
    const chosenGreaterId = buttonsChoice!.options[0].id;
    resolvePendingChoice(buttonsState, buttonsHuman, chosenGreaterId, catalog, M1_SCRIPT_REGISTRY);
    expect(buttonsHuman.majorTrinketId).toBeTruthy();
    if (chosenGreaterId === 'BG35_MagicItem_816t') {
      expect(TRINKET_BY_ID[buttonsHuman.majorTrinketId!]?.tier).toBe('GREATER');
    } else {
      expect(buttonsHuman.majorTrinketId).toBe(chosenGreaterId);
    }
  });

  it('keeps Master Nguyen (BG20_HERO_202) primary slot separate from Minor Timewarp 2nd HP', () => {
    const activeTribes = ['BEAST', 'DEMON', 'DRAGON', 'MURLOC', 'PIRATE'];
    const state = createMatch(
      {
        seed: 88888,
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: false,
        turnTimerSeconds: null,
        activeTribes,
        maxCapMode: true,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'BG20_HERO_202', catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    const human = state.players[0];
    human.health = 999;
    human.armor = 999;

    // Turn 1: Nguyen picks into nguyenHeroId, NOT secondHeroPowerId
    const pick1 = human.pendingChoices.find((c) => c.effectKey === 'extra_hero_nguyen_pick');
    expect(pick1).toBeDefined();
    expect(pick1!.options.length).toBe(2);
    resolvePendingChoice(state, human, pick1!.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    expect(human.heroId).toBe('BG20_HERO_202');
    expect(human.nguyenHeroId).toBe(pick1!.options[0].heroId);
    expect(human.secondHeroPowerId ?? null).toBeNull();

    // Advance to Turn 6 (Minor Timewarp)
    while (state.turn < 6 && state.phase !== 'GAME_OVER') {
      if (human.timewarpSession) closeTimewarpSession(human);
      while (human.pendingChoices.length > 0) {
        resolvePendingChoice(state, human, human.pendingChoices[0].options[0].id, catalog, M1_SCRIPT_REGISTRY);
      }
      endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
      if (state.phase === 'COMBAT') {
        finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
      }
    }
    expect(state.turn).toBe(6);
    expect(human.secondHeroPowerId ?? null).toBeNull();
    expect(human.timewarpSession?.tier).toBe('MINOR');
    // Grant a Minor Timewarp 2nd HP (Snake Eyes BG28_HERO_400p) and verify Turn 7 preserves it!
    const snakeSpell = catalog.timewarpedMinor.find((c) => c.secondHeroPowerId === 'BG28_HERO_400p')!;
    const res = buyTimewarpOffer(state, human, snakeSpell.id, catalog, M1_SCRIPT_REGISTRY, { fromFullPool: true });
    expect(res.ok).toBe(true);
    expect(human.secondHeroPowerId).toBe('BG28_HERO_400p');

    // Advance to Turn 7: Nguyen rolls a new primary hero power while keeping BG28_HERO_400p as 2nd HP!
    if (human.timewarpSession) closeTimewarpSession(human);
    while (human.pendingChoices.length > 0) {
      resolvePendingChoice(state, human, human.pendingChoices[0].options[0].id, catalog, M1_SCRIPT_REGISTRY);
    }
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    if (state.phase === 'COMBAT') {
      finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    }
    expect(state.turn).toBe(7);
    expect(human.secondHeroPowerId).toBe('BG28_HERO_400p');
    const pick7 = human.pendingChoices.find((c) => c.effectKey === 'extra_hero_nguyen_pick');
    expect(pick7).toBeDefined();
    resolvePendingChoice(state, human, pick7!.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    expect(human.nguyenHeroId).toBe(pick7!.options[0].heroId);
    expect(human.secondHeroPowerId).toBe('BG28_HERO_400p');
    // Using 2nd HP Snake Eyes logs the dice roll so the 3D dice animation triggers
    const beforeLen = state.recruitLog.length;
    const rollRes = useSecondHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(rollRes.ok).toBe(true);
    expect(state.recruitLog.slice(beforeLen).some((l) => /(?:蛇眼|好运当投)：掷出\s*[1-6]\s*点/.test(l))).toBe(true);
  });

  it('supports APM Practice 1v1 mode with custom tier, gold (<=10), custom normal/golden board, and strong random opponent', () => {
    const activeTribes = ['PIRATE', 'ELEMENTAL', 'DRAGON', 'MURLOC', 'BEAST'];
    const sampleMinions = catalog.minions.filter(
      (m) => (m.techLevel ?? 1) <= 5 && (m.races.length === 0 || m.races.some((r) => activeTribes.includes(r))),
    );
    expect(sampleMinions.length).toBeGreaterThanOrEqual(3);

    const state = createMatch(
      {
        seed: 424242,
        heroSelectMode: 'any',
        aiDifficulty: 'high',
        trainingMode: false,
        turnTimerSeconds: 45,
        activeTribes,
        maxCapMode: false,
        apmPracticeMode: true,
        apmStartTier: 5,
        apmStartGold: 10,
        apmStartBoard: [
          { cardId: sampleMinions[0].id, isGolden: true },
          { cardId: sampleMinions[1].id, isGolden: false },
          { cardId: sampleMinions[2].id, isGolden: true },
        ],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );

    expect(state.players.length).toBe(2);
    selectHumanHero(state, 'TB_BaconShop_HERO_49', catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);

    const human = state.players[0];
    const opp = state.players[1];
    expect(human.tavernTier).toBe(5);
    expect(human.gold).toBeLessThanOrEqual(10);
    expect(human.gold).toBe(10);
    expect(human.board.length).toBe(3);
    expect(human.board[0].isGolden).toBe(true);
    expect(human.board[1].isGolden).toBe(false);
    expect(human.board[2].isGolden).toBe(true);
    expect(opp.heroId).not.toBe(human.heroId);
    expect(opp.health).toBe(60);
    expect(opp.armor).toBe(0);
    const archId = opp.persistentData.apmArchetypeId;
    expect(archId).toBeTruthy();
    expect(opp.board.length).toBe(7);
    expect(opp.board.filter((m) => m.isGolden).length).toBeGreaterThanOrEqual(3);

    // Turn 1 combat: opponent keeps its locked scaling archetype and keeps >=3 golden minions
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    expect(opp.persistentData.apmArchetypeId).toBe(archId);
    expect(Number(opp.persistentData.apmGrowthTicks)).toBe(1);
    expect(opp.board.filter((m) => m.isGolden).length).toBeGreaterThanOrEqual(3);
    expect(state.phase).toBe('COMBAT');

    finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    expect(state.phase).toBe('RECRUIT');

    // Defeating the 60-HP opponent STILL enters COMBAT first so the lethal animation plays, then GAME_OVER on finishCombatAndAdvanceTurn
    // On Turn 2 (ticks === 2), opponent must be ALL GOLDEN!
    for (const hm of human.board) {
      hm.permanentEnchantments.push({
        id: 'test_mega',
        sourceName: '测试巨兽',
        attack: 999999,
        health: 999999,
      });
    }
    opp.health = 5;
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    expect(Number(opp.persistentData.apmGrowthTicks)).toBe(2);
    expect(opp.board.every((m) => m.isGolden)).toBe(true);
    expect(state.phase).toBe('COMBAT');
    expect(human.placement).toBe(1);
    finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    expect(state.phase).toBe('GAME_OVER');
    expect(human.placement).toBe(1);

    // Choosing "继续玩" keeps human's board AND the SAME opponent/archetype AND full grown opponent board, setting opponent to infinite HP
    const prevOppHeroId = opp.heroId;
    const prevOppBoardLen = opp.board.length;
    continueApmPracticeAfterVictory(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    expect(state.phase).toBe('RECRUIT');
    expect(human.placement).toBeNull();
    expect(human.board.length).toBe(3);
    expect(opp.infiniteHealth).toBe(true);
    expect(opp.health).toBe(9999);
    expect(opp.armor).toBe(0);
    expect(opp.eliminatedTurn).toBeNull();
    expect(opp.heroId).toBe(prevOppHeroId);
    expect(opp.persistentData.apmArchetypeId).toBe(archId);
    expect(opp.board.length).toBe(prevOppBoardLen);
    expect(opp.board.length).toBe(7);
    expect(opp.scoutedByHumanBoard).toBeTruthy();

    // APM Practice mode should NOT trigger Minor/Major Timewarp on Turn 6 or 9
    state.turn = 5;
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    expect(state.turn).toBe(6);
    expect(human.timewarpSession).toBeFalsy();
  });

  it('locks hand/hero actions during Discover/Timewarp, triggers Wisdomball Helpful Refresh, and reveals opponent board only after fighting', () => {
    const state = createMatch(
      {
        seed: 20261220,
        heroSelectMode: 'any',
        preselectedHeroId: 'TB_BaconShop_HERO_23',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['BEAST', 'DRAGON', 'ELEMENTAL', 'MECHANICAL', 'MURLOC'],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'TB_BaconShop_HERO_23', catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    const human = state.players.find((p) => p.isHuman)!;
    const opps = state.players.filter((p) => !p.isHuman);

    // Before fighting anyone, no opponent should be scouted
    expect(opps.every((o) => !o.scoutedByHumanBoard)).toBe(true);

    // Put a card in hand and simulate a pending Discover choice -> playing hand card must be blocked
    human.hand.push({
      uid: 'test_hc_1',
      kind: 'SPELL',
      cardId: 'BG28_801',
      cost: 0,
      nameOverride: '铸币',
    });
    human.pendingChoices.push({
      uid: 'test_choice_1',
      kind: 'DISCOVER_MINION',
      title: '测试发现',
      options: [{ id: 'opt1', kind: 'CUSTOM', label: 'A', description: 'A' }],
      effectKey: 'DISCOVER_MINION_KEEP',
    });
    expect(playHandCard(state, human, 'test_hc_1', catalog, M1_SCRIPT_REGISTRY).ok).toBe(false);
    expect(refreshShop(state, human, catalog, M1_SCRIPT_REGISTRY).ok).toBe(false);
    human.pendingChoices = [];

    // Trigger Wisdomball Helpful Refresh
    human.gold = 10;
    human.persistentData.helpfulRefreshesLeft = 6;
    human.persistentData.helpfulFirstGuaranteed = true;
    const refreshRes = refreshShop(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(refreshRes.ok).toBe(true);
    expect(Number(human.persistentData.helpfulRefreshNonce ?? 0)).toBe(1);
    expect(String(human.persistentData.lastHelpfulRefreshTitle ?? '').length).toBeGreaterThan(0);

    // Fight 1 turn -> only the fought opponent gets scoutedByHumanBoard
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    const scoutedCount = opps.filter((o) => !!o.scoutedByHumanBoard).length;
    expect(scoutedCount).toBe(1);
  });

  it('prevents non-triplable minions (BG36_305, BG33_890t) from tripling, shows +3/+3 text for BG37_Giant_523, and filters Zephrys second HP', () => {
    expect(NON_TRIPLABLE_CARD_IDS.has('BG36_305')).toBe(true);
    expect(NON_TRIPLABLE_CARD_IDS.has('BG33_890t')).toBe(true);

    const state = createMatch(
      {
        seed: 20261221,
        heroSelectMode: 'any',
        preselectedHeroId: 'TB_BaconShop_HERO_23',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: ['ABERRATION', 'MURLOC', 'DRAGON', 'BEAST', 'ELEMENTAL'],
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, 'TB_BaconShop_HERO_23', catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    const human = state.players.find((p) => p.isHuman)!;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // Add 3 copies of 成长软泥怪 (BG36_305) -> must stay 3 separate non-golden minions
    human.hand = [];
    ctx.addMinionToHand(human, 'BG36_305', false, { checkTriple: true });
    ctx.addMinionToHand(human, 'BG36_305', false, { checkTriple: true });
    ctx.addMinionToHand(human, 'BG36_305', false, { checkTriple: true });
    expect(human.hand.length).toBe(3);
    expect(human.hand.every((h) => h.kind === 'MINION' && !h.minion?.isGolden)).toBe(true);

    // Zephrys second hero power (三个愿望) must ignore non-triplable pairs (BG36_305)
    human.secondHeroPowerId = 'TB_BaconShop_HP_102';
    human.secondHeroPowerUsesLeft = 1;
    human.secondHeroPowerCustomData = { wishesLeft: 3 };
    human.gold = 10;
    human.board = [];
    expect(useSecondHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY).ok).toBe(false);

    // Timewarped Duke (BG37_Giant_523) dynamic text matches +3/+3 aura in enchantments.ts
    human.persistentData.totalCardsDiscarded = 4;
    const duke = createMinionInstance('tw_prev_duke', catalog, 'BG37_Giant_523', false);
    const dukeStats = computeEffectiveStats(duke, human, undefined, false, catalog);
    const dukeText = getDynamicMinionText(duke, human, catalog, '');
    expect(dukeStats.attack).toBe(duke.baseAttack + 12);
    expect(dukeStats.maxHealth).toBe(duke.baseHealth + 12);
    expect(dukeText).toContain('+3/+3');
    expect(dukeText).toContain('+12/+12');
  });
});
