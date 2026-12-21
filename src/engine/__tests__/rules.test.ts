import { describe, expect, it } from 'vitest';
import { getActiveCatalog } from '../../data/catalogLoader';
import { ALL_LIVE_TRIBES_10, MINION_POOL_COPIES, MAX_BOARD_SIZE, getDamageCap } from '../constants';
import { getDynamicMinionText, getDynamicSpellText } from '../dynamicCardText';
import { computeEffectiveStats, createMinionInstance } from '../enchantments';
import { createMatch, endHumanRecruitAndRunCombats, finishCombatAndAdvanceTurn, selectHumanHero } from '../match';
import { returnMinionToPool, returnSpellToPool, takeSpecificMinionFromPool } from '../pool';
import { initPools } from '../pool';
import { applyCustomShop, buildRecruitContext, buyOffer, getOfferEffectiveCost, makeUid, playHandCard, resolvePendingChoice, runEndOfTurnEffects, sellMinion, useHeroPower } from '../recruit';
import { M1_SCRIPT_REGISTRY } from '../scripts';

const catalog = getActiveCatalog();

function makeFreshMatch(seed = 12345) {
  const state = createMatch(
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
  selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);
  state.players[0].pendingChoices = [];
  return state;
}

describe('Core Battlegrounds Rules', () => {
  it('initializes exact official shared minion pool counts per tier', () => {
    const state = makeFreshMatch();
    for (const m of catalog.minions) {
      expect(state.minionPoolMax[m.id]).toBe(MINION_POOL_COPIES[m.techLevel]);
    }
  });

  it('enforces progressive Solo damage cap and removes it at Top 4', () => {
    expect(getDamageCap(1, 8)).toBe(5);
    expect(getDamageCap(3, 8)).toBe(5);
    expect(getDamageCap(4, 8)).toBe(10);
    expect(getDamageCap(7, 5)).toBe(10);
    expect(getDamageCap(8, 5)).toBe(15);
    expect(getDamageCap(12, 5)).toBe(15);
    expect(getDamageCap(2, 4)).toBeNull();
    expect(getDamageCap(10, 3)).toBeNull();
  });

  it('returns 1 copy for normal sell and 3 copies for golden sell', () => {
    const state = makeFreshMatch();
    const human = state.players[0];
    const t1 = catalog.minions.find((m) => m.techLevel === 1)!;
    const before = state.minionPool[t1.id];

    takeSpecificMinionFromPool(state.minionPool, t1.id, 1);
    const norm = createMinionInstance(makeUid(state, 't'), catalog, t1.id, false);
    human.board.push(norm);
    expect(state.minionPool[t1.id]).toBe(before - 1);

    sellMinion(state, human, norm.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(state.minionPool[t1.id]).toBe(before);

    takeSpecificMinionFromPool(state.minionPool, t1.id, 3);
    const gold = createMinionInstance(makeUid(state, 'tg'), catalog, t1.id, true);
    human.board.push(gold);
    sellMinion(state, human, gold.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(state.minionPool[t1.id]).toBe(before);
  });

  it('returns purchased Tavern Spells immediately back to spell pool', () => {
    const state = makeFreshMatch();
    const human = state.players[0];
    human.gold = 20;
    const spOffer = human.shop.find((o) => o.kind === 'SPELL');
    if (spOffer) {
      const before = state.spellPool[spOffer.cardId];
      const res = buyOffer(state, human, spOffer.uid, catalog, M1_SCRIPT_REGISTRY);
      expect(res.ok).toBe(true);
      expect(state.spellPool[spOffer.cardId]).toBe(before + 1);
    }
    returnSpellToPool(state, catalog.tavernSpells[0].id, 1);
    returnMinionToPool(state, catalog.minions[0].id, 1);
  });

  it('merges triples across board and hand, preserving combined enchantments and granting Triple Reward', () => {
    const state = makeFreshMatch();
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.shop = [];
    human.gold = 20;

    // Use 雄斑虎 (BG_CFM_315) or any non-alwaysGolden T1 minion
    const def = catalog.minions.find((m) => m.techLevel === 1 && !M1_SCRIPT_REGISTRY.minions[m.id]?.alwaysGoldenNoReward)!;
    const m1 = createMinionInstance(makeUid(state, 'm'), catalog, def.id, false);
    m1.permanentEnchantments.push({ id: 'e1', sourceName: 'test', attack: 2, health: 3 });
    const m2 = createMinionInstance(makeUid(state, 'm'), catalog, def.id, false);
    m2.permanentEnchantments.push({ id: 'e2', sourceName: 'test', attack: 1, health: 1 });
    human.board.push(m1, m2);

    const m3 = createMinionInstance(makeUid(state, 'm'), catalog, def.id, false);
    human.shop.push({ uid: 'offer_t', kind: 'MINION', cardId: def.id, cost: 3, frozen: false, minion: m3 });

    const res = buyOffer(state, human, 'offer_t', catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.board.length).toBe(0);
    expect(human.hand.length).toBe(1);
    const goldHand = human.hand[0];
    expect(goldHand.minion?.isGolden).toBe(true);
    expect(goldHand.minion?.grantsTripleReward).toBe(true);

    const st = computeEffectiveStats(goldHand.minion!, human, human.board, false, catalog);
    expect(st.attack).toBe(def.goldenAttack + 3);
    expect(st.maxHealth).toBe(def.goldenHealth + 4);

    // Playing the golden minion adds a Triple Reward card to hand
    const playRes = playHandCard(state, human, goldHand.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(playRes.ok).toBe(true);
    expect(human.hand.some((h) => h.kind === 'TRIPLE_REWARD')).toBe(true);
  });

  it('allows Magnetic attachment onto a friendly Mech even when board is full (7 minions)', () => {
    const state = makeFreshMatch();
    const human = state.players[0];
    human.board = [];
    human.hand = [];

    const mechId = 'BG29_611'; // 拔线机 (MECH)
    const magId = 'BG_BOT_911'; // 吵吵模组 (MAGNETIC MECH)
    for (let i = 0; i < MAX_BOARD_SIZE; i++) {
      human.board.push(createMinionInstance(makeUid(state, 'mm'), catalog, mechId, false));
    }
    expect(human.board.length).toBe(7);

    const mag = createMinionInstance(makeUid(state, 'mag'), catalog, magId, false);
    human.hand.push({ uid: 'hmag', kind: 'MINION', cardId: magId, cost: 0, minion: mag });

    const host = human.board[0];
    const beforeHp = computeEffectiveStats(host, human, human.board, false, catalog).maxHealth;
    const res = playHandCard(state, human, 'hmag', catalog, M1_SCRIPT_REGISTRY, { magneticHostUid: host.uid });
    expect(res.ok).toBe(true);
    expect(human.board.length).toBe(7);
    const afterStats = computeEffectiveStats(host, human, human.board, false, catalog);
    expect(afterStats.maxHealth).toBe(beforeHp + mag.baseHealth);
    expect(afterStats.keywords).toContain('TAUNT');
    expect(afterStats.keywords).toContain('DIVINE_SHIELD');
  });

  it('grants Triple Reward when buying & playing a shop minion gilded by Golden Touch (BG28_830)', () => {
    const state = makeFreshMatch(42);
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.shop = [];
    human.gold = 20;
    human.tavernTier = 3;

    const normalDef = catalog.minions.find((m) => m.techLevel === 2 && !M1_SCRIPT_REGISTRY.minions[m.id]?.alwaysGoldenNoReward)!;
    const sm = createMinionInstance(makeUid(state, 'sm'), catalog, normalDef.id, false);
    human.shop.push({ uid: 'off_gold', kind: 'MINION', cardId: normalDef.id, cost: 3, frozen: false, minion: sm });
    human.hand.push({ uid: 'h_gt', kind: 'SPELL', cardId: 'BG28_830', cost: 0 });

    const castRes = playHandCard(state, human, 'h_gt', catalog, M1_SCRIPT_REGISTRY);
    expect(castRes.ok).toBe(true);
    expect(sm.isGolden).toBe(true);
    expect(sm.grantsTripleReward).toBe(true);

    const prevTriples = human.triplesCount;
    const buyRes = buyOffer(state, human, 'off_gold', catalog, M1_SCRIPT_REGISTRY);
    expect(buyRes.ok).toBe(true);
    expect(human.triplesCount).toBe(prevTriples + 1);
    const handGolden = human.hand.find((h) => h.kind === 'MINION')!;
    expect(handGolden.minion?.isGolden).toBe(true);
    expect(handGolden.minion?.grantsTripleReward).toBe(true);

    const playRes = playHandCard(state, human, handGolden.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(playRes.ok).toBe(true);
    const tr = human.hand.find((h) => h.kind === 'TRIPLE_REWARD');
    expect(tr).toBeDefined();
    expect(tr?.discoverTier).toBe(4);

    const openRes = playHandCard(state, human, tr!.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(openRes.ok).toBe(true);
    expect(human.pendingChoices[0]?.kind).toBe('DISCOVER_MINION');
    expect(human.pendingChoices[0]?.options.every((o) => o.techLevel === 4)).toBe(true);
  });

  it('does NOT grant Triple Reward for Gold Grubber / alwaysGoldenNoReward minion (BG32_236)', () => {
    const state = makeFreshMatch(77);
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.shop = [];
    human.gold = 20;

    const dg = createMinionInstance(makeUid(state, 'dg'), catalog, 'BG32_236', true);
    human.shop.push({ uid: 'off_dg', kind: 'MINION', cardId: 'BG32_236', cost: 3, frozen: false, minion: dg });
    const prevTriples = human.triplesCount;
    expect(buyOffer(state, human, 'off_dg', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.triplesCount).toBe(prevTriples);
    const hc = human.hand[0];
    expect(hc.minion?.isGolden).toBe(true);
    expect(hc.minion?.grantsTripleReward).toBeFalsy();
    expect(playHandCard(state, human, hc.uid, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.hand.some((h) => h.kind === 'TRIPLE_REWARD')).toBe(false);
  });

  it('Galakrond hero power opens a real 3-option Discover of higher tier and replaces the shop minion preserving pool counts', () => {
    const state = makeFreshMatch(2025);
    const human = state.players[0];
    human.heroId = 'TB_BaconShop_HERO_02';
    human.heroPowerUsesLeft = 1;
    human.gold = 10;
    human.shop = [];

    const t1 = catalog.minions.find((m) => m.techLevel === 1 && (state.minionPool[m.id] ?? 0) > 0)!;
    state.minionPool[t1.id] -= 1;
    const oldM = createMinionInstance(makeUid(state, 'old'), catalog, t1.id, false);
    human.shop.push({ uid: 'off_gal', kind: 'MINION', cardId: t1.id, cost: 3, frozen: true, minion: oldM });

    const sumPool = () => Object.values(state.minionPool).reduce((a, b) => a + b, 0);
    const poolBefore = sumPool();

    const hpRes = useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY, oldM.uid);
    expect(hpRes.ok).toBe(true);
    expect(human.pendingChoices.length).toBe(1);
    const choice = human.pendingChoices[0];
    expect(choice.kind).toBe('DISCOVER_MINION');
    expect(choice.effectKey).toBe('HERO_GALAKROND_REPLACE');
    expect(choice.options.length).toBe(3);
    expect(choice.options.every((o) => o.techLevel === 2)).toBe(true);

    // 3 options temporarily drawn from pool
    expect(sumPool()).toBe(poolBefore - 3);

    const chosen = choice.options[1];
    const res = resolvePendingChoice(state, human, chosen.id, catalog, M1_SCRIPT_REGISTRY);
    expect(res.ok).toBe(true);
    expect(human.shop.length).toBe(1);
    expect(human.shop[0].cardId).toBe(chosen.cardId);
    expect(human.shop[0].frozen).toBe(false);
    // 2 unchosen options + 1 replaced old minion returned -> exact pool conservation!
    expect(sumPool()).toBe(poolBefore);
  });

  it('Scabbs hero power opens a real Discover from next opponent warband', () => {
    const state = makeFreshMatch(3030);
    const human = state.players[0];
    human.heroId = 'BG21_HERO_010';
    human.heroPowerUsesLeft = 1;
    human.gold = 10;

    const pair = state.pairings.find((p) => p.playerAId === human.id || p.playerBId === human.id)!;
    const oppId = pair.playerAId === human.id ? pair.playerBId : pair.playerAId;
    const opp = state.players.find((p) => p.id === oppId)!;
    const sampleIds = catalog.minions.filter((m) => m.techLevel === 1).slice(0, 3).map((m) => m.id);
    opp.board = sampleIds.map((id) => createMinionInstance(makeUid(state, 'ob'), catalog, id, false));
    opp.lastKnownBoard = null;

    const hpRes = useHeroPower(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(hpRes.ok).toBe(true);
    const ch = human.pendingChoices[0];
    expect(ch.effectKey).toBe('HERO_SCABBS_DISCOVER');
    expect(ch.options.length).toBeGreaterThan(0);
    expect(ch.options.every((o) => sampleIds.includes(o.cardId!))).toBe(true);

    const pick = ch.options[0];
    resolvePendingChoice(state, human, pick.id, catalog, M1_SCRIPT_REGISTRY);
    expect(human.hand.some((h) => h.kind === 'MINION' && h.cardId === pick.cardId)).toBe(true);
  });

  it('Percussionist (BG26_525) and Scrap Scraper (BG29_503) open real Discover choices', () => {
    const state = makeFreshMatch(4040);
    const human = state.players[0];
    human.tavernTier = 4;
    human.board = [];
    human.hand = [];
    human.health = 30;
    human.armor = 0;

    // 奇瑰打击乐手 (BG26_525)
    const perc = createMinionInstance(makeUid(state, 'perc'), catalog, 'BG26_525', false);
    human.hand.push({ uid: 'h_perc', kind: 'MINION', cardId: 'BG26_525', cost: 0, minion: perc });
    expect(playHandCard(state, human, 'h_perc', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const dChoice = human.pendingChoices[0];
    expect(dChoice.effectKey).toBe('BG26_525_DISCOVER');
    const chosenDemon = dChoice.options[0];
    const hpBefore = human.health;
    resolvePendingChoice(state, human, chosenDemon.id, catalog, M1_SCRIPT_REGISTRY);
    expect(human.health).toBe(hpBefore - (chosenDemon.techLevel ?? 1));
    expect(human.hand.some((h) => h.cardId === chosenDemon.cardId)).toBe(true);

    // 废铁残械 (BG29_503)
    const hostMech = createMinionInstance(makeUid(state, 'hm'), catalog, 'BG29_611', false);
    human.board.push(hostMech);
    const scraper = createMinionInstance(makeUid(state, 'scr'), catalog, 'BG29_503', false);
    human.hand.push({ uid: 'h_scr', kind: 'MINION', cardId: 'BG29_503', cost: 0, minion: scraper });
    expect(playHandCard(state, human, 'h_scr', catalog, M1_SCRIPT_REGISTRY, { targetUid: hostMech.uid }).ok).toBe(true);
    const mChoice = human.pendingChoices[0];
    expect(mChoice.effectKey).toBe('BG29_503_DISCOVER');
    const chosenMag = mChoice.options[0];
    const beforeAtk = computeEffectiveStats(hostMech, human, human.board, false, catalog).attack;
    resolvePendingChoice(state, human, chosenMag.id, catalog, M1_SCRIPT_REGISTRY);
    const afterAtk = computeEffectiveStats(hostMech, human, human.board, false, catalog).attack;
    expect(afterAtk).toBe(beforeAtk + (chosenMag.attack ?? 0));
    expect(hostMech.magneticAttachments?.length).toBe(1);
  });

  it('conserves shared minion pool across standard Discover choices', () => {
    const state = makeFreshMatch(5050);
    const human = state.players[0];
    human.tavernTier = 3;
    human.hand = [];
    human.hand.push({ uid: 'h_sp', kind: 'SPELL', cardId: 'BG33_101', cost: 0 }); // 新生幼苗: 发现1级随从
    const sumPool = () => Object.values(state.minionPool).reduce((a, b) => a + b, 0);
    const poolBefore = sumPool();

    expect(playHandCard(state, human, 'h_sp', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const ch = human.pendingChoices[0];
    expect(ch.options.length).toBe(3);
    expect(sumPool()).toBe(poolBefore - 3);

    resolvePendingChoice(state, human, ch.options[0].id, catalog, M1_SCRIPT_REGISTRY);
    // Only the 1 chosen minion leaves the pool; 2 unchosen returned!
    expect(sumPool()).toBe(poolBefore - 1);
  });

  it('Proud Privateer (BG33_825) triggers Old Captain (BG33_826), Living Azerite (BG28_707), and spell counters 2x (normal) / 3x (golden)', () => {
    const state = makeFreshMatch(6001);
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.turnCounters.spellsCast = 0;
    human.persistentData.totalTavernSpellsCast = 0;

    const priv = createMinionInstance(makeUid(state, 'priv'), catalog, 'BG33_825', false);
    const capt = createMinionInstance(makeUid(state, 'capt'), catalog, 'BG33_826', false);
    const azer = createMinionInstance(makeUid(state, 'azer'), catalog, 'BG28_707', false);
    human.board.push(priv, capt, azer);

    const captHpBefore = computeEffectiveStats(capt, human, human.board, false, catalog).maxHealth;
    human.hand.push({ uid: 'h_bounty', kind: 'SPELL', cardId: 'BG33_815', cost: 0 }); // 财富悬赏令 (+2g)
    expect(playHandCard(state, human, 'h_bounty', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);

    expect(human.turnCounters.spellsCast).toBe(2);
    expect(Number(human.persistentData.totalTavernSpellsCast)).toBe(2);
    // 活化艾泽里特 gives +3/+3 per cast -> 2 casts = +6/+6 to tavern Elementals
    expect(Number(human.persistentData.tavernTribeAtk_ELEMENTAL)).toBe(6);
    expect(Number(human.persistentData.tavernTribeHp_ELEMENTAL)).toBe(6);
    // 老迈的船长 triggers twice
    const captHpAfter = computeEffectiveStats(capt, human, human.board, false, catalog).maxHealth;
    expect(captHpAfter).toBeGreaterThan(captHpBefore);

    // Golden Proud Privateer triggers 3 times (+9/+9 more -> total +15/+15)
    priv.isGolden = true;
    human.hand.push({ uid: 'h_bounty2', kind: 'SPELL', cardId: 'BG33_815', cost: 0 });
    expect(playHandCard(state, human, 'h_bounty2', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.turnCounters.spellsCast).toBe(5);
    expect(Number(human.persistentData.totalTavernSpellsCast)).toBe(5);
    expect(Number(human.persistentData.tavernTribeAtk_ELEMENTAL)).toBe(15);
    expect(Number(human.persistentData.tavernTribeHp_ELEMENTAL)).toBe(15);
  });

  it('Rune Arcanist (BG36_245) does NOT retain board stat buffs after combat (except Tarecgosa), while keeping tavern/aura scaling', () => {
    const state = makeFreshMatch(6002);
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.tavernTier = 5;

    const arcanist = createMinionInstance(makeUid(state, 'arc'), catalog, 'BG36_245', false);
    const azer = createMinionInstance(makeUid(state, 'azer'), catalog, 'BG28_707', false);
    const weaver = createMinionInstance(makeUid(state, 'weav'), catalog, 'BG34_692', false);
    const tarec = createMinionInstance(makeUid(state, 'tar'), catalog, 'BG21_015', false);
    human.board.push(arcanist, azer, weaver, tarec);

    // Set opponent to a weak 1/1 so combat resolves deterministically
    const pair = state.pairings.find((p) => p.playerAId === human.id || p.playerBId === human.id)!;
    const oppId = pair.playerAId === human.id ? pair.playerBId : pair.playerAId;
    const opp = state.players.find((p) => p.id === oppId)!;
    opp.board = [createMinionInstance(makeUid(state, 'opp'), catalog, 'BG28_300', false)];

    const arcAtkBefore = computeEffectiveStats(arcanist, human, human.board, false, catalog).attack;
    const tarecAtkBefore = computeEffectiveStats(tarec, human, human.board, false, catalog).attack;

    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);

    // Normal minion (Rune Arcanist) does NOT retain the 2x Shiny Ring (+1/+1) board buff
    expect(computeEffectiveStats(arcanist, human, human.board, false, catalog).attack).toBe(arcAtkBefore);
    // Tarecgosa DOES retain the 2x Shiny Ring (+1/+1) combat buff
    expect(computeEffectiveStats(tarec, human, human.board, false, catalog).attack).toBeGreaterThanOrEqual(tarecAtkBefore + 2);
    // Permanent tavern & undead army scaling IS retained!
    expect(Number(human.persistentData.tavernTribeAtk_ELEMENTAL ?? 0)).toBeGreaterThanOrEqual(2);
    expect(Number(human.persistentData.undeadArmyAtk ?? 0)).toBeGreaterThanOrEqual(6);
  });

  it('Top Shelf / 顶尖好酒 (BG28_849) fills 6 spells at Tier 5 and 7 spells at Tier 6', () => {
    const state = makeFreshMatch(6003);
    const human = state.players[0];
    human.hand = [];
    human.shop = [];

    human.tavernTier = 5;
    human.hand.push({ uid: 'h_ts5', kind: 'SPELL', cardId: 'BG28_849', cost: 0 });
    expect(playHandCard(state, human, 'h_ts5', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.shop.length).toBe(6);
    expect(human.shop.every((o) => o.kind === 'SPELL')).toBe(true);

    human.tavernTier = 6;
    human.hand.push({ uid: 'h_ts6', kind: 'SPELL', cardId: 'BG28_849', cost: 0 });
    expect(playHandCard(state, human, 'h_ts6', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.shop.length).toBe(7);
    expect(human.shop.every((o) => o.kind === 'SPELL')).toBe(true);
  });

  it('dynamicCardText renders live counters for Balladist, Admiral Rogers, and Blood Gems', () => {
    const state = makeFreshMatch(6004);
    const human = state.players[0];
    human.turnCounters.goldSpent = 4;
    human.persistentData.bloodGemBonusAtk = 3;
    human.persistentData.bloodGemBonusHp = 2;

    const balladist = createMinionInstance(makeUid(state, 'bal'), catalog, 'BG26_814', false);
    expect(getDynamicMinionText(balladist, human, catalog, '')).toContain('+6生命值');

    const rogers = createMinionInstance(makeUid(state, 'rog'), catalog, 'BG33_823', false);
    rogers.customData.goldSpent = 3;
    expect(getDynamicMinionText(rogers, human, catalog, '')).toContain('还剩 7 枚');

    expect(getDynamicSpellText('BG20_GEM', human, catalog, '')).toContain('+4/+3');
  });

  it('Quilboar applyBloodGem triggers Bristlewitch (BG37_037) & Aged Owl (BG37_328) without counting as a Tavern Spell', () => {
    const state = makeFreshMatch(6005);
    const human = state.players[0];
    human.board = [];
    human.turnCounters.spellsCast = 0;
    human.persistentData.totalTavernSpellsCast = 0;

    const witch = createMinionInstance(makeUid(state, 'w'), catalog, 'BG37_037', false);
    const owl = createMinionInstance(makeUid(state, 'o'), catalog, 'BG37_328', false);
    human.board.push(witch, owl);

    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.applyBloodGem(human, witch, 1, { sourceName: '测试野猪人' });
    ctx.applyBloodGem(human, owl, 1, { sourceName: '测试野猪人' });

    expect(witch.missionProgress).toBe(1);
    // 年迈的枭兽 (BG37_328) grants permanent +3/+3 to Beasts (goldrinnAtk/Hp) per targeted spell
    expect(Number(human.persistentData.goldrinnAtk ?? 0)).toBe(3);
    expect(Number(human.persistentData.goldrinnHp ?? 0)).toBe(3);
    // Blood Gems are NOT Tavern Spells!
    expect(human.turnCounters.spellsCast).toBe(0);
    expect(Number(human.persistentData.totalTavernSpellsCast)).toBe(0);
  });

  it('supports all 10 live tribes, strict 5-tribe pool isolation, random Old God when Aberration active, and headless fuzz', () => {
    expect(ALL_LIVE_TRIBES_10.length).toBe(10);
    const customTribes = ['DRAGON', 'MURLOC', 'QUILBOAR', 'UNDEAD', 'ABERRATION'];
    const state = createMatch(
      {
        seed: 7007,
        heroSelectMode: 'pick4',
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: customTribes,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, state.heroSelectOptions[0], catalog, M1_SCRIPT_REGISTRY);

    const human = state.players[0];
    // Old God must be randomly assigned when ABERRATION is active
    expect(['BGFYM_000', 'BGFYM_009', 'BGFYM_011']).toContain(human.persistentData.oldGodId);

    // Pure excluded-tribe minions (e.g. only BEAST) must not appear in minionPoolMax
    for (const m of catalog.minions) {
      const pureTribes = m.races.filter((r) => r !== 'ALL' && r !== 'NEUTRAL');
      const hasAll = m.races.includes('ALL');
      if (pureTribes.length > 0 && !hasAll && !pureTribes.some((r) => customTribes.includes(r))) {
        expect(state.minionPoolMax[m.id] ?? 0).toBe(0);
      }
    }

    // Run 3 full turns headless without crashing
    for (let t = 0; t < 3; t++) {
      if (state.phase === 'GAME_OVER') break;
      endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
      if (state.phase === 'COMBAT') finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);
    }
    expect(state.turn).toBeGreaterThanOrEqual(2);
  });

  it('Doomsayer / 厄运先知 (BG31_330) discounts existing shop Tavern Spells immediately, stacks, persists across turns, and ignores health-cost spells', () => {
    const state = makeFreshMatch(8001);
    const human = state.players[0];
    human.board = [];
    human.hand = [];
    human.shop = [
      { uid: 'sp1', kind: 'SPELL', cardId: 'BG28_805', cost: 3, frozen: false }, // 钻探原油 3g
      { uid: 'sp2', kind: 'SPELL', cardId: 'BG28_805', cost: 3, frozen: false }, // 钻探原油 3g
      { uid: 'sp_hp', kind: 'SPELL', cardId: 'BG28_571', cost: 3, frozen: false }, // 拼命发掘 3血
    ];
    human.gold = 20;
    human.health = 30;

    // Play 1st normal Doomsayer -> existing spells immediately drop 3 -> 2; health spell stays 3
    const d1 = createMinionInstance(makeUid(state, 'd1'), catalog, 'BG31_330', false);
    human.hand.push({ uid: 'hd1', kind: 'MINION', cardId: 'BG31_330', cost: 0, minion: d1 });
    expect(playHandCard(state, human, 'hd1', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(2);
    expect(getOfferEffectiveCost(human, human.shop[1], M1_SCRIPT_REGISTRY, catalog)).toBe(2);
    expect(getOfferEffectiveCost(human, human.shop[2], M1_SCRIPT_REGISTRY, catalog)).toBe(3);

    // Play 2nd normal Doomsayer -> stacks to -2 (3 -> 1)
    const d2 = createMinionInstance(makeUid(state, 'd2'), catalog, 'BG31_330', false);
    human.hand.push({ uid: 'hd2', kind: 'MINION', cardId: 'BG31_330', cost: 0, minion: d2 });
    expect(playHandCard(state, human, 'hd2', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(1);

    // Buying health-cost spell BG28_571 does NOT consume the gold discount
    expect(buyOffer(state, human, 'sp_hp', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(1);

    // Unbought discount persists across turns
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    if (state.phase === 'COMBAT') finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(Number(human.persistentData.nextSpellCostDiscount ?? 0)).toBe(2);

    // Re-add two 3g spells; buying 1 pays 1g and restores the other to 3g
    human.gold = 20;
    human.hand = [];
    human.shop = [
      { uid: 'spA', kind: 'SPELL', cardId: 'BG28_805', cost: 3, frozen: false },
      { uid: 'spB', kind: 'SPELL', cardId: 'BG28_805', cost: 3, frozen: false },
    ];
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(1);
    expect(buyOffer(state, human, 'spA', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.gold).toBe(19);
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(3);

    // Golden Doomsayer reduces by 2
    const dg = createMinionInstance(makeUid(state, 'dg'), catalog, 'BG31_330', true);
    human.hand.push({ uid: 'hdg', kind: 'MINION', cardId: 'BG31_330', cost: 0, minion: dg });
    expect(playHandCard(state, human, 'hdg', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(getOfferEffectiveCost(human, human.shop[0], M1_SCRIPT_REGISTRY, catalog)).toBe(1);
  });

  it('Future Fighter / 未来的斗士 (BG37_009) EoT discount persists to next turn and discounts only the next Battlecry minion', () => {
    const state = makeFreshMatch(8002);
    const human = state.players[0];
    human.board = [createMinionInstance(makeUid(state, 'ff'), catalog, 'BG37_009', false)];
    human.hand = [];
    human.gold = 10;

    // Advance turn so BG37_009 triggers onEndOfTurn
    endHumanRecruitAndRunCombats(state, catalog, M1_SCRIPT_REGISTRY);
    if (state.phase === 'COMBAT') finishCombatAndAdvanceTurn(state, catalog, M1_SCRIPT_REGISTRY);
    expect(Number(human.persistentData.nextBattlecryMinionCostDiscount ?? 0)).toBe(1);

    const bcDef = catalog.minions.find((m) => !!M1_SCRIPT_REGISTRY.minions[m.id]?.onBattlecry && (M1_SCRIPT_REGISTRY.minions[m.id]?.customBuyCost ?? 3) === 3)!;
    const nonBcDef = catalog.minions.find((m) => !M1_SCRIPT_REGISTRY.minions[m.id]?.onBattlecry && !m.mechanics.includes('BATTLECRY') && (M1_SCRIPT_REGISTRY.minions[m.id]?.customBuyCost ?? 3) === 3)!;
    const bcOffer = { uid: 'bc1', kind: 'MINION' as const, cardId: bcDef.id, cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'bcm'), catalog, bcDef.id, false) };
    const bcOffer2 = { uid: 'bc2', kind: 'MINION' as const, cardId: bcDef.id, cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'bcm2'), catalog, bcDef.id, false) };
    const nonBcOffer = { uid: 'nbc1', kind: 'MINION' as const, cardId: nonBcDef.id, cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'nbcm'), catalog, nonBcDef.id, false) };
    human.shop = [bcOffer, bcOffer2, nonBcOffer];
    human.gold = 20;

    expect(getOfferEffectiveCost(human, bcOffer, M1_SCRIPT_REGISTRY, catalog)).toBe(2);
    expect(getOfferEffectiveCost(human, nonBcOffer, M1_SCRIPT_REGISTRY, catalog)).toBe(3);

    // Buying non-Battlecry minion does NOT consume Battlecry discount
    expect(buyOffer(state, human, 'nbc1', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.gold).toBe(17);
    expect(getOfferEffectiveCost(human, bcOffer, M1_SCRIPT_REGISTRY, catalog)).toBe(2);

    // Buying Battlecry minion pays 2g and restores the remaining Battlecry offer to 3g
    expect(buyOffer(state, human, 'bc1', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.gold).toBe(15);
    expect(getOfferEffectiveCost(human, bcOffer2, M1_SCRIPT_REGISTRY, catalog)).toBe(3);
  });

  it('removes Rot Hide Gnoll (BG25_013) & Naga spells (BG32_815/BG35_922), adds BG28_303/BG33_888, and isolates associated tribes', () => {
    expect(catalog.minionById.BG25_013).toBeUndefined();
    expect(catalog.spellById.BG32_815).toBeUndefined();
    expect(catalog.spellById.BG35_922).toBeUndefined();
    expect(catalog.minionById.BG28_303).toBeDefined();
    expect(catalog.minionById.BG33_888).toBeDefined();

    // Pool without UNDEAD/QUILBOAR/MURLOC/MECHANICAL/ELEMENTAL/DRAGON/PIRATE -> all associated cards excluded
    const pBeast = initPools(catalog, ['BEAST', 'DEMON', 'ABERRATION', 'BEAST', 'DEMON']);
    expect(pBeast.minionPoolMax.BG28_303 ?? 0).toBe(0);
    expect(pBeast.minionPoolMax.BG33_888 ?? 0).toBe(0);
    expect(pBeast.minionPoolMax.BGS_012 ?? 0).toBe(0);
    expect(pBeast.spellPoolMax.BG32_337 ?? 0).toBe(0);
    expect(pBeast.spellPoolMax.BG33_817 ?? 0).toBe(0);
    expect(pBeast.spellPoolMax.BG34_444 ?? 0).toBe(0);
    expect(pBeast.spellPoolMax.BG34_889 ?? 0).toBe(0);
    expect(pBeast.spellPoolMax.BG34_990 ?? 0).toBe(0);

    // Pool with UNDEAD/QUILBOAR/MURLOC/MECHANICAL/DRAGON -> included
    const pFull = initPools(catalog, ['UNDEAD', 'QUILBOAR', 'MURLOC', 'MECHANICAL', 'DRAGON']);
    expect(pFull.minionPoolMax.BG28_303).toBeGreaterThan(0);
    expect(pFull.minionPoolMax.BG33_888).toBeGreaterThan(0);
    expect(pFull.minionPoolMax.BGS_012).toBeGreaterThan(0);
    expect(pFull.spellPoolMax.BG32_337).toBeGreaterThan(0);
    expect(pFull.spellPoolMax.BG33_817).toBeGreaterThan(0);
    expect(pFull.spellPoolMax.BG34_889).toBeGreaterThan(0);

    // Test BG28_303 (变装盗墓贼) and BG33_888 (护猪牧人) battlecries
    const state = makeFreshMatch(9001);
    const human = state.players[0];
    const undead = createMinionInstance(makeUid(state, 'ud'), catalog, 'BG28_300', false);
    human.board = [undead];
    human.hand = [];
    const grave = createMinionInstance(makeUid(state, 'gr'), catalog, 'BG28_303', false);
    human.hand.push({ uid: 'h_gr', kind: 'MINION', cardId: 'BG28_303', cost: 0, minion: grave });
    expect(playHandCard(state, human, 'h_gr', catalog, M1_SCRIPT_REGISTRY, { targetUid: undead.uid }).ok).toBe(true);
    expect(human.board.some((m) => m.uid === undead.uid)).toBe(false);
    expect(human.hand.some((h) => h.kind === 'MINION' && h.cardId === 'BG28_300')).toBe(true);

    const shep = createMinionInstance(makeUid(state, 'sh'), catalog, 'BG33_888', false);
    human.hand.push({ uid: 'h_sh', kind: 'MINION', cardId: 'BG33_888', cost: 0, minion: shep });
    expect(playHandCard(state, human, 'h_sh', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.hand.some((h) => h.kind === 'SPELL' && h.cardId === 'BG20_GEM_DivineShield')).toBe(true);
  });

  it('Tidecaller / 萨满招潮者 (BG36_704) triggers once for friendly Murloc spells & Blood Gems, NOT for shop Murlocs', () => {
    const state = makeFreshMatch(9002);
    const human = state.players[0];
    const shaman = createMinionInstance(makeUid(state, 'sm'), catalog, 'BG36_704', false);
    const shopMurloc = createMinionInstance(makeUid(state, 'shm'), catalog, 'BG31_149', false);
    human.board = [shaman];
    human.shop = [{ uid: 'off_m', kind: 'MINION', cardId: 'BG31_149', cost: 3, frozen: false, minion: shopMurloc }];
    human.hand = [];

    const baseAtk = computeEffectiveStats(shaman, human, human.board, false, catalog).attack;
    // Casting Banana on shop Murloc must NOT trigger BG36_704
    human.hand.push({ uid: 'h_ban', kind: 'SPELL', cardId: 'BG28_897', cost: 0 });
    expect(playHandCard(state, human, 'h_ban', catalog, M1_SCRIPT_REGISTRY, { targetUid: shopMurloc.uid }).ok).toBe(true);
    expect(computeEffectiveStats(shaman, human, human.board, false, catalog).attack).toBe(baseAtk);

    // Casting Blood Gem from hand on friendly Murloc triggers BG36_704 EXACTLY ONCE (+1 gem + +3/+4 shaman)
    human.hand.push({ uid: 'h_gem', kind: 'SPELL', cardId: 'BG20_GEM', cost: 0 });
    expect(playHandCard(state, human, 'h_gem', catalog, M1_SCRIPT_REGISTRY, { targetUid: shaman.uid }).ok).toBe(true);
    expect(computeEffectiveStats(shaman, human, human.board, false, catalog).attack).toBe(baseAtk + 1 + 3);
  });

  it('Q2 scaling cards grow by their base stat step (Fireforged +2/+2, Nether +2/+1, Recruit +6/+6, Torturer +3 atk)', () => {
    const state = makeFreshMatch(9003);
    const human = state.players[0];
    human.hand = [];
    const evoker = createMinionInstance(makeUid(state, 'ev'), catalog, 'BG32_822', false);
    const nether = createMinionInstance(makeUid(state, 'ne'), catalog, 'BG24_003', false);
    const tort = createMinionInstance(makeUid(state, 'to'), catalog, 'BG37_049', false);
    human.board = [evoker, nether, tort];

    // Cast 1 Tavern Spell -> Fireforged extra +2 (effective 4/4)
    human.hand.push({ uid: 'h_coin', kind: 'SPELL', cardId: 'BG28_810', cost: 0 });
    expect(playHandCard(state, human, 'h_coin', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(Number(evoker.customData.fireforgedExtra)).toBe(2);
    expect(getDynamicMinionText(evoker, human, catalog, '')).toContain('+4/+4');

    // EoT -> Nether Drake extra +2/+1 (effective 4/2)
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(Number(nether.customData.netherExtraAtk)).toBe(2);
    expect(Number(nether.customData.netherExtraHp)).toBe(1);
    expect(getDynamicMinionText(nether, human, catalog, '')).toContain('+4/+2');

    // Recruit (BG37_864) with 1 spell cast -> +12/+12 to hand minion
    const targetHand = createMinionInstance(makeUid(state, 'th'), catalog, 'BG31_149', false);
    const thAtk = targetHand.baseAttack;
    human.hand.push({ uid: 'h_t', kind: 'MINION', cardId: 'BG31_149', cost: 0, minion: targetHand });
    const rec = createMinionInstance(makeUid(state, 'rec'), catalog, 'BG37_864', false);
    human.hand.push({ uid: 'h_rec', kind: 'MINION', cardId: 'BG37_864', cost: 0, minion: rec });
    expect(playHandCard(state, human, 'h_rec', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(computeEffectiveStats(targetHand, human, human.board, false, catalog).attack).toBe(thAtk + 12);

    // Foul Torturer (BG37_049) after 1 discard -> summons Aberration with +6 atk
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    human.hand.push({ uid: 'h_disc', kind: 'SPELL', cardId: 'BG28_810', cost: 0 });
    ctx.discardHandCard(human, 'h_disc', false);
    const summonedAb = ctx.summonMinionInRecruit(human, 'BGFYM_002t', false)!;
    expect(computeEffectiveStats(summonedAb, human, human.board, false, catalog).attack).toBe(1 + 6);
  });

  it('Gem Confiscation / 查抄宝石 (BG28_698) recalculates stolen Blood Gems at CURRENT gem stats without stealing keywords', () => {
    const state = makeFreshMatch(9004);
    const human = state.players[0];
    const left = createMinionInstance(makeUid(state, 'l'), catalog, 'BG20_100', false);
    const mid = createMinionInstance(makeUid(state, 'mid'), catalog, 'BG20_100', false);
    human.board = [left, mid];
    human.hand = [];

    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    // Apply 2 Blood Gems when gems are 1/1 (one grants Divine Shield)
    ctx.applyBloodGem(human, left, 1, { keyword: 'DIVINE_SHIELD', sourceName: '鲜血宝石（圣盾）' });
    ctx.applyBloodGem(human, left, 1, { sourceName: '鲜血宝石' });
    expect(Number(left.customData.bloodGemsApplied)).toBe(2);

    // Now grow Blood Gems to 5/5 (+4/+4 bonus)
    human.persistentData.bloodGemBonusAtk = 4;
    human.persistentData.bloodGemBonusHp = 4;
    const midAtkBefore = computeEffectiveStats(mid, human, human.board, false, catalog).attack;
    const midHpBefore = computeEffectiveStats(mid, human, human.board, false, catalog).maxHealth;

    human.hand.push({ uid: 'h_conf', kind: 'SPELL', cardId: 'BG28_698', cost: 0 });
    expect(playHandCard(state, human, 'h_conf', catalog, M1_SCRIPT_REGISTRY, { targetUid: mid.uid }).ok).toBe(true);

    // 2 stolen × 5/5 + 3 fresh × 5/5 = +25/+25!
    expect(computeEffectiveStats(mid, human, human.board, false, catalog).attack).toBe(midAtkBefore + 25);
    expect(computeEffectiveStats(mid, human, human.board, false, catalog).maxHealth).toBe(midHpBefore + 25);
    // Keywords are NOT stolen onto mid
    expect(computeEffectiveStats(mid, human, human.board, false, catalog).keywords).not.toContain('DIVINE_SHIELD');
    expect(Number(left.customData.bloodGemsApplied)).toBe(0);
    expect(Number(mid.customData.bloodGemsApplied)).toBe(5);
  });

  it('Young Murk-Eye (BG22_403) triggers BOTH neighbors at normal, and Dragon Storm (BG37_311) attaches per Dragon & triggers via Efficient Engineer (BG31_301)', () => {
    const state = makeFreshMatch(9005);
    const human = state.players[0];
    const leftBC = createMinionInstance(makeUid(state, 'lbc'), catalog, 'BG36_110', false); // 欢悦: 神明 +2/+1
    const murk = createMinionInstance(makeUid(state, 'me'), catalog, 'BG22_403', false);
    const rightBC = createMinionInstance(makeUid(state, 'rbc'), catalog, 'BG36_110', false);
    human.persistentData.oldGodId = 'BGFYM_000';
    human.persistentData.oldGodAtk = 1;
    human.persistentData.oldGodHp = 1;
    human.board = [leftBC, murk, rightBC];

    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    // Normal Murk-Eye triggers BOTH neighbors -> +4/+2
    expect(Number(human.persistentData.oldGodAtk)).toBe(5);
    expect(Number(human.persistentData.oldGodHp)).toBe(3);

    // Dragon Storm attaches onto current Dragons only and triggers via Efficient Engineer
    const d1 = createMinionInstance(makeUid(state, 'd1'), catalog, 'BG21_015', false);
    const eng = createMinionInstance(makeUid(state, 'eng'), catalog, 'BG31_301', false);
    human.board = [d1, eng];
    human.hand = [{ uid: 'h_ds', kind: 'SPELL', cardId: 'BG37_311', cost: 0 }];
    expect(playHandCard(state, human, 'h_ds', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(Number(d1.customData.dragonStormStacks)).toBe(1);
    const d1AtkBefore = computeEffectiveStats(d1, human, human.board, false, catalog).attack;
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
    ctx.triggerMinionEndOfTurn(human, d1);
    expect(computeEffectiveStats(d1, human, human.board, false, catalog).attack).toBe(d1AtkBefore + 2);
  });

  it('Tichondrius (BG26_523) triple inherits extra scaling via Scheme A (goldenBase + sum(extra)), and direct gilding preserves extra', () => {
    const state = makeFreshMatch(9101);
    const human = state.players[0];
    human.hand = [];
    human.board = [];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // Copy A (+6/+6 -> extra 4), Copy B (+4/+4 -> extra 2), Copy C (+2/+2 -> extra 0)
    const tA = createMinionInstance(makeUid(state, 'ta'), catalog, 'BG26_523', false, { customData: { tichExtra: 4 } });
    const tB = createMinionInstance(makeUid(state, 'tb'), catalog, 'BG26_523', false, { customData: { tichExtra: 2 } });
    const tC = createMinionInstance(makeUid(state, 'tc'), catalog, 'BG26_523', false);
    human.board.push(tA, tB, tC);

    expect(ctx.checkAndResolveTriple(human, 'BG26_523')).toBe(true);
    const goldCard = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG26_523')!.minion!;
    expect(goldCard.isGolden).toBe(true);
    // extra = 4 + 2 + 0 = 6 -> golden effective = 4 + 6 = +10/+10!
    expect(Number(goldCard.customData.tichExtra)).toBe(6);
    expect(getDynamicMinionText(goldCard, human, catalog, '')).toContain('+10/+10');

    // Play golden Tichondrius -> EoT grows by golden base (+4/+4) -> +14/+14!
    human.board = [goldCard];
    human.hand = [];
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(Number(goldCard.customData.tichExtra)).toBe(10);
    expect(getDynamicMinionText(goldCard, human, catalog, '')).toContain('+14/+14');

    // Direct gilding (Reno / Eye of Earth Mother) on a +6/+6 normal (extra 4) -> golden +8/+8 -> EoT +12/+12
    const single = createMinionInstance(makeUid(state, 'ts'), catalog, 'BG26_523', false, { customData: { tichExtra: 4 } });
    single.isGolden = true;
    human.board = [single];
    expect(getDynamicMinionText(single, human, catalog, '')).toContain('+8/+8');
    runEndOfTurnEffects(state, human, catalog, M1_SCRIPT_REGISTRY);
    expect(getDynamicMinionText(single, human, catalog, '')).toContain('+12/+12');
  });

  it('triple merges all 5 other self-scaling minions (*Extra sum) and keeps golden step', () => {
    const cases: Array<{ id: string; extraKey: string; extraVals: [number, number, number]; expectMergedExtra: number; expectText: string }> = [
      { id: 'BG32_822', extraKey: 'fireforgedExtra', extraVals: [4, 2, 0], expectMergedExtra: 6, expectText: '+10/+10' },
      { id: 'BG24_003', extraKey: 'netherExtraAtk', extraVals: [4, 2, 0], expectMergedExtra: 6, expectText: '+10/+2' },
      { id: 'BG37_019', extraKey: 'hammerExtra', extraVals: [2, 1, 0], expectMergedExtra: 3, expectText: '+5/+5' },
      { id: 'BG37_318', extraKey: 'musicianExtraAtk', extraVals: [8, 4, 0], expectMergedExtra: 12, expectText: '+20/+6' },
      { id: 'BGFYM_005', extraKey: 'prophetExtra', extraVals: [2, 1, 0], expectMergedExtra: 3, expectText: '+5/+5' },
    ];
    for (const c of cases) {
      const state = makeFreshMatch(9102);
      const human = state.players[0];
      human.board = c.extraVals.map((v, i) =>
        createMinionInstance(makeUid(state, `m${i}`), catalog, c.id, false, { customData: { [c.extraKey]: v } }),
      );
      human.hand = [];
      const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);
      expect(ctx.checkAndResolveTriple(human, c.id)).toBe(true);
      const gold = human.hand.find((h) => h.kind === 'MINION' && h.cardId === c.id)!.minion!;
      expect(Number(gold.customData[c.extraKey])).toBe(c.expectMergedExtra);
      expect(getDynamicMinionText(gold, human, catalog, '')).toContain(c.expectText);
    }
  });

  it('triple sums external stacks and keeps max progress for Scout/Rogers/Missions (incomplete wins for double reward)', () => {
    const state = makeFreshMatch(9103);
    const human = state.players[0];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // External stacks: echoingRoarStacks, dragonStormStacks, bloodGemsApplied
    human.board = [
      createMinionInstance(makeUid(state, 'e1'), catalog, 'BG21_015', false, { customData: { echoingRoarStacks: 2, dragonStormStacks: 1, bloodGemsApplied: 3 } }),
      createMinionInstance(makeUid(state, 'e2'), catalog, 'BG21_015', false, { customData: { echoingRoarStacks: 1, dragonStormStacks: 2, bloodGemsApplied: 2 } }),
      createMinionInstance(makeUid(state, 'e3'), catalog, 'BG21_015', false),
    ];
    human.hand = [];
    ctx.checkAndResolveTriple(human, 'BG21_015');
    const gDragon = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG21_015')!.minion!;
    expect(Number(gDragon.customData.echoingRoarStacks)).toBe(3);
    expect(Number(gDragon.customData.dragonStormStacks)).toBe(3);
    expect(Number(gDragon.customData.bloodGemsApplied)).toBe(5);

    // Patient Scout: max scoutTier = 5, selling golden queues 2 discovers of tier 5!
    human.board = [
      createMinionInstance(makeUid(state, 's1'), catalog, 'BG24_715', false, { customData: { scoutTier: 5 } }),
      createMinionInstance(makeUid(state, 's2'), catalog, 'BG24_715', false, { customData: { scoutTier: 2 } }),
      createMinionInstance(makeUid(state, 's3'), catalog, 'BG24_715', false),
    ];
    human.hand = [];
    ctx.checkAndResolveTriple(human, 'BG24_715');
    const gScout = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG24_715')!.minion!;
    expect(Number(gScout.customData.scoutTier)).toBe(5);
    human.board = [gScout];
    human.pendingChoices = [];
    sellMinion(state, human, gScout.uid, catalog, M1_SCRIPT_REGISTRY);
    expect(human.pendingChoices.length).toBe(2);
    expect(human.pendingChoices.every((ch) => ch.options.every((o) => o.techLevel === 5))).toBe(true);

    // Admiral Rogers: max goldSpent = 8
    human.board = [
      createMinionInstance(makeUid(state, 'r1'), catalog, 'BG33_823', false, { customData: { goldSpent: 8 } }),
      createMinionInstance(makeUid(state, 'r2'), catalog, 'BG33_823', false, { customData: { goldSpent: 3 } }),
      createMinionInstance(makeUid(state, 'r3'), catalog, 'BG33_823', false),
    ];
    human.hand = [];
    ctx.checkAndResolveTriple(human, 'BG33_823');
    const gRogers = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG33_823')!.minion!;
    expect(Number(gRogers.customData.goldSpent)).toBe(8);

    // Mission (着魔的工匠 BG37_001): 1 completed + 1 at 4/5 + 1 at 1/5 -> golden incomplete at 4/5, finishes -> 2 discovers!
    const m1 = createMinionInstance(makeUid(state, 'm1'), catalog, 'BG37_001', false);
    m1.missionCompleted = true;
    m1.missionProgress = 5;
    const m2 = createMinionInstance(makeUid(state, 'm2'), catalog, 'BG37_001', false);
    m2.missionProgress = 4;
    const m3 = createMinionInstance(makeUid(state, 'm3'), catalog, 'BG37_001', false);
    m3.missionProgress = 1;
    human.board = [m1, m2, m3];
    human.hand = [];
    ctx.checkAndResolveTriple(human, 'BG37_001');
    const gArt = human.hand.find((h) => h.kind === 'MINION' && h.cardId === 'BG37_001')!.minion!;
    expect(gArt.missionCompleted).toBe(false);
    expect(gArt.missionProgress).toBe(4);
    human.board = [gArt];
    human.pendingChoices = [];
    ctx.checkMissions(human, 'BUY_MINION', 1);
    expect(gArt.missionCompleted).toBe(true);
    expect(human.pendingChoices.length).toBe(2);
  });

  it('golden doubled effects work for Seductive Conjurer (BG36_354), Faceless Necromancer (BG37_512), and Primalfin Lookout (BGS_020)', () => {
    const state = makeFreshMatch(9104);
    const human = state.players[0];
    const ctx = buildRecruitContext(state, human, catalog, M1_SCRIPT_REGISTRY);

    // Golden 迷诱咒术师 steals top 2 highest-attack shop minions
    const conj = createMinionInstance(makeUid(state, 'cj'), catalog, 'BG36_354', true);
    human.board = [conj];
    human.hand = [];
    human.shop = [
      { uid: 'sh1', kind: 'MINION', cardId: 'BG28_300', cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'sm1'), catalog, 'BG28_300', false, { baseAttack: 2 }) },
      { uid: 'sh2', kind: 'MINION', cardId: 'BG28_300', cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'sm2'), catalog, 'BG28_300', false, { baseAttack: 10 }) },
      { uid: 'sh3', kind: 'MINION', cardId: 'BG28_300', cost: 3, frozen: false, minion: createMinionInstance(makeUid(state, 'sm3'), catalog, 'BG28_300', false, { baseAttack: 8 }) },
    ];
    M1_SCRIPT_REGISTRY.minions.BG36_354.onActivate!(ctx, conj);
    expect(human.shop.length).toBe(1);
    expect(human.shop[0].uid).toBe('sh1');
    expect(human.hand.length).toBe(2);

    // Golden 蛮鱼斥候 queues 2 Murloc discovers
    const otherM = createMinionInstance(makeUid(state, 'om'), catalog, 'BG31_149', false);
    const scoutG = createMinionInstance(makeUid(state, 'sg'), catalog, 'BGS_020', true);
    human.board = [otherM, scoutG];
    human.tavernTier = 5;
    human.pendingChoices = [];
    M1_SCRIPT_REGISTRY.minions.BGS_020.onBattlecry!(ctx, scoutG);
    expect(human.pendingChoices.length).toBe(2);

    // Golden 无面通灵师 grants Reborn to leftmost 2 Aberrations
    const ab1 = createMinionInstance(makeUid(state, 'ab1'), catalog, 'BG36_110', false);
    const ab2 = createMinionInstance(makeUid(state, 'ab2'), catalog, 'BG36_110', false);
    const ab3 = createMinionInstance(makeUid(state, 'ab3'), catalog, 'BG36_110', false);
    const necG = createMinionInstance(makeUid(state, 'ng'), catalog, 'BG37_512', true);
    human.board = [ab1, ab2, ab3, necG];
    human.hand = [{ uid: 'hd_ab', kind: 'SPELL', cardId: 'BG28_810', cost: 0 }];
    human.pendingChoices = [];
    M1_SCRIPT_REGISTRY.minions.BG37_512.onActivate!(ctx, necG);
    expect(human.pendingChoices.length).toBe(1);
    resolvePendingChoice(state, human, human.pendingChoices[0].options[0].id, catalog, M1_SCRIPT_REGISTRY);
    expect(computeEffectiveStats(ab1, human, human.board, false, catalog).keywords).toContain('REBORN');
    expect(computeEffectiveStats(ab2, human, human.board, false, catalog).keywords).toContain('REBORN');
    expect(computeEffectiveStats(ab3, human, human.board, false, catalog).keywords).not.toContain('REBORN');
  });

  it('Max-Cap mode supports preselected Old God, INITIAL/REFRESH custom shop with strict rule checks, and full-pool Discover conserving pools', () => {
    const tribes = ['BEAST', 'DEMON', 'ELEMENTAL', 'PIRATE', 'ABERRATION'];
    const state = createMatch(
      {
        seed: 9901,
        heroSelectMode: 'any',
        preselectedHeroId: catalog.heroes[0].id,
        preselectedOldGodId: 'BGFYM_009', // 恩佐斯
        aiDifficulty: 'standard',
        trainingMode: true,
        turnTimerSeconds: null,
        activeTribes: tribes,
        maxCapMode: true,
        keepSeedOnUndo: true,
      },
      catalog,
      M1_SCRIPT_REGISTRY,
    );
    selectHumanHero(state, catalog.heroes[0].id, catalog, M1_SCRIPT_REGISTRY);
    const human = state.players[0];
    expect(human.persistentData.oldGodId).toBe('BGFYM_009');

    const sumMinionPool = () => Object.values(state.minionPool).reduce((a, b) => a + b, 0);
    const sumSpellPool = () => Object.values(state.spellPool).reduce((a, b) => a + b, 0);
    const totalPoolMinionsBefore = sumMinionPool() + human.shop.filter((o) => o.kind === 'MINION').length;
    const totalPoolSpellsBefore = sumSpellPool() + human.shop.filter((o) => o.kind === 'SPELL').length;

    // Rule guard: reject higher-tier minion (Tier 5 at Tier 1)
    expect(applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, { mode: 'INITIAL', minionIds: ['BG33_825'] }).ok).toBe(false);
    // Rule guard: reject excluded-tribe minion (MURLOC BG31_149)
    expect(applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, { mode: 'INITIAL', minionIds: ['BG31_149'] }).ok).toBe(false);
    // Rule guard: reject exceeding Tier 1 minion slot count (max 3)
    expect(applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, { mode: 'INITIAL', minionIds: ['BG36_110', 'BG36_110', 'BG36_110', 'BG36_110'] }).ok).toBe(false);

    // Valid INITIAL pick: 2 minions + 1 spell -> 3rd minion auto-filled randomly, free!
    const goldBefore = human.gold;
    const initRes = applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, {
      mode: 'INITIAL',
      minionIds: ['BG36_110', 'BG36_098'],
      spellId: 'BG28_810',
    });
    expect(initRes.ok).toBe(true);
    expect(human.gold).toBe(goldBefore);
    expect(human.shop.filter((o) => o.kind === 'MINION').length).toBe(3);
    expect(human.shop.some((o) => o.cardId === 'BG36_110')).toBe(true);
    expect(human.shop.some((o) => o.cardId === 'BG36_098')).toBe(true);
    expect(human.shop.some((o) => o.cardId === 'BG28_810')).toBe(true);
    expect(sumMinionPool() + human.shop.filter((o) => o.kind === 'MINION').length).toBe(totalPoolMinionsBefore);
    expect(sumSpellPool() + human.shop.filter((o) => o.kind === 'SPELL').length).toBe(totalPoolSpellsBefore);

    // Cannot reuse INITIAL in the same turn
    expect(applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, { mode: 'INITIAL', minionIds: ['BG36_110'] }).ok).toBe(false);

    // REFRESH custom shop deducts normal refresh cost (1g) and conserves pools
    human.gold = 5;
    const refRes = applyCustomShop(state, human, catalog, M1_SCRIPT_REGISTRY, {
      mode: 'REFRESH',
      minionIds: ['BGS_004'],
      spellId: 'BG28_897',
    });
    expect(refRes.ok).toBe(true);
    expect(human.gold).toBe(4);
    expect(human.turnCounters.refreshes).toBe(1);
    expect(human.shop.some((o) => o.cardId === 'BGS_004')).toBe(true);
    expect(human.shop.some((o) => o.cardId === 'BG28_897')).toBe(true);
    expect(sumMinionPool() + human.shop.filter((o) => o.kind === 'MINION').length).toBe(totalPoolMinionsBefore);
    expect(sumSpellPool() + human.shop.filter((o) => o.kind === 'SPELL').length).toBe(totalPoolSpellsBefore);

    // Buying a card marks shopBoughtThisTurn
    expect(buyOffer(state, human, human.shop[0].uid, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    expect(human.turnCounters.shopBoughtThisTurn).toBe(true);

    // Full-pool Discover via TRIPLE_REWARD: exact pool conservation when choosing outside original 3
    human.tavernTier = 4;
    human.hand.push({ uid: 'h_tr', kind: 'TRIPLE_REWARD', cardId: 'TRIPLE_REWARD', cost: 0, discoverTier: 5 });
    const poolBeforeDisc = sumMinionPool();
    expect(playHandCard(state, human, 'h_tr', catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    const ch = human.pendingChoices[0];
    expect(ch.allEligibleOptions && ch.allEligibleOptions.length).toBeGreaterThan(3);
    const drawnIds = new Set(ch.options.map((o) => o.cardId));
    const outsideOpt = ch.allEligibleOptions!.find((o) => !drawnIds.has(o.cardId))!;
    expect(outsideOpt).toBeDefined();
    expect(sumMinionPool()).toBe(poolBeforeDisc - 3);
    expect(resolvePendingChoice(state, human, outsideOpt.id, catalog, M1_SCRIPT_REGISTRY).ok).toBe(true);
    // All 3 drawn returned, 1 outsideOpt taken -> net -1!
    expect(sumMinionPool()).toBe(poolBeforeDisc - 1);
    expect(human.hand.some((h) => h.kind === 'MINION' && h.cardId === outsideOpt.cardId)).toBe(true);
  });
});
