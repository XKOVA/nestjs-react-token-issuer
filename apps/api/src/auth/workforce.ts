import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  XKOVAWorkforceBffClient,
  projectXKOVAWorkforceSession,
  type StoredXKOVAWorkforceSession,
  type XKOVAWorkforceAuthorizationTransaction,
  type XKOVAWorkforceStore,
  type XKOVAWorkforceActionGrant,
} from '@xkova/sdk/workforce-bff';
import { createOidcAdapter, type OidcSettings } from './oidc.js';
import { sandboxApiOrigin } from '@starter/contracts';
import { BUILT_IN_XKOVA_API_ORIGINS } from '../config/xkova-origins.js';

const pinsSchema = z
  .object({
    baseUrl: sandboxApiOrigin,
    /** Built-in plus explicitly configured origins; `baseUrl` must be one of them. */
    allowedApiOrigins: z.array(sandboxApiOrigin).min(1).max(16).optional(),
    apiKey: z.string().regex(/^xkv_test_.+/),
    workforceKey: z.string().regex(/^xkova_wf_[A-Za-z0-9_-]{43}$/),
    applicationId: z.uuid(),
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    providerNamespace: z.string().min(1).max(255),
  })
  .strict();

/** Server-owned registration values; never populated by a browser role/tenant selector. */
export type WorkforcePins = z.infer<typeof pinsSchema>;
/** Own callback reference, distinct from the SDK's private transaction-store keys. */
export interface WorkforceApplicationData {
  bindingReference: string;
}
/** Verified subject checkpoint. Encrypt this alongside provider proofs, never expose it to React. */
export interface WorkforceSubjectBinding {
  subject: string;
  expiresAt: number;
}
/** Separate encrypted namespaces are required; every write commits before resolving. */
export interface WorkforceStores {
  transactions: XKOVAWorkforceStore<
    XKOVAWorkforceAuthorizationTransaction<WorkforceApplicationData>
  >;
  sessions: XKOVAWorkforceStore<
    StoredXKOVAWorkforceSession<WorkforceApplicationData>
  >;
  subjects: XKOVAWorkforceStore<WorkforceSubjectBinding>;
}

/** Confidential resolved authority, named through the public BFF export rather than SDK private paths. */
export interface WorkforceAuthority {
  session: StoredXKOVAWorkforceSession<WorkforceApplicationData>;
  resources: NonNullable<
    Awaited<ReturnType<XKOVAWorkforceBffClient['resolveResources']>>
  >['resources'];
}

/**
 * Upstream XKOVA deadline for the workforce SDK client. Accepted staff mutations have taken over
 * 11 seconds; this stays above that and below the browser's 60 second mutation budget, so the BFF
 * answers (or reports an unresolved outcome) before the browser gives up.
 */
export const UPSTREAM_TIMEOUT_MS = 55_000;

/**
 * Safe, bounded error for a controller to translate without exposing upstream proofs or credentials. It means
 * a configuration or identity binding mismatch (application, tenant, workspace, provider namespace or subject
 * differs from the pinned registration, or the provider launch differs). It is a server-side fault, mapped to a
 * 5xx with its own code, never to "session ended". Treasury keeps the same 502.
 */
export class WorkforceBindingError extends Error {
  readonly code = 'workforce_binding_mismatch';
  constructor() {
    super(
      'The workforce session does not match this application registration. Sign in again.',
    );
  }
}

/**
 * The staff session itself has ended: the published helper ended it during resolution (XKOVA answered 401/403
 * and the record became logout-pending), its XKOVA expiry passed, or its local subject checkpoint expired.
 * Signing in again resolves it. Mapped to 401 SESSION_ENDED.
 */
export class WorkforceSessionEndedError extends Error {
  readonly code = 'workforce_session_ended';
  constructor() {
    super('The workforce session ended. Sign in again.');
    this.name = 'WorkforceSessionEndedError';
  }
}

/**
 * Composes the published workforce helper with actual OIDC verification and explicit registration pins.
 * This module is not mounted by the synthetic preview. It grants no staff roles, provisions no wallets,
 * and offers no financial mutations. HTTP callers must bind state to a genuine HttpOnly flow cookie.
 * @throws When configured for production, provider metadata changes, or a returned identity differs.
 */
