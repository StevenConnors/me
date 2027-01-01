'use client';

import { useState } from 'react';

import { formatDuration } from '@/lib/flights/stats';
import type {
  CompassDestination,
  FlightExtremeSummary,
  FlightWrappedStats,
  MainAirportCompass,
} from '@/lib/flights/wrapped';
import styles from './FlightWrapped.module.css';

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

function formatShortDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (!year || !month || !day) return isoDate;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatDelta(delta: number, unit: string, previousYear: string): string {
  if (delta === 0) return `Same as ${previousYear}`;
  const abs = NUMBER_FORMAT.format(Math.abs(delta));
  const suffix = unit ? ` ${unit}` : '';
  return `${abs}${suffix} ${delta > 0 ? 'more' : 'fewer'} than ${previousYear}`;
}

function FlightWrappedBadge() {
  return (
    <span className={styles.appBadge} aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M21.2 3.7c-1.2-1.2-3.1-.7-4.1.3l-5.2 5.2L5.5 6.7a1.2 1.2 0 0 0-1.6.5 1.2 1.2 0 0 0 .4 1.6l5.1 3.5-4.2 4.2-2.4-.8a1.1 1.1 0 0 0-1.3.5 1.1 1.1 0 0 0 .3 1.4l3 2 2 3a1.1 1.1 0 0 0 1.4.3 1.1 1.1 0 0 0 .5-1.3l-.8-2.4 4.2-4.2 3.5 5.1a1.2 1.2 0 0 0 1.6.4 1.2 1.2 0 0 0 .5-1.6l-2.5-6.4 5.2-5.2c1-1 1.5-2.9.3-4.1Z" />
      </svg>
    </span>
  );
}

function distanceToCompassRadius(distanceKm: number): number {
  const minR = 26;
  const maxR = 88;
  const clamped = Math.max(150, Math.min(16_000, distanceKm));
  const t = (Math.log10(clamped) - Math.log10(150)) / (Math.log10(16_000) - Math.log10(150));
  return Number((minR + t * (maxR - minR)).toFixed(2));
}

function polarPoint(cx: number, cy: number, radius: number, bearingDeg: number): { x: number; y: number } {
  const rad = ((bearingDeg - 90) * Math.PI) / 180;
  return {
    x: Number((cx + radius * Math.cos(rad)).toFixed(2)),
    y: Number((cy + radius * Math.sin(rad)).toFixed(2)),
  };
}

function wedgePath(cx: number, cy: number, innerR: number, outerR: number, bearingDeg: number, halfAngleDeg: number): string {
  const p1 = polarPoint(cx, cy, innerR, bearingDeg - halfAngleDeg);
  const p2 = polarPoint(cx, cy, outerR, bearingDeg - halfAngleDeg);
  const p3 = polarPoint(cx, cy, outerR, bearingDeg + halfAngleDeg);
  const p4 = polarPoint(cx, cy, innerR, bearingDeg + halfAngleDeg);
  return `M${p1.x.toFixed(2)} ${p1.y.toFixed(2)} L${p2.x.toFixed(2)} ${p2.y.toFixed(2)} A${outerR.toFixed(2)} ${outerR.toFixed(2)} 0 0 1 ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} L${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`;
}

