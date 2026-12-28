import { test, expect, type APIRequestContext } from '@playwright/test';

test('an invitation grants a new seat and concurrent bets commit once', async ({ request, playwright }) => {
  const guest = await playwright.request.newContext();
  const url = new URL('/api/poker', test.info().project.use.baseURL).href;
  const post = (client: APIRequestContext, data: object) => client.post(url, { data });
  try {
    const created = await post(request, { kind: 'create', name: 'June' });
    expect(created.status()).toBe(200);
    const { id } = await created.json();
    const read = async (client: APIRequestContext) => (await post(client, { id, kind: 'read' })).json();
    expect((await read(guest)).me).toBe(-1);
    const joined = await post(guest, { kind: 'join', id, name: 'Rei' });
    const { version, seats } = await joined.json();
    expect(seats.map((seat: {stack: number}) => seat.stack)).toEqual([200, 200]);
    const deal = { kind: 'deal', id, version, variant: 'holdem' };
    expect((await post(guest, deal)).status()).toBe(403);
    expect((await post(request, deal)).ok()).toBe(true);
    const view = await read(request);
    expect(view.seats[0].cards).toHaveLength(2);
    expect(view.seats[1].cards).toEqual([]);
    const other = await read(guest);
    expect(other.seats[0].cards).toEqual([]);
    expect(other.seats[1].cards).toHaveLength(2);
    expect(JSON.stringify(other)).not.toMatch(/deck|token|secret/i);
    const call = { kind: 'call', id, version: view.version };
    const results = await Promise.all([post(request, call), post(request, call)]);
    expect(results.map(r => r.status()).sort()).toEqual([200, 409]);
    const turn = await read(guest);
    expect(turn.actor).toBe(1);
    const show = { id, kind: 'show', index: 1 };
    expect((await post(guest, { ...show, version: turn.version })).ok()).toBe(false);
    const folded = await (await post(guest, { id, kind: 'fold', version: turn.version })).json();
    expect((await read(request)).seats[1].cards).toEqual([]);
    expect((await post(guest, { ...deal, version: folded.version })).status()).toBe(409);
    const shown = await (await post(guest, { ...show, version: folded.version })).json();
    expect((await read(request)).seats[1].cards).toEqual([other.seats[1].cards[1]]);
    expect((await post(guest, { id, kind: 'show', version: shown.version })).ok()).toBe(true);
    expect((await read(request)).seats[1].cards).toEqual(other.seats[1].cards);
  } finally {
    await guest.dispose();
  }
});
