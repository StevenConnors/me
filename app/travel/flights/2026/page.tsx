import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';

import { HeldPlacesHeader } from '@/components/held-places/HeldPlaces';
import site from '@/components/held-places/held-places.module.css';
import { FlightWrapped } from '@/components/travel/FlightWrapped';
import { CopyLink } from './CopyLink';
import { loadPassport } from './passport';
import styles from './passport.module.css';

const title = "Yuji’s 2026 flight passport";
const image = '/travel/flights/2026/passport.png';

export const metadata: Metadata = {
  title,
  description: 'A map of Yuji Tanaka’s flights in 2026.',
  openGraph: { title, images: [{ url: image, width: 1080, height: 1350, alt: title }] },
  twitter: { card: 'summary_large_image', title, images: [image] },
};

export default async function FlightPassport() {
  const passport = await loadPassport();
  if (!passport) notFound();

  const regions = new Intl.DisplayNames(['en'], { type: 'region' });
  const countries = passport.countries.map(code =>
    /^[a-z]{2}$/i.test(code) ? regions.of(code) ?? code : code,
  );

  return (
    <main className={site.paper}>
      <HeldPlacesHeader current="travel" />
      <div className={styles.passport}>
        <h1 className={site.visuallyHidden}>{title}</h1>
        <Image className={styles.card} src={image}
          alt={`${title}. ${passport.description}. ${countries.join(', ')}.`}
          width={1080} height={1350} priority unoptimized />
        <div className={styles.actions}>
          <a href={image} download="yuji-2026-flight-passport.png">Download PNG</a>
          <CopyLink />
        </div>
        <ul className={site.visuallyHidden} aria-label="Mapped routes">
          {passport.map.routes.map(route => (
            <li key={route.key}>
              {route.originCity} ({route.originIata}) and {route.destCity} ({route.destIata})
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.wrappedSection}>
        <FlightWrapped wrapped={passport.wrapped} selectedYear="2026" />
      </div>
    </main>
  );
}
