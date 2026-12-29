import { randomUUID } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { MongoClient } from 'mongodb';
import type { Table, TableView } from '../lib/poker/table';

test('conditional reads preserve visible changes, turn deadlines and heartbeats', async ({request, playwright}) => {
  const guest = await playwright.request.newContext({baseURL:test.info().project.use.baseURL});
  const outsider = await playwright.request.newContext({baseURL:test.info().project.use.baseURL});
  const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
  const rooms = mongo.db().collection<Table>('poker_rooms');
  let id: string | undefined;
  async function post(client: APIRequestContext, data: object): Promise<TableView> {
    const response = await client.post('/api/poker', {data});
    expect(response.status()).toBe(200);
    return response.json();
  }
  function validator(snapshot: TableView) {
    return {
      id:snapshot.id, version:snapshot.version, me:snapshot.me, queueRevision:snapshot.queueRevision,
      chatCount:snapshot.chat.count, chatRevision:snapshot.chat.revision,
      offline:snapshot.seats.map(seat => seat.offline), departures:snapshot.departures.length,
    };
  }
  try {
    const created = await post(request, {kind:'create', name:'Aya'});
    id = created.id;
    const read = {kind:'read', id};
    const joined = await post(guest, {kind:'join', id, name:'Ren'});
    const initial = await post(request, read);
    expect(initial).toMatchObject({id, me:0, version:joined.version});
    expect(await post(request, {...read, validator:validator(initial)})).toEqual({unchanged:true});
    expect((await request.post('/api/poker', {data:{...read, validator:{...validator(initial), offline:[0]}}})).status()).toBe(400);
    expect(await post(guest, {...read, validator:validator(initial)})).toMatchObject({me:1, version:initial.version});
    expect(await post(outsider, {...read, validator:validator(initial)})).toMatchObject({me:-1, chat:{messages:[]}});

    const messageId = randomUUID();
    await post(guest, {kind:'chat', id, messageId, text:'Nice hand!'});
    const chat = await post(request, {...read, validator:validator(initial)});
    expect(chat).toMatchObject({version:initial.version, chat:{count:1, messages:[{id:messageId}]}});
    await post(guest, {kind:'react', id, messageId, reaction:'heart'});
    const reacted = await post(request, {...read, validator:validator(chat)});
    expect(reacted).toMatchObject({version:initial.version, chat:{count:1, messages:[{reactions:{heart:1}}]}});

    const room = await rooms.findOne({_id:id});
    const host = room?.seats[0]?.owner;
    const friend = room?.seats[1]?.owner;
    if (!host || !friend) throw new Error('Missing fixture seats');
    await rooms.updateOne({_id:id}, {$set:{['lastSeen.' + friend]:Date.now() - 16_000}});
    const offline = await post(request, {...read, validator:validator(reacted)});
    expect(offline.version).toBe(reacted.version);
    expect(offline.seats.map(seat => seat.offline)).toEqual([false,true]);
    const due = Date.now() - 6000;
    await rooms.updateOne({_id:id}, {$set:{['lastSeen.' + host]:due}});
    expect(await post(request, {...read, validator:validator(offline)})).toEqual({unchanged:true});
    expect((await rooms.findOne({_id:id}))?.lastSeen?.[host]).toBeGreaterThan(due);

    const dealt = await post(request, {kind:'deal', id, version:offline.version, variant:'holdem'});
    const guestInPlay = await post(guest, read);
    const inPlay = await post(request, {...read, validator:validator(offline)});
    expect(inPlay).toMatchObject({version:dealt.version, street:'preflop', actor:0});
    await post(guest, {kind:'queue', id, version:dealt.version, revision:0, move:{kind:'checkFold'}});
    expect(await post(request, {...read, validator:validator(inPlay)})).toEqual({unchanged:true});
    expect(await post(guest, {...read, validator:validator(guestInPlay)})).toMatchObject({
      version:inPlay.version, queueRevision:1, queued:{kind:'checkFold'},
    });
    const ready = await post(request, read);
    await rooms.updateOne({_id:id}, {$set:{deadline:Date.now() - 1000}});
    const advanced = await post(request, {...read, validator:validator(ready)});
    expect(advanced).toMatchObject({version:ready.version + 1, street:'done'});
    expect((await rooms.findOne({_id:id}))?.version).toBe(advanced.version);

    await rooms.updateOne({_id:id}, {$set:{departures:[{name:'Kai', version:advanced.version, at:Date.now()}]}});
    const departed = await post(request, read);
    expect(departed.departures).toHaveLength(1);
    await rooms.updateOne({_id:id}, {$set:{'departures.0.at':Date.now() - 9000}});
    expect(await post(request, {...read, validator:validator(departed)})).toMatchObject({version:departed.version, departures:[]});
    await test.info().attach('e2e-fixture-conditional-read.json', {
      contentType:'application/json', body:JSON.stringify({heartbeatWritten:true, turnAdvanced:advanced.version}),
    });
  } finally {
    if (id) await rooms.deleteOne({_id:id});
    await Promise.all([guest.dispose(), outsider.dispose(), mongo.close()]);
  }
});

