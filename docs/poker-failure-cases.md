# Poker

- Folding to a Hold’em bluff skips the 7–2 or 6–9 bounty. Folding to an Omaha hand pays it or reveals cards.
- Omaha pays for two unused cards, for a board the player lost, or twice for the same pair on two winning boards.

- Tournament blinds double or decrease after a deploy. The timer changes a live hand, skips a level or counts down past the last level.
- A long hand spans two level changes and the next deal charges more than the preview showed.
- Odd big blinds create half chips or an incorrect Omaha pot limit. The lobby, table or history displays the wrong stakes.

- A private voice log records before opt-in, sends transcripts with bets, omits recognition failures, or retains text after the player stops logging.
- Speech ends without a matching transcript and the log gives no indication that the browser heard anything.

- One temporary speech error turns voice bets off. Retries duplicate a move, replay an old turn, or keep requesting microphone access after denial.
- An installed English speech pack goes unused. A blocked capability check prevents voice betting, or a local recognition error silently sends audio elsewhere.

- Chip taps sound the same as buttons or fire twice. Disabled controls play a sound, mute resets on reload, or a missing audio device blocks a bet.
- Turning sound back on leaves the next turn silent until another button is pressed.

- A tournament creator cannot select the game at registration, or an invite describes a fixed tournament as dealer’s choice.
- A rotating dealer switches games through the UI or API. A timer or bot resets Omaha or Pineapple discard timing to Hold’em. Existing tournaments lose the last game, or cash dealers lose their choice.
- The game selector overflows a compact phone, hides the submit button, raises browser errors or slows the lobby.

- Someone other than the first live player in showdown order can peel a river. A stale tap settles twice, interrupts the run vote or reveals a later hand.
- A turn shove skips the peel. A missing player or bot stalls the hand. The river, payouts or private cards reach a seat before the peel or timeout.
- On a phone the face-down card cannot be tapped or dragged, one board is skipped, or waiting seats lose the equity display.

- The player who raised to 50 goes offline before the call. Their seat loses the amount everyone still has to match.

- A player leaves and the other seats silently move. Rapid exits lose names, a reload repeats an old exit, or a visitor sees departure history.
- A temporary disconnect looks like a departure, stays invisible, or fails to clear when polling resumes. The notice covers actions or overflows at 360 or 390 px.

- After an all-in, the turn or river lands without a face-down pause. Both runouts flip at once, a winner or payout appears early, or polling replays the reveal.
- Ordinary betting, an already dealt flop and reduced-motion settings get the same animation as a new all-in card.

- Tapping a chip immediately submits a bet, starts above the chosen denomination, drops a tap, or shows the wrong stack after accounting for posted blinds.
- Undo, minimum and half-pot sizing fail to restore the desired total. The picker exceeds the stack or pot limit, accepts an under-raise, or loses its value when chat updates.
- Live or queued chips overflow on a phone, hide cards or shift the controls beyond reach.

- A heart or laugh disappears on reload, duplicates on a retry, or overwrites another player's reaction. Switching or removing a reaction increments unread counts or resets a bet.
- An unseated visitor can react or read reactions, or a response exposes seat credentials. Reaction controls overflow on a phone.
- Leaving and rejoining creates a second vote because the old seat's reaction survives.

- An empty invite still works after the last human leaves, with or without bots. Leaving closes the room on a remaining player, or a stale leave deletes a newer table.
- Bot actions or unseated polls renew an abandoned room. A connected player cannot renew their seat, or a disconnected player can revive a room past the reconnect window.
- A seated player loses the room during a background voice call or less than five minutes after their final poll.

- History loses older hands on a reload or a seat leaving, or includes actions from an unfinished hand.
- Raises, calls, checks, folds, forced bets, automatic actions, discards or payouts are missing or under the wrong street. A retry duplicates a move.
- A visitor or a replacement player can read hidden cards. History reveals a discard, misses a voluntary show, or displays a private pre-action.
- At 390 px the history list breaks the layout, obscures betting controls or resets the current raise amount.
- History fails to load in Safari versions without AbortSignal.any, even on retry.

- A queued check calls a bet, a queued call or raise pays a changed price, or Check/Fold fails to check for free and fold facing a bet.
- A queued move disappears on reload, is visible to another seat, invalidates the current player's turn, fires twice or survives cancellation, a street change or the hand ending.
- A waiting player cannot choose an exact amount, controls overflow at 390 px, or a folded, all-in, away or discarding seat can preselect bets.

