import { expect, test } from '@playwright/test';

test('both seats see one 3bet burst on a third bet, including after the flop', async ({page, browser}) => {
  const other = await browser.newPage({viewport:{width:360, height:640}, reducedMotion:'reduce'});
  const errors: string[] = [];
  const seats = [page, other];
  try {
    await page.setViewportSize({width:390, height:844});
    for (const seat of seats) {
      seat.on('pageerror', error => errors.push(error.message));
      seat.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      await seat.addInitScript(() => {
        let bursts = 0;
        new MutationObserver(records => {
          for (const record of records) for (const node of Array.from(record.addedNodes)) {
            if (node instanceof HTMLElement && node.matches('[aria-label="3-bet"]')) {
              sessionStorage.setItem('bursts', String(++bursts));
            }
          }
        }).observe(document, {childList:true, subtree:true});
      });
    }
    const {id} = await (await page.request.post('/api/poker', {data:{kind:'create', name:'Aki'}})).json();
    await other.request.post('/api/poker', {data:{kind:'join', name:'Ken', id}});
    await Promise.all(seats.map(seat => seat.goto('/poker?room=' + id)));
    const counts = () => Promise.all(seats.map(seat => seat.evaluate(() => Number(sessionStorage.getItem('bursts')))));
    await page.getByRole('button', {name:/Deal hand/}).click();
    await page.getByRole('button', {name:'Raise to 4'}).click();
    await expect(other.getByRole('button', {name:'Raise to 6'})).toBeEnabled();
    expect(await counts()).toEqual([0,0]);
    await other.getByRole('button', {name:'Raise to 6'}).click();
    const expectBurst = () => Promise.all(seats.map(seat =>
      expect(seat.getByLabel('3-bet').getByText('3bet', {exact:true})).toBeVisible()
    ));
    await expectBurst();
    await expect(page.getByRole('button', {name:'Raise to 8'})).toBeEnabled();
    await test.info().attach('e2e-fixture-objection.png', {body: await page.screenshot(), contentType:'image/png'});
    await page.getByRole('button', {name:'Raise to 8'}).click();
    await other.getByRole('button', {name:'Call 2'}).click();
    await other.getByRole('button', {name:'Bet 2', exact:true}).click();
    await page.getByRole('button', {name:'Raise to 4'}).click();
    await expect(other.getByRole('button', {name:'Raise to 6'})).toBeEnabled();
    expect(await counts()).toEqual([1,1]);
    await other.getByRole('button', {name:'Raise to 6'}).click();
    await expectBurst();
    await expect.poll(counts).toEqual([2,2]);
    await page.getByRole('button', {name:'Call 2'}).click();
    await expect(page.getByLabel('3-bet')).toHaveCount(0);
    expect(await counts()).toEqual([2,2]);
    await test.info().attach('e2e-fixture-bursts.json', {body:JSON.stringify(await counts()), contentType:'application/json'});
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});
