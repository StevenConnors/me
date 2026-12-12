import type { Flight } from '@/lib/flights/schema';

const KM_TO_MILES = 0.621371;

export type FlightStats = {
  totalFlights: number;
  totalDistanceKm: number;
  totalDistanceMi: number;
  totalDurationMinutes: number;
  uniqueAirports: number;
  uniqueAirlines: number;
};

export function computeFlightStats(flights: readonly Flight[]): FlightStats {
  let totalDistanceKm = 0;
  let totalDurationMinutes = 0;
  const airports = new Set<string>();
  const airlines = new Set<string>();

  for (const flight of flights) {
    totalDistanceKm += flight.distanceKm;
    totalDurationMinutes += flight.durationMinutes;
    airports.add(flight.departure.airport.iata);
    airports.add(flight.arrival.airport.iata);
    airlines.add(flight.airline.iata);
  }

  const roundedKm = Math.round(totalDistanceKm);

  return {
    totalFlights: flights.length,
    totalDistanceKm: roundedKm,
    totalDistanceMi: Math.round(roundedKm * KM_TO_MILES),
    totalDurationMinutes,
    uniqueAirports: airports.size,
    uniqueAirlines: airlines.size,
  };
}

export function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function sortFlightsNewestFirst(flights: readonly Flight[]): Flight[] {
  return [...flights].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    const aSched = a.departure.scheduled ?? '';
    const bSched = b.departure.scheduled ?? '';
    if (aSched !== bSched) return bSched.localeCompare(aSched);
    return b.id.localeCompare(a.id);
  });
}
