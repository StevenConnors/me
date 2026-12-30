# Poker Voice Test Sandbox

- Conversational bets like "alright I call", "okay I'll fold" or "make it 50" are rejected instead of mapping to the matching poker action.
- Spoken "all in" silently substitutes a pot-limit cap or partial call instead of asking for an exact total.
- Hedges, questions or ambiguous banter like "I might call", "should I call?", "do not fold" or "fold or call" trigger a bet instead of being ignored.
- Visiting `/poker/voice-test` eagerly downloads the Moonshine model or requests microphone access before the user taps Start, hurting LCP or prompting unexpectedly.
- Switching between Moonshine Tiny and Browser SpeechRecognition leaves the previous microphone stream active or fails to stop cleanly on unmount/Stop.
- Moonshine fails to load or microphone permission is denied and the page crashes, logs console errors, or hides the error message from the user.
- Transcripts from either engine omit the parsed bet outcome, engine label, or latency reading, or Clear fails to reset the log.
- Changing mock table limits (e.g. facing a bet vs. checked to you) does not update how phrases like "check" or "all in" are classified.
- At 390 px mobile width, controls overflow horizontally, clip buttons, or cause layout shifts on load.
