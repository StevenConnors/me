import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { getSchedule } from '@/lib/poker-schedule/repository';
import { ScheduleRoom } from '../ScheduleRoom';
import s from '../schedule.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Poker Schedule — Nakano Poker',
  description: 'Mark the days you are free to play poker.',
  robots: { index: false },
};

export default async function PokerScheduleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const schedule = await getSchedule(id);

  if (!schedule) {
    notFound();
  }

  return (
    <main className={s.scene}>
      <Suspense fallback={<div className={s.container}>Loading schedule…</div>}>
        <ScheduleRoom initialSchedule={schedule} />
      </Suspense>
    </main>
  );
}
