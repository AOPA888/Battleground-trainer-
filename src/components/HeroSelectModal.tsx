import React, { useState } from 'react';
import type { ActiveCatalog } from '../engine/types';
import { locHeroName, locHeroPowerName, locHeroPowerText, useLanguage } from '../i18n';
import { CardArt } from './CardArt';
import { HeroPlaque } from './HeroPlaque';

interface HeroSelectModalProps {
  heroIds: string[];
  catalog: ActiveCatalog;
  onSelect: (heroId: string) => void;
}

export const HeroSelectModal: React.FC<HeroSelectModalProps> = ({ heroIds, catalog, onSelect }) => {
  const { lang, t } = useLanguage();
  const [selectedId, setSelectedId] = useState<string>(heroIds[0] ?? '');
  const selectedHero = catalog.heroById[selectedId];

  return (
    <div className="modal-backdrop">
      <div className="modal-box" style={{ maxWidth: 980, padding: '18px 22px', textAlign: 'center' }}>
        <h2 style={{ color: '#fde047', fontSize: 24, fontWeight: 900, letterSpacing: 2, textShadow: '0 2px 8px #000' }}>
          {t('选择你的英雄', 'Choose Your Hero')}
        </h2>
        <div style={{ fontSize: 12, color: '#c9b591', marginTop: 4 }}>
          {t(
            '单击选中英雄预览技能，双击或点击下方「确认」立即开战（官方 Patch 37.2 护甲与技能）',
            'Click a hero to preview their Hero Power; double-click or click Confirm below to start (Official Patch 37.2 Armor & Hero Powers)',
          )}
        </div>

        <div className="hs-hero-select-grid">
          {heroIds.map((id) => {
            const h = catalog.heroById[id];
            if (!h) return null;
            const isSel = id === selectedId;
            const hName = locHeroName(h.id, h.name, lang);
            const hpName = locHeroPowerName(h.id, h.heroPowerName, lang);
            const hpText = locHeroPowerText(h.id, h.heroPowerText, lang);
            return (
              <div
                key={id}
                className={`hs-hero-select-card ${isSel ? 'selected' : ''}`}
                onClick={() => setSelectedId(id)}
                onDoubleClick={() => onSelect(id)}
              >
                <HeroPlaque cardId={h.id} name={hName} health={h.health} armor={h.armor} size="lg" />

                <div
                  style={{
                    marginTop: 8,
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '6px 8px',
                    borderRadius: 10,
                    background: isSel ? 'rgba(245, 185, 58, 0.16)' : 'rgba(0,0,0,0.34)',
                    border: `1px solid ${isSel ? '#fde047' : 'rgba(197,150,66,0.32)'}`,
                    textAlign: 'left',
                  }}
                >
                  <div style={{ width: 34, height: 34, borderRadius: '50%', overflow: 'hidden', border: '2px solid #c59642', flexShrink: 0 }}>
                    <CardArt cardId={h.heroPowerId ?? h.id} name={hpName} />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 800, color: '#fde047' }}>
                      {hpName} ({h.heroPowerCost} {t('费', 'Cost')})
                    </div>
                    <div style={{ fontSize: 10, color: '#e5e7eb', whiteSpace: 'pre-wrap', lineHeight: 1.32, marginTop: 2 }}>
                      {hpText}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <button
          className="btn-primary"
          style={{ padding: '11px 42px', fontSize: 16, borderRadius: 999 }}
          disabled={!selectedHero}
          onClick={() => selectedHero && onSelect(selectedHero.id)}
        >
          {t('确认选择：', 'Confirm: ')}
          {selectedHero ? locHeroName(selectedHero.id, selectedHero.name, lang) : ''}
        </button>
      </div>
    </div>
  );
};
