import { expect, test } from '@playwright/test';
import { MongoClient } from 'mongodb';
import type { Table } from '../lib/poker/table';

test('the creator locks Omaha before the first deal and the next dealer keeps it', async ({page, browser}) => {
  test.setTimeout(60000);
  const friend = await browser.newPage({viewport:{width:360,height:640}});
  const errors: string[] = [];
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
  try {
    for (const seat of [page,friend]) {
      seat.on('pageerror', error => errors.push(error.message));
      seat.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    }
    await page.setViewportSize({width:390,height:844});
    await page.goto('/poker');
    await page.getByLabel('Your name').fill('Aya');
    await page.getByRole('button',{name:'Tournament'}).click();
    const game = page.getByLabel('Tournament game');
    await expect(game).toHaveValue('holdem');
    await game.selectOption('omaha');
    const create = page.getByRole('button',{name:'Create table'});
    await expect(create).toBeInViewport();
    await test.info().attach('e2e-fixture-tournament-setup.png',{body:await page.screenshot(),contentType:'image/png'});
    await create.click();
    await expect(page).toHaveURL(/poker\?room=/);
    const id = new URL(page.url()).searchParams.get('room');
    await friend.goto(page.url());
    await expect(friend.getByText(/Omaha/)).toBeVisible();
    await expect(friend.getByText(/Dealer’s choice/)).toHaveCount(0);
    await friend.getByLabel('Your name').fill('Ren');
    await friend.getByRole('button',{name:'Join table'}).click();
    await expect(page.getByRole('button',{name:'Hold’em'})).toHaveCount(0);
    await page.getByRole('button',{name:/Deal hand #1/}).click();
    await page.getByRole('button',{name:'Fold',exact:true}).click();
    const next = friend.getByRole('button',{name:/Deal hand #2/});
    await expect(next).toBeEnabled({timeout:15000});
    await friend.reload();
    await expect(next).toBeEnabled();
    await expect(friend.getByRole('button',{name:'Hold’em'})).toHaveCount(0);
    const read = async () => (await friend.request.post('/api/poker',{data:{kind:'read',id}})).json();
    const first = await read();
    expect(first.variant).toBe('omaha');
    const change = await friend.request.post('/api/poker',{data:{kind:'deal',id,version:first.version,variant:'holdem'}});
    expect(change.status()).toBe(409);
    await test.info().attach('e2e-fixture-tournament-dealer.png',{body:await friend.screenshot(),contentType:'image/png'});
    const setElapsed = (minutes: number) => mongo.db().collection<Table>('poker_rooms').updateOne(
      {_id:first.id}, {$set:{'tournament.started':Date.now() - minutes * 60_000 - 1000}},
    );
    await setElapsed(10);
    await next.click();
    await expect(page.getByText(/#2 · Omaha/)).toBeVisible();
    const second = await read();
    expect(second.variant).toBe('omaha');
    expect(second.bigBlind).toBe(3);
    await expect(page.getByText(/#2 · Omaha · 2 \/ 3/)).toBeVisible();
    await expect(friend.getByText(/Next 2\/4/)).toBeVisible();
    expect(second.seats[second.me].cards).toHaveLength(4);
    await setElapsed(30);
    await friend.reload();
    await expect(friend.getByText(/#2 · Omaha · 2 \/ 3/)).toBeVisible();
    await expect(friend.getByText(/Next 3\/5 · Next hand/)).toBeVisible();
    await friend.getByRole('button',{name:'Fold',exact:true}).click();
    await page.getByRole('button',{name:/Deal hand #3/}).click();
    await expect(page.getByText(/#3 · Omaha · 3 \/ 5/)).toBeVisible();
    for (const seat of [page,friend]) expect(await seat.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    await test.info().attach('e2e-fixture-tournament-game.json',{
      body:JSON.stringify({first:first.variant,second:second.variant,rejected:change.status(),errors}), contentType:'application/json',
    });
  } finally {
    await mongo.close();
    await friend.close();
  }
});
