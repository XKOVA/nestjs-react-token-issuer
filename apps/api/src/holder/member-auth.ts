import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { XKOVAClient, XKOVAApiError } from '@xkova/sdk';
import {
  XKOVAMemberBffClient,
  XKOVAMemberAuthorizationTerminalError,
  isXKOVAMemberSessionTerminalError,
  createXKOVAMemberCsrfToken,
  readXKOVAMemberCookie,
  serializeClearedXKOVAMemberCookie,
  serializeXKOVAMemberFlowCookie,
  serializeXKOVAMemberSessionCookie,
  verifyXKOVAMemberCsrfToken,
  type XKOVAMemberAuthorizationTransaction,
} from '@xkova/sdk/member-bff';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { createOidcAdapter } from '../auth/oidc.js';
import { HelperStore } from '../persistence/helper-store.js';
import { RecordCipher } from '../persistence/cipher.js';
import { createHolderStores } from './stores.js';
import { HolderSessionEndedError } from './errors.js';
import type { HolderProvider, HolderSettings } from './config.js';
import type { ProviderId } from '@starter/contracts';

type ApplicationData = { provider: ProviderId };
type CallbackRecord = {
  callbackUrl?: string;
  nonce: string;
  transactionKey: string;
  expiresAt: number;
  providerExchangeStarted?: boolean;
  /** Encrypted short-lived proof-to-enrollment checkpoint; no proof or raw subject is projected to the browser. */
  enrollment?: {
    accountHolderId: string;
    applicationId: string;
    applicationConfigVersion: number;
    providerNamespace: string;
    subjectHash: string;
    assurance: {
      authTime: number | null;
      acr: string | null;
      amr: string[] | null;
      nonceBound: true;
    };
  };
  /** Bounded nonsecret failure metadata only; never retain raw error messages, provider responses or stacks. */
  lastFailure?: {
    stage: string;
    code: string;
    status?: number;
    correlationId?: string;
    claim?: string;
  };
};
type OperationRecord = { key: string; expiresAt: number };
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
/**
 * Upstream XKOVA deadline for every SDK client in the holder BFF. Accepted mutations have taken over
 * 11 seconds; this stays above that and below the browser's 60 second mutation budget, so the BFF
 * answers (or reports an unresolved outcome) before the browser gives up.
 */
export const UPSTREAM_TIMEOUT_MS = 55_000;
/**
 * Session lifetime model. A holder session created from a customer OIDC sign-in can never outlive the
 * provider ID token that proved it. Refresh cannot move that bound. The public SDK (alpha.19) records
 * `refreshCeilingExpiresAt` on the stored record after one refresh that did not extend the expiry and stops
 * refreshing; the encrypted record store persists that field with the rest of the record.
 *
 * - The browser is told, and the cookie is capped at, the earlier of the XKOVA expiry and this application's
 *   own session expiry (`APPLICATION_SESSION_SECONDS`).
 * - A session whose known XKOVA expiry is within `SESSION_END_MARGIN_MS` is ended locally, without an
 *   upstream call, and the holder gets 401 SESSION_ENDED.
 * - Exact-session validation runs in the SDK outside the store's exclusive section, with concurrent requests
 *   for one session sharing a single validation (the SDK default, `exclusiveValidation: false`).
 */
export const APPLICATION_SESSION_SECONDS = 3600;
export const SESSION_END_MARGIN_MS = 1000;
/** The real end of a holder session: the earlier of the XKOVA expiry and the application session expiry. */
export function sessionEndsAt(session: {
  expiresAt: number;
  applicationExpiresAt: number;
}) {
  return Math.min(session.expiresAt, session.applicationExpiresAt);
}

