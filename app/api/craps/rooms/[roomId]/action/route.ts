import { NextResponse } from 'next/server';

import { CrapsRuleError } from '@/lib/craps/engine';
import { RoomActionSchema, RoomIdSchema } from '@/lib/craps/schemas';
import { executeCrapsRoomAction } from '@/lib/craps/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ roomId: string }> };

const ALLOW_FORCED_DICE =
  process.env.E2E_TEST_MODE === '1' && process.env.NODE_ENV !== 'production';

export async function POST(request: Request, context: Context) {
  const { roomId } = await context.params;
  const normalized = roomId.toUpperCase();
  if (!RoomIdSchema.safeParse(normalized).success) {
    return NextResponse.json({ error: 'Invalid room code.' }, { status: 400 });
  }

  try {
    const raw: unknown = await request.json();
    const parsed = RoomActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid table action.' },
        { status: 400 },
      );
    }

    const actorToken = request.headers.get('x-craps-token') ?? undefined;
    const { room, dealerReply, playerToken } = await executeCrapsRoomAction(
      normalized,
      parsed.data,
      { allowForcedDice: ALLOW_FORCED_DICE, actorToken },
    );

    return NextResponse.json({ room, dealerReply, playerToken });
  } catch (err) {
    if (err instanceof CrapsRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Unable to process table action.' },
      { status: 500 },
    );
  }
}
