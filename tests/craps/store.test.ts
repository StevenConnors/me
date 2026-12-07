import { describe, expect, it } from 'vitest';

import { CrapsRuleError } from '@/lib/craps/engine';
import {
  createCrapsRoom,
  executeCrapsRoomAction,
  getCrapsRoom,
} from '@/lib/craps/store';

describe('craps store security and concurrency', () => {
  it('blocks spoofing host or seated player actions without the matching playerToken', async () => {
    const { room, playerToken: hostToken } = await createCrapsRoom({
      hostId: 'host-sec-1',
      nickname: 'Yuji',
      minBet: 10,
      defaultBuyIn: 500,
    });

    // Public room snapshot must not expose actorTokens
    const publicRoom = await getCrapsRoom(room.roomId);
    expect(publicRoom).not.toBeNull();
    expect('actorTokens' in (publicRoom as object)).toBe(false);

    // Guest requests join and receives their own playerToken
    const { playerToken: guestToken } = await executeCrapsRoomAction(room.roomId, {
      kind: 'request_join',
      playerId: 'guest-sec-1',
      nickname: 'Alex',
      seat: 2,
      buyIn: 400,
    });
    expect(guestToken).toBeTruthy();

    // Attacker trying to impersonate hostId with no token or guestToken is rejected with 403
    await expect(
      executeCrapsRoomAction(
        room.roomId,
        {
          kind: 'approve_player',
          actorId: 'host-sec-1',
          targetPlayerId: 'guest-sec-1',
        },
        { actorToken: guestToken },
      ),
    ).rejects.toThrowError(CrapsRuleError);

    // Legitimate host with hostToken succeeds
    const approved = await executeCrapsRoomAction(
      room.roomId,
      {
        kind: 'approve_player',
        actorId: 'host-sec-1',
        targetPlayerId: 'guest-sec-1',
      },
      { actorToken: hostToken },
    );
    expect(
      approved.room.players.find((p) => p.id === 'guest-sec-1')?.status,
    ).toBe('seated');
  });
});
