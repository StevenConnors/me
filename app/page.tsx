import { HeldPlacesIndex, type HeldPlacesMediaContext } from '@/components/held-places/HeldPlaces';
import { cachedPublicRead, PUBLIC_CACHE_TAGS } from '@/lib/cache/public-data';
import {
  buildJourneyMediaPresentation,
  toJourneyPresentationRecord,
  type JourneyPresentationRecord,
} from '@/lib/journeys/media-presentation';
import { JourneyRepository } from '@/lib/journeys/repository';
import type { PublishedJourneySummary } from '@/lib/journeys/schemas';
import { getCloudinaryMediaProvider } from '@/lib/media/provider';
import { MediaRepository } from '@/lib/media/repository';
import { loadHomepagePhotos } from '@/lib/photos/gallery';
import type { PublicPhoto } from '@/lib/photos/presentation';
import { PhotosPageRepository } from '@/lib/photos/repository';

const legacyJourneys = [
  { slug: 'poc', title: 'Autumn in Tōhoku' },
  { slug: 'dfw-okc', title: 'Oklahoma! Oklahoma?', experiencedAt: { start: '2024-08-01', end: '2024-08-05' } },
  { slug: 'newpoc', title: 'Whisky with an e' },
];

export const dynamic = 'force-dynamic';

type CachedHomeJourneys = {
  journeys: PublishedJourneySummary[];
  visibleLegacyJourneys: typeof legacyJourneys;
  coverRecords: JourneyPresentationRecord[];
};

function loadCachedHomeJourneys(): Promise<CachedHomeJourneys> {
  return cachedPublicRead(
    ['public-home-journeys'],
    [PUBLIC_CACHE_TAGS.home, PUBLIC_CACHE_TAGS.journeys],
    async () => {
      const repository = await JourneyRepository.connect();
      const [journeys, legacyResolved] = await Promise.all([
        repository.listPublishedSummaries({ limit: 24 }),
        Promise.all(legacyJourneys.map(({ slug }) => repository.resolvePublicSlug(slug)))
          .catch((error) => {
            console.error('Unable to resolve legacy journey links', error);
            return null;
          }),
      ]);
      const visibleLegacyJourneys = legacyResolved
        ? legacyJourneys.filter((_, index) => !legacyResolved[index])
        : legacyJourneys;
      let coverRecords: JourneyPresentationRecord[] = [];
      if (journeys.length) {
        try {
          const mediaRepository = await MediaRepository.connect();
          const records = await mediaRepository.findByIds(journeys.map(({ cover }) => cover.mediaAssetId));
          coverRecords = records.map(toJourneyPresentationRecord);
        } catch (error) {
          console.error('Unable to load journey covers', error);
        }
      }
      return { journeys, visibleLegacyJourneys, coverRecords };
    },
  );
}

function loadCachedHomePhotos(): Promise<PublicPhoto[]> {
  return cachedPublicRead(
    ['public-home-photos'],
    [PUBLIC_CACHE_TAGS.home, PUBLIC_CACHE_TAGS.photos],
    async () => {
      const [mediaRepository, photosPageRepository] = await Promise.all([
        MediaRepository.connect(),
        PhotosPageRepository.connect(),
      ]);
      return loadHomepagePhotos(
        await photosPageRepository.get(),
        mediaRepository,
        getCloudinaryMediaProvider(),
      );
    },
  );
}

export default async function Home() {
  let journeys: PublishedJourneySummary[] = [];
  let photos: PublicPhoto[] = [];
  let covers: HeldPlacesMediaContext | undefined;
  let failed = false;
  let visibleLegacyJourneys = legacyJourneys;

  const [journeysResult, photosResult] = await Promise.allSettled([
    loadCachedHomeJourneys(),
    loadCachedHomePhotos(),
  ]);

  if (journeysResult.status === 'fulfilled') {
    journeys = journeysResult.value.journeys;
    visibleLegacyJourneys = journeysResult.value.visibleLegacyJourneys;
    if (journeysResult.value.coverRecords.length) {
      covers = buildJourneyMediaPresentation(journeysResult.value.coverRecords);
    }
  } else {
    failed = true;
    console.error('Unable to load the published journey index', journeysResult.reason);
  }

  if (photosResult.status === 'fulfilled') {
    photos = photosResult.value;
  } else {
    console.error('Unable to load home photo selection', photosResult.reason);
  }

  return <HeldPlacesIndex covers={covers} failed={failed} journeys={journeys} photos={photos} legacyJourneys={visibleLegacyJourneys} />;
}
