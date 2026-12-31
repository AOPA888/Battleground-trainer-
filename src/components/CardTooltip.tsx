import React from 'react';
import { KEYWORD_DESC_ZH } from '../engine/constants';
import { getDynamicHeroPowerText } from '../engine/dynamicCardText';
import { computeEffectiveStats, getAttachedDeathrattleDescriptions, lookupMinionDef } from '../engine/enchantments';
import { getBloodGemBonus, getSpellStatBonus } from '../engine/scripts/helpers';
import type { ActiveCatalog, GameState, HandCard, MinionInstance, PlayerState } from '../engine/types';
import { locCardText, locHeroName, locHeroPowerName, locHeroPowerText, locKeyword, useLanguage } from '../i18n';
import { HearthstoneCard } from './HearthstoneCard';

const KEYWORD_DESC_EN: Record<string, string> = {
  TAUNT: 'Enemies must attack this minion.',
  DIVINE_SHIELD: 'The first time this takes damage, ignore it.',
  WINDFURY: 'Can attack twice each turn.',
  MEGA_WINDFURY: 'Can attack four times each turn.',
  VENOMOUS: 'Destroy the first minion this deals damage to.',
  POISONOUS: 'Destroy any minion damaged by this.',
  REBORN: 'Resurrects with 1 Health the first time it dies.',
  STEALTH: "Can't be attacked until it attacks.",
  CLEAVE: 'Also damages the minions next to whomever this attacks.',
  MAGNETIC: 'Play to the left of a Mech to fuse them together.',
  RESILIENT: 'Takes half damage from attacks (rounded up).',
  CANT_ATTACK: "Can't attack.",
};

export type TooltipPayload =
  | { kind: 'MINION'; minion: MinionInstance; player?: PlayerState }
  | { kind: 'SPELL'; cardId: string; cost?: number; nameOverride?: string; textOverride?: string; player?: PlayerState; handCard?: HandCard }
  | { kind: 'HERO_POWER'; heroId: string; player?: PlayerState }
  | { kind: 'TRIPLE_REWARD'; discoverTier: number };

interface CardTooltipProps {
  payload: TooltipPayload | null;
  x: number;
  y: number;
  state: GameState;
  catalog: ActiveCatalog;
}

