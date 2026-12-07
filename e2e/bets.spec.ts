import { MongoClient, type Db } from 'mongodb';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

const mongoUri = process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e';
const groupName = 'E2E College friends';
const groupIdPattern = /^[A-Za-z0-9_-]{22}$/;

function assertDisposableMongoUri(value: string) {
  const parsed = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || parsed.port !== '27018' || !parsed.pathname.slice(1).endsWith('_e2e')) {
    throw new Error('Bets E2E requires a local Mongo database on port 27018 with an *_e2e database name.');
  }
}

async function withCleanGroups(run: (db: Db) => Promise<void>) {
  assertDisposableMongoUri(mongoUri);
  const mongo = new MongoClient(mongoUri);
  await mongo.connect();
  const db = mongo.db();
  const clean = async () => {
    const groups = await db.collection('bet_groups').find({ name: { $regex: '^E2E ' } }).project({ _id: 1 }).toArray();
    const ids = groups.map((group) => String(group._id));
    await db.collection('bets').deleteMany({ groupId: { $in: ids } });
    await db.collection('bet_groups').deleteMany({ _id: { $in: ids } } as never);
  };
  await clean();
  try {
    await run(db);
  } finally {
    await clean();
    await mongo.close();
  }
}

type GroupBody = { group: { id: string; name: string } };
type BetBody = { bet: { id: string; version: number; wagers: { id: string; name: string; side: string; stakeCents: number }[]; outcome: { kind: string; result?: string; reason?: string | null } } };

async function createGroup(request: APIRequestContext, name = groupName) {
  const response = await request.post('/api/admin/bet-groups', { data: { name } });
  expect(response.status()).toBe(201);
  return (await response.json() as GroupBody).group;
}

function watchRuntimeErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path, fullPage: true, style: 'nextjs-portal { display: none !important; }' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

const newBet = { title: 'Alex has a kid', line: 'by Dec 31, 2028', sideLabels: { over: 'Yes', under: 'No' }, createdBy: 'Yuji', openingWager: { side: 'over', stake: '20' } };

