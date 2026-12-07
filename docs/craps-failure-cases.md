# Craps Multiplayer (`/craps`) Failure Cases

## Lobby, Rooms, and Seat Approval
- Creating a room from `/craps` fails to create a room code, seat the host, or navigate to `/craps/<roomId>`.
- A second browser session joining `/craps/<roomId>` with a nickname, seat choice, and buy-in is either blocked from requesting a seat or seated immediately without host approval.
- When the host approves a pending player, the friend's browser session does not update live via SSE to show their seated status and starting bankroll.
- Room state (players, bankrolls, bets, settings, point) is lost on page reload.

## Host Controls and Permissions
- A non-host player can approve pending players, kick players, or mutate table settings (`minBet`, bet toggles, shooter/house rotation mode) instead of being rejected with `403`.
- Disabling a bet category (such as Bonuses) does not hide/block bets in that category; a bet placed on a disabled category or below `minBet` is accepted instead of rejected.
- Switching between `rotating` and `designated` shooter/house modes fails to respect the setting on seven-out.

## AI Voice / Natural-Language Dealer and Table Bets
- Natural-language dealer commands (e.g. `"put 30 on 4"`, `"25 on pass line"`, `"10 hard 8"`, `"15 field"`, `"take down 4"`) fail to parse or place the corresponding bet.
- Placed bets do not deduct from the player's bankroll, or do not render color-coded chips with the player's nickname tag on the craps board for all connected players.

## Dice Roll, Payouts, and House Accounting
- Rolling dice does not broadcast the rolled dice values, callout, per-player payout breakdown, and updated bankrolls to every player in the room.
- Craps payout math is wrong (e.g. Place 4 pays 9:5 so $30 wins $54; Pass Line pays 1:1; Field pays 1:1 on 3/4/9/10/11, 2:1 on 2, 3:1 on 12; Hard 8 pays 9:1; seven-out clears losing line/place bets and rotates shooter in rotating mode).
- House net P&L does not mirror player wins and losses.

## Mobile, Runtime, and Performance
- At a 390x844 mobile viewport, `/craps` or `/craps/<roomId>` overflows horizontally (`document.documentElement.scrollWidth > window.innerWidth`) or hides the bet/dealer controls.
- Any uncaught `pageerror` or `console.error` occurs during room creation, multiplayer join, bet placement, or dice rolls.
- Navigating to `/craps` causes excessive layout shift or broken initial render.
