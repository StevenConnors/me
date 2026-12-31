import { type NextRequest, NextResponse } from 'next/server';
import { ScheduleError, upsertScheduleResponse } from '@/lib/poker-schedule/repository';
import { respondScheduleInputSchema } from '@/lib/poker-schedule/schemas';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = respondScheduleInputSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Invalid availability input.';
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    const schedule = await upsertScheduleResponse(id, parsed.data);
    return NextResponse.json(schedule, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof ScheduleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Failed to save poker schedule response', error);
    return NextResponse.json(
      { error: 'Unable to save availability right now.' },
      { status: 500 },
    );
  }
}
