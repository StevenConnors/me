'use client';

import React, { useEffect } from 'react';

import { ErrorFallback } from '@/components/errors/ErrorFallback';

export default function GlobalErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    void import('@sentry/nextjs').then((Sentry) => Sentry.captureException(error));
  }, [error]);

  return (
    <html lang="en">
      <body>
        <ErrorFallback reset={() => {
          reset();
          window.location.reload();
        }} />
      </body>
    </html>
  );
}
