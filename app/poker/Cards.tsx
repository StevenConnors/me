import s from './poker.module.css';

const suits: Record<string, string> = { h: '♥', d: '♦', s: '♠', c: '♣' };

export function Card({ card }: { card: string }) {
  if (!card) return <span className={s.back} />;
  const rank = card[0];
  const suit = card[1];
  return (
    <span className={s.card} data-red={suit === 'h' || suit === 'd'} aria-label={card}>
      {rank === 'T' ? '10' : rank}<span>{suits[suit]}</span>
    </span>
  );
}

export function Avatar({ index }: { index: number }) {
  const backgroundPosition = (index % 3) * 50 + '% ' + Math.floor(index / 3) * 100 + '%';
  return <span aria-hidden="true" className={s.avatar} style={{ backgroundPosition }} />;
}

export function Logo() {
  return <span className={s.brand}>NAKANO <b>POKER</b></span>;
}
