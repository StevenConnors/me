import { notFound } from 'next/navigation';

import { isE2ETestMode } from '@/lib/e2e/test-mode';

import { ErrorBoundaryFixture } from './ErrorBoundaryFixture';

export const dynamic = 'force-dynamic';

export default function ErrorBoundaryFixturePage() {
  if (!isE2ETestMode()) notFound();

  return <ErrorBoundaryFixture />;
}
