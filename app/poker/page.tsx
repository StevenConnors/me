import localFont from 'next/font/local';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import Poker from './Poker';
import s from './poker.module.css';

const mono = localFont({
  src: '../../node_modules/@expo-google-fonts/ibm-plex-mono/700Bold/IBMPlexMono_700Bold.ttf',
  variable: '--mono',
});

export const metadata: Metadata = {
  title: 'Nakano Poker',
  description: 'A private table for up to eight friends. Play Texas Hold’em, Omaha, Pineapple and bomb pots.',
  robots: { index: false },
  openGraph: { title: 'Nakano Poker', description: 'Join my private poker table.' },
};

export default function PokerPage() {
  return (
    <main className={mono.variable + ' ' + s.scene}>
      <Suspense fallback={<p>Opening table…</p>}>
        <Poker />
      </Suspense>
    </main>
  );
}
