import type { Metadata } from 'next';

import { CrapsLobby } from '@/components/craps/CrapsLobby';
import styles from '@/components/craps/craps.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'House Craps — Multiplayer Table',
  description: 'Play craps with friends using live rooms, voice bets, and automatic payouts.',
  robots: { index: false, follow: false },
};

export default function CrapsPage() {
  return (
    <main className={styles.page}>
      <CrapsLobby />
    </main>
  );
}