/** Genuine holder sandbox member sessions only. A resolved member never becomes institution staff or a wallet signature. */
export class HolderMemberAuth {
  private readonly stores;
  private readonly callbacks;
  private readonly operations;
  private readonly providers = new Map<
    string,
    {
      settings: HolderProvider;
      auth: XKOVAMemberBffClient;
      adapter: Awaited<ReturnType<typeof createOidcAdapter>>;
      transactions: HelperStore<
        XKOVAMemberAuthorizationTransaction<ApplicationData>
      >;
    }
  >();
  private readonly cookieName: string;
  constructor(
    private readonly config: HolderSettings,
    private readonly pool: Pool,
    private readonly fetchImpl?: typeof fetch,
  ) {
    const cipher = new RecordCipher(
      'current',
      new Map([['current', config.encryptionKey]]),
    );
    this.stores = createHolderStores<ApplicationData>(
      pool,
      cipher,
      `${config.starter}:sandbox`,
    );
    this.callbacks = new HelperStore<CallbackRecord>(
      pool,
      `${config.starter}:callback-recovery`,
      cipher,
    );
    this.operations = new HelperStore<OperationRecord>(
      pool,
      `${config.starter}:member-operations`,
      cipher,
    );
    this.cookieName = `__Host-${config.starter}-sandbox`;
  }

  /** Verifies exact public application registration before accepting browser logins. This performs no trust mutation. */
  async initialize() {
    for (const settings of this.config.providers) {
      const client = XKOVAClient.forTenant({
        baseUrl: this.config.apiUrl,
        apiKey: settings.apiKey,
        timeoutMs: UPSTREAM_TIMEOUT_MS,
        fetchImpl: this.fetchImpl,
      });
      const result = await client.tenant.listMemberAuthApplications({
        limit: 100,
      });
      const registration = result.data.find(
        (app) => app.id === settings.applicationId,
      );
      if (
        !registration ||
        registration.status !== 'active' ||
        registration.workspace_id !== this.config.workspaceId ||
        registration.provider_kind !== 'oidc' ||
        registration.publishable_key !== settings.publishableKey ||
        registration.issuer !== settings.issuer ||
        registration.provider_namespace !== settings.providerNamespace ||
        registration.audience !== settings.clientId ||
        registration.jwks_uri !== settings.jwksUri ||
        registration.config_version !== settings.applicationConfigVersion ||
        registration.proof_binding_mode !== 'authorization_nonce' ||
        registration.allowed_jwt_algorithms.length !== 1 ||
        registration.allowed_jwt_algorithms[0] !== 'RS256'
      )
        throw new Error(
          'Sandbox provider registration differs from the reviewed configuration',
        );
      const [origins, redirects] = await Promise.all([
        client.tenant.listAllowedOrigins({
          application_id: settings.applicationId,
        }),
        client.tenant.listRedirectUrls({
          application_id: settings.applicationId,
        }),
      ]);
      const callback = this.callbackUri(settings.id);
      if (
        !origins.data.some((entry) => entry.origin === this.config.origin) ||
        !redirects.data.some(
          (entry) =>
            entry.url === callback && entry.purpose === 'authorization_result',
        )
      )
        throw new Error(
          'Register the exact sandbox origin and callback before startup',
        );
      const adapter = await createOidcAdapter(
        {
          issuer: settings.issuer,
          clientId: settings.clientId,
          clientSecret: settings.clientSecret,
          jwksUri: settings.jwksUri,
          callback,
          maxAuthAgeSeconds: 300,
        },
        this.fetchImpl
          ? (url, options) =>
              this.fetchImpl!(url, {
                ...options,
                body:
                  options.body instanceof Uint8Array
                    ? new Uint8Array(options.body).buffer
                    : options.body,
              })
          : undefined,
      );
      const auth = new XKOVAMemberBffClient({
        baseUrl: this.config.apiUrl,
        apiKey: settings.apiKey,
        publishableKey: settings.publishableKey,
        timeoutMs: UPSTREAM_TIMEOUT_MS,
        fetchImpl: this.fetchImpl,
      });
      const cipher = new RecordCipher(
        'current',
        new Map([['current', this.config.encryptionKey]]),
      );
      this.providers.set(settings.id, {
        settings,
        adapter,
        auth,
        transactions: new HelperStore(
          this.pool,
          `${this.config.starter}:${settings.id}:authorization`,
          cipher,
        ),
      });
    }
  }

