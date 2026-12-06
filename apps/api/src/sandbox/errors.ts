import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { XKOVAApiError, hasErrorCode, isStepUpRequired } from '@xkova/sdk';
import {
  HumanActionRequired,
  StaffWalletProvisioningPending,
  ExistingWorkUnresolved,
} from './work-state.js';
import {
  WorkforceBindingError,
  WorkforceSessionEndedError,
} from '../auth/workforce.js';
import {
  DeployQueueBlocked,
  RegistryWireRequired,
  isSymbolReserved,
  safeNonceBlocked,
} from './registry-wire.js';
import {
  LOCAL_FAILURE_CODE,
  LOCAL_FAILURE_MESSAGE,
  LOCAL_RETRY_AFTER_SECONDS,
  isClientAborted,
  isLocalCapacityFailure,
  writeRequestFailure,
} from '../persistence/request-failure.js';

export const UPSTREAM_FAILURE_MESSAGE =
  'The upstream outcome could not be verified. Read the existing state before retrying.';
export const SESSION_ENDED_MESSAGE = 'Your session ended. Sign in again.';
export const BINDING_MISMATCH_MESSAGE =
  'This staff session does not match the configured application registration. Ask the administrator to check the application configuration.';
export const UPSTREAM_UNAVAILABLE_MESSAGE =
  'This information is temporarily unavailable. Wait before refreshing.';
export const BUILD_BLOCKED_MESSAGE =
  'XKOVA refused this token operation because an earlier entry on the same Control Safe is unsigned or unexecuted. Nothing was reserved. Sign and execute, or cancel, the named entries in nonce order, then prepare the operation again.';
export const SYMBOL_RESERVED_MESSAGE =
  'XKOVA refused this symbol because a registered asset on the selected network uses it. Read the saved request receipt to close it, then prepare a new deployment with a different symbol.';

/**
 * The staff session itself ended: a workforce-session 401 on a resource call, or the starter determined it
 * ended (`WorkforceSessionEndedError`: the published helper ended it during resolution, or its expiry passed).
 * A `WorkforceBindingError` (registration or identity mismatch) is deliberately NOT included: telling staff
 * "session ended" for a configuration fault would mislead, so it stays a 502 with its own code, as in Treasury.
 * Resource-level 403 permission denials are not included either.
 */
export function isStaffSessionEnded(error: unknown) {
  return (
    error instanceof WorkforceSessionEndedError ||
    (error instanceof XKOVAApiError &&
      error.status === 401 &&
      error.code.startsWith('workforce_'))
  );
}

/** Platform pass-through availability failure; its Retry-After is forwarded only when well formed. */
export function isUpstreamUnavailable(error: unknown) {
  return hasErrorCode(error, 'service_unavailable') && error.status === 503;
}

/**
 * Staff sandbox error projection. Pool, lock, statement and in-process wait bounds are a retryable local
 * 503 (`LOCAL_STATE_BUSY`, `Retry-After: 2`), never an upstream claim. An ended staff session is 401
 * `SESSION_ENDED`: the `endSession` hook blocks the local record and returns the cleared cookie. A platform
 * `service_unavailable` is 503 `UPSTREAM_UNAVAILABLE`. Other upstream 4xx statuses pass through, other
 * non-HTTP errors keep the upstream 502. Every failed request writes one bounded structured line.
 */
