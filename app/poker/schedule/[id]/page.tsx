import type { Metadata } from 'next';
import Link from 'next/link';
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
    return (
      <main className={s.scene}>
        <div className={s.container}>
          <section className={s.panel}>
            <h1 className={s.resultsHeading}>Schedule not found</h1>
            <p className={s.resultsSubtext}>
              This poker schedule link doesn’t exist or may have been removed.
            </p>
            <div className={s.actionsRow}>
              <Link href="/poker/schedule" className={`${s.goldButton} ${s.linkButton}`}>
                Create a new schedule
              </Link>
              <Link href="/poker" className={`${s.button} ${s.linkButton}`}>
                Back to Nakano Poker
              </Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className={s.scene}>
      <Suspense fallback={<div className={s.container}>Loading schedule…</div>}>
        <ScheduleRoom initialSchedule={schedule} />
      </Suspense>
    </main>
  );
}
