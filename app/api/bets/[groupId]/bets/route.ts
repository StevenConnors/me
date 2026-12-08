import { NextResponse } from 'next/server';

import { betErrorResponse, parseBetGroupIdParam } from '@/lib/bets/api-errors';
import { BetRepository } from '@/lib/bets/repository';
import { CreateBetInputSchema, serializeBet } from '@/lib/bets/schemas';
import { readJson } from '@/lib/trips/api-errors';

export const runtime = 'nodejs';
type Context = { params: Promise<{ groupId: string }> };

/** Public on purpose: holding the unguessable group link is the permission to start a bet. */
export async function POST(request: Request, { params }: Context) {
  const json = await readJson(request);
  if (!json.ok) return json.response;
  try {
    const groupId = parseBetGroupIdParam((await params).groupId);
    const bet = await (await BetRepository.connect()).createBet(groupId, CreateBetInputSchema.parse(json.body));
    return NextResponse.json({ bet: serializeBet(bet) }, { status: 201 });
  } catch (error) {
    return betErrorResponse(error, 'save this bet');
  }
}
