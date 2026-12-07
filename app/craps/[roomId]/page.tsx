import type { Metadata } from 'next';
import Link from 'next/link';

import { CrapsRoomClient } from '@/components/craps/CrapsRoomClient';
import styles from '@/components/craps/craps.module.css';
import { RoomIdSchema } from '@/lib/craps/schemas';
import { getCrapsRoom } from '@/lib/craps/store';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ roomId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const normalized = (await params).roomId.toUpperCase();
  const room = RoomIdSchema.safeParse(normalized).success
    ? await getCrapsRoom(normalized)
    : null;
  return {
    title: room ? `${room.name} (${room.roomId})` : 'Craps Table Not Found',
    robots: { index: false, follow: false },
  };
}

export default async function CrapsRoomPage({ params }: Props) {
  const normalized = (await params).roomId.toUpperCase();
  const room = RoomIdSchema.safeParse(normalized).success
    ? await getCrapsRoom(normalized)
    : null;

  if (!room) {
    return (
      <main className={styles.page}>
        <div className={styles.lobbyWrap}>
          <div className={styles.card} style={{ textAlign: 'center' }}>
            <h1 className={styles.cardTitle}>Table Not Found</h1>
            <p className={styles.rollSub} style={{ marginBottom: 16 }}>
              Room code <strong>{normalized}</strong> does not exist or has expired.
            </p>
            <Link href="/craps" className={styles.primaryBtn}>
              Back to Craps Lobby
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <CrapsRoomClient initialRoom={room} />
    </main>
  );
}
