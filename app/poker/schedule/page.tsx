import type { Metadata } from 'next';
import { CreateSchedule } from './CreateSchedule';
import s from './schedule.module.css';

export const metadata: Metadata = {
  title: 'Poker Schedule — Nakano Poker',
  description: 'Pick which days you and your friends are free to play poker.',
  robots: { index: false },
};

export default function PokerSchedulePage() {
  return (
    <main className={s.scene}>
      <CreateSchedule />
    </main>
  );
}
