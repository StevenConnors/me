#!/usr/bin/env node

/**
 * Validates and merges new flight records into content/flights.json.
 * Deduplicates by flight `id`, sorts by `date` ascending, and pretty-prints JSON.
 *
 * Usage:
 *   node scripts/sync-flights.mjs <new-flights.json>
 *   node scripts/sync-flights.mjs <new-flights.json> --target <flights.json>
 */

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildFlightId, compareScheduledTime, FlightSchema, FlightsArraySchema } from '../lib/flights/schema.ts';
import airportCoords from './lib/airport-coords.json' with { type: 'json' };

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TARGET = resolve(REPO_ROOT, 'content', 'flights.json');

function enrichAirport(airport) {
  if (!airport || typeof airport !== 'object') return airport;
  const coords = typeof airport.iata === 'string' ? airportCoords[airport.iata] : undefined;
  return {
    ...airport,
    ...(airport.lat === undefined && coords ? { lat: coords.lat } : {}),
    ...(airport.lon === undefined && coords ? { lon: coords.lon } : {}),
  };
}

function normalizeIncomingFlight(item) {
  if (!item || typeof item !== 'object') return item;
  const departure = item.departure && typeof item.departure === 'object'
    ? { ...item.departure, airport: enrichAirport(item.departure.airport) }
    : item.departure;
  const arrival = item.arrival && typeof item.arrival === 'object'
    ? { ...item.arrival, airport: enrichAirport(item.arrival.airport) }
    : item.arrival;

  let id = typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : null;
  if (
    !id &&
    typeof item.date === 'string' &&
    typeof item.flightNumber === 'string' &&
    departure?.airport?.iata &&
    arrival?.airport?.iata
  ) {
    id = buildFlightId({
      date: item.date,
      flightNumber: item.flightNumber,
      departure,
      arrival,
    });
  }

  return {
    ...item,
    ...(id ? { id } : {}),
    departure,
    arrival,
  };
}

export function parseArgs(argv) {
  let inputPath = null;
  let targetPath = DEFAULT_TARGET;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --target');
      }
      targetPath = resolve(next);
      i += 1;
    } else if (arg === '-h' || arg === '--help') {
      return { help: true, inputPath: null, targetPath };
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!inputPath) {
      inputPath = resolve(arg);
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return { help: false, inputPath, targetPath };
}

export function validateIncomingFlights(raw) {
  if (!Array.isArray(raw)) {
    throw new Error('Input JSON must be an array of flight objects.');
  }

  const valid = [];
  const errors = [];

  for (let index = 0; index < raw.length; index += 1) {
    const item = normalizeIncomingFlight(raw[index]);
    const result = FlightSchema.safeParse(item);
    if (result.success) {
      valid.push(result.data);
    } else {
      const label =
        item && typeof item === 'object' && 'id' in item && typeof item.id === 'string'
          ? `index ${index} (id: ${item.id})`
          : `index ${index}`;
      const issues = result.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
      errors.push(`Flight at ${label} is invalid: ${issues}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  return valid;
}

export function mergeFlights(existing, incoming) {
  const byId = new Map();
  for (const flight of existing) {
    byId.set(flight.id, flight);
  }

  let added = 0;
  let updated = 0;

  for (const flight of incoming) {
    if (byId.has(flight.id)) {
      updated += 1;
    } else {
      added += 1;
    }
    byId.set(flight.id, flight);
  }

  const merged = Array.from(byId.values()).sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const timeDiff = compareScheduledTime(a.departure.scheduled, b.departure.scheduled);
    if (timeDiff !== 0) return timeDiff;
    return a.id.localeCompare(b.id);
  });

  return { merged, added, updated, total: merged.length };
}

async function readExistingFlights(targetPath) {
  try {
    const raw = await readFile(targetPath, 'utf8');
    return FlightsArraySchema.parse(JSON.parse(raw));
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export async function syncFlightsFile(inputPath, targetPath = DEFAULT_TARGET) {
  const rawInput = await readFile(inputPath, 'utf8');
  const incoming = validateIncomingFlights(JSON.parse(rawInput));
  const existing = await readExistingFlights(targetPath);
  const summary = mergeFlights(existing, incoming);

  await mkdir(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(summary.merged, null, 2)}\n`, 'utf8');
    await rename(tmpPath, targetPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
  return summary;
}

async function main() {
  const { help, inputPath, targetPath } = parseArgs(process.argv.slice(2));
  if (help || !inputPath) {
    console.log('Usage: node scripts/sync-flights.mjs <new-flights.json> [--target <flights.json>]');
    if (!help) process.exitCode = 1;
    return;
  }

  const summary = await syncFlightsFile(inputPath, targetPath);
  console.log(
    `Synced ${summary.total} flight(s) to ${targetPath} (${summary.added} added, ${summary.updated} updated).`,
  );
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
