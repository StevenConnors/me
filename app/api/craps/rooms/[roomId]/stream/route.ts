import { NextResponse } from 'next/server';

import { RoomIdSchema, type CrapsRoom } from '@/lib/craps/schemas';
import { getCrapsRoom, isMongoBacked, subscribeToRoom } from '@/lib/craps/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ roomId: string }> };

export async function GET(request: Request, context: Context) {
  const { roomId } = await context.params;
  const normalized = roomId.toUpperCase();
  if (!RoomIdSchema.safeParse(normalized).success) {
    return NextResponse.json({ error: 'Invalid room code.' }, { status: 400 });
  }

  const initialRoom = await getCrapsRoom(normalized);
  if (!initialRoom) {
    return NextResponse.json({ error: 'Room not found.' }, { status: 404 });
  }

  const encoder = new TextEncoder();
  let lastSentVersion = 0;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const sendRoom = (room: CrapsRoom) => {
        if (closed || room.version <= lastSentVersion) return;
        lastSentVersion = room.version;
        try {
          controller.enqueue(
            encoder.encode(`event: state\ndata: ${JSON.stringify(room)}\n\n`),
          );
        } catch {
          closed = true;
        }
      };

      // Send initial snapshot immediately
      sendRoom(initialRoom);

      // Instant push on same-instance writes
      const unsubscribe = subscribeToRoom(normalized, sendRoom);

      // Cross-instance MongoDB version sync (for Vercel serverless)
      const pollInterval = isMongoBacked()
        ? setInterval(() => {
            if (closed) return;
            void getCrapsRoom(normalized)
              .then((latest) => {
                if (latest && latest.version > lastSentVersion) {
                  sendRoom(latest);
                }
              })
              .catch(() => {
                // Ignore transient read errors; next tick retries
              });
          }, 1200)
        : null;

      const keepAliveInterval = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          closed = true;
        }
      }, 15_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (pollInterval) clearInterval(pollInterval);
        clearInterval(keepAliveInterval);
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      request.signal.addEventListener('abort', cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
