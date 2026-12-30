# Craps Multiplayer (`/craps`) Failure Cases

## Lobby, Rooms, and Seat Approval
- Creating a room from `/craps` fails to create a room code, seat the host, or navigate to `/craps/<roomId>`.
- A second browser session joining `/craps/<roomId>` with a nickname, seat choice, and buy-in is either blocked from requesting a seat or seated immediately without host approval.
- When the host approves a pending player, the friend's browser session does not update live via SSE to show their seated status and starting bankroll.
- Room state (players, bankrolls, bets, settings, point) is lost on page reload.

- A room stream starts another database read while the previous poll read is still pending, or stops polling after one failed read.
- A room stream that the client aborted or cancelled, or whose enqueue failed, keeps its room listener, poll timer or keepalive timer.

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

## Authentic Craps Felt & Landscape Mobile Mode
- On a mobile portrait viewport (`390x844`), seated players do not see a rotate-to-landscape prompt or cannot dismiss it to keep playing in portrait without horizontal overflow.
- On a mobile landscape viewport (`844x390`), the authentic casino craps board (wraparound Pass Line / Don't Pass Bar, Point 4/5/SIX/EIGHT/9/10, Come, Field, right-hand Center Props & Hardways, ATS bonuses) overflows horizontally or hides core betting/roll controls.
- Circular casino chip stacks with player colors and nickname tags do not appear in the correct authentic bet zones for all connected players.

## WebGL 3D Craps Table & Superstitious Dice Setting
- Opening the 3D dice-setting table fails to render the craps table canvas (or fails to fall back gracefully without `pageerror`/`console.error` when WebGL is unavailable).
- Swiping/rotating a die to reface it or swapping/reordering the left and right dice does not update the displayed dice orientation or preserve valid opposite-face die geometry (opposite faces must always sum to 7).
- Swiping upward on the 3D table does not capture speed, strength, and direction to control the dice trajectory, fails to flag an overpowered swipe as dice off the table (or a weak swipe as a short roll) without settling bets, or requires a primary "Throw Dice" button instead of swiping.
- The roll result and payout banner appear before the 3D dice animation has finished settling on the felt.
- Placing a bet on the felt or via the dealer bar waits on a full network roundtrip or locks the board before showing the player's chip and updated bankroll.

## Mobile, Runtime, and Performance
- At `390x844` (mobile portrait) or `844x390` (mobile landscape), `/craps` or `/craps/<roomId>` overflows horizontally (`document.documentElement.scrollWidth > window.innerWidth`) or hides the bet/dealer controls.
- Any uncaught `pageerror` or `console.error` occurs during room creation, multiplayer join, bet placement, 3D dice setting, or dice rolls.
- Navigating to `/craps` causes excessive layout shift or broken initial render.
