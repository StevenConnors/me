import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BetBoard } from '@/components/bets/BetBoard';
import styles from '@/components/bets/bets.module.css';
import { loadBetBoard } from '@/lib/bets/repository';
import { BetGroupIdSchema, serializeBet, serializeBetGroup } from '@/lib/bets/schemas';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ groupId: string }> };

async function loadSharedBoard(groupId: string) {
  if (!BetGroupIdSchema.safeParse(groupId).success) return null;
  return loadBetBoard(groupId);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const board = await loadSharedBoard((await params).groupId);
  return {
    title: board ? `${board.group.name} bets` : 'Not found',
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export default async function SharedBetsPage({ params }: Props) {
  const board = await loadSharedBoard((await params).groupId);
  if (!board) notFound();
  return (
    <main className={styles.page}>
      <BetBoard group={serializeBetGroup(board.group)} initialBets={board.bets.map(serializeBet)} />
    </main>
  );
}
