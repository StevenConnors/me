import { expect, test, type APIRequestContext } from '@playwright/test';

test('two of three players can show a folded hand after play ends', async ({page, browser, request}) => {
  const second = await browser.newPage({viewport:{width:360,height:640}});
  const errors: string[] = [];
  for (const seat of [page, second]) seat.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width:390, height:844});
  const post = async (api: APIRequestContext, data: object) => {
    const result = await api.post('/api/poker', {data});
    expect(result.ok()).toBe(true);
    return result.json();
  };
  try {
    const {id} = await post(request, {kind:'create', name:'Aya'});
    await post(page.request, {kind:'join', id, name:'Rei'});
    const lobby = await post(second.request, {kind:'join', id, name:'Ken'});
    const dealt = await post(request, {kind:'deal', variant:'holdem', id, version:lobby.version});
    const cards: string[] = dealt.seats[0].cards;
    const vote = {kind:'requestShow', handNumber:1, target:0, id, version:dealt.version};
    const early = await page.request.post('/api/poker', {data:vote});
    expect(early.ok()).toBe(false);
    const folded = await post(request, {kind:'fold', id, version:dealt.version});
    const end = await post(page.request, {kind:'fold', id, version:folded.version});
    expect(end.seats[0].cards).toEqual([]);
    await Promise.all([page,second].map(seat => seat.goto('/poker?room=' + id)));
    const button = (seat: typeof page) => seat.getByRole('button', {name:/Request Aya to show/});
    await button(page).click({timeout:10000});
    await expect(button(page)).toBeDisabled();
    await expect(button(second)).toContainText('1/2');
    const duplicate = await page.request.post('/api/poker', {data:{...vote, version:end.version}});
    expect(duplicate.ok()).toBe(false);
    const read = {kind:'read',id};
    const hidden = await post(second.request, read);
    expect(hidden.seats[0].cards).toEqual([]);
    await test.info().attach('e2e-fixture-vote.png', {body:await second.screenshot(), contentType:'image/png'});
    await button(second).click();
    for (const seat of [page,second]) {
      for (const card of cards) await expect(seat.getByLabel(card, {exact:true})).toBeInViewport();
      await expect(button(seat)).toHaveCount(0);
      expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    const visible = await post(page.request, read);
    expect(visible.seats[0].cards).toEqual(cards);
    expect(visible.seats[1].shown).toEqual([]);
    await test.info().attach('e2e-fixture-majority.png', {body:await page.screenshot(), contentType:'image/png'});
    await test.info().attach('e2e-fixture-vote.json', {
      body: JSON.stringify([hidden.seats[0].cards, visible.seats[0].cards]), contentType:'application/json',
    });
    await page.getByRole('button', {name:/Deal hand/}).click({timeout:12000});
    await expect(page.getByText('preflop', {exact:true})).toBeVisible();
    const stale = await second.request.post('/api/poker', {data:vote});
    expect(stale.ok()).toBe(false);
    expect((await post(second.request, read)).seats[0].cards).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await second.close();
  }
});

test('simultaneous requests from half the players preserve a partial reveal', async ({playwright, request, baseURL}) => {
  const others = await Promise.all(['B','C','D','Late'].map(() => playwright.request.newContext({baseURL})));
  const [b,c,d,late] = others;
  const post = (api: APIRequestContext, data: object) => api.post('/api/poker', {data});
  try {
    const {id} = await (await post(request, {kind:'create', name:'A'})).json();
    const send = async (api: APIRequestContext, data: object) => {
      const response = await post(api, {id, ...data});
      expect(response.ok()).toBe(true);
      return response.json();
    };
    for (const api of [b,c,d]) await send(api, {kind:'join',name:'Player' + others.indexOf(api)});
    const lobby = await send(request, {kind:'read'});
    const dealt = await send(request, {kind:'deal', variant:'omaha', version:lobby.version});
    let version = dealt.version;
    for (const api of [d,request,b]) version = (await send(api, {kind:'fold',version})).version;
    await send(request, {kind:'show', index:1, version});
    const joined = await send(late, {kind:'join',name:'Late'});
    const vote = {kind:'requestShow', target:0, handNumber:1, version:joined.version};
    for (const api of [late,request]) expect((await post(api, {id,...vote})).ok()).toBe(false);
    await Promise.all([b,c].map(api => send(api, vote)));
    const half = await send(d, {kind:'read'});
    expect(half.seats[0].cards).toEqual([dealt.seats[0].cards[1]]);
    expect(half.seats[0].showVote).toEqual({count:2, needed:3, requested:false});
    const majority = await send(d, vote);
    expect(majority.seats[0].cards).toEqual(dealt.seats[0].cards);
    expect(majority.seats[1].cards).toEqual([]);
  } finally {
    await Promise.all(others.map(api => api.dispose()));
  }
});
