const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const sentry = dsn && process.env.NEXT_PUBLIC_SENTRY_E2E_TEST_MODE !== '1'
  ? import('@sentry/nextjs').then((sdk) => {
      sdk.init({
        dsn,
        environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
        tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1,
      });
      return sdk;
    })
  : undefined;

export function onRouterTransitionStart(href: string, navigationType: string) {
  void sentry?.then((sdk) => sdk.captureRouterTransitionStart(href, navigationType));
}
