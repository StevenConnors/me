import { expect, test } from '@playwright/test';

test('an all-in pauses on the face-down river before revealing the payout',async ({page,request}) => {
  const errors:string[] = [];
  page.on('pageerror',error => errors.push(error.message));
  page.on('console',msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.setViewportSize({width:360,height:640});
  const post = async (data:object, guest=false) => {
    const res = await (guest ? request : page.request).post('/api/poker',{data});
    expect(res.ok()).toBe(true);
    return res.json();
  };
  const {id} = await post({kind:'create',name:'Aya'});
  const join = await post({kind:'join',id,name:'Ken'},true);
  const deal = await post({kind:'deal',id,version:join.version,variant:'holdem'});
  const raise = await post({kind:'raise',to:200,id,version:deal.version});
  await post({kind:'call',id,version:raise.version},true);
  await page.goto('/poker?room=' + id);
  await page.getByRole('button',{name:'Run once'}).click();
  const board = page.getByLabel('Board 1');
  const showdown = page.getByText('Showdown',{exact:true});
  const seen:string[] = [];
  for (const street of ['Flop','Turn','River']) {
    await expect(page.getByRole('status',{name:'Dealing ' + street})).toBeVisible({timeout:8000});
    seen.push(street);
    await expect(showdown).toHaveCount(0);
    await expect(page.getByText(/\d+\.\d%/)).toHaveCount(2);
    if (street === 'River') {
      await expect(board.locator('[aria-label]')).toHaveCount(4);
      await test.info().attach('e2e-fixture-river.png',{body:await page.screenshot(),contentType:'image/png'});
    }
  }
  await expect(showdown).toBeVisible();
  await expect(board.locator('[aria-label]')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await test.info().attach('e2e-fixture-runout.json',{body:JSON.stringify({seen,errors}),contentType:'application/json'});
  expect(errors).toEqual([]);
});
