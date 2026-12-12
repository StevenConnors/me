import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildFlightMapData, greatCircleArcPaths, projectLonLat } from '@/lib/flights/arcs';
import { loadFlights } from '@/lib/flights/load';
import { buildFlightId, FlightSchema, type Flight } from '@/lib/flights/schema';
import { computeFlightStats, formatDuration, sortFlightsNewestFirst } from '@/lib/flights/stats';

const SAMPLE_FLIGHTS: Flight[] = [
  {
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
    notes: 'Smooth Pacific crossing',
  },
  {
    id: '2025-01-10-SFO-JFK-B616',
    date: '2025-01-10',
    flightNumber: 'B616',
    airline: { iata: 'B6', name: 'JetBlue' },
    departure: {
      airport: { iata: 'SFO', name: 'San Francisco International Airport', city: 'San Francisco', country: 'US', lat: 37.6213, lon: -122.379 },
      scheduled: '08:00',
      actual: null,
      terminal: '1',
      gate: null,
    },
    arrival: {
      airport: { iata: 'JFK', name: 'John F. Kennedy International Airport', city: 'New York', country: 'US', lat: 40.6413, lon: -73.7781 },
      scheduled: '16:35',
      actual: null,
      terminal: '5',
      gate: null,
    },
    aircraft: { type: 'Airbus A321neo', icao: 'A21N', registration: null },
    seat: { number: '5F', class: 'mint' },
    distanceKm: 4152,
    durationMinutes: 335,
    reason: 'work',
    notes: null,
  },
];

describe('flights schema and loader', () => {
  it('validates complete and sparse flights and builds deterministic IDs', () => {
    for (const flight of SAMPLE_FLIGHTS) {
      expect(FlightSchema.parse(flight)).toEqual(flight);
      expect(buildFlightId(flight)).toBe(flight.id);
    }
  });

  it('rejects malformed airport IATA codes and out-of-range coordinates', () => {
    const invalid = {
      ...SAMPLE_FLIGHTS[0],
      departure: {
        ...SAMPLE_FLIGHTS[0].departure,
        airport: { ...SAMPLE_FLIGHTS[0].departure.airport, iata: 'nrt', lat: 95 },
      },
    };
    expect(() => FlightSchema.parse(invalid)).toThrow();
  });

  it('rejects impossible calendar dates like 2024-02-30 while accepting leap days', () => {
    expect(() => FlightSchema.parse({ ...SAMPLE_FLIGHTS[0], date: '2024-02-30' })).toThrow();
    expect(() => FlightSchema.parse({ ...SAMPLE_FLIGHTS[0], date: '2023-02-29' })).toThrow();
    expect(FlightSchema.parse({ ...SAMPLE_FLIGHTS[0], date: '2024-02-29' }).date).toBe('2024-02-29');
  });

  it('loads and validates flights from a JSON file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flights-test-'));
    const file = join(dir, 'flights.json');
    try {
      await writeFile(file, JSON.stringify(SAMPLE_FLIGHTS), 'utf8');
      const loaded = await loadFlights(file);
      expect(loaded).toHaveLength(2);
      expect(loaded[0].id).toBe('2024-03-15-NRT-SFO-NH8');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('throws on invalid JSON file content', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flights-test-'));
    const file = join(dir, 'bad.json');
    try {
      await writeFile(file, JSON.stringify([{ id: 'bad' }]), 'utf8');
      await expect(loadFlights(file)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('flight stats and sorting', () => {
  it('computes totals and unique counts accurately', () => {
    const stats = computeFlightStats(SAMPLE_FLIGHTS);
    expect(stats).toEqual({
      totalFlights: 2,
      totalDistanceKm: 12398,
      totalDistanceMi: Math.round(12398 * 0.621371),
      totalDurationMinutes: 892,
      uniqueAirports: 3,
      uniqueAirlines: 2,
    });
  });

  it('formats durations cleanly', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(557)).toBe('9h 17m');
    expect(formatDuration(892)).toBe('14h 52m');
  });

  it('sorts flights newest-first without mutating input, handling unpadded, AM/PM, UTC Z, and missing times', () => {
    const missingTime: Flight = {
      ...SAMPLE_FLIGHTS[1],
      id: '2025-01-10-SFO-OAK-UA050',
      departure: { ...SAMPLE_FLIGHTS[1].departure, scheduled: null },
    };
    const morning: Flight = {
      ...SAMPLE_FLIGHTS[1],
      id: '2025-01-10-SFO-LAX-UA100',
      departure: { ...SAMPLE_FLIGHTS[1].departure, scheduled: '9:05 AM' },
    };
    const middayUtc: Flight = {
      ...SAMPLE_FLIGHTS[1],
      id: '2025-01-10-LAX-DEN-UA150',
      departure: { ...SAMPLE_FLIGHTS[1].departure, scheduled: '2025-01-10T10:15Z' },
    };
    const afternoon: Flight = {
      ...SAMPLE_FLIGHTS[1],
      id: '2025-01-10-DEN-JFK-UA200',
      departure: { ...SAMPLE_FLIGHTS[1].departure, scheduled: '1:15 PM' },
    };
    const sorted = sortFlightsNewestFirst([SAMPLE_FLIGHTS[0], missingTime, morning, afternoon, middayUtc]);
    expect(sorted.map((f) => f.id)).toEqual([
      '2025-01-10-DEN-JFK-UA200',
      '2025-01-10-LAX-DEN-UA150',
      '2025-01-10-SFO-LAX-UA100',
      '2025-01-10-SFO-OAK-UA050',
      '2024-03-15-NRT-SFO-NH8',
    ]);
    expect(SAMPLE_FLIGHTS[0].id).toBe('2024-03-15-NRT-SFO-NH8');
  });
});

describe('great-circle arcs', () => {
  it('projects lon/lat to equirectangular 360x180 coordinates', () => {
    expect(projectLonLat(0, 0)).toEqual({ x: 180, y: 90 });
    expect(projectLonLat(90, -180)).toEqual({ x: 0, y: 0 });
    expect(projectLonLat(-90, 180)).toEqual({ x: 360, y: 180 });
  });

  it('splits transpacific routes cleanly across the antimeridian', () => {
    const paths = greatCircleArcPaths(
      SAMPLE_FLIGHTS[0].departure.airport,
      SAMPLE_FLIGHTS[0].arrival.airport,
    );
    expect(paths.length).toBe(2);
    expect(paths[0]).toMatch(/^M320\.39 54\.23 /);
    expect(paths[0]).toMatch(/360\.00 /);
    expect(paths[1]).toMatch(/^M0\.00 /);
  });

  it('keeps domestic routes as a single continuous path and dedupes airports/routes', () => {
    const domestic = greatCircleArcPaths(
      SAMPLE_FLIGHTS[1].departure.airport,
      SAMPLE_FLIGHTS[1].arrival.airport,
    );
    expect(domestic).toHaveLength(1);

    const mapData = buildFlightMapData([...SAMPLE_FLIGHTS, SAMPLE_FLIGHTS[0]]);
    expect(mapData.airports).toHaveLength(3);
    expect(mapData.routes).toHaveLength(2);
    const nrtSfo = mapData.routes.find((r) => r.key === 'NRT-SFO');
    expect(nrtSfo?.count).toBe(2);
  });
});
