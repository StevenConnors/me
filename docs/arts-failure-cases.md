# Arts failure cases

## Import and draft API

- An upload without an import token or author session must return 401 and must not write media or art-photo records.
- Unsupported image types and images larger than 4 MB must be rejected before they reach the media provider.
- Re-uploading identical bytes with an available media asset must return the original photo and media IDs without creating a second inbox row.
- E2E uploads must render their uploaded image bytes at the original image dimensions in local review pages.
- Upload metadata must be retained for the author/import API while original GPS coordinates remain private from public responses.
- ISO 8601 upload timestamps with timezone offsets must be accepted, and `captureDate` must retain the local date in the submitted timestamp.
- Uploads without `takenAt` must omit `captureDate` and remain readable through the inbox.
- Optional ArtPhoto, artist, and artwork fields must be omitted from MongoDB documents rather than stored as null.
- The inbox must mark pending photos with missing media ignored and keep filling the requested limit from newer photos.
- A checksum match with a missing media asset must retain its art-photo ID and metadata when re-uploaded, and a failed upload must leave it unchanged.
- The inbox must return pending photos only and must honor its bounded limit.
- Drafts must reject media IDs that do not belong to an art-photo record.
- A missing artist reference must return 400 before writing artists, artworks, or photo statuses.
- An artwork slug already owned by another client key must return 409 before writing artists, artworks, or photo statuses.
- Reposting the same client key must not create or overwrite a draft.
- Re-importing an existing artist slug must not overwrite any stored artist fields; author edits use the author PATCH endpoint.
- Media deletion must be blocked whenever any artwork references the asset, while an art photo without an artwork reference remains deletable.
- Bulk deletion planning must mark artwork-referenced media as protected before the Photos editor removes it from a draft.
- Marked processed and ignored photos must no longer appear in the pending inbox.

## Web uploader

- An uploaded JPEG must contain no GPS, while the photo's capture time and coordinates are stored as private metadata.
- A photo without a date and time zone, or without a location, must say so and still upload; neither may be filled in from the file's modified time.
- HEIC metadata must be read from the original file before conversion.
- A failed photo must show the server's message and HTTP status, must not stop the rest of the batch, and must be retryable alone.
- Retrying after a lost response must resend identical bytes, so the server returns the existing photo.
- New, duplicate and failed photos must be counted separately, from the HTTP status.
- A file the browser cannot decode must fail with a reason and send no request.
- The import token must never reach browser code.
- The uploader must not cause horizontal overflow at 390 px.

## Evidence and author review

- Author artwork and artist endpoints reject requests without an author session.
- Editing artwork fields persists without replacing its evidence record.
- Saving artwork details must preserve exhibition fields that the form does not edit, including start and end dates.
- Publishing must reject an artwork whose primary media asset is missing, not ready, or not an image, without changing its status.
- Saving either the artwork or artist form must preserve unsaved values in the other form.
- Review cards sharing an artist must sync clean artist fields from updates without submitting stale fields from another card.
- Editing an artist marks it author-owned so later Devin imports cannot overwrite it.
- Publishing an unverified artwork is rejected by the API as well as disabled in the review queue.
- Missing or non-ready photo assets must not prevent an artwork from appearing in the review queue.
- If the primary photo asset is unavailable, the review card must render without an artwork photo.
- Review actions must appear after evidence and before a collapsed "Edit details" disclosure.
- Unverified cards must show why publishing is disabled and render any evidence notes.
- Exactly one artwork photo must have the primary role.
- Label evidence must include both a label photo and verbatim label text.
- Visual-match evidence must include a reference image URL.
- All evidence source URLs must use HTTPS.
- Exhibition URLs must use HTTPS.
- An unverified artwork must be rejected by the server when a publish status is requested.
- The author queue must show user photos beside label or reference evidence and must save, publish, and reject drafts.
- Drafts, published works, and rejected works must be filterable in the author queue.
- A list response for a previously selected filter that arrives late must not replace the selected filter's cards, show its error, or end its loading state.
- Switching filters must not leave the previous filter's cards under the newly selected tab while it loads.
- A save that finishes after the author switches filters must refresh the selected filter, not the one the save started on.
- Author changes to artist and artwork fields must persist without changing agent-owned evidence.

## Waiting and skipped photos

- Uploaded photos that have not been identified must appear in a waiting list with an accurate count, and must survive a reload.
- The list must update when an upload finishes and when the author returns to the page after running identification.
- The page must not say it is safe to leave while photos are still uploading.
- A photo used in a draft must leave the waiting list; a photo identification ignored must move to a separate skipped list.
- A failed load must show an error, never an empty waiting list.
- The list must not expose coordinates, and only the author may read it.
- Photos whose media asset is missing must be left out without changing their stored status.
- The lists must not overflow horizontally at a 390 px viewport.

## Public gallery

- Only published, verified artworks may appear publicly, grouped by artist sort name.
- Public cards and detail pages must show the stored art information and source links without exposing GPS coordinates.
- Exhibition links must match source-link styling on public detail pages.
- Publishing a verified draft must make its artwork visible on the public index and detail page.
- Empty and unavailable states must not imply that art records exist when none were loaded.
- Artwork titles, notes, artist names, and source titles must render as text rather than markup.
- Public and admin pages must remain usable without horizontal overflow at a 390 px viewport.
- Public navigation must link to Arts, while admin navigation must link to the review queue.
- The review and public pages must not produce browser runtime or console errors.
- The public index and detail routes must not regress mobile LCP, layout stability, or downloaded JavaScript beyond the repository performance budgets.
