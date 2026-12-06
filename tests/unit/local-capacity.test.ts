import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { HttpException, type ArgumentsHost } from '@nestjs/common';
import { ZodError } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import { WorkforceErrors } from '../../apps/api/src/sandbox/errors.js';
import { HolderErrors } from '../../apps/api/src/holder/errors.js';
import {
  HumanActionRequired,
  StaffWalletProvisioningPending,
} from '../../apps/api/src/sandbox/work-state.js';
import {
  KeyedMutex,
  LocalLockTimeoutError,
} from '../../apps/api/src/persistence/local-lock.js';

type Filter = { catch(error: unknown, host: ArgumentsHost): void };
/** Runs an exception filter against a minimal synthetic Express request/response pair. */
function run(make: (write: (line: string) => void) => Filter, error: unknown) {
  const lines: string[] = [];
  const result: {
    status?: number;
    body?: Record<string, unknown>;
    headers: Record<string, string>;
  } = { headers: { 'X-Request-Id': 'req-1' } };
  const response = {
    getHeader: (name: string) => result.headers[name],
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      result.body = body;
      return this;
    },
  };
  const request = {
    method: 'GET',
    baseUrl: '',
    path: '/api/workforce/work/secret-looking-id',
    route: { path: '/api/workforce/work/:reference' },
    headers: { cookie: '__Host-token-issuer-workforce=opaque-reference' },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  make((line) => lines.push(line)).catch(error, host);
  return { ...result, lines: lines.map((line) => JSON.parse(line)) };
}
const workforce = (error: unknown) =>
  run((write) => new WorkforceErrors(write), error);
const holder = (error: unknown) =>
  run((write) => new HolderErrors(write), error);
function databaseError(code: string) {
  const error = new pg.DatabaseError('synthetic local bound', 0, 'error');
  error.code = code;
  return error;
}

describe('starter request-failure mapping and bounded logging', () => {
  it('maps pool connect, lock, statement and in-process waits to a retryable local 503 in both apps', () => {
    for (const filter of [workforce, holder])
      for (const [error, code] of [
        [
          new Error('timeout exceeded when trying to connect'),
          'pool_connect_timeout',
        ],
        [databaseError('55P03'), '55P03'],
        [databaseError('57014'), '57014'],
        [new LocalLockTimeoutError(), 'local_lock_timeout'],
      ] as const) {
        const result = filter(error);
        expect(result.status).toBe(503);
        expect(result.body).toMatchObject({
          code: 'LOCAL_STATE_BUSY',
          requestId: 'req-1',
        });
        expect(String(result.body!.message)).not.toMatch(/upstream/i);
        expect(result.headers['Retry-After']).toBe('2');
        expect(result.lines).toEqual([
          expect.objectContaining({
            event: 'request_failed',
            method: 'GET',
            route: '/api/workforce/work/:reference',
            status: 503,
            failure: 'local',
            code,
            requestId: 'req-1',
          }),
        ]);
      }
  });
  it('keeps upstream, HTTP and staff workflow responses unchanged and logs only safe identifiers', () => {
    const upstream = workforce(
      new XKOVAApiError({
        code: 'internal_error',
        message: 'private upstream detail',
        status: 500,
        correlationId: 'corr-123',
      }),
    );
    expect(upstream.status).toBe(502);
    expect(upstream.body).toMatchObject({ code: 'HTTP_502' });
    expect(upstream.headers['Retry-After']).toBeUndefined();
    expect(upstream.lines).toEqual([
      {
        event: 'request_failed',
        method: 'GET',
        route: '/api/workforce/work/:reference',
        status: 502,
        failure: 'upstream',
        errorClass: 'XKOVAApiError',
        code: 'internal_error',
        upstreamStatus: 500,
        correlationId: 'corr-123',
        requestId: 'req-1',
      },
    ]);
    expect(JSON.stringify(upstream.lines)).not.toMatch(
      /private upstream detail|opaque-reference|secret-looking-id/,
    );
    const denied = workforce(
      new XKOVAApiError({
        code: 'xkv_test_looks_like_a_key',
        message: 'private',
        status: 409,
        correlationId: 'corr-456',
      }),
    );
    expect(denied.status).toBe(409);
    expect(JSON.stringify(denied.lines)).not.toContain('xkv_test_');
    const pending = workforce(new StaffWalletProvisioningPending('work-1', 1));
    expect(pending.status).toBe(503);
    expect(pending.headers['Retry-After']).toBe('1');
    expect(pending.body).toMatchObject({
      code: 'STAFF_MPC_PROVISIONING_PENDING',
      workReference: 'work-1',
    });
    expect(pending.lines[0]).toMatchObject({ failure: 'request' });
    const human = workforce(new HumanActionRequired('work-2'));
    expect(human.status).toBe(409);
    expect(human.body).toMatchObject({
      code: 'HUMAN_AUTHORIZATION_REQUIRED',
      workReference: 'work-2',
    });
    expect(workforce(new HttpException('Not here', 404)).body).toMatchObject({
      code: 'HTTP_404',
      message: 'Not here',
    });
    expect(workforce(new ZodError([])).status).toBe(400);
    const other = workforce(
      new Error('Cannot replace a missing helper record'),
    );
    expect(other.status).toBe(502);
    expect(JSON.stringify(other.lines)).not.toContain('missing helper record');
    const holderUpstream = holder(
      new XKOVAApiError({
        code: 'synthetic_policy_denied',
        message: 'private',
        status: 422,
        correlationId: 'corr-789',
      }),
    );
    expect(holderUpstream.status).toBe(422);
    expect(holderUpstream.body).toMatchObject({
      code: 'HOLDER_HTTP_422',
      upstreamCode: 'synthetic_policy_denied',
      requestId: 'req-1',
    });
    expect(holderUpstream.lines[0]).toMatchObject({
      status: 422,
      failure: 'upstream',
      upstreamStatus: 422,
    });
  });
  it('queues same-key work in process, isolates other keys and bounds the wait', async () => {
    const mutex = new KeyedMutex(50);
    const order: string[] = [];
    let release!: () => void;
    const first = mutex.run('a', async () => {
      order.push('first');
      await new Promise<void>((resolve) => (release = resolve));
    });
    const timedOut = mutex.run('a', async () => order.push('never'));
    const other = mutex.run('b', async () => order.push('other'));
    await expect(timedOut).rejects.toBeInstanceOf(LocalLockTimeoutError);
    await other;
    const third = mutex.run('a', async () => order.push('third'));
    release();
    await first;
    await third;
    expect(order).toEqual(['first', 'other', 'third']);
  });
});
