import { expect, test } from '@playwright/test';

test('Pineapple lets the dealer keep three cards through preflop betting', async ({page, browser}) => {
  const other = await browser.newPage({viewport:{width:360,height:640}});
  const errors: string[] = [];
  for (const seat of [page, other]) {
    seat.on('pageerror', error => errors.push(error.message));
    seat.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  }
  try {
    await page.setViewportSize({width:390,height:844});
    const {id} = await (await page.request.post('/api/poker', {data:{kind:'create',name:'Aya'}})).json();
    await other.request.post('/api/poker',{data:{kind:'join',id,name:'Ken'}});
    await Promise.all([page,other].map(seat => seat.goto('/poker?room=' + id)));
    await page.getByRole('button', {name:'Pineapple'}).click();
    await expect(page.getByRole('button', {name:'Before betting'})).toHaveAttribute('aria-pressed','true');
    await page.getByRole('button', {name:'After flop'}).click();
    const deal = page.getByRole('button', {name:/Deal hand/});
    await expect(deal).toBeInViewport();
    await test.info().attach('e2e-fixture-timing.png', {body:await page.screenshot(),contentType:'image/png'});
    await deal.click();
    const read = async () => (await page.request.post('/api/poker',{data:{kind:'read',id}})).json();
    const hand = page.getByLabel('Your cards').getByRole('button');
    await expect(hand).toHaveCount(3);
    const preflop = await read();
    expect(preflop.boards).toEqual([[]]);
    expect(preflop.seats[1].cards).toEqual([]);
    const early = await page.request.post('/api/poker',{data:{kind:'discard',id,version:preflop.version,index:0}});
    expect(early.ok()).toBe(false);
    await page.getByRole('button',{name:'Raise to 4'}).click();
    await other.getByRole('button',{name:'Call 2'}).click();
    const first = other.getByRole('button',{name:/^Discard /});
    await expect(first).toHaveCount(3);
    const flop = await read();
    expect(flop.boards[0]).toHaveLength(3);
    await first.first().click();
    const last = page.getByRole('button',{name:/^Discard /});
    await expect(last).toHaveCount(3);
    await expect(other.getByRole('button',{name:'Check'})).toHaveCount(0);
    await test.info().attach('e2e-fixture-flop-discard.png', {body:await page.screenshot(),contentType:'image/png'});
    await last.nth(1).click();
    await expect(hand).toHaveCount(2);
    await other.getByRole('button',{name:'Check',exact:true}).click();
    await expect(page.getByRole('button',{name:'Check',exact:true})).toBeEnabled();
    const after = await read();
    expect(after.street).toBe('flop');
    expect(after.boards).toEqual(flop.boards);
    expect(after.seats[0].cards).toEqual([preflop.seats[0].cards[0],preflop.seats[0].cards[2]]);
    expect(after.seats[1].cards).toEqual([]);
    expect(after.seats[1].count).toBe(2);
    await test.info().attach('e2e-fixture-pineapple-counts.json', {
      body:JSON.stringify([preflop,flop,after].map(state => [state.street,state.seats[0].count])),contentType:'application/json',
    });
    for (const seat of [page,other]) {
      expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});
