import type { BeforeSendEvent } from '@vercel/analytics/next';

const PARSE_BASE = 'https://analytics.invalid';
const SHARE_LINK_PATHS = [
  { prefix: '/trips/', placeholder: '/trips/[tripId]' },
  { prefix: '/bets/', placeholder: '/bets/[groupId]' },
  { prefix: '/poker/schedule/', placeholder: '/poker/schedule/[id]' },
];

/**
 * Drops admin page views so Web Analytics only reports public traffic, and
 * hides trip and bet group ids because those links grant edit access.
 */
export function allowPublicProductionPageview(event: BeforeSendEvent): BeforeSendEvent | null {
  let url: URL;
  try {
    url = new URL(event.url, PARSE_BASE);
  } catch {
    return event;
  }
  if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return null;
  const shared = SHARE_LINK_PATHS.find(({ prefix }) => url.pathname.startsWith(prefix));
  if (!shared) return event;
  return { ...event, url: url.origin === PARSE_BASE ? shared.placeholder : `${url.origin}${shared.placeholder}` };
}