for (const variant of ['holdem', 'omaha']) {
  const outcome = variant === 'holdem' ? 'pays and shows' : 'skips and hides';
  test(variant + ' ' + outcome + ' both bounty pairs after a fold', async ({page, playwright}) => {
    const guest = await playwright.request.newContext({baseURL:test.info().project.use.baseURL});
    const mongo = new MongoClient(process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/journey_editor_e2e');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const post = async (client: APIRequestContext, data: object): Promise<TableView> => {
      const response = await client.post('/api/poker', {data});
      expect(response.ok()).toBe(true);
      return response.json();
    };
    try {
      await page.setViewportSize({width:390,height:844});
      for (const {pair, chips} of [{pair:['7s','2h'],chips:10}, {pair:['6s','9h'],chips:6}]) {
        const {id} = await post(page.request, {kind:'create', name:'Aya'});
        const join = await post(guest, {kind:'join', id, name:'Ren'});
        const dealt = await post(page.request, {kind:'deal', id, version:join.version, variant});
        const cards = variant === 'holdem' ? pair : [...pair, 'Ac','Ad'];
        const rooms = mongo.db().collection<Table>('poker_rooms');
        await rooms.updateOne({_id:id}, {$set:{'hand.players.1.cards':cards}});
        const done = await post(page.request, {kind:'fold', id, version:dealt.version});
        const bonus = variant === 'holdem' ? chips : 0;
        expect(done.seats.map(seat => seat.stack)).toEqual([199 - bonus,201 + bonus]);
        expect(done.seats[1].cards).toEqual(bonus ? pair : []);
        await page.goto('/poker?room=' + id);
        await expect(page.getByText(/Uncontested/)).toBeVisible();
        await expect(page.getByText(/· .* bounty$/)).toHaveCount(bonus ? 1 : 0);
        const prefix = 'e2e-fixture-' + variant + '-' + pair.join('');
        await test.info().attach(prefix + '.png', {body:await page.screenshot(),contentType:'image/png'});
        await test.info().attach(prefix + '.json', {body:JSON.stringify(done.awards),contentType:'application/json'});
      }
      expect(errors).toEqual([]);
    } finally {
      await guest.dispose();
      await mongo.close();
    }
  });
}

test('the next human can start the tournament when the host leaves a bot on their left', async ({request, playwright}) => {
  const guest = await playwright.request.newContext();
  const url = new URL('/api/poker', test.info().project.use.baseURL).href;
  try {
    const created = await request.post(url, {data: {kind: 'create', name: 'Rei', levelMinutes: 1, tournamentGame: 'omaha'}});
    const {id, version} = await created.json();
    await request.post(url, {data: {kind: 'bot', id, version}});
    const joined = await guest.post(url, {data: {kind: 'join', id, name: 'June'}});
    const left = await request.post(url, {data: {kind: 'leave', id, version: (await joined.json()).version}});
    const table = await left.json();
    expect(table.seats[table.button].name).toBe('June');
    expect(table.deadline).toBe(0);
    const deal = await guest.post(url, {data: {kind: 'deal', id, version: table.version, variant: 'omaha'}});
    expect((await deal.json()).number).toBe(1);
  } finally {
    await guest.dispose();
  }
});

