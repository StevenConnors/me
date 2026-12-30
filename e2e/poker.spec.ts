import { test, expect } from '@playwright/test';

test('returning from another app waits for a fresh table before betting', async ({page}) => {
  await page.setViewportSize({width: 360, height: 640});
  await page.goto('/poker');
  await page.getByLabel('Your name').fill('Aya');
  await page.getByRole('button', {name: 'Create table'}).click();
  await page.getByRole('button', {name: '+ Add bot'}).click();
  await page.getByRole('button', {name: /Deal hand/}).click();
  const call = page.getByRole('button', {name: 'Call 1', exact: true});
  await expect(call).toBeEnabled();
  const cards = await page.getByLabel('Your cards').innerText();
  // Headless Chromium keeps every tab visible, so dispatch the phone lifecycle explicitly.
  const switchApp = (hidden: boolean) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', {configurable: true, value});
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  const holdRead = () => page.waitForRequest(request =>
    request.url().endsWith('/api/poker') && request.postDataJSON().kind === 'read');
  let releaseOld = () => {};
  let releaseFresh = () => {};
  const old = new Promise<void>(resolve => { releaseOld = resolve; });
  const fresh = new Promise<void>(resolve => { releaseFresh = resolve; });
  let reads = 0;
  await page.route('**/api/poker', async route => {
    await (++reads === 1 ? old : fresh);
    await route.continue();
  });
  try {
    await holdRead();
    await switchApp(true);
    await switchApp(false);
    await expect(page.getByText(/Reconnecting/)).toBeVisible({timeout: 2500});
    await expect(call).toBeDisabled();
    await expect.poll(() => reads).toBe(2);
    const response = page.waitForResponse('**/api/poker');
    releaseOld();
    await response;
    await expect(call).toBeDisabled();
    releaseFresh();
    await expect(call).toBeEnabled();
    await expect(page.getByText(/Reconnecting/)).toHaveCount(0);
    expect(await page.getByLabel('Your cards').innerText()).toBe(cards);
  } finally {
    releaseOld();
    releaseFresh();
  }
});

