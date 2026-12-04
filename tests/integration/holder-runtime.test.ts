import {
  XKOVAMemberBffClient,
  readXKOVAMemberCookie,
} from '@xkova/sdk/member-bff';
import {
  readCommittedMemberCallback,
  dropCompletedCallbackResponse,
} from '../support/member-callback.js';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import request from 'supertest';
import { createHolderApp } from '../../apps/api/src/holder/app.js';
import {
  HolderTransfers,
  holderSigningData,
  type HolderWork,
  type HolderFence,
} from '../../apps/api/src/holder/transfers.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { holderFixture } from '../support/holder-fixture.js';
import { holderUpstream } from '../support/holder-provider.js';

if (!process.env.DATABASE_URL)
  throw new Error('Use the holder-only isolated PostgreSQL runner');
const databaseUrl = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString: databaseUrl, max: 12 });
let app: Awaited<ReturnType<typeof createHolderApp>> | undefined;
beforeAll(async () => {
  const durability = await pool.query(
    "SELECT current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS commit_mode,current_setting('full_page_writes') AS full_page_writes,current_setting('wal_level') AS wal_level",
  );
  expect(durability.rows[0]).toEqual({
    fsync: 'on',
    commit_mode: 'on',
    full_page_writes: 'on',
    wal_level: 'replica',
  });
  await pool.query(await readFile('migrations/001-foundation.sql', 'utf8'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  app = undefined;
});
afterAll(async () => pool.end());
const cookies = (response: request.Response) =>
  (response.headers['set-cookie'] as unknown as string[]) ?? [];
function cookie(response: request.Response, suffix: string) {
  const found = cookies(response).find((v) =>
    v.split('=')[0]?.endsWith(suffix),
  );
  expect(found).toBeTruthy();
  return found!.split(';')[0]!;
}
async function start(upstream: ReturnType<typeof holderUpstream>) {
  app = await createHolderApp(upstream.settings, undefined, {
    fetchImpl: upstream.fetchImpl,
  });
  await app.listen(0, '127.0.0.1');
  return app.getHttpServer();
}
async function begin(
  server: ReturnType<NonNullable<typeof app>['getHttpServer']>,
  upstream: ReturnType<typeof holderUpstream>,
  provider = 'auth0',
) {
  const response = await request(server)
    .post(`/api/auth/${provider}/start`)
    .set('Origin', upstream.settings.origin)
    .send({})
    .expect(200);
  return {
    cookie: cookie(response, `flow-${provider}`),
    callback: upstream.callback(response.body.authorizationUrl),
  };
}

describe('HT09–HT12 holder BFF HTTP, actual encrypted PostgreSQL and signed synthetic OIDC; no live acceptance', () => {
  it.each(['auth0', 'cognito', 'oidc'] as const)(
    'keeps the original existing-member binding on normal %s callbacks and completed retries',
    async (provider) => {
      // The generic `oidc` ID runs beside both tested IDs, with its own registration and member.
      const u = holderUpstream(
        databaseUrl,
        provider === 'oidc' ? ['auth0', 'cognito', 'oidc'] : undefined,
      );
      u.controls.enrollmentCreated = false;
      const server = await start(u),
        flow = await begin(server, u, provider);
      if (provider === 'oidc')
        expect(
          (await request(server).get('/api/runtime').expect(200)).body
            .providers,
        ).toEqual(['auth0', 'cognito', 'oidc']);
      const first = await request(server)
        .get(flow.callback)
        .set('Cookie', flow.cookie)
        .expect(303);
      const original = await readCommittedMemberCallback(
        pool,
        u.settings,
        provider,
        flow.callback,
      );
      const registration = u.settings.providers.find((p) => p.id === provider)!;
      expect(original.callback.enrollment).toMatchObject({
        accountHolderId: u.holders.get(provider),
        applicationId: registration.applicationId,
        applicationConfigVersion: registration.applicationConfigVersion,
        providerNamespace: registration.providerNamespace,
        subjectHash: createHash('sha256').update('same-subject').digest('hex'),
        assurance: { nonceBound: true },
      });
      expect(original.session.applicationData).toEqual({ provider });
      expect(original.session.accountHolderId).toBe(
        original.callback.enrollment!.accountHolderId,
      );
      expect(
        createHash('sha256')
          .update(original.session.providerSubject)
          .digest('hex'),
      ).not.toBe(original.callback.enrollment!.subjectHash);
      const recovered = await request(server)
        .get(flow.callback)
        .set('Cookie', flow.cookie)
        .expect(303);
      expect(cookie(recovered, 'sandbox')).toBe(cookie(first, 'sandbox'));
      expect(u.observed.providerExchanges).toBe(1);
      expect(u.observed.enrollments).toHaveLength(1);
      expect(
        (
          await readCommittedMemberCallback(
            pool,
            u.settings,
            provider,
            flow.callback,
          )
        ).reference,
      ).toBe(original.reference);
      const auth = new XKOVAMemberBffClient({
        baseUrl: u.settings.apiUrl,
        apiKey: registration.apiKey,
        publishableKey: registration.publishableKey,
        fetchImpl: u.fetchImpl,
      });
      await auth.signOutExactSession(original.session.sessionId);
      await expect(
        auth.getSession(original.session.sessionId),
      ).rejects.toMatchObject({
        status: 401,
        code: 'member_auth_session_revoked',
      });
    },
  );

  it.each(['auth0', 'cognito'] as const)(
    'cleans the original existing-member %s session after callback response loss and restart without a delivered cookie',
    async (provider) => {
      const u = holderUpstream(databaseUrl);
      u.controls.enrollmentCreated = false;
      let server = await start(u);
      const flow = await begin(server, u, provider);
      let droppedStatus: number | undefined;
      server.prependOnceListener(
        'request',
        dropCompletedCallbackResponse(flow.callback, (status) => {
          droppedStatus = status;
        }),
      );
      await expect(
        request(server).get(flow.callback).set('Cookie', flow.cookie),
      ).rejects.toThrow(/socket hang up|ECONNRESET|aborted/i);
      expect(droppedStatus).toBe(303);
      const original = await readCommittedMemberCallback(
        pool,
        u.settings,
        provider,
        flow.callback,
      );
      expect(original.callback.enrollment!.accountHolderId).toBe(
        original.session.accountHolderId,
      );
      expect(original.session.applicationData).toEqual({ provider });
      await app!.close();
      app = undefined;
      server = await start(u);
      const registration = u.settings.providers.find((p) => p.id === provider)!;
      const auth = new XKOVAMemberBffClient({
        baseUrl: u.settings.apiUrl,
        apiKey: registration.apiKey,
        publishableKey: registration.publishableKey,
        fetchImpl: u.fetchImpl,
      });
      expect(
        (await auth.getSession(original.session.sessionId)).accountHolderId,
      ).toBe(original.callback.enrollment!.accountHolderId);
      await auth.signOutExactSession(original.session.sessionId);
      await expect(
        auth.getSession(original.session.sessionId),
      ).rejects.toMatchObject({
        status: 401,
        code: 'member_auth_session_revoked',
      });
      expect(u.observed.logouts).toContain(original.session.sessionId);
      expect(u.observed.providerExchanges).toBe(1);
      expect(u.observed.enrollments).toHaveLength(1);
      expect(
        (await request(server).get('/api/holder/session').expect(200)).body,
      ).toEqual({ signedIn: false });
    },
  );

  it('pins safe holder runtime metadata to the selected sandbox installation without credentials', async () => {
    const u = holderUpstream(databaseUrl),
      server = await start(u);
    const response = await request(server).get('/api/runtime').expect(200);
    expect(response.body).toMatchObject({
      mode: 'sandbox',
      identity: 'holder',
      starter: 'token-issuer',
      apiOrigin: u.settings.apiUrl,
      signingOrigin: u.settings.signingOrigin,
      tenantId: u.settings.tenantId,
      workspaceId: u.settings.workspaceId,
      liveQualification: 'unverified',
    });
    expect(JSON.stringify(response.body)).not.toContain(u.settings.relayApiKey);
    for (const provider of u.settings.providers) {
      expect(JSON.stringify(response.body)).not.toContain(provider.apiKey);
      expect(JSON.stringify(response.body)).not.toContain(
        provider.clientSecret,
      );
    }
  });
  it('recovers durably staged signed enrollment after restart, separates Auth0/Cognito and enforces origin/CSRF/exact logout', async () => {
    const u = holderUpstream(databaseUrl);
    let server = await start(u);
    const flow = await begin(server, u);
    await request(server).get(flow.callback).expect(400);
    u.controls.enrollmentUnavailable = true;
    const pending = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.cookie)
      .expect(303);
    expect(pending.headers.location).toContain('recoverable');
    expect(u.observed.providerExchanges).toBe(1);
    await app!.close();
    app = undefined;
    u.controls.enrollmentUnavailable = false;
    server = await start(u);
    const recovered = await request(server)
      .post('/api/auth/auth0/retry')
      .set('Origin', u.settings.origin)
      .set('Cookie', flow.cookie)
      .send({})
      .expect(200);
    const memberCookie = cookie(recovered, 'sandbox');
    const flags = cookies(recovered).find((v) => v.startsWith(memberCookie));
    expect(flags).toMatch(/Secure/);
    expect(flags).toMatch(/HttpOnly/);
    expect(flags).toMatch(/SameSite=Strict/);
    const session = await request(server)
      .get('/api/holder/session')
      .set('Cookie', memberCookie)
      .expect(200);
    expect(session.body.accountHolderId).toBe(u.holders.get('auth0'));
    expect(JSON.stringify(session.body)).not.toMatch(
      /same-subject|fixture-refresh|proof_token|session_id|xkv_test/,
    );
    expect(u.observed.providerExchanges).toBe(1);
    expect(new Set(u.observed.enrollments).size).toBe(1);
    await request(server)
      .get('/api/workforce/session')
      .set('Cookie', memberCookie)
      .expect(404);
    await request(server)
      .post('/api/holder/transfers')
      .set('Origin', u.settings.origin)
      .set('Cookie', memberCookie)
      .set('X-CSRF-Token', session.body.csrf)
      .send({
        reference: randomUUID(),
        recipient: `0x${'2'.repeat(40)}`,
        amount: '1',
        from: `0x${'9'.repeat(40)}`,
      })
      .expect(400);
    await request(server)
      .post('/api/holder/wallet/provision')
      .set('Origin', u.settings.origin)
      .set('Cookie', memberCookie)
      .send({})
      .expect(403);
    await request(server)
      .post('/api/holder/wallet/provision')
      .set('Origin', 'https://wrong.example.test')
      .set('Cookie', memberCookie)
      .set('X-CSRF-Token', session.body.csrf)
      .send({})
      .expect(403);
    const provision = () =>
      request(server)
        .post('/api/holder/wallet/provision')
        .set('Origin', u.settings.origin)
        .set('Cookie', memberCookie)
        .set('X-CSRF-Token', session.body.csrf)
        .send({})
        .expect(200);
    await Promise.all([provision(), provision()]);
    expect(new Set(u.observed.provisioningKeys).size).toBe(1);
    await request(server)
      .get('/api/holder/session?accountHolderId=browser-selected')
      .set('Cookie', memberCookie)
      .expect(400);
    const secondFlow = await begin(server, u, 'cognito');
    const second = await request(server)
      .get(secondFlow.callback)
      .set('Cookie', secondFlow.cookie)
      .expect(303);
    const cognito = await request(server)
      .get('/api/holder/session')
      .set('Cookie', cookie(second, 'sandbox'))
      .expect(200);
    expect(cognito.body.accountHolderId).not.toBe(session.body.accountHolderId);
    await request(server)
      .post('/api/holder/logout')
      .set('Origin', u.settings.origin)
      .set('Cookie', memberCookie)
      .set('X-CSRF-Token', session.body.csrf)
      .send({})
      .expect(204);
    await request(server)
      .get('/api/holder/workspace')
      .set('Cookie', memberCookie)
      .expect(401);
  });
  it('rejects a wrong signed proof nonce, changed callback and an established member that differs from enrollment', async () => {
    const u = holderUpstream(databaseUrl);
    const server = await start(u);
    const flow = await begin(server, u);
    await request(server)
      .get(flow.callback.replace('/auth0/', '/cognito/'))
      .set('Cookie', flow.cookie)
      .expect(400);
    u.controls.proofNonceWrong = true;
    const response = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.cookie)
      .expect(303);
    expect(response.headers.location).toContain('failed');
    expect(u.observed.enrollments).toHaveLength(0);
    u.controls.proofNonceWrong = false;
    const second = await begin(server, u);
    u.controls.wrongSessionHolder = true;
    const mismatch = await request(server)
      .get(second.callback)
      .set('Cookie', second.cookie)
      .expect(303);
    expect(cookies(mismatch)).toEqual([]);
    expect(mismatch.headers.location).toContain('recoverable');
  });
  it('keeps unresolved financial fences encrypted across restart and serializes two replicas on the same holder', async () => {
    const prefix = `holder-test:${randomUUID()}`,
      cipher = new RecordCipher(
        'synthetic',
        new Map([['synthetic', randomBytes(32)]]),
      );
    const stores = () => ({
      works: new HelperStore<HolderWork>(pool, `${prefix}:works`, cipher),
      fences: new HelperStore<HolderFence>(pool, `${prefix}:fences`, cipher),
    });
    const f = holderFixture(stores()),
      other = new HolderTransfers(
        f.settings,
        f.tokenization,
        stores().works,
        stores().fences,
      );
    const prepared = await Promise.allSettled([
      f.service.prepare(f.member, f.input),
      other.prepare(f.member, { ...f.input, reference: randomUUID() }),
    ]);
    expect(prepared.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
    const reference = (
      prepared.find((v) => v.status === 'fulfilled') as PromiseFulfilledResult<
        Awaited<ReturnType<typeof f.service.prepare>>
      >
    ).value.reference;
    await f.service.build(f.member, reference);
    f.loseRelay();
    await expect(f.service.relay(f.member, reference)).rejects.toThrow(
      'lost relay',
    );
    expect((await other.reconcile(f.member, reference)).phase).toBe('pending');
    expect(f.calls.filter((v) => v.kind === 'relay')).toHaveLength(1);
    await expect(
      other.prepare(f.member, { ...f.input, reference: randomUUID() }),
    ).rejects.toThrow('unresolved');
    const raw = JSON.stringify(
      (
        await pool.query(
          'SELECT envelope FROM helper_records WHERE namespace LIKE $1',
          [`${prefix}:%`],
        )
      ).rows,
    );

    expect(raw).not.toContain(f.input.recipient);
    const rows = await pool.query(
      'SELECT expires_at FROM helper_records WHERE namespace=$1',
      [`${prefix}:fences`],
    );
    expect(new Date(rows.rows[0].expires_at).getUTCFullYear()).toBe(9999);
  });
});

const memberCookieName = '__Host-token-issuer-holder-sandbox';
async function signIn(
  server: ReturnType<NonNullable<typeof app>['getHttpServer']>,
  upstream: ReturnType<typeof holderUpstream>,
  provider = 'auth0',
) {
  const flow = await begin(server, upstream, provider);
  const done = await request(server)
    .get(flow.callback)
    .set('Cookie', flow.cookie)
    .expect(303);
  const memberCookie = cookie(done, 'sandbox');
  const session = await request(server)
    .get('/api/holder/session')
    .set('Cookie', memberCookie)
    .expect(200);
  expect(session.body.signedIn).toBe(true);
  return {
    cookie: memberCookie,
    csrf: session.body.csrf as string,
    reference: readXKOVAMemberCookie(memberCookie, memberCookieName)!,
  };
}
/** Pass-through stderr capture for the bounded request-failure line. */
function captureStderr() {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  vi.spyOn(process.stderr, 'write').mockImplementation(((
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ) => {
    lines.push(String(chunk));
    return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stderr.write);
  return lines;
}
/** Longer than the holder BFF's short validation reuse window, so the next read validates upstream again. */
const pastValidationReuse = () =>
  new Promise((resolve) => setTimeout(resolve, 3_300));

describe('HT21–HT24 holder pool, lock and request-failure regressions (PostgreSQL + synthetic upstream; not live evidence)', () => {
  it('HT21 serves a burst of holder reads with a slow session endpoint through one shared validation', async () => {
    const u = holderUpstream(databaseUrl),
      server = await start(u),
      member = await signIn(server, u);
    await pastValidationReuse();
    u.controls.sessionDelayMs = 1500;
    const checks = u.observed.sessionChecks;
    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: 16 }, () =>
        request(server).get('/api/holder/session').set('Cookie', member.cookie),
      ),
    );
    const elapsed = Date.now() - started;
    expect(results.map((result) => result.status)).toEqual(
      results.map(() => 200),
    );
    expect(results.every((result) => result.body.signedIn === true)).toBe(true);
    expect(u.observed.sessionChecks - checks).toBe(1);
    expect(elapsed).toBeLessThan(8000);
  }, 60_000);

  it('HT22 refuses logout replay at once and honors upstream revocation on a later read', async () => {
    const u = holderUpstream(databaseUrl),
      server = await start(u),
      member = await signIn(server, u);
    await request(server)
      .get('/api/holder/session')
      .set('Cookie', member.cookie)
      .expect(200);
    await request(server)
      .post('/api/holder/logout')
      .set('Origin', u.settings.origin)
      .set('Cookie', member.cookie)
      .set('X-CSRF-Token', member.csrf)
      .send({})
      .expect(204);
    expect(
      (
        await request(server)
          .get('/api/holder/session')
          .set('Cookie', member.cookie)
          .expect(200)
      ).body,
    ).toEqual({ signedIn: false });
    await request(server)
      .post('/api/holder/wallet/provision')
      .set('Origin', u.settings.origin)
      .set('Cookie', member.cookie)
      .set('X-CSRF-Token', member.csrf)
      .send({})
      .expect(401);
    const other = await signIn(server, u, 'cognito');
    const stored = await new HelperStore<{
      sessionId: string;
      expiresAt: number;
    }>(
      pool,
      `${u.settings.starter}:sandbox:sessions`,
      new RecordCipher(
        'current',
        new Map([['current', u.settings.encryptionKey]]),
      ),
    ).get(other.reference);
    const registration = u.settings.providers.find((p) => p.id === 'cognito')!;
    await new XKOVAMemberBffClient({
      baseUrl: u.settings.apiUrl,
      apiKey: registration.apiKey,
      publishableKey: registration.publishableKey,
      fetchImpl: u.fetchImpl,
    }).signOutExactSession(stored!.sessionId);
    await pastValidationReuse();
    expect(
      (
        await request(server)
          .get('/api/holder/session')
          .set('Cookie', other.cookie)
          .expect(200)
      ).body,
    ).toEqual({ signedIn: false });
  }, 60_000);

  it('HT25 caps a provider-bound session at its real end, does not refresh-storm and ends it with 401 SESSION_ENDED', async () => {
    const u = holderUpstream(databaseUrl);
    u.controls.proofBoundMs = 6000; // customer-OIDC session bounded by a 6 s provider ID token
    const server = await start(u),
      flow = await begin(server, u);
    const signedIn = Date.now();
    const done = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.cookie)
      .expect(303);
    const raw = cookies(done).find((v) =>
      v.split('=')[0]?.endsWith('sandbox'),
    )!;
    const maxAge = Number(/Max-Age=(\d+)/i.exec(raw)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(1);
    expect(maxAge).toBeLessThanOrEqual(6); // not the 3600 s application lifetime
    const memberCookie = raw.split(';')[0]!;
    const first = await request(server)
      .get('/api/holder/session')
      .set('Cookie', memberCookie)
      .expect(200);
    expect(first.body.signedIn).toBe(true);
    // The browser is told the real end (about 6 s after the proof exchange), not the 3600 s application lifetime.
    expect(Date.parse(first.body.expiresAt)).toBeLessThanOrEqual(
      Date.now() + 6000,
    );
    const refreshesAfterFirst = u.observed.refreshes;
    expect(refreshesAfterFirst).toBeLessThanOrEqual(1);
    // Inside the final minute every request used to refresh again; a non-extending session refreshes no more.
    await Promise.all(
      Array.from({ length: 8 }, () =>
        request(server)
          .get('/api/holder/session')
          .set('Cookie', memberCookie)
          .expect(200),
      ),
    );
    for (let i = 0; i < 4; i++)
      await request(server)
        .get('/api/holder/session')
        .set('Cookie', memberCookie)
        .expect(200);
    expect(u.observed.refreshes).toBe(refreshesAfterFirst);
    // After the provider-bound end: protected routes answer 401 SESSION_ENDED (never 502) and clear the cookie.
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, signedIn + 7000 - Date.now())),
    );
    const ended = await request(server)
      .post('/api/holder/wallet/provision')
      .set('Origin', u.settings.origin)
      .set('Cookie', memberCookie)
      .set('X-CSRF-Token', first.body.csrf)
      .send({})
      .expect(401);
    expect(ended.body.code).toBe('SESSION_ENDED');
    expect(
      cookies(ended).some(
        (v) =>
          v.startsWith('__Host-token-issuer-holder-sandbox=') &&
          /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(v),
      ),
    ).toBe(true);
    expect(
      (
        await request(server)
          .get('/api/holder/session')
          .set('Cookie', memberCookie)
          .expect(200)
      ).body,
    ).toEqual({ signedIn: false });
    expect(u.observed.refreshes).toBe(refreshesAfterFirst);
  }, 60_000);

  it('HT26 answers 401 SESSION_ENDED, not 502, when XKOVA revokes the holder session behind a protected call', async () => {
    const u = holderUpstream(databaseUrl),
      server = await start(u),
      member = await signIn(server, u, 'cognito');
    const stored = await new HelperStore<{
      sessionId: string;
      expiresAt: number;
    }>(
      pool,
      `${u.settings.starter}:sandbox:sessions`,
      new RecordCipher(
        'current',
        new Map([['current', u.settings.encryptionKey]]),
      ),
    ).get(member.reference);
    const registration = u.settings.providers.find((p) => p.id === 'cognito')!;
    await new XKOVAMemberBffClient({
      baseUrl: u.settings.apiUrl,
      apiKey: registration.apiKey,
      publishableKey: registration.publishableKey,
      fetchImpl: u.fetchImpl,
    }).signOutExactSession(stored!.sessionId);
    await pastValidationReuse();
    const refused = await request(server)
      .post('/api/holder/wallet/provision')
      .set('Origin', u.settings.origin)
      .set('Cookie', member.cookie)
      .set('X-CSRF-Token', member.csrf)
      .send({})
      .expect(401);
    expect(refused.body.code).toBe('SESSION_ENDED');
    expect(
      cookies(refused).some((v) =>
        v.startsWith('__Host-token-issuer-holder-sandbox='),
      ),
    ).toBe(true);
  }, 60_000);

  it('HT23 maps a holder session lock timeout to a retryable 503 and writes one bounded log line', async () => {
    const u = holderUpstream(databaseUrl),
      server = await start(u),
      member = await signIn(server, u);
    const lines = captureStderr();
    const holder = await pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        JSON.stringify([
          `${u.settings.starter}:sandbox:sessions`,
          member.reference,
        ]),
      ]);
      const busy = await request(server)
        .get('/api/holder/session')
        .set('Cookie', member.cookie)
        .expect(503);
      expect(busy.body.code).toBe('LOCAL_STATE_BUSY');
      expect(busy.body.message).not.toMatch(/upstream/i);
      expect(busy.headers['retry-after']).toBe('2');
    } finally {
      await holder.query('SELECT pg_advisory_unlock_all()');
      holder.release();
    }
    const logged = lines
      .filter((line) => line.includes('"request_failed"'))
      .map((line) => JSON.parse(line));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      event: 'request_failed',
      method: 'GET',
      route: '/api/holder/session',
      status: 503,
      failure: 'local',
      errorClass: 'DatabaseError',
      code: '55P03',
    });
    const text = lines.join('');
    expect(text).not.toContain(member.reference);
    expect(text).not.toMatch(/xkv_test_|fixture-refresh|fixture-only/);
    await request(server)
      .get('/api/holder/session')
      .set('Cookie', member.cookie)
      .expect(200);
  }, 60_000);

  it('HT24 holds no advisory lock during holder upstream reads and fences concurrent identical build and relay to one upstream call', async () => {
    const prefix = `holder-test:${randomUUID()}`,
      cipher = new RecordCipher(
        'synthetic',
        new Map([['synthetic', randomBytes(32)]]),
      );
    const f = holderFixture({
      works: new HelperStore<HolderWork>(pool, `${prefix}:works`, cipher),
      fences: new HelperStore<HolderFence>(pool, `${prefix}:fences`, cipher),
    });
    let phase = '';
    const held: Record<string, number> = {};
    const observe = <T extends Record<string, unknown>>(target: T) => {
      for (const [name, value] of Object.entries(target))
        if (typeof value === 'function')
          Reflect.set(target, name, async (...args: unknown[]) => {
            if (phase) {
              const locks = await pool.query(
                "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted",
              );
              const key = `${phase}:${name}`;
              held[key] = Math.max(held[key] ?? 0, locks.rows[0].n);
            }
            return (value as (...a: unknown[]) => Promise<unknown>)(...args);
          });
    };
    observe(f.tokenization as unknown as Record<string, unknown>);
    observe(
      (f.member as unknown as { resources: { self: Record<string, unknown> } })
        .resources.self,
    );
    phase = 'prepare';
    await f.service.prepare(f.member, f.input);
    phase = '';
    // Concurrent identical reviews for a separate holder still save exactly one review and fence.
    const g = holderFixture({
      works: new HelperStore<HolderWork>(pool, `${prefix}:g-works`, cipher),
      fences: new HelperStore<HolderFence>(pool, `${prefix}:g-fences`, cipher),
    });
    const raced = await Promise.all(
      Array.from({ length: 4 }, () => g.service.prepare(g.member, g.input)),
    );
    expect(new Set(raced.map((value) => value.reference))).toEqual(
      new Set([g.input.reference]),
    );
    const reference = f.input.reference;
    const built = await Promise.all(
      Array.from({ length: 6 }, () => f.service.build(f.member, reference)),
    );
    expect(new Set(built.map((value) => value.operationId)).size).toBe(1);
    expect(f.calls.filter((call) => call.kind === 'build')).toHaveLength(1);
    phase = 'reconcile';
    expect((await f.service.reconcile(f.member, reference)).phase).toBe(
      'ready',
    );
    phase = 'hosted';
    await f.service.hostedStatus(f.member, reference);
    phase = 'workspace';
    expect(
      (await f.service.workspace(f.member)).currentTransfer?.reference,
    ).toBe(reference);
    phase = '';
    const relayed = await Promise.allSettled(
      Array.from({ length: 6 }, () => f.service.relay(f.member, reference)),
    );
    expect(relayed.every((value) => value.status === 'fulfilled')).toBe(true);
    expect(f.calls.filter((call) => call.kind === 'relay')).toHaveLength(1);
    expect(Object.keys(held)).toEqual(
      expect.arrayContaining([
        'prepare:retrieve',
        'prepare:read',
        'prepare:walletReadiness',
        'reconcile:getOperation',
        'hosted:hostedTokenTransferStatus',
        'workspace:walletReadiness',
        'workspace:retrieve',
      ]),
    );
    expect(held).toEqual(
      Object.fromEntries(Object.keys(held).map((name) => [name, 0])),
    );
  }, 60_000);
});