test('bets API stores stakes in cents, locks settled bets and rejects bad, stale or cross-group writes', async ({ request }, testInfo) => {
  test.setTimeout(60_000);
  await withCleanGroups(async (db) => {
    const group = await createGroup(request);
    expect(group.id).toMatch(groupIdPattern);
    const other = await createGroup(request, 'E2E Other group');
    expect(other.id).not.toBe(group.id);
    const groupCount = await db.collection('bet_groups').countDocuments();
    for (const data of [{ name: '' }, { name: 'E2E Chosen', id: other.id }]) {
      expect((await request.post('/api/admin/bet-groups', { data })).status(), JSON.stringify(data)).toBe(400);
    }
    expect(await db.collection('bet_groups').countDocuments()).toBe(groupCount);

    const betsUrl = `/api/bets/${group.id}/bets`;
    const created = await request.post(betsUrl, { data: newBet });
    expect(created.status()).toBe(201);
    const { bet } = await created.json() as BetBody;
    expect(bet).toMatchObject({ version: 0, outcome: { kind: 'open' }, wagers: [{ name: 'Yuji', side: 'over', stakeCents: 2000 }] });

    const betCount = () => db.collection('bets').countDocuments({ groupId: group.id });
    const invalidBets: Record<string, unknown> = {
      noTitle: { ...newBet, title: ' ' },
      blankSide: { ...newBet, sideLabels: { over: 'Yes', under: '' } },
      sameSides: { ...newBet, sideLabels: { over: 'Yes', under: 'yes' } },
      noName: { ...newBet, createdBy: '' },
      zeroStake: { ...newBet, openingWager: { side: 'over', stake: '0' } },
      tooManyDecimals: { ...newBet, openingWager: { side: 'over', stake: '1.005' } },
      negativeStake: { ...newBet, openingWager: { side: 'over', stake: '-5' } },
      unknownField: { ...newBet, groupId: other.id },
    };
    for (const [name, data] of Object.entries(invalidBets)) expect((await request.post(betsUrl, { data })).status(), name).toBe(400);
    expect((await request.post(betsUrl, { data: '{', headers: { 'content-type': 'application/json' } })).status()).toBe(400);
    expect((await request.post('/api/bets/AAAAAAAAAAAAAAAAAAAAAA/bets', { data: newBet })).status()).toBe(404);
    expect((await request.post('/api/bets/college/bets', { data: newBet })).status()).toBe(404);
    expect(await betCount()).toBe(1);

    const betUrl = `${betsUrl}/${bet.id}`;
    const join = async (name: string, side: string, stake: string) => request.patch(betUrl, { data: { action: 'join', name, side, stake } });
    expect((await join('Asha', 'under', '12.50')).status()).toBe(200);
    expect((await join('', 'under', '5')).status()).toBe(400);
    expect((await join('Ken', 'under', '0')).status()).toBe(400);
    const crossGroup = `/api/bets/${other.id}/bets/${bet.id}`;
    expect((await request.patch(crossGroup, { data: { action: 'join', name: 'Ken', side: 'under', stake: '5' } })).status()).toBe(404);
    expect((await request.delete(`${crossGroup}?version=0`)).status()).toBe(404);
    const joined = await join('Ken', 'under', '7.50');
    const afterJoin = (await joined.json() as BetBody).bet;
    expect(afterJoin.wagers.map((wager) => [wager.name, wager.side, wager.stakeCents])).toEqual([['Yuji', 'over', 2000], ['Asha', 'under', 1250], ['Ken', 'under', 750]]);

    const settleBody = { action: 'settle', result: 'over', reason: '', expectedVersion: 0 };
    expect((await request.patch(betUrl, { data: settleBody })).status()).toBe(409);
    expect((await request.patch(betUrl, { data: { ...settleBody, reason: 'x'.repeat(281), expectedVersion: afterJoin.version } })).status()).toBe(400);
    const settled = await request.patch(betUrl, { data: { ...settleBody, expectedVersion: afterJoin.version } });
    expect(settled.status()).toBe(200);
    const settledBet = (await settled.json() as BetBody).bet;
    expect(settledBet.outcome).toMatchObject({ kind: 'settled', result: 'over', reason: null });
    expect((await request.patch(betUrl, { data: { ...settleBody, result: 'under', expectedVersion: settledBet.version } })).status()).toBe(409);
    expect((await join('Mira', 'over', '5')).status()).toBe(409);
    expect((await request.patch(betUrl, { data: { action: 'remove-wager', wagerId: afterJoin.wagers[1].id } })).status()).toBe(409);
    expect(await db.collection('bets').findOne({ _id: bet.id } as never)).toMatchObject({ outcome: { kind: 'settled', result: 'over' }, wagers: { length: 3 } });

    expect((await request.patch(betUrl, { data: { action: 'reopen', expectedVersion: 0 } })).status()).toBe(409);
    const reopened = await request.patch(betUrl, { data: { action: 'reopen', expectedVersion: settledBet.version } });
    expect(reopened.status()).toBe(200);
    const reopenedBet = (await reopened.json() as BetBody).bet;
    expect(reopenedBet.outcome).toEqual({ kind: 'open' });
    const removed = await request.patch(betUrl, { data: { action: 'remove-wager', wagerId: afterJoin.wagers[1].id } });
    expect((await removed.json() as BetBody).bet.wagers.map((wager) => wager.name)).toEqual(['Yuji', 'Ken']);
    expect((await request.patch(betUrl, { data: { action: 'remove-wager', wagerId: afterJoin.wagers[1].id } })).status()).toBe(404);

    expect((await request.delete(betUrl)).status()).toBe(400);
    expect((await request.delete(`${betUrl}?version=${reopenedBet.version}`)).status()).toBe(409);
    expect((await request.delete(`${betUrl}?version=${reopenedBet.version + 1}`)).status()).toBe(204);
    expect((await request.delete(`${betUrl}?version=${reopenedBet.version + 1}`)).status()).toBe(404);
    expect(await betCount()).toBe(0);

    await testInfo.attach('e2e-fixture-bets-api.json', {
      body: JSON.stringify({ storedStakesCents: afterJoin.wagers.map((wager) => wager.stakeCents), settledOutcome: settledBet.outcome, rejectedBets: Object.keys(invalidBets) }, null, 2),
      contentType: 'application/json',
    });
  });
});

