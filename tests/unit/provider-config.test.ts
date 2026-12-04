import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { holderRuntime } from '@starter/contracts';
import { loadWorkforceSettings } from '../../apps/api/src/sandbox/config.js';
import { holderSelection } from '../../apps/api/src/holder/config.js';
import { holderFixture } from '../support/holder-fixture.js';

/** Synthetic placeholder registration; no real provider, tenant or key. */
const staff = {
  provider: 'auth0',
  issuer: 'https://provider.example.test/',
  clientId: 'synthetic-client',
  clientSecret: 'synthetic-secret',
  jwksUri: 'https://provider.example.test/jwks',
  apiKey: 'xkv_test_synthetic-workforce',
  workforceKey: `xkova_wf_${'A'.repeat(43)}`,
  applicationId: randomUUID(),
  tenantId: randomUUID(),
  workspaceId: randomUUID(),
  providerNamespace: 'synthetic-workforce',
  allowedChainRefs: ['43113'],
};

async function loadStaff(record: unknown) {
  const dir = await mkdtemp(join(tmpdir(), 'provider-config-'));
  try {
    const file = join(dir, 'workforce.json');
    await writeFile(file, JSON.stringify(record), { mode: 0o600 });
    return await loadWorkforceSettings(
      {
        APP_MODE: 'sandbox',
        XKOVA_API_URL: 'https://sandbox-api.xkova.com',
        WORKFORCE_CONFIG_FILE: file,
        DATABASE_URL: 'postgresql://synthetic.invalid/db',
        RECORD_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
        CSRF_SECRET: randomBytes(32).toString('hex'),
      },
      'https://localhost:5446',
      'token-issuer',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function holderBase() {
  const {
    origin: _origin,
    starter: _starter,
    databaseUrl: _database,
    encryptionKey: _encryption,
    csrfSecret: _csrf,
    apiUrl: _api,
    allowedApiOrigins: _allowed,
    signingOrigin: _signing,
    ...selection
  } = holderFixture().settings;
  return selection;
}
const holderProvider = (id: string) => ({
  id,
  issuer: `https://${id}.example.test/`,
  providerNamespace: `synthetic:${id}`,
  clientId: `synthetic-${id}`,
  clientSecret: `synthetic-${id}-secret`,
  jwksUri: `https://${id}.example.test/jwks`,
  applicationId: randomUUID(),
  publishableKey: 'synthetic-public-selector-only',
  apiKey: `xkv_test_synthetic-${id}`,
  applicationConfigVersion: 1,
});

describe('provider ID configuration boundary for staff and holder sign-in (not live acceptance)', () => {
  it('accepts the generic oidc ID for staff sign-in and rejects unknown IDs or provider-only options', async () => {
    for (const id of ['auth0', 'cognito', 'oidc'])
      expect(
        (await loadStaff({ ...staff, provider: id })).provider.provider,
      ).toBe(id);
    for (const bad of [
      { ...staff, provider: 'okta' },
      // The staff file has no action connection option; unknown fields fail closed for every ID.
      { ...staff, provider: 'oidc', actionConnection: 'synthetic-connection' },
    ])
      await expect(loadStaff(bad)).rejects.toThrow(
        'Invalid private workforce registration file',
      );
  });

  it('accepts one holder record per ID including oidc, and rejects unknown, duplicate or extra records', () => {
    const base = holderBase();
    const three = ['auth0', 'cognito', 'oidc'].map(holderProvider);
    const parsed = holderSelection.safeParse({ ...base, providers: three });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.providers.map((p) => p.id)).toEqual([
      'auth0',
      'cognito',
      'oidc',
    ]);
    expect(
      holderSelection.safeParse({
        ...base,
        providers: [holderProvider('oidc')],
      }).success,
    ).toBe(true);
    for (const providers of [
      [holderProvider('okta')],
      [holderProvider('oidc'), holderProvider('oidc')],
      [{ ...holderProvider('oidc'), actionConnection: 'synthetic-connection' }],
      [...three, holderProvider('oidc')],
    ])
      expect(holderSelection.safeParse({ ...base, providers }).success).toBe(
        false,
      );
    const runtime = {
      mode: 'sandbox',
      identity: 'holder',
      starter: 'token-issuer',
      apiOrigin: 'https://sandbox-api.xkova.com',
      signingOrigin: 'https://sign.xkova.com',
      tenantId: randomUUID(),
      workspaceId: randomUUID(),
      providers: ['auth0', 'cognito', 'oidc'],
      chainRef: 'eip155:43113',
      liveQualification: 'unverified',
    };
    expect(holderRuntime.safeParse(runtime).success).toBe(true);
    expect(
      holderRuntime.safeParse({ ...runtime, providers: ['okta'] }).success,
    ).toBe(false);
  });
});
