import { expect, test } from '@playwright/test';
import { MongoClient } from 'mongodb';

const MONGODB_URI =
  process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e';

const createdIds: string[] = [];

test.afterAll(async () => {
  if (!createdIds.length) return;
  const client = new MongoClient(MONGODB_URI);
  try {
    await client.connect();
    await client
      .db()
      .collection('poker_schedules')
      .deleteMany({ _id: { $in: createdIds } as never });
  } finally {
    await client.close();
  }
});

test('first, middle, and last participant flow with auto-revealed results and 390px layout', async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/poker/schedule');
  await expect(
    page.getByRole('heading', { name: /Poker Schedule/i }),
  ).toBeVisible({ timeout: 30_000 });

  // Default player count is 5
  const playersInput = page.getByLabel(/Number of players/i);
  await expect(playersInput).toHaveValue('5');

  // No horizontal overflow on 390px creation screen
  const createOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(createOverflow).toBe(false);

  // First person creates a 3-player schedule for 2027-01-08..2027-01-12
  await playersInput.fill('3');
  await page.getByLabel(/Start date/i).fill('2027-01-08');
  await page.getByLabel(/End date/i).fill('2027-01-12');
  await page.getByLabel(/Your name/i).fill('Steven');

  // Pick Jan 9, Jan 10, Jan 11
  await page.getByRole('button', { name: /January 9, 2027/i }).click();
  await page.getByRole('button', { name: /January 10, 2027/i }).click();
  await page.getByRole('button', { name: /January 11, 2027/i }).click();
  await expect(
    page.getByRole('button', { name: /January 10, 2027/i }),
  ).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: /Create schedule/i }).click();
  await expect(page).toHaveURL(/\/poker\/schedule\/[a-z0-9_-]+(?:\?created=1)?$/i, {
    timeout: 15_000,
  });

  const shareUrlInput = page.getByLabel(/Shareable schedule link/i);
  await expect(shareUrlInput).toHaveValue(/^http:\/\/.+\/poker\/schedule\/[a-z0-9_-]+$/i);
  const shareUrl = await shareUrlInput.inputValue();
  const scheduleId = shareUrl.split('/').pop()!;
  createdIds.push(scheduleId);

  await expect(page.getByText(/1 of 3 responded/i)).toBeVisible();
  await expect(page.getByLabel('Responded players').getByText('Steven')).toBeVisible();
  await expect(page.getByRole('button', { name: /Copy link/i })).toBeVisible();
  await expect(page.getByText(/Everyone’s in|Everyone's in/i)).toHaveCount(0);

  await testInfo.attach('e2e-fixture-first-person.png', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  // Middle person opens link in a fresh context
  const middleContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const middlePage = await middleContext.newPage();
  middlePage.on('pageerror', (err) => errors.push(`middle pageerror: ${err.message}`));
  try {
    await middlePage.goto(shareUrl);
    await expect(middlePage.getByText(/1 of 3 responded/i)).toBeVisible({
      timeout: 15_000,
    });
    await middlePage.getByLabel(/Your name/i).fill('Kenji');
    await middlePage.getByRole('button', { name: /January 8, 2027/i }).click();
    await middlePage.getByRole('button', { name: /January 10, 2027/i }).click();
    await middlePage.getByRole('button', { name: /January 11, 2027/i }).click();
    await middlePage.getByRole('button', { name: /Save availability/i }).click();

    await expect(middlePage.getByText(/2 of 3 responded/i)).toBeVisible();
    await expect(middlePage.getByText(/Everyone’s in|Everyone's in/i)).toHaveCount(0);

    // Re-submitting with a corrected name replaces the existing vote instead of double-counting
    await middlePage.getByRole('button', { name: /Update my dates/i }).click();
    await middlePage.getByLabel(/Your name/i).fill('Kenji T');
    await middlePage.getByRole('button', { name: /January 11, 2027/i }).click();
    await middlePage.getByRole('button', { name: /Save availability/i }).click();
    await expect(middlePage.getByText(/2 of 3 responded/i)).toBeVisible();
    await expect(middlePage.getByLabel('Responded players').getByText('Kenji T')).toBeVisible();
    await expect(middlePage.getByText(/Everyone’s in|Everyone's in/i)).toHaveCount(0);

    await testInfo.attach('e2e-fixture-middle-person.png', {
      body: await middlePage.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  } finally {
    await middleContext.close();
  }

  // Last person opens link in a third context and submits -> results auto-reveal
  const lastContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const lastPage = await lastContext.newPage();
  lastPage.on('pageerror', (err) => errors.push(`last pageerror: ${err.message}`));
  try {
    await lastPage.goto(shareUrl);
    await expect(lastPage.getByText(/2 of 3 responded/i)).toBeVisible({
      timeout: 15_000,
    });
    await lastPage.getByLabel(/Your name/i).fill('Mika');
    await lastPage.getByRole('button', { name: /January 10, 2027/i }).click();
    await lastPage.getByRole('button', { name: /January 12, 2027/i }).click();
    await lastPage.getByRole('button', { name: /Save availability/i }).click();

    // Auto-revealed results banner and winning day (Jan 10 — 3 / 3 free)
    await expect(lastPage.getByText(/Everyone’s in|Everyone's in/i)).toBeVisible();
    await expect(lastPage.getByText(/3 of 3 responded/i)).toBeVisible();
    const resultsRegion = lastPage.getByRole('region', { name: /Best poker nights|Schedule results/i });
    await expect(resultsRegion.getByText(/Jan 10/i)).toBeVisible();
    await expect(resultsRegion.getByText(/3 \/ 3 free/i)).toBeVisible();

    const resultsOverflow = await lastPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(resultsOverflow).toBe(false);

    // Reload persists completed state; reopening editor loads saved dates instead of wiping them
    await lastPage.reload();
    await expect(lastPage.getByText(/Everyone’s in|Everyone's in/i)).toBeVisible();
    await expect(resultsRegion.getByText(/Jan 10/i)).toBeVisible();

    await lastPage.getByRole('button', { name: /Update dates/i }).click();
    await lastPage.getByLabel(/Your name/i).fill('Mika');
    await expect(
      lastPage.getByRole('button', { name: /January 10, 2027/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      lastPage.getByRole('button', { name: /January 12, 2027/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    // Continuing to type a longer new name clears the preloaded dates instead of editing Mika
    await lastPage.getByLabel(/Your name/i).fill('Mikaela');
    await expect(
      lastPage.getByRole('button', { name: /January 10, 2027/i }),
    ).toHaveAttribute('aria-pressed', 'false');
    await lastPage.getByRole('button', { name: /Cancel/i }).click();

    await testInfo.attach('e2e-fixture-last-person-results.png', {
      body: await lastPage.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await testInfo.attach('e2e-fixture-observation.json', {
      body: Buffer.from(
        JSON.stringify(
          {
            scheduleId,
            shareUrl,
            winningDate: '2027-01-10',
            errors,
          },
          null,
          2,
        ),
      ),
      contentType: 'application/json',
    });
  } finally {
    await lastContext.close();
  }

  expect(errors).toEqual([]);
});

test('partial overlap results, validation errors, concurrent writes, and 404 state', async ({
  page,
  request,
}) => {
  // API validation checks
  const badRange = await request.post('/api/poker/schedule', {
    data: {
      startDate: '2027-02-10',
      endDate: '2027-02-05',
      expectedCount: 5,
      name: 'Steven',
      availableDates: [],
    },
  });
  expect(badRange.status()).toBe(400);

  const tooLong = await request.post('/api/poker/schedule', {
    data: {
      startDate: '2027-01-01',
      endDate: '2027-04-15',
      expectedCount: 5,
      name: 'Steven',
      availableDates: ['2027-01-02'],
    },
  });
  expect(tooLong.status()).toBe(400);

  const badCount = await request.post('/api/poker/schedule', {
    data: {
      startDate: '2027-02-01',
      endDate: '2027-02-05',
      expectedCount: 1,
      name: 'Steven',
      availableDates: ['2027-02-02'],
    },
  });
  expect(badCount.status()).toBe(400);

  // Create a 3-person schedule with no 100% overlap day + test concurrent writes
  const createdRes = await request.post('/api/poker/schedule', {
    data: {
      startDate: '2027-03-01',
      endDate: '2027-03-04',
      expectedCount: 3,
      name: 'Aya',
      availableDates: ['2027-03-01', '2027-03-02', '2027-03-02'],
    },
  });
  expect(createdRes.status()).toBe(201);
  const created = await createdRes.json();
  createdIds.push(created.id);

  // Out-of-range date rejected
  const outOfRange = await request.post(`/api/poker/schedule/${created.id}/respond`, {
    data: {
      name: 'Ren',
      availableDates: ['2027-03-10'],
    },
  });
  expect(outOfRange.status()).toBe(400);

  // Concurrent submissions from 2 players must both persist
  const [r1, r2] = await Promise.all([
    request.post(`/api/poker/schedule/${created.id}/respond`, {
      data: { name: 'Ren', availableDates: ['2027-03-02', '2027-03-03'] },
    }),
    request.post(`/api/poker/schedule/${created.id}/respond`, {
      data: { name: 'Taro', availableDates: ['2027-03-03', '2027-03-04'] },
    }),
  ]);
  expect(r1.status()).toBe(200);
  expect(r2.status()).toBe(200);

  // Open page and verify partial-overlap message
  await page.goto(`/poker/schedule/${created.id}`);
  await expect(page.getByText(/no day works for all 3/i)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(/2 \/ 3 free/i).first()).toBeVisible();

  // Unknown schedule ID -> 404 API and 404 not-found UI
  const missingApi = await request.get('/api/poker/schedule/does-not-exist-999');
  expect(missingApi.status()).toBe(404);

  const missingPage = await page.goto('/poker/schedule/does-not-exist-999');
  expect(missingPage?.status()).toBe(404);
  await expect(page.getByText(/Schedule not found/i)).toBeVisible({
    timeout: 15_000,
  });
});
