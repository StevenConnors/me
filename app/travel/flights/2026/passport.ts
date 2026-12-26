import { buildFlightMapData } from '@/lib/flights/arcs';
import { loadFlights } from '@/lib/flights/load';
import { computeFlightStats, formatDuration } from '@/lib/flights/stats';

function count(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

export async function loadPassport() {
  const flights = (await loadFlights()).filter(flight => flight.date.startsWith('2026-'));
  if (!flights.length) return null;

  const stats = computeFlightStats(flights);
  const countries = Array.from(new Set(flights.flatMap(({ departure, arrival }) =>
    [departure.airport.country, arrival.airport.country],
  )));
  const timed = flights.filter(flight => flight.durationMinutes != null).length;
  const time = timed ? formatDuration(stats.totalDurationMinutes) : 'Unknown';
  const coverage = timed < flights.length ? `${timed} of ${count(flights.length, 'flight')}` : '';
  const miles = stats.totalDistanceMi.toLocaleString('en-US');
  const description = [
    count(stats.totalFlights, 'flight'), `${miles} mi`, time, coverage,
    count(stats.uniqueAirports, 'airport'), count(stats.uniqueAirlines, 'airline'),
    countries.length === 1 ? '1 country' : `${countries.length} countries`,
  ].filter(Boolean).join(', ');

  const lastDate = flights.map(flight => flight.date).sort().at(-1);
  return { map: buildFlightMapData(flights), lastDate, stats, countries, time, coverage, miles, description };
}
