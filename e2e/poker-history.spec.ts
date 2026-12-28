import { expect, test } from '@playwright/test';

test('players can revisit completed hands without exposing hidden cards', async ({page,browser,request}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => Object.defineProperty(AbortSignal,'any',{value:undefined}));
  const ken = await browser.newContext();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.setViewportSize({width:390,height:844});
    const {id} = await (await page.request.post('/api/poker',{data:{kind:'create',name:'Aya'}})).json();
    let state = await (await ken.request.post('/api/poker',{data:{kind:'join',id,name:'Ken'}})).json();
    const move = async (seat: 'Aya' | 'Ken', kind: string, params: object = {}) => {
      const api = seat === 'Ken' ? ken.request : page.request;
      const res = await api.post('/api/poker',{data:{kind,id,version:state.version,...params}});
      expect(res.ok()).toBe(true);
      state = await res.json();
    };
    await move('Aya','deal',{variant:'holdem'});
    await move('Aya','raise',{to:6});
    await move('Ken','call');
    const cards = state.seats[1].cards;
    await move('Ken','call');
    await move('Aya','raise',{to:8});
    await move('Ken','fold');
    await move('Ken','show',{index:0});
    await page.goto('/poker?room=' + id);
    const open = async () => {
      await page.getByRole('button',{name:'Table menu'}).click();
      await page.getByRole('button',{name:'Hand history'}).click({timeout:5000});
    };
    await open();
    const history = page.getByRole('region',{name:'Hand history'});
    await expect(history).toContainText('Hand #1');
    await expect(history).toContainText('Raise to 6');
    await expect(history).toContainText('Call 4');
    await expect(history).toContainText('Check');
    await expect(history).toContainText('Bet 8');
    await expect(history).toContainText('Fold');
    await expect(history).toContainText('Uncontested');
    await expect(history.getByLabel(cards[0],{exact:true})).toBeVisible();
    const query = {kind:'history',id,number:1};
    expect((await request.post('/api/poker',{data:query})).status()).toBe(403);
    const first = await (await page.request.post('/api/poker',{data:query})).json();
    expect(first.players[1].cards).toEqual([cards[0]]);
    expect(first.players[0].cards).toHaveLength(2);
    await expect.poll(() => Date.now() >= state.revealUntil,{timeout:12000}).toBe(true);
    await move('Ken','deal',{variant:'holdem'});
    await move('Ken','fold');
    await page.reload();
    await open();
    await expect(history).toContainText('Hand #2');
    await history.getByRole('button',{name:'Previous hand'}).click();
    await expect(history).toContainText('Raise to 6');
    await test.info().attach('e2e-fixture-history.png',{body:await page.screenshot(),contentType:'image/png'});
    await test.info().attach('e2e-fixture-history.json',{body:JSON.stringify(first.actions),contentType:'application/json'});
    await history.getByRole('button',{name:'Next hand'}).click();
    await expect(history).toContainText('Hand #2');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await ken.close();
  }
});
