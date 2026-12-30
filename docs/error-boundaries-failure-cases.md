# Error boundary failure cases

- A route error shows no site fallback, shows the underlying exception, or leaves no way to retry or return home.
- At 390 px, the route fallback overflows or its controls cannot be reached with the keyboard.
- When the root layout fails, the global fallback shows no retry control or cannot render without the root layout.
- Either fallback fails to report its error to Sentry or calls the wrong retry callback.
- A browser test run sends events to Sentry even though test mode is on.
