import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import supertest from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createWorkforceApp } from '../../apps/api/src/sandbox/app.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { safeData, workforceUpstream } from '../support/workforce-upstream.js';

if (!process.env.DATABASE_URL)
  throw new Error('Use npm run test:db for the isolated database');
const databaseUrl = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString: databaseUrl });
const apps = new Set<NestExpressApplication>();
beforeAll(async () => {
  await promisify(execFile)(process.execPath, ['scripts/migrate.mjs']);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of apps) await app.close();
  apps.clear();
});
afterAll(async () => {
  for (const app of apps) await app.close();
  await pool.end();
});

async function environment(
  apiOrigin = 'https://sandbox-api.xkova.com',
  /** Optional controlled observation around the same synthetic upstream; never a network fallback. */
  wrap: (inner: typeof fetch) => typeof fetch = (inner) => inner,
) {
  const upstream = await workforceUpstream(
    'token-issuer',
    databaseUrl,
    apiOrigin,
  );
  const fetchImpl = wrap(upstream.fetchImpl);
  let app = await createWorkforceApp(upstream.settings, undefined, {
    fetchImpl,
  });
  apps.add(app);
  function actor(index: number) {
    const cookies = new Map<string, string>();
    let csrf = '';
    async function request(
      method: 'get' | 'post',
      path: string,
      body?: unknown,
      options: {
        csrf?: string;
        origin?: string;
        omitMainCookie?: boolean;
      } = {},
    ) {
      let req = supertest(app.getHttpServer())[method](path);
      const cookie = [...cookies]
        .filter(
          ([name]) => !options.omitMainCookie || !name.endsWith('-workforce'),
        )
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
      if (cookie) req = req.set('Cookie', cookie);
      if (method === 'post')
        req = req
          .set('Origin', options.origin ?? upstream.settings.origin)
          .set('X-Workforce-CSRF', options.csrf ?? csrf)
          .send(body ?? {});
      const diagnostic = process.env.WORKFORCE_TEST_DIAGNOSTICS === '1';
      const label =
        method.toUpperCase() +
        ' ' +
        new URL(path, 'https://fixture.example').pathname;
      const started = Date.now();
      if (diagnostic) console.info('[Controlled HTTP Start]', label);
      const result = await req;
      if (diagnostic)
        console.info(
          '[Controlled HTTP End]',
          label,
          result.status,
          Date.now() - started,
        );

      const setCookie = result.headers['set-cookie'];
      for (const value of Array.isArray(setCookie)
        ? setCookie
        : setCookie
          ? [setCookie]
          : []) {
        const [pair] = value.split(';'),
          at = pair!.indexOf('=');
        const name = pair!.slice(0, at),
          data = pair!.slice(at + 1);
        if (!data || /Max-Age=0/.test(value)) cookies.delete(name);
        else cookies.set(name, data);
      }
      return result;
    }
    async function login(returnWork?: string, resumeExpected = !!returnWork) {
      const start = await request(
        'post',
        '/api/workforce/login',
        returnWork ? { returnWork } : {},
      );
      expect(start.status).toBe(200);
      const callback = upstream.authorize(start.body.authorizationUrl, index);
      const completed = await request(
        'get',
        callback.pathname + callback.search,
      );
      expect(completed.status).toBe(303);
      expect(String(completed.headers['set-cookie'])).toContain(
        `__Host-${upstream.settings.starter}-${upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce=`,
      );
      expect(completed.headers.location).toBe(
        resumeExpected ? `/?work=${returnWork}` : '/',
      );
      const session = await request('get', '/api/workforce/session');
      expect(session.status).toBe(200);
      expect(session.body.staffId).toBe(upstream.actors[index]!.staffId);
      csrf = session.body.csrf;
      expect(JSON.stringify(session.body)).not.toMatch(
        /session_token|refresh_token|provider_subject|SPS_SECRET_SENTINEL/,
      );
    }
    async function authorize(
      workRef: string,
      options: { amr?: string[]; asActor?: number } = {},
    ) {
      const start = await request(
        'post',
        `/api/workforce/work/${workRef}/authorize`,
      );
      expect(start.status).toBe(200);
      const launch = new URL(start.body.authorizationUrl);
      expect(launch.searchParams.get('prompt')).toBe('login');
      expect(launch.searchParams.get('max_age')).toBe('0');
      const callback = upstream.authorize(
        start.body.authorizationUrl,
        options.asActor ?? index,
        { amr: options.amr },
      );
      // A real cross-site return omits the Strict application cookie. Its genuine per-flow Lax cookie still binds the saved session.
      return request('get', callback.pathname + callback.search, undefined, {
        omitMainCookie: true,
      });
    }
    async function completeWork(workRef: string) {
      let result = await request(
        'post',
        `/api/workforce/work/${workRef}/perform`,
      );
      if (
        result.status === 409 &&
        result.body.code === 'HUMAN_AUTHORIZATION_REQUIRED'
      ) {
        expect(result.body.workReference).toBe(workRef);
        const completed = await authorize(workRef);
        expect(completed.status).toBe(303);
        expect(completed.headers.location).toContain(`work=${workRef}`);
        result = await request(
          'post',
          `/api/workforce/work/${workRef}/perform`,
        );
      }
      expect(result.status).toBe(200);
      return result;
    }
    async function enroll() {
      const reference = randomUUID();
      expect(
        (
          await request('post', '/api/workforce/wallet/enrollment', {
            reference,
          })
        ).status,
      ).toBe(201);
      const issued = await completeWork(reference);
      expect(issued.body.kind).toBe('hosted');
      expect(issued.body.workReference).toBe(reference);
      expect(issued.body.launch_url).toContain('https://sign.');
      const registrationRef = randomUUID();
      const prepared = await request(
        'post',
        '/api/workforce/wallet/registration',
        {
          reference: registrationRef,
          hostedWorkRef: reference,
        },
      );
      expect(prepared.status).toBe(201);
      const registered = await completeWork(registrationRef);
      expect(registered.body.state).toBe('active');
      return { reference, issued };
    }
    async function prepareCommand(command: unknown, reference = randomUUID()) {
      const result = await request('post', '/api/workforce/commands', {
        reference,
        command,
      });
      expect(result.status).toBe(201);
      return reference;
    }
    async function signOperation(resourceId: string) {
      const response = await request('post', '/api/workforce/reviews', {
        resourceId,
        tokenId: upstream.tokenId,
      });
      expect(response.status).toBe(201);
      const review = response.body;
      let admission = await request(
        'post',
        `/api/workforce/reviews/${review.reference}/admission`,
      );
      expect(admission.status).toBe(409);
      const completed = await authorize(admission.body.workReference);
      expect(completed.status).toBe(303);
      admission = await request(
        'post',
        `/api/workforce/reviews/${review.reference}/admission`,
      );
      expect(admission.status).toBe(201);
      expect(admission.body.kind).toBe('hosted');
      const reference = randomUUID();
      expect(
        (
          await request('post', '/api/workforce/signatures', {
            reference,
            hostedWorkRef: admission.body.workReference,
          })
        ).status,
      ).toBe(201);
      return completeWork(reference);
    }
    return {
      request,
      login,
      authorize,
      completeWork,
      enroll,
      prepareCommand,
      signOperation,
      /** Exact current Cookie header, for replay checks after logout. */
      cookieHeader: () =>
        [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      csrf: () => csrf,
      sessionReference: () =>
        cookies.get(
          `__Host-${upstream.settings.starter}-${upstream.settings.provider.applicationId.replaceAll('-', '')}-workforce`,
        ),
    };
  }
  return {
    upstream,
    actor,
    async restart() {
      await app.close();
      apps.delete(app);
      app = await createWorkforceApp(upstream.settings, undefined, {
        fetchImpl,
      });
      apps.add(app);
    },
    server: () => app.getHttpServer(),
  };
}

describe('T02/T03/T08 actual mounted issuer HTTP + PostgreSQL with controlled signed provider/API', () => {
  it('returns explicit JSON null for a signed-out session without granting workspace access', async () => {
    const env = await environment(),
      actor = env.actor(0),
      before = { ...env.upstream.metrics };
    const response = await actor.request('get', '/api/workforce/session');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe(
      'application/json; charset=utf-8',
    );
    expect(response.text).toBe('null');
    expect(response.body).toBeNull();
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(
      (await actor.request('get', '/api/workforce/workspace')).status,
    ).toBe(401);
    expect(env.upstream.metrics).toEqual(before);
  });

  async function operatorPair() {
    const env = await environment(),
      alice = env.actor(0),
      bob = env.actor(1);
    await alice.login();
    await bob.login();
    await alice.enroll();
    await bob.enroll();
    return { env, alice, bob };
  }
  async function operation(
    env: Awaited<ReturnType<typeof environment>>,
    alice: ReturnType<typeof env.actor>,
    bob: ReturnType<typeof env.actor>,
    command: unknown,
  ) {
    const reference = await alice.prepareCommand(command);
    const created = await alice.completeWork(reference);
    const id = created.body.resourceId;
    await alice.signOperation(id);
    expect(env.upstream.tokenOperations.get(id)!.signatures).toHaveLength(1);
    expect(env.upstream.tokenOperations.get(id)!.status).toBe('pending_sign');
    expect(
      (
        await alice.request('post', '/api/workforce/reviews', {
          resourceId: id,
          tokenId: env.upstream.tokenId,
        })
      ).status,
    ).toBe(409);
    await bob.signOperation(id);
    expect(env.upstream.tokenOperations.get(id)!.status).toBe('relayed');
    return id;
  }
  it('exposes only exact sandbox tenant/workspace runtime metadata for installation-aware preflight', async () => {
    const env = await environment(),
      actor = env.actor(0);
    for (const path of ['/api/runtime', '/api/workforce/runtime']) {
      const response = await actor.request('get', path);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        mode: 'sandbox',
        identity: 'workforce',
        apiOrigin: env.upstream.settings.apiUrl,
        tenantId: env.upstream.settings.provider.tenantId,
        workspaceId: env.upstream.settings.provider.workspaceId,
        liveQualification: 'unverified',
      });
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.apiKey,
      );
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.workforceKey,
      );
      expect(JSON.stringify(response.body)).not.toContain(
        env.upstream.settings.provider.clientSecret,
      );
    }
  });
  it('keeps a governance-held resource fenced across restart without replacing or replaying the held mutation', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    env.upstream.controls.holdProduct = true;
    const command = {
        kind: 'mint',
        tokenId: env.upstream.tokenId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1',
      },
      reference = await alice.prepareCommand(command);
    const held = await alice.completeWork(reference);
    expect(held.body.status).toBe('pending_approval');
    expect(env.upstream.metrics.holds).toBe(1);
    expect(env.upstream.metrics.drafts).toBe(0);
    expect(env.upstream.tokenOperations.size).toBe(0);
    await env.restart();
    const saved = await alice.request(
      'get',
      `/api/workforce/work/${reference}`,
    );
    expect(saved.body.result.status).toBe('pending_approval');
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .body,
    ).toEqual(held.body);
    expect(env.upstream.metrics.holds).toBe(1);
    const replacement = await alice.request('post', '/api/workforce/commands', {
      reference: randomUUID(),
      command,
    });
    expect(replacement.status).toBe(409);
    expect(replacement.body.code).toBe('RESOURCE_UNRESOLVED');
    expect(replacement.body.workReference).toBe(reference);
  });
  it('rejects an action challenge outside the published nonce-to-locator binding before any provider redirect', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference,
    });
    await alice.request('post', `/api/workforce/work/${reference}/perform`);
    env.upstream.controls.actionNonceMismatch = true;
    const before = env.upstream.metrics.providerExchanges;
    const rejected = await alice.request(
      'post',
      `/api/workforce/work/${reference}/authorize`,
    );
    expect(rejected.status).toBe(502);
    expect(rejected.body.authorizationUrl).toBeUndefined();
    expect(env.upstream.metrics.providerExchanges).toBe(before);
    expect(env.upstream.metrics.grants).toBe(0);
    expect(env.upstream.metrics.provisions).toBe(0);
  });
  it('retains only an exact first staff provisioning reservation and requires a new fresh Finish phase', async () => {
    async function dispatch(env: Awaited<ReturnType<typeof environment>>) {
      const alice = env.actor(0),
        reference = randomUUID();
      await alice.login();
      expect(
        (
          await alice.request('post', '/api/workforce/wallet/enrollment', {
            reference,
          })
        ).status,
      ).toBe(201);
      const perform = () =>
        alice.request('post', `/api/workforce/work/${reference}/perform`);
      expect((await perform()).body.code).toBe('HUMAN_AUTHORIZATION_REQUIRED');
      expect((await alice.authorize(reference)).status).toBe(303);
      return { alice, reference, perform, pending: await perform() };
    }
    const env = await environment();
    env.upstream.controls.provisionFailure = 'pending';
    const { alice, reference, perform, pending } = await dispatch(env);
    expect(pending.status).toBe(503);
    expect(pending.headers['retry-after']).toBe('1');
    expect(pending.body).toMatchObject({
      code: 'STAFF_MPC_PROVISIONING_PENDING',
      workReference: reference,
    });
    expect(Object.keys(pending.body).sort()).toEqual([
      'code',
      'message',
      'requestId',
      'workReference',
    ]);
    expect(env.upstream.metrics.provisions).toBe(1);
    expect(env.upstream.metrics.admissions).toBe(0);
    const workspace = () => alice.request('get', '/api/workforce/workspace');
    const wallet = (await workspace()).body.wallets[0];
    expect(wallet).toMatchObject({
      state: 'pending_provisioning',
      providerResolution: 'pending',
    });
    await env.restart();
    const read = () => alice.request('get', `/api/workforce/work/${reference}`);
    const retained = (await read()).body;
    expect(retained).toEqual({
      reference,
      state: 'completed',
      kind: 'provision-wallet',
      result: {
        kind: 'provision-wallet',
        status: 'pending_provider',
        walletId: wallet.id,
      },
    });
    expect((await perform()).status).toBe(409);
    const finish = randomUUID();
    const prepareFinish = () =>
      alice.request('post', '/api/workforce/wallet/enrollment', {
        reference: finish,
      });
    expect((await prepareFinish()).status).toBe(409);
    env.upstream.resolvePendingWallet(0);
    expect((await workspace()).body.wallets[0]).toMatchObject({
      id: wallet.id,
      providerResolution: 'resolved',
      address: null,
    });
    expect((await read()).body).toEqual(retained);
    expect(env.upstream.metrics.provisions).toBe(1);
    expect(env.upstream.metrics.grants).toBe(1);
    expect(env.upstream.metrics.providerExchanges).toBe(2);
    env.upstream.controls.provisionFailure = 'none';
    expect((await prepareFinish()).status).toBe(201);
    const finishPhase = () =>
      alice.request('post', `/api/workforce/work/${finish}/perform`);
    expect((await finishPhase()).body.code).toBe(
      'HUMAN_AUTHORIZATION_REQUIRED',
    );
    expect(env.upstream.metrics.provisions).toBe(1);
    expect((await alice.authorize(finish)).status).toBe(303);
    const issued = await finishPhase();
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({
      kind: 'hosted',
      workReference: finish,
    });
    expect(env.upstream.metrics.provisions).toBe(2);
    expect(env.upstream.metrics.grants).toBe(2);
    expect(env.upstream.metrics.registrations).toBe(0);
    expect((await workspace()).body.wallets[0].id).toBe(wallet.id);

    for (const [failure, observation] of [
      ['generic', 'own'],
      ['pending', 'foreign'],
      ['pending', 'unavailable'],
    ] as const) {
      const unsafe = await environment();
      unsafe.upstream.controls.provisionFailure = failure;
      unsafe.upstream.controls.pendingWalletRead = observation;
      const attempt = await dispatch(unsafe);
      expect(attempt.pending.status).toBe(502);
      expect(attempt.pending.headers['retry-after']).toBeUndefined();
      expect(
        (
          await attempt.alice.request(
            'get',
            `/api/workforce/work/${attempt.reference}`,
          )
        ).body.state,
      ).toBe('unknown');
      expect((await attempt.perform()).status).toBe(409);
      expect(unsafe.upstream.metrics.provisions).toBe(1);
    }
  });

  it('preserves a lost human-grant response as unknown across restart without replay or provisioning', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = randomUUID();
    await alice.request('post', '/api/workforce/wallet/enrollment', {
      reference,
    });
    await alice.request('post', `/api/workforce/work/${reference}/perform`);
    env.upstream.controls.failAfterGrant = true;
    const result = await alice.authorize(reference);
    expect(result.headers.location).toContain('authorization=failed');
    expect(result.headers.location).toContain(`work=${reference}`);
    expect(env.upstream.metrics.grants).toBe(1);
    await env.restart();
    expect(
      (await alice.request('get', `/api/workforce/work/${reference}`)).body
        .state,
    ).toBe('unknown');
    expect(
      (await alice.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(409);
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${reference}/authorize`,
        )
      ).status,
    ).toBe(409);
    expect(env.upstream.metrics.grants).toBe(1);
    expect(env.upstream.metrics.provisions).toBe(0);
  });
  it('collects independent mint/pause/unpause signatures and projects only authoritative confirmed policy', async () => {
    const { env, alice, bob } = await operatorPair();
    const mint = await operation(env, alice, bob, {
      kind: 'mint',
      tokenId: env.upstream.tokenId,
      to: env.upstream.actors[1]!.account.address,
      amount: '1234567',
    });
    expect(env.upstream.tokenState().supply).toBe('0');
    env.upstream.confirmToken(mint);
    expect(env.upstream.tokenState().supply).toBe('1234567');
    const pause = await operation(env, alice, bob, {
      kind: 'pause',
      tokenId: env.upstream.tokenId,
    });
    expect(env.upstream.tokenState().paused).toBe(false);
    env.upstream.confirmToken(pause);
    expect(env.upstream.tokenState().paused).toBe(true);
    const paused = await alice.request('get', '/api/workforce/workspace');
    expect(paused.body.workspace.tokens[0].status).toBe('paused');
    const unpause = await operation(env, alice, bob, {
      kind: 'unpause',
      tokenId: env.upstream.tokenId,
    });
    expect(env.upstream.tokenState().paused).toBe(true);
    env.upstream.confirmToken(unpause);
    expect(env.upstream.tokenState().paused).toBe(false);
    const current = await alice.request('get', '/api/workforce/workspace');
    expect(current.body.workspace.tokens[0].status).toBe('active');
    expect(
      current.body.workspace.tokens[0].operations.every(
        (op: { status: string }) => op.status === 'confirmed',
      ),
    ).toBe(true);
    expect(env.upstream.metrics.signatures).toBe(6);
    expect((await alice.request('post', '/api/workforce/logout')).status).toBe(
      204,
    );
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(401);
    expect((await bob.request('get', '/api/workforce/workspace')).status).toBe(
      200,
    );
  });
  it('applies allow/remove policy only after independently signed operation confirmation', async () => {
    const { env, alice, bob } = await operatorPair();
    const recipient = env.upstream.actors[1]!.account.address;
    const allow = await operation(env, alice, bob, {
      kind: 'allow',
      tokenId: env.upstream.tokenId,
      addresses: [recipient],
    });
    expect(env.upstream.tokenState().allowed).toEqual([]);
    env.upstream.confirmToken(allow);
    expect(env.upstream.tokenState().allowed).toEqual([
      recipient.toLowerCase(),
    ]);
    const remove = await operation(env, alice, bob, {
      kind: 'remove',
      tokenId: env.upstream.tokenId,
      addresses: [recipient],
    });
    expect(env.upstream.tokenState().allowed).toHaveLength(1);
    env.upstream.confirmToken(remove);
    expect(env.upstream.tokenState().allowed).toEqual([]);
  });
  it('keeps authority/intent immutable and blocks new token mutations while an existing operation is unresolved', async () => {
    const { env, alice, bob } = await operatorPair();
    const command = {
        kind: 'mint',
        tokenId: env.upstream.tokenId,
        to: env.upstream.actors[1]!.account.address,
        amount: '1',
      },
      reference = await alice.prepareCommand(command);
    expect(
      (await bob.request('get', `/api/workforce/work/${reference}`)).status,
    ).toBe(403);
    expect(
      (await bob.request('post', `/api/workforce/work/${reference}/perform`))
        .status,
    ).toBe(403);
    expect(
      (
        await alice.request('post', '/api/workforce/commands', {
          reference,
          command: { ...command, amount: '2' },
        })
      ).status,
    ).toBe(409);
    const result = await alice.completeWork(reference),
      id = result.body.resourceId;
    const next = await alice.prepareCommand({ ...command, amount: '2' });
    expect(
      (await alice.request('post', `/api/workforce/work/${next}/perform`))
        .status,
    ).toBe(409);
    expect(env.upstream.tokenOperations.size).toBe(1);
    const review = await alice.request('post', '/api/workforce/reviews', {
      resourceId: id,
      tokenId: env.upstream.tokenId,
    });
    expect(review.status).toBe(201);
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/reviews/${review.body.reference}/admission`,
          { resource_id: 'invented-other-token' },
        )
      ).status,
    ).toBe(400);
    expect(env.upstream.metrics.admissions).toBe(0);
  });
});

