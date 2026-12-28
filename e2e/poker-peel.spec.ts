import { expect, test } from '@playwright/test';

test('only the first player to show can peel the two rivers after a turn shove', async ({page, browser}) => {
  const other = await browser.newPage({viewport:{width:390,height:844}});
  const errors:string[] = [];
  try {
    await page.setViewportSize({width:360,height:640});
    const seats = [page, other];
    for (const seat of seats) {
      seat.on('pageerror', error => errors.push(error.message));
      seat.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    }
    const {id} = await (await page.request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
    const join = await other.request.post('/api/poker',{data:{kind:'join',id,name:'Ken'}});
    let version = (await join.json()).version;
    const move = async (index:number, kind:string, extra:object = {}) => {
      const response = await seats[index].request.post('/api/poker',{data:{kind,id,version,...extra}});
      expect(response.ok()).toBe(true);
      version = (await response.json()).version;
    };
    await move(0,'deal',{variant:'holdem'});
    await move(0,'call');
    await move(1,'call');
    await move(1,'call');
    await move(0,'call');
    await move(1,'call');
    await move(0,'raise',{to:198});
    await move(1,'call');
    await Promise.all(seats.map(seat => seat.goto('/poker?room=' + id)));
    await move(0,'run',{handNumber:1,twice:true});
    await move(1,'run',{handNumber:1,twice:true});
    const peel = page.getByRole('button',{name:'Peel river',exact:true});
    await expect(peel).toBeVisible();
    await expect(other.getByText('Aya can peel')).toBeVisible();
    await expect(other.getByRole('button',{name:/peel/i})).toHaveCount(0);
    const denied = await other.request.post('/api/poker',{data:{kind:'peel',id,version}});
    expect(denied.status()).toBe(403);
    const waiting = await (await other.request.post('/api/poker',{data:{kind:'read',id}})).json();
    expect(waiting.boards.map((board:string[]) => board.length)).toEqual([4,4]);
    expect(waiting.awards).toEqual([]);
    expect(waiting.seats[0].cards).toEqual([]);
    await expect(page.getByText(/\d+\.\d%/)).toHaveCount(2);
    await test.info().attach('e2e-fixture-peel.png',{body:await page.screenshot({animations:'disabled'}),contentType:'image/png'});
    const card = page.getByRole('button',{name:'Peel board 1'});
    const box = await card.boundingBox();
    if (!box) throw new Error('Missing river');
    await page.mouse.move(box.x + 5, box.y + box.height - 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width, box.y - 10, {steps:5});
    await page.mouse.up();
    for (const seat of seats) {
      await expect(seat.getByText('Showdown',{exact:true})).toBeVisible({timeout:4000});
      for (const board of [1,2]) await expect(seat.getByLabel('Board ' + board,{exact:true}).locator('[aria-label]')).toHaveCount(5);
      expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    const stale = await page.request.post('/api/poker',{data:{kind:'peel',id,version}});
    expect(stale.status()).toBe(409);
    await test.info().attach('e2e-fixture-peel.json',{body:JSON.stringify({version,errors}),contentType:'application/json'});
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});