export async function createWorkforceAuth(input: {
  pins: WorkforcePins;
  oidc: OidcSettings;
  stores: WorkforceStores;
  apiFetch?: ConstructorParameters<
    typeof XKOVAWorkforceBffClient
  >[0]['fetchImpl'];
  oidcFetch?: Parameters<typeof createOidcAdapter>[1];
}) {
  const pins = pinsSchema.parse(input.pins);
  if (
    !(pins.allowedApiOrigins ?? BUILT_IN_XKOVA_API_ORIGINS).includes(
      pins.baseUrl,
    )
  )
    throw new Error('The XKOVA API origin is not in the configured allowlist');
  if (
    !Number.isInteger(input.oidc.maxAuthAgeSeconds) ||
    !input.oidc.maxAuthAgeSeconds ||
    input.oidc.maxAuthAgeSeconds < 1 ||
    input.oidc.maxAuthAgeSeconds > 300
  )
    throw new Error('Pin a workforce login age between 1 and 300 seconds');
  const origin = new URL(input.oidc.callback).origin;
  const sdk = new XKOVAWorkforceBffClient({
    baseUrl: pins.baseUrl,
    apiKey: pins.apiKey,
    workforceKey: pins.workforceKey,
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    ...(input.apiFetch && { fetchImpl: input.apiFetch }),
  });
  const application = await sdk.getApplicationStatus();
  if (
    application.application_id !== pins.applicationId ||
    application.workspace_id !== pins.workspaceId ||
    application.workspace_mode !== 'sandbox'
  )
    throw new WorkforceBindingError();
  const provider = await createOidcAdapter(input.oidc, input.oidcFetch);

  async function assertBinding(
    stored: StoredXKOVAWorkforceSession<WorkforceApplicationData>,
  ) {
    const session = stored.material.session;
    const binding = await input.stores.subjects.get(
      stored.applicationData.bindingReference,
    );
    // Time-bounded ends of an otherwise correct session: signing in again resolves them.
    if (
      !binding ||
      binding.expiresAt <= Date.now() ||
      Date.parse(session.expires_at) <= Date.now()
    )
      throw new WorkforceSessionEndedError();
    // Anything else is a registration or identity mismatch, never reported as an ended session.
    if (
      session.application_id !== pins.applicationId ||
      session.tenant_id !== pins.tenantId ||
      session.workspace_id !== pins.workspaceId ||
      session.provider_namespace !== pins.providerNamespace ||
      session.provider_subject !== binding.subject
    )
      throw new WorkforceBindingError();
  }

  /**
   * Every call revalidates the exact staff session with XKOVA through the published helper. Since SDK
   * alpha.19 the session inspection runs outside the store's exclusive section and concurrent calls for one
   * session share a single in-flight inspection (`exclusiveValidation: false`, the SDK default, passed
   * explicitly here). The section is held only to refresh or write the record. After a refresh that did not
   * move the expiry (the absolute session limit), the SDK writes `refreshCeilingExpiresAt` and stops
   * refreshing; the encrypted record store persists it with the rest of the record. Staff authority is
   * never cached or reused here.
   */
  async function resources(
    reference: string,
    actionGrant?: XKOVAWorkforceActionGrant,
    requestId?: string,
  ): Promise<WorkforceAuthority> {
    const result = await sdk.resolveResources({
      reference,
      sessionStore: input.stores.sessions,
      browserOrigin: origin,
      exclusiveValidation: false,
      ...(actionGrant && { actionGrant }),
      ...(requestId && { requestId }),
    });
    // The helper returns null only when the stored session is absent, logout-pending (XKOVA refused it) or
    // past its application expiry: the session ended.
    if (!result) throw new WorkforceSessionEndedError();
    await assertBinding(result.session);
    return result;
  }

  return {
    /** Confidential server composition only; never serialize this context to a browser response. */
    async withResources<T>(
      reference: string,
      actionGrant: XKOVAWorkforceActionGrant | undefined,
      work: (bound: WorkforceAuthority) => Promise<T>,
    ): Promise<T> {
      return work(await resources(reference, actionGrant));
    },
    /**
     * Resolves one retained reservation through the published SDK context, never custom headers.
     * The caller must first verify ownership of its durable immutable request and keep the fresh
     * grant server-side. A reservation confers neither creation/resource authority nor settlement.
     */
    async withRequestResources<T>(
      reference: string,
      requestId: string,
      actionGrant: XKOVAWorkforceActionGrant | undefined,
      work: (bound: WorkforceAuthority) => Promise<T>,
    ): Promise<T> {
      z.uuid().parse(requestId);
      return work(await resources(reference, actionGrant, requestId));
    },
    /** Reads the exact API review for a server-retained locator, using the current real human. */
    async inspectAction(reference: string, authorizationToken: string) {
      const current = await resources(reference);
      return sdk.inspectAction({
        authorizationToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Starts a separate registered-provider ceremony; this never executes the reviewed request. */
    async beginAction(reference: string, authorizationToken: string) {
      const current = await resources(reference);
      return sdk.beginActionProof({
        authorizationToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Verified fresh provider proof enters only the confidential API; grant remains server-side. */
    async completeAction(
      reference: string,
      authorizationToken: string,
      nonce: string,
      proofToken: string,
    ) {
      const current = await resources(reference);
      return sdk.completeActionProof({
        authorizationToken,
        nonce,
        proofToken,
        sessionToken: current.session.material.session_token,
        browserOrigin: origin,
      });
    },
    /** Returns an OIDC URL and state for a controller's server-issued flow cookie; no staff is enrolled. */
    async begin() {
      const launch = await sdk.beginAuthorization({
        browserOrigin: origin,
        redirectUri: input.oidc.callback,
        transactionStore: input.stores.transactions,
      });
      // Do not silently omit a server-required assurance policy from the provider request.
      if (
        launch.issuer !== input.oidc.issuer ||
        launch.audience !== input.oidc.clientId ||
        launch.maxAuthAgeSeconds !== input.oidc.maxAuthAgeSeconds ||
        launch.requiredAcrValues.length
      )
        throw new WorkforceBindingError();
      const url = await provider.authorizationUrl(launch);
      const endpoint = new URL(launch.authorizationEndpoint);
      if (
        endpoint.search ||
        endpoint.hash ||
        url.origin + url.pathname !== endpoint.href
      )
        throw new WorkforceBindingError();
      return {
        url: url.href,
        state: launch.state,
        expiresAt: launch.expiresAt,
      };
    },
    /**
     * Uses the unmodified callback and genuine browser flow state. The SDK checkpoints the one-use
     * exchange; an unknown provider result is never redeemed again. Subject verification commits
     * before handing the proof to the SDK, so recovery cannot substitute a different principal.
     * @returns An opaque cookie reference and advisory projection, never XKOVA/provider credentials.
     */
    async complete(callbackUrl: string, expectedState: string) {
      const bindingReference = createHash('sha256')
        .update(expectedState)
        .digest('base64url');
      const completed = await sdk.completeAuthorizationCallback({
        callbackUrl,
        expectedState,
        transactionStore: input.stores.transactions,
        sessionStore: input.stores.sessions,
        applicationData: { bindingReference },
        exchangeProviderCode: async (exchange) => {
          if (
            exchange.issuer !== input.oidc.issuer ||
            exchange.audience !== input.oidc.clientId
          )
            throw new WorkforceBindingError();
          const proof = await provider.exchange(
            { ...exchange, nonce: exchange.expectedNonce, proofKind: 'oidc' },
            { callbackUrl, expectedState },
          );
          const verified = await provider.verifyProof(
            proof.proofToken,
            exchange.expectedNonce,
          );
          await input.stores.subjects.put(bindingReference, {
            subject: verified.subject,
            expiresAt: Date.now() + 86_400_000,
          });
          return proof;
        },
      });
      await assertBinding(completed.session);
      return {
        reference: completed.reference,
        session: projectXKOVAWorkforceSession(completed.session),
      };
    },
    /** Revalidates the remote session/role revocation before projecting safe advisory UI fields. */
    async session(reference: string) {
      const stored = await sdk.resolveSession({
        reference,
        sessionStore: input.stores.sessions,
        exclusiveValidation: false,
      });
      if (!stored) return null;
      await assertBinding(stored);
      return projectXKOVAWorkforceSession(stored);
    },
    /** Reads one explicitly granted token. Holder authority remains a separate member context. */
    async token(reference: string, tokenId: string) {
      const resolved = await resources(reference);
      if (
        !resolved.session.material.session.resource_grants.customer_token_ids.includes(
          tokenId,
        )
      )
        throw new WorkforceBindingError();
      const token = await resolved.resources.tokenization.retrieve(tokenId);
      if (token.id !== tokenId) throw new WorkforceBindingError();
      return z
        .object({
          id: z.string(),
          name: z.string().max(255),
          symbol: z.string().max(64),
          status: z.enum([
            'pending_deploy',
            'awaiting_admin_setup',
            'active',
            'paused',
            'deprecated',
            'failed_resumable',
            'failed_terminal',
          ]),
          decimals: z.number().int().min(0).max(255).nullable(),
          chainId: z.string().min(1).max(32),
          address: z
            .string()
            .regex(/^0x[0-9a-fA-F]{40}$/)
            .nullable(),
        })
        .parse({
          id: token.id,
          name: token.name,
          symbol: token.symbol,
          status: token.status,
          decimals: token.decimals,
          chainId: token.chain_id,
          address: token.token_proxy_address,
        });
    },
    /**
     * XKOVA rejected this staff session on a resource call. Blocks local resolution exactly as the
     * published helper does for a 401/403 during `resolveSession` (`logoutPending`), without a remote
     * call; a later explicit logout still revokes remotely. Absent records are left absent.
     */
    async endLocalSession(reference: string) {
      await input.stores.sessions.runExclusive(reference, async () => {
        const stored = await input.stores.sessions.get(reference);
        if (stored && !stored.logoutPending)
          await input.stores.sessions.replace(reference, {
            ...stored,
            logoutPending: true,
          });
      });
    },
    /** Logout blocks local resolution before the remote RPC; repeat only logout after a lost response. */
    async logout(reference: string) {
      await sdk.logoutSession({
        reference,
        sessionStore: input.stores.sessions,
      });
    },
  };
}