function MainAirportCompassSvg({
  compass,
  onSelectRoute,
}: {
  compass: MainAirportCompass;
  onSelectRoute?: (originIata: string, destIata: string) => void;
}) {
  const cx = 130;
  const cy = 130;
  const rings = [
    { km: 500, label: '500 km' },
    { km: 2_000, label: '2,000 km' },
    { km: 10_000, label: '10,000 km' },
  ];

  return (
    <svg
      aria-label={`Compass rose of routes from ${compass.airport.iata}`}
      className={styles.compassSvg}
      role="img"
      viewBox="0 0 260 260"
    >
      <circle className={styles.compassOuterRing} cx={cx} cy={cy} r={104} />
      {rings.map((ring) => {
        const r = distanceToCompassRadius(ring.km);
        return (
          <g key={ring.km}>
            <circle className={styles.compassRing} cx={cx} cy={cy} r={r} />
            <text className={styles.compassRingLabel} x={cx} y={cy + r + 8}>
              {ring.label}
            </text>
          </g>
        );
      })}

      {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => {
        const inner = polarPoint(cx, cy, 100, deg);
        const outer = polarPoint(cx, cy, 104, deg);
        return (
          <line
            key={deg}
            className={styles.compassTick}
            x1={inner.x}
            y1={inner.y}
            x2={outer.x}
            y2={outer.y}
          />
        );
      })}

      {[
        { label: 'N', deg: 0 },
        { label: 'E', deg: 90 },
        { label: 'S', deg: 180 },
        { label: 'W', deg: 270 },
      ].map((cardinal) => {
        const pos = polarPoint(cx, cy, 115, cardinal.deg);
        return (
          <text
            key={cardinal.label}
            className={styles.compassCardinal}
            dominantBaseline="central"
            textAnchor="middle"
            x={pos.x}
            y={pos.y}
          >
            {cardinal.label}
          </text>
        );
      })}

      {compass.destinations.map((dest: CompassDestination) => {
        const outerR = distanceToCompassRadius(dest.distanceKm);
        const halfAngle = Math.min(7, Math.max(3, 2.5 + dest.count * 0.45));
        const labelPos = polarPoint(cx, cy, Math.min(97, outerR + 8), dest.bearingDeg);
        const isRight = dest.bearingDeg > 15 && dest.bearingDeg < 165;
        const isLeft = dest.bearingDeg > 195 && dest.bearingDeg < 345;
        const textAnchor = isRight ? 'start' : isLeft ? 'end' : 'middle';
        const wedgeLabel = `${compass.airport.iata} ↔ ${dest.iata} (${dest.city}): ${dest.count} ${dest.count === 1 ? 'flight' : 'flights'}, ${NUMBER_FORMAT.format(dest.distanceKm)} km`;
        return (
          <g
            key={dest.iata}
            aria-label={onSelectRoute ? `Filter flights on ${wedgeLabel}` : undefined}
            className={onSelectRoute ? styles.compassWedgeInteractive : undefined}
            role={onSelectRoute ? 'button' : undefined}
            tabIndex={onSelectRoute ? 0 : undefined}
            onClick={onSelectRoute ? () => onSelectRoute(compass.airport.iata, dest.iata) : undefined}
            onKeyDown={
              onSelectRoute
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectRoute(compass.airport.iata, dest.iata);
                    }
                  }
                : undefined
            }
          >
            <title>{wedgeLabel}</title>
            <path
              className={styles.compassWedge}
              d={wedgePath(cx, cy, 17, outerR, dest.bearingDeg, halfAngle)}
            />
            <text
              className={styles.compassDestLabel}
              dominantBaseline="central"
              textAnchor={textAnchor}
              x={labelPos.x}
              y={labelPos.y}
            >
              {`${dest.iata} ${dest.count}`}
            </text>
          </g>
        );
      })}

      <circle className={styles.compassHub} cx={cx} cy={cy} r={16} />
      <text
        className={styles.compassHubLabel}
        dominantBaseline="central"
        textAnchor="middle"
        x={cx}
        y={cy}
      >
        {compass.airport.iata}
      </text>
    </svg>
  );
}

function FlightExtremeRow({
  label,
  flight,
  metric,
}: {
  label: string;
  flight: FlightExtremeSummary;
  metric: string;
}) {
  return (
    <div className={styles.extremeRow}>
      <div className={styles.extremeMeta}>
        <span className={styles.extremeLabel}>{label}</span>
        <span className={styles.extremeRoute}>
          {flight.originCity} → {flight.destCity}
        </span>
        <span className={styles.extremeSub}>
          {flight.originIata}–{flight.destIata} · {flight.flightNumber} · {formatShortDate(flight.date)}
        </span>
      </div>
      <strong className={styles.extremeMetric}>{metric}</strong>
    </div>
  );
}

