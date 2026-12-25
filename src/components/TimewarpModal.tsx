import React, { useMemo, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { createMinionInstance, getEffectiveHeroId } from '../engine/enchantments';
import { isTimewarpedCardLegalForLobby } from '../engine/timewarped';
import type { ActiveCatalog, GameState, PlayerState, TimewarpedCardDef } from '../engine/types';
import { locCardName, locCardText, locTribe, matchesCardSearch, useLanguage } from '../i18n';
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
  const { lang, t } = useLanguage();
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
    const currentHpId = catalog.heroById[getEffectiveHeroId(human)]?.heroPowerId;
    return base
      .filter((c) => isTimewarpedCardLegalForLobby(c, state.activeTribes, Boolean(human.secondHeroPowerId), currentHpId, human.secondHeroPowerId, state.turn, human))
      .filter((c) => kindFilter === 'ALL' || c.kind === kindFilter)
      .filter((c) => costFilter === 0 || c.cost === costFilter)
      .filter((c) => matchesCardSearch(search, c.id, c.name, c.text))
      .sort((a, b) => a.cost - b.cost || a.kind.localeCompare(b.kind) || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [session, isMaxCap, isMinor, catalog, state.activeTribes, state.turn, human, search, kindFilter, costFilter, lang]);

  if (!session) return null;

  const title = isMinor
    ? t('⏳ 小型时空扭曲酒馆（第6回合）', '⏳ Minor Timewarped Tavern (Turn 6)')
    : t('⏳ 大型时空扭曲酒馆（第9回合）', '⏳ Major Timewarped Tavern (Turn 9)');

  if (minimized) {
    return (
      <div className="tw-minimized-bar">
        <span className="tw-minimized-title">{title}</span>
        <span className="tw-chronum-pill">
          ⏳ {session.chronum} / {session.maxChronum}
        </span>
        <button className="btn-sm btn-primary" onClick={() => setMinimized(false)}>
          {t('回到时空酒馆', 'Return to Timewarp')}
        </button>
        <button className="btn-sm" onClick={onClose}>
          {t('离开', 'Leave')}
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
                ? t(
                    `偏爱种族（${isMinor ? '≥2' : '≥3'} 个在场）：${session.favoredTribes.map((tr) => TRIBE_LABELS_ZH[tr] ?? tr).join(' / ')}`,
                    `Favored Tribes (${isMinor ? '≥2' : '≥3'} on board): ${session.favoredTribes.map((tr) => locTribe(tr, lang, TRIBE_LABELS_ZH)).join(' / ')}`,
                  )
                : t(
                    `本局种族：${state.activeTribes.map((tr) => TRIBE_LABELS_ZH[tr] ?? tr).join(' / ')}`,
                    `Lobby Tribes: ${state.activeTribes.map((tr) => locTribe(tr, lang, TRIBE_LABELS_ZH)).join(' / ')}`,
                  )}
            </div>
          </div>
          <div className="tw-header-actions">
            <div className="tw-chronum-pill lg" title={t('剩余时光标记', 'Chronum remaining')}>
              {t(`⏳ 时光标记：${session.chronum} / ${session.maxChronum}`, `⏳ Chronum: ${session.chronum} / ${session.maxChronum}`)}
            </div>
            {isMaxCap && (
              <button
                className={`btn-sm ${fullPoolOpen ? 'btn-primary' : 'tw-maxcap-btn'}`}
                onClick={() => setFullPoolOpen((v) => !v)}
              >
                {fullPoolOpen ? t('返回随机 5 格', 'Back to 5 Offers') : t('✨ 全池自选（按时光标记花费）', '✨ Full Pool (Spend Chronum)')}
              </button>
            )}
            <button className="btn-sm" onClick={() => setMinimized(true)}>
              {t('👀 偷看场面', '👀 Peek Board')}
            </button>
            <button className="btn-sm btn-danger" onClick={onClose}>
              {t('离开时空酒馆', 'Leave Timewarp')}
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
                  ? t('第二英雄技能', '2nd Hero Power')
                  : def.kind === 'SPELL'
                    ? t('时空法术', 'Timewarped Spell')
                    : t('时空随从', 'Timewarped Minion');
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
                    nameOverride={locCardName(def.id, def.name, lang)}
                    textOverride={def.kind === 'HERO_POWER_SPELL' ? locCardText(def.id, def.text, false, lang) : undefined}
                    playable={canBuy}
                  />
                  <div className="tw-offer-footer">
                    <span className="tw-cost-badge">⏳ {offer.cost}</span>
                    <button
                      className="btn-sm btn-primary tw-buy-btn"
                      disabled={!canBuy}
                      onClick={() => onBuyOffer(offer.uid)}
                    >
                      {offer.purchased ? t('已购买', 'Bought') : session.chronum < offer.cost ? t('标记不足', 'Need Chronum') : t('兑换', 'Buy')}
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
                placeholder={t('搜索时空卡牌名称 / 效果 / ID...', 'Search Timewarped card / text / ID...')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="tw-search-input"
              />
              {([
                ['ALL', t('全部', 'All')],
                ['MINION', t('随从', 'Minions')],
                ['SPELL', t('法术', 'Spells')],
                ...(isMinor ? [['HERO_POWER_SPELL', t('英雄技能', 'Hero Powers')]] : []),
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
                  {c === 0 ? t('全部费用', 'All Costs') : `⏳${c}`}
                </button>
              ))}
              <span className="tw-fullpool-count">
                {t(`共 ${fullPoolCards.length} 张合法卡牌`, `${fullPoolCards.length} legal cards`)}
              </span>
            </div>
            <div className="tw-fullpool-grid">
              {fullPoolCards.map((def) => {
                const canBuy = session.chronum >= def.cost;
                return (
                  <div key={def.id} className="tw-offer-slot compact">
                    <div className="tw-offer-tag">
                      {def.kind === 'HERO_POWER_SPELL' ? t('第二技能', '2nd HP') : def.kind === 'SPELL' ? t('法术', 'Spell') : t('随从', 'Minion')}
                    </div>
                    <HearthstoneCard
                      kind={def.kind === 'MINION' ? 'MINION' : 'SPELL'}
                      cardId={def.kind === 'HERO_POWER_SPELL' && def.secondHeroPowerId ? def.secondHeroPowerId : def.id}
                      catalog={catalog}
                      minion={def.kind === 'MINION' ? createMinionInstance(`tw_prev_${def.id}`, catalog, def.id, false) : undefined}
                      player={human}
                      size="discover"
                      nameOverride={locCardName(def.id, def.name, lang)}
                      textOverride={def.kind === 'HERO_POWER_SPELL' ? locCardText(def.id, def.text, false, lang) : undefined}
                      playable={canBuy}
                    />
                    <div className="tw-offer-footer">
                      <span className="tw-cost-badge">⏳ {def.cost}</span>
                      <button
                        className="btn-sm btn-primary tw-buy-btn"
                        disabled={!canBuy}
                        onClick={() => onBuyFullPool(def.id)}
                      >
                        {canBuy ? t('兑换', 'Buy') : t('标记不足', 'Need Chronum')}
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
