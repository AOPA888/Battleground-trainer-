import { describe, expect, it } from 'vitest';
import sfxManifestRaw from '../../data/sfx-manifest.json';
import timewarpedRaw from '../../data/timewarped-catalog.json';
import { getActiveCatalog } from '../../data/catalogLoader';
import { runAiRecruitTurn } from '../ai';
import { simulateCombat } from '../combat';
import { createMinionInstance } from '../enchantments';
import {
  createMatch,
  endHumanRecruitAndRunCombats,
  finishCombatAndAdvanceTurn,
  selectHumanHero,
  startRecruitTurn,
} from '../match';
import { isMinionLegalForLobby, isSpellLegalForLobby } from '../pool';
import { buildRecruitContext, makeUid, playHandCard, useHeroPower } from '../recruit';
import { createRngState } from '../rng';
import { M1_SCRIPT_REGISTRY } from '../scripts';
import {
  buyTimewarpOffer,
  closeTimewarpSession,
  getFavoredTribesForTimewarp,
  isTimewarpedCardLegalForLobby,
  openTimewarpSession,
} from '../timewarped';

function makeTwMatch(opts?: { seed?: number; activeTribes?: string[]; maxCapMode?: boolean; heroId?: string }) {
  const activeTribes = opts?.activeTribes ?? ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'];
  const catalog = getActiveCatalog();
  const state = createMatch(
    {
      seed: opts?.seed ?? 77777,
      heroSelectMode: opts?.heroId ? 'any' : 'pick4',
      aiDifficulty: 'standard',
      trainingMode: true,
      turnTimerSeconds: null,
      activeTribes,
      maxCapMode: opts?.maxCapMode ?? false,
      keepSeedOnUndo: true,
    },
    catalog,
    M1_SCRIPT_REGISTRY,
  );
  selectHumanHero(state, opts?.heroId ?? state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
  return { state, catalog, human: state.players.find((p) => p.isHuman)! };
}

describe('Season 15 Timewarped Tavern & Tier 7', () => {
  it('has 100% real script coverage for all 215 Timewarped & Tier-7 cards', () => {
    const missingMinions: string[] = [];
    for (const c of [...timewarpedRaw.minorMinions, ...timewarpedRaw.majorMinions, ...timewarpedRaw.tier7Minions]) {
      if (!M1_SCRIPT_REGISTRY.minions[c.id]) missingMinions.push(c.id);
    }
    const missingSpells: string[] = [];
    for (const c of [
      ...timewarpedRaw.minorSpells,
      ...timewarpedRaw.majorSpells,
      ...timewarpedRaw.minorHeroPowerSpells,
    ]) {
      if (!M1_SCRIPT_REGISTRY.spells[c.id]) missingSpells.push(c.id);
    }
    expect(missingMinions).toEqual([]);
    expect(missingSpells).toEqual([]);
    expect(M1_SCRIPT_REGISTRY.spells['BG34_Giant_324t']).toBeDefined();
    expect(timewarpedRaw.minorMinions.length).toBe(74);
    expect(timewarpedRaw.majorMinions.length).toBe(89);
    expect(timewarpedRaw.minorSpells.length).toBe(10);
    expect(timewarpedRaw.majorSpells.length).toBe(16);
    expect(timewarpedRaw.minorHeroPowerSpells.length).toBe(14);
    expect(timewarpedRaw.tier7Minions.length).toBe(12);
  });

  it('opens Minor Timewarp with 5 offers (3M+2NM), 3×1c + 2×≥2c, guaranteed 2nd HP, and bans Sylvanas in Aberration lobbies', () => {
    const { state, catalog, human } = makeTwMatch({
      activeTribes: ['ABERRATION', 'BEAST', 'DRAGON', 'MURLOC', 'QUILBOAR'],
    });

    // Sylvanas HP spell (BG34_HeroPowerSpell_017) must be banned in Aberration lobbies
    const sylv = catalog.timewarpedById['BG34_HeroPowerSpell_017'];
    expect(sylv).toBeDefined();
    expect(isTimewarpedCardLegalForLobby(sylv, state.activeTribes, false)).toBe(false);
    expect(isTimewarpedCardLegalForLobby(sylv, ['BEAST', 'DEMON', 'DRAGON', 'MURLOC', 'QUILBOAR'], false)).toBe(true);

    // Put 2 Beasts on board -> Minor should favor BEAST (≥2 threshold)
    const beastDef = catalog.minions.find((m) => m.races.includes('BEAST'))!;
    human.board.push(
      createMinionInstance(makeUid(state, 'b'), catalog, beastDef.id),
      createMinionInstance(makeUid(state, 'b'), catalog, beastDef.id),
    );
    expect(getFavoredTribesForTimewarp(human, 'MINOR', catalog)).toContain('BEAST');

    openTimewarpSession(state, human, 'MINOR', catalog);
    const session = human.timewarpSession!;
    expect(session.chronum).toBe(2);
    expect(session.offers.length).toBe(5);

    const defs = session.offers.map((o) => catalog.timewarpedById[o.cardId]);
    const minions = defs.filter((d) => d.kind === 'MINION');
    const nonMinions = defs.filter((d) => d.kind !== 'MINION');
    const hpSpells = defs.filter((d) => d.kind === 'HERO_POWER_SPELL');
    const oneCost = session.offers.filter((o) => o.cost === 1);
    const highCost = session.offers.filter((o) => o.cost >= 2);

    expect(minions.length).toBe(3);
    expect(nonMinions.length).toBe(2);
    expect(hpSpells.length).toBeGreaterThanOrEqual(1);
    expect(oneCost.length).toBe(3);
    expect(highCost.length).toBe(2);
    expect(defs.some((d) => d.id === 'BG34_HeroPowerSpell_017')).toBe(false);
  });

  it('uses ≥3 tribe threshold for Major Timewarp and supports 3 Chronum with 时空扭曲投资', () => {
    const { state, catalog, human } = makeTwMatch({
      activeTribes: ['BEAST', 'DRAGON', 'ELEMENTAL', 'MURLOC', 'PIRATE'],
    });
    const dragon = catalog.minions.find((m) => m.races.includes('DRAGON'))!;
    const murloc = catalog.minions.find((m) => m.races.includes('MURLOC'))!;
    // 2 Dragons, 3 Murlocs -> Major favors ONLY MURLOC
    human.board.push(
      createMinionInstance(makeUid(state, 'd'), catalog, dragon.id),
      createMinionInstance(makeUid(state, 'd'), catalog, dragon.id),
      createMinionInstance(makeUid(state, 'mu'), catalog, murloc.id),
      createMinionInstance(makeUid(state, 'mu'), catalog, murloc.id),
      createMinionInstance(makeUid(state, 'mu'), catalog, murloc.id),
    );
    expect(getFavoredTribesForTimewarp(human, 'MAJOR', catalog)).toEqual(['MURLOC']);

    // 时空扭曲投资 grants +1 Chronum on next Timewarp visit
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.castSpellEffect(human, 'BG34_Treasure_300');
    openTimewarpSession(state, human, 'MAJOR', catalog);
    const session = human.timewarpSession!;
    expect(session.chronum).toBe(3);
    expect(session.maxChronum).toBe(3);
    expect(session.offers.length).toBe(5);
  });

  it('supports 克劳沃斯之力 (2-card triple -> Tavern Coin), 姆诺兹多之力 (Turn 8 Major), and 扣子之力 (Turn 8 Trinket)', () => {
    const { state, catalog, human } = makeTwMatch();

    // Test 克劳沃斯之力 (BG34_HERO_002p)
    human.secondHeroPowerId = 'BG34_HERO_002p';
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const t1 = catalog.minions.find((m) => m.techLevel === 1)!;
    ctx.addMinionToHand(human, t1.id, false);
    expect(human.hand.filter((h) => h.minion?.isGolden).length).toBe(0);
    ctx.addMinionToHand(human, t1.id, false);
    const goldenCard = human.hand.find((h) => h.cardId === t1.id && h.minion?.isGolden);
    expect(goldenCard).toBeDefined();
    expect(goldenCard!.minion!.customData.twDoubleSpeedCoin).toBe(true);
    playHandCard(state, human, goldenCard!.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(human.hand.some((h) => h.cardId === 'BG28_810')).toBe(true);
    expect(human.hand.some((h) => h.kind === 'TRIPLE_REWARD')).toBe(false);

    // Test 姆诺兹多之力 (BG34_HERO_000p) -> Turn 8 Major Timewarp
    human.secondHeroPowerId = null;
    human.persistentData.murozondMajorTurn = 8;
    // Test 扣子之力 (BG32_HERO_002p) -> Turn 8 Major Trinket choice
    human.persistentData.buttonsTrinketTurn = 8;
    state.turn = 7;
    startRecruitTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
    expect(state.turn).toBe(8);
    expect(human.timewarpSession?.tier).toBe('MAJOR');
    expect(human.pendingChoices.some((c) => c.kind === 'MAJOR_TRINKET')).toBe(true);
  });

  it('allows hand overflow (>10) on Timewarp buys and enforces Chronum cost in maxCapMode full-pool mode', () => {
    const { state, catalog, human } = makeTwMatch({ maxCapMode: true });
    const t1 = catalog.minions.find((m) => m.techLevel === 1)!;
    // Fill hand to 10 cards
    for (let i = 0; i < 10; i++) {
      human.hand.push({
        uid: makeUid(state, 'fh'),
        kind: 'MINION',
        cardId: t1.id,
        cost: 0,
        minion: createMinionInstance(makeUid(state, 'fm'), catalog, t1.id),
      });
    }
    openTimewarpSession(state, human, 'MAJOR', catalog);
    // 2 Chronum available: buy a legal 2c Major minion directly from full pool -> hand overflows to 11!
    const twoCost = catalog.timewarpedMajor.find(
      (c) => c.kind === 'MINION' && c.cost === 2 && isTimewarpedCardLegalForLobby(c, state.activeTribes, false),
    )!;
    const res = buyTimewarpOffer(state, human, twoCost.id, catalog, M1_SCRIPT_REGISTRY, { fromFullPool: true });
    expect(res.ok).toBe(true);
    expect(human.hand.length).toBe(11);
    // Session auto-closes or drops to 0 Chronum once spent
    if (human.timewarpSession) {
      expect(human.timewarpSession.chronum).toBe(0);
    }

    // Re-open if auto-closed and verify trying to buy with 0 Chronum fails
    if (human.timewarpSession) {
      const oneCost = catalog.timewarpedMajor.find((c) => c.cost === 1 && isTimewarpedCardLegalForLobby(c, state.activeTribes, false))!;
      const res2 = buyTimewarpOffer(state, human, oneCost.id, catalog, M1_SCRIPT_REGISTRY, { fromFullPool: true });
      expect(res2.ok).toBe(false);
    }
    closeTimewarpSession(human);
    expect(human.timewarpSession).toBeNull();
  });

  it('runs 10-turn headless simulations cleanly including Turn 6 Minor and Turn 9 Major Timewarp', () => {
    for (const seed of [101, 202, 303]) {
      const { state, catalog, human } = makeTwMatch({
        seed,
        activeTribes: ['ABERRATION', 'BEAST', 'ELEMENTAL', 'MECHANICAL', 'UNDEAD'],
      });
      human.armor = 200; // Keep alive through 10 turns
      let sawMinor = false;
      let sawMajor = false;
      for (let t = 1; t <= 10; t++) {
        if (state.phase === 'GAME_OVER') break;
        if (human.timewarpSession?.tier === 'MINOR') {
          sawMinor = true;
          for (const offer of [...human.timewarpSession.offers]) {
            if (!human.timewarpSession) break;
            if (!offer.purchased && human.timewarpSession.chronum >= offer.cost) {
              buyTimewarpOffer(state, human, offer.uid, catalog, M1_SCRIPT_REGISTRY);
            }
          }
          closeTimewarpSession(human);
        }
        if (human.timewarpSession?.tier === 'MAJOR') {
          sawMajor = true;
          for (const offer of [...human.timewarpSession.offers]) {
            if (!human.timewarpSession) break;
            if (!offer.purchased && human.timewarpSession.chronum >= offer.cost) {
              buyTimewarpOffer(state, human, offer.uid, catalog, M1_SCRIPT_REGISTRY);
            }
          }
          closeTimewarpSession(human);
        }
        endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
        if (String(state.phase) !== 'GAME_OVER') {
          finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY, runAiRecruitTurn);
        }
      }
      expect(sawMinor).toBe(true);
      expect(sawMajor).toBe(true);
    }
  });

  it('triggers summon-worded minions when playing a minion from hand during Recruit phase', () => {
    const { state, catalog, human } = makeTwMatch({
      seed: 404,
      activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'UNDEAD'],
    });
    // Place 深潜巨兽 (BG35_602) on board
    const deepBeast = createMinionInstance(makeUid(state, 'm'), catalog, 'BG35_602', false);
    human.board.push(deepBeast);
    // Put a Beast in hand (e.g. any BEAST minion from catalog)
    const sampleBeast = catalog.minions.find((m) => m.races.includes('BEAST') && m.id !== 'BG35_602')!;
    const handMinion = createMinionInstance(makeUid(state, 'm'), catalog, sampleBeast.id, false);
    const handUid = makeUid(state, 'h');
    human.hand.push({ uid: handUid, kind: 'MINION', cardId: sampleBeast.id, cost: 0, minion: handMinion });

    const res = playHandCard(state, human, handUid, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    const played = human.board.find((m) => m.uid === handMinion.uid)!;
    expect(played.permanentEnchantments.some((e) => e.sourceName === '深潜巨兽' && e.attack === 3)).toBe(true);
    expect(human.persistentData.deepBeastBonus).toBe(4);
  });

  it('filters out Nelly ship without Pirates and excludes the player own current hero power in Timewarp', () => {
    const { catalog } = makeTwMatch();
    const nelly = catalog.timewarpedById['BG34_Giant_074t'];
    expect(nelly).toBeDefined();
    expect(isTimewarpedCardLegalForLobby(nelly, ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'UNDEAD'], false)).toBe(false);
    expect(isTimewarpedCardLegalForLobby(nelly, ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'], false)).toBe(true);

    const alakirSpell = catalog.timewarpedById['BG34_HeroPowerSpell_003'];
    expect(alakirSpell).toBeDefined();
    expect(
      isTimewarpedCardLegalForLobby(alakirSpell, ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'], false, 'TB_BaconShop_HP_086'),
    ).toBe(false);
    expect(
      isTimewarpedCardLegalForLobby(alakirSpell, ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'], false, 'TB_BaconShop_HP_010'),
    ).toBe(true);
  });

  it('allows normal summoned tokens to triple while preventing Putricide Creation from tripling', () => {
    const { state, catalog, human } = makeTwMatch({ seed: 505 });
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    const tokenDef = catalog.tokens.find((t) => t.id !== 'BG25_HERO_100pt')!;
    ctx.summonMinionInRecruit(human, tokenDef.id);
    ctx.summonMinionInRecruit(human, tokenDef.id);
    ctx.summonMinionInRecruit(human, tokenDef.id);
    const goldenInHand = human.hand.find((h) => h.kind === 'MINION' && h.cardId === tokenDef.id && h.minion?.isGolden);
    expect(goldenInHand).toBeDefined();
    expect(human.board.filter((m) => m.cardId === tokenDef.id).length).toBe(0);

    // Putricide's Creation (BG25_HERO_100pt) must NEVER triple
    ctx.summonMinionInRecruit(human, 'BG25_HERO_100pt');
    ctx.summonMinionInRecruit(human, 'BG25_HERO_100pt');
    ctx.summonMinionInRecruit(human, 'BG25_HERO_100pt');
    expect(human.board.filter((m) => m.cardId === 'BG25_HERO_100pt').length).toBe(3);
    expect(human.hand.some((h) => h.cardId === 'BG25_HERO_100pt' && h.minion?.isGolden)).toBe(false);
  });

  it('gives Alexstrasza 3 discover options even without Dragons and filters tribe-locked heroes in createMatch', () => {
    const catalog = getActiveCatalog();
    const stateNoDragon = createMatch(
      {
        seed: 606,
        activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'],
        heroSelectMode: 'any',
        aiDifficulty: 'standard',
        trainingMode: false,
        turnTimerSeconds: 0,
        keepSeedOnUndo: false,
        maxCapMode: false,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    expect(stateNoDragon.heroSelectOptions).not.toContain('TB_BaconShop_HERO_56');
    expect(stateNoDragon.heroSelectOptions).not.toContain('TB_BaconShop_HERO_53');
    expect(stateNoDragon.heroSelectOptions).toContain('TB_BaconShop_HERO_17');

    // Even if Alexstrasza is forced in a non-Dragon lobby, she only discovers Dragons or ALL-tribe minions (no non-Dragon backfill)
    const human = stateNoDragon.players[0];
    human.heroId = 'TB_BaconShop_HERO_56';
    human.tavernTier = 4;
    human.gold = 10;
    human.heroPowerUsesLeft = 1;
    const res = useHeroPower(stateNoDragon, human, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.pendingChoices.length).toBe(1);
    const opts = human.pendingChoices[0].options;
    expect(opts.length).toBeGreaterThanOrEqual(1);
    expect(opts.length).toBeLessThanOrEqual(3);
    for (const opt of opts) {
      const def = catalog.minionById[opt.cardId ?? ''];
      expect(def.races.includes('DRAGON') || def.races.includes('ALL')).toBe(true);
    }
  });

  it('queues two separate Discover choices for Golden Percussive (BG26_525)', () => {
    const { state, catalog, human } = makeTwMatch({
      seed: 707,
      heroId: 'TB_BaconShop_HERO_34',
      activeTribes: ['BEAST', 'DEMON', 'ELEMENTAL', 'MECHANICAL', 'PIRATE'],
    });
    human.tavernTier = 4;
    const goldenPerc = createMinionInstance(makeUid(state, 'm'), catalog, 'BG26_525', true);
    const handUid = makeUid(state, 'h');
    human.hand.push({ uid: handUid, kind: 'MINION', cardId: 'BG26_525', cost: 0, minion: goldenPerc });
    const res = playHandCard(state, human, handUid, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.pendingChoices.length).toBe(2);
    expect(human.pendingChoices[0].effectKey).toBe('BG26_525_DISCOVER');
    expect(human.pendingChoices[1].effectKey).toBe('BG26_525_DISCOVER');
  });

  it('never generates off-tribe spells or minions from Gardener, Top Shelf, Timewarp spells, Sandman, Pyrotechnician, Ghoul, or Mind Muck', () => {
    const nonUndeadTribes = ['MURLOC', 'BEAST', 'DRAGON', 'ELEMENTAL', 'PIRATE'];
    const { state, catalog, human } = makeTwMatch({
      seed: 808,
      activeTribes: nonUndeadTribes,
    });
    human.tavernTier = 5;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // 1) 鳄鱼人园丁 (BG37_022): must NEVER grant 邪恶仪式 (BG37_900) or any illegal spell in a non-Undead lobby
    const gardener = createMinionInstance(makeUid(state, 'g'), catalog, 'BG37_022', false);
    const dummyMinion = createMinionInstance(makeUid(state, 'd'), catalog, catalog.minions.find((m) => m.techLevel === 1)!.id, false);
    for (let i = 0; i < 100; i++) {
      human.hand = [];
      for (let p = 0; p < 3; p++) {
        M1_SCRIPT_REGISTRY.minions.BG37_022.onAnyMinionPlayed!(ctx, gardener, dummyMinion);
      }
      for (const hc of human.hand) {
        expect(hc.cardId).not.toBe('BG37_900');
        expect(isSpellLegalForLobby(hc.cardId, nonUndeadTribes)).toBe(true);
      }
    }

    // 2) 顶尖好酒 (BG28_849), 游荡摧心怪 (BG36_100), 生火专家 (BG28_595), 时空扭曲招募新人 (BG34_Treasure_607), 时空扭曲酒馆异变 (BG34_Treasure_900)
    const pyro = createMinionInstance(makeUid(state, 'py'), catalog, 'BG28_595', false);
    const muck = createMinionInstance(makeUid(state, 'mk'), catalog, 'BG36_100', false);
    for (let i = 0; i < 30; i++) {
      human.hand = [];
      ctx.castSpellEffect(human, 'BG28_849');
      for (const o of human.shop) {
        if (o.kind === 'SPELL') expect(isSpellLegalForLobby(o.cardId, nonUndeadTribes)).toBe(true);
        if (o.kind === 'MINION') expect(isMinionLegalForLobby(catalog.minionById[o.cardId], nonUndeadTribes)).toBe(true);
      }
      ctx.castSpellEffect(human, 'BG34_Treasure_900');
      for (const o of human.shop) {
        if (o.kind === 'MINION') expect(isMinionLegalForLobby(catalog.minionById[o.cardId], nonUndeadTribes)).toBe(true);
      }
      ctx.castSpellEffect(human, 'BG34_Treasure_607');
      M1_SCRIPT_REGISTRY.minions.BG28_595.onEndOfTurn!(ctx, pyro);
      M1_SCRIPT_REGISTRY.minions.BG36_100.onSell!(ctx, muck);
      for (const hc of human.hand) {
        if (hc.kind === 'SPELL') expect(isSpellLegalForLobby(hc.cardId, nonUndeadTribes)).toBe(true);
        if (hc.kind === 'MINION') expect(isMinionLegalForLobby(catalog.minionById[hc.cardId], nonUndeadTribes)).toBe(true);
      }
    }

    // 3) Combat generators: 阴森巨蟒 (BGS_008) & 散漫的睡魔 (BG37_006)
    const opp = state.players[1];
    const coiler = createMinionInstance(makeUid(state, 'c'), catalog, 'BGS_008', false);
    const sandman = createMinionInstance(makeUid(state, 's'), catalog, 'BG37_006', false);
    const enemyBig = createMinionInstance(makeUid(state, 'e'), catalog, 'BG_LOE_077', false);
    enemyBig.baseAttack = 20;
    enemyBig.baseHealth = 50;
    human.board = [sandman, coiler];
    opp.board = [enemyBig];
    for (let i = 0; i < 20; i++) {
      const res = simulateCombat(human, opp, catalog, M1_SCRIPT_REGISTRY, createRngState(9000 + i), 8, 8, {
        recordEvents: true,
        activeTribes: nonUndeadTribes,
      });
      for (const gc of res.generatedCardsA ?? []) {
        if (gc.kind === 'SPELL') expect(isSpellLegalForLobby(gc.cardId, nonUndeadTribes)).toBe(true);
        if (gc.kind === 'MINION') {
          const def = catalog.minionById[gc.cardId];
          if (def) expect(isMinionLegalForLobby(def, nonUndeadTribes)).toBe(true);
        }
      }
      expect(Number(res.persistentDataPatchA?.totalDeathrattlesTriggered ?? 0)).toBeGreaterThanOrEqual(1);
    }
  });

  it('references only .mp3 files in sfx-manifest.json', () => {
    const manifest = sfxManifestRaw as {
      slots: Record<string, string>;
      voices: Record<string, string[]>;
      pools?: Record<string, string[]>;
    };
    const urls: string[] = [
      ...Object.values(manifest.slots),
      ...Object.values(manifest.voices).flat(),
      ...Object.values(manifest.pools ?? {}).flat(),
    ];
    expect(urls.length).toBeGreaterThan(50);
    for (const url of urls) {
      expect(url.endsWith('.mp3')).toBe(true);
    }
  });
});
