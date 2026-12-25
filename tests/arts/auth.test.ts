import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  getAuthorSession: async () => null,
}));

import { POST } from '@/app/api/admin/arts/uploads/route';

describe('art upload authentication', () => {
  it('returns 401 when neither an import token nor an author session is present', async () => {
    const response = await POST(new Request('https://example.test/api/admin/arts/uploads', { method: 'POST' }));

    expect(response.status).toBe(401);
  });
});
