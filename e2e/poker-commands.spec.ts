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
      static async available() { return 'available'; }
      private local = false;
      get processLocally() { return this.local; }
      set processLocally(value: boolean) { this.local = value; }
      onend?: () => void;
      onnomatch?: () => void;
      onresult?: (event: object) => void;
      onerror?: (event: object) => void;
      onstart?: () => void;
      start() {
        document.body.dataset.localSpeech = String(this.processLocally);
        window.addEventListener('unmatched', () => {
          this.onnomatch?.();
          this.onend?.();
        }, {once:true});
        window.addEventListener('interrupt', () => {
          this.onerror?.({error:'network'});
          this.onend?.();
          this.onresult?.({resultIndex:0, results:[{isFinal:true, 0:{transcript:'fold'}}]});
        }, {once:true});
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
  const requests: string[] = [];
  page.on('request', req => {
    if (req.url().endsWith('/api/poker')) {
      requests.push(req.postData() ?? '');
      const {kind} = req.postDataJSON();
      if (['fold','call','raise'].includes(kind)) moves.push(kind);
    }
  });
  const {id} = await (await page.request.post('/api/poker', {data:{kind:'create',name:'Aya'}})).json();
  await request.post('/api/poker',{data:{kind:'join',name:'Ken',id}});
  await page.goto('/poker?room=' + id);
  const button = (name: RegExp) => page.getByRole('button', {name});
  await button(/Deal hand/).click();
  await button(/Table menu/).click();
  await button(/Start private log/).click({timeout:3000});
  await button(/^Close$/).click();
  const toggle = button(/Voice bets/);
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  const listening = page.getByText(/Listening/);
  await expect(listening).toBeVisible();
  const interrupt = () => page.evaluate(() => window.dispatchEvent(new Event('interrupt')));
  await interrupt();
  await expect(listening).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-local-speech','true');
  await expect(page.getByText(/on device/i)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('unmatched')));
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
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(listening).toBeVisible();
    await interrupt();
  }
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await expect(page.getByText(/speech unavailable/i)).toBeVisible();
  await expect(button(/Call 8/)).toBeEnabled();
  await page.evaluate(() => {
    const recognition = Reflect.get(window,'SpeechRecognition');
    recognition.available = () => Promise.reject(new Error('Permission policy'));
  });
  await toggle.click();
  await expect(listening).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-local-speech','false');
  await say('Fold.');
  await expect(page.getByText('Hand over')).toBeVisible();
  await button(/Table menu/).click();
  const log = page.getByLabel('Voice log', {exact:true});
  await expect(log).toHaveValue(/I might call.*Try one command/);
  await expect(log).toHaveValue(/Raise \$50\..*raise 50/);
  await expect(log).toHaveValue(/network/);
  await expect(log).toHaveValue(/on device · nomatch/);
  expect(requests.join('')).not.toMatch(/I might call|Raise \$50|not-allowed/);
  await button(/Stop and clear/).click();
  await expect(log).toHaveCount(0);
  expect(moves).toEqual(['raise','call','fold']);
  expect(errors).toEqual([]);
  await test.info().attach('e2e-fixture-commands.json', {body:JSON.stringify({moves, to:raised.seats[0].bet}), contentType:'application/json'});
});
