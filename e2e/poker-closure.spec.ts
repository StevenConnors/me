import { test, expect } from '@playwright/test';

for (const bots of [0,1,2]) {
  test('the last human closes the invite with ' + bots + ' bots remaining', async ({request,playwright}) => {
    const url = new URL('/api/poker',test.info().project.use.baseURL).href;
    const guest = await playwright.request.newContext();
    try {
      const {id} = await (await request.post(url,{data:{kind:'create',name:'Aya'}})).json();
      let state = await (await guest.post(url,{data:{kind:'join',id,name:'Ken'}})).json();
      for (let i=0; i<bots; i++) {
        state = await (await request.post(url,{data:{kind:'bot',id,version:state.version}})).json();
      }
      const left = await request.post(url,{data:{kind:'leave',id,version:state.version}});
      expect(left.ok()).toBe(true);
      const read = await guest.post(url,{data:{kind:'read',id}});
      expect(read.ok()).toBe(true);
      const stale = await guest.post(url,{data:{kind:'leave',id,version:state.version}});
      expect(stale.status()).toBe(409);
      const last = await guest.post(url,{data:{kind:'leave',id,version:(await read.json()).version}});
      expect(last.ok()).toBe(true);
      const closed = await request.post(url,{data:{kind:'read',id}});
      const join = await request.post(url,{data:{kind:'join',name:'New player',id}});
      await test.info().attach('e2e-fixture-closed.json',{
        body:JSON.stringify({bots,read:closed.status(),join:join.status()}),contentType:'application/json',
      });
      expect([closed.status(),join.status()]).toEqual([404,404]);
    } finally {
      await guest.dispose();
    }
  });
}
