import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArgumentsHost } from '@nestjs/common';
import { XKOVAApiError } from '@xkova/sdk';
import { WorkforceErrors } from '../../apps/api/src/sandbox/errors.js';
import {
  HolderErrors,
  HolderSessionEndedError,
} from '../../apps/api/src/holder/errors.js';
import {
  WorkforceBindingError,
  WorkforceSessionEndedError,
} from '../../apps/api/src/auth/workforce.js';
import {
  MUTATION_TIMEOUT_MS,
  READ_TIMEOUT_MS,
  WorkforceRequestError,
  WorkforceRequestInterrupted,
  workforceRequest,
} from '../../apps/web/src/sandbox/client.js';
import {
  isInterruptedMutation,
  isSessionEnded,
  isTransientReadFailure,
} from '../../apps/web/src/sandbox/recovery.js';
import {
  HolderRequestFailure,
  HolderRequestInterrupted,
  holderRequest,
} from '../../apps/web/src/holder/client.js';
import { z } from 'zod';
import { sessionEndsAt } from '../../apps/api/src/holder/member-auth.js';
import { isHolderSessionEnded } from '../../apps/api/src/holder/errors.js';
import { XKOVAMemberSessionEndedError } from '@xkova/sdk/member-bff';

type Filter = { catch(error: unknown, host: ArgumentsHost): unknown };
/** Runs an exception filter against a minimal synthetic Express request/response pair. */
async function run(
  filter: Filter,
  error: unknown,
  path = '/api/workforce/workspace',
  aborted = false,
) {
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
    path,
    route: { path },
    headers: { cookie: '__Host-session=opaque-reference' },
    socket: { destroyed: aborted },
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  await filter.catch(error, host);
  return { ...result, lines: lines.map((line) => JSON.parse(line)) };
}
const upstream = (status: number, code: string, retryAfter?: string) =>
  new XKOVAApiError({
    code,
    status,
    message: 'private upstream detail',
    correlationId: 'corr-1',
    ...(retryAfter ? { retryAfter } : {}),
  });

describe('ended sessions and platform unavailability', () => {
  it('maps an ended staff session to 401 SESSION_ENDED and blocks the local session once', async () => {
    for (const error of [
      upstream(401, 'workforce_auth_session_revoked'),
      new WorkforceSessionEndedError(),
    ]) {
      const ended = vi.fn(async () => 'cleared-cookie');
      const result = await run(new WorkforceErrors(() => {}, ended), error);
      expect(result.status).toBe(401);
      expect(result.body).toMatchObject({
        code: 'SESSION_ENDED',
        message: 'Your session ended. Sign in again.',
      });
      expect(result.headers['Set-Cookie']).toBe('cleared-cookie');
      expect(ended).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(result.body)).not.toContain('private');
    }
  });
  it('keeps a registration or identity binding mismatch a 502 with its own code, never session ended', async () => {
    const lines: string[] = [];
    const ended = vi.fn(async () => 'cleared-cookie');
    for (const path of ['/api/workforce/workspace', '/api/workforce/login']) {
      const result = await run(
        new WorkforceErrors((line) => lines.push(line), ended),
        new WorkforceBindingError(),
        path,
      );
      expect(result.status).toBe(502);
      expect(result.body).toMatchObject({ code: 'WORKFORCE_BINDING_MISMATCH' });
      expect(String(result.body!.message)).toMatch(/configuration/);
      expect(result.headers['Set-Cookie']).toBeUndefined();
    }
    expect(ended).not.toHaveBeenCalled();
    expect(lines.map((line) => JSON.parse(line).failure)).toEqual([
      'configuration',
      'configuration',
    ]);
  });
  it('records a failure after the browser aborted as abandoned, sends nothing and never claims upstream', async () => {
    for (const make of [
      (write: (l: string) => void) => new WorkforceErrors(write),
      (write: (l: string) => void) => new HolderErrors(write),
    ]) {
      const lines: string[] = [];
      const result = await run(
        make((line) => lines.push(line)),
        new Error('late upstream failure'),
        '/api/workforce/workspace',
        true,
      );
      expect(result.status).toBeUndefined();
      expect(result.body).toBeUndefined();
      expect(lines.map((line) => JSON.parse(line))).toEqual([
        expect.objectContaining({ status: 499, failure: 'client_aborted' }),
      ]);
    }
  });
  it('maps a locally detected holder session end to 401 SESSION_ENDED with a cleared cookie', async () => {
    const ended = vi.fn(async () => 'cleared-cookie');
    const result = await run(
      new HolderErrors(() => {}, ended),
      new HolderSessionEndedError(),
      '/api/holder/workspace',
    );
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({ code: 'SESSION_ENDED' });
    expect(result.headers['Set-Cookie']).toBe('cleared-cookie');
  });
  it('a staff permission denial keeps its status and the session', async () => {
    // A permission denial keeps its status and the session.
    const denied = vi.fn(async () => 'cleared-cookie');
    const forbidden = await run(
      new WorkforceErrors(() => {}, denied),
      upstream(403, 'forbidden'),
    );
    expect(forbidden.status).toBe(403);
    expect(denied).not.toHaveBeenCalled();
  });
  it('maps a rejected member session to 401 SESSION_ENDED and deletes the holder session', async () => {
    const ended = vi.fn(async () => 'cleared-cookie');
    const result = await run(
      new HolderErrors(() => {}, ended),
      upstream(401, 'member_auth_session_revoked'),
      '/api/holder/workspace',
    );
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({ code: 'SESSION_ENDED' });
    expect(result.headers['Set-Cookie']).toBe('cleared-cookie');
    expect(ended).toHaveBeenCalledTimes(1);
  });
  it('maps platform service_unavailable to 503 UPSTREAM_UNAVAILABLE with a well-formed Retry-After only', async () => {
    for (const filter of [
      new WorkforceErrors(() => {}),
      new HolderErrors(() => {}),
    ]) {
      const ok = await run(filter, upstream(503, 'service_unavailable', '7'));
      expect(ok.status).toBe(503);
      expect(ok.body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
      expect(ok.headers['Retry-After']).toBe('7');
      const bad = await run(
        filter,
        upstream(503, 'service_unavailable', 'soon<script>'),
      );
      expect(bad.status).toBe(503);
      expect(bad.headers['Retry-After']).toBeUndefined();
      // Other 503 codes keep the upstream 502 projection.
      expect((await run(filter, upstream(503, 'fixture_denied'))).status).toBe(
        502,
      );
    }
  });
});

