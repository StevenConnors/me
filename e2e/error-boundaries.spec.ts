import { expect, test } from '@playwright/test';

test('a route error lets mobile visitors retry or go home', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const unexpectedErrors: string[] = [];
  const sentryRequests: string[] = [];
  page.on('pageerror', (error) => {
    if (!error.message.includes('Error boundary fixture')) unexpectedErrors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Error boundary fixture|above error occurred/.test(message.text())) {
      unexpectedErrors.push(message.text());
    }
  });
  await page.route('https://sentry.invalid/**', async (route) => {
    sentryRequests.push(route.request().url());
    await route.abort();
  });

  await page.goto('/e2e/error-boundary');
  await page.getByRole('button', { name: 'Trigger fixture error' }).click();

  const fallback = page.getByRole('main');
  await expect(fallback.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(fallback).not.toContainText('Error boundary fixture');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const retry = fallback.getByRole('button', { name: 'Try again' });
  const home = fallback.getByRole('link', { name: 'Go home' });
  await expect(home).toHaveAttribute('href', '/');
  await retry.focus();
  await page.keyboard.press('Tab');
  await expect(home).toBeFocused();
  await test.info().attach('e2e-fixture-error-boundary-mobile.png', {
    body: await fallback.screenshot(),
    contentType: 'image/png',
  });
  await page.keyboard.press('Shift+Tab');
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Trigger fixture error' })).toBeVisible();
  expect(unexpectedErrors).toEqual([]);
  expect(sentryRequests).toEqual([]);
  await test.info().attach('e2e-fixture-error-boundary.json', {
    body: JSON.stringify({ viewportWidth: 390, recovered: true, unexpectedErrors, sentryRequests }),
    contentType: 'application/json',
  });
});