test('a phone with a fast clock recovers the same turn after a network drop', async ({page, context}) => {
  await page.setViewportSize({width: 360, height: 640});
  await page.clock.setSystemTime(Date.now() + 5 * 60_000);
  await page.goto('/poker');
  await page.getByLabel('Your name').fill('Aya');
  await page.getByRole('button', {name: 'Create table'}).click();
  await page.getByRole('button', {name: '+ Add bot'}).click();
  await page.getByRole('button', {name: /Deal hand/}).click();
  const call = page.getByRole('button', {name: 'Call 1', exact: true});
  await expect(call).toBeEnabled();
  const cards = page.getByLabel('Your cards');
  const hand = await cards.innerText();
  await expect(page.getByText('Your turn')).toHaveText(/Your turn · 3\ds/);
  await context.setOffline(true);
  const notice = page.getByText(/Reconnecting/);
  await expect(notice).toBeVisible();
  const clock = page.getByText('Your turn');
  expect(await notice.evaluate(el => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(await clock.evaluate(el => el.getBoundingClientRect().top));
  await expect(call).toBeDisabled();
  await context.setOffline(false);
  await expect(call).toBeEnabled();
  await expect(page.getByText(/Reconnecting/)).toHaveCount(0);
  expect(await cards.innerText()).toBe(hand);
  await call.click();
  await expect(call).toHaveCount(0);
});

test('tournament players see all-in odds and agree to run twice', async ({page, browser}) => {
  test.setTimeout(75_000);
  const friend = await browser.newPage({viewport:{width:390, height:844}});
  const errors: string[] = [];
  try {
    for (const player of [page, friend]) {
      player.on('pageerror', error => errors.push(error.message));
      player.on('console', message => {
        if (message.type() === 'error') errors.push(message.text());
      });
    }
    await page.setViewportSize({width:390, height:844});
    await page.goto('/poker');
    await page.getByLabel('Your name').fill('June');
    await page.getByRole('button', {name:'Tournament'}).click({timeout:5000});
    await expect(page.getByLabel('Buy-in')).toHaveValue('200');
    await page.getByLabel('Blind levels').selectOption('5');
    await page.getByRole('button', {name:'Create table'}).click();
    await expect(page).toHaveURL(/poker\?room=/, {timeout:20000});
    await friend.goto(page.url());
    await friend.getByLabel('Your name').fill('Rei');
    await friend.getByRole('button', {name:'Join table'}).click();
    await page.getByRole('button', {name:/Deal hand/}).click();
    await page.getByRole('button', {name:'All-in', exact:true}).click();
    await expect(page.getByText(/Next 2\/3/)).toBeVisible();
    await page.getByRole('button', {name:'All-in 400'}).click();
    await friend.getByRole('button', {name:'Call 398'}).click();
    await expect(page.getByText(/\d+\.\d%/)).toHaveCount(2);
    await test.info().attach('e2e-fixture-all-in.png', {body:await page.screenshot(), contentType:'image/png'});
    await page.getByRole('button', {name:'Run it twice'}).click();
    await expect(friend.getByText(/1 of 2/)).toBeVisible();
    await friend.getByRole('button', {name:'Run it twice'}).click();
    await expect(page.getByLabel('Board 2')).toBeVisible();
    await expect(friend.getByText('Showdown', {exact:true})).toBeVisible({timeout:20000});
    await expect(page.getByRole('button', {name:/Rebuy/})).toHaveCount(0);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    await test.info().attach('e2e-fixture-tournament.json', {body:JSON.stringify({width, errors}), contentType:'application/json'});
    expect(width).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  } finally {
    await friend.close();
  }
});

test('friends play a hand and pass the button on mobile', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const friend = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors: string[] = [];
  for (const player of [page, friend]) {
    player.on('pageerror', error => errors.push(error.message));
    player.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
  }
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/poker');
    const name = page.getByLabel('Your name');
    await expect(name).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('heading', {name:/Nakano Poker/i})).toBeInViewport();
    await page.evaluate(() => document.fonts.ready);
    await test.info().attach('e2e-fixture-lobby.png', {body: await page.screenshot(), contentType:'image/png'});
    await name.fill('June');
    await name.press('Enter');
    await expect(page).toHaveURL(/poker\?room=/, {timeout: 20000});
    await friend.goto(page.url());
    await friend.getByLabel('Your name').fill('Rei');
    await friend.getByRole('button', {name: 'Join table'}).click();
    await expect(page.getByText('Rei', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: /Deal hand/}).click();
    await page.reload();
    await page.getByRole('button', { name: /^Call/ }).click();
    await friend.getByRole('button', { name: 'Check', exact: true }).click();
    for (let street = 0; street < 3; street++) {
      for (const player of [friend, page]) {
        await player.getByRole('button', { name: 'Check', exact: true }).click();
      }
    }
    await expect(page.getByText('Showdown', {exact:true})).toBeVisible();
    await test.info().attach('e2e-fixture-showdown.png', {body: await page.screenshot({animations:'disabled'}), contentType:'image/png'});
    await friend.getByRole('button', {name: /Double board/i}).click();
    await friend.getByRole('button', {name: /Deal hand/}).click();
    await expect(page.getByLabel('Board 2')).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    await expect(page.getByRole('button', {name: 'Check', exact:true})).toBeInViewport();
    await test.info().attach('e2e-fixture-double-board.png', {body: await page.screenshot({animations:'disabled'}), contentType:'image/png'});
    await page.getByRole('button', {name:'Fold', exact:true}).click();
    const one = page.getByRole('button', {name: /^Show [2-9TJQKA][cdhs]$/}).first();
    const label = await one.getAttribute('aria-label');
    await one.click();
    await expect(friend.getByLabel(label?.slice(5) ?? '', {exact:true})).toBeVisible();
    await expect(page.getByText('Shown', {exact:true})).toHaveCount(1);
    await page.getByRole('button', {name:'Show all'}).click();
    await expect(page.getByText('Shown', {exact:true})).toHaveCount(2);
    await test.info().attach('e2e-fixture-poker.json', {body: JSON.stringify({width, errors}), contentType:'application/json'});
    expect(errors).toEqual([]);
  } finally {
    await friend.close();
  }
});

test('eight seats can play Pineapple and discard on a compact phone', async ({page}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({width: 375, height: 667});
  await page.goto('/poker');
  await page.getByLabel('Your name').fill('Satoshi');
  await page.getByRole('button', {name: 'Create table'}).click();
  await page.getByRole('button', {name: '+ Add bot'}).click();
  for (let i = 0; i < 6; i++) await page.getByRole('button', {name: '+ Bot'}).click();
  await expect(page.getByText('8 / 8 seated', {exact:false})).toBeVisible();
  await page.getByRole('button', {name: 'Pineapple'}).click();
  await page.getByRole('button', {name: /Deal hand/}).click();
  const choices = page.getByRole('button', {name: /^Discard /});
  await expect(choices).toHaveCount(3, {timeout:25000});
  await test.info().attach('e2e-fixture-pineapple.png', {body: await page.screenshot({animations:'disabled'}), contentType:'image/png'});
  await choices.first().click();
  await expect(page.getByLabel('Your cards').getByRole('button')).toHaveCount(2);
});
