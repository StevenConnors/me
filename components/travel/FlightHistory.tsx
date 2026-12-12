'use client';

import { useMemo } from 'react';

import { buildFlightMapData } from '@/lib/flights/arcs';
import type { Flight, FlightEndpoint } from '@/lib/flights/schema';
import { computeFlightStats, formatDuration, sortFlightsNewestFirst } from '@/lib/flights/stats';
import styles from './FlightHistory.module.css';

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

function formatFlightDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return isoDate;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatTerminalGate(endpoint: FlightEndpoint): string | null {
  const parts: string[] = [];
  if (endpoint.terminal) parts.push(`T${endpoint.terminal}`);
  if (endpoint.gate) parts.push(`Gate ${endpoint.gate}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatEndpointTime(value: string, flightDate: string): string {
  const isoMatch = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?/.exec(value);
  if (!isoMatch) return value;
  const [, datePart, timePart] = isoMatch;
  if (datePart === flightDate) return timePart;
  const [, month, day] = datePart.split('-').map(Number);
  const shortDate = new Date(Date.UTC(2000, month - 1, day)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `${timePart} (${shortDate})`;
}

function EndpointDetails({
  label,
  endpoint,
  flightDate,
}: {
  label: string;
  endpoint: FlightEndpoint;
  flightDate: string;
}) {
  const terminalGate = formatTerminalGate(endpoint);
  return (
    <div className={styles.detailBlock}>
      <p className={styles.detailTitle}>{label}</p>
      <p className={styles.detailAirport}>
        {endpoint.airport.iata} · {endpoint.airport.name}
      </p>
      <dl className={styles.detailList}>
        {endpoint.scheduled ? (
          <div className={styles.detailRow}>
            <dt>Scheduled</dt>
            <dd>{formatEndpointTime(endpoint.scheduled, flightDate)}</dd>
          </div>
        ) : null}
        {endpoint.actual ? (
          <div className={styles.detailRow}>
            <dt>Actual</dt>
            <dd>{formatEndpointTime(endpoint.actual, flightDate)}</dd>
          </div>
        ) : null}
        {terminalGate ? (
          <div className={styles.detailRow}>
            <dt>Terminal / Gate</dt>
            <dd>{terminalGate}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export function FlightHistory({ flights }: { flights: Flight[] }) {
  const stats = useMemo(() => computeFlightStats(flights), [flights]);
  const sorted = useMemo(() => sortFlightsNewestFirst(flights), [flights]);
  const mapData = useMemo(() => buildFlightMapData(flights), [flights]);

  if (flights.length === 0) {
    return (
      <div className={styles.panel}>
        <p className={styles.empty} role="status">
          No flights recorded yet.
        </p>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <section className={styles.stats} aria-label="Flight statistics">
        <p className={styles.primaryStat}>
          <strong data-flight-stat="total-flights">{NUMBER_FORMAT.format(stats.totalFlights)}</strong>
          <span>{stats.totalFlights === 1 ? 'Flight logged' : 'Flights logged'}</span>
        </p>
        <div className={styles.statGrid}>
          <p className={styles.statItem}>
            <span className={styles.statLabel}>Distance</span>
            <strong className={styles.statValue} data-flight-stat="distance">
              {NUMBER_FORMAT.format(stats.totalDistanceKm)} km
              <span className={styles.statSub}>{NUMBER_FORMAT.format(stats.totalDistanceMi)} mi</span>
            </strong>
          </p>
          <p className={styles.statItem}>
            <span className={styles.statLabel}>Time in air</span>
            <strong className={styles.statValue} data-flight-stat="duration">
              {formatDuration(stats.totalDurationMinutes)}
            </strong>
          </p>
          <p className={styles.statItem}>
            <span className={styles.statLabel}>Airports</span>
            <strong className={styles.statValue} data-flight-stat="airports">
              {NUMBER_FORMAT.format(stats.uniqueAirports)}
            </strong>
          </p>
          <p className={styles.statItem}>
            <span className={styles.statLabel}>Airlines</span>
            <strong className={styles.statValue} data-flight-stat="airlines">
              {NUMBER_FORMAT.format(stats.uniqueAirlines)}
            </strong>
          </p>
        </div>
      </section>

      {mapData.routes.length > 0 ? (
        <figure className={styles.mapFigure}>
          <svg
            aria-labelledby="flight-route-map-title"
            className={styles.mapSvg}
            data-flight-map
            role="img"
            viewBox="0 0 360 180"
            xmlns="http://www.w3.org/2000/svg"
          >
            <title id="flight-route-map-title">Great-circle flight routes map</title>
            <use className={styles.mapBase} href="/travel/maps/countries.svg#map-base" />
            <g data-flight-arcs>
              {mapData.routes.map((route) =>
                route.paths.map((d, index) => (
                  <path
                    key={`${route.key}-${index}`}
                    className={styles.arc}
                    d={d}
                    data-flight-route={route.key}
                    strokeOpacity={Math.min(0.95, 0.55 + route.count * 0.12)}
                    strokeWidth={Math.min(2.4, 1.15 + (route.count - 1) * 0.25)}
                  />
                )),
              )}
            </g>
            <g data-flight-airports>
              {mapData.airports.map((airport) => (
                <circle
                  key={airport.iata}
                  className={styles.airportDot}
                  cx={airport.x}
                  cy={airport.y}
                  data-airport-iata={airport.iata}
                  r={1.35}
                >
                  <title>{`${airport.iata} — ${airport.city}`}</title>
                </circle>
              ))}
            </g>
          </svg>
          <figcaption className={styles.mapCaption}>
            <span>{mapData.routes.length} unique {mapData.routes.length === 1 ? 'route' : 'routes'}</span>
            <span>{mapData.airports.length} {mapData.airports.length === 1 ? 'airport' : 'airports'}</span>
          </figcaption>
        </figure>
      ) : null}

      <section className={styles.listSection} aria-labelledby="flight-log-heading">
        <div className={styles.listHeading}>
          <h2 id="flight-log-heading">Flight log</h2>
          <span>{sorted.length}</span>
        </div>
        <ul aria-label="Flight log" className={styles.flightList}>
          {sorted.map((flight) => {
            const distanceMi = Math.round(flight.distanceKm * 0.621371);
            return (
              <li key={flight.id} className={styles.flightItem} data-flight-id={flight.id}>
                <details className={styles.details}>
                  <summary className={styles.summary}>
                    <span className={styles.routeCol}>
                      <span className={styles.iataLine}>
                        <span>{flight.departure.airport.iata}</span>
                        <span className={styles.arrow} aria-hidden="true">→</span>
                        <span>{flight.arrival.airport.iata}</span>
                      </span>
                      <span className={styles.cities}>
                        {flight.departure.airport.city} to {flight.arrival.airport.city}
                      </span>
                    </span>

                    <span className={styles.flightCol}>
                      <span className={styles.flightNumber}>{flight.flightNumber}</span>
                      <span className={styles.airlineName}>{flight.airline.name}</span>
                    </span>

                    <span className={styles.metaCol}>
                      <span className={styles.dateText}>{formatFlightDate(flight.date)}</span>
                      {flight.aircraft?.type ? (
                        <span className={styles.aircraftText}>{flight.aircraft.type}</span>
                      ) : null}
                    </span>

                    <span className={styles.seatCol}>
                      {flight.seat?.number ? (
                        <span className={styles.seatNumber}>{flight.seat.number}</span>
                      ) : null}
                      {flight.seat?.class ? (
                        <span className={styles.seatClass}>{flight.seat.class}</span>
                      ) : null}
                    </span>

                    <span className={styles.chevron} aria-hidden="true">▸</span>
                  </summary>

                  <div className={styles.expanded}>
                    <EndpointDetails label="Departure" endpoint={flight.departure} flightDate={flight.date} />
                    <EndpointDetails label="Arrival" endpoint={flight.arrival} flightDate={flight.date} />

                    <div className={styles.detailBlock}>
                      <p className={styles.detailTitle}>Flight details</p>
                      <dl className={styles.detailList}>
                        {flight.durationMinutes != null ? (
                          <div className={styles.detailRow}>
                            <dt>Duration</dt>
                            <dd>{formatDuration(flight.durationMinutes)}</dd>
                          </div>
                        ) : null}
                        <div className={styles.detailRow}>
                          <dt>Distance</dt>
                          <dd>
                            {NUMBER_FORMAT.format(flight.distanceKm)} km ({NUMBER_FORMAT.format(distanceMi)} mi)
                          </dd>
                        </div>
                        {flight.aircraft?.icao ? (
                          <div className={styles.detailRow}>
                            <dt>Aircraft ICAO</dt>
                            <dd>{flight.aircraft.icao}</dd>
                          </div>
                        ) : null}
                        {flight.aircraft?.registration ? (
                          <div className={styles.detailRow}>
                            <dt>Registration</dt>
                            <dd>{flight.aircraft.registration}</dd>
                          </div>
                        ) : null}
                        {flight.reason ? (
                          <div className={styles.detailRow}>
                            <dt>Reason</dt>
                            <dd>{flight.reason}</dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>

                    {flight.notes ? <p className={styles.notes}>{flight.notes}</p> : null}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