// These are real local HTTP/SDK/PostgreSQL checks with a controlled provider, never live platform evidence.
const ledgerOperations = [
  'tokenization.control_safe.create',
  'tokenization.erc20.deploy',
  'tokenization.erc721.deploy',
  'tokenization.erc1155.deploy',
];
function ledgerMaterial(
  env: Awaited<ReturnType<typeof environment>>,
  operation = ledgerOperations[0]!,
) {
  const u = env.upstream;
  if (
    operation === 'treasury.wallet.create' ||
    operation === 'tokenization.control_safe.create'
  )
    return {
      operation,
      request_body: {
        chain_id: u.chainId,
        name: 'Controlled New Safe',
        signer_staff_ids: u.actors.map((a) => a.staffId),
        threshold: 2,
        // This synthetic two-owner case explicitly exercises the API's warned path.
        acknowledged_unsafe: true,
      },
    };
  if (operation.startsWith('tokenization.erc'))
    return {
      operation,
      request_body: {
        chain_id: u.chainId,
        name: 'Controlled New Token',
        symbol: 'CNT',
        adminSafeAddress: u.settings.provider.issuerAdminSafeAddress!,
        accessControl: 'allowlist',
        ...(operation === 'tokenization.erc20.deploy' ? { decimals: 6 } : {}),
      },
    };
  if (operation === 'treasury.signer.add')
    return {
      operation,
      resource_id: u.vaultId,
      request_body: { staff_id: u.actors[1]!.staffId },
    };
  if (operation === 'treasury.signer.remove')
    return {
      operation,
      resource_id: u.vaultId,
      staff_id: u.actors[1]!.staffId,
      query: { acknowledged_unsafe: true },
    };
  if (operation === 'treasury.threshold.change')
    return {
      operation,
      resource_id: u.vaultId,
      request_body: { threshold: 2 },
    };
  return { operation, resource_id: u.vaultId };
}
async function prepareLedger(
  actor: ReturnType<Awaited<ReturnType<typeof environment>>['actor']>,
  command: unknown,
  reference = randomUUID(),
) {
  const response = await actor.request('post', '/api/workforce/requests', {
    reference,
    command,
  });
  expect(response.status).toBe(201);
  return reference;
}
function enableCreation(env: Awaited<ReturnType<typeof environment>>) {
  env.upstream.ledger.controls.creationOperations = ledgerOperations.filter(
    (v) => v.endsWith('.create') || v.endsWith('.deploy'),
  );
}
describe('deployment Safe queue preflight', () => {
  it.each([
    { status: 'pending_sign', sameSafe: true, expected: 409 },
    { status: 'confirmed', sameSafe: true, expected: 201 },
    { status: 'pending_sign', sameSafe: false, expected: 201 },
  ])(
    'handles a $status operation with same Safe $sameSafe',
    async ({ status, sameSafe, expected }) => {
      const env = await environment();
      enableCreation(env);
      const alice = env.actor(0);
      await alice.login();
      const opId = `tkop_${'P'.repeat(22)}`;
      const admin = env.upstream.settings.provider.issuerAdminSafeAddress!;
      const other = `0x${'8'.repeat(40)}`;
      env.upstream.tokenOperations.set(opId, {
        id: opId,
        kind: 'set_policy',
        status,
        typed: safeData(sameSafe ? admin : other, other, '0x', '6'),
        hash: `0x${'3'.repeat(64)}`,
        to: null,
        amount: null,
        addresses: null,
        signatures: [],
      });
      const reference = randomUUID();
      const response = await alice.request('post', '/api/workforce/requests', {
        reference,
        command: ledgerMaterial(env, 'tokenization.erc20.deploy'),
      });
      expect(response.status).toBe(expected);
      if (expected === 409) {
        expect(response.body).toMatchObject({
          code: 'TOKEN_BUILD_BLOCKED',
          blocked: {
            deployPreflight: true,
            operations: [
              {
                operationId: opId,
                tokenId: env.upstream.tokenId,
                kind: 'set_policy',
                safeNonce: 6,
              },
            ],
          },
        });
        expect(
          (await alice.request('get', `/api/workforce/work/${reference}`))
            .status,
        ).toBe(403);
      }
      expect(env.upstream.ledger.metrics).toMatchObject({
        reservationCalls: 0,
        mutations: 0,
      });
    },
  );
});
describe('RS08-RS14 mounted exact request journal and normal assignment continuation', () => {
  it('keeps creation disabled without the API-issued delegation and rejects mutation without CSRF', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const setup = await alice.request('get', '/api/workforce/requests/setup');
    expect(setup.body.creationOperations).toEqual([]);
    expect(setup.body.chains[0].id).toBe(env.upstream.chainId);
    const material = ledgerMaterial(env);
    expect(
      (
        await alice.request('post', '/api/workforce/requests', {
          reference: randomUUID(),
          command: material,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await alice.request(
          'post',
          '/api/workforce/requests',
          { reference: randomUUID(), command: material },
          { csrf: 'wrong' },
        )
      ).status,
    ).toBe(403);
    expect(env.upstream.ledger.metrics.reservationCalls).toBe(0);
  });
  it('recovers one lost reservation with the retained key across restart, freezes its material and fences replacement', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const command = ledgerMaterial(env),
      ref = await prepareLedger(alice, command);
    env.upstream.ledger.controls.failAfterReservation = true;
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
        .status,
    ).toBe(502);
    expect(env.upstream.ledger.metrics.reservations).toBe(1);
    await env.restart();
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}`)).body.ledger
        .phase,
    ).toBe('reservation_unknown');
    const changed = structuredClone(command);
    if (
      'request_body' in changed &&
      changed.request_body &&
      'name' in changed.request_body
    )
      changed.request_body.name = 'Different Safe';
    expect(
      (
        await alice.request('post', '/api/workforce/requests', {
          reference: ref,
          command: changed,
        })
      ).status,
    ).toBe(409);
    const second = await prepareLedger(alice, command);
    expect(
      (await alice.request('post', `/api/workforce/work/${second}/reserve`))
        .status,
    ).toBe(409);
    const recovered = await alice.request(
      'post',
      `/api/workforce/work/${ref}/reserve`,
    );
    expect(recovered.status).toBe(200);
    expect(recovered.body.ledger.phase).toBe('reserved');
    expect(env.upstream.ledger.metrics).toMatchObject({
      reservations: 1,
      reservationCalls: 2,
      mutations: 0,
    });
  });
  it.each(ledgerOperations)(
    'mounts %s through the actual published method, one fresh grant and exact receipt',
    async (operation) => {
      const env = await environment();
      enableCreation(env);
      const alice = env.actor(0);
      await alice.login();
      const ref = await prepareLedger(alice, ledgerMaterial(env, operation));
      expect(
        (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
          .status,
      ).toBe(200);
      const result = await alice.completeWork(ref);
      expect(result.body.ledger.phase).toBe('accepted');
      expect(result.body.ledger.receipt.settlement).toBe('unverified');
      expect(env.upstream.ledger.metrics.mutations).toBe(1);
      expect(env.upstream.metrics.grants).toBe(1);
      expect(
        (await alice.request('post', `/api/workforce/work/${ref}/perform`))
          .status,
      ).toBe(200);
      expect(env.upstream.ledger.metrics.mutations).toBe(1);
      const raw = JSON.stringify(result.body);
      expect(raw).not.toMatch(
        /session_token|refresh_token|provider_subject|SPS_SECRET_SENTINEL/,
      );
    },
  );
  it('reconciles a committed write after response loss without replay and requires assignment plus a new normal login', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0),
      bob = env.actor(1);
    await alice.login();
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(409);
    expect((await alice.authorize(ref)).status).toBe(303);
    env.upstream.ledger.controls.failAfterMutation = true;
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(502);
    await env.restart();
    const recovered = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(recovered.status).toBe(200);
    expect(recovered.body.ledger.phase).toBe('accepted');
    expect(recovered.body.ledger.requiresFreshLogin).toBe(true);
    const requestId = recovered.body.ledger.requestId;
    if (env.upstream.settings.starter === 'token-issuer')
      expect(recovered.body.ledger.receipt.resultReference.id).toMatch(/^tka_/);
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(409);
    expect((await alice.request('post', '/api/workforce/logout')).status).toBe(
      204,
    );
    await alice.login(ref);
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(403);
    env.upstream.ledger.assign(requestId, 0);
    env.upstream.ledger.activate(requestId);
    // Grants are a session snapshot: normal assignment alone cannot widen the old session.
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/lifecycle`))
        .status,
    ).toBe(403);
    await alice.request('post', '/api/workforce/logout');
    await alice.login(ref);
    const active = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    expect(active.status).toBe(200);
    expect(active.body.ledger.phase).toBe('resource_ready');
    expect(active.body.ledger.lifecycle.id).toBe(
      recovered.body.ledger.reservedResourceId,
    );
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(200);
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
    await bob.login(ref, false);
    expect(
      (await bob.request('get', `/api/workforce/work/${ref}`)).status,
    ).toBe(403);
  });
  it('holds without a product draft, pins immutable quorum material and requires deliberate ready-version review plus a NEW grant', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    env.upstream.ledger.controls.hold = true;
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    const held = await alice.completeWork(ref);
    expect(held.body.ledger.phase).toBe('held');
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
    expect(env.upstream.proposals.size).toBe(0);
    expect(env.upstream.ledger.createdWallets.size).toBe(0);
    const requestId = held.body.ledger.requestId,
      old = held.body.ledger.approval;
    env.upstream.ledger.approve(requestId);
    const ready = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(ready.body.ledger.approval.version).toBe(old.version + 1);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(409);
    const { state: _state, ...pin } = ready.body.ledger.approval;
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${ref}/approval-review`,
          { ...pin, version: old.version },
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${ref}/approval-review`,
          pin,
        )
      ).status,
    ).toBe(200);
    const done = await alice.completeWork(ref);
    expect(done.body.ledger.phase).toBe('accepted');
    expect(done.body.ledger.approval.state).toBe('applied');
    expect(env.upstream.metrics.grants).toBe(2);
    expect(env.upstream.ledger.metrics.mutations).toBe(1);
  });
  it('rejects a mismatching receipt without clearing the durable fence or writing again', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    env.upstream.ledger.controls.corruptReceipt = true;
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}/receipt`)).status,
    ).toBe(502);
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/perform`))
        .status,
    ).toBe(502);
    const second = await prepareLedger(alice, ledgerMaterial(env));
    expect(
      (await alice.request('post', `/api/workforce/work/${second}/reserve`))
        .status,
    ).toBe(409);
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
  });
});

