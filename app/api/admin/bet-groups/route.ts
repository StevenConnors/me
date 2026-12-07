import { NextResponse } from 'next/server';

import { betErrorResponse } from '@/lib/bets/api-errors';
import { BetRepository } from '@/lib/bets/repository';
import { CreateBetGroupInputSchema, serializeBetGroup } from '@/lib/bets/schemas';
import { requireAuthorApi } from '@/lib/http/admin-api';
import { readJson } from '@/lib/trips/api-errors';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const authorization = await requireAuthorApi();
  if (authorization.response) return authorization.response;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  try {
    const { name } = CreateBetGroupInputSchema.parse(json.body);
    const group = await (await BetRepository.connect()).createGroup(name);
    return NextResponse.json({ group: serializeBetGroup(group) }, { status: 201 });
  } catch (error) {
    return betErrorResponse(error, 'create this group');
  }
}
