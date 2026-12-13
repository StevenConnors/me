import 'server-only';

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { COLLECTION_NAMES, getDatabase } from '@/lib/db/collections';

import { applyRoomAction, CrapsRuleError, createInitialRoom, generateRoomId } from './engine';
import {
  CrapsRoomSchema,
  type CrapsRoom,
  type CreateRoomInput,
  type RoomAction,
} from './schemas';

interface StoredCrapsRoom extends CrapsRoom {
  actorTokens: Record<string, string>;
}

interface CrapsGlobalState {
  __crapsRoomBus?: EventEmitter;
  __crapsMemoryStore?: Map<string, StoredCrapsRoom>;
  __crapsRoomIndexEnsured?: boolean;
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

function getMemoryStore(): Map<string, StoredCrapsRoom> {
  if (!globalState.__crapsMemoryStore) {
    globalState.__crapsMemoryStore = new Map<string, StoredCrapsRoom>();
  }
  return globalState.__crapsMemoryStore;
}

function hasMongoUri(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim().length > 0);
}

async function getRoomsCollection() {
  const db = await getDatabase();
  const collection = db.collection<StoredCrapsRoom>(COLLECTION_NAMES.crapsRooms);
  if (!globalState.__crapsRoomIndexEnsured) {
    globalState.__crapsRoomIndexEnsured = true;
    void collection.createIndex({ roomId: 1 }, { unique: true }).catch(() => {
      globalState.__crapsRoomIndexEnsured = false;
    });
  }
  return collection;
}

function generatePlayerToken(): string {
  return randomBytes(24).toString('hex');
}

function tokensMatch(expected: string | undefined, provided: string | undefined): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseStoredRoom(doc: unknown): StoredCrapsRoom {
  if (!doc || typeof doc !== 'object') {
    throw new CrapsRuleError('Invalid room document in storage.', 500);
  }
  const rest: Record<string, unknown> = {};
  let rawTokens: unknown = undefined;
  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue;
    if (k === 'actorTokens') {
      rawTokens = v;
      continue;
    }
    rest[k] = v;
  }
  const room = CrapsRoomSchema.parse(rest);
  const actorTokens: Record<string, string> = {};
  if (rawTokens && typeof rawTokens === 'object') {
    for (const [k, v] of Object.entries(rawTokens)) {
      if (typeof v === 'string') {
        actorTokens[k] = v;
      }
    }
  }
  return { ...room, actorTokens };
}

function toPublicRoom(stored: StoredCrapsRoom): CrapsRoom {
  const { actorTokens: _ignored, ...publicRoom } = stored;
  void _ignored;
  return publicRoom;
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

async function getStoredRoom(roomId: string): Promise<StoredCrapsRoom | null> {
  const normalized = roomId.toUpperCase();
  if (!hasMongoUri()) {
    return getMemoryStore().get(normalized) ?? null;
  }
  const collection = await getRoomsCollection();
  const doc = await collection.findOne({ roomId: normalized });
  if (!doc) return null;
  return parseStoredRoom(doc);
}

export async function getCrapsRoom(roomId: string): Promise<CrapsRoom | null> {
  const stored = await getStoredRoom(roomId);
  return stored ? toPublicRoom(stored) : null;
}

export async function createCrapsRoom(
  input: CreateRoomInput,
): Promise<{ room: CrapsRoom; playerToken: string }> {
  let roomId = generateRoomId();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await getStoredRoom(roomId);
    if (!existing) break;
    roomId = generateRoomId();
  }

  const room = createInitialRoom(input, roomId);
  const playerToken = generatePlayerToken();
  const stored: StoredCrapsRoom = {
    ...room,
    actorTokens: {
      [room.hostId]: playerToken,
    },
  };

  if (!hasMongoUri()) {
    getMemoryStore().set(room.roomId, stored);
  } else {
    const collection = await getRoomsCollection();
    await collection.insertOne({ ...stored });
  }

  broadcastRoom(room);
  return { room, playerToken };
}

const MAX_CONCURRENCY_RETRIES = 6;

export async function executeCrapsRoomAction(
  roomId: string,
  action: RoomAction,
  options?: { allowForcedDice?: boolean; actorToken?: string },
): Promise<{ room: CrapsRoom; dealerReply?: string; playerToken?: string }> {
  const normalized = roomId.toUpperCase();

  for (let attempt = 0; attempt < MAX_CONCURRENCY_RETRIES; attempt += 1) {
    const stored = await getStoredRoom(normalized);
    if (!stored) {
      throw new CrapsRuleError('Room not found.', 404);
    }

    const nextTokens = { ...stored.actorTokens };
    let issuedToken: string | undefined;

    if (action.kind === 'request_join') {
      const existingPlayer = stored.players.find((p) => p.id === action.playerId);
      const existingToken = stored.actorTokens[action.playerId];
      if (existingPlayer && existingToken) {
        if (!tokensMatch(existingToken, options?.actorToken)) {
          throw new CrapsRuleError('Unauthorized player session.', 403);
        }
        issuedToken = existingToken;
      } else {
        issuedToken = generatePlayerToken();
        nextTokens[action.playerId] = issuedToken;
      }
    } else {
      const expectedToken = stored.actorTokens[action.actorId];
      if (!tokensMatch(expectedToken, options?.actorToken)) {
        throw new CrapsRuleError('Unauthorized table session.', 403);
      }
    }

    const currentPublic = toPublicRoom(stored);
    const { room: updated, dealerReply } = applyRoomAction(
      currentPublic,
      action,
      options,
    );

    const nextStored: StoredCrapsRoom = {
      ...updated,
      actorTokens: nextTokens,
    };

    if (!hasMongoUri()) {
      const latest = getMemoryStore().get(updated.roomId);
      if (latest && latest.version !== currentPublic.version) {
        continue;
      }
      getMemoryStore().set(updated.roomId, nextStored);
    } else {
      const collection = await getRoomsCollection();
      const result = await collection.replaceOne(
        { roomId: updated.roomId, version: currentPublic.version },
        { ...nextStored },
      );
      if (result.matchedCount === 0) {
        continue;
      }
    }

    broadcastRoom(updated);
    return { room: updated, dealerReply, playerToken: issuedToken };
  }

  throw new CrapsRuleError(
    'Table updated simultaneously by another player — please try again.',
    409,
  );
}

export function isMongoBacked(): boolean {
  return hasMongoUri();
}