describe('RS16 explicitly allowed installation origin', () => {
  it('pins SDK discovery, authentication and reservation to an explicitly allowed origin without any origin fallback', async () => {
    const origin = 'https://api.example.test';
    const env = await environment(origin);
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    expect(
      (await alice.request('get', '/api/workforce/runtime')).body,
    ).toMatchObject({
      apiOrigin: origin,
      signingOrigin: 'https://sign.example.test',
    });
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    expect(
      (await alice.request('post', `/api/workforce/work/${ref}/reserve`))
        .status,
    ).toBe(200);
    expect(env.upstream.ledger.metrics.reservations).toBe(1);
    expect(env.upstream.ledger.metrics.mutations).toBe(0);
  });
});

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
/**
 * Records how many advisory locks are granted in the isolated database when an observed upstream GET starts.
 * The SDK's own session status read is excluded: the published workforce helper performs it inside its store lock.
 */
function lockProbe() {
  const held: Record<string, number> = {};
  let observing = false;
  return {
    held,
    observe(value: boolean) {
      observing = value;
    },
    wrap:
      (inner: typeof fetch): typeof fetch =>
      async (input, init) => {
        const url = new URL(String(input));
        if (
          observing &&
          url.hostname.endsWith('xkova.com') &&
          (init?.method ?? 'GET').toUpperCase() === 'GET' &&
          url.pathname !== '/v1/workforce-auth/session'
        ) {
          const locks = await pool.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted",
          );
          const name = url.pathname
            .replace(/\/actions\/[^/]+/, '/actions/:token')
            .replace(
              /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
              ':id',
            )
            .replace(/\b[a-z]{2,5}_[0-9A-Za-z]{22}\b/g, ':id');
          held[name] = Math.max(held[name] ?? 0, locks.rows[0].n);
        }
        return inner(input, init);
      },
  };
}

