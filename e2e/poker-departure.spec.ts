import { expect, test } from '@playwright/test';

test('a seat goes offline, returns, then leaves by name', async ({page,request,browser}) => {
  test.setTimeout(55_000);
  const errors:string[] = [];
  page.on('pageerror',error => errors.push(error.message));
  page.on('console',msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.setViewportSize({width:390,height:844});
  const {id} = await (await page.request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
  const send = async (data:object) => {
    const response = await request.post('/api/poker',{data:{id,...data}});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  await send({kind:'join',name:'Ken'});
  await page.goto('/poker?room=' + id);
  await expect(page.getByText('Ken',{exact:true})).toBeVisible();
  const offline = page.getByText('Offline',{exact:true});
  await expect(offline).toBeVisible({timeout:22000});
  await expect(page.getByText(/left the table/)).toHaveCount(0);
  const {version} = await send({kind:'read'});
  await expect(offline).toHaveCount(0);
  await page.setViewportSize({width:360,height:640});
  await send({kind:'leave',version});
  const notice = page.getByRole('status').filter({hasText:'Ken left the table'});
  await expect(notice).toBeVisible();
  await expect(page.getByText('Ken',{exact:true})).toHaveCount(0);
  await test.info().attach('e2e-fixture-departure.png',{body:await page.screenshot(),contentType:'image/png'});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const visitor = await browser.newContext();
  try {
    const response = await visitor.request.post(new URL('/api/poker',page.url()).href,{data:{id,kind:'read'}});
    expect(response.ok()).toBe(true);
    expect(await response.text()).not.toContain('Ken');
  } finally {
    await visitor.close();
  }
  await page.reload();
  await expect(page.getByText('Aya',{exact:true})).toBeVisible();
  await expect(notice).toHaveCount(0);
  await test.info().attach('e2e-fixture-departure.json',{body:JSON.stringify({errors}),contentType:'application/json'});
  expect(errors).toEqual([]);
});
