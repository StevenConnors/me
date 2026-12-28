import { createHash, createHmac } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@/lib/db/collections';
import { renewRoom } from '@/lib/poker/heartbeat';
import type { Table } from '@/lib/poker/table';
import { voiceRequest, type Signal } from '@/lib/poker/voice';

type Call = {
  _id: string;
  peer: string;
  expires: Date;
  signals: {to: string; description: Signal}[];
};

let index: Promise<string> | undefined;

// Issue short-lived TURN REST credentials when a relay is configured.
function relay(peer: string) {
  const urls = process.env.POKER_TURN_URL;
  const secret = process.env.POKER_TURN_SECRET;
  if (!urls || !secret) return;
  const username = Math.floor(Date.now() / 1000 + 3600) + ':' + peer;
  return {urls, username, credential: createHmac('sha1', secret).update(username).digest('base64')};
}

export async function POST(request: NextRequest) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, {status: 415});
  }
  const input = voiceRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return new Response(null, {status: 400});
  const command = input.data;
  const {id, session} = command;
  const token = request.cookies.get('poker-' + id)?.value;
  if (!token) return new Response(null, {status: 403});
  const owner = createHash('sha256').update(token).digest('hex');
  const db = await getDatabase();
  const rooms = db.collection<Table>('poker_rooms');
  const table = await rooms.findOne(
    {_id: id, expires: {$gt: new Date()}, 'seats.owner': owner},
    {projection: {'seats.owner': 1, 'seats.name': 1, expires:1, lastSeen:1}},
  );
  if (!table) return new Response(null, {status: 403});
  const calls = db.collection<Call>('poker_voice');
  const _id = id + ':' + owner;
  const peer = createHash('sha256').update(_id + session).digest('hex');
  if (command.kind === 'leave') {
    await calls.deleteOne({_id, peer});
    return new Response(null, {status: 204});
  }
  const expires = new Date(Date.now() + 15_000);
  if (command.kind === 'join') {
    index ??= calls.createIndex({expires: 1}, {expireAfterSeconds: 0}).catch(error => {
      index = undefined;
      throw error;
    });
    await index;
    await calls.updateOne({_id}, {$set: {peer, expires, signals: []}}, {upsert: true});
  } else {
    const change = command.signals ? {expires, signals: command.signals} : {expires};
    const saved = await calls.updateOne({_id, peer, expires: {$gt: new Date()}}, {$set: change});
    if (!saved.matchedCount) return new Response(null, {status: 409});
  }

  await renewRoom(rooms,id,owner,table);
  const seats = new Map(table.seats.filter(s => s.owner && s.owner !== owner).map(s => [id + ':' + s.owner, s.name]));
  const others = await calls.find({_id: {$in: Array.from(seats.keys())}, expires: {$gt: new Date()}}).toArray();
  const peers = others.map(call => {
    const description = call.signals.find(signal => signal.to === peer)?.description;
    const received = command.kind === 'sync' && command.received.some(
      ack => ack.from === call.peer && ack.generation === description?.generation,
    );
    return {id: call.peer, name: seats.get(call._id), description: received ? undefined : description};
  });
  // Later participants and retries need fresh credentials even in multi-hour games.
  return NextResponse.json({me: peer, peers, relay: relay(peer)},
    {headers: {'Cache-Control': 'private, no-store'}});
}
