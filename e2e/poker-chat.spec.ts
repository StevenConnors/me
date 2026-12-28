import { expect, test } from '@playwright/test';

test('table chat preserves a pending raise and stays private to seated players', async ({page, browser, request}) => {
  test.setTimeout(60_000);
  const friend = await browser.newPage({viewport: {width: 360, height: 640}});
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto('/poker');
    await page.getByLabel('Your name').fill('June');
    await page.getByRole('button', {name: 'Create table'}).click();
    await expect(page).toHaveURL(/poker\?room=/, {timeout: 20000});
    const id = new URL(page.url()).searchParams.get('room');
    await friend.goto(page.url());
    await friend.getByLabel('Your name').fill('Rei');
    await friend.getByRole('button', {name: 'Join table'}).click();
    await page.getByRole('button', {name: /Deal hand/}).click();
    await page.getByRole('button', {name: 'Add 5 chips',exact:true}).click();
    const raise = page.getByRole('button', {name: /Raise to/});
    await expect(raise).toHaveText('Raise to 5');
    const amount = await raise.innerText();
    await friend.getByRole('button', {name: /Table chat/}).click({timeout: 5000});
    await friend.getByLabel('Message the table').fill('Nice hand, 中野!');
    await friend.getByRole('button', {name: 'Send'}).click();
    await page.getByRole('button', {name: 'Table chat, 1 unread'}).click();
    await expect(page.getByRole('log')).toContainText('Nice hand, 中野!');
    await expect(page.getByRole('log')).toContainText('Rei');
    const read = await request.post('/api/poker', {data: {kind: 'read', id}});
    expect(await read.text()).not.toContain('Nice hand');
    const outsider = await request.post('/api/poker', {data: {kind: 'chat', id, messageId: crypto.randomUUID(), text: 'Hello'}});
    expect(outsider.status()).toBe(403);
    await page.getByLabel('Message the table').fill('Thanks!');
    await page.getByLabel('Message the table').press('Enter');
    await expect(friend.getByRole('log')).toContainText('Thanks!');
    const panel = friend.getByRole('region', {name: 'Table chat'});
    const opponent = friend.locator('span').filter({hasText: /^June$/}).locator('..');
    expect(await opponent.evaluate(el => el.getBoundingClientRect().right))
      .toBeLessThanOrEqual(await panel.evaluate(el => el.getBoundingClientRect().left));
    const pot = friend.getByText('preflop', {exact: true}).locator('..');
    expect(await panel.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(await pot.evaluate(el => el.getBoundingClientRect().top));
    await test.info().attach('e2e-fixture-chat.png', {body: await friend.screenshot(), contentType: 'image/png'});
    await expect(raise).toBeInViewport();
    expect(await raise.innerText()).toBe(amount);
    await raise.click();
    await expect(friend.getByRole('button', {name: /^Call/})).toBeEnabled();
    await friend.reload();
    await friend.getByRole('button', {name: /Table chat/}).click();
    await expect(friend.getByRole('log')).toContainText('Thanks!');
  } finally {
    await friend.close();
  }
});

test('opening chat keeps the upper seats’ revealed cards visible', async ({page, request}) => {
  const post = async (data: object) => {
    const response = await request.post('/api/poker', {data});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const {id} = await post({kind: 'create', name: 'Aya'});
  const joined = await page.request.post('/api/poker', {data: {kind: 'join', id, name: 'Rei'}});
  const lobby = await post({kind: 'bot', id, version: (await joined.json()).version});
  const dealt = await post({kind: 'deal', id, version: lobby.version, variant: 'holdem'});
  const folded = await post({kind: 'fold', id, version: dealt.version});
  const last = await page.request.post('/api/poker', {data: {kind: 'fold', id, version: folded.version}});
  await post({kind: 'show', id, version: (await last.json()).version});
  // Exercise the compact spectator label without depending on a random all-in result.
  const read = await page.request.post('/api/poker', {data: {kind: 'read', id}});
  const result = await read.json();
  result.seats[0].stack = 0;
  result.seats[0].observing = true;
  await page.route('**/api/poker', route => route.fulfill({json: result}));
  await page.setViewportSize({width: 360, height: 640});
  await page.goto('/poker?room=' + id);
  await page.getByRole('button', {name: 'Table chat'}).click();
  for (const card of dealt.seats[0].cards) {
    const shown = page.getByLabel(card, {exact: true});
    await expect(shown).toBeInViewport({timeout: 3000});
    await expect.poll(() => shown.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(bounds.left + 4, bounds.top + 5));
    }), {timeout: 2000}).toBe(true);
  }
  await test.info().attach('e2e-fixture-chat-reveal.png', {body: await page.screenshot(), contentType: 'image/png'});
});

test('a message retry racing the deal posts once under the authenticated name', async ({request}) => {
  const post = (data: object) => request.post('/api/poker', {data});
  const {id, version} = await (await post({kind: 'create', name: 'Aya'})).json();
  const lobby = await (await post({kind: 'bot', id, version})).json();
  const message = {kind: 'chat', id, messageId: crypto.randomUUID(), name: 'Mochi', text: 'Good luck'};
  const results = await Promise.all([
    post(message), post(message), post({kind: 'deal', id, version: lobby.version, variant: 'holdem'}),
  ]);
  expect(results.map(result => result.status())).toEqual([200, 200, 200]);
  const hand = await (await post({kind: 'read', id})).json();
  expect(hand.version).toBe(lobby.version + 1);
  expect(hand.chat.messages).toEqual([expect.objectContaining({name: 'Aya', text: 'Good luck'})]);
  expect((await post({...message, text: '   '})).status()).toBe(400);
  expect((await post({...message, text: 'a'.repeat(241)})).status()).toBe(400);
});
