import type { Metadata } from 'next';

import { HeldPlacesFooter, HeldPlacesHeader } from '@/components/held-places/HeldPlaces';
import { TravelOverview } from '@/components/travel/TravelOverview';
import styles from '@/components/held-places/held-places.module.css';
import { cachedPublicRead, PUBLIC_CACHE_TAGS } from '@/lib/cache/public-data';
import { loadFlights } from '@/lib/flights/load';
import type { Flight } from '@/lib/flights/schema';
import { JourneyRepository } from '@/lib/journeys/repository';
import { EMPTY_TRAVEL_SELECTIONS } from '@/lib/travel/catalog';
import { journeyLinksByCountry, type TravelJourneyLinks } from '@/lib/travel/journey-links';
import { getTravel } from '@/lib/travel/repository';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Travel',
  description: 'An atlas of countries, US states, Japanese prefectures visited, and flight history.',
};

export default async function TravelPage() {
  let selections = EMPTY_TRAVEL_SELECTIONS;
  let updatedAt: string | null = null;
  let failed = false;
  let journeyLinks: TravelJourneyLinks = {};
  let flights: Flight[] = [];
  let flightsFailed = false;
  const [travelResult, journeysResult, flightsResult] = await Promise.allSettled([
    cachedPublicRead(['public-travel-record'], [PUBLIC_CACHE_TAGS.travel], () => getTravel()),
    cachedPublicRead(
      ['public-travel-journey-links'],
      [PUBLIC_CACHE_TAGS.travel, PUBLIC_CACHE_TAGS.journeys],
      async () => journeyLinksByCountry(await (await JourneyRepository.connect()).listPublishedSummaries({ limit: 100 })),
    ),
    cachedPublicRead(['public-travel-flights'], [PUBLIC_CACHE_TAGS.travel], () => loadFlights()),
  ]);
  if (travelResult.status === 'fulfilled') {
    selections = travelResult.value.selections;
    updatedAt = travelResult.value.updatedAt;
  } else {
    console.error('Unable to render visited travel locations', travelResult.reason);
    failed = true;
  }
  if (journeysResult.status === 'fulfilled') {
    journeyLinks = journeysResult.value;
  } else {
    console.error('Unable to link visited places to journeys', journeysResult.reason);
  }
  if (flightsResult.status === 'fulfilled') {
    flights = flightsResult.value;
  } else {
    console.error('Unable to render flight history', flightsResult.reason);
    flightsFailed = true;
  }

  return (
    <main className={styles.paper}>
      <HeldPlacesHeader current="travel" />
      <TravelOverview
        failed={failed}
        flights={flights}
        flightsFailed={flightsFailed}
        journeyLinks={journeyLinks}
        selections={selections}
        updatedAt={updatedAt}
      />
      <HeldPlacesFooter />
    </main>
  );
}
