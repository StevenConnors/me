import 'server-only';

import { randomBytes } from 'node:crypto';
import type { Collection } from 'mongodb';
import { COLLECTION_NAMES, getDatabase } from '@/lib/db/collections';
import {
  buildScheduleView,
  dedupeSortedDates,
  normalizeParticipantName,
  type ScheduleView,
} from './compute';
import { enumerateDates } from './dates';
import {
  pokerScheduleDocumentSchema,
  scheduleIdSchema,
  type CreateScheduleInput,
  type ParticipantResponse,
  type PokerScheduleDocument,
  type RespondScheduleInput,
} from './schemas';

export class ScheduleError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ScheduleError';
    this.status = status;
  }
}

async function getCollection(): Promise<Collection<PokerScheduleDocument>> {
  const db = await getDatabase();
  return db.collection<PokerScheduleDocument>(COLLECTION_NAMES.pokerSchedules);
}

function generateScheduleId(): string {
  return randomBytes(6).toString('base64url');
}

export async function createSchedule(input: CreateScheduleInput): Promise<ScheduleView> {
  const collection = await getCollection();
  const now = new Date().toISOString();
  const title = input.title && input.title.length > 0 ? input.title : 'Poker Night';
  const availableDates = dedupeSortedDates(input.availableDates);

  const firstResponse: ParticipantResponse = {
    name: input.name,
    normalizedName: normalizeParticipantName(input.name),
    availableDates,
    updatedAt: now,
  };

  const doc: PokerScheduleDocument = {
    _id: generateScheduleId(),
    title,
    startDate: input.startDate,
    endDate: input.endDate,
    expectedCount: input.expectedCount,
    responses: [firstResponse],
    version: 0,
    createdAt: now,
    updatedAt: now,
  };

  await collection.insertOne(doc);
  return buildScheduleView(doc);
}

export async function getSchedule(rawId: string): Promise<ScheduleView | null> {
  const parsedId = scheduleIdSchema.safeParse(rawId);
  if (!parsedId.success) return null;

  const collection = await getCollection();
  const rawDoc = await collection.findOne({ _id: parsedId.data });
  if (!rawDoc) return null;

  const doc = pokerScheduleDocumentSchema.parse(rawDoc);
  return buildScheduleView(doc);
}

export async function upsertScheduleResponse(
  rawId: string,
  input: RespondScheduleInput,
): Promise<ScheduleView> {
  const parsedId = scheduleIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    throw new ScheduleError('Schedule not found.', 404);
  }
  const id = parsedId.data;
  const collection = await getCollection();
  const normalized = normalizeParticipantName(input.name);
  const availableDates = dedupeSortedDates(input.availableDates);

  for (let attempt = 0; attempt < 6; attempt++) {
    const rawDoc = await collection.findOne({ _id: id });
    if (!rawDoc) {
      throw new ScheduleError('Schedule not found.', 404);
    }
    const doc = pokerScheduleDocumentSchema.parse(rawDoc);
    const allowedDates = new Set(enumerateDates(doc.startDate, doc.endDate));
    for (const date of availableDates) {
      if (!allowedDates.has(date)) {
        throw new ScheduleError(`Date ${date} is outside this schedule's range.`, 400);
      }
    }

    const now = new Date().toISOString();
    const nextEntry: ParticipantResponse = {
      name: input.name,
      normalizedName: normalized,
      availableDates,
      updatedAt: now,
    };

    const previousNormalized = input.previousName
      ? normalizeParticipantName(input.previousName)
      : null;
    const matchByNewName = doc.responses.findIndex(
      (entry) => entry.normalizedName === normalized,
    );
    const matchByPrevious =
      previousNormalized !== null
        ? doc.responses.findIndex(
            (entry) => entry.normalizedName === previousNormalized,
          )
        : -1;

    if (
      matchByPrevious >= 0 &&
      matchByNewName >= 0 &&
      matchByPrevious !== matchByNewName
    ) {
      throw new ScheduleError(
        'That name is already used by another player.',
        400,
      );
    }

    const existingIndex =
      matchByPrevious >= 0 ? matchByPrevious : matchByNewName;
    const nextResponses =
      existingIndex >= 0
        ? doc.responses.map((entry, idx) => (idx === existingIndex ? nextEntry : entry))
        : [...doc.responses, nextEntry];

    const updatedRaw = await collection.findOneAndUpdate(
      { _id: id, version: doc.version },
      {
        $set: { responses: nextResponses, updatedAt: now },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' },
    );

    if (updatedRaw) {
      const updatedDoc = pokerScheduleDocumentSchema.parse(updatedRaw);
      return buildScheduleView(updatedDoc);
    }
  }

  throw new ScheduleError('Someone else just updated this schedule. Please try again.', 409);
}
