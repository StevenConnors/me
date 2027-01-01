'use client';

import { useState } from 'react';

export function ErrorBoundaryFixture() {
  const [failed, setFailed] = useState(false);
  if (failed) throw new Error('Error boundary fixture');

  return <button type="button" onClick={() => setFailed(true)}>Trigger fixture error</button>;
}
