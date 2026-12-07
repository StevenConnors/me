import 'server-only';

import { EventEmitter } from 'node:events';

import { COLLECTION_NAMES, getDatabase } from '@/lib/db/collections';

import { applyRoomAction, CrapsRuleError, createInitialRoom, generateRoomId } from './engine';
import {
  CrapsRoomSchema,
  type CrapsRoom,
  type CreateRoomInput,
  type RoomAction,
} from './schemas';

interface CrapsGlobalState {
  __crapsRoomBus?: EventEmitter;
  __crapsMemoryStore?: Map<string, CrapsRoom>;
}

const globalState = globalThis as unknown as CrapsGlobalState;

function getBus(): EventEmitter {
  if (!globalState.__crapsRoomBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(200);
    globalState.__crapsRoomBus = bus;
  }
  return globalState.__crapsRoomBus;
}

function getMemoryStore(): Map<string, CrapsRoom> {
  if (!globalState.__crapsMemoryStore) {
    globalState.__crapsMemoryStore = new Map<string, CrapsRoom>();
  }
  return globalState.__crapsMemoryStore;
}

function hasMongoUri(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

async function getRoomsCollection() {
  const db = await getDatabase();
  return db.collection<CrapsRoom>(COLLECTION_NAMES.crapsRooms);
}

function stripMongoId(doc: unknown): CrapsRoom {
  if (!doc || typeof doc !== 'object') {
    throw new CrapsRuleError('Invalid room document in storage.', 500);
  }
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k !== '_id') {
      rest[k] = v;
    }
  }
  return CrapsRoomSchema.parse(rest);
}

export function subscribeToRoom(
  roomId: string,
  listener: (room: CrapsRoom) => void,
): () => void {
  const bus = getBus();
  const channel = `room:${roomId}`;
  bus.on(channel, listener);
  return () => {
    bus.off(channel, listener);
  };
}

function broadcastRoom(room: CrapsRoom): void {
  getBus().emit(`room:${room.roomId}`, room);
}

export async function getCrapsRoom(roomId: string): Promise<CrapsRoom | null> {
  const normalized = roomId.toUpperCase();
  if (!hasMongoUri()) {
    return getMemoryStore().get(normalized) ?? null;
  }
  const collection = await getRoomsCollection();
  const doc = await collection.findOne({ roomId: normalized });
  if (!doc) return null;
  return stripMongoId(doc);
}

export async function createCrapsRoom(input: CreateRoomInput): Promise<CrapsRoom> {
  let roomId = generateRoomId();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await getCrapsRoom(roomId);
    if (!existing) break;
    roomId = generateRoomId();
  }

  const room = createInitialRoom(input, roomId);
  if (!hasMongoUri()) {
    getMemoryStore().set(room.roomId, room);
  } else {
    const collection = await getRoomsCollection();
    await collection.insertOne({ ...room });
  }
  broadcastRoom(room);
  return room;
}

export async function executeCrapsRoomAction(
  roomId: string,
  action: RoomAction,
  options?: { allowForcedDice?: boolean },
): Promise<{ room: CrapsRoom; dealerReply?: string }> {
  const normalized = roomId.toUpperCase();
  const current = await getCrapsRoom(normalized);
  if (!current) {
    throw new CrapsRuleError('Room not found.', 404);
  }

  const { room: updated, dealerReply } = applyRoomAction(current, action, options);

  if (!hasMongoUri()) {
    getMemoryStore().set(updated.roomId, updated);
  } else {
    const collection = await getRoomsCollection();
    await collection.replaceOne({ roomId: updated.roomId }, { ...updated }, { upsert: true });
  }

  broadcastRoom(updated);
  return { room: updated, dealerReply };
}

export function isMongoBacked(): boolean {
  return hasMongoUri();
}
