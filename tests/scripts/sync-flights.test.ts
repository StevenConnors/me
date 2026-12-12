import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const SCRIPT_PATH = resolve(process.cwd(), 'scripts/sync-flights.mjs');

const FLIGHT_A = {
  id: '2024-03-15-NRT-SFO-NH8',
  date: '2024-03-15',
  flightNumber: 'NH8',
  airline: { iata: 'NH', name: 'All Nippon Airways' },
  departure: {
    airport: { iata: 'NRT', name: 'Narita International Airport', city: 'Tokyo', country: 'JP', lat: 35.772, lon: 140.3929 },
    scheduled: '17:00',
    actual: '17:05',
    terminal: '1',
    gate: '52',
  },
  arrival: {
    airport: { iata: 'SFO', name: 'San Francisco International Airport', city: 'San Francisco', country: 'US', lat: 37.6213, lon: -122.379 },
    scheduled: '10:15',
    actual: '10:02',
    terminal: 'I',
    gate: 'G4',
  },
  aircraft: { type: 'Boeing 777-300ER', icao: 'B77W', registration: 'JA795A' },
  seat: { number: '12A', class: 'business' },
  distanceKm: 8246,
  durationMinutes: 557,
  reason: 'leisure',
  notes: 'Initial note',
};

const FLIGHT_B = {
  id: '2023-11-02-HND-ITM-JL113',
  date: '2023-11-02',
  flightNumber: 'JL113',
  airline: { iata: 'JL', name: 'Japan Airlines' },
  departure: {
    airport: { iata: 'HND', name: 'Tokyo Haneda Airport', city: 'Tokyo', country: 'JP', lat: 35.5494, lon: 139.7798 },
    scheduled: '10:30',
    actual: '10:32',
    terminal: '1',
    gate: '14',
  },
  arrival: {
    airport: { iata: 'ITM', name: 'Osaka International Airport', city: 'Osaka', country: 'JP', lat: 34.7855, lon: 135.4382 },
    scheduled: '11:40',
    actual: '11:36',
    terminal: 'N',
    gate: '17',
  },
  aircraft: { type: 'Airbus A350-900', icao: 'A359', registration: 'JA05XJ' },
  seat: { number: '22K', class: 'economy' },
  distanceKm: 403,
  durationMinutes: 70,
  reason: 'leisure',
  notes: null,
};

describe('scripts/sync-flights.mjs', () => {
  it('merges, dedupes by id, sorts by date ascending, and pretty-prints', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sync-flights-'));
    const targetPath = join(dir, 'flights.json');
    const incomingPath = join(dir, 'incoming.json');

    try {
      await writeFile(targetPath, JSON.stringify([FLIGHT_A], null, 2), 'utf8');
      await writeFile(
        incomingPath,
        JSON.stringify([{ ...FLIGHT_B, id: '' }, { ...FLIGHT_A, notes: 'Updated note' }], null, 2),
        'utf8',
      );

      const { stdout } = await execFileAsync(process.execPath, [
        SCRIPT_PATH,
        incomingPath,
        '--target',
        targetPath,
      ]);
      expect(stdout).toContain('Synced 2 flight(s)');
      expect(stdout).toContain('1 added, 1 updated');

      const raw = await readFile(targetPath, 'utf8');
      expect(raw.endsWith('\n')).toBe(true);
      expect(raw).toContain('\n  {');

      const saved = JSON.parse(raw) as Array<{ id: string; notes: string | null }>;
      expect(saved.map((f) => f.id)).toEqual([FLIGHT_B.id, FLIGHT_A.id]);
      expect(saved[1].notes).toBe('Updated note');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid flights without modifying the target file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sync-flights-bad-'));
    const targetPath = join(dir, 'flights.json');
    const incomingPath = join(dir, 'incoming.json');

    try {
      await writeFile(targetPath, '[]\n', 'utf8');
      await writeFile(incomingPath, JSON.stringify([{ id: 'bad-flight', date: 'not-a-date' }]), 'utf8');

      await expect(
        execFileAsync(process.execPath, [SCRIPT_PATH, incomingPath, '--target', targetPath]),
      ).rejects.toThrow();

      expect(await readFile(targetPath, 'utf8')).toBe('[]\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
