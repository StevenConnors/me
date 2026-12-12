import { z } from 'zod';

export const AirportSchema = z.object({
  iata: z.string().regex(/^[A-Z]{3}$/, 'Airport IATA must be 3 uppercase letters'),
  name: z.string().min(1),
  city: z.string().min(1),
  country: z.string().min(2),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});

export const AirlineSchema = z.object({
  iata: z.string().regex(/^[A-Z0-9]{2,3}$/, 'Airline IATA must be 2-3 uppercase alphanumeric characters'),
  name: z.string().min(1),
});

export const FlightEndpointSchema = z.object({
  airport: AirportSchema,
  scheduled: z.string().nullable().optional(),
  actual: z.string().nullable().optional(),
  terminal: z.string().nullable().optional(),
  gate: z.string().nullable().optional(),
});

export const AircraftSchema = z.object({
  type: z.string().nullable().optional(),
  icao: z.string().nullable().optional(),
  registration: z.string().nullable().optional(),
});

export const SeatSchema = z.object({
  number: z.string().nullable().optional(),
  class: z.string().nullable().optional(),
});

export function isValidIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const FlightSchema = z.object({
  id: z.string().min(1),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .refine(isValidIsoCalendarDate, 'Date must be a valid calendar date'),
  flightNumber: z.string().min(1),
  airline: AirlineSchema,
  departure: FlightEndpointSchema,
  arrival: FlightEndpointSchema,
  aircraft: AircraftSchema.nullable().optional(),
  seat: SeatSchema.nullable().optional(),
  distanceKm: z.number().nonnegative(),
  durationMinutes: z.number().int().nonnegative().nullable().optional(),
  reason: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export const FlightsArraySchema = z.array(FlightSchema);

export type Airport = z.infer<typeof AirportSchema>;
export type Airline = z.infer<typeof AirlineSchema>;
export type FlightEndpoint = z.infer<typeof FlightEndpointSchema>;
export type Aircraft = z.infer<typeof AircraftSchema>;
export type Seat = z.infer<typeof SeatSchema>;
export type Flight = z.infer<typeof FlightSchema>;

export function buildFlightId(flight: Pick<Flight, 'date' | 'flightNumber' | 'departure' | 'arrival'>): string {
  const normalizedFlightNumber = flight.flightNumber.replace(/\s+/g, '');
  return `${flight.date}-${flight.departure.airport.iata}-${flight.arrival.airport.iata}-${normalizedFlightNumber}`;
}

function parseSecondsSinceMidnight(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /(?:^|[T\s])(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:\s*([AaPp][Mm]))?(?=$|[\sZz+-])/.exec(
    value.trim(),
  );
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] ? Number(match[3]) : 0;
  const meridiem = match[4]?.toUpperCase();

  if (minutes > 59 || seconds > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours > 23) {
    return null;
  }

  return hours * 3600 + minutes * 60 + seconds;
}

export function compareScheduledTime(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const aSeconds = parseSecondsSinceMidnight(a);
  const bSeconds = parseSecondsSinceMidnight(b);
  if (aSeconds !== null && bSeconds !== null) {
    return aSeconds - bSeconds;
  }
  if (aSeconds !== null) return 1;
  if (bSeconds !== null) return -1;
  return (a ?? '').localeCompare(b ?? '');
}
