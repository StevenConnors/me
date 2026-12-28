import { expect, test } from '@playwright/test';

test('private pre-actions fire once, respect a raise and can be cancelled', async ({page,browser}) => {
  test.setTimeout(60_000);
  const other = await browser.newPage({viewport:{width:360,height:640}});
  const errors: string[] = [];
  for (const seat of [page,other]) {
    seat.on('pageerror', e => errors.push(e.message));
    seat.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  }
  try {
    await page.setViewportSize({width:390,height:844});
    const {id} = await (await page.request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
    await other.request.post('/api/poker',{data:{kind:'join',id,name:'Ken'}});
    const read = async () => (await page.request.post('/api/poker',{data:{kind:'read',id}})).json();
    await Promise.all([page,other].map(seat => seat.goto('/poker?room=' + id)));
    const aya = (name:string) => page.getByRole('button',{name,exact:true});
    const ken = (name:string) => other.getByRole('button',{name,exact:true});
    await page.getByRole('button',{name:/Deal hand/}).click();
    await ken('Queue check').click({timeout:6000});
    await expect(ken('Cancel')).toBeVisible();
    await other.reload();
    await expect(ken('Cancel')).toBeVisible();
    expect((await read()).queued).toBeNull();
    await aya('Call 1').click();
    await expect(ken('Check')).toBeEnabled();
    expect((await read()).street).toBe('flop');
    await aya('Queue check/fold').click();
    await aya('Cancel').click();
    await aya('Add 1 chip').click();
    await aya('Add 1 chip').click();
    await aya('Add 1 chip').click();
    await aya('Queue bet 3').click();
    await expect(aya('Cancel')).toBeInViewport();
    await test.info().attach('e2e-fixture-queued.png',{body:await page.screenshot(),contentType:'image/png'});
    await ken('Check').click();
    await expect(ken('Call 3')).toBeEnabled();
    const flop = await read();
    expect(flop.seats[0].bet).toBe(3);
    await ken('Call 3').click();
    await aya('Queue bet 2').click();
    await expect(aya('Cancel')).toBeVisible();
    await ken('Bet 2').click();
    await expect(aya('Call 2')).toBeEnabled();
    const turn = await read();
    expect(turn.queued).toBeNull();
    expect(turn.seats[0].bet).toBe(0);
    await aya('Call 2').click();
    await aya('Queue check/fold').click();
    await expect(aya('Cancel')).toBeVisible();
    await ken('Bet 2').click();
    await expect.poll(async () => (await read()).street).toBe('done');
    const end = await read();
    expect(end.seats[0].folded).toBe(true);
    await test.info().attach('e2e-fixture-queue.json',{
      body:JSON.stringify({bet:flop.seats[0].bet,afterRaise:turn.seats[0].bet,folded:end.seats[0].folded}),
      contentType:'application/json',
    });
    for (const seat of [page,other]) {
      expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});
