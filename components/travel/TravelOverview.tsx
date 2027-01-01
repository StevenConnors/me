'use client';

import Link from 'next/link';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { TRAVEL_PLACES, TRAVEL_REGION_LABELS, type TravelRegion, type TravelSelections } from '@/lib/travel/catalog';
import { FlightHistory } from '@/components/travel/FlightHistory';
import { TravelMap } from '@/components/travel/TravelMap';
import type { Flight } from '@/lib/flights/schema';
import { computeFlightStats, formatDuration } from '@/lib/flights/stats';
import { filterFlightsByYear, getFlightYears } from '@/lib/flights/wrapped';
import type { TravelJourneyLinks } from '@/lib/travel/journey-links';
import styles from './travel-overview.module.css';

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

type TravelTab = TravelRegion | 'flights';

const REGIONS: TravelRegion[] = ['countries', 'usStates', 'japanPrefectures'];
const TABS: TravelTab[] = [...REGIONS, 'flights'];
const TAB_LABELS: Record<TravelTab, string> = {
  ...TRAVEL_REGION_LABELS,
  flights: 'Flights',
};
const LIMITS: Record<TravelRegion, number> = { countries: 249, usStates: 50, japanPrefectures: 47 };

function isTravelRegion(tab: TravelTab): tab is TravelRegion {
  return tab !== 'flights';
}

