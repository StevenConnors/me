import { NextResponse } from 'next/server';

import { betErrorResponse, parseBetGroupIdParam } from '@/lib/bets/api-errors';
import { BetRepository } from '@/lib/bets/repository';
import { BetActionSchema, BetVersionParamSchema, serializeBet } from '@/lib/bets/schemas';
import { readJson } from '@/lib/trips/api-errors';

export const runtime = 'nodejs';
type Context = { params: Promise<{ groupId: string; betId: string }> };

/** Public on purpose: anyone with the group link can join, settle or reopen a bet. */
export async function PATCH(request: Request, { params }: Context) {
  const json = await readJson(request);
  if (!json.ok) return json.response;
  try {
    const { groupId, betId } = await params;
    const bet = await (await BetRepository.connect()).applyAction(parseBetGroupIdParam(groupId), betId, BetActionSchema.parse(json.body));
    return NextResponse.json({ bet: serializeBet(bet) });
  } catch (error) {
    return betErrorResponse(error, 'update this bet');
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const { groupId, betId } = await params;
    const version = BetVersionParamSchema.parse(new URL(request.url).searchParams.get('version') ?? undefined);
    await (await BetRepository.connect()).deleteBet(parseBetGroupIdParam(groupId), betId, version);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return betErrorResponse(error, 'delete this bet');
  }
}