test('author creates a group and friends start, join and settle bets from its share link', async ({ browser, page }, testInfo) => {
  test.setTimeout(120_000);
  await withCleanGroups(async (db) => {
    const errors = watchRuntimeErrors(page);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/admin/bets');
    await expect(page.getByRole('heading', { name: 'Bets', level: 1 })).toBeVisible({ timeout: 30_000 });
    const groupForm = page.getByRole('form', { name: 'New bet group' });
    await groupForm.getByLabel('Group name').fill(groupName);
    await groupForm.getByRole('button', { name: 'Create group and link' }).click();
    const card = page.getByRole('article', { name: groupName });
    await expect(card).toContainText('0 bets');
    const stored = await db.collection('bet_groups').findOne({ name: groupName });
    const groupId = String(stored?._id);
    expect(groupId).toMatch(groupIdPattern);
    const shareUrl = new URL(`/bets/${groupId}`, page.url()).toString();
    await card.getByRole('button', { name: 'Copy link' }).click();
    await expect(card.getByRole('status')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);

    // Friends open the link in a separate browser with no admin cookies.
    const friendContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const friend = await friendContext.newPage();
    const friendErrors = watchRuntimeErrors(friend);
    expect((await friend.goto(shareUrl))?.status()).toBe(200);
    await expect(friend.getByRole('heading', { name: groupName, level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(friend.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(friend.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');

    const start = friend.getByRole('form', { name: 'Start a bet' });
    await start.getByLabel('The bet').fill('Alex has a <b>kid</b>');
    await start.getByLabel('Line (optional)').fill('by Dec 31, 2028');
    await start.getByLabel('First side').fill('Yes');
    await start.getByLabel('Second side').fill('No');
    await start.getByLabel('Your name').fill('Yuji');
    await start.getByLabel('Your side').selectOption({ label: 'Yes' });
    await start.getByLabel('Your stake ($)').fill('20');
    await start.getByRole('button', { name: 'Start bet' }).click();

    const bet = friend.getByRole('article', { name: 'Alex has a <b>kid</b>' });
    await expect(bet.getByRole('heading', { name: 'Alex has a <b>kid</b>' })).toBeVisible();
    await expect(bet.getByRole('region', { name: 'Yes' })).toContainText('Yuji$20');
    await expect(start.getByLabel('The bet')).toHaveValue('');

    // The name is remembered for the next wager; friends type their own.
    const join = bet.getByRole('form', { name: 'Join Alex has a <b>kid</b>' });
    await expect(join.getByLabel('Your name')).toHaveValue('Yuji');
    const takeSide = async (name: string, stake: string, side: 'Yes' | 'No') => {
      await join.getByLabel('Your name').fill(name);
      await join.getByLabel('Stake ($)').fill(stake);
      await join.getByRole('button', { name: `Take ${side}` }).click();
      await expect(join.getByLabel('Stake ($)')).toHaveValue('');
    };
    await takeSide('Asha', '15', 'No');
    await takeSide('Ken', '10', 'No');
    await takeSide('Mira', '5', 'Yes');
    await join.getByLabel('Stake ($)').fill('0');
    await join.getByRole('button', { name: 'Take No' }).click();
    await expect(bet.getByRole('status')).toHaveText('Enter a stake like 20 or 12.50');
    await bet.getByRole('button', { name: 'Remove Mira\'s $5 on Yes' }).click();
    await expect(bet.getByRole('region', { name: 'Yes' })).not.toContainText('Mira');
    await expect(bet.getByRole('region', { name: 'No' })).toContainText('$25');

    await bet.getByRole('button', { name: 'Settle', exact: true }).click();
    const settle = bet.getByRole('form', { name: 'Settle Alex has a <b>kid</b>' });
    await settle.getByRole('radio', { name: 'No', exact: true }).check();
    await settle.getByLabel('Reason (optional)').fill('No kid by the deadline');
    await settle.getByRole('button', { name: 'Settle bet' }).click();

    const settledSection = friend.getByRole('region', { name: 'Settled' });
    const settledBet = settledSection.getByRole('article', { name: 'Alex has a <b>kid</b>' });
    await expect(settledBet).toContainText('No won');
    await expect(settledBet).toContainText('No kid by the deadline');
    await expect(settledBet.getByRole('list', { name: 'Payouts' }).getByRole('listitem')).toHaveText(['Yuji pays Asha $12', 'Yuji pays Ken $8']);
    await expect(settledBet.getByRole('form')).toHaveCount(0);

    // A second bet with nobody betting yet stays open.
    await start.getByLabel('The bet').fill('Sam runs a marathon');
    await start.getByLabel('Your side').selectOption('none');
    await start.getByRole('button', { name: 'Start bet' }).click();
    await expect(friend.getByRole('region', { name: 'Open bets' }).getByRole('article', { name: 'Sam runs a marathon' })).toContainText('Over');

    await friend.setViewportSize({ width: 390, height: 844 });
    await friend.reload();
    await expect(friend.getByRole('region', { name: 'Settled' }).getByRole('list', { name: 'Payouts' }).getByRole('listitem')).toHaveText(['Yuji pays Asha $12', 'Yuji pays Ken $8']);
    await expect(friend.getByRole('region', { name: 'Open bets' }).getByRole('article')).toHaveCount(1);
    expect(await friend.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await attachScreenshot(friend, testInfo, 'e2e-fixture-bets-shared-mobile.png');
    expect(friendErrors).toEqual([]);
    expect((await friend.goto('/bets/AAAAAAAAAAAAAAAAAAAAAA'))?.status()).toBe(404);
    expect((await friend.goto('/bets/college'))?.status()).toBe(404);
    await friendContext.close();

    await page.reload();
    await expect(card).toContainText('2 bets');
    await expect(card).toContainText('1 open');
    await attachScreenshot(page, testInfo, 'e2e-fixture-bets-admin.png');
    await page.goto('/');
    await expect(page.locator('a[href^="/bets/"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
