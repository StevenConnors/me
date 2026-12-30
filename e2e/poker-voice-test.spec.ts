import { expect, test } from '@playwright/test';

const MOCK_MOONSHINE_ESM = `
export class Transcriber {
  constructor(model, callbacks) {
    this.model = model;
    this.callbacks = callbacks;
    this.sttModel = { getLatency: () => 184 };
    this._onCommit = (event) => {
      this.callbacks.onSpeechStart?.();
      this.callbacks.onSpeechEnd?.();
      this.callbacks.onTranscriptionCommitted?.(event.detail);
    };
  }
  attachStream(stream) { this.stream = stream; }
  async load() {
    this.callbacks.onModelLoadStarted?.();
    this.callbacks.onModelLoaded?.();
  }
  async start() {
    await this.load();
    window.addEventListener('moonshine-commit', this._onCommit);
    this.callbacks.onTranscribeStarted?.();
  }
  stop() {
    window.removeEventListener('moonshine-commit', this._onCommit);
    this.callbacks.onTranscribeStopped?.();
  }
}
`;

test('voice STT sandbox stays lazy on load, parses conversational bets across engines, and handles errors at 390px', async ({page}) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  const cdnRequests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.setViewportSize({width: 390, height: 844});

  await page.route('https://cdn.jsdelivr.net/npm/@moonshine-ai/moonshine-js**', route => {
    cdnRequests.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'application/javascript; charset=utf-8',
      body: MOCK_MOONSHINE_ESM,
    });
  });

  await page.addInitScript(() => {
    let micRequests = 0;
    let activeTracks = 0;
    Object.defineProperty(window, '__voiceTestStats', {
      get: () => ({micRequests, activeTracks}),
    });
    const fakeMediaDevices = {
      getUserMedia: async () => {
        micRequests++;
        activeTracks++;
        let stopped = false;
        const track = {
          stop() {
            if (!stopped) {
              stopped = true;
              activeTracks--;
            }
          },
        };
        return {getTracks: () => [track], getAudioTracks: () => [track]};
      },
    };
    Object.defineProperty(navigator, 'mediaDevices', {value: fakeMediaDevices, configurable: true});

    class MockSpeechRecognition {
      static async available() { return 'available'; }
      processLocally = false;
      lang = 'en-US';
      onstart?: () => void;
      onend?: () => void;
      onnomatch?: () => void;
      onerror?: (event: {error: string}) => void;
      onresult?: (event: object) => void;
      private handler?: (event: Event) => void;
      start() {
        this.handler = (event: Event) => {
          if (!(event instanceof CustomEvent)) return;
          const {transcript, final, denied} = event.detail;
          if (denied) {
            this.onerror?.({error: 'not-allowed'});
            return;
          }
          this.onresult?.({resultIndex: 0, results: [{isFinal: final, 0: {transcript}}]});
        };
        window.addEventListener('browser-speech', this.handler);
        this.onstart?.();
      }
      abort() {
        if (this.handler) window.removeEventListener('browser-speech', this.handler);
        this.onend?.();
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', {value: MockSpeechRecognition, configurable: true});
  });

  await page.goto('/poker/voice-test');
  await expect(page.getByRole('heading', {name: /Voice Bet STT/i})).toBeVisible({timeout: 30_000});

  // No eager model download or mic prompt on initial load.
  expect(cdnRequests).toEqual([]);
  const initialStats = await page.evaluate(() => Reflect.get(window, '__voiceTestStats'));
  expect(initialStats).toEqual({micRequests: 0, activeTracks: 0});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Test Moonshine Tiny engine on demand.
  await page.getByRole('button', {name: /Start listening/i}).click();
  await expect(page.getByRole('status')).toHaveText(/Listening \(Moonshine Tiny\)/);
  expect(cdnRequests.length).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('moonshine-commit', {detail: 'Alright I call.'})));
  const resultRegion = page.getByRole('region', {name: /Latest result/i});
  await expect(resultRegion).toContainText('Alright I call.');
  await expect(resultRegion).toContainText(/CALL/i);
  await expect(resultRegion).toContainText(/184 ms/);
  await expect(resultRegion).toContainText(/Moonshine Tiny/i);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('moonshine-commit', {detail: 'I might call'})));
  await expect(resultRegion).toContainText(/Ignored/i);

  // Switch to Browser SpeechRecognition — Moonshine mic track must be stopped.
  await page.getByRole('radio', {name: /Browser SpeechRecognition/i}).click();
  const afterSwitchStats = await page.evaluate(() => Reflect.get(window, '__voiceTestStats'));
  expect(afterSwitchStats.activeTracks).toBe(0);

  await page.getByRole('button', {name: /Start listening/i}).click();
  await expect(page.getByRole('status')).toHaveText(/Listening \(Browser/);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('browser-speech', {
    detail: {transcript: 'okay make it 50', final: true},
  })));
  await expect(resultRegion).toContainText(/RAISE TO 50/i);
  await expect(resultRegion).toContainText(/Browser/i);

  // Switch mock table limits to "Checked to you" and test conversational check.
  await page.getByRole('radio', {name: /Checked to you/i}).click();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('browser-speech', {
    detail: {transcript: "alright I'll check", final: true},
  })));
  await expect(resultRegion).toContainText(/CHECK/i);

  // Denied mic permission shows error cleanly without console errors.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('browser-speech', {
    detail: {transcript: '', final: true, denied: true},
  })));
  await expect(page.getByRole('alert').filter({hasText: /microphone/i})).toBeVisible();

  // Manual phrase tester works without mic.
  await page.getByLabel(/Test a phrase/i).fill('should I call?');
  await page.getByRole('button', {name: /^Test$/}).click();
  await expect(resultRegion).toContainText(/Ignored/i);

  // Log has entries and Clear resets it.
  const log = page.getByRole('textbox', {name: /Transcript log/i});
  await expect(log).toHaveValue(/Alright I call\./);
  await expect(log).toHaveValue(/okay make it 50/);
  await test.info().attach('e2e-fixture-voice-test.png', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'});
  await page.getByRole('button', {name: /Clear log/i}).click();
  await expect(log).toHaveValue('');

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  await test.info().attach('e2e-fixture-voice-test.json', {
    body: JSON.stringify({cdnRequests: cdnRequests.length, errors}),
    contentType: 'application/json',
  });
});
