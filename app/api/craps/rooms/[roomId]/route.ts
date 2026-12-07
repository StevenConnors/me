import { NextResponse } from 'next/server';

import { RoomIdSchema } from '@/lib/craps/schemas';
import { getCrapsRoom } from '@/lib/craps/store';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ roomId: string }> };

export async function GET(_request: Request, context: Context) {
  const { roomId } = await context.params;
  const normalized = roomId.toUpperCase();
  if (!RoomIdSchema.safeParse(normalized).success) {
    return NextResponse.json({ error: 'Invalid room code.' }, { status: 400 });
  }

  const room = await getCrapsRoom(normalized);
  if (!room) {
    return NextResponse.json({ error: 'Room not found.' }, { status: 404 });
  }

  return NextResponse.json({ room });
}
