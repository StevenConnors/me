import { z } from 'zod';
import { enumerateDates, isValidIsoDate, MAX_RANGE_DAYS } from './dates';

export const DEFAULT_EXPECTED_COUNT = 5;
export const MIN_EXPECTED_COUNT = 2;
export const MAX_EXPECTED_COUNT = 16;

export const isoDateSchema = z
  .string()
  .refine(isValidIsoDate, { message: 'Enter a valid date (YYYY-MM-DD).' });

export const participantNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name.')
  .max(24, 'Name must be 24 characters or fewer.');

export const scheduleTitleSchema = z
  .string()
  .trim()
  .max(48, 'Title must be 48 characters or fewer.')
  .optional();

export const scheduleIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{6,32}$/, 'Invalid schedule ID.');

export const participantResponseSchema = z.object({
  name: participantNameSchema,
  normalizedName: z.string().min(1),
  availableDates: z.array(isoDateSchema),
  updatedAt: z.string(),
});

export const pokerScheduleDocumentSchema = z.object({
  _id: scheduleIdSchema,
  title: z.string().min(1).max(48),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  expectedCount: z.number().int().min(MIN_EXPECTED_COUNT).max(MAX_EXPECTED_COUNT),
  responses: z.array(participantResponseSchema),
  version: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const createScheduleInputSchema = z
  .object({
    title: scheduleTitleSchema,
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    expectedCount: z
      .number()
      .int()
      .min(MIN_EXPECTED_COUNT, `At least ${MIN_EXPECTED_COUNT} players are required.`)
      .max(MAX_EXPECTED_COUNT, `At most ${MAX_EXPECTED_COUNT} players are supported.`)
      .default(DEFAULT_EXPECTED_COUNT),
    name: participantNameSchema,
    availableDates: z.array(isoDateSchema),
  })
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'End date must be on or after start date.',
      });
      return;
    }
    const dates = enumerateDates(data.startDate, data.endDate);
    if (dates.length === 0 || dates.length > MAX_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: `Date range cannot exceed ${MAX_RANGE_DAYS} days.`,
      });
      return;
    }
    const allowed = new Set(dates);
    for (const date of data.availableDates) {
      if (!allowed.has(date)) {
        ctx.addIssue({
          code: 'custom',
          path: ['availableDates'],
          message: `Date ${date} is outside the selected range.`,
        });
        break;
      }
    }
  });

export const respondScheduleInputSchema = z.object({
  name: participantNameSchema,
  previousName: participantNameSchema.optional(),
  availableDates: z.array(isoDateSchema),
});

export type ParticipantResponse = z.infer<typeof participantResponseSchema>;
export type PokerScheduleDocument = z.infer<typeof pokerScheduleDocumentSchema>;
export type CreateScheduleInput = z.infer<typeof createScheduleInputSchema>;
export type RespondScheduleInput = z.infer<typeof respondScheduleInputSchema>;
