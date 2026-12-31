import { describe, expect, it } from 'vitest';

import type { Flight } from '@/lib/flights/schema';
import {
  computeFlightWrapped,
  filterFlightsByYear,
  getFlightYears,
  initialBearingDeg,
} from '@/lib/flights/wrapped';

function makeFlight(overrides: Partial<Flight> = {}): Flight {
  return {
    id: '2026-03-15-SFO-NRT-NH7',
    date: '2026-03-15',
    flightNumber: 'NH7',
    airline: { iata: 'NH', name: 'All Nippon Airways' },
    departure: {
      airport: {
        iata: 'SFO',
        name: 'San Francisco International Airport',
        city: 'San Francisco',
        country: 'US',
        lat: 37.6213,
        lon: -122.379,
      },
    },
    arrival: {
      airport: {
        iata: 'NRT',
        name: 'Narita International Airport',
        city: 'Tokyo',
        country: 'JP',
        lat: 35.772,
        lon: 140.3929,
      },
    },
    aircraft: { type: 'Boeing 777-300ER' },
    seat: { class: 'business' },
    distanceKm: 8224,
    durationMinutes: 660,
    ...overrides,
  };
}

describe('lib/flights/wrapped', () => {
  it('extracts sorted unique flight years newest-first and filters by year', () => {
    const flights = [
      makeFlight({ id: 'a', date: '2024-05-01' }),
      makeFlight({ id: 'b', date: '2026-02-10' }),
      makeFlight({ id: 'c', date: '2025-11-20' }),
      makeFlight({ id: 'd', date: '2026-08-03' }),
    ];

    expect(getFlightYears(flights)).toEqual(['2026', '2025', '2024']);
    expect(filterFlightsByYear(flights, '2026').map((f) => f.id)).toEqual(['b', 'd']);
    expect(filterFlightsByYear(flights, null)).toHaveLength(4);
  });

  it('computes initial great-circle bearing in [0, 360)', () => {
    const north = initialBearingDeg({ lat: 0, lon: 0 }, { lat: 10, lon: 0 });
    const east = initialBearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 10 });
    const south = initialBearingDeg({ lat: 10, lon: 0 }, { lat: 0, lon: 0 });
    const west = initialBearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: -10 });

    expect(north).toBeCloseTo(0, 1);
    expect(east).toBeCloseTo(90, 1);
    expect(south).toBeCloseTo(180, 1);
    expect(west).toBeCloseTo(270, 1);
  });

  it('computes wrapped metrics, rankings, extremes, main airport compass, and YoY deltas', () => {
    const flights2025 = [
      makeFlight({
        id: '2025-01-10-SFO-LAX-UA1',
        date: '2025-01-10',
        flightNumber: 'UA1',
        airline: { iata: 'UA', name: 'United Airlines' },
        arrival: {
          airport: {
            iata: 'LAX',
            name: 'Los Angeles International Airport',
            city: 'Los Angeles',
            country: 'US',
            lat: 33.9416,
            lon: -118.4085,
          },
        },
        distanceKm: 543,
        durationMinutes: 85,
      }),
    ];

    const flights2026 = [
      // Long-haul international (Sunday, Mar 15 2026)
      makeFlight({
        id: '2026-03-15-SFO-NRT-NH7',
        date: '2026-03-15',
        distanceKm: 8224,
        durationMinutes: 660,
      }),
      // Domestic short (Monday, Mar 16 2026)
      makeFlight({
        id: '2026-03-16-SFO-LAX-UA2',
        date: '2026-03-16',
        flightNumber: 'UA2',
        airline: { iata: 'UA', name: 'United Airlines' },
        arrival: {
          airport: {
            iata: 'LAX',
            name: 'Los Angeles International Airport',
            city: 'Los Angeles',
            country: 'US',
            lat: 33.9416,
            lon: -118.4085,
          },
        },
        distanceKm: 543,
        durationMinutes: 85,
      }),
      // Domestic medium with null duration (Monday, Jul 6 2026)
      makeFlight({
        id: '2026-07-06-SFO-JFK-UA3',
        date: '2026-07-06',
        flightNumber: 'UA3',
        airline: { iata: 'UA', name: 'United Airlines' },
        arrival: {
          airport: {
            iata: 'JFK',
            name: 'John F. Kennedy International Airport',
            city: 'New York',
            country: 'US',
            lat: 40.6413,
            lon: -73.7781,
          },
        },
        distanceKm: 4162,
        durationMinutes: null,
      }),
    ];

    const allFlights = [...flights2025, ...flights2026];
    const stats = computeFlightWrapped(flights2026, {
      selectedYear: '2026',
      allFlights,
    });

    expect(stats.totalFlights).toBe(3);
    expect(stats.domesticFlights).toBe(2);
    expect(stats.internationalFlights).toBe(1);
    expect(stats.longHaulFlights).toBe(2);

    // Month counts: Mar = 2, Jul = 1
    expect(stats.byMonth[2]).toEqual({ label: 'Mar', count: 2 });
    expect(stats.byMonth[6]).toEqual({ label: 'Jul', count: 1 });
    // Weekday counts: Mon = 2, Sun = 1
    expect(stats.byWeekday[0]).toEqual({ label: 'Mon', count: 2 });
    expect(stats.byWeekday[6]).toEqual({ label: 'Sun', count: 1 });

    expect(stats.totalDistanceKm).toBe(12929);
    expect(stats.shortestByDistance?.id).toBe('2026-03-16-SFO-LAX-UA2');
    expect(stats.longestByDistance?.id).toBe('2026-03-15-SFO-NRT-NH7');
    expect(stats.longestToShortestRatio).toBe(15.1);

    // Timed flights only: 660 + 85 = 745 min, avg = 373
    expect(stats.totalDurationMinutes).toBe(745);
    expect(stats.timedFlightsCount).toBe(2);
    expect(stats.averageDurationMinutes).toBe(373);
    expect(stats.shortestByDuration?.id).toBe('2026-03-16-SFO-LAX-UA2');
    expect(stats.longestByDuration?.id).toBe('2026-03-15-SFO-NRT-NH7');

    // Airlines: UA has 2 flights (4705 km), NH has 1 flight (8224 km)
    expect(stats.topAirlinesByFlights.map((a) => a.iata)).toEqual(['UA', 'NH']);
    expect(stats.topAirlinesByDistance.map((a) => a.iata)).toEqual(['NH', 'UA']);

    // Main airport: SFO (3 flights) with 3 destinations
    expect(stats.mainAirport?.airport.iata).toBe('SFO');
    expect(stats.mainAirport?.totalFlights).toBe(3);
    expect(stats.mainAirport?.destinations).toHaveLength(3);

    // YoY delta vs 2025 (1 flight, 543 km, 2 airports, 1 airline)
    expect(stats.yoyDelta).toEqual({
      previousYear: '2025',
      flightsDelta: 2,
      distanceKmDelta: 12929 - 543,
      airportsDelta: 4 - 2,
      airlinesDelta: 2 - 1,
    });
  });

  it('handles empty flight arrays cleanly', () => {
    const stats = computeFlightWrapped([]);
    expect(stats.totalFlights).toBe(0);
    expect(stats.mainAirport).toBeNull();
    expect(stats.shortestByDistance).toBeNull();
    expect(stats.longestToShortestRatio).toBeNull();
    expect(stats.yoyDelta).toBeNull();
  });
});
