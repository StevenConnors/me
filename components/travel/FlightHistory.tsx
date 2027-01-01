'use client';

import { useMemo, useState } from 'react';

import { buildFlightMapData, flightRouteKey } from '@/lib/flights/arcs';
import type { Flight, FlightEndpoint } from '@/lib/flights/schema';
import { formatDuration, sortFlightsNewestFirst } from '@/lib/flights/stats';
import { computeFlightWrapped } from '@/lib/flights/wrapped';
import { FlightWrapped } from './FlightWrapped';
import { MapViewport } from './MapViewport';
import styles from './FlightHistory.module.css';

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');
const FLIGHT_MAP_MAX_ZOOM = 36;
const AIRPORT_LABEL_MIN_ZOOM = 6;

type FlightFilter =
  | { kind: 'route'; key: string }
  | { kind: 'airport'; iata: string };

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

export function FlightHistory({
  flights,
  allFlights = flights,
  years = [],
  selectedYear = null,
  onSelectYear,
}: {
  flights: Flight[];
  allFlights?: Flight[];
  years?: string[];
  selectedYear?: string | null;
  onSelectYear?: (year: string | null) => void;
}) {
  const [filter, setFilter] = useState<FlightFilter | null>(null);
  const sorted = useMemo(() => sortFlightsNewestFirst(flights), [flights]);
  const mapData = useMemo(() => buildFlightMapData(flights), [flights]);
  const wrapped = useMemo(
    () => computeFlightWrapped(flights, { selectedYear, allFlights }),
    [flights, selectedYear, allFlights],
  );

  const airportNearestDistance = useMemo(() => {
    const distances = new Map<string, number>();
    for (let i = 0; i < mapData.airports.length; i += 1) {
      const a = mapData.airports[i];
      let nearest = Infinity;
      for (let j = 0; j < mapData.airports.length; j += 1) {
        if (i === j) continue;
        const b = mapData.airports[j];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < nearest) nearest = dist;
      }
      distances.set(a.iata, nearest);
    }
    return distances;
  }, [mapData.airports]);

  const airportFlightCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const flight of flights) {
      const dep = flight.departure.airport.iata;
      const arr = flight.arrival.airport.iata;
      counts.set(dep, (counts.get(dep) ?? 0) + 1);
      if (arr !== dep) {
        counts.set(arr, (counts.get(arr) ?? 0) + 1);
      }
    }
    return counts;
  }, [flights]);

  const selectedRoute = useMemo(
    () =>
      filter?.kind === 'route'
        ? mapData.routes.find((route) => route.key === filter.key) ?? null
        : null,
    [filter, mapData.routes],
  );

  const selectedAirport = useMemo(
    () =>
      filter?.kind === 'airport'
        ? mapData.airports.find((airport) => airport.iata === filter.iata) ?? null
        : null,
    [filter, mapData.airports],
  );

  const hasSelection = selectedRoute !== null || selectedAirport !== null;

  const highlightedRoutes = useMemo(() => {
    if (selectedRoute) return [selectedRoute];
    if (selectedAirport) {
      return mapData.routes.filter(
        (route) => route.originIata === selectedAirport.iata || route.destIata === selectedAirport.iata,
      );
    }
    return [];
  }, [mapData.routes, selectedAirport, selectedRoute]);

  const visibleFlights = useMemo(() => {
    if (selectedRoute) {
      return sorted.filter(
        (flight) => flightRouteKey(flight.departure.airport.iata, flight.arrival.airport.iata) === selectedRoute.key,
      );
    }
    if (selectedAirport) {
      return sorted.filter(
        (flight) =>
          flight.departure.airport.iata === selectedAirport.iata ||
          flight.arrival.airport.iata === selectedAirport.iata,
      );
    }
    return sorted;
  }, [selectedAirport, selectedRoute, sorted]);

  const toggleRoute = (key: string) => {
    setFilter((previous) => (previous?.kind === 'route' && previous.key === key ? null : { kind: 'route', key }));
  };

  const toggleAirport = (iata: string) => {
    setFilter((previous) =>
      previous?.kind === 'airport' && previous.iata === iata ? null : { kind: 'airport', iata },
    );
  };

  const handleYearChange = (year: string | null) => {
    setFilter(null);
    onSelectYear?.(year);
  };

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
      {years.length > 1 && onSelectYear ? (
        <div className={styles.yearBar} role="group" aria-label="Filter flights by year" data-flight-year-bar>
          <button
            type="button"
            aria-pressed={selectedYear === null}
            className={styles.yearButton}
            onClick={() => handleYearChange(null)}
          >
            All time
          </button>
          {years.map((year) => (
            <button
              key={year}
              type="button"
              aria-pressed={selectedYear === year}
              className={styles.yearButton}
              data-flight-year={year}
              onClick={() => handleYearChange(year)}
            >
              {year}
            </button>
          ))}
        </div>
      ) : null}

      {mapData.routes.length > 0 ? (
        <figure className={styles.mapFigure} data-flight-map>
          <div className={styles.mapWrap}>
            <MapViewport
              region="countries"
              titleId="flight-route-map-title"
              viewBox="0 0 360 180"
              maxZoom={FLIGHT_MAP_MAX_ZOOM}
              onInteract={() => {}}
            >
              {({ zoom }) => (
                <>
                  <title id="flight-route-map-title">Great-circle flight routes map</title>
                  <use
                    className={styles.mapBase}
                    href="/travel/maps/countries.svg#map-base"
                    onClick={hasSelection ? () => setFilter(null) : undefined}
                  />
                  <g data-flight-arcs>
                    {mapData.routes.map((route) => {
                      const isRouteSelected = selectedRoute?.key === route.key;
                      const isAirportConnected =
                        selectedAirport !== null &&
                        (route.originIata === selectedAirport.iata || route.destIata === selectedAirport.iata);
                      const isHighlighted = isRouteSelected || isAirportConnected;
                      const isDimmed = hasSelection && !isHighlighted;
                      const routeLabel = `${route.originIata} (${route.originCity}) and ${route.destIata} (${route.destCity}): ${route.count} ${route.count === 1 ? 'flight' : 'flights'}`;
                      return (
                        <g
                          key={route.key}
                          aria-label={routeLabel}
                          aria-pressed={isRouteSelected}
                          className={`${styles.routeGroup}${isHighlighted ? ` ${styles.routeSelected}` : ''}${isDimmed ? ` ${styles.routeDimmed}` : ''}`}
                          data-flight-route-group={route.key}
                          data-selected={isRouteSelected || undefined}
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleRoute(route.key)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              toggleRoute(route.key);
                            }
                          }}
                        >
                          <title>{routeLabel}</title>
                          {route.paths.map((d, index) => (
                            <g key={`${route.key}-${index}`}>
                              <path className={styles.arcHit} d={d} />
                              <path
                                className={styles.arc}
                                d={d}
                                data-flight-route={route.key}
                                strokeOpacity={
                                  isHighlighted
                                    ? 1
                                    : isDimmed
                                      ? 0.22
                                      : Math.min(0.95, 0.55 + route.count * 0.12)
                                }
                                strokeWidth={
                                  isRouteSelected
                                    ? 3
                                    : isAirportConnected
                                      ? 2.2
                                      : Math.min(2.4, 1.15 + (route.count - 1) * 0.25)
                                }
                              />
                            </g>
                          ))}
                        </g>
                      );
                    })}
                  </g>
                  {highlightedRoutes.length > 0 ? (
                    <g aria-hidden="true" className={styles.routeSelected}>
                      {highlightedRoutes.map((route) =>
                        route.paths.map((d, index) => (
                          <path
                            key={`selected-${route.key}-${index}`}
                            className={styles.arc}
                            d={d}
                            strokeOpacity={1}
                            strokeWidth={selectedRoute ? 3 : 2.2}
                          />
                        )),
                      )}
                    </g>
                  ) : null}
                  <g data-flight-airports>
                    {mapData.airports.map((airport) => {
                      const count = airportFlightCounts.get(airport.iata) ?? 0;
                      const isAirportSelected = selectedAirport?.iata === airport.iata;
                      const isRouteEndpoint =
                        selectedRoute !== null &&
                        (airport.iata === selectedRoute.originIata || airport.iata === selectedRoute.destIata);
                      const isHighlighted = isAirportSelected || isRouteEndpoint;
                      const isDimmed = hasSelection && !isHighlighted;
                      const airportLabel = `${airport.iata} (${airport.city}): ${count} ${count === 1 ? 'flight' : 'flights'}`;
                      const showLabel = zoom >= AIRPORT_LABEL_MIN_ZOOM || isHighlighted;
                      const nearestDist = airportNearestDistance.get(airport.iata) ?? Infinity;
                      const visibleRadius = (isHighlighted ? 2.1 : 1.35) / zoom;
                      const hitRadius = Math.max(visibleRadius, Math.min(2.2 / zoom, nearestDist * 0.4));
                      return (
                        <g
                          key={airport.iata}
                          aria-label={airportLabel}
                          aria-pressed={isAirportSelected}
                          className={`${styles.airportGroup}${isHighlighted ? ` ${styles.airportHighlighted}` : ''}${isDimmed ? ` ${styles.airportDimmed}` : ''}`}
                          data-airport-button={airport.iata}
                          data-selected={isAirportSelected || undefined}
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleAirport(airport.iata)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              toggleAirport(airport.iata);
                            }
                          }}
                        >
                          <title>{airportLabel}</title>
                          <circle
                            className={styles.airportHit}
                            cx={airport.x}
                            cy={airport.y}
                            r={hitRadius}
                          />
                          <circle
                            className={styles.airportDot}
                            cx={airport.x}
                            cy={airport.y}
                            data-airport-iata={airport.iata}
                            r={visibleRadius}
                            strokeWidth={0.45 / zoom}
                          />
                          {showLabel ? (
                            <text
                              aria-hidden="true"
                              className={styles.airportLabel}
                              fontSize={3.6 / zoom}
                              strokeWidth={0.75 / zoom}
                              x={airport.x + 2.2 / zoom}
                              y={airport.y + 1.1 / zoom}
                            >
                              {airport.iata}
                            </text>
                          ) : null}
                        </g>
                      );
                    })}
                  </g>
                </>
              )}
            </MapViewport>
          </div>
          <figcaption className={styles.mapCaption}>
            <span>
              {mapData.routes.length} unique {mapData.routes.length === 1 ? 'route' : 'routes'} · Click any route or airport to filter flights
            </span>
            <span>{mapData.airports.length} {mapData.airports.length === 1 ? 'airport' : 'airports'}</span>
          </figcaption>
        </figure>
      ) : null}

      <FlightWrapped
        wrapped={wrapped}
        selectedYear={selectedYear}
        onSelectAirport={(iata) => toggleAirport(iata)}
        onSelectRoute={(originIata, destIata) => toggleRoute(flightRouteKey(originIata, destIata))}
      />

      <section className={styles.listSection} aria-labelledby="flight-log-heading">
        <div className={styles.listHeading}>
          <div className={styles.listTitleGroup}>
            <h2 id="flight-log-heading">
              {selectedRoute
                ? `${selectedRoute.originIata} ↔ ${selectedRoute.destIata}`
                : selectedAirport
                  ? selectedAirport.iata
                  : 'Flight log'}
            </h2>
            {selectedRoute ? (
              <p className={styles.routeSubtitle} data-selected-route={selectedRoute.key}>
                {selectedRoute.originCity} ↔ {selectedRoute.destCity}
              </p>
            ) : selectedAirport ? (
              <p className={styles.routeSubtitle} data-selected-airport={selectedAirport.iata}>
                {selectedAirport.city} · {selectedAirport.name}
              </p>
            ) : null}
          </div>
          <div className={styles.listActions}>
            {allFlights.some(flight => flight.date.startsWith('2026-')) && (
              <a className={styles.clearFilter} href="/travel/flights/2026">2026 flight passport</a>
            )}
            {hasSelection ? (
              <button
                type="button"
                className={styles.clearFilter}
                onClick={() => setFilter(null)}
              >
                Show all flights
              </button>
            ) : null}
            <span className={styles.listCount}>
              {hasSelection
                ? `${visibleFlights.length} of ${sorted.length}`
                : sorted.length}
            </span>
          </div>
        </div>
        <ul aria-label="Flight log" className={styles.flightList}>
          {visibleFlights.map((flight) => {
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