  /** Creates durable state/nonce/PKCE through the released helper, then redirects to the pinned provider. */
  async begin(provider: string, cookie?: string) {
    // A session that has just ended is deleted by resolve; the holder is then simply signed out.
    const existing = await this.resolve(cookie).catch((error: unknown) => {
      if (error instanceof HolderSessionEndedError) return null;
      throw error;
    });
    if (existing)
      throw new BadRequestException(
        'Sign out before starting another identity flow',
      );
    const binding = this.provider(provider);
    let transactionKey: string | undefined;
    const transactions = binding.transactions;
    const start = await binding.auth.beginAuthorization<ApplicationData>({
      proofKind: 'oidc',
      browserOrigin: this.config.origin,
      redirectUri: this.callbackUri(provider),
      transactionStore: {
        // Observe the actual opaque key supplied through the public store interface; never reproduce an SDK-private hash.
        put: async (key, value) => {
          await transactions.put(key, value);
          transactionKey = key;
        },
        get: transactions.get.bind(transactions),
        replace: transactions.replace.bind(transactions),
        delete: transactions.delete.bind(transactions),
        runExclusive: transactions.runExclusive.bind(transactions),
      },
    });
    if (!transactionKey)
      throw new ServiceUnavailableException(
        'The login transaction was not durably saved',
      );
    await this.callbacks.put(`${provider}:${hash(start.state)}`, {
      nonce: start.nonce,
      transactionKey,
      expiresAt: Date.parse(start.expiresAt),
    });
    const url = await binding.adapter.authorizationUrl({
      state: start.state,
      nonce: start.nonce,
      codeChallenge: start.codeChallenge,
    });
    return {
      url: url.href,
      cookie: serializeXKOVAMemberFlowCookie({
        cookieName: this.flowCookie(provider),
        reference: start.state,
        maxAgeSeconds: 600,
      }),
    };
  }