describe('RS17 pool, lock and request-failure regressions (PostgreSQL + controlled upstream; not live evidence)', () => {
  it('serves a burst of concurrent staff reads for one session with a slow session endpoint and the pool of 12', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    env.upstream.controls.sessionDelayMs = 600;
    const before = env.upstream.metrics.sessionChecks;
    const results = await Promise.all(
      Array.from({ length: 16 }, () =>
        alice.request('get', '/api/workforce/session'),
      ),
    );
    expect(results.map((result) => result.status)).toEqual(
      results.map(() => 200),
    );
    expect(
      results.every(
        (result) => result.body?.staffId === env.upstream.actors[0]!.staffId,
      ),
    ).toBe(true);
    // Server SDK alpha.19 shares one in-flight XKOVA validation among concurrent requests for the
    // same session reference; it never caches the result beyond that validation.
    const burst = env.upstream.metrics.sessionChecks - before;
    expect(burst).toBeGreaterThanOrEqual(1);
    expect(burst).toBeLessThan(16);
    // A later request validates with XKOVA again: staff authority is not reused across time.
    expect((await alice.request('get', '/api/workforce/session')).status).toBe(
      200,
    );
    expect(env.upstream.metrics.sessionChecks - before).toBe(burst + 1);
  }, 60_000);

  it('maps a staff session lock timeout to a retryable 503 and writes one bounded log line', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    const reference = alice.sessionReference()!;
    expect(reference).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const lines = captureStderr();
    const holder = await pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        JSON.stringify([
          `workforce:${env.upstream.settings.provider.applicationId}:sessions`,
          reference,
        ]),
      ]);
      const busy = await alice.request('get', '/api/workforce/session');
      expect(busy.status).toBe(503);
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
      route: '/api/workforce/session',
      status: 503,
      failure: 'local',
      errorClass: 'DatabaseError',
      code: '55P03',
    });
    const text = lines.join('');
    expect(text).not.toContain(reference);
    expect(text).not.toMatch(/xkv_test_|xkova_wf_|xwfs_|xwfr_|xwfa_|fixture-/);
    expect((await alice.request('get', '/api/workforce/session')).status).toBe(
      200,
    );
  }, 60_000);

  it('refuses a replayed staff cookie at once after logout', async () => {
    const env = await environment(),
      alice = env.actor(0);
    await alice.login();
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(200);
    const replay = alice.cookieHeader(),
      csrf = alice.csrf();
    expect((await alice.request('post', '/api/workforce/logout')).status).toBe(
      204,
    );
    const server = env.server();
    expect(
      (
        await supertest(server)
          .get('/api/workforce/workspace')
          .set('Cookie', replay)
      ).status,
    ).toBe(401);
    expect(
      (
        await supertest(server)
          .get('/api/workforce/session')
          .set('Cookie', replay)
      ).body,
    ).toBeNull();
    expect(
      (
        await supertest(server)
          .post('/api/workforce/commands')
          .set('Cookie', replay)
          .set('Origin', env.upstream.settings.origin)
          .set('X-Workforce-CSRF', csrf)
          .send({
            reference: randomUUID(),
            command: { kind: 'pause', tokenId: env.upstream.tokenId },
          })
      ).status,
    ).toBe(401);
  });

  it('reads receipts, approvals, lifecycle, saved work and the workspace without holding an advisory lock during upstream reads', async () => {
    const probe = lockProbe();
    const env = await environment(undefined, probe.wrap);
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    env.upstream.ledger.controls.hold = true;
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    await alice.request('post', `/api/workforce/work/${ref}/reserve`);
    const holding = await alice.completeWork(ref);
    expect(holding.body.ledger.phase).toBe('held');
    env.upstream.ledger.approve(holding.body.ledger.requestId);
    probe.observe(true);
    const ready = await alice.request(
      'get',
      `/api/workforce/work/${ref}/receipt`,
    );
    expect(ready.status).toBe(200);
    const { state: _state, ...pin } = ready.body.ledger.approval;
    expect(
      (
        await alice.request(
          'post',
          `/api/workforce/work/${ref}/approval-review`,
          pin,
        )
      ).status,
    ).toBe(200);
    expect(
      (await alice.request('get', `/api/workforce/work/${ref}`)).status,
    ).toBe(200);
    expect(
      (await alice.request('get', '/api/workforce/workspace')).status,
    ).toBe(200);
    probe.observe(false);
    const done = await alice.completeWork(ref);
    expect(done.body.ledger.phase).toBe('accepted');
    env.upstream.ledger.assign(done.body.ledger.requestId, 0);
    env.upstream.ledger.activate(done.body.ledger.requestId);
    await alice.request('post', '/api/workforce/logout');
    await alice.login(ref);
    probe.observe(true);
    const lifecycle = await alice.request(
      'get',
      `/api/workforce/work/${ref}/lifecycle`,
    );
    probe.observe(false);
    expect(lifecycle.status).toBe(200);
    expect(lifecycle.body.ledger.phase).toBe('resource_ready');
    expect(Object.keys(probe.held)).toEqual(
      expect.arrayContaining(['/v1/workforce-auth/requests/:id']),
    );
    expect(Object.keys(probe.held).length).toBeGreaterThan(2);
    expect(probe.held).toEqual(
      Object.fromEntries(Object.keys(probe.held).map((name) => [name, 0])),
    );
  }, 90_000);

  it('serializes concurrent identical reservations and token mutations to one upstream creation', async () => {
    const env = await environment();
    enableCreation(env);
    const alice = env.actor(0);
    await alice.login();
    const ref = await prepareLedger(alice, ledgerMaterial(env));
    const reserved = await Promise.all(
      Array.from({ length: 6 }, () =>
        alice.request('post', `/api/workforce/work/${ref}/reserve`),
      ),
    );
    expect(reserved.map((result) => result.status)).toEqual(
      reserved.map(() => 200),
    );
    expect(env.upstream.ledger.metrics).toMatchObject({
      reservations: 1,
      reservationCalls: 1,
      mutations: 0,
    });
    const mint = await alice.prepareCommand({
      kind: 'mint',
      tokenId: env.upstream.tokenId,
      to: env.upstream.actors[1]!.account.address,
      amount: '1',
    });
    expect(
      (await alice.request('post', `/api/workforce/work/${mint}/perform`)).body
        .code,
    ).toBe('HUMAN_AUTHORIZATION_REQUIRED');
    expect((await alice.authorize(mint)).status).toBe(303);
    const performed = await Promise.all(
      Array.from({ length: 6 }, () =>
        alice.request('post', `/api/workforce/work/${mint}/perform`),
      ),
    );
    expect(performed.map((result) => result.status)).toEqual(
      performed.map(() => 200),
    );
    expect(env.upstream.tokenOperations.size).toBe(1);
    expect(
      new Set(performed.map((result) => result.body.resourceId)).size,
    ).toBe(1);
  }, 60_000);
});
