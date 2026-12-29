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

  let teardown = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      let pollTimeout: ReturnType<typeof setTimeout> | undefined;
      let keepAliveInterval: ReturnType<typeof setInterval> | undefined;

      teardown = () => {
        if (closed) return;
        closed = true;
        request.signal.removeEventListener('abort', teardown);
        unsubscribe();
        clearTimeout(pollTimeout);
        clearInterval(keepAliveInterval);
        try {
          controller.close();
        } catch {
          // Stream already cancelled or errored
        }
      };

      // An abort that already happened never fires the listener
      if (request.signal.aborted) {
        teardown();
        return;
      }
      request.signal.addEventListener('abort', teardown);

      const send = (frame: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          teardown();
        }
      };

      const sendRoom = (room: CrapsRoom) => {
        if (closed || room.version <= lastSentVersion) return;
        lastSentVersion = room.version;
        send(`event: state\ndata: ${JSON.stringify(room)}\n\n`);
      };

      // Instant push on same-instance writes
      unsubscribe = subscribeToRoom(normalized, sendRoom);

      // Cross-instance MongoDB version sync (for Vercel serverless).
      // The next read is scheduled only after the current one settles.
      const schedulePoll = () => {
        pollTimeout = setTimeout(async () => {
          try {
            const latest = await getCrapsRoom(normalized);
            if (latest) sendRoom(latest);
          } catch {
            // Ignore transient read errors; next poll retries
          }
          if (!closed) schedulePoll();
        }, 1200);
      };
      if (isMongoBacked()) schedulePoll();

      keepAliveInterval = setInterval(() => send(': keepalive\n\n'), 15_000);

      // Send initial snapshot immediately
      sendRoom(initialRoom);
    },
    cancel() {
      teardown();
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
