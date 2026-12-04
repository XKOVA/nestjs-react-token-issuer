import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { XKOVAApiError } from '@xkova/sdk';
import { isXKOVAMemberSessionTerminalError } from '@xkova/sdk/member-bff';
import { ZodError } from 'zod';
import {
  LOCAL_FAILURE_CODE,
  LOCAL_FAILURE_MESSAGE,
  LOCAL_RETRY_AFTER_SECONDS,
  isClientAborted,
  isLocalCapacityFailure,
  validRetryAfter,
  writeRequestFailure,
} from '../persistence/request-failure.js';

export const SESSION_ENDED_MESSAGE = 'Your session ended. Sign in again.';
export const UPSTREAM_UNAVAILABLE_MESSAGE =
  'This information is temporarily unavailable. Wait before refreshing.';

/**
 * The XKOVA member session behind this holder session has ended and cannot be extended: XKOVA refused it
 * during resolution or refresh, a refresh reported no time left, or its known expiry has passed. A
 * customer-OIDC session lasts only as long as the provider ID token that created it; the holder signs in
 * with the provider again. Mapped to 401 SESSION_ENDED, never to an upstream 502.
 */
export class HolderSessionEndedError extends Error {
  readonly code = 'member_session_ended';
  constructor() {
    super('The holder session ended');
    this.name = 'HolderSessionEndedError';
  }
}

/**
 * XKOVA rejected the member session itself (revoked, expired, replayed or inactive), or it has ended. Uses the
 * SDK's `isXKOVAMemberSessionTerminalError` rather than matching codes or text; principal, network and
 * server failures are not session ends.
 */
export function isHolderSessionEnded(error: unknown) {
  return (
    error instanceof HolderSessionEndedError ||
    isXKOVAMemberSessionTerminalError(error)
  );
}

export { trackClientAbort } from '../persistence/request-failure.js';

/** Platform pass-through availability failure; its Retry-After is forwarded only when well formed. */
export function isUpstreamUnavailable(error: unknown) {
  return (
    error instanceof XKOVAApiError &&
    error.status === 503 &&
    error.code === 'service_unavailable'
  );
}

export const WALLET_MONITORING_MESSAGE =
  'XKOVA is still preparing this wallet on the selected chain. Wait, refresh, then continue the same saved transfer.';
/** XKOVA refused an action while the selected chain's wallet monitoring catches up (503 with Retry-After). */
export function isWalletMonitoringNotReady(error: unknown) {
  return (
    error instanceof XKOVAApiError &&
    error.status === 503 &&
    error.code === 'wallet_monitoring_not_ready'
  );
}

/**
 * Projects bounded SDK machine codes for exact policy diagnostics, never raw upstream text/details.
 * A code is not proof of no effect or a terminal operation; callers must read the retained work.
 * Local pool, lock, statement and in-process wait bounds are a retryable 503 (`LOCAL_STATE_BUSY`) that
 * makes no claim about any upstream operation. A member-session 401 is `SESSION_ENDED`; a platform
 * `service_unavailable` is 503 `UPSTREAM_UNAVAILABLE` with its well-formed Retry-After.
 */
export function holderErrorProjection(error: unknown) {
  if (!(error instanceof HttpException) && isLocalCapacityFailure(error))
    return {
      status: 503,
      body: { code: LOCAL_FAILURE_CODE, message: LOCAL_FAILURE_MESSAGE },
      retryAfterSeconds: LOCAL_RETRY_AFTER_SECONDS,
    };
  if (isHolderSessionEnded(error))
    return {
      status: 401,
      body: { code: 'SESSION_ENDED', message: SESSION_ENDED_MESSAGE },
      sessionEnded: true as const,
    };
  if (isWalletMonitoringNotReady(error)) {
    const retryAfter = validRetryAfter((error as XKOVAApiError).retryAfter);
    return {
      status: 503,
      body: {
        code: 'WALLET_MONITORING_NOT_READY',
        message: WALLET_MONITORING_MESSAGE,
      },
      ...(retryAfter ? { retryAfter } : {}),
    };
  }
  if (isUpstreamUnavailable(error)) {
    const retryAfter = validRetryAfter((error as XKOVAApiError).retryAfter);
    return {
      status: 503,
      body: {
        code: 'UPSTREAM_UNAVAILABLE',
        message: UPSTREAM_UNAVAILABLE_MESSAGE,
      },
      ...(retryAfter ? { retryAfter } : {}),
    };
  }
  const status =
    error instanceof ZodError
      ? 400
      : error instanceof HttpException
        ? error.getStatus()
        : error instanceof XKOVAApiError &&
            [401, 403, 404, 409, 422, 429].includes(error.status)
          ? error.status
          : 502;
  const upstreamCode =
    error instanceof XKOVAApiError &&
    /^[a-z][a-z0-9_]{0,79}$/.test(error.code) &&
    !/^(?:xkv_|xwfs_|xwfr_|xwfa_|eyj)/.test(error.code)
      ? error.code
      : undefined;
  return {
    status,
    body: {
      code: `HOLDER_HTTP_${status}`,
      ...(upstreamCode ? { upstreamCode } : {}),
      message:
        error instanceof HttpException
          ? error.message
          : error instanceof ZodError
            ? 'Unexpected or invalid holder request fields'
            : 'The upstream outcome could not be verified. Read the saved transfer before retrying.',
    },
  };
}

/** Holder HTTP filter: bounded projection plus one structured, nonsecret line per failed request. */
@Catch()
export class HolderErrors implements ExceptionFilter {
  constructor(
    private readonly write: (line: string) => void = (line) =>
      process.stderr.write(line),
    private readonly endSession?: (
      cookie: string | undefined,
    ) => Promise<string | undefined>,
  ) {}
  async catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const projection = holderErrorProjection(error);
    const requestId = response.getHeader('X-Request-Id');
    if (isClientAborted(request)) {
      // The browser left before this request finished. A late failure is not an upstream fault and nobody can
      // receive a response: record it once as an abandoned request and send nothing (never a 502).
      writeRequestFailure(this.write, request, {
        status: 499,
        failure: 'client_aborted',
        error,
        requestId,
      });
      if ('sessionEnded' in projection && this.endSession)
        await this.endSession(request.headers?.cookie).catch(() => undefined);
      return;
    }
    writeRequestFailure(this.write, request, {
      status: projection.status,
      failure:
        'retryAfterSeconds' in projection
          ? 'local'
          : 'sessionEnded' in projection
            ? 'session'
            : error instanceof HttpException || error instanceof ZodError
              ? 'request'
              : 'upstream',
      error,
      requestId,
    });
    if ('retryAfterSeconds' in projection)
      response.setHeader('Retry-After', String(projection.retryAfterSeconds));
    if ('retryAfter' in projection && projection.retryAfter)
      response.setHeader('Retry-After', projection.retryAfter);
    // Synchronous for every other failure; an ended session first deletes its local record.
    if ('sessionEnded' in projection && this.endSession) {
      try {
        const cleared = await this.endSession(request.headers?.cookie);
        if (cleared) response.setHeader('Set-Cookie', cleared);
      } catch {
        /* The 401 still sends the holder to sign in; the record expires on its own. */
      }
    }
    response.status(projection.status).json({ ...projection.body, requestId });
  }
}
