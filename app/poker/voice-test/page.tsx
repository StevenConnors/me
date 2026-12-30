import type { Metadata } from 'next';
import VoiceTest from './VoiceTest';
import s from './voice-test.module.css';

export const metadata: Metadata = {
  title: 'Voice Bet STT Sandbox',
  description: 'Standalone speech-to-text test page for poker voice betting.',
  robots: { index: false },
};

export default function PokerVoiceTestPage() {
  return (
    <main className={s.page}>
      <VoiceTest />
    </main>
  );
}
