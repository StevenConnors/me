// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/api/craps/rooms/[roomId]/stream/route';
import type { CrapsRoom } from '@/lib/craps/schemas';

const store = vi.hoisted(() => ({
  getCrapsRoom: vi.fn(),
  isMongoBacked: vi.fn(),
  subscribeToRoom: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('@/lib/craps/store', () => store);

// The route only reads `version` and serializes the rest.
const room = (version: number) => ({ roomId: 'ABC123', version }) as CrapsRoom;

async function openStream(signal?: AbortSignal) {
  const response = await GET(
    new Request('http://localhost/api/craps/rooms/abc123/stream', { signal }),
    { params: Promise.resolve({ roomId: 'abc123' }) },
  );
  const reader = response.body!.getReader();
  const read = async () => {
    const { value, done } = await reader.read();
    return done ? null : new TextDecoder().decode(value);
  };
  return { reader, read };
}

function expectTornDown() {
  expect(store.unsubscribe).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
}

describe('craps room stream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    store.getCrapsRoom.mockResolvedValue(room(1));
    store.isMongoBacked.mockReturnValue(true);
    store.subscribeToRoom.mockReturnValue(store.unsubscribe);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('waits for the pending poll read before starting another', async () => {
    const { reader, read } = await openStream();
    await read();
    let resolveRead = (_latest: CrapsRoom) => {};
    store.getCrapsRoom.mockReturnValue(
      new Promise<CrapsRoom>((resolve) => {
        resolveRead = resolve;
      }),
    );

    await vi.advanceTimersByTimeAsync(6_000);
    // One read for the initial snapshot, one pending poll
    expect(store.getCrapsRoom).toHaveBeenCalledTimes(2);

    resolveRead(room(2));
    expect(await read()).toContain('"version":2');
    await vi.advanceTimersByTimeAsync(1_200);
    expect(store.getCrapsRoom).toHaveBeenCalledTimes(3);
    await reader.cancel();
  });

  it('keeps polling after a failed read', async () => {
    const { reader, read } = await openStream();
    await read();
    store.getCrapsRoom
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValue(room(2));

    await vi.advanceTimersByTimeAsync(2_400);

    expect(await read()).toContain('"version":2');
    await reader.cancel();
  });

  it('tears down when the stream is cancelled, including during a pending read', async () => {
    const { reader } = await openStream();
    let resolveRead = (_latest: CrapsRoom) => {};
    store.getCrapsRoom.mockReturnValue(
      new Promise<CrapsRoom>((resolve) => {
        resolveRead = resolve;
      }),
    );
    await vi.advanceTimersByTimeAsync(1_200);

    await reader.cancel();
    resolveRead(room(2));
    await vi.advanceTimersByTimeAsync(0);

    expectTornDown();
  });

  it('tears down once when the request is aborted and the stream then cancelled', async () => {
    const abort = new AbortController();
    const { reader, read } = await openStream(abort.signal);
    await read();

    abort.abort();
    expect(await read()).toBeNull();
    await reader.cancel();

    expectTornDown();
  });

  it('tears down when the request was aborted before the stream started', async () => {
    const abort = new AbortController();
    abort.abort();

    const { read } = await openStream(abort.signal);

    expect(await read()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(store.unsubscribe.mock.calls.length).toBe(
      store.subscribeToRoom.mock.calls.length,
    );
  });

  it.each([
    ['a room update', () => store.subscribeToRoom.mock.calls[0][1](room(2))],
    ['a keepalive', () => vi.advanceTimersByTimeAsync(15_000)],
  ])('tears down when enqueueing %s fails', async (_label, trigger) => {
    await openStream();
    vi.spyOn(
      ReadableStreamDefaultController.prototype,
      'enqueue',
    ).mockImplementation(() => {
      throw new TypeError('Invalid state');
    });

    await trigger();

    expectTornDown();
  });
});
