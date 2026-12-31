import { describe, expect, it } from 'vitest';

import { allowPublicProductionPageview } from '@/lib/analytics/public-pageview';

const event = (url: string) => ({ type: 'pageview' as const, url });

describe('allowPublicProductionPageview', () => {
  it('drops admin page views', () => {
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/admin'))).toBeNull();
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/admin/analytics?x=1'))).toBeNull();
    expect(allowPublicProductionPageview(event('/admin/journeys'))).toBeNull();
  });

  it('keeps public page views, including paths that only start with "admin"', () => {
    for (const url of ['https://yujitanaka.com/', 'https://yujitanaka.com/photos', 'https://yujitanaka.com/administrator', '/stories/a']) {
      expect(allowPublicProductionPageview(event(url))).toEqual(event(url));
    }
  });

  it('hides trip ids, which grant edit access', () => {
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/trips/k3F9x2AbCdEfGhIjKlMnOp?a=1#x'))).toEqual(event('https://yujitanaka.com/trips/[tripId]'));
    expect(allowPublicProductionPageview(event('/trips/k3F9x2AbCdEfGhIjKlMnOp'))).toEqual(event('/trips/[tripId]'));
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/tripsy'))).toEqual(event('https://yujitanaka.com/tripsy'));
  });

  it('hides bet group ids, which grant edit access', () => {
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/bets/k3F9x2AbCdEfGhIjKlMnOp?a=1#x'))).toEqual(event('https://yujitanaka.com/bets/[groupId]'));
    expect(allowPublicProductionPageview(event('/bets/k3F9x2AbCdEfGhIjKlMnOp'))).toEqual(event('/bets/[groupId]'));
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/betsy'))).toEqual(event('https://yujitanaka.com/betsy'));
  });

  it('hides poker schedule ids, which grant edit access', () => {
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/poker/schedule/abc12345?created=1'))).toEqual(event('https://yujitanaka.com/poker/schedule/[id]'));
    expect(allowPublicProductionPageview(event('/poker/schedule/abc12345'))).toEqual(event('/poker/schedule/[id]'));
    expect(allowPublicProductionPageview(event('https://yujitanaka.com/poker/schedule'))).toEqual(event('https://yujitanaka.com/poker/schedule'));
  });

  it('keeps events whose URL cannot be parsed', () => {
    expect(allowPublicProductionPageview(event('http://['))).toEqual(event('http://['));
  });
});
