import { expect, test } from '@playwright/test';

test('Retry reloads media after the media request fails', async ({ page }) => {
  let mediaRequests = 0;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('503')) errors.push(message.text());
  });
  await page.route('**/api/admin/media?*', async (route) => {
    mediaRequests += 1;
    if (mediaRequests === 1) return route.fulfill({ status: 503, json: { error: { message: 'Media is temporarily unavailable' } } });
    return route.continue();
  });

  await page.goto('/admin/media');
  const alert = page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Retry' }) });
  await expect(alert).toContainText('Media is temporarily unavailable');
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByText(/\d+ assets? in this view/)).toBeVisible();
  expect(mediaRequests).toBe(2);
  expect(errors).toEqual([]);
});
