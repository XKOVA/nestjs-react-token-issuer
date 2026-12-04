import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { expect } from 'vitest';
import type { ProviderId } from '@starter/contracts';
import type { HolderSettings } from '../../apps/api/src/holder/config.js';
import { holderFixture } from './holder-fixture.js';

/** Versioned synthetic IdP/customer-API double. No network fallback or real provider identity is permitted. */
export function holderUpstream(
  databaseUrl: string,
  providerIds: ProviderId[] = ['auth0', 'cognito'],
) {
  const workspaceId = randomUUID();
  const settings: HolderSettings = {
    ...holderFixture().settings,
    origin: 'https://localhost:5646',
    starter: 'token-issuer-holder',
    databaseUrl,
    encryptionKey: randomBytes(32),
    csrfSecret: randomBytes(32),
    apiUrl: 'https://sandbox-api.xkova.com',
    allowedApiOrigins: ['https://sandbox-api.xkova.com'],
    signingOrigin: 'https://sign.example.test',
    workspaceId,
    providers: providerIds.map((id, index) => ({
      id,
      issuer: `https://${id}.example.test/`,
      providerNamespace: `oidc:https://${id}.example.test/`,
      clientId: `fixture-${id}`,
      clientSecret: `fixture-only-${id}-secret`,
      jwksUri: `https://${id}.example.test/jwks`,
      applicationId: randomUUID(),
      publishableKey: `xkova_pk_sandbox_${String(index).repeat(24)}`,
      apiKey: `xkv_test_fixture_${id}`,
      applicationConfigVersion: 3,
    })),
  };
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...keys.publicKey.export({ format: 'jwk' }),
    kid: 'fixture-key',
    alg: 'RS256',
    use: 'sig',
  };
  const holders = new Map(
    settings.providers.map((provider) => [provider.id, randomUUID()]),
  );
  const walletIds = new Map(
    settings.providers.map((provider) => [provider.id, randomUUID()]),
  );
  const sessions = new Map<
    string,
    {
      holder: string;
      subject: string;
      provider: string;
      revoked: boolean;
      deadline?: number;
    }
  >();
  const codes = new Map<
    string,
    { nonce: string; challenge: string; provider: string; subject: string }
  >();
  const attempts = new Map<string, string>();
  const controls = {
    enrollmentUnavailable: false,
    enrollmentCreated: true,
    providerResponseLost: false,
    wrongWalletOwner: false,
    wrongWorkspace: false,
    proofNonceWrong: false,
    wrongSessionHolder: false,
    /** Delays the XKOVA member session status endpoint to model a slow upstream validation. */
    sessionDelayMs: 0,
    /**
     * Models a customer-OIDC member session bounded by its provider ID token: when set, a new session ends this
     * many ms after the proof exchange, refresh returns 200 without extending it (expires_in counts down to 0),
     * and every call after the deadline is refused with member_auth_session_revoked.
     */
    proofBoundMs: 0,
  };
  const observed = {
    providerExchanges: 0,
    enrollments: [] as string[],
    proofExchanges: [] as string[],
    provisioningKeys: [] as string[],
    refreshes: 0,
    logouts: [] as string[],
    sessionChecks: 0,
  };
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  function material(id: string) {
    const session = sessions.get(id)!;
    return {
      session_id: id,
      refresh_token: `fixture-refresh-${id}`,
      expires_in: session.deadline
        ? Math.max(0, Math.floor((session.deadline - Date.now()) / 1000))
        : 3600,
      member: {
        account_holder_id: controls.wrongSessionHolder
          ? randomUUID()
          : session.holder,
        provider_subject: session.subject,
      },
    };
  }
  const fetchImpl: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    const provider = settings.providers.find(
      (item) => new URL(item.issuer).origin === url.origin,
    );
    if (provider) {
      if (url.pathname.endsWith('/.well-known/openid-configuration'))
        return Response.json({
          issuer: provider.issuer,
          authorization_endpoint: `${provider.issuer}authorize`,
          token_endpoint: `${provider.issuer}token`,
          jwks_uri: provider.jwksUri,
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
          subject_types_supported: ['public'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
        });
      if (url.pathname === '/jwks') return Response.json({ keys: [jwk] });
      if (url.pathname === '/token') {
        observed.providerExchanges++;
        const body = new URLSearchParams(String(options?.body));
        const code = codes.get(body.get('code') ?? '');
        if (!code)
          return Response.json({ error: 'invalid_grant' }, { status: 400 });
        expect(code.provider).toBe(provider.id);
        expect(body.get('client_secret')).toBe(provider.clientSecret);
        expect(body.get('redirect_uri')).toBe(
          `${settings.origin}/api/auth/${provider.id}/callback`,
        );
        expect(
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url'),
        ).toBe(code.challenge);
        codes.delete(body.get('code')!);
        if (controls.providerResponseLost)
          throw new TypeError(
            'Controlled provider response loss after code consumption',
          );
        const now = Math.floor(Date.now() / 1000);
        const data = `${encode({ alg: 'RS256', kid: jwk.kid })}.${encode({ iss: provider.issuer, aud: provider.clientId, sub: code.subject, nonce: controls.proofNonceWrong ? 'wrong-nonce' : code.nonce, iat: now, auth_time: now, exp: now + 300, token_use: 'id' })}`;
        return Response.json({
          access_token: 'fixture-access-only',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: `${data}.${sign('RSA-SHA256', Buffer.from(data), keys.privateKey).toString('base64url')}`,
        });
      }
      throw new Error('Unexpected synthetic provider request');
    }
    if (url.origin !== settings.apiUrl)
      throw new Error('Unexpected upstream origin; no network fallback');
    const headers = new Headers(options?.headers);
    const path = url.pathname.replace(/^\/v1/, '');
    if (path === '/tenant/member-auth/applications')
      return Response.json({
        data: settings.providers.map((p) => ({
          id: p.applicationId,
          workspace_id: controls.wrongWorkspace ? randomUUID() : workspaceId,
          status: 'active',
          provider_kind: 'oidc',
          publishable_key: p.publishableKey,
          issuer: p.issuer,
          provider_namespace: p.providerNamespace,
          audience: p.clientId,
          jwks_uri: p.jwksUri,
          config_version: p.applicationConfigVersion,
          proof_binding_mode: 'authorization_nonce',
          allowed_jwt_algorithms: ['RS256'],
        })),
      });
    if (path.endsWith('/allowed-origins'))
      return Response.json({ data: [{ origin: settings.origin }] });
    if (path.endsWith('/redirect-urls'))
      return Response.json({
        data: settings.providers.map((p) => ({
          url: `${settings.origin}/api/auth/${p.id}/callback`,
          purpose: 'authorization_result',
        })),
      });
    const selected = settings.providers.find(
      (p) => p.publishableKey === headers.get('x-xkova-publishable-key'),
    );
    if (selected)
      expect(headers.get('authorization')).toBe(`Bearer ${selected.apiKey}`);
    const body = options?.body ? JSON.parse(String(options.body)) : {};
    if (path === '/member-auth/proof/challenges') {
      expect(body.origin).toBe(settings.origin);
      return Response.json({
        nonce: randomBytes(32).toString('base64url'),
        expires_at: new Date(Date.now() + 300_000).toISOString(),
      });
    }
    if (path === '/member-auth/enrollments') {
      observed.enrollments.push(headers.get('idempotency-key')!);
      if (controls.enrollmentUnavailable)
        throw new TypeError('Controlled enrollment transport loss');
      expect(body.external_sub).toBe('same-subject');
      expect(body.application_config_version).toBe(
        selected!.applicationConfigVersion,
      );
      return Response.json({
        application_id: selected!.applicationId,
        publishable_key: selected!.publishableKey,
        application_config_version: selected!.applicationConfigVersion,
        provider_namespace: `oidc:${selected!.issuer}`,
        account_holder_id: holders.get(selected!.id),
        created: controls.enrollmentCreated,
      });
    }
    if (path === '/member-auth/proof/exchange') {
      observed.proofExchanges.push(body.attempt_id);
      const claims = JSON.parse(
        Buffer.from(body.proof_token.split('.')[1], 'base64url').toString(),
      );
      expect(claims.iss).toBe(selected!.issuer);
      const id = attempts.get(body.attempt_id) ?? randomUUID();
      attempts.set(body.attempt_id, id);
      sessions.set(id, {
        holder: holders.get(selected!.id)!,
        provider: selected!.id,
        subject: `oidc:${selected!.issuer}:${claims.sub}`,
        revoked: false,
        ...(controls.proofBoundMs
          ? { deadline: Date.now() + controls.proofBoundMs }
          : {}),
      });
      return Response.json(material(id));
    }
    const pastDeadline = (s?: { deadline?: number }) =>
      !!s?.deadline && Date.now() >= s.deadline;
    if (path === '/member-auth/refresh') {
      observed.refreshes++;
      const id = body.refresh_token.slice('fixture-refresh-'.length);
      if (sessions.get(id)?.revoked || pastDeadline(sessions.get(id)))
        return Response.json(
          {
            code: 'member_auth_session_revoked',
            message: 'Fixture revoked',
            correlation_id: randomUUID(),
          },
          { status: 401 },
        );
      return Response.json(material(id));
    }
    const sessionId = headers.get('x-member-session-id')!;
    if (path === '/member-auth/session') {
      observed.sessionChecks++;
      if (controls.sessionDelayMs)
        await new Promise((resolve) =>
          setTimeout(resolve, controls.sessionDelayMs),
        );
    }
    const session = sessions.get(sessionId);
    if (!session || session.revoked || pastDeadline(session))
      return Response.json(
        {
          code: 'member_auth_session_revoked',
          message: 'Fixture revoked',
          correlation_id: randomUUID(),
        },
        { status: 401 },
      );
    if (path === '/member-auth/session')
      return Response.json({
        session_id: sessionId,
        account_holder_id: session.holder,
        provider_subject: session.subject,
        expires_at: new Date(
          session.deadline ?? Date.now() + 3600_000,
        ).toISOString(),
        action_readiness: {
          authorization_method: 'external_oidc',
          setup_status: 'externally_managed',
          action_authorization_enabled: false,
          requires_fresh_proof: true,
          provider_status: 'not_checked',
        },
      });
    if (path === '/member-auth/sign-out') {
      session.revoked = true;
      observed.logouts.push(sessionId);
      return new Response(null, { status: 204 });
    }
    if (path === '/account-holders/self')
      return Response.json({
        id: session.holder,
        state: 'active',
        merchant_role_state: 'none',
      });
    const wallet = {
      id: walletIds.get(session.provider as ProviderId),
      tenant_id: settings.tenantId,
      account_holder_id: controls.wrongWalletOwner
        ? randomUUID()
        : session.holder,
      address: `0x${'1'.repeat(40)}`,
      chain_id: settings.chainId,
      chain: {
        ref: settings.chainRef,
        kind: 'evm',
        is_testnet: true,
        name: 'Synthetic Fuji',
        native_symbol: 'AVAX',
      },
      custody_model: 'non_custodial',
      provider: 'thirdweb',
      state: 'active',
      monitoring_status: 'ready',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (path === '/account-holders/self/wallets')
      return Response.json({ data: [wallet] });
    if (path === '/account-holders/self/wallet-readiness')
      return Response.json({
        status: 'ready',
        wallets: [wallet],
        chains: [
          {
            wallet_id: wallet.id,
            chain: wallet.chain,
            ready: true,
            monitoring_status: 'ready',
          },
        ],
      });
    if (path === '/account-holders/self/wallet-provision') {
      observed.provisioningKeys.push(headers.get('idempotency-key')!);
      return Response.json({ status: 'processing' });
    }
    if (path === '/account-holders/self/balance')
      return Response.json({ balances: [], data_freshness: [] });
    if (path === '/account-holders/self/transactions')
      return Response.json({ data: [] });
    throw new Error('Unexpected customer API operation in controlled test');
  };
  return {
    settings,
    fetchImpl,
    controls,
    observed,
    holders,
    walletIds,
    /** Produces only a synthetic authorization code; the actual BFF must perform genuine PKCE/JWT checks. */
    callback(authorizationUrl: string) {
      const url = new URL(authorizationUrl),
        code = randomUUID();
      const p = settings.providers.find(
        (item) => new URL(item.issuer).origin === url.origin,
      )!;
      codes.set(code, {
        nonce: url.searchParams.get('nonce')!,
        challenge: url.searchParams.get('code_challenge')!,
        provider: p.id,
        subject: 'same-subject',
      });
      return `/api/auth/${p.id}/callback?state=${url.searchParams.get('state')}&code=${code}`;
    },
  };
}
