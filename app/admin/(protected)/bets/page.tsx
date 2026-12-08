import styles from '@/app/admin/admin.module.css';
import { CopyableLink } from '@/components/trips/ShareLink';
import { BetRepository, type BetGroupCounts } from '@/lib/bets/repository';
import type { BetGroupRecord } from '@/lib/bets/schemas';
import { NewBetGroupForm } from './NewBetGroupForm';

export const dynamic = 'force-dynamic';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export default async function BetGroupsPage() {
  let groups: BetGroupRecord[] = [];
  let counts = new Map<string, BetGroupCounts>();
  let loadError = false;
  try {
    const repository = await BetRepository.connect();
    groups = await repository.listGroups();
    counts = await repository.countsByGroup(groups.map((group) => group._id));
  } catch (error) {
    console.error('Unable to list bet groups', error);
    loadError = true;
  }

  return (
    <>
      <p className={styles.eyebrow}>Friendly bets</p>
      <h1 className={styles.title}>Bets</h1>
      <p className={styles.lede}>Each group gets its own private link. Share it with friends: anyone holding it types their name to start a bet, take a side or settle one.</p>
      {loadError ? (
        <section className={`${styles.panel} ${styles.error}`}>
          <p className={styles.empty}>Bet groups could not be loaded from MongoDB. Reload to try again.</p>
        </section>
      ) : groups.length ? (
        <section className={styles.journeyList} aria-label="Bet groups" style={{ marginTop: 44 }}>
          {groups.map((group) => {
            const groupCounts = counts.get(group._id) ?? { betCount: 0, openCount: 0 };
            return (
              <article key={group._id} className={styles.journeyCard} aria-label={group.name}>
                <a href={`/bets/${group._id}`} className={styles.journeyEditorLink}>
                  <span className={styles.journeyCardTitle}>{group.name}</span>
                </a>
                <footer className={styles.journeyCardFooter} style={{ flexWrap: 'wrap' }}>
                  <span className={styles.journeyCardDetails}>
                    <span>{plural(groupCounts.betCount, 'bet')}</span>
                    <span>{groupCounts.openCount} open</span>
                  </span>
                  <CopyableLink path={`/bets/${group._id}`} />
                </footer>
              </article>
            );
          })}
        </section>
      ) : null}
      <NewBetGroupForm />
    </>
  );
}