- The dealer cannot choose Pineapple discard timing, the default skips its pre-bet discard or the after-flop game allows a discard before betting closes.
- A folded seat blocks the discard round, a blind all-in skips it, the board changes on discard or a discarded card appears in showdown. A second run loses the shared flop.
- On a phone the dealer's timing options push the deal button off screen, or flop action starts before every remaining player has two cards.
- After a heads-up Pineapple shove, passing through flop discards exposes the losing caller before the bettor.

- A spoken fold, call or raise fails to place the same bet as a tap. “Raise fifty” adds fifty to the current price or gets rounded to a different legal amount.
- Conversation, interim transcripts, repeated results, a free check facing a bet or a result from a previous turn sends a move.
- The microphone listens without opt-in, during another seat’s turn or after disabling commands. Denied permissions prevent manual betting, or the controls overflow on a phone.

- Show requests expose a card during play, after an exact tie, or when the same seat votes twice. Late joiners, bots or self-votes change the result.
- Concurrent votes overwrite each other, target the wrong seat, or carry over to a later hand. A partial reveal leaks the second card early.
- The request buttons cover the next deal or clip at phone widths. The final vote fails to show the full hand to everyone.

- A raise over the blind, a call or a fourth bet triggers the burst. A real third bet fails to show “3bet” at every seat, repeats on polling, obscures controls, or animates despite reduced motion.

- Voice captures a microphone before opt-in, keeps it open on exit or makes betting depend on microphone permission.
- An unseated visitor receives voice signaling, another seat receives a private offer, or a stale tab disconnects the new call.
- Two seated phones connect without receiving audio, mute transmits sound, or a disconnect leaves a stale peer. Voice controls clip at 360 px.
- A third player's failed connection interrupts a healthy pair, or a late relay candidate never reaches its peer.

- A chat message interrupts a pending bet, restarts the turn clock, disappears on a simultaneous call, or posts twice after a retry.
- A spectator loses chat access after busting. An unseated visitor can read or send messages, or a player can impersonate another seat.
- Opening chat hides opponent stacks, the pot, community cards, or betting controls, erases a draft, or overflows on a phone.
- A player shows cards after a three-way hand and the compact chat layout or a spectator label hides their ranks.
- A short blind caps preflop Omaha raises below a full pot or inflates the pot after the flop.
- Losing the connection leaves betting active or hides the countdown behind the reconnect notice. Rejoining loses the seat or repeats a bet.
- Returning from another app exposes the previous turn before a fresh table read. A delayed response from before the switch enables stale actions.
- A phone clock several minutes ahead hides the turn countdown, cuts the reveal window short or shows the wrong blind level.
- A full table clips a card, wraps a chip count across the action tray or hides the call button.
- A losing caller's cards appear before they choose to show, or a winning caller or the first player to show stays hidden.
- The Nakano entrance sign gets cropped away on a narrow phone.

- An all-in exposes cards before betting closes, skips win percentages, or leaks folded cards through the odds.
- Running twice duplicates a future card, loses a shared flop, or splits the same chips twice. A timeout blocks settlement.
- Blinds change mid-hand, antes or bounties use the wrong level, or a late arrival or rebuy adds chips after tournament play starts.
- A busted player loses the live view, sees private cards, takes the button or gets dealt back into a tournament.
- The host leaves before a tournament starts and a bot holds the button forever, blocking the first hand.

- Showing one card exposes the second, or the next dealer can rush through the reveal window.
- A 7-2 or 6-9 winner misses a 5 BB or 3 BB payment, receives it twice for two boards, or makes a short stack negative.

- A shared URL grants the sender's seat, exposes private cards, a discard or the deck, or a reload loses the seat.
- A guest deals out of turn, two simultaneous actions both take effect, or a stale action affects a later hand.
- Players lose chips to a short all-in, a tie, or the second board. Omaha plays the board, Pineapple skips the discard, or bomb pots post blinds.
- Players see the wrong stack or dealer after payout. A stalled player or bot blocks the next hand.
- A cash player loses the rebuy control when another seat leaves and the table returns to waiting.
- At 390 px a player cannot create or join with the keyboard, reach a betting control, or see both boards. The page overflows, shifts on load, or reports browser errors.
- An unchanged poll resends the full table, or a poll without a validator no longer gets a snapshot.
- A conditional poll misses a game, chat, reaction, private pre-action, presence, departure expiry, or viewer change.
- A conditional poll skips a due turn or heartbeat, or accepts a malformed validator.
