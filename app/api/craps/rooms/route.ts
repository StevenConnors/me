import { NextResponse } from 'next/server';

import { CrapsRuleError } from '@/lib/craps/engine';
import { CreateRoomInputSchema } from '@/lib/craps/schemas';
import { createCrapsRoom } from '@/lib/craps/store';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const raw: unknown = await request.json();
    const parsed = CreateRoomInputSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid room configuration.' },
        { status: 400 },
      );
    }

    const { room, playerToken } = await createCrapsRoom(parsed.data);
    return NextResponse.json({ room, playerToken }, { status: 201 });
  } catch (err) {
    if (err instanceof CrapsRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Unable to create craps room.' },
      { status: 500 },
    );
  }
}
