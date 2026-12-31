import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import type { Flight } from '../lib/flights/schema';

const FLIGHTS_FILE = join(process.cwd(), 'content', 'flights.json');

async function openTravelWithFlights(page: Page, flights: Flight[]) {
  await writeFile(FLIGHTS_FILE, JSON.stringify(flights));
  // Next dev rewrites its route manifest on fixture changes. Wait for it to serve Travel again.
  await expect.poll(async () => (await page.request.get('/travel')).status(), { timeout: 30_000 }).toBe(200);
  await page.goto('/travel');
}

const FIXTURE_FLIGHTS: Flight[] = [
  {
    id: '2023-11-02-HND-ITM-JL113',
    date: '2023-11-02',
    flightNumber: 'JL113',
    airline: { iata: 'JL', name: 'Japan Airlines' },
    departure: {
      airport: {
        iata: 'HND',
        name: 'Tokyo Haneda Airport',
        city: 'Tokyo',
        country: 'JP',
        lat: 35.5494,
        lon: 139.7798,
      },
      scheduled: '10:30',
      actual: '10:32',
      terminal: '1',
      gate: '14',
    },
    arrival: {
      airport: {
        iata: 'ITM',
        name: 'Osaka International Airport',
        city: 'Osaka',
        country: 'JP',
        lat: 34.7855,
        lon: 135.4382,
      },
      scheduled: '11:40',
      actual: '11:36',
      terminal: 'N',
      gate: '17',
    },
    aircraft: { type: 'Airbus A350-900', icao: 'A359', registration: 'JA05XJ' },
    seat: { number: '22K', class: 'economy' },
    distanceKm: 403,
    durationMinutes: 70,
    reason: 'leisure',
    notes: 'Mount Fuji visible on the right side',
  },
  {
    id: '2024-03-15-NRT-SFO-NH8',
    date: '2024-03-15',
    flightNumber: 'NH8',
    airline: { iata: 'NH', name: 'All Nippon Airways' },
    departure: {
      airport: {
        iata: 'NRT',
        name: 'Narita International Airport',
        city: 'Tokyo',
        country: 'JP',
        lat: 35.772,
        lon: 140.3929,
      },
      scheduled: '17:00',
      actual: '17:05',
      terminal: '1',
      gate: '52',
    },
    arrival: {
      airport: {
        iata: 'SFO',
        name: 'San Francisco International Airport',
        city: 'San Francisco',
        country: 'US',
        lat: 37.6213,
        lon: -122.379,
      },
      scheduled: '10:15',
      actual: '10:02',
      terminal: 'I',
      gate: 'G4',
    },
    aircraft: { type: 'Boeing 777-300ER', icao: 'B77W', registration: 'JA795A' },
    seat: { number: '12A', class: 'business' },
    distanceKm: 8246,
    durationMinutes: 557,
    reason: 'leisure',
    notes: 'Smooth Pacific crossing',
  },
  {
    id: '2025-01-10-SFO-JFK-B616',
    date: '2025-01-10',
    flightNumber: 'B616',
    airline: { iata: 'B6', name: 'JetBlue' },
    departure: {
      airport: {
        iata: 'SFO',
        name: 'San Francisco International Airport',
        city: 'San Francisco',
        country: 'US',
        lat: 37.6213,
        lon: -122.379,
      },
      scheduled: '08:00',
      actual: null,
      terminal: '1',
      gate: null,
    },
    arrival: {
      airport: {
        iata: 'JFK',
        name: 'John F. Kennedy International Airport',
        city: 'New York',
        country: 'US',
        lat: 40.6413,
        lon: -73.7781,
      },
      scheduled: '16:35',
      actual: null,
      terminal: '5',
      gate: null,
    },
    aircraft: { type: 'Airbus A321neo', icao: 'A21N', registration: null },
    seat: { number: '5F', class: 'mint' },
    distanceKm: 4152,
    durationMinutes: 335,
    reason: 'work',
    notes: null,
  },
];

