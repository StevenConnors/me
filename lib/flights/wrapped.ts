import type { Airport, Flight } from '@/lib/flights/schema';

const EARTH_CIRCUMFERENCE_KM = 40_075;
const MOON_DISTANCE_KM = 384_400;
const SUN_CIRCUMFERENCE_KM = 4_379_000;
const LONG_HAUL_THRESHOLD_KM = 4_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export type BucketCount = {
  label: string;
  count: number;
};

export type RankedAirline = {
  iata: string;
  name: string;
  flights: number;
  distanceKm: number;
};

export type RankedAirport = {
  iata: string;
  city: string;
  name: string;
  country: string;
  flights: number;
};

export type CompassDestination = {
  iata: string;
  city: string;
  count: number;
  distanceKm: number;
  bearingDeg: number;
};

export type MainAirportCompass = {
  airport: Airport;
  totalFlights: number;
  destinations: CompassDestination[];
  topDestinations: CompassDestination[];
};

export type YearDelta = {
  previousYear: string;
  flightsDelta: number;
  distanceKmDelta: number;
  airportsDelta: number;
  airlinesDelta: number;
};

export type FlightExtremeSummary = {
  id: string;
  date: string;
  flightNumber: string;
  originIata: string;
  originCity: string;
  destIata: string;
  destCity: string;
  distanceKm: number;
  durationMinutes: number | null;
};

export type FlightWrappedStats = {
  totalFlights: number;
  domesticFlights: number;
  internationalFlights: number;
  longHaulFlights: number;
  byMonth: BucketCount[];
  byWeekday: BucketCount[];
  totalDistanceKm: number;
  totalDistanceMi: number;
  averageDistanceKm: number;
  earthLaps: number;
  moonTrips: number;
  sunLaps: number;
  shortestByDistance: FlightExtremeSummary | null;
  longestByDistance: FlightExtremeSummary | null;
  longestToShortestRatio: number | null;
  totalDurationMinutes: number;
  timedFlightsCount: number;
  averageDurationMinutes: number;
  daysInAir: number;
  weeksInAir: number;
  monthsInAir: number;
  yearsInAir: number;
  shortestByDuration: FlightExtremeSummary | null;
  longestByDuration: FlightExtremeSummary | null;
  uniqueAirlines: number;
  topAirlinesByFlights: RankedAirline[];
  topAirlinesByDistance: RankedAirline[];
  uniqueAirports: number;
  topAirports: RankedAirport[];
  mainAirport: MainAirportCompass | null;
  yoyDelta: YearDelta | null;
};

function toExtremeSummary(flight: Flight | null): FlightExtremeSummary | null {
  if (!flight) return null;
  return {
    id: flight.id,
    date: flight.date,
    flightNumber: flight.flightNumber,
    originIata: flight.departure.airport.iata,
    originCity: flight.departure.airport.city,
    destIata: flight.arrival.airport.iata,
    destCity: flight.arrival.airport.city,
    distanceKm: flight.distanceKm,
    durationMinutes: flight.durationMinutes ?? null,
  };
}