export function TravelOverview({
  selections,
  updatedAt,
  failed = false,
  journeyLinks = {},
  flights = [],
  flightsFailed = false,
}: {
  selections: TravelSelections;
  journeyLinks?: TravelJourneyLinks;
  updatedAt: string | null;
  failed?: boolean;
  flights?: Flight[];
  flightsFailed?: boolean;
}) {
  const [activeTab, setActiveTab] = useState<TravelTab>('countries');
  const [selectedFlightYear, setSelectedFlightYear] = useState<string | null>(null);
  const visited = useMemo(() => Object.fromEntries(REGIONS.map((region) => {
    const known = new Set(TRAVEL_PLACES[region].map((place) => place.code));
    const selected = new Set(selections[region]);
    return [region, TRAVEL_PLACES[region].filter((place) => known.has(place.code) && selected.has(place.code))];
  })) as Record<TravelRegion, typeof TRAVEL_PLACES[TravelRegion]>, [selections]);
  const activeRegion = isTravelRegion(activeTab) ? activeTab : null;
  const activeCount = activeRegion ? visited[activeRegion].length : 0;
  const flightYears = useMemo(() => getFlightYears(flights), [flights]);
  const scopedFlights = useMemo(
    () => filterFlightsByYear(flights, selectedFlightYear),
    [flights, selectedFlightYear],
  );
  const flightStats = useMemo(() => computeFlightStats(scopedFlights), [scopedFlights]);
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: TravelTab) => {
    const currentIndex = TABS.indexOf(current);
    const nextIndex = event.key === 'ArrowRight' ? (currentIndex + 1) % TABS.length
      : event.key === 'ArrowLeft' ? (currentIndex + TABS.length - 1) % TABS.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = TABS[nextIndex];
    setActiveTab(next);
    document.getElementById(`travel-tab-${next}`)?.focus();
  };

  return (
    <article className={styles.page}>
      <header className={styles.intro}>
        <p className={styles.kicker}>A personal atlas</p>
        <h1>Travel</h1>
        <p className={styles.description}>Places I’ve had the chance to visit.</p>
      </header>
      {activeRegion ? (
        failed ? (
          <p className={styles.notice} role="status">Visited places are temporarily unavailable. Please try again later.</p>
        ) : activeCount === 0 ? (
          <p className={styles.notice} role="status">No places visited yet.</p>
        ) : null
      ) : null}
      {activeRegion && !failed ? (
        <section className={styles.summary} aria-label="Visited place totals">
          <p className={styles.total}><strong data-travel-count>{activeCount}</strong><span>{TRAVEL_REGION_LABELS[activeRegion]} visited</span></p>
          <div className={styles.breakdown}>{REGIONS.map((region) => <p key={region}><span>{TRAVEL_REGION_LABELS[region]}</span><strong>{visited[region].length}<small> / {LIMITS[region]}</small></strong></p>)}</div>
        </section>
      ) : null}
      {activeTab === 'flights' && !flightsFailed ? (
        <section className={styles.summary} aria-label="Flight statistics">
          <p className={styles.total}>
            <strong data-flight-stat="total-flights">{NUMBER_FORMAT.format(flightStats.totalFlights)}</strong>
            <span>
              {flightStats.totalFlights === 1 ? 'Flight logged' : 'Flights logged'}
              {selectedFlightYear ? ` in ${selectedFlightYear}` : ''}
            </span>
          </p>
          <div className={styles.breakdown}>
            <p>
              <span>Distance</span>
              <strong data-flight-stat="distance">
                {NUMBER_FORMAT.format(flightStats.totalDistanceKm)} km
                <small> {NUMBER_FORMAT.format(flightStats.totalDistanceMi)} mi</small>
              </strong>
            </p>
            <p>
              <span>Time in air</span>
              <strong data-flight-stat="duration">{formatDuration(flightStats.totalDurationMinutes)}</strong>
            </p>
            <p>
              <span>Airports</span>
              <strong data-flight-stat="airports">{NUMBER_FORMAT.format(flightStats.uniqueAirports)}</strong>
            </p>
            <p>
              <span>Airlines</span>
              <strong data-flight-stat="airlines">{NUMBER_FORMAT.format(flightStats.uniqueAirlines)}</strong>
            </p>
          </div>
        </section>
      ) : null}
      {!failed || !flightsFailed ? (
        <div className={styles.tabs} role="tablist" aria-label="Travel view">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`travel-tab-${tab}`}
              aria-label={TAB_LABELS[tab]}
              aria-selected={activeTab === tab}
              aria-controls="travel-map-panel"
              tabIndex={activeTab === tab ? 0 : -1}
              className={styles.tab}
              onKeyDown={(event) => handleTabKeyDown(event, tab)}
              onClick={() => setActiveTab(tab)}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </div>
      ) : null}
      {activeRegion && !failed ? (
        <>
          <section className={styles.mapSection} role="tabpanel" id="travel-map-panel" aria-labelledby={`travel-tab-${activeRegion}`}>
            <div className={styles.map}><TravelMap key={activeRegion} region={activeRegion} selected={visited[activeRegion].map((place) => place.code)} /></div>
          </section>
          <section className={styles.visited} aria-labelledby="visited-places-heading">
            <div className={styles.visitedHeading}><h2 id="visited-places-heading">Visited places</h2><span>{visited[activeRegion].length}</span></div>
            <ul aria-label="Visited places" className={styles.placeList}>
              {visited[activeRegion].map((place) => {
                const journeys = activeRegion === 'countries' ? journeyLinks[place.code] : undefined;
                return <li key={place.code}><span className={styles.placeName}>{place.name}{journeys?.length ? <span className={styles.placeJourneys}>{journeys.map((journey) => <Link href={`/stories/${journey.slug}`} key={journey.slug}>{journey.title}</Link>)}</span> : null}</span><span aria-hidden="true">{place.code}</span></li>;
              })}
              {visited[activeRegion].length === 0 ? <li className={styles.listEmpty}>No places visited yet.</li> : null}
            </ul>
            {updatedAt ? <p className={styles.updated}>Updated {new Date(updatedAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</p> : null}
          </section>
        </>
      ) : null}
      {activeTab === 'flights' ? (
        <section role="tabpanel" id="travel-map-panel" aria-labelledby="travel-tab-flights">
          {flightsFailed ? (
            <p className={styles.notice} role="status">Flight history is temporarily unavailable. Please try again later.</p>
          ) : (
            <FlightHistory
              flights={scopedFlights}
              allFlights={flights}
              years={flightYears}
              selectedYear={selectedFlightYear}
              onSelectYear={setSelectedFlightYear}
            />
          )}
        </section>
      ) : null}
    </article>
  );
}