  /** Completes or recovers the exact callback. Enrollment occurs only after durable provider-proof staging. */
  async complete(provider: string, callbackUrl: string, cookie?: string) {
    const binding = this.provider(provider);
    const state = readXKOVAMemberCookie(
      cookie ?? null,
      this.flowCookie(provider),
    );
    const url = new URL(callbackUrl);
    const providerRejected =
      url.searchParams.getAll('error').length === 1 &&
      !!url.searchParams.get('error') &&
      !url.searchParams.has('code');
    if (
      !state ||
      callbackUrl.length > 4096 ||
      url.origin + url.pathname !== this.callbackUri(provider) ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.get('state') !== state ||
      (!providerRejected &&
        (url.searchParams.has('error') ||
          url.searchParams.getAll('code').length !== 1 ||
          !url.searchParams.get('code')))
    )
      throw new BadRequestException('Authorization callback binding rejected');
    const key = `${provider}:${hash(state)}`;
    const flow = await this.callbacks.runExclusive(key, async () => {
      const existing = await this.callbacks.get(key);
      if (!existing)
        throw new BadRequestException(
          'The login flow is unavailable or expired',
        );
      if (existing.callbackUrl && existing.callbackUrl !== callbackUrl)
        throw new BadRequestException('Authorization callback changed');
      if (!existing.callbackUrl)
        await this.callbacks.replace(key, { ...existing, callbackUrl });
      return existing;
    });
    let stage = 'callback_completion';
    try {
      const established = await binding.auth.completeAuthorizationCallback({
        callbackUrl,
        expectedState: state,
        transactionStore: binding.transactions,
        sessionStore: this.stores.sessionStore,
        applicationData: { provider: binding.settings.id },
        applicationSessionSeconds: APPLICATION_SESSION_SECONDS,
        exchangeProviderCode: async (input) => {
          stage = 'provider_code_exchange';
          // A token endpoint may consume a code even when its response is lost. Never redeem it again without a staged proof.
          await this.callbacks.runExclusive(key, async () => {
            const latest = await this.callbacks.get(key);
            if (!latest || latest.providerExchangeStarted)
              throw new ServiceUnavailableException(
                'Start a fresh sign-in; the previous provider exchange outcome is unknown',
              );
            await this.callbacks.replace(key, {
              ...latest,
              providerExchangeStarted: true,
            });
          });
          return binding.adapter.exchange(input, {
            callbackUrl,
            expectedState: state,
          });
        },
        ensureMemberEnrollment: async ({ proofToken, idempotencyKey }) => {
          stage = 'staged_proof_validation';
          const pending = await binding.transactions.get(flow.transactionKey);
          if (
            !pending ||
            pending.status !== 'pending' ||
            pending.completionMode !== 'provider_proof' ||
            !pending.stagedProviderExchange ||
            pending.nonce !== flow.nonce
          )
            throw new UnauthorizedException(
              'The verified proof checkpoint is unavailable',
            );
          const verified = await binding.adapter.verifyProof(
            proofToken,
            flow.nonce,
          );
          stage = 'external_member_enrollment';
          const enrollment = await binding.auth.enrollExternalMember({
            externalSub: verified.subject,
            applicationConfigVersion: binding.settings.applicationConfigVersion,
            idempotencyKey,
          });
          if (
            enrollment.applicationId !== binding.settings.applicationId ||
            enrollment.applicationConfigVersion !==
              binding.settings.applicationConfigVersion ||
            enrollment.publishableKey !== binding.settings.publishableKey ||
            enrollment.providerNamespace !==
              binding.settings.providerNamespace ||
            !enrollment.accountHolderId
          )
            throw new UnauthorizedException(
              'Member enrollment binding rejected',
            );
          await this.callbacks.runExclusive(key, async () => {
            const latest = await this.callbacks.get(key);
            if (!latest)
              throw new UnauthorizedException('Enrollment flow expired');
            const checkpoint = {
              accountHolderId: enrollment.accountHolderId,
              applicationId: enrollment.applicationId,
              applicationConfigVersion: enrollment.applicationConfigVersion,
              providerNamespace: enrollment.providerNamespace,
              subjectHash: hash(verified.subject),
              assurance: verified.assurance,
            };
            if (
              latest.enrollment &&
              JSON.stringify(latest.enrollment) !== JSON.stringify(checkpoint)
            )
              throw new UnauthorizedException(
                'Member enrollment binding changed',
              );
            await this.callbacks.replace(key, {
              ...latest,
              enrollment: checkpoint,
            });
          });
          stage = 'member_session_exchange';
          return enrollment;
        },
      });
      const completedBinding = (await this.callbacks.get(key))?.enrollment;
      if (
        !completedBinding ||
        completedBinding.accountHolderId !==
          established.session.accountHolderId ||
        completedBinding.applicationId !== binding.settings.applicationId ||
        completedBinding.applicationConfigVersion !==
          binding.settings.applicationConfigVersion ||
        completedBinding.providerNamespace !==
          binding.settings.providerNamespace
      )
        throw new UnauthorizedException(
          'Established member differs from verified enrollment',
        );
      return {
        complete: true as const,
        clearedFlow: this.clearFlow(provider),
        cookie: serializeXKOVAMemberSessionCookie({
          cookieName: this.cookieName,
          reference: established.reference,
          // Never longer than the XKOVA session itself (bounded by the provider ID token).
          maxAgeSeconds: Math.max(
            1,
            Math.floor(
              (sessionEndsAt(established.session) - Date.now()) / 1000,
            ),
          ),
        }),
      };
    } catch (error) {
      const candidate = error as {
        code?: unknown;
        cause?: { claim?: unknown };
      };
      const failure: NonNullable<CallbackRecord['lastFailure']> = {
        stage,
        code:
          typeof candidate?.code === 'string' &&
          /^[A-Za-z][A-Za-z0-9_]{1,79}$/.test(candidate.code)
            ? candidate.code
            : 'callback_completion_failed',
        ...(error instanceof XKOVAApiError
          ? {
              status: error.status,
              ...(/^[0-9a-f-]{36}$/i.test(error.correlationId)
                ? { correlationId: error.correlationId }
                : {}),
            }
          : {}),
        ...(typeof candidate?.cause?.claim === 'string' &&
        [
          'auth_time',
          'nonce',
          'iss',
          'aud',
          'sub',
          'exp',
          'iat',
          'azp',
        ].includes(candidate.cause.claim)
          ? { claim: candidate.cause.claim }
          : {}),
      };
      try {
        await this.callbacks.runExclusive(key, async () => {
          const latest = await this.callbacks.get(key);
          if (latest)
            await this.callbacks.replace(key, {
              ...latest,
              lastFailure: failure,
            });
        });
      } catch {
        /* A failed diagnostic checkpoint must not replace the original callback outcome. */
      }
      process.stderr.write(
        `${JSON.stringify({ event: 'member_callback_failed', provider: binding.settings.id, ...failure })}\n`,
      );
      // A provider code is one-use. Recovery is allowed only with a durably staged proof or completed checkpoint.
      let checkpoint;
      let checkpointUnavailable = false;
      try {
        checkpoint = await binding.transactions.get(flow.transactionKey);
      } catch {
        checkpointUnavailable = true;
      }
      const terminal = error instanceof XKOVAMemberAuthorizationTerminalError;
      const recoverable =
        !terminal &&
        (checkpointUnavailable ||
          (!!checkpoint &&
            (checkpoint.status === 'completed' ||
              (checkpoint.status === 'pending' &&
                checkpoint.completionMode === 'provider_proof' &&
                !!checkpoint.stagedProviderExchange))));
      return {
        complete: false as const,
        recoverable,
        // Infrastructure or validation exceptions do not prove the transaction terminal. Preserve browser binding.
        cookie: terminal
          ? serializeClearedXKOVAMemberCookie(this.flowCookie(provider))
          : undefined,
      };
    }
  }

