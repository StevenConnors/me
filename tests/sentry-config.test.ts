import { init } from '@sentry/nextjs';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ init: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

it.each([
  { runtime: 'Node.js', load: () => import('../sentry.server.config') },
  { runtime: 'Edge', load: () => import('../sentry.edge.config') },
])('$runtime initializes Sentry only for a configured, non-test runtime', async ({ load }) => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('E2E_TEST_MODE', '1');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('SENTRY_DSN', '');
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
  await load();
  expect(init).not.toHaveBeenCalled();

  vi.resetModules();
  const dsn = 'https://fixture@sentry.invalid/1';
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn);
  vi.stubEnv('NODE_ENV', 'development');
  await load();
  expect(init).not.toHaveBeenCalled();

  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  await load();
  expect(init).toHaveBeenCalledExactlyOnceWith({ dsn, environment: 'preview', tracesSampleRate: 0.1 });
});
