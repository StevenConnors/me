import { parseDealerCommand } from './nlp';
import {
  BET_LABELS,
  BET_TYPE_TO_CATEGORY,
  DEFAULT_ENABLED_BETS,
  PLAYER_COLORS,
  type Bet,
  type BetType,
  type CrapsRoom,
  type CreateRoomInput,
  type Player,
  type PlayerRollSummary,
  type RollRecord,
  type RoomAction,
} from './schemas';

export class CrapsRuleError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CrapsRuleError';
    this.status = status;
  }
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function secureRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function secureRandomInt(minInclusive: number, maxExclusive: number): number {
  const range = maxExclusive - minInclusive;
  const maxUnbiased = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    globalThis.crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= maxUnbiased);
  return minInclusive + (val % range);
}

export function generateRoomId(): string {
  const bytes = secureRandomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

function makeId(prefix: string): string {
  const bytes = secureRandomBytes(5);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${prefix}_${hex}`;
}

function appendLog(room: CrapsRoom, message: string): string[] {
  return [message, ...room.activityLog].slice(0, 40);
}

export function createInitialRoom(input: CreateRoomInput, roomId = generateRoomId()): CrapsRoom {
  const now = new Date().toISOString();
  const defaultBuyIn = input.defaultBuyIn ?? 500;
  const minBet = input.minBet ?? 10;
  const shooterMode = input.shooterMode ?? 'rotating';
  const houseMode = input.houseMode ?? 'bank';

  const hostPlayer: Player = {
    id: input.hostId,
    nickname: input.nickname.trim(),
    seat: 1,
    status: 'seated',
    bankroll: defaultBuyIn,
    totalBuyIn: defaultBuyIn,
    color: PLAYER_COLORS[0],
    isHost: true,
    joinedAt: now,
  };

  return {
    roomId,
    name: input.tableName?.trim() || `${hostPlayer.nickname}'s Craps Table`,
    hostId: hostPlayer.id,
    version: 1,
    phase: 'come_out',
    point: null,
    shooterId: hostPlayer.id,
    housePlayerId: houseMode === 'bank' ? null : hostPlayer.id,
    houseNet: 0,
    settings: {
      minBet,
      defaultBuyIn,
      shooterMode,
      houseMode,
      designatedShooterId: shooterMode === 'designated' ? hostPlayer.id : null,
      designatedHouseId: houseMode === 'designated' ? hostPlayer.id : null,
      enabledBets: {
        ...DEFAULT_ENABLED_BETS,
        ...(input.enabledBets ?? {}),
      },
    },
    players: [hostPlayer],
    bets: [],
    bonusProgress: {
      smallHit: [],
      tallHit: [],
    },
    lastRoll: null,
    rollHistory: [],
    activityLog: [`${hostPlayer.nickname} opened the table (min $${minBet}).`],
    createdAt: now,
    updatedAt: now,
  };
}

function getSeatedPlayers(room: CrapsRoom): Player[] {
  return room.players
    .filter((p) => p.status === 'seated')
    .sort((a, b) => a.seat - b.seat);
}

function getNextSeatedId(seated: Player[], currentId: string | null): string | null {
  if (seated.length === 0) return null;
  if (!currentId) return seated[0].id;
  const idx = seated.findIndex((p) => p.id === currentId);
  if (idx === -1) return seated[0].id;
  return seated[(idx + 1) % seated.length].id;
}

function assertHost(room: CrapsRoom, actorId: string): void {
  if (room.hostId !== actorId) {
    throw new CrapsRuleError('Only the table host can perform this action.', 403);
  }
}

function getSeatedActor(room: CrapsRoom, actorId: string): Player {
  const player = room.players.find((p) => p.id === actorId);
  if (!player || player.status !== 'seated') {
    throw new CrapsRuleError('You must be seated and approved by the host to bet.', 403);
  }
  return player;
}

