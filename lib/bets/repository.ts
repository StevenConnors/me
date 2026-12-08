import 'server-only';

import { randomBytes, randomUUID } from 'node:crypto';
import type { Collection, Db, Filter, UpdateFilter, WithId } from 'mongodb';

import {
  BetGroupRecordSchema,
  BetRecordSchema,
  type BetAction,
  type BetGroupRecord,
  type BetRecord,
  type CreateBetInput,
} from '@/lib/bets/schemas';
import { COLLECTION_NAMES, getDatabase } from '@/lib/db/collections';
import { unwrapFindOneAndUpdate } from '@/lib/db/unwrap-find-one-and-update';

export const MAX_BETS_PER_GROUP = 500;
export const MAX_WAGERS_PER_BET = 50;

export class BetGroupNotFoundError extends Error {
  readonly code = 'BET_GROUP_NOT_FOUND';
  constructor() {
    super('This bets link does not exist');
  }
}

export class BetNotFoundError extends Error {
  readonly code = 'BET_NOT_FOUND';
  constructor(message = 'That bet no longer exists') {
    super(message);
  }
}

export class BetConflictError extends Error {
  readonly code = 'BET_CONFLICT';
}

export class InvalidBetError extends Error {
  readonly code = 'BET_INVALID';
}

export type BetGroupCounts = { betCount: number; openCount: number };

/** 128 random bits, so a share link cannot be guessed or enumerated. */
const newGroupId = () => randomBytes(16).toString('base64url');

let betIndexReady: Promise<string> | undefined;

export class BetRepository {
  constructor(readonly groups: Collection<BetGroupRecord>, readonly bets: Collection<BetRecord>) {}

  static async connect(db?: Db): Promise<BetRepository> {
    const database = db ?? (await getDatabase());
    const repository = new BetRepository(
      database.collection<BetGroupRecord>(COLLECTION_NAMES.betGroups),
      database.collection<BetRecord>(COLLECTION_NAMES.bets),
    );
    betIndexReady ??= repository.bets.createIndex({ groupId: 1, createdAt: -1 });
    await betIndexReady.catch((error: unknown) => {
      betIndexReady = undefined;
      throw error;
    });
    return repository;
  }

  async listGroups(): Promise<BetGroupRecord[]> {
    const groups = await this.groups.find({}).sort({ createdAt: -1 }).limit(100).toArray();
    return groups.map((group) => BetGroupRecordSchema.parse(group));
  }

  async countsByGroup(groupIds: string[]): Promise<Map<string, BetGroupCounts>> {
    const rows = await this.bets.aggregate<{ _id: string; betCount: number; openCount: number }>([
      { $match: { groupId: { $in: groupIds } } },
      { $group: { _id: '$groupId', betCount: { $sum: 1 }, openCount: { $sum: { $cond: [{ $eq: ['$outcome.kind', 'open'] }, 1, 0] } } } },
    ]).toArray();
    return new Map(rows.map((row) => [row._id, { betCount: row.betCount, openCount: row.openCount }]));
  }

  async findGroup(groupId: string): Promise<BetGroupRecord | null> {
    const group = await this.groups.findOne({ _id: groupId });
    return group ? BetGroupRecordSchema.parse(group) : null;
  }

  async createGroup(name: string, now = new Date()): Promise<BetGroupRecord> {
    const group = BetGroupRecordSchema.parse({ _id: newGroupId(), schemaVersion: 1, name, createdAt: now, updatedAt: now });
    await this.groups.insertOne(group);
    return group;
  }

  async listBets(groupId: string): Promise<BetRecord[]> {
    const bets = await this.bets.find({ groupId }).sort({ createdAt: -1 }).limit(MAX_BETS_PER_GROUP).toArray();
    return bets.map((bet) => BetRecordSchema.parse(bet));
  }

