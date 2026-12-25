import React, { useMemo, useState } from 'react';
import { TAVERN_MINION_SLOTS, TRIBE_COLORS, TRIBE_LABELS_ZH } from '../engine/constants';
import { getEffectiveAvailablePools } from '../engine/recruit';
import type { ActiveCatalog, GameState, PlayerState } from '../engine/types';
import { locCardName, locCardText, locTribe, matchesCardSearch, useLanguage } from '../i18n';
import { CardArt } from './CardArt';

interface CustomShopModalProps {
  mode: 'INITIAL' | 'REFRESH';
  state: GameState;
  player: PlayerState;
  catalog: ActiveCatalog;
  refreshCostLabel: string;
  onConfirm: (minionIds: string[], spellId: string | null) => void;
  onCancel: () => void;
}

export const CustomShopModal: React.FC<CustomShopModalProps> = ({
  mode,
  state,
  player,
  catalog,
  refreshCostLabel,
  onConfirm,
  onCancel,
}) => {
  const { lang, t } = useLanguage();
  const [tab, setTab] = useState<'MINION' | 'SPELL'>('MINION');
  const [tierFilter, setTierFilter] = useState<number>(0);
  const [tribeFilter, setTribeFilter] = useState<string>('ALL_FILTER');
  const [search, setSearch] = useState<string>('');
  const [selectedMinions, setSelectedMinions] = useState<string[]>([]);
  const [selectedSpell, setSelectedSpell] = useState<string | null>(null);

  const keepFrozen = mode === 'INITIAL';
  const maxMinionSlots = TAVERN_MINION_SLOTS[player.tavernTier] ?? 4;
  const frozenMinions = keepFrozen ? player.shop.filter((o) => o.frozen && o.kind === 'MINION').length : 0;
  const hasFrozenSpell = keepFrozen && player.shop.some((o) => o.frozen && o.kind === 'SPELL');
  const allowedMinions = Math.max(0, maxMinionSlots - frozenMinions);

  const effPools = useMemo(
    () => getEffectiveAvailablePools(state, player, keepFrozen),
    [state, player, keepFrozen],
  );

  const selectedMinionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const id of selectedMinions) counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  }, [selectedMinions]);

  const minions = useMemo(() => {
    return catalog.minions
      .filter((m) => {
        if ((state.minionPoolMax[m.id] ?? 0) <= 0) return false;
        if (m.techLevel > player.tavernTier) return false;
        if (tierFilter > 0 && m.techLevel !== tierFilter) return false;
        if (tribeFilter === 'NEUTRAL') {
          if (m.races.length > 0 && !m.races.every((r) => r === 'NEUTRAL' || r === 'INVALID')) return false;
        } else if (tribeFilter === 'ALL_TRIBE') {
          if (!m.races.includes('ALL')) return false;
        } else if (tribeFilter !== 'ALL_FILTER') {
          if (!m.races.includes(tribeFilter) && !m.races.includes('ALL')) return false;
        }
        if (!matchesCardSearch(search, m.id, m.name, m.text)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.techLevel - a.techLevel || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.minions, state.minionPoolMax, player.tavernTier, tierFilter, tribeFilter, search, lang]);

  const spells = useMemo(() => {
    return catalog.tavernSpells
      .filter((s) => {
        if ((state.spellPoolMax[s.id] ?? 0) <= 0) return false;
        if (s.techLevel > player.tavernTier) return false;
        if (tierFilter > 0 && s.techLevel !== tierFilter) return false;
        if (!matchesCardSearch(search, s.id, s.name, s.text)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.techLevel - a.techLevel || a.cost - b.cost || locCardName(a.id, a.name, lang).localeCompare(locCardName(b.id, b.name, lang), lang === 'en' ? 'en' : 'zh-CN'));
  }, [catalog.tavernSpells, state.spellPoolMax, player.tavernTier, tierFilter, search, lang]);

  const addMinion = (id: string) => {
    if (selectedMinions.length >= allowedMinions) return;
    const rem = (effPools.minionPool[id] ?? 0) - (selectedMinionCounts[id] ?? 0);
    if (rem <= 0) return;
    setSelectedMinions((prev) => [...prev, id]);
  };

  const removeMinionAt = (idx: number) => {
    setSelectedMinions((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleSpell = (id: string) => {
    if (hasFrozenSpell) return;
    if (selectedSpell === id) {
      setSelectedSpell(null);
      return;
    }
    if ((effPools.spellPool[id] ?? 0) <= 0) return;
    setSelectedSpell(id);
  };

  return (
    <div className="modal-backdrop">
      <div className="custom-shop-modal">
        <div className="custom-shop-header">
          <div>
            <h3>
              {mode === 'INITIAL'
                ? t('✨ 自选本回合酒馆（免费）', '✨ Custom Initial Tavern (Free)')
                : t(`✨ 自选刷新酒馆（消耗：${refreshCostLabel}）`, `✨ Custom Refresh (${refreshCostLabel})`)}
            </h3>
            <div className="custom-shop-sub">
              {t('酒馆等级', 'Tier')} <b>★{player.tavernTier}</b> · {t('随从', 'Minions')} <b>{selectedMinions.length} / {allowedMinions}</b>
              {frozenMinions > 0 ? t(`（保留冻结 ${frozenMinions} 个）`, ` (keep ${frozenMinions} frozen)`) : ''} · {t('法术', 'Spell')}{' '}
              <b>{hasFrozenSpell ? t('已冻结保留', 'Frozen') : `${selectedSpell ? 1 : 0} / 1`}</b> · {t('未选满空位自动随机补齐', 'Empty slots auto-fill randomly')}
            </div>
          </div>
          <button className="btn-sm" onClick={onCancel}>{t('✕ 关闭', '✕ Close')}</button>
        </div>

        {/* Selected slots bar */}
        <div className="custom-shop-selected">
          <div className="custom-shop-selected-items">
            {selectedMinions.length === 0 && !selectedSpell && (
              <span style={{ color: '#c4b59a', fontSize: 12 }}>
                {t('点击下方卡牌加入本页酒馆（直接点「确认刷出」则全随机补齐）', 'Click cards below to add them (or confirm to auto-fill randomly)')}
              </span>
            )}
            {selectedMinions.map((id, idx) => {
              const def = catalog.minionById[id];
              return (
                <button key={`${id}_${idx}`} className="custom-slot-chip" onClick={() => removeMinionAt(idx)} title={t('点击移出', 'Click to remove')}>
                  ★{def?.techLevel} {locCardName(id, def?.name ?? id, lang)} ×
                </button>
              );
            })}
            {selectedSpell && (
              <button className="custom-slot-chip spell" onClick={() => setSelectedSpell(null)} title={t('点击移出', 'Click to remove')}>
                📜 ★{catalog.spellById[selectedSpell]?.techLevel} {locCardName(selectedSpell, catalog.spellById[selectedSpell]?.name ?? selectedSpell, lang)} ×
              </button>
            )}
          </div>
          {(selectedMinions.length > 0 || selectedSpell) && (
            <button
              className="btn-sm"
              onClick={() => {
                setSelectedMinions([]);
                setSelectedSpell(null);
              }}
            >
              {t('清空', 'Clear')}
            </button>
          )}
        </div>

        {/* Tabs & filters */}
        <div className="custom-shop-filters">
          <div className="pill-row">
            <button className={`pill-btn ${tab === 'MINION' ? 'active' : ''}`} onClick={() => setTab('MINION')}>
              {t(`随从（${minions.length}）`, `Minions (${minions.length})`)}
            </button>
            <button
              className={`pill-btn ${tab === 'SPELL' ? 'active' : ''}`}
              disabled={hasFrozenSpell}
              onClick={() => setTab('SPELL')}
            >
              {t(`酒馆法术（${spells.length}）`, `Tavern Spells (${spells.length})`)}
            </button>
          </div>

          <div className="pill-row">
            <button className={`btn-sm ${tierFilter === 0 ? 'btn-primary' : ''}`} onClick={() => setTierFilter(0)}>
              {t('全部★', 'All★')}
            </button>
            {Array.from({ length: player.tavernTier }, (_, i) => i + 1).map((tier) => (
              <button key={tier} className={`btn-sm ${tierFilter === tier ? 'btn-primary' : ''}`} onClick={() => setTierFilter(tier)}>
                {tier}★
              </button>
            ))}
          </div>

          {tab === 'MINION' && (
            <select value={tribeFilter} onChange={(e) => setTribeFilter(e.target.value)}>
              <option value="ALL_FILTER">{t('本局全部种族', 'All Lobby Tribes')}</option>
              {state.config.activeTribes.map((tr) => (
                <option key={tr} value={tr}>{locTribe(tr, lang, TRIBE_LABELS_ZH)}</option>
              ))}
              <option value="NEUTRAL">{t('中立（无种族）', 'Neutral')}</option>
              <option value="ALL_TRIBE">{t('全部种族', 'All Types')}</option>
            </select>
          )}

          <input
            placeholder={t('搜索卡名 / 效果...', 'Search card name / text...')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 150, flex: 1 }}
          />
        </div>

        {/* Card grid */}
        <div className="custom-shop-grid">
          {tab === 'MINION' &&
            minions.map((m) => {
              const picked = selectedMinionCounts[m.id] ?? 0;
              const rem = (effPools.minionPool[m.id] ?? 0) - picked;
              const max = state.minionPoolMax[m.id] ?? 0;
              const disabled = rem <= 0 || selectedMinions.length >= allowedMinions;
              const tribe = m.races[0] ?? 'NEUTRAL';
              const mName = locCardName(m.id, m.name, lang);
              const mText = locCardText(m.id, m.text, false, lang);
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`custom-pick-card ${picked > 0 ? 'is-picked' : ''}`}
                  disabled={disabled}
                  onClick={() => addMinion(m.id)}
                  title={mText}
                >
                  <div className="custom-pick-art">
                    <CardArt cardId={m.id} name={mName} tribe={tribe} />
                    <span className="custom-pick-tier">★{m.techLevel}</span>
                    <span className={`custom-pick-rem ${rem <= 2 ? 'low' : ''}`}>{t('余', 'Left')} {rem}/{max}</span>
                    {picked > 0 && <span className="custom-pick-cnt">{t('已选', 'Picked')}×{picked}</span>}
                  </div>
                  <div className="custom-pick-name">{mName}</div>
                  <div className="custom-pick-meta">
                    <span style={{ color: '#fde047' }}>{m.attack}</span>/<span style={{ color: '#fca5a5' }}>{m.health}</span>
                    <span style={{ color: TRIBE_COLORS[tribe] ?? '#cbd5e1', marginLeft: 5 }}>
                      {m.races.length ? m.races.map((r) => locTribe(r, lang, TRIBE_LABELS_ZH)).join('/') : t('中立', 'Neutral')}
                    </span>
                  </div>
                  <div className="custom-pick-text">{mText}</div>
                </button>
              );
            })}

          {tab === 'SPELL' &&
            spells.map((s) => {
              const picked = selectedSpell === s.id;
              const rem = (effPools.spellPool[s.id] ?? 0) - (picked ? 1 : 0);
              const max = state.spellPoolMax[s.id] ?? 0;
              const disabled = hasFrozenSpell || (!picked && rem <= 0);
              const sName = locCardName(s.id, s.name, lang);
              const sText = locCardText(s.id, s.text, false, lang);
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`custom-pick-card spell ${picked ? 'is-picked' : ''}`}
                  disabled={disabled}
                  onClick={() => toggleSpell(s.id)}
                  title={sText}
                >
                  <div className="custom-pick-art">
                    <CardArt cardId={s.id} name={sName} tribe="NAGA" />
                    <span className="custom-pick-tier">★{s.techLevel}</span>
                    <span className={`custom-pick-rem ${rem <= 1 ? 'low' : ''}`}>{t('余', 'Left')} {rem}/{max}</span>
                    {picked && <span className="custom-pick-cnt">{t('已选', 'Picked')}</span>}
                  </div>
                  <div className="custom-pick-name">{sName}</div>
                  <div className="custom-pick-meta">
                    <span style={{ color: '#fde047' }}>{t(`费用 ${s.cost}`, `Cost ${s.cost}`)}</span>
                  </div>
                  <div className="custom-pick-text">{sText}</div>
                </button>
              );
            })}
        </div>

        <div className="custom-shop-footer">
          <button style={{ padding: '8px 22px', borderRadius: 999 }} onClick={onCancel}>
            {t('取消', 'Cancel')}
          </button>
          <button
            className="btn-primary"
            style={{ padding: '9px 28px', borderRadius: 999, fontWeight: 900 }}
            onClick={() => onConfirm(selectedMinions, selectedSpell)}
          >
            {t('确认刷出', 'Confirm Roll')}{mode === 'REFRESH' ? ` (${refreshCostLabel})` : t('（免费）', ' (Free)')}
          </button>
        </div>
      </div>
    </div>
  );
};
