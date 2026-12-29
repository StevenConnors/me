import { createHash, randomBytes } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';

import { getDatabase } from '@/lib/db/collections';
import { reconnectWindow, renewRoom } from '@/lib/poker/heartbeat';
import { completedHand, visibleHand } from '@/lib/poker/history';
import { requestSchema, type Command, type ReadValidator } from '@/lib/poker/schemas';
import { act, freshTable, join, matchesRead, TableError, tick, view, type Table } from '@/lib/poker/table';

const day = 86_400_000;
let ttl: Promise<string> | undefined;

function readView(table: Table, me: number, validator?: ReadValidator) {
  const now = Date.now();
  if (validator && matchesRead(table,me,validator,now)) return {unchanged:true};
  return view(table,me,now);
}

async function execute(command: Command, id: string, owner: string) {
  const rooms = (await getDatabase()).collection<Table>('poker_rooms');
  ttl ??= rooms.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }).catch(error => {
    ttl = undefined;
    throw error;
  });
  await ttl;
  const now = Date.now();
  const expires = new Date(now + reconnectWindow);
  if (command.kind === 'create') {
    const table = freshTable(id, command.buyIn, command.levelMinutes, command.tournamentGame);
    join(table, owner, command.name, command.avatar);
    await rooms.insertOne({ ...table, expires });
    return view(table, 0);
  }

  const filter = { _id:id, expires:{ $gt:new Date(now) } };
  if (command.kind === 'history') {
    const room = await rooms.findOne({...filter,'seats.owner':owner}, {
      projection:{['history.' + command.number]:1},
    });
    if (!room) throw new TableError('Join the table first.', 403);
    const hand = room.history?.[command.number];
    if (!hand) throw new TableError('That hand is unavailable.', 404);
    return visibleHand(hand,owner);
  }
  const projection = {history:0};
  for (let attempt = 0; attempt < 4; attempt++) {
    const table = await rooms.findOne(filter, {projection});
    if (!table) throw new TableError('This invitation has expired.', 404);
    // Reject old empty rooms created before final departures deleted the room.
    if (!table.seats.some(seat => seat.owner)) {
      await rooms.deleteOne({_id:id,version:table.version});
      throw new TableError('This invitation has expired.', 404);
    }
    const me = table.seats.findIndex(s => s.owner === owner);
    if (command.kind === 'read' && me < 0) return readView(table,me,command.validator);
    if (me >= 0) await renewRoom(rooms,id,owner,table);
    if (command.kind === 'react') {
      if (me < 0) throw new TableError('Join the table first.',403);
      if (!table.chat?.messages.some(message => message.id === command.messageId)) {
        throw new TableError('Message no longer available.',404);
      }
      // A retry sets the same choice. Concurrent votes touch distinct owner keys.
      const path = 'chat.messages.$.votes.' + owner;
      const change = command.reaction ? {$set:{[path]:command.reaction}} : {$unset:{[path]:true as const}};
      const updated = await rooms.findOneAndUpdate(
        {_id:id, version:table.version, 'chat.messages.id':command.messageId},
        {...change, $inc:{'chat.revision':1}},
        {returnDocument:'after', projection},
      );
      if (updated) return view(updated,me);
      continue;
    }
    if (command.kind === 'chat') {
      const sender = table.seats[me];
      if (!sender) throw new TableError('Join the table first.', 403);
      if (table.chat?.messages.some(message => message.id === command.messageId)) return view(table, me);
      const message = {
        id: command.messageId, name: sender.name, avatar: sender.avatar, text: command.text, sentAt: now,
      };
      const updated = await rooms.findOneAndUpdate(
        { _id: id, version: table.version, 'chat.messages.id': { $ne: message.id } },
        { $inc: { 'chat.count': 1 }, $push: { 'chat.messages': { $each: [message], $slice: -40 } } },
        { returnDocument: 'after', projection },
      );
      if (updated) return view(updated, me);
      continue;
    }
    const queueRevision = table.queueRevision ?? { $exists:false };
    const previousSeats = table.seats.slice();
    const expired = tick(table, now);
    if (!expired) {
      if (command.kind === 'read') return readView(table,me,command.validator);
      if (command.kind === 'join') {
        if (me >= 0) return view(table, me);
        join(table, owner, command.name, command.avatar);
      } else {
        act(table, me, command, now);
      }
    }
    // Setting a private pre-action must not invalidate the active player's bet.
    const previous = table.version;
    if (expired || command.kind !== 'queue') table.version++;
    if (!table.seats.some(seat => seat.owner)) {
      const deleted = await rooms.deleteOne({_id:id,version:previous,queueRevision});
      if (!deleted.deletedCount) continue;
      return view(table,-1);
    }
    // Betting and chat have independent revisions. Preserve messages sent during a move.
    const { _id, chat: _chat, expires: _expires, lastSeen: _lastSeen, ...game } = table;
    if (command.kind === 'join' && !expired) Object.assign(game,{expires,['lastSeen.' + owner]:now});
    // Archive in the same write as settlement, including later voluntary or voted reveals.
    const archive = table.hand?.street === 'done' && table.actions
      ? completedHand(table, table.hand, table.actions) : null;
    if (archive) {
      game.historyRange = {first:Math.max(table.historyRange?.first ?? table.number, table.number - 99),last:table.number};
    }
    const departed = previousSeats.find(seat => seat.owner && !table.seats.includes(seat))?.owner;
    const cleanup = departed ? { $unset:{
      ['lastSeen.' + departed]:true as const,
      ...(table.chat ? {['chat.messages.$[].votes.' + departed]:true as const} : {}),
    } } : {};
    const noChat = departed && !table.chat ? {chat:{$exists:false}} : {};
    const updated = await rooms.findOneAndUpdate(
      { _id, version: previous, queueRevision, ...noChat },
      archive ? {
        $set:{...game,['history.' + table.number]:archive},
        $unset:{['history.' + (table.number - 100)]:''},
      } : { $set: game, ...cleanup },
      { returnDocument: 'after', projection },
    );
    if (!updated) continue;
    if (expired && command.kind !== 'read') continue;
    return view(updated, updated.seats.findIndex(s => s.owner === owner));
  }
  throw new TableError('The table changed. Try again.');
}

export async function POST(request: NextRequest) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 415 });
  }
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Invalid table request.' }, { status: 400 });
  const command = input.data;
  const id = command.kind === 'create' ? randomBytes(12).toString('hex') : command.id;
  const key = 'poker-' + id;
  const token = request.cookies.get(key)?.value ?? randomBytes(32).toString('hex');
  const owner = createHash('sha256').update(token).digest('hex');
  try {
    const state = await execute(command, id, owner);
    const response = NextResponse.json(state, { headers: { 'Cache-Control': 'private, no-store' } });
    if (command.kind === 'create' || command.kind === 'join' || command.kind === 'leave') {
      response.cookies.set(key, token, {
        httpOnly: true, sameSite: 'lax', path: '/api/poker',
        secure: request.nextUrl.protocol === 'https:', maxAge: command.kind === 'leave' ? 0 : 7 * day / 1000,
      });
    }
    return response;
  } catch (error) {
    if (error instanceof TableError) return NextResponse.json({ error: error.message }, {status: error.status});
    throw error;
  }
}
