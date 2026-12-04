import { describe, expect, it } from 'vitest';
import { runtimeSchema } from '../../apps/web/src/sandbox/client.js';

/** Safe runtime metadata supports exact installation preflight and carries no authority. */
describe('sandbox runtime metadata boundary', () => {
  const runtime = {
    mode: 'sandbox',
    starter: 'treasury',
    identity: 'workforce',
    provider: 'auth0',
    apiOrigin: 'https://api.example.test',
    signingOrigin: 'https://sign.example.test',
    tenantId: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    liveQualification: 'unverified',
  };
  it('accepts exact safe identifiers and supported sandbox origins', () => {
    expect(runtimeSchema.parse(runtime)).toEqual(runtime);
  });
  it('rejects missing/malformed identity, production mutations and extra credential fields', () => {
    for (const invalid of [
      { ...runtime, tenantId: undefined },
      { ...runtime, workspaceId: 'arbitrary' },
      { ...runtime, apiOrigin: 'https://api.xkova.com' },
      { ...runtime, apiOrigin: 'https://api.example.test/v1' },
      { ...runtime, signingOrigin: 'http://sign.example.test' },
      { ...runtime, signingOrigin: undefined },
      { ...runtime, apiKey: 'synthetic-forbidden' },
    ])
      expect(runtimeSchema.safeParse(invalid).success).toBe(false);
  });
});

import { holderRuntime } from '@starter/contracts';
it('requires the holder runtime to name its exact sandbox origin/tenant/workspace without credentials', () => {
  const runtime = {
    mode: 'sandbox',
    identity: 'holder',
    starter: 'token-issuer',
    providers: ['auth0'],
    chainRef: 'eip155:43113',
    liveQualification: 'unverified',
    apiOrigin: 'https://api.example.test',
    signingOrigin: 'https://sign.example.test',
    tenantId: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-000000000002',
  };
  expect(holderRuntime.parse(runtime)).toEqual(runtime);
  for (const invalid of [
    { ...runtime, tenantId: undefined },
    { ...runtime, apiOrigin: 'https://api.xkova.com' },
    { ...runtime, relayApiKey: 'synthetic-forbidden' },
  ])
    expect(holderRuntime.safeParse(invalid).success).toBe(false);
});
