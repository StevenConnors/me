import { expect, test } from '@playwright/test';

test('spoken bets use this seat and turn once, with tap controls as a fallback', async ({page, request}) => {
  test.setTimeout(65000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewportSize({width:390, height:844});
  // Headless Chromium cannot reach a speech service. Supply only the browser events.
  await page.addInitScript(() => {
    class Recognition {
      onresult?: (event: object) => void;
      onerror?: (event: object) => void;
      onstart?: () => void;
      start() {
        const hear = (event: CustomEvent) => {
          const {transcript, final, denied} = event.detail;
          if (denied) return this.onerror?.({error:'not-allowed'});
          this.onresult?.({resultIndex:0, results:[{isFinal:final, 0:{transcript}}]});
        };
        window.addEventListener('speech', event => { if (event instanceof CustomEvent) hear(event); });
        this.onstart?.();
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', {value: Recognition});
  });
  const say = (transcript: string, final = true, denied = false) =>
    page.evaluate(detail => window.dispatchEvent(new CustomEvent('speech', {detail})), {transcript, final, denied});
  const moves: string[] = [];
  page.on('request', req => {
    if (req.url().endsWith('/api/poker')) {
      const {kind} = req.postDataJSON();
      if (['fold','call','raise'].includes(kind)) moves.push(kind);
    }
  });
  const {id} = await (await page.request.post('/api/poker', {data:{kind:'create',name:'Aya'}})).json();
  await request.post('/api/poker',{data:{kind:'join',name:'Ken',id}});
  await page.goto('/poker?room=' + id);
  const button = (name: RegExp) => page.getByRole('button', {name});
  await button(/Deal hand/).click();
  const toggle = button(/Voice bets/);
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  const listening = page.getByText(/Listening/);
  await expect(listening).toBeVisible();
  await test.info().attach('e2e-fixture-commands.png', {body:await page.screenshot(), contentType:'image/png'});
  await say('Fold',false);
  await say('I might call');
  await say('check');
  await say('raise $250');
  await expect(page.getByText(/4.*200/)).toBeVisible();
  expect(moves).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await say('Raise $50.');
  await say('fold');
  await expect(page.getByText('Ken to act', {exact:true}).first()).toBeVisible();
  const read = async () => (await request.post('/api/poker',{data:{kind:'read',id}})).json();
  const raised = await read();
  expect(raised.seats[0].bet).toBe(50);
  await say('call');
  const friend = async (version: number, to?:number) => {
    const response = await request.post('/api/poker',{data:{kind:to ? 'raise' : 'call',to,id,version}});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  await friend(raised.version, 100);
  await expect(listening).toBeVisible();
  await say('Call!');
  await expect(page.getByText('flop', {exact:true})).toBeVisible();
  const flop = await read();
  await friend(flop.version, 8);
  await expect(listening).toBeVisible();
  await toggle.click();
  await say('fold');
  await expect(button(/Call 8/)).toBeEnabled();
  await toggle.click();
  await expect(listening).toBeVisible();
  await say('',true,true);
  await expect(page.getByText(/microphone access/i)).toBeVisible();
  await expect(button(/Call 8/)).toBeEnabled();
  await toggle.click();
  await expect(listening).toBeVisible();
  await say('Fold.');
  await expect(page.getByText('Hand over')).toBeVisible();
  expect(moves).toEqual(['raise','call','fold']);
  expect(errors).toEqual([]);
  await test.info().attach('e2e-fixture-commands.json', {body:JSON.stringify({moves, to:raised.seats[0].bet}), contentType:'application/json'});
});