export const CardTooltip: React.FC<CardTooltipProps> = ({ payload, x, y, state, catalog }) => {
  const { lang, t } = useLanguage();
  if (!payload) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;

  if (payload.kind === 'HERO_POWER') {
    const h = catalog.heroById[payload.heroId];
    if (!h) return null;
    const left = Math.min(vw - 276, Math.max(8, x + 16));
    const top = Math.min(vh - 180, Math.max(8, y - 140));
    const hpBaseText = locHeroPowerText(payload.heroId, h.heroPowerText, lang);
    return (
      <div className="card-tooltip" style={{ left, top }}>
        <div style={{ fontWeight: 900, color: '#fde047', fontSize: 13 }}>{locHeroName(payload.heroId, h.name, lang)}</div>
        <div style={{ fontSize: 11, color: '#e7be6a', marginTop: 2 }}>
          {locHeroPowerName(payload.heroId, h.heroPowerName, lang)} ({h.heroPowerCost} {t('铸币', 'Gold')}) · {t('护甲', 'Armor')} {h.armor}
        </div>
        <div style={{ marginTop: 6, whiteSpace: 'pre-wrap', color: '#f8efd9' }}>
          {getDynamicHeroPowerText(payload.heroId, payload.player ?? state.players.find((p) => p.isHuman), hpBaseText, lang)}
        </div>
      </div>
    );
  }

  if (payload.kind === 'TRIPLE_REWARD') {
    const left = Math.min(vw - 208, Math.max(8, x + 18));
    const top = Math.min(vh - 280, Math.max(8, y - 200));
    return (
      <div className="hs-tooltip-cluster" style={{ left, top }}>
        <HearthstoneCard kind="TRIPLE_REWARD" cardId="TRIPLE_REWARD" catalog={catalog} discoverTier={payload.discoverTier} size="preview" />
      </div>
    );
  }

  if (payload.kind === 'SPELL') {
    const owner = payload.player ?? state.players.find((p) => p.isHuman);
    const rem = state.spellPool[payload.cardId];
    const max = state.spellPoolMax[payload.cardId];
    const isBloodGem = payload.cardId.startsWith('BG20_GEM');
    const isTavernSpell = Boolean(catalog.spellById[payload.cardId]);
    const gemStats = owner ? getBloodGemBonus(owner) : { attack: 1, health: 1 };
    const spellBonus = owner ? getSpellStatBonus(owner) : { attack: 0, health: 0 };
    const totalSpellAtk = spellBonus.attack + (payload.handCard?.spellBonusAtk ?? 0);
    const totalSpellHp = spellBonus.health + (payload.handCard?.spellBonusHp ?? 0);
    const showSpellBonus = isTavernSpell && (totalSpellAtk > 0 || totalSpellHp > 0);
    const hasSide = (rem !== undefined && max !== undefined) || isBloodGem || showSpellBonus;
    const clusterW = 200 + (hasSide ? 172 : 0);
    const left = x + 18 + clusterW > vw ? Math.max(8, x - clusterW - 14) : x + 18;
    const top = Math.min(vh - 280, Math.max(12, y - 40));
    return (
      <div className="hs-tooltip-cluster" style={{ left, top }}>
        <HearthstoneCard
          kind="SPELL"
          cardId={payload.cardId}
          catalog={catalog}
          player={owner}
          handCard={payload.handCard}
          cost={payload.cost}
          nameOverride={payload.nameOverride}
          textOverride={payload.textOverride}
          size="preview"
        />
        {hasSide && (
          <div className="hs-tooltip-side" style={{ width: 164 }}>
            {isBloodGem && (
              <div style={{ marginBottom: rem !== undefined ? 6 : 0 }}>
                <div style={{ fontWeight: 800, color: '#fda4af', fontSize: 11 }}>💎 {t('鲜血宝石加成', 'Blood Gem Bonus')}</div>
                <div style={{ marginTop: 3, color: '#ffe4e6', fontWeight: 800 }}>
                  {t('当前效果：', 'Current: ')}+{gemStats.attack}/+{gemStats.health}
                </div>
                <div style={{ marginTop: 2, fontSize: 10.5, color: '#cbd5e1' }}>
                  {t('基础 +1/+1 · 额外', 'Base +1/+1 · Bonus')} +{gemStats.attack - 1}/+{gemStats.health - 1}
                </div>
              </div>
            )}
            {showSpellBonus && (
              <div style={{ marginBottom: rem !== undefined ? 6 : 0 }}>
                <div style={{ fontWeight: 800, color: '#c4b5fd', fontSize: 11 }}>✨ {t('酒馆法术加成', 'Tavern Spell Bonus')}</div>
                <div style={{ marginTop: 3, color: '#e9d5ff', fontWeight: 800 }}>
                  {t('额外属性：', 'Bonus stats: ')}+{totalSpellAtk}/+{totalSpellHp}
                </div>
              </div>
            )}
            {rem !== undefined && max !== undefined && (
              <div style={{ paddingTop: (isBloodGem || showSpellBonus) ? 5 : 0, borderTop: (isBloodGem || showSpellBonus) ? '1px solid rgba(255,255,255,0.12)' : 'none' }}>
                <div style={{ fontWeight: 800, color: '#93c5fd', fontSize: 11 }}>{t('酒馆法术池', 'Tavern Spell Pool')}</div>
                <div style={{ marginTop: 4, color: rem <= 2 ? '#fca5a5' : '#86efac', fontWeight: 800 }}>
                  {t(`剩余：${rem} / ${max} 张`, `Left: ${rem} / ${max}`)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // MINION: Full Hearthstone Card preview + Attached Deathrattles / Enchantment / Golden / Pool side stack
  const m = payload.minion;
  const def = lookupMinionDef(catalog, m.cardId);
  const zhGoldenText = def && 'goldenText' in def ? def.goldenText : '';
  const plainText = lang === 'en' ? locCardText(m.cardId, def?.text ?? '', false, lang) : (def?.text ?? '');
  const goldenText = lang === 'en' ? locCardText(m.cardId, zhGoldenText, true, lang) : zhGoldenText;
  const st = computeEffectiveStats(m, payload.player, payload.player?.board, false, catalog);
  const attachedDRs = getAttachedDeathrattleDescriptions(m, catalog, lang);
  const rem = state.minionPool[m.cardId];
  const max = state.minionPoolMax[m.cardId];
  const hasSide =
    Boolean(m.customData.isTimewarpedZerus) ||
    (!m.isGolden && goldenText && goldenText !== plainText) ||
    attachedDRs.length > 0 ||
    m.permanentEnchantments.length > 0 ||
    st.keywords.length > 0 ||
    rem !== undefined;

  const clusterW = 186 + (hasSide ? 238 : 0);
  const left = x + 20 + clusterW > vw ? Math.max(8, x - clusterW - 16) : x + 20;
  const top = Math.min(vh - 275, Math.max(14, y - 60));

  return (
    <div className="hs-tooltip-cluster" style={{ left, top }}>
      <HearthstoneCard kind="MINION" cardId={m.cardId} minion={m} player={payload.player} catalog={catalog} size="preview" />
      {hasSide && (
        <div className="hs-tooltip-side">
          {Boolean(m.customData.isTimewarpedZerus) && (
            <div style={{ color: '#fde047', marginBottom: 6, fontWeight: 700, lineHeight: 1.4 }}>
              {t('变幻（时空扭曲泽鲁斯）：每回合开始时选择新的变形并保留属性值', 'Shifting (Timewarped Zerus): Transforms at the start of each turn, keeping stats')}
            </div>
          )}
          {!m.isGolden && goldenText && goldenText !== plainText && (
            <div style={{ color: '#fde68a', marginBottom: 6 }}>
              <b>✦ {t('金色：', 'Golden: ')}</b>{goldenText}
            </div>
          )}

          {attachedDRs.length > 0 && (
            <div style={{ marginBottom: 6, paddingTop: 4, borderTop: '1px solid rgba(216,180,254,0.28)' }}>
              <div style={{ color: '#d8b4fe', fontWeight: 800, marginBottom: 2 }}>☠ {t('附加亡语：', 'Attached Deathrattles:')}</div>
              {attachedDRs.map((desc, idx) => (
                <div key={idx} style={{ color: '#f3e8ff', lineHeight: 1.38, marginBottom: 2 }}>
                  • {desc}
                </div>
              ))}
            </div>
          )}

          {m.permanentEnchantments.length > 0 && (
            <div style={{ marginBottom: 6, paddingTop: 4, borderTop: '1px solid rgba(255,255,255,0.12)' }}>
              <div style={{ color: '#86efac', fontWeight: 800, marginBottom: 2 }}>{t('已叠加增益：', 'Applied Buffs:')}</div>
              <div style={{ color: '#d1d5db' }}>{t('基础：', 'Base: ')}{m.baseAttack}/{m.baseHealth}</div>
              {m.permanentEnchantments.slice(0, 6).map((e) => (
                <div key={e.id} style={{ color: '#bbf7d0' }}>
                  {e.sourceName}: {e.attack >= 0 ? `+${e.attack}` : e.attack}/{e.health >= 0 ? `+${e.health}` : e.health}
                  {e.keywords?.length ? ` (${e.keywords.map((k) => locKeyword(k, lang)).join('/')})` : ''}
                </div>
              ))}
              {m.permanentEnchantments.length > 6 && (
                <div style={{ color: '#9ca3af' }}>
                  {t(`...等另外 ${m.permanentEnchantments.length - 6} 条增益`, `...and ${m.permanentEnchantments.length - 6} more`)}
                </div>
              )}
            </div>
          )}

          {st.keywords.length > 0 && (
            <div style={{ marginBottom: 6, paddingTop: 4, borderTop: '1px solid rgba(255,255,255,0.12)', fontSize: 10.5 }}>
              {st.keywords.map((k) => (
                <div key={k}>
                  <b style={{ color: '#fde047' }}>{locKeyword(k, lang)}: </b>
                  {lang === 'en' ? (KEYWORD_DESC_EN[k] ?? '') : (KEYWORD_DESC_ZH[k] ?? '')}
                </div>
              ))}
            </div>
          )}

          {rem !== undefined && max !== undefined && (
            <div style={{ fontSize: 11, fontWeight: 800, color: rem <= 2 ? '#fca5a5' : '#a3e635' }}>
              {t(`公共牌池剩余：${rem} / ${max} 张`, `Shared Pool Left: ${rem} / ${max}`)}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
