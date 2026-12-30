# Media upload GPS failures

- An image upload authorization lacks the `fl_force_strip` incoming transformation, so Cloudinary stores the original with its Exif GPS and anyone can fetch it by dropping the delivery transformation from a public URL.
- A server-side image upload (`uploadBuffer`) stores the original with its metadata.
- A video authorization gains an image-only transformation.
- Stripping GPS on upload drops the country fallback that enrichment reads from photo GPS.
- Finalization accepts an out-of-range or malformed `captureLocation`.

Vitest covers the signed parameters, the client reading GPS before upload, and the Apple Photos export payload. `e2e/media-upload-gps.spec.ts` covers the authorization parameters and the country enrichment from `captureLocation` with real persistence. No public UI or layout changes.

Follow-up cases:
- The enrichment backfill erases a country saved from `captureLocation` because Cloudinary no longer returns GPS.
- A PNG (`eXIf`) or WebP (`EXIF`) photo with GPS loses its country because the client reader only finds JPEG and HEIC Exif.
- A failed Cloudinary metadata lookup during finalization drops the country from `captureLocation`, and backfill cannot recover it from the stripped image.
- A failed Cloudinary metadata lookup during the OpenAI backfill erases the saved country.
