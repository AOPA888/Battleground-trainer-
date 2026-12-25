import React, { useEffect, useState } from 'react';
import { TRIBE_COLORS } from '../engine/constants';
import artIdsRaw from '../data/art-ids.json';

const BASE_URL = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
const EXISTING_ART_IDS = new Set<string>(artIdsRaw as string[]);
const FAILED_ART_IDS = new Set<string>();

interface CardArtProps {
  cardId: string;
  name: string;
  tribe?: string;
  className?: string;
}

export const CardArt: React.FC<CardArtProps> = ({ cardId, name, tribe = 'NEUTRAL', className }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [cardId]);

  if (failed || !cardId || !EXISTING_ART_IDS.has(cardId) || FAILED_ART_IDS.has(cardId)) {
    const color = TRIBE_COLORS[tribe] ?? '#64748b';
    const initial = (name || '?').slice(0, 2);
    return (
      <div
        className={className}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: `radial-gradient(circle at 30% 25%, ${color}, #1c130c 85%)`,
          color: '#fef3c7',
          fontWeight: 900,
          fontSize: 18,
          letterSpacing: 1,
        }}
      >
        {initial}
      </div>
    );
  }

  return (
    <img
      src={`${BASE_URL}art/${cardId}.jpg`}
      alt={name}
      className={className}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => {
        FAILED_ART_IDS.add(cardId);
        setFailed(true);
      }}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      }}
    />
  );
};
