import type { Collection } from 'mongodb';
import type { Table } from './table';

export const reconnectWindow = 5 * 60_000;
const interval = 10_000;

export async function renewRoom(rooms: Collection<Table>, id: string, owner: string, table: Pick<Table,'expires'|'lastSeen'>) {
  const now = Date.now();
  const {expires,lastSeen} = table;
  const remaining = expires.getTime() - now;
  // Reserve one write interval so even the last coalesced poll gets five minutes.
  // Also migrate legacy rooms with a day-long expiry on first contact.
  const renew = remaining < reconnectWindow || remaining > reconnectWindow + interval;
  if (!renew && now - (lastSeen?.[owner] ?? 0) < 5000) return;
  await rooms.updateOne(
    {_id:id, expires, 'seats.owner':owner},
    {
      $max:{['lastSeen.' + owner]:now},
      ...(renew ? {$set:{expires:new Date(now + reconnectWindow + interval)}} : {}),
    },
  );
}
