const PLAYER_ID_KEY = 'craps_session_player_id';

function roomTokenKey(roomId: string): string {
  return `craps_room_token_${roomId.toUpperCase()}`;
}

export function getOrCreateSessionPlayerId(): string {
  if (typeof window === 'undefined') return 'ssr-placeholder';
  const existing = window.sessionStorage.getItem(PLAYER_ID_KEY);
  if (existing && existing.length >= 6) return existing;
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `p_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
      : `p_${Math.random().toString(36).slice(2, 14)}`;
  window.sessionStorage.setItem(PLAYER_ID_KEY, generated);
  return generated;
}

export function getRoomPlayerToken(roomId: string): string | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage.getItem(roomTokenKey(roomId));
}

export function saveRoomPlayerToken(roomId: string, token: string): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(roomTokenKey(roomId), token);
}
