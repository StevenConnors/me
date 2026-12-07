import { describe, expect, it } from 'vitest';

import {
  applyRoomAction,
  CrapsRuleError,
  createInitialRoom,
} from '@/lib/craps/engine';
import { parseDealerCommand } from '@/lib/craps/nlp';

describe('parseDealerCommand', () => {
  it('parses natural spoken and typed place bets', () => {
    expect(parseDealerCommand('Oh, put 30 on 4')).toEqual({
      ok: true,
      operations: [{ kind: 'place', betType: 'place_4', amount: 30 }],
      summary: 'Place $30 on Place 4',
    });

    expect(parseDealerCommand('put thirty five on the six')).toEqual({
      ok: true,
      operations: [{ kind: 'place', betType: 'place_6', amount: 35 }],
      summary: 'Place $35 on Place 6',
    });
  });

  it('parses compound commands, hardways, field, pass line, and across', () => {
    const res = parseDealerCommand('25 pass line and 10 hard 8');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.operations).toEqual([
        { kind: 'place', betType: 'pass', amount: 25 },
        { kind: 'place', betType: 'hard_8', amount: 10 },
      ]);
    }

    const across = parseDealerCommand('60 across');
    expect(across.ok).toBe(true);
    if (across.ok) {
      expect(across.operations).toHaveLength(6);
      expect(across.operations[0]).toEqual({
        kind: 'place',
        betType: 'place_4',
        amount: 10,
      });
    }
  });

  it('parses take down, press, clear, and roll commands', () => {
    expect(parseDealerCommand('take down 4')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'place_4' }],
    });
    expect(parseDealerCommand('press the 6')).toMatchObject({
      ok: true,
      operations: [{ kind: 'press', betType: 'place_6' }],
    });
    expect(parseDealerCommand('clear my bets')).toMatchObject({
      ok: true,
      operations: [{ kind: 'clear_all' }],
    });
    expect(parseDealerCommand('roll dice')).toMatchObject({
      ok: true,
      operations: [{ kind: 'roll' }],
    });
  });

  it('handles curly apostrophes, targeted take-down, and compound all tall commands', () => {
    expect(parseDealerCommand('25 don’t pass')).toEqual({
      ok: true,
      operations: [{ kind: 'place', betType: 'dont_pass', amount: 25 }],
      summary: "Place $25 on Don't Pass",
    });

    expect(parseDealerCommand('take down my 4')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'place_4' }],
    });

    expect(parseDealerCommand('take down all small')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'bonus_small' }],
    });

    expect(parseDealerCommand('pull all of my bets')).toMatchObject({
      ok: true,
      operations: [{ kind: 'clear_all' }],
    });

    expect(parseDealerCommand('pull all of my bets on hard eight')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'hard_8' }],
    });

    expect(parseDealerCommand('clear all bets on hard eight')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'hard_8' }],
    });

    expect(parseDealerCommand('pull all of my bets on six')).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'place_6' }],
    });

    expect(parseDealerCommand("remove the $10 Make 'Em All bet")).toMatchObject({
      ok: true,
      operations: [{ kind: 'remove', betType: 'bonus_all' }],
    });

    expect(parseDealerCommand('clear bets')).toMatchObject({
      ok: true,
      operations: [{ kind: 'clear_all' }],
    });

    expect(parseDealerCommand('clear my bets.')).toMatchObject({
      ok: true,
      operations: [{ kind: 'clear_all' }],
    });

    expect(parseDealerCommand('10 on all tall and 15 field')).toEqual({
      ok: true,
      operations: [
        { kind: 'place', betType: 'bonus_tall', amount: 10 },
        { kind: 'place', betType: 'field', amount: 15 },
      ],
      summary: 'Place $10 on All Tall; Place $15 on Field',
    });
  });
});