describe('browser request budgets and interruption', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const hanging: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      ),
    );
  it('gives reads 20 seconds and mutations 60 seconds, then reports an interruption without retrying', async () => {
    expect(READ_TIMEOUT_MS).toBe(20_000);
    expect(MUTATION_TIMEOUT_MS).toBe(60_000);
    vi.useFakeTimers();
    const calls = vi.fn(hanging);
    const read = workforceRequest('/api/workforce/workspace', {
      fetchImpl: calls,
    });
    const readOutcome = read.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(19_999);
    let settled = false;
    void readOutcome.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const readError = await readOutcome;
    expect(readError).toBeInstanceOf(WorkforceRequestInterrupted);
    expect(isTransientReadFailure(readError)).toBe(true);
    expect(isInterruptedMutation(readError)).toBe(false);
    const write = workforceRequest('/api/workforce/commands', {
      body: {},
      csrf: 'x'.repeat(24),
      fetchImpl: calls,
    }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(59_999);
    let written = false;
    void write.then(() => (written = true));
    await Promise.resolve();
    expect(written).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const writeError = await write;
    expect(isInterruptedMutation(writeError)).toBe(true);
    expect(calls).toHaveBeenCalledTimes(2);
  });
  it('rethrows the caller abort unchanged and classifies an ended session and transient 503s', async () => {
    const abort = new AbortController();
    const pending = workforceRequest('/api/workforce/workspace', {
      fetchImpl: hanging,
      signal: abort.signal,
    }).catch((error: unknown) => error);
    abort.abort();
    expect(((await pending) as Error).name).toBe('AbortError');
    const answer =
      (status: number, code: string, headers: Record<string, string> = {}) =>
      async () =>
        Response.json({ code, message: 'safe' }, { status, headers });
    const ended = await workforceRequest('/api/workforce/workspace', {
      fetchImpl: answer(401, 'SESSION_ENDED'),
    }).catch((error: unknown) => error);
    expect(ended).toBeInstanceOf(WorkforceRequestError);
    expect(isSessionEnded(ended)).toBe(true);
    expect((ended as Error).message).toBe('Your session ended. Sign in again.');
    const unavailable = await workforceRequest('/api/workforce/workspace', {
      fetchImpl: answer(503, 'UPSTREAM_UNAVAILABLE', { 'Retry-After': '3' }),
    }).catch((error: unknown) => error);
    expect(isTransientReadFailure(unavailable)).toBe(true);
    expect((unavailable as WorkforceRequestError).retryAfterMs).toBe(3000);
  });
  it('holder requests use the same budgets and keep failure messages', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(hanging));
    const write = holderRequest('/holder/transfers', z.unknown(), {
      data: {},
      csrf: 'x',
    }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await write;
    expect(error).toBeInstanceOf(HolderRequestInterrupted);
    expect((error as HolderRequestInterrupted).mutation).toBe(true);
    vi.useRealTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            code: 'SESSION_ENDED',
            message: 'Your session ended. Sign in again.',
          },
          { status: 401 },
        ),
      ),
    );
    const ended = await holderRequest('/holder/workspace', z.unknown()).catch(
      (failure: unknown) => failure,
    );
    expect(ended).toBeInstanceOf(HolderRequestFailure);
    expect((ended as HolderRequestFailure).status).toBe(401);
    expect((ended as Error).message).toBe('Your session ended. Sign in again.');
  });
});

describe('provider-bound holder session lifetime', () => {
  it('uses the earlier of the XKOVA and application expiry as the real end', () => {
    expect(sessionEndsAt({ expiresAt: 1000, applicationExpiresAt: 5000 })).toBe(
      1000,
    );
    expect(sessionEndsAt({ expiresAt: 9000, applicationExpiresAt: 5000 })).toBe(
      5000,
    );
  });
  it('treats only SDK terminal member-session errors as a session end', async () => {
    expect(
      isHolderSessionEnded(
        new XKOVAMemberSessionEndedError(
          'XKOVA member refresh returned an ended session',
        ),
      ),
    ).toBe(true);
    for (const code of [
      'member_auth_session_revoked',
      'member_auth_refresh_replay_detected',
      'member_auth_token_expired',
    ])
      expect(isHolderSessionEnded(upstream(401, code))).toBe(true);
    // Principal, network and server failures must not end the holder session.
    expect(
      isHolderSessionEnded(upstream(401, 'member_auth_principal_invalid')),
    ).toBe(false);
    expect(isHolderSessionEnded(upstream(502, 'bad_gateway'))).toBe(false);
    expect(
      isHolderSessionEnded(
        new Error('XKOVA member refresh returned an invalid expiry'),
      ),
    ).toBe(false);
    const ended = vi.fn(async () => 'cleared-cookie');
    const result = await run(
      new HolderErrors(() => {}, ended),
      new XKOVAMemberSessionEndedError('ended'),
      '/api/holder/workspace',
    );
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({ code: 'SESSION_ENDED' });
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
