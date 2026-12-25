import React, { useEffect, useRef, useState } from 'react';
import { TRIBE_COLORS } from '../engine/constants';
import artIdsRaw from '../data/art-ids.json';

const BASE_URL = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
const EXISTING_ART_IDS = new Set<string>(artIdsRaw as string[]);
const FAILED_ART_IDS = new Set<string>();
const LOADED_ART_IDS = new Set<string>();

// Global concurrency gate to prevent bursting HTTP requests to Tencent CloudBase / CDN
const MAX_CONCURRENT_ART_LOADS = 6;
let activeLoads = 0;
const loadQueue: Array<() => void> = [];

function scheduleArtSlot(start: () => void): () => void {
  let cancelled = false;
  let started = false;
  const run = () => {
    if (cancelled) return;
    started = true;
    activeLoads += 1;
    start();
  };
  if (activeLoads < MAX_CONCURRENT_ART_LOADS) {
    run();
  } else {
    loadQueue.push(run);
  }
  return () => {
    cancelled = true;
    if (!started) {
      const idx = loadQueue.indexOf(run);
      if (idx >= 0) loadQueue.splice(idx, 1);
    }
  };
}

function releaseArtSlot(): void {
  if (activeLoads > 0) activeLoads -= 1;
  while (activeLoads < MAX_CONCURRENT_ART_LOADS && loadQueue.length > 0) {
    const next = loadQueue.shift();
    if (next) next();
  }
}

interface CardArtProps {
  cardId: string;
  name: string;
  tribe?: string;
  className?: string;
}

export const CardArt: React.FC<CardArtProps> = ({ cardId, name, tribe = 'NEUTRAL', className }) => {
  const [failed, setFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(() => !cardId || LOADED_ART_IDS.has(cardId) || typeof IntersectionObserver === 'undefined');
  const [allowedToLoad, setAllowedToLoad] = useState(() => Boolean(cardId && LOADED_ART_IDS.has(cardId)));
  const holderRef = useRef<HTMLDivElement | null>(null);
  const slotHeldRef = useRef(false);

  useEffect(() => {
    if (slotHeldRef.current) {
      slotHeldRef.current = false;
      releaseArtSlot();
    }
    setFailed(false);
    if (LOADED_ART_IDS.has(cardId)) {
      setNearViewport(true);
      setAllowedToLoad(true);
    } else {
      setNearViewport(typeof IntersectionObserver === 'undefined');
      setAllowedToLoad(false);
    }
  }, [cardId]);

  useEffect(() => {
    if (nearViewport || !cardId || !EXISTING_ART_IDS.has(cardId) || FAILED_ART_IDS.has(cardId)) return;
    const el = holderRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearViewport(true);
          io.disconnect();
        }
      },
      { rootMargin: '160px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [nearViewport, cardId]);

  useEffect(() => {
    if (!nearViewport || allowedToLoad || failed || !cardId || !EXISTING_ART_IDS.has(cardId) || FAILED_ART_IDS.has(cardId)) {
      return;
    }
    const cancel = scheduleArtSlot(() => {
      slotHeldRef.current = true;
      setAllowedToLoad(true);
    });
    return () => {
      cancel();
      if (slotHeldRef.current) {
        slotHeldRef.current = false;
        releaseArtSlot();
      }
    };
  }, [nearViewport, allowedToLoad, failed, cardId]);

  const releaseIfHeld = () => {
    if (slotHeldRef.current) {
      slotHeldRef.current = false;
      releaseArtSlot();
    }
  };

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

  if (!allowedToLoad) {
    const color = TRIBE_COLORS[tribe] ?? '#3b2d1f';
    return (
      <div
        ref={holderRef}
        className={className}
        style={{
          width: '100%',
          height: '100%',
          background: `radial-gradient(circle at 35% 30%, ${color}66, #1a120b 88%)`,
        }}
      />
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
      onLoad={() => {
        LOADED_ART_IDS.add(cardId);
        releaseIfHeld();
      }}
      onError={() => {
        FAILED_ART_IDS.add(cardId);
        releaseIfHeld();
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
