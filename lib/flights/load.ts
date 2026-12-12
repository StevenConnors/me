import 'server-only';

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { FlightsArraySchema, type Flight } from '@/lib/flights/schema';

export function getFlightsFilePath(): string {
  return join(process.cwd(), 'content', 'flights.json');
}

export async function loadFlights(filePath = getFlightsFilePath()): Promise<Flight[]> {
  const raw = await readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return FlightsArraySchema.parse(parsed);
}
