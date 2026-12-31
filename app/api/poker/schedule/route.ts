import { type NextRequest, NextResponse } from 'next/server';
import { createSchedule, ScheduleError } from '@/lib/poker-schedule/repository';
import { createScheduleInputSchema } from '@/lib/poker-schedule/schemas';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = createScheduleInputSchema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Invalid schedule input.';
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    const schedule = await createSchedule(parsed.data);
    return NextResponse.json(schedule, {
      status: 201,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof ScheduleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Failed to create poker schedule', error);
    return NextResponse.json(
      { error: 'Unable to create schedule right now.' },
      { status: 500 },
    );
  }
}