  /** Retry never redeems an unstaged provider code. Browser state and exact saved callback remain required. */
  async retry(provider: string, cookie?: string) {
    const state = readXKOVAMemberCookie(
      cookie ?? null,
      this.flowCookie(provider),
    );
    const binding = this.provider(provider);
    const saved = state
      ? await this.callbacks.get(`${provider}:${hash(state)}`)
      : null;
    const transaction = saved
      ? await binding.transactions.get(saved.transactionKey)
      : null;
    if (
      !state ||
      !transaction ||
      (transaction.status !== 'completed' &&
        !(
          transaction.status === 'pending' &&
          transaction.completionMode === 'provider_proof' &&
          transaction.stagedProviderExchange
        ))
    )
      throw new BadRequestException(
        'Start a fresh sign-in; the provider proof was not durably staged',
      );
    if (!saved?.callbackUrl)
      throw new BadRequestException('The callback recovery window has expired');
    return this.complete(provider, saved.callbackUrl, cookie);
  }

  /**
   * Session status read for the browser. A session that has just ended reads as signed out and the cookie is
   * cleared (protected holder routes answer 401 SESSION_ENDED for the same condition instead).
   */
  async sessionStatus(cookie?: string) {
    try {
      return { body: await this.projection(cookie) };
    } catch (error) {
      if (!(error instanceof HolderSessionEndedError)) throw error;
      return {
        body: { signedIn: false as const },
        clearCookie: serializeClearedXKOVAMemberCookie(this.cookieName),
      };
    }
  }
  /** Safe public application state; provider proofs, refresh material and raw identity claims remain server-side. */
  async projection(cookie?: string) {
    const resolved = await this.resolve(cookie);
    if (!resolved) return { signedIn: false as const };
    return {
      signedIn: true as const,
      provider: resolved.session.applicationData.provider,
      accountHolderId: resolved.session.accountHolderId,
      // The real end of this session, not the longer application lifetime alone.
      expiresAt: new Date(sessionEndsAt(resolved.session)).toISOString(),
      csrf: createXKOVAMemberCsrfToken({
        sessionReference: resolved.reference,
        secret: this.config.csrfSecret,
      }),
      authority: 'member' as const,
    };
  }
  /**
   * Resolves, refreshes and validates the stored session through the public SDK. Validation runs outside the
   * store's exclusive section and is shared by concurrent requests for the same session; refresh rotation
   * stays inside the SDK's serialized section and stops at the provider-bound refresh ceiling.
   *
   * Returns null when there is no stored session (never signed in, signed out or already ended). Throws
   * HolderSessionEndedError when the stored session has just ended: its XKOVA expiry passed, XKOVA refused it,
   * or a refresh reported no time left (`isXKOVAMemberSessionTerminalError`). The record is deleted first;
   * the error filter answers 401 SESSION_ENDED with a cleared cookie so the holder goes back to provider
   * sign-in.
   */
  async resolve(cookie?: string) {
    const reference = readXKOVAMemberCookie(cookie ?? null, this.cookieName);
    const record = reference
      ? await this.stores.sessionStore.get(reference)
      : null;
    if (!reference || !record) return null;
    const binding = this.provider(record.applicationData.provider);
    // A pending refresh may already have rotated upstream; let the SDK finish it with its retained attempt.
    if (
      record.pendingRefreshAttemptId === undefined &&
      sessionEndsAt(record) <= Date.now() + SESSION_END_MARGIN_MS
    )
      return this.ended(reference);
    let resolved;
    try {
      resolved = await binding.auth.resolveResources({
        reference,
        sessionStore: this.stores.sessionStore,
        exclusiveValidation: false,
      });
    } catch (error) {
      if (isXKOVAMemberSessionTerminalError(error))
        return this.ended(reference);
      throw error;
    }
    // The SDK returns null after XKOVA ended the session or the application session lapsed (record deleted).
    if (!resolved) return this.ended(reference);
    return { ...resolved, reference, binding };
  }
  /**
   * XKOVA rejected this member session on a resource call (revoked, expired or inactive). Deletes the
   * local record so the holder signs in again, and returns the cleared cookie.
   */
  async endSession(cookie?: string) {
    const reference = readXKOVAMemberCookie(cookie ?? null, this.cookieName);
    if (!reference) return undefined;
    await this.deleteLocally(reference);
    return serializeClearedXKOVAMemberCookie(this.cookieName);
  }
  private async deleteLocally(reference: string) {
    await this.stores.sessionStore.runExclusive(reference, () =>
      this.stores.sessionStore.delete(reference),
    );
  }
  /** Ends a session that cannot continue and raises the 401 SESSION_ENDED condition. */
  private async ended(reference: string): Promise<never> {
    await this.deleteLocally(reference);
    throw new HolderSessionEndedError();
  }
  /** Every protected mutation checks the existing opaque session and its exact CSRF binding. */
  async require(request: Request, mutation = false) {
    const resolved = await this.resolve(request.headers.cookie);
    if (!resolved) throw new UnauthorizedException('Sign in to continue');
    if (
      mutation &&
      !verifyXKOVAMemberCsrfToken({
        token: request.get('X-CSRF-Token') ?? '',
        sessionReference: resolved.reference,
        secret: this.config.csrfSecret,
      })
    )
      throw new ForbiddenException('Refresh this session before retrying');
    return resolved;
  }
  /**
   * Rotates the XKOVA session through the published serialized helper when it is inside the normal refresh
   * window; no provider token is refreshed in the browser. Rotation cannot extend a customer-OIDC session
   * past its provider ID token; the SDK's refresh ceiling stops repeat attempts. A refused or exhausted
   * session ends with 401 SESSION_ENDED.
   */
  async refresh(request: Request) {
    const resolved = await this.require(request, true);
    const reference = resolved.reference;
    try {
      const rotated = await resolved.binding.auth.resolveSession({
        reference,
        sessionStore: this.stores.sessionStore,
        exclusiveValidation: false,
      });
      if (!rotated) return this.ended(reference);
    } catch (error) {
      if (isXKOVAMemberSessionTerminalError(error))
        return this.ended(reference);
      throw error;
    }
    return this.projection(request.headers.cookie);
  }
  /** Exact-session upstream logout. The cookie is cleared only after the revocation helper succeeds. */
  async logout(request: Request) {
    const resolved = await this.require(request, true);
    await resolved.binding.auth.logoutSession({
      reference: resolved.reference,
      sessionStore: this.stores.sessionStore,
    });
    return serializeClearedXKOVAMemberCookie(this.cookieName);
  }
  /**
   * Retains one operation identity per current session/action before a canonical provisioning request.
   * Mutation path: the operation lock is deliberately held across the provisioning call so concurrent
   * requests share one idempotency key and one in-flight request.
   */
  async ensureWallet(request: Request) {
    const resolved = await this.require(request, true);
    const reference = `${resolved.reference}:wallet-provisioning`;
    return this.operations.runExclusive(reference, async () => {
      let operation = await this.operations.get(reference);
      if (!operation) {
        operation = {
          key: randomUUID(),
          expiresAt: resolved.session.applicationExpiresAt,
        };
        await this.operations.put(reference, operation);
      }
      return resolved.resources.self.ensureWalletProvisioning({
        idempotencyKey: operation.key,
      });
    });
  }
  clearFlow(provider: string) {
    return serializeClearedXKOVAMemberCookie(this.flowCookie(provider));
  }
  private flowCookie(provider: string) {
    this.provider(provider);
    return `__Host-${this.config.starter}-flow-${provider}`;
  }
  private callbackUri(provider: string) {
    return `${this.config.origin}/api/auth/${provider}/callback`;
  }
  private provider(id: string) {
    const provider = this.providers.get(id);
    if (!provider)
      throw new BadRequestException(
        'Provider is not configured for this application',
      );
    return provider;
  }
}