@Catch()
export class WorkforceErrors implements ExceptionFilter {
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
    const local = isLocalCapacityFailure(error);
    const ended = isStaffSessionEnded(error);
    const unavailable = isUpstreamUnavailable(error);
    const blocked =
      error instanceof DeployQueueBlocked
        ? error.blocked
        : safeNonceBlocked(error);
    const symbolReserved = isSymbolReserved(error);
    const upstreamStatus =
      error instanceof XKOVAApiError &&
      [401, 403, 404, 409, 422, 429].includes(error.status);
    const status =
      error instanceof ZodError
        ? 400
        : error instanceof HttpException
          ? error.getStatus()
          : ended
            ? 401
            : upstreamStatus
              ? (error as XKOVAApiError).status
              : local || unavailable
                ? 503
                : 502;
    const requestId = response.getHeader('X-Request-Id');
    if (isClientAborted(request)) {
      // The browser left before this request finished: record it once, send nothing, never claim upstream.
      writeRequestFailure(this.write, request, {
        status: 499,
        failure: 'client_aborted',
        error,
        requestId,
      });
      if (ended && this.endSession)
        await this.endSession(request.headers?.cookie).catch(() => undefined);
      return;
    }
    writeRequestFailure(this.write, request, {
      status,
      failure: local
        ? 'local'
        : error instanceof HttpException || error instanceof ZodError
          ? 'request'
          : ended
            ? 'session'
            : error instanceof WorkforceBindingError
              ? 'configuration'
              : 'upstream',
      error,
      requestId,
    });
    if (error instanceof StaffWalletProvisioningPending) {
      if (error.retryAfterSeconds !== undefined)
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
    } else if (local)
      response.setHeader('Retry-After', String(LOCAL_RETRY_AFTER_SECONDS));
    else if (unavailable && error instanceof XKOVAApiError) {
      const retryAfter = error.retryAfterSeconds;
      if (retryAfter !== undefined)
        response.setHeader('Retry-After', String(retryAfter));
    }
    if (isStepUpRequired(error)) {
      response.status(403).json({
        code: error.code,
        message: error.details?.recent_sign_in_required
          ? 'Sign in again with your staff identity before resuming the saved action.'
          : 'Complete the required stronger authentication before resuming the saved action.',
        requestId,
      });
      return;
    }
    const body = {
      code:
        error instanceof StaffWalletProvisioningPending
          ? 'STAFF_MPC_PROVISIONING_PENDING'
          : error instanceof HumanActionRequired
            ? 'HUMAN_AUTHORIZATION_REQUIRED'
            : blocked
              ? 'TOKEN_BUILD_BLOCKED'
              : symbolReserved
                ? 'TOKEN_SYMBOL_RESERVED'
                : error instanceof RegistryWireRequired
                  ? error.code
                  : error instanceof ExistingWorkUnresolved
                    ? 'RESOURCE_UNRESOLVED'
                    : local
                      ? LOCAL_FAILURE_CODE
                      : ended
                        ? 'SESSION_ENDED'
                        : unavailable
                          ? 'UPSTREAM_UNAVAILABLE'
                          : error instanceof WorkforceBindingError
                            ? 'WORKFORCE_BINDING_MISMATCH'
                            : `HTTP_${status}`,
      message:
        error instanceof DeployQueueBlocked
          ? error.message
          : blocked
            ? BUILD_BLOCKED_MESSAGE
            : symbolReserved
              ? SYMBOL_RESERVED_MESSAGE
              : error instanceof HttpException
                ? error.message
                : error instanceof ZodError
                  ? 'Unexpected request fields'
                  : local
                    ? LOCAL_FAILURE_MESSAGE
                    : ended
                      ? SESSION_ENDED_MESSAGE
                      : unavailable
                        ? UPSTREAM_UNAVAILABLE_MESSAGE
                        : error instanceof WorkforceBindingError
                          ? BINDING_MISMATCH_MESSAGE
                          : UPSTREAM_FAILURE_MESSAGE,
      requestId,
      ...(blocked ? { blocked } : {}),
      ...(error instanceof HumanActionRequired ||
      error instanceof StaffWalletProvisioningPending ||
      (error instanceof ExistingWorkUnresolved && error.workReference)
        ? { workReference: error.workReference }
        : {}),
    };
    // Synchronous for every other failure; an ended session first blocks its local record.
    if (ended && this.endSession) {
      try {
        const cleared = await this.endSession(request.headers?.cookie);
        if (cleared) response.setHeader('Set-Cookie', cleared);
      } catch {
        /* The 401 still sends the staff member to sign in; the record expires on its own. */
      }
    }
    response.status(status).json(body);
  }
}
