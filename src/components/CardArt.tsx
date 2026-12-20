import React, { useEffect, useState } from 'react';
import { TRIBE_COLORS } from '../engine/constants';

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

  if (failed || !cardId) {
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
      src={`/art/${cardId}.jpg`}
      alt={name}
      className={className}
      draggable={false}
      onError={() => setFailed(true)}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
      }}
    />
  );
};
