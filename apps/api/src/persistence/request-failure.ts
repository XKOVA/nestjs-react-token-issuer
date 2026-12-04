import type { Request, Response } from 'express';
import pg from 'pg';
import { XKOVAApiError } from '@xkova/sdk';
import { LocalLockTimeoutError } from './local-lock.js';

/** PostgreSQL classes that mean local capacity or a bounded local wait, not a failed upstream operation. */
const LOCAL_DATABASE_CODES = new Set([
  '55P03', // lock_not_available (lock_timeout)
  '57014', // query_canceled (statement_timeout)
  '53300', // too_many_connections
  '40P01', // deadlock_detected
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
]);
const POOL_TIMEOUT_MESSAGES = new Set([
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
]);
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,80}$/;
const SAFE_CORRELATION = /^[A-Za-z0-9_-]{1,80}$/;
/** Never log a value that looks like a key, session credential or token, even when it arrives as a code. */
const CREDENTIAL_LIKE = /^(?:xkv_|xkova_|xwfs_|xwfr_|xwfa_|eyj)/i;

/** Seconds a browser should wait before retrying after a local capacity failure. */
export const LOCAL_RETRY_AFTER_SECONDS = 2;
export const LOCAL_FAILURE_CODE = 'LOCAL_STATE_BUSY';
export const LOCAL_FAILURE_MESSAGE =
  'The application could not reach its local state in time. Wait a moment, refresh the existing state, then retry.';

/** True only for starter-side pool, lock and statement bounds; such a failure says nothing about XKOVA. */
export function isLocalCapacityFailure(error: unknown): boolean {
  if (error instanceof LocalLockTimeoutError) return true;
  if (error instanceof pg.DatabaseError)
    return (
      !!error.code &&
      (LOCAL_DATABASE_CODES.has(error.code) || error.code.startsWith('08'))
    );
  return error instanceof Error && POOL_TIMEOUT_MESSAGES.has(error.message);
}

const CLIENT_ABORTED = Symbol('clientAborted');
/**
 * Records when the browser closes the connection before this response finished (the person left the page or
 * the browser aborted the request). Register once per request, before any handler runs.
 */
export function trackClientAbort(request: Request, response: Response) {
  response.once('close', () => {
    if (!response.writableFinished)
      (request as unknown as Record<symbol, boolean>)[CLIENT_ABORTED] = true;
  });
}
/** True when nobody is waiting for this response any more, so a late failure is not an upstream fault. */
export function isClientAborted(request: Request) {
  return (
    (request as unknown as Record<symbol, boolean | undefined>)[
      CLIENT_ABORTED
    ] === true || request.socket?.destroyed === true
  );
}

/** A platform Retry-After is forwarded only as delta-seconds or an exact IMF-fixdate. */
export function validRetryAfter(value: string | undefined) {
  return value &&
    (/^\d{1,10}$/.test(value) ||
      (Number.isFinite(Date.parse(value)) &&
        new Date(value).toUTCString() === value))
    ? value
    : undefined;
}

const safe = (value: string | undefined) =>
  value && SAFE_CODE.test(value) && !CREDENTIAL_LIKE.test(value)
    ? value
    : undefined;

/** Bounded, nonsecret classification. Never includes messages, bodies, headers, cookies or tokens. */
export function describeFailure(error: unknown) {
  const errorClass =
    error instanceof Error ? error.constructor.name || 'Error' : typeof error;
  const code = safe(
    error instanceof XKOVAApiError ||
      error instanceof LocalLockTimeoutError ||
      error instanceof pg.DatabaseError
      ? error.code
      : error instanceof Error && POOL_TIMEOUT_MESSAGES.has(error.message)
        ? 'pool_connect_timeout'
        : typeof (error as { code?: unknown } | null)?.code === 'string'
          ? (error as { code: string }).code
          : undefined,
  );
  return {
    errorClass: safe(errorClass) ?? 'Unknown',
    ...(code ? { code } : {}),
    ...(error instanceof XKOVAApiError
      ? {
          upstreamStatus: error.status,
          ...(SAFE_CORRELATION.test(error.correlationId ?? '')
            ? { correlationId: error.correlationId }
            : {}),
        }
      : {}),
  };
}

/**
 * Writes exactly one structured line for a failed request: method, matched route pattern (never the
 * concrete path, which can carry references), status, failure class and safe identifiers only.
 * Logging failures are swallowed so they can never replace the response.
 */
export function writeRequestFailure(
  write: (line: string) => void,
  request: Request,
  input: {
    status: number;
    failure:
      | 'local'
      | 'request'
      | 'session'
      | 'configuration'
      | 'upstream'
      | 'client_aborted';
    error: unknown;
    requestId?: unknown;
  },
) {
  try {
    const routePath = (request.route as { path?: unknown } | undefined)?.path;
    write(
      `${JSON.stringify({
        event: 'request_failed',
        method: request.method,
        route:
          typeof routePath === 'string'
            ? `${request.baseUrl ?? ''}${routePath}`
            : 'unmatched',
        status: input.status,
        failure: input.failure,
        ...describeFailure(input.error),
        ...(typeof input.requestId === 'string'
          ? { requestId: input.requestId }
          : {}),
      })}\n`,
    );
  } catch {
    /* Logging must never replace the response. */
  }
}
