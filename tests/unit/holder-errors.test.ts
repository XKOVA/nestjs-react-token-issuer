import { expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { XKOVAApiError } from '@xkova/sdk';
import pg from 'pg';
import { z } from 'zod';
import { holderErrorProjection } from '../../apps/api/src/holder/errors.js';

const upstream = (code: string, status = 422) =>
  new XKOVAApiError({
    code,
    status,
    message: 'PRIVATE_UPSTREAM_MESSAGE',
    correlationId: 'PRIVATE_CORRELATION',
    details: { secret: 'PRIVATE_DETAILS' },
  });
it('keeps a bounded SDK machine code separate from generic safe failure text and terminal outcome', () => {
  const result = holderErrorProjection(upstream('synthetic_policy_denied'));
  expect(result).toEqual({
    status: 422,
    body: {
      code: 'HOLDER_HTTP_422',
      upstreamCode: 'synthetic_policy_denied',
      message:
        'The upstream outcome could not be verified. Read the saved transfer before retrying.',
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|terminal|no_effect/);
});
it('omits oversized, credential-like and non-machine error codes without echoing details', () => {
  for (const code of [
    'xkv_test_synthetic_secret',
    'xwfs_synthetic_secret',
    'eyjsynthetic',
    'PRIVATE MESSAGE',
    'x'.repeat(81),
    '<script>',
  ]) {
    const result = holderErrorProjection(upstream(code));
    expect(result.body).not.toHaveProperty('upstreamCode');
    expect(JSON.stringify(result)).not.toContain(code);
  }
});
it('preserves safe local validation and unknown-upstream status boundaries', () => {
  expect(
    holderErrorProjection(new BadRequestException('Check the exact amount'))
      .status,
  ).toBe(400);
  const parsed = z.string().safeParse(42);
  if (parsed.success) throw new Error('Expected synthetic validation failure');
  expect(holderErrorProjection(parsed.error).status).toBe(400);
  expect(holderErrorProjection(upstream('synthetic_failure', 503)).status).toBe(
    502,
  );
});
it('maps local pool, lock and statement bounds to a retryable 503 instead of an upstream failure', () => {
  const lock = new pg.DatabaseError(
    'canceling statement due to lock timeout',
    0,
    'error',
  );
  lock.code = '55P03';
  const statement = new pg.DatabaseError(
    'canceling statement due to statement timeout',
    0,
    'error',
  );
  statement.code = '57014';
  for (const error of [
    lock,
    statement,
    new Error('timeout exceeded when trying to connect'),
  ]) {
    const result = holderErrorProjection(error);
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('LOCAL_STATE_BUSY');
    expect(result.body.message).not.toMatch(/upstream/i);
    expect(result).toMatchObject({ retryAfterSeconds: 2 });
  }
});