export function getFlightYears(flights: readonly Flight[]): string[] {
  const years = new Set<string>();
  for (const flight of flights) {
    const year = flight.date.slice(0, 4);
    if (/^\d{4}$/.test(year)) {
      years.add(year);
    }
  }
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

export function filterFlightsByYear(flights: readonly Flight[], year: string | null): Flight[] {
  if (!year) return [...flights];
  return flights.filter((flight) => flight.date.startsWith(`${year}-`));
}

export function initialBearingDeg(
  from: Pick<Airport, 'lat' | 'lon'>,
  to: Pick<Airport, 'lat' | 'lon'>,
): number {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLon = (to.lon - from.lon) * DEG_TO_RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

function getMonthAndWeekday(isoDate: string): { monthIndex: number; weekdayIndex: number } | null {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  const jsDay = utc.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const weekdayIndex = jsDay === 0 ? 6 : jsDay - 1;
  return { monthIndex: month - 1, weekdayIndex };
}

export function computeFlightWrapped(
  flights: readonly Flight[],
  options?: { selectedYear?: string | null; allFlights?: readonly Flight[] },
): FlightWrappedStats {
  const monthCounts = Array<number>(12).fill(0);
  const weekdayCounts = Array<number>(7).fill(0);

  let domesticFlights = 0;
  let internationalFlights = 0;
  let longHaulFlights = 0;
  let totalDistanceKm = 0;
  let totalDurationMinutes = 0;
  let timedFlightsCount = 0;

  let shortestByDistance: Flight | null = null;
  let longestByDistance: Flight | null = null;
  let shortestByDuration: Flight | null = null;
  let longestByDuration: Flight | null = null;

  const airlineMap = new Map<string, RankedAirline>();
  const airportMap = new Map<string, { airport: Airport; flights: number }>();

  for (const flight of flights) {
    const dep = flight.departure.airport;
    const arr = flight.arrival.airport;

    if (dep.country === arr.country) {
      domesticFlights += 1;
    } else {
      internationalFlights += 1;
    }
    if (flight.distanceKm >= LONG_HAUL_THRESHOLD_KM) {
      longHaulFlights += 1;
    }

    const calendar = getMonthAndWeekday(flight.date);
    if (calendar) {
      monthCounts[calendar.monthIndex] += 1;
      weekdayCounts[calendar.weekdayIndex] += 1;
    }

    totalDistanceKm += flight.distanceKm;
    if (flight.distanceKm > 0) {
      if (!shortestByDistance || flight.distanceKm < shortestByDistance.distanceKm) {
        shortestByDistance = flight;
      }
      if (!longestByDistance || flight.distanceKm > longestByDistance.distanceKm) {
        longestByDistance = flight;
      }
    }

    if (flight.durationMinutes != null && flight.durationMinutes > 0) {
      totalDurationMinutes += flight.durationMinutes;
      timedFlightsCount += 1;
      if (!shortestByDuration || flight.durationMinutes < (shortestByDuration.durationMinutes ?? Infinity)) {
        shortestByDuration = flight;
      }
      if (!longestByDuration || flight.durationMinutes > (longestByDuration.durationMinutes ?? 0)) {
        longestByDuration = flight;
      }
    }

    const existingAirline = airlineMap.get(flight.airline.iata);
    if (existingAirline) {
      existingAirline.flights += 1;
      existingAirline.distanceKm += flight.distanceKm;
    } else {
      airlineMap.set(flight.airline.iata, {
        iata: flight.airline.iata,
        name: flight.airline.name,
        flights: 1,
        distanceKm: flight.distanceKm,
      });
    }

    const depEntry = airportMap.get(dep.iata);
    if (depEntry) {
      depEntry.flights += 1;
    } else {
      airportMap.set(dep.iata, { airport: dep, flights: 1 });
    }

    if (arr.iata !== dep.iata) {
      const arrEntry = airportMap.get(arr.iata);
      if (arrEntry) {
        arrEntry.flights += 1;
      } else {
        airportMap.set(arr.iata, { airport: arr, flights: 1 });
      }
    }
  }

  const roundedDistanceKm = Math.round(totalDistanceKm);
  const totalDistanceMi = Math.round(roundedDistanceKm * 0.621371);
  const averageDistanceKm = flights.length > 0 ? Math.round(totalDistanceKm / flights.length) : 0;
  const averageDurationMinutes = timedFlightsCount > 0 ? Math.round(totalDurationMinutes / timedFlightsCount) : 0;

  const airlines = Array.from(airlineMap.values()).map((entry) => ({
    ...entry,
    distanceKm: Math.round(entry.distanceKm),
  }));
  const topAirlinesByFlights = [...airlines]
    .sort((a, b) => b.flights - a.flights || b.distanceKm - a.distanceKm || a.iata.localeCompare(b.iata))
    .slice(0, 8);
  const topAirlinesByDistance = [...airlines]
    .sort((a, b) => b.distanceKm - a.distanceKm || b.flights - a.flights || a.iata.localeCompare(b.iata))
    .slice(0, 8);

  const sortedAirports = Array.from(airportMap.values()).sort(
    (a, b) => b.flights - a.flights || a.airport.iata.localeCompare(b.airport.iata),
  );
  const topAirports: RankedAirport[] = sortedAirports.slice(0, 8).map((entry) => ({
    iata: entry.airport.iata,
    city: entry.airport.city,
    name: entry.airport.name,
    country: entry.airport.country,
    flights: entry.flights,
  }));

  let mainAirport: MainAirportCompass | null = null;
  if (sortedAirports.length > 0) {
    const hub = sortedAirports[0];
    const destMap = new Map<string, { airport: Airport; count: number; totalDistanceKm: number }>();
    for (const flight of flights) {
      const dep = flight.departure.airport;
      const arr = flight.arrival.airport;
      let other: Airport | null = null;
      if (dep.iata === hub.airport.iata && arr.iata !== hub.airport.iata) {
        other = arr;
      } else if (arr.iata === hub.airport.iata && dep.iata !== hub.airport.iata) {
        other = dep;
      }
      if (!other) continue;
      const existing = destMap.get(other.iata);
      if (existing) {
        existing.count += 1;
        existing.totalDistanceKm += flight.distanceKm;
      } else {
        destMap.set(other.iata, { airport: other, count: 1, totalDistanceKm: flight.distanceKm });
      }
    }

    const destinations: CompassDestination[] = Array.from(destMap.values())
      .map((entry) => ({
        iata: entry.airport.iata,
        city: entry.airport.city,
        count: entry.count,
        distanceKm: Math.round(entry.totalDistanceKm / entry.count),
        bearingDeg: initialBearingDeg(hub.airport, entry.airport),
      }))
      .sort((a, b) => b.count - a.count || b.distanceKm - a.distanceKm || a.iata.localeCompare(b.iata));

    mainAirport = {
      airport: hub.airport,
      totalFlights: hub.flights,
      destinations: destinations.slice(0, 14),
      topDestinations: destinations.slice(0, 3),
    };
  }

  let yoyDelta: YearDelta | null = null;
  const selectedYear = options?.selectedYear ?? null;
  const allFlights = options?.allFlights;
  if (selectedYear && allFlights && /^\d{4}$/.test(selectedYear)) {
    const previousYear = String(Number(selectedYear) - 1);
    const prevFlights = filterFlightsByYear(allFlights, previousYear);
    if (prevFlights.length > 0) {
      let prevDist = 0;
      const prevAirports = new Set<string>();
      const prevAirlines = new Set<string>();
      for (const f of prevFlights) {
        prevDist += f.distanceKm;
        prevAirports.add(f.departure.airport.iata);
        prevAirports.add(f.arrival.airport.iata);
        prevAirlines.add(f.airline.iata);
      }
      yoyDelta = {
        previousYear,
        flightsDelta: flights.length - prevFlights.length,
        distanceKmDelta: roundedDistanceKm - Math.round(prevDist),
        airportsDelta: airportMap.size - prevAirports.size,
        airlinesDelta: airlineMap.size - prevAirlines.size,
      };
    }
  }

  const longestToShortestRatio =
    shortestByDistance && longestByDistance && shortestByDistance.distanceKm > 0
      ? Number((longestByDistance.distanceKm / shortestByDistance.distanceKm).toFixed(1))
      : null;

  return {
    totalFlights: flights.length,
    domesticFlights,
    internationalFlights,
    longHaulFlights,
    byMonth: MONTH_LABELS.map((label, index) => ({ label, count: monthCounts[index] })),
    byWeekday: WEEKDAY_LABELS.map((label, index) => ({ label, count: weekdayCounts[index] })),
    totalDistanceKm: roundedDistanceKm,
    totalDistanceMi,
    averageDistanceKm,
    earthLaps: Number((totalDistanceKm / EARTH_CIRCUMFERENCE_KM).toFixed(1)),
    moonTrips: Number((totalDistanceKm / MOON_DISTANCE_KM).toFixed(2)),
    sunLaps: Number((totalDistanceKm / SUN_CIRCUMFERENCE_KM).toFixed(2)),
    shortestByDistance: toExtremeSummary(shortestByDistance),
    longestByDistance: toExtremeSummary(longestByDistance),
    longestToShortestRatio,
    totalDurationMinutes,
    timedFlightsCount,
    averageDurationMinutes,
    daysInAir: Number((totalDurationMinutes / 1440).toFixed(1)),
    weeksInAir: Number((totalDurationMinutes / 10080).toFixed(1)),
    monthsInAir: Number((totalDurationMinutes / 43800).toFixed(1)),
    yearsInAir: Number((totalDurationMinutes / 525600).toFixed(2)),
    shortestByDuration: toExtremeSummary(shortestByDuration),
    longestByDuration: toExtremeSummary(longestByDuration),
    uniqueAirlines: airlineMap.size,
    topAirlinesByFlights,
    topAirlinesByDistance,
    uniqueAirports: airportMap.size,
    topAirports,
    mainAirport,
    yoyDelta,
  };
}