test('travel page Flights tab switches with keyboard/click, renders stats, arcs, and expandable list', async ({ page }) => {
  test.setTimeout(60_000);
  const runtimeErrors: string[] = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') runtimeErrors.push(message.text());
  });

  const original = await readFile(FLIGHTS_FILE, 'utf8');

  try {
    await openTravelWithFlights(page, FIXTURE_FLIGHTS);
    const heading = page.getByRole('heading', { name: 'Travel' });
    await expect(heading).toBeVisible({ timeout: 30_000 });

    const tablist = page.getByRole('tablist');
    const countriesTab = tablist.getByRole('tab', { name: 'Countries' });
    const flightsTab = tablist.getByRole('tab', { name: 'Flights' });
    await expect(flightsTab).toBeVisible();
    await expect(countriesTab).toHaveAttribute('aria-selected', 'true');

    // Keyboard navigation reaches Flights via End and wraps cleanly with ArrowRight/ArrowLeft.
    await countriesTab.focus();
    await page.keyboard.press('End');
    await expect(flightsTab).toHaveAttribute('aria-selected', 'true');
    await expect(flightsTab).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(countriesTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('ArrowLeft');
    await expect(flightsTab).toHaveAttribute('aria-selected', 'true');

    // Stats header renders totals above the tablist (matching Countries / US states / Japan prefectures).
    await expect(page.locator('[data-flight-stat="total-flights"]')).toHaveText('3');
    const statsBox = await page.locator('[data-flight-stat="total-flights"]').boundingBox();
    const tabsBox = await tablist.boundingBox();
    expect(statsBox && tabsBox && statsBox.y < tabsBox.y).toBe(true);
    await expect(page.locator('[data-flight-stat="distance"]')).toContainText('12,801 km');
    await expect(page.locator('[data-flight-stat="distance"]')).toContainText('7,954 mi');
    await expect(page.locator('[data-flight-stat="duration"]')).toHaveText('16h 2m');
    await expect(page.locator('[data-flight-stat="airports"]')).toHaveText('5');
    await expect(page.locator('[data-flight-stat="airlines"]')).toHaveText('3');
    await expect(page.getByRole('link', { name: '2026 flight passport' })).toHaveCount(0);

    // Great-circle arc map renders 5 airport markers, 4 path segments, and keeps dots zoom-scaled on zoom/reset.
    await expect(page.locator('[data-flight-map]')).toBeVisible();
    await expect(page.locator('[data-flight-map] [data-airport-iata]')).toHaveCount(5);
    await expect(page.locator('[data-flight-map] [data-flight-route]')).toHaveCount(4);
    await expect(page.getByLabel('Map zoom')).toHaveText('100%');
    const radiusAt100 = Number(await page.locator('[data-airport-iata="SFO"]').getAttribute('r'));
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.getByLabel('Map zoom')).toHaveText('150%');
    const radiusAt150 = Number(await page.locator('[data-airport-iata="SFO"]').getAttribute('r'));
    expect(radiusAt150).toBeLessThan(radiusAt100);
    await page.getByRole('button', { name: 'Reset map' }).click();
    await expect(page.getByLabel('Map zoom')).toHaveText('100%');

    // Clicking an airport dot filters the flight log to all flights to & from that airport.
    await page.locator('[data-flight-map]').scrollIntoViewIfNeeded();
    await page.locator('[data-airport-button="SFO"]').click();
    await expect(page.locator('[data-airport-button="SFO"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'SFO' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Flight log' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.locator('[data-flight-id="2025-01-10-SFO-JFK-B616"]')).toBeVisible();
    await expect(page.locator('[data-flight-id="2024-03-15-NRT-SFO-NH8"]')).toBeVisible();
    await page.getByRole('button', { name: 'Show all flights' }).click();
    await expect(page.getByRole('heading', { name: 'Flight log' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Flight log' }).getByRole('listitem')).toHaveCount(3);

    // Clicking a route segment on the map filters the flight log to flights on that route.
    await page.locator('[data-flight-map]').scrollIntoViewIfNeeded();
    const jfkSfoMidpoint = await page.locator('[data-flight-route-group="JFK-SFO"] path').first().evaluate((el) => {
      const path = el as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() / 2);
      const ctm = path.getScreenCTM();
      if (!ctm) throw new Error('Missing screen CTM for flight route path');
      const screen = new DOMPoint(point.x, point.y).matrixTransform(ctm);
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(jfkSfoMidpoint.x, jfkSfoMidpoint.y);
    await expect(page.locator('[data-flight-route-group="JFK-SFO"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: 'JFK ↔ SFO' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Flight log' }).getByRole('listitem')).toHaveCount(1);
    await expect(page.locator('[data-flight-id="2025-01-10-SFO-JFK-B616"]')).toBeVisible();
    await page.getByRole('button', { name: 'Show all flights' }).click();
    await expect(page.getByRole('heading', { name: 'Flight log' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Flight log' }).getByRole('listitem')).toHaveCount(3);

    // Wrapped insights cards render and support cadence/metric toggles, airport filtering, and year switching.
    const wrapped = page.locator('[data-flight-wrapped]');
    await expect(wrapped).toBeVisible();
    await expect(wrapped.getByRole('heading', { name: 'Flight Insights' })).toBeVisible();
    await expect(wrapped.locator('[data-wrapped-stat="domestic"]')).toHaveText('2');
    await expect(wrapped.locator('[data-wrapped-stat="international"]')).toHaveText('1');
    await expect(wrapped.locator('[data-wrapped-stat="long-haul"]')).toHaveText('2');

    // Toggle Flights per Month -> Weekday.
    await expect(wrapped.locator('[data-cadence-mode="month"]')).toBeVisible();
    await wrapped.getByRole('button', { name: 'Weekday' }).click();
    await expect(wrapped.locator('[data-cadence-mode="weekday"]')).toBeVisible();

    // Toggle Top Airlines Flights -> Distance.
    await expect(wrapped.locator('[data-airline-metric="flights"]')).toBeVisible();
    await wrapped.getByRole('button', { name: 'Distance' }).click();
    await expect(wrapped.locator('[data-airline-metric="distance"]')).toBeVisible();

    // Distance cosmic comparisons + Main airport compass rose.
    await expect(wrapped.locator('[data-wrapped-card="distance"]')).toContainText('Around Earth');
    await expect(wrapped.locator('[data-wrapped-card="distance"]')).toContainText('To the Moon');
    await expect(wrapped.locator('[data-wrapped-card="distance"]')).toContainText('Around the Sun');
    await expect(wrapped.locator('[data-main-airport="SFO"]')).toBeVisible();

    // Year switcher filters top summary header, Wrapped heading, and flight log.
    await page.locator('[data-flight-year="2025"]').click();
    await expect(page.locator('[data-flight-stat="total-flights"]')).toHaveText('1');
    await expect(wrapped.getByRole('heading', { name: '2025 Wrapped' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Flight log' }).getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: 'All time' }).click();
    await expect(page.locator('[data-flight-stat="total-flights"]')).toHaveText('3');
    await expect(wrapped.getByRole('heading', { name: 'Flight Insights' })).toBeVisible();

    // Flight list is sorted newest-first.
    const items = page.getByRole('list', { name: 'Flight log' }).getByRole('listitem');
    await expect(items).toHaveCount(3);
    const ids = await items.evaluateAll((elements) => elements.map((el) => el.getAttribute('data-flight-id')));
    expect(ids).toEqual([
      '2025-01-10-SFO-JFK-B616',
      '2024-03-15-NRT-SFO-NH8',
      '2023-11-02-HND-ITM-JL113',
    ]);

    // Summary row shows IATA codes, cities, date, flight number + airline, aircraft, cabin class (without seat number).
    const nh8Row = page.locator('[data-flight-id="2024-03-15-NRT-SFO-NH8"]');
    await expect(nh8Row).toContainText('NRT');
    await expect(nh8Row).toContainText('SFO');
    await expect(nh8Row).toContainText('Tokyo to San Francisco');
    await expect(nh8Row).toContainText('NH8');
    await expect(nh8Row).toContainText('All Nippon Airways');
    await expect(nh8Row).toContainText('Mar 15, 2024');
    await expect(nh8Row).toContainText('Boeing 777-300ER');
    await expect(nh8Row).toContainText('business');
    await expect(nh8Row).not.toContainText('12A');

    // Expanding row reveals times, terminals/gates, registration, and notes.
    await expect(nh8Row.getByText('JA795A')).toBeHidden();
    await nh8Row.locator('summary').click();
    await expect(nh8Row.getByText('JA795A')).toBeVisible();
    await expect(nh8Row.getByText('T1 · Gate 52')).toBeVisible();
    await expect(nh8Row.getByText('TI · Gate G4')).toBeVisible();
    await expect(nh8Row.getByText('17:05')).toBeVisible();
    await expect(nh8Row.getByText('Smooth Pacific crossing')).toBeVisible();

    // Mobile viewport has no horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    // Empty state renders gracefully when flights.json is empty.
    await openTravelWithFlights(page, []);
    await page.getByRole('tab', { name: 'Flights' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'No flights recorded yet.' })).toBeVisible();

    expect(runtimeErrors).toEqual([]);
  } finally {
    await writeFile(FLIGHTS_FILE, original, 'utf8');
  }
});

test('share the 2026 flight passport from Travel on a phone', async ({ page, context }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const original = await readFile(FLIGHTS_FILE, 'utf8');
  const [domestic, pacific, older] = FIXTURE_FLIGHTS;
  const flights = [
    older,
    { ...pacific, id: '2026-01-01-NRT-SFO-NH8', date: '2026-01-01' },
    { ...pacific, id: '2026-12-31-NRT-SFO-NH8', date: '2026-12-31', durationMinutes: null },
    { ...domestic, id: '2027-01-01-HND-ITM-JL113', date: '2027-01-01' },
  ];
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 390, height: 844 });
    await openTravelWithFlights(page, flights);
    await page.getByRole('tab', { name: 'Flights' }).click();
    const passport = page.getByRole('link', { name: '2026 flight passport' });
    await expect(passport).toBeVisible();
    expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('passport.png')))).toBe(false);
    await passport.press('Enter');
    await expect(page).toHaveURL(/\/travel\/flights\/2026$/, { timeout: 30_000 });
    const card = page.getByRole('img', { name: /2026 flight passport/i });
    await expect(card).toHaveAccessibleName(/2 flights.*10,248 mi.*9h 17m.*1 of 2 flights.*2 airports.*1 airline/);
    await expect(card).toHaveAccessibleName(/Japan, United States/);
    const routes = page.getByRole('list', { name: 'Mapped routes' });
    await expect(routes.getByRole('listitem')).toHaveText(['Tokyo (NRT) and San Francisco (SFO)']);
    await expect(page.locator('[data-flight-wrapped]')).toBeVisible();
    await expect(page.locator('[data-flight-wrapped]').getByRole('heading', { name: '2026 Wrapped' })).toBeVisible();
    await expect(page.locator('[data-wrapped-card="compass"]')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/Smooth Pacific crossing|12A/);
    await expect(card).toHaveAttribute('width', '1080');
    await expect(card).toHaveAttribute('height', '1350');
    await card.evaluate(async image => {
      if (image instanceof HTMLImageElement) await image.decode();
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const source = await card.evaluate(image => image instanceof HTMLImageElement ? image.src : '');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/travel\/flights\/2026\/passport.png$/);
    await page.getByRole('button', { name: 'Copy link' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PNG' }).click();
    const png = await readFile(await (await download).path());
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.equals(await (await page.request.get(source)).body())).toBe(true);
    await test.info().attach('e2e-fixture-passport.png', { body: await page.screenshot(), contentType: 'image/png' });
    await test.info().attach('e2e-fixture-passport.json', {
      body: JSON.stringify({ alt: await card.getAttribute('alt'), bytes: png.length }), contentType: 'application/json',
    });
    expect(errors).toEqual([]);
  } finally {
    await writeFile(FLIGHTS_FILE, original);
  }
});
