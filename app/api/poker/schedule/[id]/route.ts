import { type NextRequest, NextResponse } from 'next/server';
import { getSchedule } from '@/lib/poker-schedule/repository';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    const schedule = await getSchedule(id);
    if (!schedule) {
      return NextResponse.json({ error: 'Schedule not found.' }, { status: 404 });
    }
    return NextResponse.json(schedule, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Failed to load poker schedule', error);
    return NextResponse.json(
      { error: 'Unable to load schedule right now.' },
      { status: 500 },
    );
  }
}
