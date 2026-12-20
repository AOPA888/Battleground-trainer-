import { MAX_BOARD_SIZE, MAX_HAND_SIZE } from './constants';
import { createMinionInstance } from './enchantments';
import { takeSpecificMinionFromPool } from './pool';
import { makeUid } from './recruit';
import type { ActionResult, ActiveCatalog, GameState, PlayerState, SavedSnapshot } from './types';

export function sandboxSetPlayerStats(
  state: GameState,
  playerId: string,
  updates: { gold?: number; maxGold?: number; health?: number; armor?: number; tavernTier?: number },
): ActionResult {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return { ok: false, error: '未找到玩家' };
  if (updates.gold !== undefined) p.gold = Math.max(0, Math.min(99, Math.floor(updates.gold)));
  if (updates.maxGold !== undefined) p.maxGold = Math.max(1, Math.min(99, Math.floor(updates.maxGold)));
  if (updates.health !== undefined) p.health = Math.max(1, Math.min(99, Math.floor(updates.health)));
  if (updates.armor !== undefined) p.armor = Math.max(0, Math.min(99, Math.floor(updates.armor)));
  if (updates.tavernTier !== undefined) p.tavernTier = Math.max(1, Math.min(6, Math.floor(updates.tavernTier)));
  return { ok: true };
}

export function sandboxSpawnMinion(
  state: GameState,
  playerId: string,
  cardId: string,
  destination: 'hand' | 'board' | 'shop',
  isGolden: boolean,
  catalog: ActiveCatalog,
): ActionResult {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return { ok: false, error: '未找到玩家' };
  if (!catalog.minionById[cardId] && !catalog.tokenById[cardId]) {
    return { ok: false, error: '未知随从ID' };
  }

  // Respect pool count only gently (take if available, still allow sandbox creation if empty)
  takeSpecificMinionFromPool(state.minionPool, cardId, isGolden ? 3 : 1);
  const m = createMinionInstance(makeUid(state, 'sb'), catalog, cardId, isGolden);

  if (destination === 'hand') {
    if (p.hand.length >= MAX_HAND_SIZE) return { ok: false, error: '手牌已满' };
    p.hand.push({ uid: makeUid(state, 'sbh'), kind: 'MINION', cardId, cost: 0, minion: m });
  } else if (destination === 'board') {
    if (p.board.length >= MAX_BOARD_SIZE) return { ok: false, error: '场面已满' };
    p.board.push(m);
  } else {
    p.shop.push({ uid: makeUid(state, 'sbs'), kind: 'MINION', cardId, cost: 3, frozen: false, minion: m });
  }
  return { ok: true };
}

export function sandboxSpawnSpell(
  state: GameState,
  playerId: string,
  cardId: string,
  destination: 'hand' | 'shop',
  catalog: ActiveCatalog,
): ActionResult {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return { ok: false, error: '未找到玩家' };
  const def = catalog.spellById[cardId] ?? catalog.tokenById[cardId];
  if (!def) return { ok: false, error: '未知法术ID' };

  if (destination === 'hand') {
    if (p.hand.length >= MAX_HAND_SIZE) return { ok: false, error: '手牌已满' };
    p.hand.push({
      uid: makeUid(state, 'sbhs'),
      kind: 'SPELL',
      cardId,
      cost: 0,
      nameOverride: def.name,
      textOverride: def.text,
    });
  } else {
    p.shop.push({
      uid: makeUid(state, 'sbos'),
      kind: 'SPELL',
      cardId,
      cost: def.cost ?? 1,
      frozen: false,
    });
  }
  return { ok: true };
}

export function sandboxRemoveOpponentMinion(state: GameState, opponentId: string, minionUid: string): ActionResult {
  const p = state.players.find((x) => x.id === opponentId);
  if (!p) return { ok: false, error: '未找到对手' };
  p.board = p.board.filter((m) => m.uid !== minionUid);
  return { ok: true };
}

export function sandboxClearBoard(state: GameState, playerId: string): ActionResult {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return { ok: false, error: '未找到玩家' };
  p.board = [];
  return { ok: true };
}

export function exportSnapshotJson(snapshot: SavedSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

export function parseSnapshotJson(jsonText: string): { ok: true; snapshot: SavedSnapshot } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as Partial<SavedSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !parsed.state || typeof parsed.state !== 'object') {
      return { ok: false, error: '无效的快照 JSON 格式' };
    }
    const st = parsed.state as Partial<GameState>;
    if (!Array.isArray(st.players) || st.players.length !== 8 || !st.minionPool) {
      return { ok: false, error: '快照缺少完整的8人对局状态' };
    }
    return {
      ok: true,
      snapshot: {
        id: typeof parsed.id === 'string' ? parsed.id : `imp_${Date.now()}`,
        name: typeof parsed.name === 'string' ? parsed.name : '导入的残局',
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
        turn: typeof st.turn === 'number' ? st.turn : 1,
        heroId: typeof parsed.heroId === 'string' ? parsed.heroId : '',
        heroName: typeof parsed.heroName === 'string' ? parsed.heroName : '未知英雄',
        state: parsed.state as GameState,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'JSON 解析失败' };
  }
}

export function deepCloneState(state: GameState): GameState {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state)) as GameState;
}

export function restoreHumanBoardAndEconomy(_player: PlayerState): void {
  // Placeholder helper for future scenario presets
}
