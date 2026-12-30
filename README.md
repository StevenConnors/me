# yujitanaka.com

Personal site, publishing system, and multiplayer table apps for Yuji Tanaka ([yujitanaka.com](https://yujitanaka.com)). Built with Next.js 15 App Router, React 19, TypeScript, MongoDB, Cloudinary, and NextAuth.

## Site preview

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/home.webp" alt="Home page index with selected photographs and published travel stories" />
      <br />
      <sub><strong>Home (<code>/</code>)</strong>: Selected photographs and published travel stories on the Held Places paper layout.</sub>
    </td>
    <td width="50%">
      <img src="docs/images/photos.webp" alt="Photos gallery page with curated albums and photography" />
      <br />
      <sub><strong>Photos (<code>/photos</code>)</strong>: Curated albums, masonry gallery, video posters, and cursor pagination.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/travel.webp" alt="Interactive Travel atlas showing visited countries, US states, Japanese prefectures, and flights" />
      <br />
      <sub><strong>Travel (<code>/travel</code>)</strong>: Zoomable SVG atlas of visited countries, US states, Japanese prefectures, and flight logs.</sub>
    </td>
    <td width="50%">
      <img src="docs/images/glass.webp" alt="Glassblowing log grouped by month" />
      <br />
      <sub><strong>Glass (<code>/glass</code>)</strong>: Monthly glassblowing log paired with an interactive tumbler walkthrough.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/arts.webp" alt="Arts gallery grouped by artist with museum provenance records" />
      <br />
      <sub><strong>Arts (<code>/arts</code>)</strong>: Museum and gallery works grouped by artist with provenance records.</sub>
    </td>
    <td width="50%">
      <img src="docs/images/poker.webp" alt="Nakano Poker multiplayer table lobby" />
      <br />
      <sub><strong>Nakano Poker (<code>/poker</code>)</strong>: Private multiplayer table for up to six friends with cash games and tournaments.</sub>
    </td>
  </tr>
</table>

## What lives in this repo

### Public pages

- **Home (`/`)**: Editorial index combining selected photographs with published travel narratives.
- **Stories (`/stories/[slug]`)**: Multi-chapter travel narratives authored in a restricted Tiptap rich-text format with image carousels and video playback.
- **Photos (`/photos`, `/photos/themes`)**: Masonry photography gallery with curated albums, themes, deep-linked lightbox views, and immutable cursor pagination.
- **Travel (`/travel`, `/travel/flights/2026`)**: Interactive SVG atlas tracking countries, US states, and Japanese prefectures, plus great-circle flight logs and a downloadable 2026 flight passport PNG.
- **Glass (`/glass`)**: Running monthly log of glassblowing work with an interactive step-by-step tumbler walkthrough.
- **Arts (`/arts`, `/arts/[slug]`)**: Works encountered in museums and galleries, grouped by artist and backed by an evidence review queue.

### Unlisted shared apps

These routes send `noindex` metadata and are shared directly with friends.

- **Nakano Poker (`/poker`)**: Multiplayer table for up to six seats supporting Texas Hold'em, Omaha, Pineapple, and bomb pots, with cash games, WSOP-style tournament blind levels, tappable chip betting, voice actions, hand history replay, table chat reactions, and opt-in WebRTC audio.
- **House Craps (`/craps`, `/craps/[roomId]`)**: Multiplayer craps rooms with live updates, voice bets, and automatic payouts.
- **Trip expenses (`/trips/[tripId]`)**: Shared group expense ledgers and settlement calculations.
- **Friend bets (`/bets/[groupId]`)**: Shared group bet boards.

### Protected admin studio (`/admin/*`)

Authenticated via NextAuth GitHub OAuth and restricted to a single numeric `ADMIN_GITHUB_ID`.

- `/admin/journeys`: Draft, preview, and publish multi-chapter stories with autosave and compare-and-swap versioning.
- `/admin/photos`: Drag-and-drop WYSIWYG layout and album editor for `/photos`.
- `/admin/media`: Shared media library with signed Cloudinary uploads, chunked video uploads, collections, and AI metadata enrichment.
- `/admin/arts`: Museum photo uploader and identification review queue for `/arts`.
- `/admin/travel`: Visited-place editor for countries, US states, and Japanese prefectures.
- `/admin/trips` and `/admin/bets`: Admin management for shared trip ledgers and bet groups.
- `/admin/analytics`: Traffic dashboard backed by Vercel Web Analytics and local photo-open counters.

## System architecture

```mermaid
flowchart TB
  subgraph Clients["Clients and ingest"]
    Public["Public visitors\n/, /stories, /photos, /travel, /glass, /arts"]
    Shared["Shared apps\n/poker, /craps, /trips, /bets"]
    Author["Author browser\n/admin/*"]
    External["macOS Apple Photos sync\niOS Send to Arts shortcut"]
  end

  subgraph App["Next.js 15 App Router (Vercel)"]
    RSC["Server Components\nPUBLIC_CACHE_TAGS"]
    API["Route handlers (/api/*)\nZod validation"]
    Auth["Auth guards\nNextAuth GitHub OAuth + import token"]
    Domain["Domain services (lib/*)\njourneys, photos, media, arts,\ntravel, flights, glass, poker, craps, trips, bets"]
  end

  subgraph Services["Data and external services"]
    Mongo[("MongoDB 7\n18 collections")]
    Cloud["Cloudinary\nSigned uploads, video chunks, CDN"]
    Analytics["Vercel Web Analytics API"]
    OpenAI["OpenAI Vision\nOptional media enrichment"]
  end

  Public --> RSC
  Shared --> API
  Author --> Auth
  External --> Auth
  Auth --> API
  RSC --> Domain
  API --> Domain
  Domain --> Mongo
  Domain --> Cloud
  Domain --> Analytics
  Domain --> OpenAI
```

## Publishing and media pipeline

```mermaid
flowchart LR
  subgraph Ingest["1. Media ingest"]
    BrowserUp["Browser signed upload\nJPEG, PNG, WebP, HEIC,\nMP4, MOV, WebM"]
    AppleSync["macOS Apple Photos sync\nnpm run photos:apple-sync"]
    Shortcut["iOS Shortcut / web uploader\nArts museum inbox"]
    Backfill["Cloudinary import scripts\nDry-run by default"]
  end

  subgraph Library["2. Media library"]
    Assets[("media_assets\nEXIF/GPS stripped on upload")]
    Enrich[("media_enrichments\nOptional OpenAI Vision tags")]
  end

  subgraph Authoring["3. Draft authoring"]
    Draft["Admin editors\n/admin/journeys, /admin/photos,\n/admin/arts, /admin/travel\nCompare-and-swap versioning"]
  end

  subgraph Publish["4. Explicit publish"]
    Revalidate["Persist published snapshot\nrevalidateTag(PUBLIC_CACHE_TAGS)"]
    Live["Public routes\n/, /stories, /photos, /glass, /arts, /travel"]
  end

  BrowserUp --> Assets
  AppleSync --> Assets
  Shortcut --> Assets
  Backfill --> Assets
  Assets -.-> Enrich
  Assets --> Draft
  Draft --> Revalidate
  Revalidate --> Live
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `app/` | Next.js App Router pages, `app/admin/(protected)/**` author studio, and `app/api/**` route handlers |
| `components/` | React UI components grouped by domain (`held-places`, `photos`, `travel`, `arts`, `craps`, `trips`, `bets`, `admin`) |
| `lib/` | Domain repositories, Zod schemas, Cloudinary/E2E media providers, cache helpers, and game engines (`poker`, `craps`) |
| `content/` | Static JSON datasets (travel map geometry, flight history) and legacy MDX stories |
| `scripts/` | Dry-run-by-default media maintenance, Apple Photos sync, flight sync, perf checks, and production smoke scripts |
| `tests/` | Vitest unit and integration tests |
| `e2e/` | Playwright browser specs and disposable MongoDB Docker Compose file (`e2e/mongodb.compose.yml`) |
| `docs/` | Operational guides, failure-case specifications (`docs/<feature>-failure-cases.md`), and README images |

## MongoDB collections

| Domain | Collections |
| --- | --- |
| Stories | `journeys`, `journey_revisions` |
| Media library | `media_assets`, `upload_sessions`, `media_collections`, `media_enrichments`, `apple_photos_imports` |
| Photos | `photos_pages`, `photo_open_daily` |
| Arts | `art_photos`, `artists`, `artworks` |
| Travel | `travel` |
| Shared group tools | `trips`, `trip_expenses`, `bet_groups`, `bets` |
| Multiplayer tables | `poker_rooms`, `craps_rooms` |

## Local development

### Prerequisites

- Node.js 22
- MongoDB 7 (local instance, Atlas URI, or Docker via `npm run e2e:db:up`)

### Setup

```bash
cp .env.local.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

To run the app locally without external credentials (using the in-repo E2E media provider and disposable MongoDB on port 27018), see [docs/e2e-authoring.md](docs/e2e-authoring.md).

### Environment variables

All variables except `NEXT_PUBLIC_*` are server-only.

| Variable | Required for | Notes |
| --- | --- | --- |
| `MONGODB_URI` | All database reads and writes | MongoDB connection string |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_CLOUD_NAME` | Media URLs and uploads | Cloudinary cloud name |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Signed uploads and media scripts | Server-only Cloudinary API credentials |
| `CLOUDINARY_EDITOR_UPLOAD_FOLDER` | Admin uploads | Defaults to `journey-editor` |
| `CLOUDINARY_EDITOR_MAX_VIDEO_BYTES` | Video uploads | Defaults to `262144000` (250 MiB) |
| `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | `/admin/*` sign-in | NextAuth GitHub OAuth credentials |
| `ADMIN_GITHUB_ID` | `/admin/*` authorization | Immutable numeric GitHub user ID for the single author |
| `PHOTOS_IMPORT_TOKEN` | Apple Photos sync and iOS Arts Shortcut | Bearer token for external ingest endpoints |
| `VERCEL_ANALYTICS_TOKEN`, `VERCEL_ANALYTICS_PROJECT_ID`, `VERCEL_ANALYTICS_TEAM_ID` | `/admin/analytics` | Optional server-only Vercel Web Analytics API credentials |
| `MEDIA_ENRICHMENT_MODE`, `OPENAI_API_KEY`, `MEDIA_ENRICHMENT_OPENAI_MODEL` | AI media enrichment | Set `MEDIA_ENRICHMENT_MODE=openai` to enable vision tagging |
| `NEXT_PUBLIC_SITE_URL` | Canonical URLs | Falls back to `VERCEL_PROJECT_PRODUCTION_URL` in production |

## Testing, CI, and deployment

### Verification commands

```bash
npm run typecheck
npm run lint
npm test
MONGODB_URI=mongodb://127.0.0.1:27018/journey_editor_e2e npm run build
```

Browser E2E suite against disposable MongoDB:

```bash
npm run e2e:db:up
npm run test:e2e
npm run e2e:db:down
```

`E2E_TEST_MODE` and `/api/e2e/*` stay inert when `NODE_ENV === "production"`.

### CI and production checks

- **CI (`.github/workflows/ci.yml`)**: Runs typecheck, lint, Vitest, production build, `npm audit --omit=dev --audit-level=critical`, Playwright E2E specs against MongoDB 7, and a main-vs-PR UX performance comparison across `/`, `/photos`, and `/travel`.
- **Post-deploy smoke (`.github/workflows/post-deploy-smoke.yml`)**: Runs `scripts/smoke/production.mjs` against each production Vercel deployment and records a `production/smoke` commit status.
- **Deployment**: Hosted on Vercel (`vercel.json` disables automatic preview deploys on `devin/**` branches).

## Media maintenance and operational scripts

All media and migration scripts load credentials from `.env.local` and run as dry runs unless `--apply` is passed. Never point scripts at a non-disposable database without reading the dry-run report first.

### Cloudinary deduplication, import, and audit

Run deduplication before importing so the gallery receives one record per exact original image:

```bash
npm run media:dedupe
npm run media:dedupe -- --apply
npm run media:import-photos
npm run media:import-photos -- --apply
```

- `media:dedupe` matches Cloudinary's original-file `etag` (byte-for-byte duplicates) and never deletes assets already registered in `media_assets`.
- `media:import-photos` creates missing `media_assets` records without modifying the published `/photos` page. Imported items leave capture date blank until confirmed in `/admin/media`, then added to the draft in `/admin/photos` and published.
- `npm run media:audit` prints a read-only report of dates, duplicates, and unmatched records.

### Photos page backfill

The Photos page document supports up to 500 media items. To append missing eligible legacy media into the draft without altering `/photos` until published:

```bash
npm run photos:migrate -- --backfill-draft
npm run photos:migrate -- --backfill-draft --apply
```

### Editor uploads and journey videos

- The private Photos editor (`/admin/photos`) accepts JPEG, PNG, WebP, HEIC/HEIF, MP4, MOV, and WebM. Videos have a 250 MiB default limit (`CLOUDINARY_EDITOR_MAX_VIDEO_BYTES`), render as generated poster images in the gallery, and load playback only when opened.
- The Media library (`/admin/media`) uploads large MP4, MOV, and WebM files in signed chunks and includes an **Import Cloudinary videos** action to register existing Cloudinary videos into `media_assets` without publishing them. Journey covers remain photographs.

### Additional guides

- [E2E authoring guide](docs/e2e-authoring.md)
- [Apple Photos macOS sync](docs/apple-photos-sync.md)
- [Media enrichment](docs/media-enrichment.md)
- [Media provenance audit](docs/media-audit.md)
- [Arts iOS Shortcut setup](docs/arts-ios-shortcut.md)
- [Travel map sources](docs/travel-map-sources.md)
