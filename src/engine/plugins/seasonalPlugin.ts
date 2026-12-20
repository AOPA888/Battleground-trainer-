import type { ActiveCatalog, GameState } from '../types';

/**
 * Plugin interface for seasonal mechanics (e.g. Season 15 Timewarped Tavern on Turns 6 & 9,
 * Trinkets, Anomalies, Quests, Buddies).
 * Milestone 1 ships with a clean no-op plugin so Milestone 2 can slot in Timewarped Tavern cleanly.
 */
export interface SeasonalMechanicPlugin {
  id: string;
  nameZh: string;
  onMatchInit?(state: GameState, catalog: ActiveCatalog): void;
  onRecruitTurnStart?(state: GameState, catalog: ActiveCatalog): void;
  onRecruitTurnEnd?(state: GameState, catalog: ActiveCatalog): void;
}

export const NOOP_SEASONAL_PLUGIN: SeasonalMechanicPlugin = {
  id: 'core-m1',
  nameZh: '核心常驻规则（第1阶段）',
};
