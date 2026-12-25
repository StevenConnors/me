import { expect, test } from '@playwright/test';

const stepTitles = [
  'Take the first gather', 'Center with newspaper', 'Start the bubble', 'Take the second gather',
  'Center the second gather', 'Reheat the glass', 'Blow out the cylinder', 'Make the jack line',
  'True the base', 'Attach the punty', 'Separate the blowpipe', 'Open and even the rim',
  'Knock off the punty', 'Anneal the tumbler',
];

test('Glass shows all fourteen tumbler diagrams, including on a narrow screen', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/glass', { timeout: 30_000 });
  const walkthrough = page.getByRole('region', { name: 'How a tumbler is blown' });
  await expect(walkthrough).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(walkthrough.getByRole('heading', { level: 3 })).toHaveText([
    'Gather & start', 'Build the shape', 'Prepare & transfer', 'Finish & cool',
  ]);
  await expect(walkthrough.getByRole('heading', { level: 4 })).toHaveText(stepTitles);
  const key = walkthrough.getByRole('complementary', { name: 'Heat in the glass' });
  for (const temperature of ['1,100 °C', '700–1,000 °C', '500 °C']) {
    await expect(key.getByText(temperature, { exact: false })).toBeVisible();
  }

  const diagrams = await walkthrough.getByRole('img').all();
  expect(diagrams).toHaveLength(stepTitles.length);
  for (const diagram of diagrams) {
    await expect(diagram).toHaveAccessibleName(/\S/);
    await expect(diagram).toHaveAttribute('loading', 'lazy');
    await diagram.scrollIntoViewIfNeeded();
    await expect.poll(() => diagram.evaluate(image => image instanceof HTMLImageElement && image.naturalWidth)).toBe(300);
  }
  const desktop = test.info().outputPath('e2e-fixture-glass-tumbler-desktop.png');
  await page.screenshot({ path: desktop, fullPage: true });
  await test.info().attach('e2e-fixture-glass-tumbler-desktop.png', { path: desktop, contentType: 'image/png' });

  await page.setViewportSize({ width: 390, height: 844 });
  await walkthrough.getByRole('link', { name: /Build the shape/ }).click();
  await expect(page).toHaveURL(/#glass-tumbler-shape$/);
  await expect(walkthrough.getByRole('heading', { name: 'Build the shape' })).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const mobile = test.info().outputPath('e2e-fixture-glass-tumbler-mobile.png');
  await page.screenshot({ path: mobile, fullPage: true });
  await test.info().attach('e2e-fixture-glass-tumbler-mobile.png', { path: mobile, contentType: 'image/png' });
  await test.info().attach('e2e-fixture-glass-tumbler-result.json', {
    body: JSON.stringify({ diagramCount: diagrams.length, mobileOverflow: overflow }), contentType: 'application/json',
  });
  expect(errors).toEqual([]);
});
