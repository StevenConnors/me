import { useState } from 'react';
import s from './poker.module.css';

const suits: Record<string, string> = { h: '♥', d: '♦', s: '♠', c: '♣' };

export function Card({ card, flip = false }: { card: string; flip?: boolean }) {
  // Changing streets must not restart the animation of a card already on the felt.
  const [turnOver] = useState(flip);
  if (!card) return <span className={s.back} />;
  const rank = card[0];
  const suit = card[1];
  return (
    <span className={s.card} data-flip={turnOver} data-red={suit === 'h' || suit === 'd'} aria-label={card}>
      {rank === 'T' ? '10' : rank}<span>{suits[suit]}</span>
    </span>
  );
}

export function Avatar({ index }: { index: number }) {
  const slot = ((index % 6) + 6) % 6;
  const backgroundPosition = (slot % 3) * 50 + '% ' + Math.floor(slot / 3) * 100 + '%';
  return <span aria-hidden="true" className={s.avatar} style={{ backgroundPosition }} />;
}

export function Logo() {
  return <span className={s.brand}>NAKANO <b>POKER</b></span>;
}
