import { Collection, MongoClient } from 'mongodb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ArtsRepository } from '@/lib/arts/repository';

const uri = 'mongodb://127.0.0.1:27018/arts_indexes_e2e';

afterEach(() => vi.restoreAllMocks());

describe('ArtsRepository index initialization', () => {
  it('waits for one index setup across concurrent and subsequent connections', async () => {
    const client = new MongoClient(uri);
    let releaseIndex: (name: string) => void = () => {};
    const index = new Promise<string>((resolve) => { releaseIndex = resolve; });
    const createIndex = vi.spyOn(Collection.prototype, 'createIndex').mockReturnValue(index);
    const connected = vi.fn();
    const requests = [
      ArtsRepository.connect(client.db()).then(connected),
      ArtsRepository.connect(client.db()).then(connected),
    ];

    await vi.waitFor(() => expect(createIndex).toHaveBeenCalledTimes(4));
    expect(connected).not.toHaveBeenCalled();
    releaseIndex('index');
    await Promise.all(requests);
    await ArtsRepository.connect(client.db());

    expect(connected).toHaveBeenCalledTimes(2);
    expect(createIndex.mock.calls).toEqual([
      [{ checksum: 1 }, { unique: true }],
      [{ slug: 1 }, { unique: true }],
      [{ clientKey: 1 }, { unique: true }],
      [{ status: 1, artistSlug: 1 }],
    ]);
  });

  it('initializes indexes separately for other databases and clients', async () => {
    const createIndex = vi.spyOn(Collection.prototype, 'createIndex').mockResolvedValue('index');
    const client = new MongoClient(uri);

    await ArtsRepository.connect(client.db());
    await ArtsRepository.connect(client.db('other_arts_indexes_e2e'));
    await ArtsRepository.connect(new MongoClient(uri).db());

    expect(createIndex).toHaveBeenCalledTimes(12);
  });

  it('retries index setup after concurrent connections share a failure', async () => {
    const client = new MongoClient(uri);
    const error = new Error('index setup failed');
    const createIndex = vi.spyOn(Collection.prototype, 'createIndex')
      .mockResolvedValue('index')
      .mockRejectedValueOnce(error);

    const requests = [ArtsRepository.connect(client.db()), ArtsRepository.connect(client.db())];
    await Promise.all(requests.map((request) => expect(request).rejects.toBe(error)));
    expect(createIndex).toHaveBeenCalledTimes(4);

    await expect(ArtsRepository.connect(client.db())).resolves.toBeInstanceOf(ArtsRepository);
    await ArtsRepository.connect(client.db());
    expect(createIndex).toHaveBeenCalledTimes(8);
  });
});
