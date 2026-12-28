import localFont from 'next/font/local';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import Poker from './Poker';
import s from './poker.module.css';

const display = localFont({
  src: '../../node_modules/@expo-google-fonts/barlow-condensed/900Black_Italic/BarlowCondensed_900Black_Italic.ttf',
  variable: '--arcade',
});

export const metadata: Metadata = {
  title: 'Nakano Poker',
  description: 'A private table for up to six friends. Play Texas Hold’em, Omaha, Pineapple and bomb pots.',
  robots: { index: false },
  openGraph: { title: 'Nakano Poker', description: 'Take a seat at my table. Dealer’s choice.' },
};

export default function PokerPage() {
  return (
    <main className={display.variable + ' ' + s.scene}>
      <Suspense fallback={<p>Opening table…</p>}>
        <Poker />
      </Suspense>
    </main>
  );
}
