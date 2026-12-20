import React, { useMemo, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { createMinionInstance } from '../engine/enchantments';
import { isTimewarpedCardLegalForLobby } from '../engine/timewarped';
import type { ActiveCatalog, GameState, PlayerState, TimewarpedCardDef } from '../engine/types';
import { HearthstoneCard } from './HearthstoneCard';

interface TimewarpModalProps {
  state: GameState;
  human: PlayerState;
  catalog: ActiveCatalog;
  onBuyOffer: (offerUid: string) => void;
  onBuyFullPool: (cardId: string) => void;
  onClose: () => void;
}

export const TimewarpModal: React.FC<TimewarpModalProps> = ({
  state,
  human,
  catalog,
  onBuyOffer,
  onBuyFullPool,
  onClose,
}) => {
  const session = human.timewarpSession;
  const [minimized, setMinimized] = useState(false);
  const [fullPoolOpen, setFullPoolOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'MINION' | 'SPELL' | 'HERO_POWER_SPELL'>('ALL');
  const [costFilter, setCostFilter] = useState<number>(0);

  const isMaxCap = Boolean(state.config.maxCapMode);
  const isMinor = session?.tier === 'MINOR';

  const fullPoolCards = useMemo<TimewarpedCardDef[]>(() => {
    if (!session || !isMaxCap) return [];
    const base = isMinor ? catalog.timewarpedMinor : catalog.timewarpedMajor;
    const q = search.trim().toLowerCase();
    const currentHpId = catalog.heroById[human.heroId]?.heroPowerId;
    return base
      .filter((c) => isTimewarpedCardLegalForLobby(c, state.activeTribes, Boolean(human.secondHeroPowerId), currentHpId))
      .filter((c) => kindFilter === 'ALL' || c.kind === kindFilter)
      .filter((c) => costFilter === 0 || c.cost === costFilter)
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.text.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
      .sort((a, b) => a.cost - b.cost || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'zh-CN'));
  }, [session, isMaxCap, isMinor, catalog, state.activeTribes, human.heroId, human.secondHeroPowerId, search, kindFilter, costFilter]);

  if (!session) return null;

  const title = isMinor ? '⏳ 小型时空扭曲酒馆（第6回合）' : '⏳ 大型时空扭曲酒馆（第9回合）';

  if (minimized) {
    return (
      <div className="tw-minimized-bar">
        <span className="tw-minimized-title">{title}</span>
        <span className="tw-chronum-pill">
          ⏳ {session.chronum} / {session.maxChronum}
        </span>
        <button className="btn-sm btn-primary" onClick={() => setMinimized(false)}>
          回到时空酒馆
        </button>
        <button className="btn-sm" onClick={onClose}>
          离开
        </button>
      </div>
    );
  }

  return (
    <div className="tw-overlay">
      <div className="tw-panel">
        <div className="tw-header">
          <div className="tw-title-group">
            <h2 className="tw-title">{title}</h2>
            <div className="tw-subtitle">
              {session.favoredTribes.length > 0
                ? `偏爱种族（${isMinor ? '≥2' : '≥3'} 个在场）：${session.favoredTribes.map((t) => TRIBE_LABELS_ZH[t] ?? t).join(' / ')}`
                : `本局种族：${state.activeTribes.map((t) => TRIBE_LABELS_ZH[t] ?? t).join(' / ')}`}
            </div>
          </div>
          <div className="tw-header-actions">
            <div className="tw-chronum-pill lg" title="剩余时光标记">
              ⏳ 时光标记：{session.chronum} / {session.maxChronum}
            </div>
            {isMaxCap && (
              <button
                className={`btn-sm ${fullPoolOpen ? 'btn-primary' : 'tw-maxcap-btn'}`}
                onClick={() => setFullPoolOpen((v) => !v)}
              >
                {fullPoolOpen ? '返回随机 5 格' : '✨ 全池自选（按时光标记花费）'}
              </button>
            )}
            <button className="btn-sm" onClick={() => setMinimized(true)}>
              👀 偷看场面
            </button>
            <button className="btn-sm btn-danger" onClick={onClose}>
              离开时空酒馆
            </button>
          </div>
        </div>

        {!fullPoolOpen ? (
          <div className="tw-offers-grid">
            {session.offers.map((offer) => {
              const def = catalog.timewarpedById[offer.cardId];
              if (!def) return null;
              const canBuy = !offer.purchased && session.chronum >= offer.cost;
              const kindLabel =
                def.kind === 'HERO_POWER_SPELL'
                  ? '第二英雄技能'
                  : def.kind === 'SPELL'
                    ? '时空法术'
                    : '时空随从';
              return (
                <div
                  key={offer.uid}
                  className={`tw-offer-slot ${offer.purchased ? 'is-purchased' : ''} ${def.kind === 'HERO_POWER_SPELL' ? 'is-hp-spell' : ''}`}
                >
                  <div className="tw-offer-tag">{kindLabel}</div>
                  <HearthstoneCard
                    kind={def.kind === 'MINION' ? 'MINION' : 'SPELL'}
                    cardId={def.kind === 'HERO_POWER_SPELL' && def.secondHeroPowerId ? def.secondHeroPowerId : def.id}
                    catalog={catalog}
                    minion={def.kind === 'MINION' ? createMinionInstance(`tw_prev_${def.id}`, catalog, def.id, false) : undefined}
                    player={human}
                    size="discover"
                    nameOverride={def.name}
                    textOverride={def.kind === 'HERO_POWER_SPELL' ? def.text : undefined}
                    playable={canBuy}
                  />
                  <div className="tw-offer-footer">
                    <span className="tw-cost-badge">⏳ {offer.cost}</span>
                    <button
                      className="btn-sm btn-primary tw-buy-btn"
                      disabled={!canBuy}
                      onClick={() => onBuyOffer(offer.uid)}
                    >
                      {offer.purchased ? '已购买' : session.chronum < offer.cost ? '标记不足' : '兑换'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="tw-fullpool-wrap">
            <div className="tw-fullpool-filters">
              <input
                type="text"
                placeholder="搜索时空卡牌名称 / 效果 / ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="tw-search-input"
              />
              {([
                ['ALL', '全部'],
                ['MINION', '随从'],
                ['SPELL', '法术'],
                ...(isMinor ? [['HERO_POWER_SPELL', '英雄技能']] : []),
              ] as Array<[typeof kindFilter, string]>).map(([k, lbl]) => (
                <button
                  key={k}
                  className={`btn-sm ${kindFilter === k ? 'btn-primary' : ''}`}
                  onClick={() => setKindFilter(k)}
                >
                  {lbl}
                </button>
              ))}
              {([0, 1, 2, 3] as const).map((c) => (
                <button
                  key={c}
                  className={`btn-sm ${costFilter === c ? 'btn-primary' : ''}`}
                  onClick={() => setCostFilter(c)}
                >
                  {c === 0 ? '全部费用' : `⏳${c}`}
                </button>
              ))}
              <span className="tw-fullpool-count">共 {fullPoolCards.length} 张合法卡牌</span>
            </div>
            <div className="tw-fullpool-grid">
              {fullPoolCards.map((def) => {
                const canBuy = session.chronum >= def.cost;
                return (
                  <div key={def.id} className="tw-offer-slot compact">
                    <div className="tw-offer-tag">
                      {def.kind === 'HERO_POWER_SPELL' ? '第二技能' : def.kind === 'SPELL' ? '法术' : '随从'}
                    </div>
                    <HearthstoneCard
                      kind={def.kind === 'MINION' ? 'MINION' : 'SPELL'}
                      cardId={def.kind === 'HERO_POWER_SPELL' && def.secondHeroPowerId ? def.secondHeroPowerId : def.id}
                      catalog={catalog}
                      minion={def.kind === 'MINION' ? createMinionInstance(`tw_prev_${def.id}`, catalog, def.id, false) : undefined}
                      player={human}
                      size="discover"
                      nameOverride={def.name}
                      textOverride={def.kind === 'HERO_POWER_SPELL' ? def.text : undefined}
                      playable={canBuy}
                    />
                    <div className="tw-offer-footer">
                      <span className="tw-cost-badge">⏳ {def.cost}</span>
                      <button
                        className="btn-sm btn-primary tw-buy-btn"
                        disabled={!canBuy}
                        onClick={() => onBuyFullPool(def.id)}
                      >
                        {canBuy ? '兑换' : '标记不足'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
