import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth/session', () => ({
  getAuthorSession: async () => null,
}));

import { POST } from '@/app/api/admin/arts/uploads/route';
import { GET as listPhotos } from '@/app/api/admin/arts/photos/route';
import { GET as listArtworks } from '@/app/api/admin/arts/artworks/route';
import { PATCH as updateArtist } from '@/app/api/admin/arts/artists/[slug]/route';

describe('art upload authentication', () => {
  it('returns 401 when neither an import token nor an author session is present', async () => {
    const response = await POST(new Request('https://example.test/api/admin/arts/uploads', { method: 'POST' }));

    expect(response.status).toBe(401);
  });

  it('requires an author session for review and artist endpoints', async () => {
    const listResponse = await listArtworks(new NextRequest('https://example.test/api/admin/arts/artworks?status=draft'));
    const artistResponse = await updateArtist(
      new NextRequest('https://example.test/api/admin/arts/artists/test-artist', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Author name' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ slug: 'test-artist' }) },
    );

    expect((await listPhotos()).status).toBe(401);
    expect(listResponse.status).toBe(401);
    expect(artistResponse.status).toBe(401);
  });
});
