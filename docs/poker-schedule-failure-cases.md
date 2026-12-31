# Poker schedule failure cases

Before implementation, `/poker/schedule` and `/api/poker/schedule` must account for these observable failures:

- **Invalid date range accepted:** `endDate < startDate`, malformed ISO dates, or a span longer than 60 days must fail with HTTP 400 and never persist a schedule.
- **Invalid participant count accepted:** `expectedCount` below 2, above 16, or non-integer must fail with HTTP 400; the creation form must default to `5`.
- **Blank name or out-of-range dates persisted:** Whitespace-only participant names or `availableDates` outside `[startDate, endDate]` must fail with HTTP 400; duplicate dates in a submission must be deduplicated.
- **Duplicate name double-counts toward completion:** Re-submitting with an existing participant's name (case-insensitive) must update that participant's dates instead of adding a second entry and triggering completion early.
- **Concurrent submissions drop a response:** Two participants submitting simultaneously must both be persisted without overwriting each other.
- **Missing schedule crashes or invents state:** Requesting an unknown schedule ID returns HTTP 404 and renders an explicit not-found view with a link to create a new schedule.
- **Persistence lost on reload:** Reloading `/poker/schedule/<id>` or opening the link in a fresh browser context must show the exact persisted responses and completion state.
- **Premature or missing results reveal:** Before `expectedCount` unique participants respond, the page shows response progress (`N of X`) and does not declare everyone is in. Immediately when the last (X-th) participant submits, the page automatically reveals the best day options without a manual reload.
- **Zero full-overlap days handled poorly:** When all X participants respond and no single day works for everyone, the results view must state that clearly and surface the highest-attendance runner-up days with who is free and who cannot make it.
- **Injected markup in names:** User-supplied names and optional titles must render as plain text, never HTML.
- **Mobile overflow or inaccessible controls at 390 px:** At 390 px viewport width, neither the creation view nor the schedule/results view may overflow horizontally; calendar day toggles must expose accessible date labels and `aria-pressed` state.
- **Runtime errors or slow first paint:** Zero `pageerror` or console error messages during the full flow, and no unnecessary client JS dependencies added to the route.