export function FlightWrapped({
  wrapped,
  selectedYear,
  onSelectAirport,
  onSelectRoute,
}: {
  wrapped: FlightWrappedStats;
  selectedYear: string | null;
  onSelectAirport?: (iata: string) => void;
  onSelectRoute?: (originIata: string, destIata: string) => void;
}) {
  const [cadenceMode, setCadenceMode] = useState<'month' | 'weekday'>('month');
  const [airlineMetric, setAirlineMetric] = useState<'flights' | 'distance'>('flights');

  if (wrapped.totalFlights === 0) return null;

  const cadenceData = cadenceMode === 'month' ? wrapped.byMonth : wrapped.byWeekday;
  const maxCadenceCount = Math.max(1, ...cadenceData.map((d) => d.count));
  const cadenceMidpoint = Math.round(maxCadenceCount / 2);
  const hasCadenceMidpoint = maxCadenceCount > 1 && cadenceMidpoint > 0 && cadenceMidpoint < maxCadenceCount;
  const cadenceMidpointTop = ((maxCadenceCount - cadenceMidpoint) / maxCadenceCount) * 100;

  const rankedAirlines = airlineMetric === 'flights' ? wrapped.topAirlinesByFlights : wrapped.topAirlinesByDistance;
  const maxAirlineValue = Math.max(
    1,
    ...rankedAirlines.map((a) => (airlineMetric === 'flights' ? a.flights : a.distanceKm)),
  );
  const maxAirportFlights = Math.max(1, ...wrapped.topAirports.map((a) => a.flights));

  const headingTitle = selectedYear ? `${selectedYear} Wrapped` : 'Flight Insights';

  return (
    <section className={styles.wrapped} aria-labelledby="flight-wrapped-heading" data-flight-wrapped>
      <div className={styles.sectionHeader}>
        <h2 id="flight-wrapped-heading">{headingTitle}</h2>
        <span className={styles.sectionScope}>
          {selectedYear ? `${NUMBER_FORMAT.format(wrapped.totalFlights)} flights in ${selectedYear}` : 'All-time breakdown'}
        </span>
      </div>

      <div className={styles.grid}>
        {/* 1. Flights breakdown + Monthly / Weekday cadence */}
        <article className={styles.card} data-wrapped-card="cadence">
          <div className={styles.cardTop}>
            <div className={styles.cardHeading}>
              <p className={styles.cardKicker}>Flights</p>
              <p className={styles.cardHero}>{NUMBER_FORMAT.format(wrapped.totalFlights)}</p>
              {wrapped.yoyDelta ? (
                <p className={styles.yoyDelta}>
                  {formatDelta(wrapped.yoyDelta.flightsDelta, '', wrapped.yoyDelta.previousYear)}
                </p>
              ) : null}
            </div>
            <FlightWrappedBadge />
          </div>
          <dl className={styles.splitStats}>
            <div>
              <dt>Domestic</dt>
              <dd data-wrapped-stat="domestic">{NUMBER_FORMAT.format(wrapped.domesticFlights)}</dd>
            </div>
            <div>
              <dt>International</dt>
              <dd data-wrapped-stat="international">{NUMBER_FORMAT.format(wrapped.internationalFlights)}</dd>
            </div>
            <div>
              <dt>Long haul</dt>
              <dd data-wrapped-stat="long-haul">{NUMBER_FORMAT.format(wrapped.longHaulFlights)}</dd>
            </div>
          </dl>

          <div className={styles.toggleRow}>
            <span className={styles.toggleLabel}>Flights per</span>
            <div className={styles.segmented} role="group" aria-label="Flights chart cadence">
              <button
                type="button"
                aria-pressed={cadenceMode === 'month'}
                className={styles.segButton}
                onClick={() => setCadenceMode('month')}
              >
                Month
              </button>
              <button
                type="button"
                aria-pressed={cadenceMode === 'weekday'}
                className={styles.segButton}
                onClick={() => setCadenceMode('weekday')}
              >
                Weekday
              </button>
            </div>
          </div>

          <div className={styles.chartPlot}>
            <div className={styles.chartScale} aria-hidden="true">
              <span>{maxCadenceCount}</span>
              {hasCadenceMidpoint ? <span>{cadenceMidpoint}</span> : null}
              <span>0</span>
            </div>
            <div
              className={styles.barChart}
              data-cadence-mode={cadenceMode}
              role="list"
              aria-label={`Flights per ${cadenceMode}`}
            >
              <div className={styles.chartGridlines} aria-hidden="true">
                <span />
                {hasCadenceMidpoint ? (
                  <span className={styles.chartGridlineMidpoint} style={{ top: `${cadenceMidpointTop}%` }} />
                ) : null}
                <span />
              </div>
              {cadenceData.map((bucket) => {
                const pct = bucket.count > 0 ? Math.max(6, Math.round((bucket.count / maxCadenceCount) * 100)) : 0;
                return (
                  <div
                    key={bucket.label}
                    className={styles.barCol}
                    role="listitem"
                    aria-label={`${bucket.label}: ${bucket.count} ${bucket.count === 1 ? 'flight' : 'flights'}`}
                  >
                    <div className={styles.barTrack}>
                      {bucket.count > 0 ? (
                        <span className={styles.barValue} style={{ bottom: `calc(${pct}% + 4px)` }}>
                          {bucket.count}
                        </span>
                      ) : null}
                      <div
                        className={styles.barFill}
                        style={{ height: `${pct}%` }}
                        title={`${bucket.label}: ${bucket.count}`}
                      />
                    </div>
                    <span className={styles.barLabel}>{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </article>

        {/* 2. Flight Distance + Cosmic scale + Longest vs Shortest */}
        <article className={styles.card} data-wrapped-card="distance">
          <div className={styles.cardTop}>
            <div className={styles.cardHeading}>
              <p className={styles.cardKicker}>Flight Distance</p>
              <p className={styles.cardHero}>
                {NUMBER_FORMAT.format(wrapped.totalDistanceKm)}
                <span className={styles.cardUnit}> km</span>
              </p>
              <p className={styles.cardSub}>
                {NUMBER_FORMAT.format(wrapped.totalDistanceMi)} mi · Avg. {NUMBER_FORMAT.format(wrapped.averageDistanceKm)} km
              </p>
              {wrapped.yoyDelta ? (
                <p className={styles.yoyDelta}>
                  {formatDelta(wrapped.yoyDelta.distanceKmDelta, 'km', wrapped.yoyDelta.previousYear)}
                </p>
              ) : null}
            </div>
            <FlightWrappedBadge />
          </div>

          <div className={styles.cosmicList}>
            <div className={styles.cosmicRow}>
              <div className={styles.cosmicBar}>
                <div
                  className={styles.cosmicFill}
                  style={{ width: `${Math.min(100, Math.max(8, wrapped.earthLaps * 15))}%` }}
                />
                <span className={styles.cosmicText}>
                  <strong>{wrapped.earthLaps.toFixed(1)}x</strong> Around Earth
                </span>
              </div>
            </div>
            <div className={styles.cosmicRow}>
              <div className={styles.cosmicBar}>
                <div
                  className={styles.cosmicFill}
                  style={{ width: `${Math.min(100, Math.max(6, wrapped.moonTrips * 100))}%` }}
                />
                <span className={styles.cosmicText}>
                  <strong>{wrapped.moonTrips.toFixed(2)}x</strong> To the Moon
                </span>
              </div>
            </div>
            <div className={styles.cosmicRow}>
              <div className={styles.cosmicBar}>
                <div
                  className={styles.cosmicFill}
                  style={{ width: `${Math.min(100, Math.max(4, wrapped.sunLaps * 100))}%` }}
                />
                <span className={styles.cosmicText}>
                  <strong>{wrapped.sunLaps.toFixed(2)}x</strong> Around the Sun
                </span>
              </div>
            </div>
          </div>

          {wrapped.longestToShortestRatio != null && wrapped.shortestByDistance && wrapped.longestByDistance ? (
            <div className={styles.extremesSection}>
              <p className={styles.ratioLine}>
                Longest flight was <strong>{wrapped.longestToShortestRatio}x</strong> your shortest
              </p>
              <FlightExtremeRow
                label="Longest"
                flight={wrapped.longestByDistance}
                metric={`${NUMBER_FORMAT.format(wrapped.longestByDistance.distanceKm)} km`}
              />
              <FlightExtremeRow
                label="Shortest"
                flight={wrapped.shortestByDistance}
                metric={`${NUMBER_FORMAT.format(wrapped.shortestByDistance.distanceKm)} km`}
              />
            </div>
          ) : null}
        </article>

        {/* 3. Flight Time */}
        <article className={styles.card} data-wrapped-card="time">
          <div className={styles.cardTop}>
            <div className={styles.cardHeading}>
              <p className={styles.cardKicker}>Flight Time</p>
              <p className={styles.cardHero}>{formatDuration(wrapped.totalDurationMinutes)}</p>
              <p className={styles.cardSub}>
                Avg. flight time {formatDuration(wrapped.averageDurationMinutes)}
                {wrapped.timedFlightsCount < wrapped.totalFlights
                  ? ` · ${NUMBER_FORMAT.format(wrapped.timedFlightsCount)} of ${NUMBER_FORMAT.format(wrapped.totalFlights)} flights timed`
                  : ''}
              </p>
            </div>
            <FlightWrappedBadge />
          </div>

          <dl className={styles.timeGrid}>
            <div>
              <dt>Days</dt>
              <dd>{wrapped.daysInAir}</dd>
            </div>
            <div>
              <dt>Weeks</dt>
              <dd>{wrapped.weeksInAir}</dd>
            </div>
            <div>
              <dt>Months</dt>
              <dd>{wrapped.monthsInAir}</dd>
            </div>
            <div>
              <dt>Years</dt>
              <dd>{wrapped.yearsInAir}</dd>
            </div>
          </dl>

          {wrapped.longestByDuration && wrapped.shortestByDuration ? (
            <div className={styles.extremesSection}>
              <FlightExtremeRow
                label="Longest"
                flight={wrapped.longestByDuration}
                metric={formatDuration(wrapped.longestByDuration.durationMinutes ?? 0)}
              />
              <FlightExtremeRow
                label="Shortest"
                flight={wrapped.shortestByDuration}
                metric={formatDuration(wrapped.shortestByDuration.durationMinutes ?? 0)}
              />
            </div>
          ) : null}
        </article>

        {/* 4. Main Airport Compass Rose */}
        {wrapped.mainAirport ? (
          <article className={styles.card} data-wrapped-card="compass">
            <div className={styles.cardTop}>
              <div className={styles.cardHeading}>
                <p className={styles.cardKicker}>Your Main Airport</p>
                <p className={styles.cardHero} data-main-airport={wrapped.mainAirport.airport.iata}>
                  {wrapped.mainAirport.airport.iata}
                </p>
                <p className={styles.cardSub}>
                  {wrapped.mainAirport.airport.city} · {NUMBER_FORMAT.format(wrapped.mainAirport.totalFlights)} flights started or ended here
                </p>
              </div>
              <FlightWrappedBadge />
            </div>

            <div className={styles.compassWrap}>
              <MainAirportCompassSvg
                compass={wrapped.mainAirport}
                onSelectRoute={onSelectRoute}
              />
            </div>

            {wrapped.mainAirport.topDestinations.length > 0 ? (
              <div className={styles.hubDestinations}>
                {wrapped.mainAirport.topDestinations.map((dest) => {
                  const content = (
                    <>
                      <span className={styles.hubDestCount}>
                        {dest.count} {dest.count === 1 ? 'flight' : 'flights'}
                      </span>
                      <strong className={styles.hubDestIata}>{dest.iata}</strong>
                      <span className={styles.hubDestCity}>{dest.city}</span>
                    </>
                  );
                  return onSelectRoute ? (
                    <button
                      key={dest.iata}
                      type="button"
                      className={styles.hubDestButton}
                      onClick={() => onSelectRoute(wrapped.mainAirport!.airport.iata, dest.iata)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div key={dest.iata} className={styles.hubDestCard}>
                      {content}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </article>
        ) : null}

        {/* 5. Top Airlines */}
        <article className={styles.card} data-wrapped-card="airlines">
          <div className={styles.cardTop}>
            <div className={styles.cardHeading}>
              <p className={styles.cardKicker}>Top Airlines</p>
              <p className={styles.cardHero}>
                {NUMBER_FORMAT.format(wrapped.uniqueAirlines)}
                <span className={styles.cardUnit}> total airlines</span>
              </p>
              {wrapped.yoyDelta ? (
                <p className={styles.yoyDelta}>
                  {formatDelta(wrapped.yoyDelta.airlinesDelta, '', wrapped.yoyDelta.previousYear)}
                </p>
              ) : null}
            </div>
            <FlightWrappedBadge />
          </div>
          <div className={styles.rankToggle}>
            <div className={styles.segmented} role="group" aria-label="Rank airlines by">
              <button
                type="button"
                aria-pressed={airlineMetric === 'flights'}
                className={styles.segButton}
                onClick={() => setAirlineMetric('flights')}
              >
                Flights
              </button>
              <button
                type="button"
                aria-pressed={airlineMetric === 'distance'}
                className={styles.segButton}
                onClick={() => setAirlineMetric('distance')}
              >
                Distance
              </button>
            </div>
          </div>

          <ol className={styles.rankList} data-airline-metric={airlineMetric}>
            {rankedAirlines.map((airline) => {
              const value = airlineMetric === 'flights' ? airline.flights : airline.distanceKm;
              const pct = Math.max(8, Math.round((value / maxAirlineValue) * 100));
              return (
                <li key={airline.iata} className={styles.rankRow}>
                  <span className={styles.rankCode} title={airline.name}>
                    {airline.iata}
                  </span>
                  <span className={styles.rankName}>{airline.name}</span>
                  <div className={styles.rankBarTrack}>
                    <div className={styles.rankBarFill} style={{ width: `${pct}%` }} />
                  </div>
                  <span className={styles.rankValue}>
                    {airlineMetric === 'flights'
                      ? NUMBER_FORMAT.format(airline.flights)
                      : `${NUMBER_FORMAT.format(airline.distanceKm)} km`}
                  </span>
                </li>
              );
            })}
          </ol>
        </article>

        {/* 6. Top Visited Airports */}
        <article className={styles.card} data-wrapped-card="airports">
          <div className={styles.cardTop}>
            <div className={styles.cardHeading}>
              <p className={styles.cardKicker}>Top Visited Airports</p>
              <p className={styles.cardHero}>
                {NUMBER_FORMAT.format(wrapped.uniqueAirports)}
                <span className={styles.cardUnit}> total airports</span>
              </p>
              {wrapped.yoyDelta ? (
                <p className={styles.yoyDelta}>
                  {formatDelta(wrapped.yoyDelta.airportsDelta, '', wrapped.yoyDelta.previousYear)}
                </p>
              ) : null}
            </div>
            <FlightWrappedBadge />
          </div>

          <ol className={styles.rankList}>
            {wrapped.topAirports.map((airport) => {
              const pct = Math.max(8, Math.round((airport.flights / maxAirportFlights) * 100));
              const content = (
                <>
                  <span className={styles.rankCode}>{airport.iata}</span>
                  <span className={styles.rankName}>{airport.city}</span>
                  <div className={styles.rankBarTrack}>
                    <div className={styles.rankBarFill} style={{ width: `${pct}%` }} />
                  </div>
                  <span className={styles.rankValue}>{NUMBER_FORMAT.format(airport.flights)}</span>
                </>
              );
              return (
                <li key={airport.iata}>
                  {onSelectAirport ? (
                    <button
                      type="button"
                      className={styles.rankRowButton}
                      onClick={() => onSelectAirport(airport.iata)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className={styles.rankRow}>{content}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </article>
      </div>
    </section>
  );
}
