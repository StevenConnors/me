import Link from 'next/link';
import s from '../schedule.module.css';

export default function PokerScheduleNotFound() {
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