test('all-in odds keep cards hidden until the first hand and winners show', async ({request, playwright}) => {
  const guest = await playwright.request.newContext();
  const url = new URL('/api/poker', test.info().project.use.baseURL).href;
  const post = async (client: APIRequestContext, data: object) => {
    const response = await client.post(url, {data});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  try {
    const {id} = await post(request, {kind:'create', name:'A'});
    const join = await post(guest, {kind:'join', id, name:'B'});
    const deal = await post(request, {kind:'deal', id, version:join.version, variant:'holdem'});
    const shove = await post(request, {kind:'raise', id, version:deal.version, to:200});
    const locked = await post(guest, {kind:'call', id, version:shove.version});
    expect(locked.seats[0].cards).toEqual([]);
    expect(locked.seats[0].equity).toEqual(expect.any(Number));
    await post(guest, {kind:'run', handNumber:1, twice:false, id, version:locked.version});
    const read = {kind:'read', id};
    await expect.poll(async () => (await post(request, read)).street, {timeout:20000}).toBe('done');
    const result = await post(request, read);
    expect((await post(guest, read)).seats[0].cards).toHaveLength(2);
    const callerWon = result.awards.some((award: {seat:number}) => award.seat === 1);
    expect(result.seats[1].cards).toHaveLength(callerWon ? 2 : 0);
    if (!callerWon) {
      await post(guest, {kind:'show', index:0, id, version:result.version});
      expect((await post(request, read)).seats[1].cards).toHaveLength(1);
    }
  } finally {
    await guest.dispose();
  }
});

test('an invitation grants a new seat and concurrent bets commit once', async ({ request, playwright }) => {
  const guest = await playwright.request.newContext();
  const url = new URL('/api/poker', test.info().project.use.baseURL).href;
  const post = (client: APIRequestContext, data: object) => client.post(url, { data });
  try {
    const created = await post(request, { kind: 'create', name: 'June' });
    expect(created.status()).toBe(200);
    const { id } = await created.json();
    const read = async (client: APIRequestContext) => (await post(client, { id, kind: 'read' })).json();
    expect((await read(guest)).me).toBe(-1);
    const joined = await post(guest, { kind: 'join', id, name: 'Rei' });
    const { version, seats } = await joined.json();
    expect(seats.map((seat: {stack: number}) => seat.stack)).toEqual([200, 200]);
    const deal = { kind: 'deal', id, version, variant: 'holdem' };
    expect((await post(guest, deal)).status()).toBe(403);
    expect((await post(request, deal)).ok()).toBe(true);
    const view = await read(request);
    expect(view.seats[0].cards).toHaveLength(2);
    expect(view.seats[1].cards).toEqual([]);
    const other = await read(guest);
    expect(other.seats[0].cards).toEqual([]);
    expect(other.seats[1].cards).toHaveLength(2);
    expect(JSON.stringify(other)).not.toMatch(/deck|token|secret/i);
    const call = { kind: 'call', id, version: view.version };
    const results = await Promise.all([post(request, call), post(request, call)]);
    expect(results.map(r => r.status()).sort()).toEqual([200, 409]);
    const turn = await read(guest);
    expect(turn.actor).toBe(1);
    const show = { id, kind: 'show', index: 1 };
    expect((await post(guest, { ...show, version: turn.version })).ok()).toBe(false);
    const folded = await (await post(guest, { id, kind: 'fold', version: turn.version })).json();
    expect((await read(request)).seats[1].cards).toEqual([]);
    expect((await post(guest, { ...deal, version: folded.version })).status()).toBe(409);
    const shown = await (await post(guest, { ...show, version: folded.version })).json();
    expect((await read(request)).seats[1].cards).toEqual([other.seats[1].cards[1]]);
    expect((await post(guest, { id, kind: 'show', version: shown.version })).ok()).toBe(true);
    expect((await read(request)).seats[1].cards).toEqual(other.seats[1].cards);
  } finally {
    await guest.dispose();
  }
});