  async createBet(groupId: string, input: CreateBetInput, now = new Date()): Promise<BetRecord> {
    if (!(await this.findGroup(groupId))) throw new BetGroupNotFoundError();
    if (await this.bets.countDocuments({ groupId }) >= MAX_BETS_PER_GROUP) {
      throw new InvalidBetError(`A group can hold at most ${MAX_BETS_PER_GROUP} bets`);
    }
    const bet = BetRecordSchema.parse({
      _id: randomUUID(),
      schemaVersion: 1,
      groupId,
      title: input.title,
      line: input.line || null,
      sideLabels: input.sideLabels,
      createdBy: input.createdBy,
      wagers: input.openingWager
        ? [{ id: randomUUID(), name: input.createdBy, side: input.openingWager.side, stakeCents: input.openingWager.stake, placedAt: now }]
        : [],
      outcome: { kind: 'open' },
      version: 0,
      createdAt: now,
      updatedAt: now,
    });
    await this.bets.insertOne(bet);
    return bet;
  }

  async applyAction(groupId: string, betId: string, action: BetAction, now = new Date()): Promise<BetRecord> {
    const base: Filter<BetRecord> = { _id: betId, groupId };
    let filter: Filter<BetRecord>;
    let change: UpdateFilter<BetRecord>;
    switch (action.action) {
      case 'join':
        filter = { ...base, 'outcome.kind': 'open', [`wagers.${MAX_WAGERS_PER_BET - 1}`]: { $exists: false } };
        change = { $push: { wagers: { id: randomUUID(), name: action.name, side: action.side, stakeCents: action.stake, placedAt: now } } };
        break;
      case 'remove-wager':
        filter = { ...base, 'outcome.kind': 'open', 'wagers.id': action.wagerId };
        change = { $pull: { wagers: { id: action.wagerId } } };
        break;
      case 'settle':
        filter = { ...base, 'outcome.kind': 'open', version: action.expectedVersion };
        change = { $set: { outcome: { kind: 'settled', result: action.result, reason: action.reason || null, settledAt: now } } };
        break;
      case 'reopen':
        filter = { ...base, 'outcome.kind': 'settled', version: action.expectedVersion };
        change = { $set: { outcome: { kind: 'open' } } };
        break;
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
    const raw = await this.bets.findOneAndUpdate(
      filter,
      { ...change, $set: { ...change.$set, updatedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
    const updated = unwrapFindOneAndUpdate<WithId<BetRecord>>(raw);
    if (updated) return BetRecordSchema.parse(updated);
    throw await this.explainRejected(groupId, betId, action);
  }

  async deleteBet(groupId: string, betId: string, expectedVersion: number): Promise<void> {
    const result = await this.bets.deleteOne({ _id: betId, groupId, version: expectedVersion });
    if (result.deletedCount) return;
    if (await this.bets.countDocuments({ _id: betId, groupId }, { limit: 1 })) throw new BetConflictError('This bet changed in another tab. Reload to see the latest version.');
    throw new BetNotFoundError();
  }

  private async explainRejected(groupId: string, betId: string, action: BetAction): Promise<Error> {
    const found = await this.bets.findOne({ _id: betId, groupId });
    if (!found) return new BetNotFoundError();
    const bet = BetRecordSchema.parse(found);
    const settled = bet.outcome.kind === 'settled';
    switch (action.action) {
      case 'join':
        if (settled) return new BetConflictError('This bet is already settled');
        return new InvalidBetError(`A bet can have at most ${MAX_WAGERS_PER_BET} wagers`);
      case 'remove-wager':
        if (settled) return new BetConflictError('Reopen the bet before removing a wager');
        return new BetNotFoundError('That wager no longer exists');
      case 'settle':
        return new BetConflictError(settled ? 'This bet is already settled' : 'Someone changed this bet. Check the latest wagers and settle again.');
      case 'reopen':
        return new BetConflictError(settled ? 'Someone changed this bet. Reload to see the latest version.' : 'This bet is already open');
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  }
}

export async function loadBetBoard(groupId: string) {
  const repository = await BetRepository.connect();
  const [group, bets] = await Promise.all([repository.findGroup(groupId), repository.listBets(groupId)]);
  return group ? { group, bets } : null;
}
