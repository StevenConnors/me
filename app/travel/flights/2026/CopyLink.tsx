'use client';

import { useState } from 'react';

export function CopyLink() {
  const [status, setStatus] = useState('Copy link');

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setStatus('Link copied');
    } catch {
      setStatus('Copy from address bar');
    }
  }

  return <button type="button" aria-live="polite" onClick={copy}>{status}</button>;
}