describe('craps engine', () => {
  it('handles seat request, host approval, and rejects non-host admin actions', () => {
    const initial = createInitialRoom(
      { hostId: 'host-1', nickname: 'Yuji', minBet: 10, defaultBuyIn: 500 },
      'ABC123',
    );

    const { room: requested } = applyRoomAction(initial, {
      kind: 'request_join',
      playerId: 'guest-1',
      nickname: 'Alex',
      seat: 2,
      buyIn: 400,
    });
    expect(requested.players.find((p) => p.id === 'guest-1')?.status).toBe('pending');

    // Non-host cannot approve
    expect(() =>
      applyRoomAction(requested, {
        kind: 'approve_player',
        actorId: 'guest-1',
        targetPlayerId: 'guest-1',
      }),
    ).toThrowError(CrapsRuleError);

    // Pending player cannot bet yet
    expect(() =>
      applyRoomAction(requested, {
        kind: 'place_bet',
        actorId: 'guest-1',
        betType: 'pass',
        amount: 25,
      }),
    ).toThrowError(/approved by the host/i);

    // Host approves
    const { room: approved } = applyRoomAction(requested, {
      kind: 'approve_player',
      actorId: 'host-1',
      targetPlayerId: 'guest-1',
    });
    expect(approved.players.find((p) => p.id === 'guest-1')?.status).toBe('seated');
  });

  it('calculates exact craps payouts for Place 4 (9:5), Pass Line (1:1), and House Net', () => {
    let room = createInitialRoom(
      { hostId: 'host-1', nickname: 'Yuji', minBet: 10, defaultBuyIn: 500 },
      'ABC123',
    );
    room = applyRoomAction(room, {
      kind: 'request_join',
      playerId: 'guest-1',
      nickname: 'Alex',
      seat: 2,
      buyIn: 400,
    }).room;
    room = applyRoomAction(room, {
      kind: 'approve_player',
      actorId: 'host-1',
      targetPlayerId: 'guest-1',
    }).room;

    // Host bets $25 Pass Line, Alex bets "put 30 on 4"
    room = applyRoomAction(room, {
      kind: 'dealer_command',
      actorId: 'host-1',
      command: 'put 25 on pass line',
    }).room;
    room = applyRoomAction(room, {
      kind: 'dealer_command',
      actorId: 'guest-1',
      command: 'put 30 on 4',
    }).room;

    expect(room.players.find((p) => p.id === 'host-1')?.bankroll).toBe(475);
    expect(room.players.find((p) => p.id === 'guest-1')?.bankroll).toBe(370);

    // Roll 4 (2+2): Point becomes 4; Alex's Place 4 pays 9:5 = $54 profit and bet stays up!
    room = applyRoomAction(
      room,
      { kind: 'roll_dice', actorId: 'host-1', forcedDice: [2, 2] },
      { allowForcedDice: true },
    ).room;

    expect(room.phase).toBe('point');
    expect(room.point).toBe(4);
    expect(room.players.find((p) => p.id === 'guest-1')?.bankroll).toBe(370 + 54);
    expect(room.houseNet).toBe(-54);
    // Alex's Place 4 bet stays active on the table
    expect(room.bets.some((b) => b.playerId === 'guest-1' && b.type === 'place_4')).toBe(
      true,
    );

    // Roll 4 again (3+1): Host hits point (+$25 profit, $50 returned), Alex wins another $54!
    room = applyRoomAction(
      room,
      { kind: 'roll_dice', actorId: 'host-1', forcedDice: [3, 1] },
      { allowForcedDice: true },
    ).room;

    expect(room.phase).toBe('come_out');
    expect(room.point).toBeNull();
    expect(room.players.find((p) => p.id === 'host-1')?.bankroll).toBe(475 + 50);
    expect(room.players.find((p) => p.id === 'guest-1')?.bankroll).toBe(370 + 54 + 54);
    expect(room.houseNet).toBe(-54 - 54 - 25);
  });

  it('enforces minBet, disabled bet toggles, and rotates shooter on seven-out', () => {
    let room = createInitialRoom(
      {
        hostId: 'host-1',
        nickname: 'Yuji',
        minBet: 15,
        defaultBuyIn: 500,
        shooterMode: 'rotating',
        enabledBets: { bonuses: false },
      },
      'ROT123',
    );
    room = applyRoomAction(room, {
      kind: 'request_join',
      playerId: 'guest-1',
      nickname: 'Alex',
      seat: 2,
      buyIn: 400,
    }).room;
    room = applyRoomAction(room, {
      kind: 'approve_player',
      actorId: 'host-1',
      targetPlayerId: 'guest-1',
    }).room;

    // Below minBet rejected
    expect(() =>
      applyRoomAction(room, {
        kind: 'place_bet',
        actorId: 'host-1',
        betType: 'field',
        amount: 10,
      }),
    ).toThrowError(/minimum bet is \$15/i);

    // Disabled bonus bet rejected
    expect(() =>
      applyRoomAction(room, {
        kind: 'place_bet',
        actorId: 'host-1',
        betType: 'bonus_small',
        amount: 15,
      }),
    ).toThrowError(/disabled by the host/i);

    // Establish point (6), then seven-out (7) -> shooter rotates to guest-1
    room = applyRoomAction(
      room,
      { kind: 'roll_dice', actorId: 'host-1', forcedDice: [2, 4] },
      { allowForcedDice: true },
    ).room;
    expect(room.point).toBe(6);
    expect(room.shooterId).toBe('host-1');

    room = applyRoomAction(
      room,
      { kind: 'roll_dice', actorId: 'host-1', forcedDice: [3, 4] },
      { allowForcedDice: true },
    ).room;
    expect(room.phase).toBe('come_out');
    expect(room.shooterId).toBe('guest-1');
  });

  it('pays Make Em All (150:1), blocks late bonus bets, clears kicked designations, and preserves house debt on top-up', () => {
    let room = createInitialRoom(
      {
        hostId: 'host-1',
        nickname: 'Yuji',
        minBet: 10,
        defaultBuyIn: 500,
        shooterMode: 'designated',
        houseMode: 'designated',
      },
      'BON123',
    );
    room = applyRoomAction(room, {
      kind: 'request_join',
      playerId: 'guest-1',
      nickname: 'Alex',
      seat: 2,
      buyIn: 400,
    }).room;
    room = applyRoomAction(room, {
      kind: 'approve_player',
      actorId: 'host-1',
      targetPlayerId: 'guest-1',
    }).room;

    // Place bonus_all on fresh count
    room = applyRoomAction(room, {
      kind: 'place_bet',
      actorId: 'guest-1',
      betType: 'bonus_all',
      amount: 10,
    }).room;

    // Roll all 5 small numbers (2,3,4,5,6)
    const smallRolls: Array<[number, number]> = [
      [1, 1],
      [1, 2],
      [2, 2],
      [2, 3],
      [3, 3],
    ];
    for (const dice of smallRolls) {
      room = applyRoomAction(
        room,
        { kind: 'roll_dice', actorId: 'host-1', forcedDice: dice },
        { allowForcedDice: true },
      ).room;
    }

    // Late bonus bet must be rejected after numbers have rolled
    expect(() =>
      applyRoomAction(room, {
        kind: 'place_bet',
        actorId: 'host-1',
        betType: 'bonus_small',
        amount: 10,
      }),
    ).toThrowError(/fresh count/i);

    // Roll all 5 tall numbers (8,9,10,11,12) -> Make 'Em All pays 150:1 (+$1500 profit, $1510 returned)
    const tallRolls: Array<[number, number]> = [
      [4, 4],
      [4, 5],
      [5, 5],
      [5, 6],
      [6, 6],
    ];
    for (const dice of tallRolls) {
      room = applyRoomAction(
        room,
        { kind: 'roll_dice', actorId: 'host-1', forcedDice: dice },
        { allowForcedDice: true },
      ).room;
    }
    expect(room.players.find((p) => p.id === 'guest-1')?.bankroll).toBe(390 + 1510);
    // Host was designated house, so host bankroll is now 500 - 1500 = -1000
    expect(room.players.find((p) => p.id === 'host-1')?.bankroll).toBe(-1000);

    // Top-up of $100 should bring -1000 to -900 (not wipe debt to 0)
    room = applyRoomAction(room, {
      kind: 'adjust_chips',
      actorId: 'host-1',
      targetPlayerId: 'host-1',
      delta: 100,
    }).room;
    expect(room.players.find((p) => p.id === 'host-1')?.bankroll).toBe(-900);

    // Designate guest-1 as shooter and house, then kick guest-1 -> settings must not keep guest-1
    room = applyRoomAction(room, {
      kind: 'update_settings',
      actorId: 'host-1',
      settings: {
        designatedShooterId: 'guest-1',
        designatedHouseId: 'guest-1',
      },
    }).room;
    room = applyRoomAction(room, {
      kind: 'kick_player',
      actorId: 'host-1',
      targetPlayerId: 'guest-1',
    }).room;
    expect(room.settings.designatedShooterId).toBe('host-1');
    expect(room.settings.designatedHouseId).toBe('host-1');
  });
});
