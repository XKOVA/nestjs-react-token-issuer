import { describe, expect, it } from 'vitest';
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createHolderService } from '../../apps/api/src/holder/service.js';
import { holderFixture } from '../support/holder-fixture.js';

describe('HT19 actual server alpha.11 holder transport with controlled HTTP only', () => {
  it('uses the separate tenant principal and exact selected-token read without member/workforce identity headers', async () => {
    const f = holderFixture();
    let calls = 0;
    const { transfers } = createHolderService(
      f.settings,
      {} as pg.Pool,
      async (url, init) => {
        calls++;
        const target = new URL(String(url));
        expect(target.origin).toBe(f.settings.apiUrl);
        expect(target.pathname).toBe(
          `/v1/tokenization/tokens/${f.settings.tokenId}`,
        );
        const headers = new Headers(init?.headers);
        expect(headers.get('Authorization')).toBe(
          `Bearer ${f.settings.relayApiKey}`,
        );
        for (const header of [
          'X-Member-Session-Id',
          'X-Account-Holder-Id',
          'X-XKOVA-Publishable-Key',
          'X-Workforce-Session',
          'X-XKOVA-Workforce-Key',
          'X-XKOVA-Workforce-Request',
          'X-XKOVA-Human-Authorization',
          'X-OIDC-ID-Token',
        ])
          expect(headers.has(header)).toBe(false);
        return Response.json(
          {
            code: 'fixture-denied',
            message: 'Controlled selected-token denial',
            correlation_id: randomUUID(),
          },
          { status: 403 },
        );
      },
    );
    await expect(transfers.workspace(f.member)).rejects.toThrow();
    expect(calls).toBe(1);
  });
});