function placeSingleBet(
  room: CrapsRoom,
  playerId: string,
  betType: BetType,
  amount: number,
): CrapsRoom {
  const player = getSeatedActor(room, playerId);
  const category = BET_TYPE_TO_CATEGORY[betType];

  if (!room.settings.enabledBets[category]) {
    throw new CrapsRuleError(`${BET_LABELS[betType]} is disabled by the host.`);
  }
  if (amount < room.settings.minBet) {
    throw new CrapsRuleError(
      `Minimum bet is $${room.settings.minBet} (tried $${amount}).`,
    );
  }
  if (amount > player.bankroll) {
    throw new CrapsRuleError(
      `Not enough chips ($${player.bankroll} available, tried $${amount}).`,
    );
  }
  if ((betType === 'pass' || betType === 'dont_pass') && room.phase !== 'come_out') {
    throw new CrapsRuleError(
      betType === 'pass'
        ? 'Pass Line bets are locked once a point is ON — add Pass Odds behind the line instead.'
        : "Don't Pass bets cannot be placed or increased once a point is ON — add Don't Pass Odds instead.",
    );
  }
  if ((betType === 'pass_odds' || betType === 'dont_pass_odds') && room.phase !== 'point') {
    throw new CrapsRuleError('Odds bets can only be placed once a point is ON.');
  }
  if (betType === 'pass_odds') {
    const passBet = room.bets.find((b) => b.playerId === playerId && b.type === 'pass');
    if (!passBet) {
      throw new CrapsRuleError('Place a Pass Line bet before adding Pass Odds.');
    }
    const existingOdds = room.bets
      .filter((b) => b.playerId === playerId && b.type === 'pass_odds')
      .reduce((sum, b) => sum + b.amount, 0);
    const maxMult =
      room.point === 6 || room.point === 8 ? 5 : room.point === 5 || room.point === 9 ? 4 : 3;
    const maxOdds = passBet.amount * maxMult;
    if (existingOdds + amount > maxOdds) {
      throw new CrapsRuleError(
        `Max Pass Odds on ${room.point} is ${maxMult}x your Pass Line ($${maxOdds} max).`,
      );
    }
  }
  if (betType === 'dont_pass_odds') {
    const dontBet = room.bets.find((b) => b.playerId === playerId && b.type === 'dont_pass');
    if (!dontBet) {
      throw new CrapsRuleError("Place a Don't Pass bet before adding Don't Pass Odds.");
    }
    const existingOdds = room.bets
      .filter((b) => b.playerId === playerId && b.type === 'dont_pass_odds')
      .reduce((sum, b) => sum + b.amount, 0);
    const maxOdds = dontBet.amount * 6;
    if (existingOdds + amount > maxOdds) {
      throw new CrapsRuleError(
        `Max Don't Pass Odds is 6x your Don't Pass bet ($${maxOdds} max).`,
      );
    }
  }
  if ((betType === 'come' || betType === 'dont_come') && room.phase !== 'point') {
    throw new CrapsRuleError('Come bets are placed after the point is established.');
  }
  if (
    category === 'bonuses' &&
    (room.bonusProgress.smallHit.length > 0 || room.bonusProgress.tallHit.length > 0)
  ) {
    throw new CrapsRuleError(
      'Bonus bets can only be placed on a fresh count (after a 7).',
    );
  }

  const players = room.players.map((p) =>
    p.id === playerId ? { ...p, bankroll: p.bankroll - amount } : p,
  );

  // Merge with existing un-traveled bet of the same type for this player
  const existingIdx = room.bets.findIndex(
    (b) => b.playerId === playerId && b.type === betType && !b.comePoint,
  );
  let bets: Bet[];
  if (existingIdx >= 0) {
    bets = room.bets.map((b, idx) =>
      idx === existingIdx ? { ...b, amount: b.amount + amount } : b,
    );
  } else {
    bets = [
      ...room.bets,
      {
        id: makeId('bet'),
        playerId,
        type: betType,
        amount,
        comePoint: null,
      },
    ];
  }

  return {
    ...room,
    players,
    bets,
    activityLog: appendLog(room, `${player.nickname} bet $${amount} on ${BET_LABELS[betType]}.`),
  };
}

function isContractBetLocked(bet: Bet, phase: CrapsRoom['phase']): boolean {
  if (bet.type === 'pass' && phase === 'point') return true;
  if (bet.type === 'come' && bet.comePoint !== null) return true;
  return false;
}

function removeSingleBet(room: CrapsRoom, playerId: string, betType: BetType): CrapsRoom {
  const player = getSeatedActor(room, playerId);
  const matching = room.bets.filter((b) => b.playerId === playerId && b.type === betType);
  if (matching.length === 0) {
    throw new CrapsRuleError(`No active ${BET_LABELS[betType]} bet to remove.`);
  }
  const removable = matching.filter((b) => !isContractBetLocked(b, room.phase));
  if (removable.length === 0) {
    throw new CrapsRuleError(
      `${BET_LABELS[betType]} is a contract bet and cannot be removed while a point is ON.`,
    );
  }
  const removableIds = new Set(removable.map((b) => b.id));
  const refund = removable.reduce((sum, b) => sum + b.amount, 0);
  const bets = room.bets.filter((b) => !removableIds.has(b.id));
  const players = room.players.map((p) =>
    p.id === playerId ? { ...p, bankroll: p.bankroll + refund } : p,
  );

  return {
    ...room,
    players,
    bets,
    activityLog: appendLog(
      room,
      `${player.nickname} took down $${refund} from ${BET_LABELS[betType]}.`,
    ),
  };
}

