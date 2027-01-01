'use client';

import { useRouter } from 'next/navigation';
import React, { startTransition, useEffect } from 'react';

import { ErrorFallback } from '@/components/errors/ErrorFallback';

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();

  useEffect(() => {
    void import('@sentry/nextjs').then((Sentry) => Sentry.captureException(error));
  }, [error]);

  function retry() {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return <ErrorFallback reset={retry} showHome />;
}
