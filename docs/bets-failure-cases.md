# Friend bets failure cases

The author creates a bet group in `/admin/bets`. Each group gets an unguessable share link, `/bets/<id>`, where anyone holding it can start a bet, take a side, and settle it without signing in. People type their name; there are no accounts. Stakes are in dollars and pay at even money: only the matched part of each side's stakes changes hands.

## Bets and wagers
- A bet saves with no question, a blank side label, or two sides with the same label.
- A stake of 0, a negative stake, more than two decimals (`$1.005`) or a non-number is accepted or silently rounded.
- Floating-point maths makes `$0.10 + $0.20` style totals drift; stakes must be stored as integer cents.
- A wager is saved with a blank name.
- Someone joins a bet that is already settled.
- Removing a wager on a settled bet changes who pays whom after the fact.
- A bet grows without limit (wagers per bet and bets per group are capped).

## Settling and payouts
- The payout splits do not add up: what losers pay differs from what winners receive by a cent.
- The side with more money in loses more than the other side put in (the unmatched part must stay with its owner).
- A bet with nobody on one side, or a push, still produces payments.
- Someone on both sides of a bet is told to pay themselves.
- The same person typed with different capitals or spaces (`ken`, `Ken `) shows as two people in the payouts.
- More payments are suggested than needed, or a $0 payment is listed.
- Settling twice from two tabs overwrites the first result, or a tab that has not seen a new wager settles without it (settle and reopen carry the bet version and get a 409 when stale).
- The optional reason is required, or a reason longer than 280 characters is accepted.
- A settled bet cannot be reopened when it was settled by mistake.

## Data and share links
- A group id is short, sequential or derived from its name, so other groups' links can be guessed.
- A malformed or unknown group link renders an empty board or a 500 instead of a 404, on the page and on every bets API.
- Someone with one group's link changes or deletes a bet in another group by swapping the bet id.
- A stale tab deletes a bet after someone else changed it (deletes carry the version).
- Invalid JSON or unknown fields in an API body are accepted or crash with a 500.
- Creating groups works without the author session.
- The admin group list misses a group or shows a stale bet count.
- The share page is indexed by search engines (it must send `noindex`), leaks its URL in `Referer`, or is linked from site navigation.
- Names, questions and reasons render as HTML instead of text.

## Layout and runtime
- The name has to be typed again for every bet (it is remembered in the browser).
- At 390 px the bet cards, side columns or payouts force horizontal scrolling; long names or questions overflow.
- Runtime or console errors on the admin page or the share page.
- A bet, wager or settlement is missing after reload.
- Perf: the bets code adds JavaScript to other public routes (only `/bets/<id>` may load the bet board).