function clearPlayerBets(room: CrapsRoom, playerId: string): CrapsRoom {
  const player = getSeatedActor(room, playerId);
  const mine = room.bets.filter((b) => b.playerId === playerId);
  if (mine.length === 0) {
    return room;
  }
  const removable = mine.filter((b) => !isContractBetLocked(b, room.phase));
  if (removable.length === 0) {
    throw new CrapsRuleError(
      'Contract bets (Pass Line / established Come) cannot be cleared while a point is ON.',
    );
  }
  const removableIds = new Set(removable.map((b) => b.id));
  const refund = removable.reduce((sum, b) => sum + b.amount, 0);
  const bets = room.bets.filter((b) => !removableIds.has(b.id));
  const players = room.players.map((p) =>
    p.id === playerId ? { ...p, bankroll: p.bankroll + refund } : p,
  );

  return {
    ...room,
    players,
    bets,
    activityLog: appendLog(room, `${player.nickname} cleared $${refund} in bets.`),
  };
}

const PLACE_POINT_NUMBERS: Partial<Record<BetType, number>> = {
  place_4: 4,
  place_5: 5,
  place_6: 6,
  place_8: 8,
  place_9: 9,
  place_10: 10,
};

const HARD_NUMBERS: Partial<Record<BetType, number>> = {
  hard_4: 4,
  hard_6: 6,
  hard_8: 8,
  hard_10: 10,
};

function placeWinProfit(pointNum: number, amount: number): number {
  if (pointNum === 4 || pointNum === 10) return Math.floor((amount * 9) / 5);
  if (pointNum === 5 || pointNum === 9) return Math.floor((amount * 7) / 5);
  return Math.floor((amount * 7) / 6);
}

function passOddsProfit(pointNum: number, amount: number): number {
  if (pointNum === 4 || pointNum === 10) return amount * 2;
  if (pointNum === 5 || pointNum === 9) return Math.floor((amount * 3) / 2);
  return Math.floor((amount * 6) / 5);
}

function dontPassOddsProfit(pointNum: number, amount: number): number {
  if (pointNum === 4 || pointNum === 10) return Math.floor(amount / 2);
  if (pointNum === 5 || pointNum === 9) return Math.floor((amount * 2) / 3);
  return Math.floor((amount * 5) / 6);
}

function buildRollCallout(
  die1: number,
  die2: number,
  phaseBefore: 'come_out' | 'point',
  pointBefore: number | null,
): string {
  const total = die1 + die2;
  const isHard = die1 === die2;
  const diceName =
    total === 2
      ? 'Snake Eyes (2)'
      : total === 3
        ? 'Ace Deuce (3)'
        : total === 11
          ? 'Yo Eleven (11)'
          : total === 12
            ? 'Boxcars (12)'
            : isHard && (total === 4 || total === 6 || total === 8 || total === 10)
              ? `Hard ${total}`
              : `${total}`;

  if (phaseBefore === 'come_out') {
    if (total === 7 || total === 11) return `${diceName} — Natural Winner!`;
    if (total === 2 || total === 3 || total === 12) return `${diceName} — Craps!`;
    return `${diceName} — Point is ON (${total})`;
  }

  if (total === pointBefore) return `${diceName} — Point Made!`;
  if (total === 7) return 'Seven Out!';
  return `${diceName} — Point stays ${pointBefore}`;
}

