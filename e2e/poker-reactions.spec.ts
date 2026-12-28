import { test, expect } from '@playwright/test';

test('a departing player cannot leave two votes after rejoining',async ({request,page}) => {
  const {id} = await (await request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
  const messageId = crypto.randomUUID();
  await request.post('/api/poker',{data:{kind:'chat',id,messageId,text:'Hello'}});
  const send = async (data:object) => {
    const response = await page.request.post('/api/poker',{data:{id,...data}});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const join = {kind:'join',name:'Ken'};
  const react = {kind:'react',reaction:'heart',messageId};
  const {version} = await send(join);
  await send(react);
  await send({kind:'leave',version});
  await send(join);
  expect((await send(react)).chat.messages[0].reactions).toEqual({heart:1});
});

test('reactions stay in the room and can be changed or removed', async ({page,browser,request}) => {
  const ken = await browser.newPage({viewport:{width:360,height:640}});
  const errors: string[] = [];
  for (const p of [page,ken]) {
    p.on('pageerror',e => errors.push(e.message));
    p.on('console',m => { if (m.type() === 'error') errors.push(m.text()); });
  }
  try {
    await page.setViewportSize({width:390,height:844});
    const {id} = await (await page.request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
    await ken.request.post('/api/poker',{data:{kind:'join',id,name:'Ken'}});
    const messageId = crypto.randomUUID();
    await ken.request.post('/api/poker',{data:{kind:'chat',id,messageId,text:'Nice hand!'}});
    await Promise.all([page,ken].map(async p => {
      await p.goto('/poker?room=' + id);
      await p.getByRole('button',{name:'Table chat'}).click();
    }));
    const open = page.getByRole('button',{name:'React to Ken'});
    await open.click({timeout:5000});
    await page.getByRole('button',{name:'Heart',exact:true}).click();
    await expect(ken.getByRole('button',{name:'Heart 1'})).toBeVisible();
    const data = {kind:'react',id,messageId,reaction:'heart'};
    expect((await request.post('/api/poker',{data})).status()).toBe(403);
    await Promise.all([page.request.post('/api/poker',{data}),ken.request.post('/api/poker',{data})]);
    await expect(page.getByRole('button',{name:'Heart 2'})).toBeVisible();
    await open.click();
    await page.getByRole('button',{name:'Laugh',exact:true}).click();
    await expect(ken.getByRole('button',{name:'Laugh 1'})).toBeVisible();
    await page.reload();
    await page.getByRole('button',{name:'Table chat'}).click();
    const laugh = page.getByRole('button',{name:'Laugh 1'});
    await expect(laugh).toHaveAttribute('aria-pressed','true');
    await test.info().attach('e2e-fixture-reactions.png',{body:await page.screenshot(),contentType:'image/png'});
    await laugh.click();
    await expect(ken.getByRole('button',{name:'Laugh 1'})).toHaveCount(0);
    const state = await (await ken.request.post('/api/poker',{data:{kind:'read',id}})).json();
    expect(state.chat.count).toBe(1);
    expect(state.chat.messages[0].reactions).toEqual({heart:1});
    expect(JSON.stringify(state.chat)).not.toMatch(/[a-f0-9]{64}/);
    await test.info().attach('e2e-fixture-reactions.json',{
      body:JSON.stringify(state.chat.messages[0].reactions),contentType:'application/json',
    });
    for (const p of [page,ken]) expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await ken.close();
  }
});
