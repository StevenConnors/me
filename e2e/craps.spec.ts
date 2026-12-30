import { expect, test } from '@playwright/test';

test.describe('Multiplayer Craps (/craps)', () => {
  test('host creates room, friend joins and gets approved, bets via AI dealer, rolls dice with live sync, and mobile 390px has no overflow', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(60_000);
    const errors: string[] = [];

    const hostContext = await browser.newContext({
      viewport: { width: 1280, height: 860 },
    });
    const guestContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });

    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    let expectingValidation400 = false;

    for (const [label, page] of [
      ['host', hostPage],
      ['guest', guestPage],
    ] as const) {
      page.on('pageerror', (err) => errors.push(`${label} pageerror: ${err.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          if (
            expectingValidation400 &&
            msg.text().includes('responded with a status of 400')
          ) {
            return;
          }
          errors.push(`${label} console.error: ${msg.text()}`);
        }
      });
    }

    try {
      // 1. Host opens /craps and creates a room
      await hostPage.goto('/craps');
      await expect(
        hostPage.getByRole('heading', { name: /craps/i }),
      ).toBeVisible({ timeout: 30_000 });

      await hostPage.getByLabel(/your nickname/i).fill('HostYuji');
      await hostPage.getByLabel(/table name/i).fill('Friday Craps');
      await hostPage.getByLabel(/minimum bet/i).fill('10');
      await hostPage.getByLabel(/starting buy-in/i).fill('500');
      await hostPage.getByRole('button', { name: /create table/i }).click();

      await expect(hostPage).toHaveURL(/\/craps\/[A-Z0-9]{6}$/, {
        timeout: 20_000,
      });
      const roomUrl = hostPage.url();
      const roomId = roomUrl.split('/').pop() ?? '';
      expect(roomId).toMatch(/^[A-Z0-9]{6}$/);

      await expect(
        hostPage.getByRole('heading', { name: 'Friday Craps' }),
      ).toBeVisible();
      await expect(
        hostPage.getByLabel('Seated players').getByText(/HostYuji/),
      ).toBeVisible();

      // 2. Guest opens shareable link in mobile viewport (390x844), picks seat & buy-in
      await guestPage.goto(`/craps/${roomId}`);
      await expect(
        guestPage.getByRole('heading', { name: /join friday craps/i }),
      ).toBeVisible({ timeout: 20_000 });

      // Check no horizontal overflow on mobile join screen
      const joinOverflow = await guestPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(joinOverflow).toBe(false);

      await guestPage.getByLabel(/nickname/i).fill('Alex');
      await guestPage.getByLabel(/buy-in chips/i).fill('400');
      await guestPage.getByRole('button', { name: /seat 2/i }).click();
      await guestPage.getByRole('button', { name: /request seat/i }).click();

      await expect(
        guestPage.getByText(/waiting for host approval/i),
      ).toBeVisible({ timeout: 10_000 });

      // 3. Host sees pending request live and approves Alex
      await hostPage.getByRole('button', { name: /host controls/i }).click();
      await expect(
        hostPage.getByRole('dialog', { name: /host controls/i }).getByText('Alex'),
      ).toBeVisible({ timeout: 10_000 });
      await hostPage.getByRole('button', { name: /approve alex/i }).click();

      // Guest transitions live to seated table view with $400 bankroll
      // On 390x844 portrait, the rotate-to-landscape prompt appears and can be dismissed or resolved by rotating to landscape
      await expect(guestPage.getByTestId('landscape-prompt')).toBeVisible({
        timeout: 10_000,
      });

      // Rotate guest phone into landscape mode (844x390) -> prompt disappears automatically
      await guestPage.setViewportSize({ width: 844, height: 390 });
      await expect(guestPage.getByTestId('landscape-prompt')).toBeHidden({
        timeout: 5_000,
      });

      await expect(guestPage.getByTestId('player-bankroll')).toHaveText('$400', {
        timeout: 10_000,
      });

      // Check no horizontal overflow on mobile landscape table screen
      const tableOverflow = await guestPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(tableOverflow).toBe(false);

      // Close host controls drawer
      await hostPage.getByRole('button', { name: /close host controls/i }).click();

      // 4. Host places Pass Line bet via AI dealer; Guest places "put 30 on 4" via AI dealer
      const hostDealerInput = hostPage.getByLabel(/dealer command/i);
      await hostDealerInput.fill('put 25 on pass line');
      await hostPage.getByRole('button', { name: /send bet/i }).click();
      await expect(hostPage.getByTestId('player-bankroll')).toHaveText('$475', {
        timeout: 10_000,
      });

      const guestDealerInput = guestPage.getByLabel(/dealer command/i);
      await guestDealerInput.fill('put 30 on 4');
      await guestPage.getByRole('button', { name: /send bet/i }).click();
      await expect(guestPage.getByTestId('player-bankroll')).toHaveText('$370', {
        timeout: 10_000,
      });

      // Both players see circular casino chip stacks with nickname tags on the authentic board
      await expect(
        hostPage.getByTestId('bet-zone-place-4').getByText(/Alex/),
      ).toBeVisible({ timeout: 10_000 });
      await expect(
        guestPage.getByTestId('bet-zone-pass').getByText(/HostYuji/),
      ).toBeVisible({ timeout: 10_000 });

      // 5. Minimum bet enforcement: $5 bet should be rejected when minBet is $10
      expectingValidation400 = true;
      await guestDealerInput.fill('put 5 on field');
      await guestPage.getByRole('button', { name: /send bet/i }).click();
      await expect(
        guestPage.getByLabel('AI Voice Dealer').getByRole('alert'),
      ).toContainText(/minimum bet/i, {
        timeout: 5_000,
      });
      expectingValidation400 = false;

      // 6. Open 3D WebGL Dice Table, superstitiously reface & swap dice, test overpowered foul, then swipe to throw!
      // The stage measures swipe speed with performance.now(), so drive gesture time explicitly.
      const clockStart = Date.now();
      await hostPage.clock.install({ time: clockStart });
      await hostPage.clock.pauseAt(clockStart + 10_000);
      await hostPage.getByTestId('open-3d-dice-btn').click();
      await expect(hostPage.getByTestId('craps-webgl-stage')).toBeVisible({
        timeout: 10_000,
      });
      // Primary roll interaction is swipe-to-throw (no Throw Dice button)
      await expect(hostPage.getByTestId('swipe-to-roll-cue')).toBeVisible();
      await expect(hostPage.getByTestId('webgl-throw-btn')).toHaveCount(0);

      const initialReadout = await hostPage.getByTestId('dice-set-readout').textContent();
      await hostPage.getByTestId('reface-left-btn').click();
      const refacedReadout = await hostPage.getByTestId('dice-set-readout').textContent();
      expect(refacedReadout).not.toBe(initialReadout);

      await hostPage.getByTestId('swap-dice-order-btn').click();
      const swappedReadout = await hostPage.getByTestId('dice-set-readout').textContent();
      expect(swappedReadout).not.toBe(refacedReadout);

      const swipeBox = await hostPage.getByTestId('webgl-swipe-surface').boundingBox();
      expect(swipeBox).not.toBeNull();
      if (!swipeBox) throw new Error('Missing swipe surface box');

      // 6a. Overpowered ultra-fast swipe sends dice off the table without settling bets
      const centerX = swipeBox.x + swipeBox.width * 0.5;
      const startY = swipeBox.y + swipeBox.height * 0.92;
      await hostPage.mouse.move(centerX, startY);
      await hostPage.mouse.down();
      await hostPage.clock.fastForward(65);
      await hostPage.mouse.move(centerX + 8, swipeBox.y + swipeBox.height * 0.15);
      await hostPage.mouse.up();
      await expect(hostPage.getByTestId('webgl-foul-banner')).toContainText(/off the table/i, {
        timeout: 5_000,
      });
      await expect(hostPage.getByTestId('webgl-roll-result')).toHaveCount(0);

      // 6b. Sweet-spot Pokémon GO upward swipe throws the dice cleanly!
      await hostPage.mouse.move(centerX, swipeBox.y + swipeBox.height * 0.85);
      await hostPage.mouse.down();
      await hostPage.clock.fastForward(250);
      await hostPage.mouse.move(centerX + 26, swipeBox.y + swipeBox.height * 0.25);
      await hostPage.mouse.up();

      // Result must NOT spoil immediately while dice are mid-air; wait for dice to settle
      await expect(hostPage.getByTestId('webgl-roll-result')).toHaveCount(0);
      await hostPage.clock.resume();
      await expect(hostPage.getByTestId('webgl-roll-result')).toBeVisible({
        timeout: 10_000,
      });
      await expect(guestPage.getByTestId('webgl-roll-result')).toBeVisible({
        timeout: 10_000,
      });

      // Close 3D stage on host and verify felt banner + reload persistence
      await hostPage.getByRole('button', { name: /close 3d dice table/i }).click();
      await expect(hostPage.getByTestId('last-roll-banner')).toBeVisible({
        timeout: 10_000,
      });

      // Reload persists room state
      await hostPage.reload();
      await expect(
        hostPage.getByRole('heading', { name: 'Friday Craps' }),
      ).toBeVisible({
        timeout: 15_000,
      });
      await expect(hostPage.getByTestId('last-roll-banner')).toBeVisible({
        timeout: 10_000,
      });

      // Attach artifacts
      const hostShot = await hostPage.screenshot({ fullPage: false });
      const guestShot = await guestPage.screenshot({ fullPage: false });
      await testInfo.attach('e2e-fixture-craps-host-desktop.png', {
        body: hostShot,
        contentType: 'image/png',
      });
      await testInfo.attach('e2e-fixture-craps-guest-mobile.png', {
        body: guestShot,
        contentType: 'image/png',
      });
      await testInfo.attach('e2e-fixture-craps-observation.json', {
        body: Buffer.from(
          JSON.stringify(
            {
              roomId,
              joinOverflow,
              tableOverflow,
              errors,
            },
            null,
            2,
          ),
        ),
        contentType: 'application/json',
      });

      expect(errors).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
