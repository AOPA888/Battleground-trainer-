import React, { useMemo, useState } from 'react';
import { TRIBE_LABELS_ZH } from '../engine/constants';
import { createMinionInstance, getMinionDef } from '../engine/enchantments';
import type { ActiveCatalog, PendingChoice, PlayerState } from '../engine/types';
import { locCardName, locCardText, locChoiceTitle, locDarkGift, locHeroPowerName, locHeroPowerText, locQuestSublabel, locTribe, matchesCardSearch, useLanguage } from '../i18n';
import { CardArt } from './CardArt';
import { HearthstoneCard } from './HearthstoneCard';

interface DiscoverModalProps {
  choice: PendingChoice;
  catalog: ActiveCatalog;
  player?: PlayerState;
  maxCapMode?: boolean;
  minionPool?: Record<string, number>;
  activeTribes?: string[];
  onSelect: (optionId: string) => void;
}

export const DiscoverModal: React.FC<DiscoverModalProps> = ({
  choice,
  catalog,
  player,
  maxCapMode = false,
  minionPool,
  activeTribes,
  onSelect,
}) => {
  const { lang, t } = useLanguage();
  const [hidden, setHidden] = useState(false);
  const [fullPoolMode, setFullPoolMode] = useState(false);
  const [search, setSearch] = useState('');
  const [tribeFilter, setTribeFilter] = useState('ALL_FILTER');

  const canFullPool =
    maxCapMode && !!choice.allEligibleOptions && choice.allEligibleOptions.length > choice.options.length;

  const filteredEligible = useMemo(() => {
    if (!choice.allEligibleOptions) return [];
    return choice.allEligibleOptions.filter((opt) => {
      if (!matchesCardSearch(search, opt.cardId ?? opt.id, opt.label, opt.description)) {
        return false;
      }
      if (tribeFilter !== 'ALL_FILTER' && opt.kind === 'MINION' && opt.cardId) {
        const def = getMinionDef(catalog, opt.cardId);
        const races = def && 'races' in def && Array.isArray(def.races) ? def.races : [];
        if (tribeFilter === 'NEUTRAL') return races.length === 0;
        return !!def && (races.includes(tribeFilter) || races.includes('ALL'));
      }
      return true;
    });
  }, [choice.allEligibleOptions, search, tribeFilter, catalog.minionById]);

  if (hidden) {
    const localizedTitle = locChoiceTitle(choice.title, lang);
    return (
      <div style={{ position: 'fixed', bottom: 166, right: 20, zIndex: 160 }}>
        <button className="btn-primary" style={{ padding: '8px 20px', borderRadius: 999 }} onClick={() => setHidden(false)}>
          {t(`显示：${localizedTitle}`, `Show: ${localizedTitle}`)}
        </button>
      </div>
    );
  }

  const isGoldenChoice = Boolean(
    choice.effectData?.isGolden ||
      choice.effectData?.golden ||
      choice.effectData?.goldenDiscover ||
      choice.effectData?.goldenNoReward,
  );

  return (
    <div className="modal-backdrop">
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, maxWidth: '94vw' }}>
        <h3
          style={{
            color: '#fde047',
            fontSize: 22,
            fontWeight: 900,
            letterSpacing: 1.5,
            textShadow: '0 3px 12px #000',
          }}
        >
          {locChoiceTitle(choice.title, lang)}
        </h3>

        {canFullPool && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button
              className={fullPoolMode ? '' : 'btn-primary'}
              style={{ padding: '6px 18px', borderRadius: 999 }}
              onClick={() => setFullPoolMode((v) => !v)}
            >
              {fullPoolMode
                ? t('返回 3 选 1', 'Back to 3-Choice')
                : t(
                    `✨ 切换为全池自选（共 ${choice.allEligibleOptions!.length} 张可选）`,
                    `✨ Switch to Full Pool (${choice.allEligibleOptions!.length} cards)`,
                  )}
            </button>
          </div>
        )}

        {fullPoolMode && canFullPool ? (
          <div className="discover-fullpool-box">
            <div className="custom-shop-filters">
              {choice.kind === 'DISCOVER_MINION' && (
                <select value={tribeFilter} onChange={(e) => setTribeFilter(e.target.value)}>
                  <option value="ALL_FILTER">{t('全部合法种族', 'All Legal Tribes')}</option>
                  {(activeTribes ?? catalog.activeTribes).map((tr) => (
                    <option key={tr} value={tr}>{locTribe(tr, lang, TRIBE_LABELS_ZH)}</option>
                  ))}
                  <option value="NEUTRAL">{t('中立', 'Neutral')}</option>
                </select>
              )}
              <input
                placeholder={t('搜索卡名 / 效果...', 'Search card name / text...')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ flex: 1, minWidth: 160 }}
              />
            </div>
            <div className="custom-shop-grid" style={{ maxHeight: '54vh' }}>
              {filteredEligible.map((opt) => {
                const cid = opt.cardId ?? '';
                const isMinion = opt.kind === 'MINION';
                const drawnCount = choice.options.some((o) => o.cardId === cid) ? 1 : 0;
                const rem = isMinion && minionPool && cid in minionPool ? (minionPool[cid] ?? 0) + drawnCount : null;
                const def = isMinion ? getMinionDef(catalog, cid) : undefined;
                const optName = locCardName(cid, opt.label, lang);
                const optDesc = locCardText(cid, opt.description, isGoldenChoice, lang);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`custom-pick-card ${isMinion ? '' : 'spell'}`}
                    onClick={() => onSelect(opt.id)}
                    title={optDesc}
                  >
                    <div className="custom-pick-art">
                      <CardArt cardId={cid} name={optName} tribe={isMinion ? (def?.races[0] ?? 'NEUTRAL') : 'NAGA'} />
                      <span className="custom-pick-tier">★{opt.techLevel ?? 1}</span>
                      {rem !== null && <span className={`custom-pick-rem ${rem <= 2 ? 'low' : ''}`}>{t('余', 'Left')} {rem}</span>}
                    </div>
                    <div className="custom-pick-name">{optName}</div>
                    <div className="custom-pick-meta">
                      {isMinion ? (
                        <>
                          <span style={{ color: '#fde047' }}>{opt.attack}</span>/<span style={{ color: '#fca5a5' }}>{opt.health}</span>
                        </>
                      ) : (
                        <span style={{ color: '#fde047' }}>{t(`费用 ${opt.cost ?? 0}`, `Cost ${opt.cost ?? 0}`)}</span>
                      )}
                    </div>
                    {opt.sublabel && <div className="custom-pick-sublabel">🌑 {locDarkGift(opt.sublabel, '', lang).label}</div>}
                    <div className="custom-pick-text">{optDesc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : choice.options.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '18px 24px', color: '#e2e8f0' }}>
            <div style={{ fontSize: 15, opacity: 0.9 }}>{t('当前没有可选项。', 'No options available.')}</div>
            <button className="btn-primary" style={{ padding: '8px 28px', borderRadius: 999 }} onClick={() => onSelect('')}>
              {t('跳过 / 关闭', 'Skip / Close')}
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'center', gap: 26, flexWrap: 'wrap' }}>
            {choice.options.map((opt) => {
              const dgLabel = typeof opt.customPayload?.darkGiftLabel === 'string' ? opt.customPayload.darkGiftLabel : undefined;
              const dgDesc = typeof opt.customPayload?.darkGiftDesc === 'string' ? opt.customPayload.darkGiftDesc : undefined;
              const extraNotes: Array<{ text: string; desc?: string; tone: 'darkgift' | 'bonus' | 'warn' }> = [];
              if (dgLabel) {
                const dg = locDarkGift(dgLabel, dgDesc ?? '', lang);
                extraNotes.push({ text: `🌑 ${dg.label}`, desc: dg.desc || undefined, tone: 'darkgift' });
              } else if (opt.sublabel) {
                extraNotes.push({ text: locDarkGift(opt.sublabel, '', lang).label, tone: 'bonus' });
              }
              if (choice.effectKey === 'TW_DISCOVER_DR_REBORN') {
                extraNotes.push({ text: t('✨ 附加效果：复生', '✨ Bonus: Reborn'), tone: 'bonus' });
              } else if (choice.effectKey === 'TW_ZEUS_TRANSFORM') {
                extraNotes.push({ text: t('保留当前属性值', 'Keeps current stats'), tone: 'bonus' });
              } else if (choice.effectKey === 'TW_EVOLVE_T6') {
                extraNotes.push({ text: t('⚡ 变身并设为 40/40', '⚡ Transform & set to 40/40'), tone: 'bonus' });
              } else if (choice.effectKey === 'BG34_330_DISCOVER') {
                extraNotes.push({ text: t('🔒 锁定 1 回合后可用', '🔒 Locked for 1 turn'), tone: 'warn' });
              } else if (choice.effectKey === 'BG34_888_DISCOVER') {
                extraNotes.push({ text: t('☠ 打出当回合结束时死亡', '☠ Dies at end of turn played'), tone: 'warn' });
              } else if (choice.effectKey === 'BG26_525_DISCOVER') {
                extraNotes.push({ text: t(`🩸 英雄受到 ${opt.techLevel ?? '?'} 点伤害`, `🩸 Deal ${opt.techLevel ?? '?'} damage to your Hero`), tone: 'warn' });
              } else if (choice.effectKey === 'extra_hero_discover_locked') {
                const turns = choice.effectData?.lockedTurns ?? 2;
                extraNotes.push({ text: t(`🔒 锁定 ${turns} 回合后解锁`, `🔒 Unlocks in ${turns} turn(s)`), tone: 'warn' });
              } else if (choice.effectKey === 'extra_hero_thorim_pick') {
                extraNotes.push({ text: t('🔒 花费 60 铸币后解锁', '🔒 Unlocks after spending 60 Gold'), tone: 'warn' });
              } else if (choice.effectKey === 'extra_hero_telestras') {
                extraNotes.push({ text: t('🔒 第 7 回合解锁', '🔒 Unlocks on Turn 7'), tone: 'warn' });
              }

              if ((opt.kind === 'MINION' || opt.kind === 'SPELL') && opt.cardId) {
                return (
                  <div key={opt.id} className="hs-discover-option-wrap">
                    <HearthstoneCard
                      kind={opt.kind}
                      cardId={opt.cardId}
                      catalog={catalog}
                      minion={opt.kind === 'MINION' ? createMinionInstance(`disc_prev_${opt.cardId}`, catalog, opt.cardId, isGoldenChoice) : undefined}
                      player={player}
                      cost={opt.kind === 'SPELL' ? opt.cost : undefined}
                      size="discover"
                      onClick={() => onSelect(opt.id)}
                    />
                    {extraNotes.length > 0 && (
                      <div className="hs-discover-extra-stack">
                        {extraNotes.map((n, i) => (
                          <div key={i} className={`hs-discover-extra-pill tone-${n.tone}`}>
                            <div className="hs-discover-extra-title">{n.text}</div>
                            {n.desc && <div className="hs-discover-extra-desc">{n.desc}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }
              if (opt.kind === 'HAND_CARD' && opt.cardId) {
                const cardKind = catalog.minionById[opt.cardId] || catalog.timewarpedMinionById[opt.cardId] ? 'MINION' : 'SPELL';
                return (
                  <div key={opt.id} className="hs-discover-option-wrap">
                    <HearthstoneCard
                      kind={cardKind}
                      cardId={opt.cardId}
                      catalog={catalog}
                      minion={cardKind === 'MINION' ? createMinionInstance(`disc_prev_${opt.cardId}`, catalog, opt.cardId, false) : undefined}
                      player={player}
                      nameOverride={opt.label}
                      size="discover"
                      onClick={() => onSelect(opt.id)}
                    />
                    {extraNotes.length > 0 && (
                      <div className="hs-discover-extra-stack">
                        {extraNotes.map((n, i) => (
                          <div key={i} className={`hs-discover-extra-pill tone-${n.tone}`}>
                            <div className="hs-discover-extra-title">{n.text}</div>
                            {n.desc && <div className="hs-discover-extra-desc">{n.desc}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }
              if (opt.kind === 'HERO_POWER') {
                const twDef = opt.cardId ? catalog.timewarpedById[opt.cardId] : undefined;
                const directHero = opt.heroId ? catalog.heroById[opt.heroId] : undefined;
                const hpArtId =
                  directHero?.heroPowerId ||
                  twDef?.secondHeroPowerId ||
                  (opt.id.includes('_HP_') || opt.id.includes('_HERO_') ? opt.id : undefined) ||
                  opt.cardId ||
                  opt.id;
                const matchedHero =
                  directHero ?? catalog.heroes.find((h) => h.heroPowerId === hpArtId || h.id === hpArtId);
                const hpCost = opt.cost ?? matchedHero?.heroPowerCost;
                const zhDescText =
                  twDef && matchedHero?.heroPowerText ? matchedHero.heroPowerText : opt.description;
                const hpLabel = matchedHero
                  ? locHeroPowerName(matchedHero.id, opt.label, lang)
                  : locCardName(opt.cardId ?? opt.id, opt.label, lang);
                const descText = matchedHero
                  ? locHeroPowerText(matchedHero.id, zhDescText, lang)
                  : locCardText(opt.cardId ?? opt.id, zhDescText, false, lang);
                const isPassive =
                  zhDescText.includes('被动') || /passive/i.test(descText) || (hpCost === 0 && matchedHero?.heroPowerText?.includes('被动'));
                return (
                  <div
                    key={opt.id}
                    className="hs-card hs-card-discover hs-card-spell hs-card-hp-choice"
                    onClick={() => onSelect(opt.id)}
                  >
                    <div className="hs-discover-hp-coin">
                      <div className="hs-discover-hp-art">
                        <CardArt cardId={hpArtId} name={hpLabel} tribe="NEUTRAL" />
                      </div>
                      <div className="hs-discover-hp-ring" />
                      {hpCost !== undefined && (
                        <div className="hs-discover-hp-cost">{isPassive ? t('被', 'P') : hpCost}</div>
                      )}
                    </div>
                    <div className="hs-card-ribbon spell-ribbon" style={{ marginTop: 2 }}>
                      <span>{hpLabel}</span>
                    </div>
                    <div className="hs-card-textbox">{descText}</div>
                    {hpCost !== undefined && (
                      <div className="hs-card-tribe-plate spell-plate">
                        {isPassive ? t('被动英雄技能', 'Passive Hero Power') : t(`消耗 ${hpCost} 铸币`, `Cost ${hpCost} Gold`)}
                      </div>
                    )}
                  </div>
                );
              }
              const fallbackArtId = opt.cardId || choice.sourceCardId || '';
              const isTrinketChoice =
                choice.effectKey === 'LESSER_TRINKET_PICK' || choice.effectKey === 'MAJOR_TRINKET_PICK';
              const isQuestChoice = choice.effectKey === 'DENATHRIUS_QUEST_PICK';
              const trCost = isTrinketChoice ? Math.max(0, Number(opt.cost ?? 0)) : 0;
              const cannotAfford = isTrinketChoice && !!player && player.gold < trCost;
              const fbName = isQuestChoice && opt.cardId
                ? `${t('奖励：', 'Reward: ')}${locCardName(opt.cardId, opt.label, lang)}`
                : isTrinketChoice && opt.cardId
                  ? `${locCardName(opt.cardId, opt.label, lang)} (${trCost}g)`
                  : locCardName(opt.cardId ?? opt.id, opt.label, lang);
              const fbDesc = isQuestChoice && opt.cardId
                ? (opt.sublabel ? `${locQuestSublabel(opt.sublabel, lang)}\n${locCardText(opt.cardId, opt.description, false, lang)}` : locCardText(opt.cardId, opt.description, false, lang))
                : locCardText(opt.cardId ?? opt.id, opt.description, false, lang);
              return (
                <div
                  key={opt.id}
                  className="hs-card hs-card-discover hs-card-hp-choice"
                  style={cannotAfford ? { opacity: 0.45, cursor: 'not-allowed', filter: 'grayscale(0.6)' } : undefined}
                  onClick={() => {
                    if (cannotAfford) return;
                    onSelect(opt.id);
                  }}
                >
                  {fallbackArtId ? (
                    <div className="hs-discover-choice-medallion">
                      <CardArt cardId={fallbackArtId} name={fbName} tribe="NEUTRAL" />
                    </div>
                  ) : (
                    <div style={{ fontSize: 32 }}>✦</div>
                  )}
                  <div className="hs-card-ribbon" style={{ marginTop: 2 }}>
                    <span>{fbName}</span>
                  </div>
                  <div className="hs-card-textbox">{fbDesc}</div>
                  {isTrinketChoice && (
                    <div
                      className="hs-card-tribe-plate spell-plate"
                      style={cannotAfford ? { background: '#7f1d1d', color: '#fecaca' } : undefined}
                    >
                      {cannotAfford ? t(`铸币不足（${trCost}）`, `Need ${trCost} Gold`) : t(`消耗 ${trCost} 铸币`, `Cost ${trCost} Gold`)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {(choice.effectKey === 'LESSER_TRINKET_PICK' || choice.effectKey === 'MAJOR_TRINKET_PICK') &&
          !!player &&
          choice.options.length > 0 &&
          choice.options.every((o) => player.gold < Math.max(0, Number(o.cost ?? 0))) && (
            <button className="btn-primary" style={{ padding: '7px 24px', borderRadius: 999 }} onClick={() => onSelect('__SKIP__')}>
              {t('铸币不足，跳过饰品', 'Not enough Gold — Skip Trinket')}
            </button>
          )}

        <button style={{ padding: '7px 26px', borderRadius: 999 }} onClick={() => setHidden(true)}>
          {t('隐藏', 'Hide')}
        </button>
      </div>
    </div>
  );
};
