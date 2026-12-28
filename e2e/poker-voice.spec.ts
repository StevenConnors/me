import { chromium, expect, test, type Page } from '@playwright/test';

async function audible(page: Page) {
  return page.evaluate(async () => {
    const audio = document.querySelector('audio');
    if (!audio || audio.paused || !(audio.srcObject instanceof MediaStream)) return false;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(audio.srcObject).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    try {
      // Chromium's fake microphone plays a periodic tone with silent gaps.
      for (let frame = 0; frame < 45; frame++) {
        await new Promise(requestAnimationFrame);
        analyser.getFloatTimeDomainData(samples);
        if (samples.some(sample => Math.abs(sample) > .005)) return true;
      }
      return false;
    } finally {
      await context.close();
    }
  });
}

test('two seats exchange audio, mute and leave independently of the hand', async ({baseURL, request}) => {
  test.setTimeout(80_000);
  const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
  const errors: string[] = [];
  try {
    const host = await browser.newPage({baseURL, permissions: ['microphone'], viewport: {width:390,height:844}});
    const friend = await browser.newPage({baseURL, permissions: ['microphone'], viewport: {width:360,height:640}});
    for (const seat of [host, friend]) seat.on('pageerror', e => errors.push(e.message));
    await host.goto('/poker');
    await host.getByLabel('Your name').fill('Emi');
    await host.getByRole('button', {name: 'Create table'}).click();
    await expect(host).toHaveURL(/room=/, {timeout: 20000});
    const id = new URL(host.url()).searchParams.get('room');
    const outsider = await request.post('/api/poker/voice', {data: {id, session: crypto.randomUUID(), kind:'join'}});
    expect(outsider.status()).toBe(403);
    await friend.goto(host.url());
    await friend.getByLabel('Your name').fill('Ren');
    await friend.getByRole('button', {name:'Join table'}).click();
    const join = (p: Page) => p.getByRole('button', {name:'Join voice'}).click();
    await Promise.all([join(host), join(friend)]);
    for (const seat of [host, friend]) {
      await expect.poll(() => audible(seat), {timeout: 18000}).toBe(true);
      expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await host.getByRole('button', {name:/Deal hand/}).click();
    await host.getByRole('button', {name:'Mute microphone', exact:true}).click();
    await expect.poll(() => audible(friend)).toBe(false);
    await expect.poll(() => audible(host)).toBe(true);
    await expect(host.getByRole('button', {name:'Call 1'})).toBeEnabled();
    await host.getByRole('button', {name:'Unmute microphone'}).click();
    await expect.poll(() => audible(friend)).toBe(true);
    await host.context().setOffline(true);
    await expect(host.getByRole('button', {name:'Mute microphone', exact:true})).toHaveText(/…/);
    await host.getByRole('button', {name:'Mute microphone', exact:true}).click();
    await host.context().setOffline(false);
    await expect(host.getByRole('button', {name:'Unmute microphone'})).toHaveText(/2/);
    await expect.poll(() => audible(friend)).toBe(false);
    await host.getByRole('button', {name:'Unmute microphone'}).click();
    await expect.poll(() => audible(friend)).toBe(true);
    await test.info().attach('e2e-fixture-voice.png', {body: await host.screenshot(), contentType:'image/png'});
    await friend.getByRole('button', {name:'Leave voice'}).click();
    await expect(host.locator('audio')).toHaveCount(0);
    await join(friend);
    await expect.poll(() => audible(host), {timeout: 18000}).toBe(true);
    await friend.reload();
    await expect(friend.getByRole('button', {name:'Join voice'})).toBeVisible();
    await expect(host.locator('audio')).toHaveCount(0, {timeout: 16000});
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

test('reconnecting one peer keeps the other audio stream live', async ({baseURL}) => {
  test.setTimeout(60000);
  const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
  try {
    const pages = await Promise.all(['A','B','C'].map(() => browser.newPage({baseURL, permissions:['microphone']})));
    const [host, second, third] = pages;
    await host.addInitScript(() => {
      const connections: RTCPeerConnection[] = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config?: RTCConfiguration) {
          super(config);
          connections.push(this);
        }
      };
      window.addEventListener('drop-third', () => connections[1].close());
    });
    const {id} = await (await host.request.post('/api/poker', {data:{kind:'create', name:'Aya'}})).json();
    for (const [seat, name] of [[second, 'Ren'], [third, 'Kai']] as const) {
      await seat.request.post('/api/poker', {data:{kind:'join', name, id}});
    }
    await Promise.all(pages.map(p => p.goto('/poker?room=' + id)));
    const join = (p: Page) => p.getByRole('button', {name:'Join voice'}).click();
    const mic = host.getByRole('button', {name:'Mute microphone', exact:true});
    await Promise.all([join(host),join(second)]);
    await expect(mic).toHaveText(/2/, {timeout:18000});
    const original = await host.getByLabel('Ren', {exact:true}).elementHandle();
    await join(third);
    await expect(mic).toHaveText(/3/, {timeout:18000});
    await host.evaluate(() => window.dispatchEvent(new Event('drop-third')));
    await expect(mic).toHaveText(/…/);
    await expect(mic).toHaveText(/3/, {timeout:18000});
    expect(await original?.evaluate(el => el.isConnected)).toBe(true);
    await expect.poll(() => audible(host)).toBe(true);
  } finally {
    await browser.close();
  }
});

test('a new voice tab replaces only its own seat and offers reach only their addressee', async ({page, browser}) => {
  const endpoint = '/api/poker/voice';
  const {id} = await (await page.request.post('/api/poker', {data: {kind:'create', name:'May'}})).json();
  const second = await browser.newContext();
  const third = await browser.newContext();
  try {
    for (const [context, name] of [[second, 'Ken'], [third, 'Sei']] as const) {
      await context.request.post('/api/poker', {data: {kind:'join', id, name}});
    }
    const session = crypto.randomUUID();
    const receiver = {id, session: crypto.randomUUID()};
    const other = {id, session: crypto.randomUUID()};
    const {me} = await (await second.request.post(endpoint, {data:{...receiver, kind:'join'}})).json();
    await third.request.post(endpoint, {data:{...other, kind:'join'}});
    await page.request.post(endpoint, {data:{id, session, kind:'join'}});
    const signals = [{to:me, description:{type:'offer', sdp:'private-offer', generation:0}}];
    await page.request.post(endpoint, {data:{kind:'sync', id, session, received:[], signals}});
    const sent = await second.request.post(endpoint, {data:{...receiver, kind:'sync', received:[]}});
    expect(await sent.text()).toContain('private-offer');
    const hidden = await third.request.post(endpoint, {data:{...other, kind:'sync', received:[]}});
    expect(await hidden.text()).not.toContain('private-offer');
    const replacement = crypto.randomUUID();
    await page.request.post(endpoint, {data:{id, session:replacement, kind:'join'}});
    await page.request.post(endpoint, {data:{id, session, kind:'leave'}});
    const current = await page.request.post(endpoint, {data:{id, session:replacement, kind:'sync', received:[]}});
    expect(current.ok()).toBe(true);
    const stale = await page.request.post(endpoint, {data:{id, session, kind:'sync', received:[]}});
    expect(stale.status()).toBe(409);
  } finally {
    await second.close();
    await third.close();
  }
});
