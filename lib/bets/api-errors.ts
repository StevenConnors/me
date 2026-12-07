import 'server-only';

import { ZodError } from 'zod';

import { BetConflictError, BetGroupNotFoundError, BetNotFoundError, InvalidBetError } from '@/lib/bets/repository';
import { BetGroupIdSchema } from '@/lib/bets/schemas';
import { apiError } from '@/lib/http/admin-api';

/** A malformed group link is just a link that does not exist. */
export function parseBetGroupIdParam(value: string): string {
  const parsed = BetGroupIdSchema.safeParse(value);
  if (!parsed.success) throw new BetGroupNotFoundError();
  return parsed.data;
}

export function betErrorResponse(error: unknown, action: string) {
  if (error instanceof ZodError) return apiError('BET_REQUEST_INVALID', error.issues[0]?.message ?? 'The request is invalid', 400, error.issues);
  if (error instanceof InvalidBetError) return apiError(error.code, error.message, 400);
  if (error instanceof BetGroupNotFoundError || error instanceof BetNotFoundError) return apiError(error.code, error.message, 404);
  if (error instanceof BetConflictError) return apiError(error.code, error.message, 409);
  console.error(`Unable to ${action}`, error);
  return apiError('BET_STORAGE_FAILED', `Unable to ${action} right now`, 503);
}