function resolveRoll(
  room: CrapsRoom,
  actorId: string,
  forcedDice?: [number, number],
  allowForcedDice = false,
): CrapsRoom {
  const seated = getSeatedPlayers(room);
  const actor = getSeatedActor(room, actorId);
  if (actor.id !== room.shooterId && !actor.isHost) {
    const shooter = room.players.find((p) => p.id === room.shooterId);
    throw new CrapsRuleError(
      `Only the current shooter (${shooter?.nickname ?? 'shooter'}) or host can roll.`,
      403,
    );
  }

  const die1 = allowForcedDice && forcedDice ? forcedDice[0] : secureRandomInt(1, 7);
  const die2 = allowForcedDice && forcedDice ? forcedDice[1] : secureRandomInt(1, 7);
  const total = die1 + die2;
  const isHard = die1 === die2;
  const phaseBefore = room.phase;
  const pointBefore = room.point;

  // Determine next phase/point
  let phaseAfter: 'come_out' | 'point' = phaseBefore;
  let pointAfter: number | null = pointBefore;
  let sevenOut = false;

  if (phaseBefore === 'come_out') {
    if (total === 4 || total === 5 || total === 6 || total === 8 || total === 9 || total === 10) {
      phaseAfter = 'point';
      pointAfter = total;
    }
  } else {
    if (total === pointBefore) {
      phaseAfter = 'come_out';
      pointAfter = null;
    } else if (total === 7) {
      phaseAfter = 'come_out';
      pointAfter = null;
      sevenOut = true;
    }
  }

  // Update bonus progress (ATS resets on any 7 or when Make 'Em All hits)
  const prevSmallComplete = room.bonusProgress.smallHit.length === 5;
  const prevTallComplete = room.bonusProgress.tallHit.length === 5;
  let smallHit = [...room.bonusProgress.smallHit];
  let tallHit = [...room.bonusProgress.tallHit];
  if (total === 7) {
    smallHit = [];
    tallHit = [];
  } else {
    if (total >= 2 && total <= 6 && !smallHit.includes(total)) {
      smallHit.push(total);
    }
    if (total >= 8 && total <= 12 && !tallHit.includes(total)) {
      tallHit.push(total);
    }
  }
  const smallComplete = smallHit.length === 5;
  const tallComplete = tallHit.length === 5;
  const smallJustCompleted = !prevSmallComplete && smallComplete;
  const tallJustCompleted = !prevTallComplete && tallComplete;
  const allComplete = smallComplete && tallComplete;

  const bankrollDeltaByPlayer = new Map<string, number>();
  const profitByPlayer = new Map<string, number>();
  const returnedByPlayer = new Map<string, number>();
  const detailsByPlayer = new Map<string, string[]>();

  const recordOutcome = (
    playerId: string,
    creditToBankroll: number,
    netProfit: number,
    detail: string,
  ) => {
    bankrollDeltaByPlayer.set(
      playerId,
      (bankrollDeltaByPlayer.get(playerId) ?? 0) + creditToBankroll,
    );
    profitByPlayer.set(playerId, (profitByPlayer.get(playerId) ?? 0) + netProfit);
    returnedByPlayer.set(
      playerId,
      (returnedByPlayer.get(playerId) ?? 0) + creditToBankroll,
    );
    const list = detailsByPlayer.get(playerId) ?? [];
    list.push(detail);
    detailsByPlayer.set(playerId, list);
  };

  const remainingBets: Bet[] = [];

  for (const bet of room.bets) {
    const label = BET_LABELS[bet.type];

    // 1. PASS LINE
    if (bet.type === 'pass') {
      if (phaseBefore === 'come_out') {
        if (total === 7 || total === 11) {
          recordOutcome(
            bet.playerId,
            bet.amount * 2,
            bet.amount,
            `${label} won +$${bet.amount}`,
          );
        } else if (total === 2 || total === 3 || total === 12) {
          recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
        } else {
          remainingBets.push(bet);
        }
      } else if (total === pointBefore) {
        recordOutcome(
          bet.playerId,
          bet.amount * 2,
          bet.amount,
          `${label} hit point +$${bet.amount}`,
        );
      } else if (total === 7) {
        recordOutcome(bet.playerId, 0, -bet.amount, `${label} seven-out -$${bet.amount}`);
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 2. DON'T PASS
    if (bet.type === 'dont_pass') {
      if (phaseBefore === 'come_out') {
        if (total === 2 || total === 3) {
          recordOutcome(
            bet.playerId,
            bet.amount * 2,
            bet.amount,
            `${label} won +$${bet.amount}`,
          );
        } else if (total === 12) {
          recordOutcome(bet.playerId, bet.amount, 0, `${label} pushed on 12`);
        } else if (total === 7 || total === 11) {
          recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
        } else {
          remainingBets.push(bet);
        }
      } else if (total === 7) {
        recordOutcome(
          bet.playerId,
          bet.amount * 2,
          bet.amount,
          `${label} won on 7 +$${bet.amount}`,
        );
      } else if (total === pointBefore) {
        recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 3. PASS ODDS
    if (bet.type === 'pass_odds') {
      if (phaseBefore === 'point' && pointBefore !== null) {
        if (total === pointBefore) {
          const profit = passOddsProfit(pointBefore, bet.amount);
          recordOutcome(
            bet.playerId,
            bet.amount + profit,
            profit,
            `${label} won +$${profit}`,
          );
        } else if (total === 7) {
          recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
        } else {
          remainingBets.push(bet);
        }
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 4. DON'T PASS ODDS
    if (bet.type === 'dont_pass_odds') {
      if (phaseBefore === 'point' && pointBefore !== null) {
        if (total === 7) {
          const profit = dontPassOddsProfit(pointBefore, bet.amount);
          recordOutcome(
            bet.playerId,
            bet.amount + profit,
            profit,
            `${label} won +$${profit}`,
          );
        } else if (total === pointBefore) {
          recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
        } else {
          remainingBets.push(bet);
        }
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 5. COME
    if (bet.type === 'come') {
      if (!bet.comePoint) {
        if (total === 7 || total === 11) {
          recordOutcome(
            bet.playerId,
            bet.amount * 2,
            bet.amount,
            `Come won +$${bet.amount}`,
          );
        } else if (total === 2 || total === 3 || total === 12) {
          recordOutcome(bet.playerId, 0, -bet.amount, `Come lost -$${bet.amount}`);
        } else {
          remainingBets.push({ ...bet, comePoint: total });
        }
      } else if (total === bet.comePoint) {
        recordOutcome(
          bet.playerId,
          bet.amount * 2,
          bet.amount,
          `Come (${bet.comePoint}) won +$${bet.amount}`,
        );
      } else if (total === 7) {
        recordOutcome(
          bet.playerId,
          0,
          -bet.amount,
          `Come (${bet.comePoint}) lost -$${bet.amount}`,
        );
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 6. DON'T COME
    if (bet.type === 'dont_come') {
      if (!bet.comePoint) {
        if (total === 2 || total === 3) {
          recordOutcome(
            bet.playerId,
            bet.amount * 2,
            bet.amount,
            `Don't Come won +$${bet.amount}`,
          );
        } else if (total === 12) {
          recordOutcome(bet.playerId, bet.amount, 0, `Don't Come pushed on 12`);
        } else if (total === 7 || total === 11) {
          recordOutcome(bet.playerId, 0, -bet.amount, `Don't Come lost -$${bet.amount}`);
        } else {
          remainingBets.push({ ...bet, comePoint: total });
        }
      } else if (total === 7) {
        recordOutcome(
          bet.playerId,
          bet.amount * 2,
          bet.amount,
          `Don't Come (${bet.comePoint}) won +$${bet.amount}`,
        );
      } else if (total === bet.comePoint) {
        recordOutcome(
          bet.playerId,
          0,
          -bet.amount,
          `Don't Come (${bet.comePoint}) lost -$${bet.amount}`,
        );
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 7. PLACE BETS (OFF on come-out roll by Vegas default; stay up on win, lose on 7)
    const placeNum = PLACE_POINT_NUMBERS[bet.type];
    if (placeNum !== undefined) {
      if (phaseBefore === 'come_out') {
        remainingBets.push(bet);
      } else if (total === placeNum) {
        const profit = placeWinProfit(placeNum, bet.amount);
        recordOutcome(
          bet.playerId,
          profit,
          profit,
          `${label} hit +$${profit} (bet stays up)`,
        );
        remainingBets.push(bet);
      } else if (total === 7) {
        recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 8. FIELD (one-roll)
    if (bet.type === 'field') {
      if (total === 2) {
        const profit = bet.amount * 2;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Field (2x) won +$${profit}`,
        );
      } else if (total === 12) {
        const profit = bet.amount * 3;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Field (3x) won +$${profit}`,
        );
      } else if (
        total === 3 ||
        total === 4 ||
        total === 9 ||
        total === 10 ||
        total === 11
      ) {
        recordOutcome(
          bet.playerId,
          bet.amount * 2,
          bet.amount,
          `Field won +$${bet.amount}`,
        );
      } else {
        recordOutcome(bet.playerId, 0, -bet.amount, `Field lost -$${bet.amount}`);
      }
      continue;
    }

    // 9. HARDWAYS (OFF on come-out roll by Vegas default; multi-roll)
    const hardNum = HARD_NUMBERS[bet.type];
    if (hardNum !== undefined) {
      if (phaseBefore === 'come_out') {
        remainingBets.push(bet);
      } else if (total === hardNum && isHard) {
        const mult = hardNum === 4 || hardNum === 10 ? 7 : 9;
        const profit = bet.amount * mult;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `${label} (${mult}:1) won +$${profit}`,
        );
      } else if (total === 7 || (total === hardNum && !isHard)) {
        recordOutcome(bet.playerId, 0, -bet.amount, `${label} lost -$${bet.amount}`);
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    // 10. ONE-ROLL PROPS
    if (bet.type === 'any_7') {
      if (total === 7) {
        const profit = bet.amount * 4;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Any 7 (4:1) won +$${profit}`,
        );
      } else {
        recordOutcome(bet.playerId, 0, -bet.amount, `Any 7 lost -$${bet.amount}`);
      }
      continue;
    }

    if (bet.type === 'any_craps') {
      if (total === 2 || total === 3 || total === 12) {
        const profit = bet.amount * 7;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Any Craps (7:1) won +$${profit}`,
        );
      } else {
        recordOutcome(bet.playerId, 0, -bet.amount, `Any Craps lost -$${bet.amount}`);
      }
      continue;
    }

    if (bet.type === 'horn') {
      if (total === 2 || total === 12) {
        const profit = Math.floor((bet.amount * 27) / 4);
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Horn (${total}) won +$${profit}`,
        );
      } else if (total === 3 || total === 11) {
        const profit = bet.amount * 3;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Horn (${total}) won +$${profit}`,
        );
      } else {
        recordOutcome(bet.playerId, 0, -bet.amount, `Horn lost -$${bet.amount}`);
      }
      continue;
    }

    // 11. BONUSES (ATS)
    if (bet.type === 'bonus_small') {
      if (total === 7) {
        recordOutcome(bet.playerId, 0, -bet.amount, `All Small lost -$${bet.amount}`);
      } else if (smallJustCompleted) {
        const profit = bet.amount * 30;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `All Small (30:1) HIT +$${profit}!`,
        );
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    if (bet.type === 'bonus_tall') {
      if (total === 7) {
        recordOutcome(bet.playerId, 0, -bet.amount, `All Tall lost -$${bet.amount}`);
      } else if (tallJustCompleted) {
        const profit = bet.amount * 30;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `All Tall (30:1) HIT +$${profit}!`,
        );
      } else {
        remainingBets.push(bet);
      }
      continue;
    }

    if (bet.type === 'bonus_all') {
      if (total === 7) {
        recordOutcome(bet.playerId, 0, -bet.amount, `Make 'Em All lost -$${bet.amount}`);
      } else if (allComplete) {
        const profit = bet.amount * 150;
        recordOutcome(
          bet.playerId,
          bet.amount + profit,
          profit,
          `Make 'Em All (150:1) JACKPOT +$${profit}!`,
        );
      } else {
        remainingBets.push(bet);
      }
      continue;
    }
  }

  // Compute house delta: house wins what players lost, pays what players profited
  let totalPlayerNetProfit = 0;
  for (const profit of Array.from(profitByPlayer.values())) {
    totalPlayerNetProfit += profit;
  }
  const houseDelta = -totalPlayerNetProfit;

  const updatedPlayers = room.players.map((p) => {
    const credit = bankrollDeltaByPlayer.get(p.id) ?? 0;
    const houseShare =
      room.settings.houseMode !== 'bank' && room.housePlayerId === p.id ? houseDelta : 0;
    if (credit === 0 && houseShare === 0) return p;
    return {
      ...p,
      bankroll: p.bankroll + credit + houseShare,
    };
  });

  const playerSummaries: PlayerRollSummary[] = [];
  for (const [playerId, details] of Array.from(detailsByPlayer.entries())) {
    const p = room.players.find((pl) => pl.id === playerId);
    if (!p) continue;
    playerSummaries.push({
      playerId,
      nickname: p.nickname,
      color: p.color,
      profit: profitByPlayer.get(playerId) ?? 0,
      returned: returnedByPlayer.get(playerId) ?? 0,
      details,
    });
  }

  const shooter = room.players.find((p) => p.id === room.shooterId) ?? actor;
  const callout = buildRollCallout(die1, die2, phaseBefore, pointBefore);
  const now = new Date().toISOString();

  const rollRecord: RollRecord = {
    id: makeId('roll'),
    rollNumber: (room.rollHistory[0]?.rollNumber ?? 0) + 1,
    die1,
    die2,
    total,
    isHard,
    shooterId: shooter.id,
    shooterName: shooter.nickname,
    callout,
    phaseBefore,
    pointBefore,
    phaseAfter,
    pointAfter,
    houseDelta,
    playerSummaries,
    timestamp: now,
  };

  // Rotate shooter / house on seven-out when configured to rotating
  let nextShooterId = room.shooterId;
  let nextHousePlayerId = room.housePlayerId;
  const logs: string[] = [`Roll #${rollRecord.rollNumber}: [${die1}+${die2}=${total}] ${callout}`];

  if (sevenOut) {
    if (room.settings.shooterMode === 'rotating' && seated.length > 1) {
      nextShooterId = getNextSeatedId(seated, room.shooterId) ?? room.shooterId;
      const newShooter = seated.find((p) => p.id === nextShooterId);
      if (newShooter) {
        logs.push(`Dice pass to ${newShooter.nickname}.`);
      }
    }
    if (room.settings.houseMode === 'rotating' && seated.length > 1) {
      nextHousePlayerId = getNextSeatedId(seated, room.housePlayerId);
      const newHouse = seated.find((p) => p.id === nextHousePlayerId);
      if (newHouse) {
        logs.push(`House rotates to ${newHouse.nickname}.`);
      }
    }
  }

  // Keep smallHit and tallHit until a 7 or Make 'Em All completes
  const nextBonusProgress = {
    smallHit: allComplete ? [] : smallHit,
    tallHit: allComplete ? [] : tallHit,
  };

  return {
    ...room,
    phase: phaseAfter,
    point: pointAfter,
    shooterId: nextShooterId,
    housePlayerId: nextHousePlayerId,
    houseNet: room.houseNet + houseDelta,
    players: updatedPlayers,
    bets: remainingBets,
    bonusProgress: nextBonusProgress,
    lastRoll: rollRecord,
    rollHistory: [rollRecord, ...room.rollHistory].slice(0, 25),
    activityLog: [...logs.reverse(), ...room.activityLog].slice(0, 40),
  };
}

export function applyRoomAction(
  room: CrapsRoom,
  action: RoomAction,
  options?: { allowForcedDice?: boolean },
): { room: CrapsRoom; dealerReply?: string } {
  const now = new Date().toISOString();
  let next: CrapsRoom = room;
  let dealerReply: string | undefined;

  switch (action.kind) {
    case 'request_join': {
      const existing = room.players.find((p) => p.id === action.playerId);
      if (existing && existing.status === 'seated') {
        return { room };
      }
      const seatTaken = room.players.some(
        (p) =>
          p.seat === action.seat &&
          p.id !== action.playerId &&
          (p.status === 'seated' || p.status === 'pending'),
      );
      if (seatTaken) {
        throw new CrapsRuleError(`Seat ${action.seat} is already taken.`);
      }
      const color = PLAYER_COLORS[(action.seat - 1) % PLAYER_COLORS.length];
      const newPlayer: Player = {
        id: action.playerId,
        nickname: action.nickname.trim(),
        seat: action.seat,
        status: 'pending',
        bankroll: action.buyIn,
        totalBuyIn: action.buyIn,
        color,
        isHost: false,
        joinedAt: now,
      };
      const players = existing
        ? room.players.map((p) => (p.id === action.playerId ? newPlayer : p))
        : [...room.players, newPlayer];
      next = {
        ...room,
        players,
        activityLog: appendLog(
          room,
          `${newPlayer.nickname} requested Seat ${newPlayer.seat} with $${newPlayer.totalBuyIn}.`,
        ),
      };
      break;
    }

    case 'approve_player': {
      assertHost(room, action.actorId);
      const target = room.players.find((p) => p.id === action.targetPlayerId);
      if (!target) {
        throw new CrapsRuleError('Player not found.', 404);
      }
      next = {
        ...room,
        players: room.players.map((p) =>
          p.id === target.id ? { ...p, status: 'seated' } : p,
        ),
        activityLog: appendLog(
          room,
          `Host approved ${target.nickname} at Seat ${target.seat} ($${target.bankroll}).`,
        ),
      };
      break;
    }

    case 'reject_player': {
      assertHost(room, action.actorId);
      const target = room.players.find((p) => p.id === action.targetPlayerId);
      if (!target) {
        throw new CrapsRuleError('Player not found.', 404);
      }
      next = {
        ...room,
        players: room.players.map((p) =>
          p.id === target.id ? { ...p, status: 'rejected' } : p,
        ),
        activityLog: appendLog(room, `Host declined ${target.nickname}'s seat request.`),
      };
      break;
    }

    case 'kick_player': {
      assertHost(room, action.actorId);
      if (action.targetPlayerId === room.hostId) {
        throw new CrapsRuleError('The host cannot kick themselves.');
      }
      const target = room.players.find((p) => p.id === action.targetPlayerId);
      if (!target) {
        throw new CrapsRuleError('Player not found.', 404);
      }
      const remainingPlayers = room.players.filter((p) => p.id !== target.id);
      const remainingBets = room.bets.filter((b) => b.playerId !== target.id);
      const nextSeated = remainingPlayers
        .filter((p) => p.status === 'seated')
        .sort((a, b) => a.seat - b.seat);

      const fallbackShooterId = nextSeated[0]?.id ?? room.hostId;
      const fallbackHouseId =
        room.settings.houseMode === 'bank' ? null : (nextSeated[0]?.id ?? room.hostId);

      next = {
        ...room,
        players: remainingPlayers,
        bets: remainingBets,
        shooterId: room.shooterId === target.id ? fallbackShooterId : room.shooterId,
        housePlayerId:
          room.housePlayerId === target.id ? fallbackHouseId : room.housePlayerId,
        settings: {
          ...room.settings,
          designatedShooterId:
            room.settings.designatedShooterId === target.id
              ? fallbackShooterId
              : room.settings.designatedShooterId,
          designatedHouseId:
            room.settings.designatedHouseId === target.id
              ? fallbackHouseId
              : room.settings.designatedHouseId,
        },
        activityLog: appendLog(room, `Host removed ${target.nickname} from the table.`),
      };
      break;
    }

    case 'adjust_chips': {
      assertHost(room, action.actorId);
      const target = room.players.find((p) => p.id === action.targetPlayerId);
      if (!target) {
        throw new CrapsRuleError('Player not found.', 404);
      }
      const nextBankroll =
        action.delta >= 0
          ? target.bankroll + action.delta
          : Math.max(0, target.bankroll + action.delta);
      next = {
        ...room,
        players: room.players.map((p) =>
          p.id === target.id
            ? {
                ...p,
                bankroll: nextBankroll,
                totalBuyIn:
                  action.delta > 0 ? p.totalBuyIn + action.delta : p.totalBuyIn,
              }
            : p,
        ),
        activityLog: appendLog(
          room,
          `Host ${action.delta >= 0 ? 'added' : 'removed'} $${Math.abs(action.delta)} for ${target.nickname}.`,
        ),
      };
      break;
    }

    case 'update_settings': {
      assertHost(room, action.actorId);
      const s = action.settings;
      const mergedSettings = {
        ...room.settings,
        ...(s.minBet !== undefined ? { minBet: s.minBet } : {}),
        ...(s.defaultBuyIn !== undefined ? { defaultBuyIn: s.defaultBuyIn } : {}),
        ...(s.shooterMode !== undefined ? { shooterMode: s.shooterMode } : {}),
        ...(s.houseMode !== undefined ? { houseMode: s.houseMode } : {}),
        ...(s.designatedShooterId !== undefined
          ? { designatedShooterId: s.designatedShooterId }
          : {}),
        ...(s.designatedHouseId !== undefined
          ? { designatedHouseId: s.designatedHouseId }
          : {}),
        enabledBets: {
          ...room.settings.enabledBets,
          ...(s.enabledBets ?? {}),
        },
      };

      let shooterId = room.shooterId;
      if (
        mergedSettings.shooterMode === 'designated' &&
        mergedSettings.designatedShooterId
      ) {
        shooterId = mergedSettings.designatedShooterId;
      }

      let housePlayerId = room.housePlayerId;
      if (mergedSettings.houseMode === 'bank') {
        housePlayerId = null;
      } else if (
        mergedSettings.houseMode === 'designated' &&
        mergedSettings.designatedHouseId
      ) {
        housePlayerId = mergedSettings.designatedHouseId;
      } else if (mergedSettings.houseMode === 'rotating' && !housePlayerId) {
        housePlayerId = room.hostId;
      }

      next = {
        ...room,
        settings: mergedSettings,
        shooterId,
        housePlayerId,
        activityLog: appendLog(room, 'Host updated table settings.'),
      };
      break;
    }

    case 'place_bet': {
      next = placeSingleBet(room, action.actorId, action.betType, action.amount);
      break;
    }

    case 'remove_bet': {
      next = removeSingleBet(room, action.actorId, action.betType);
      break;
    }

    case 'clear_bets': {
      next = clearPlayerBets(room, action.actorId);
      break;
    }

    case 'dealer_command': {
      const player = getSeatedActor(room, action.actorId);
      const parsed = parseDealerCommand(action.command, room.settings.minBet);
      if (!parsed.ok) {
        throw new CrapsRuleError(parsed.error);
      }
      let current = room;
      for (const op of parsed.operations) {
        switch (op.kind) {
          case 'place':
            current = placeSingleBet(current, player.id, op.betType, op.amount);
            break;
          case 'remove':
            current = removeSingleBet(current, player.id, op.betType);
            break;
          case 'press': {
            const existing = current.bets.find(
              (b) => b.playerId === player.id && b.type === op.betType,
            );
            if (!existing) {
              throw new CrapsRuleError(
                `No active ${BET_LABELS[op.betType]} bet to press.`,
              );
            }
            current = placeSingleBet(current, player.id, op.betType, existing.amount);
            break;
          }
          case 'clear_all':
            current = clearPlayerBets(current, player.id);
            break;
          case 'roll':
            current = resolveRoll(
              current,
              player.id,
              undefined,
              Boolean(options?.allowForcedDice),
            );
            break;
          default: {
            const _exhaustive: never = op;
            throw new CrapsRuleError(`Unsupported operation: ${String(_exhaustive)}`);
          }
        }
      }
      next = current;
      dealerReply = `${parsed.summary} for ${player.nickname}.`;
      break;
    }

    case 'roll_dice': {
      next = resolveRoll(
        room,
        action.actorId,
        action.forcedDice,
        Boolean(options?.allowForcedDice),
      );
      break;
    }

    case 'pass_dice': {
      const seated = getSeatedPlayers(room);
      if (action.actorId !== room.shooterId && action.actorId !== room.hostId) {
        throw new CrapsRuleError('Only the shooter or host can pass the dice.', 403);
      }
      const nextId =
        action.nextShooterId && seated.some((p) => p.id === action.nextShooterId)
          ? action.nextShooterId
          : (getNextSeatedId(seated, room.shooterId) ?? room.shooterId);
      const nextShooter = seated.find((p) => p.id === nextId);
      next = {
        ...room,
        shooterId: nextId,
        activityLog: appendLog(
          room,
          `Dice passed to ${nextShooter?.nickname ?? 'next shooter'}.`,
        ),
      };
      break;
    }

    default: {
      const _exhaustive: never = action;
      throw new CrapsRuleError(`Unknown action: ${String(_exhaustive)}`);
    }
  }

  return {
    room: {
      ...next,
      version: room.version + 1,
      updatedAt: now,
    },
    dealerReply,
  };
}
