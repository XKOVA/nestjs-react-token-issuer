import { describe, expect, it } from 'vitest';
import { workforceFixture } from '../support/workforce-fixture.js';
import {
  needsFreshProductReview,
  type Work,
} from '../../apps/api/src/sandbox/work-state.js';

it('requires fresh review of a retained operation after login or expiry', () => {
  const work: Work = {
    owner: 'existing-actor',
    expiresAt: Date.UTC(9999, 11, 31),
    key: 'retained-operation',
    spec: {
      kind: 'product',
      command: { kind: 'pause', tokenId: 'test-token' },
    },
    state: 'authorization_required',
    locatorSession: 'original-session',
    actionReview: {
      operation: 'pause',
      review: {},
      review_digest: 'same-review',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    },
  };
  expect(needsFreshProductReview(work, 'original-session')).toBe(false);
  expect(needsFreshProductReview(work, 'new-session')).toBe(true);
  expect(
    needsFreshProductReview(
      { ...work, locatorSession: undefined },
      'original-session',
    ),
  ).toBe(true);
  const expired = {
    ...work,
    actionReview: {
      ...work.actionReview!,
      expires_at: new Date(0).toISOString(),
    },
  };
  expect(needsFreshProductReview(expired, 'original-session')).toBe(true);
});

describe('T02/T03 workforce composition with signed doubles, not live provider evidence', () => {
  it('keeps the staff context confidential, checks explicit resource grants and refreshes actual SDK material', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    expect(new URL(launch.url).searchParams.get('state')).toBe(launch.state);
    const completed = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    expect(JSON.stringify(completed)).not.toMatch(
      /session_token|refresh_token|provider_subject|fixture-subject|SPS_SECRET_SENTINEL/,
    );
    expect(
      (await fixture.auth.token(completed.reference, fixture.tokenId)).symbol,
    ).toBe('FIX');
    await expect(
      fixture.auth.token(completed.reference, `ctk_${'d'.repeat(22)}`),
    ).rejects.toThrow();
    expect(fixture.calls.product).toBe(1);
    await fixture.expire(completed.reference);
    expect((await fixture.auth.session(completed.reference))?.signedIn).toBe(
      true,
    );
    expect(fixture.calls.refresh).toBe(1);
    fixture.controls.denyRead = true;
    await expect(
      fixture.auth.token(completed.reference, fixture.tokenId),
    ).rejects.toThrow();
    await fixture.auth.logout(completed.reference);
    expect(await fixture.auth.session(completed.reference)).toBeNull();
  });
  it('rejects another browser state before consuming a provider code', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    await expect(
      fixture.auth.complete(launch.callbackUrl, 'w'.repeat(43)),
    ).rejects.toThrow();
    expect(fixture.calls.provider).toBe(0);
    expect(fixture.calls.exchange).toBe(0);
  });
  it.each([
    'returnedSubject',
    'returnedWorkspace',
    'returnedNamespace',
  ] as const)(
    'rejects a mismatched %s without exposing resource authority',
    async (field) => {
      const fixture = await workforceFixture();
      const launch = await fixture.begin();
      if (field === 'returnedWorkspace')
        fixture.controls.returnedWorkspace =
          '00000000-0000-4000-8000-000000000000';
      else fixture.controls[field] = 'another-principal';
      await expect(
        fixture.auth.complete(launch.callbackUrl, launch.state),
      ).rejects.toThrow('does not match');
      expect(fixture.calls.product).toBe(0);
    },
  );
  it('recovers a staged proof without repeating the provider exchange or changing the attempt', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    fixture.controls.failExchange = true;
    await expect(
      fixture.auth.complete(launch.callbackUrl, launch.state),
    ).rejects.toThrow();
    const completed = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    expect(completed.session.signedIn).toBe(true);
    expect(fixture.calls.provider).toBe(1);
    expect(new Set(fixture.calls.exchangeAttempts).size).toBe(1);
  });
  it('does not repeat redemption after an unknown provider response', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    fixture.controls.loseProviderResponse = true;
    await expect(
      fixture.auth.complete(launch.callbackUrl, launch.state),
    ).rejects.toThrow();
    fixture.controls.loseProviderResponse = false;
    await expect(
      fixture.auth.complete(launch.callbackUrl, launch.state),
    ).rejects.toMatchObject({ code: 'provider_exchange_outcome_unknown' });
    expect(fixture.calls.provider).toBe(1);
    expect(fixture.calls.exchange).toBe(0);
  });
  it('blocks resolution after a lost logout response, then permits only logout recovery', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    const completed = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    fixture.controls.failLogout = true;
    await expect(fixture.auth.logout(completed.reference)).rejects.toThrow();
    expect(await fixture.auth.session(completed.reference)).toBeNull();
    await fixture.auth.logout(completed.reference);
    expect(await fixture.stores.sessions.get(completed.reference)).toBeNull();
    expect(fixture.calls.refresh).toBe(0);
  });
  it('honors upstream revocation and refuses an unconfigured ACR policy', async () => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    const completed = await fixture.auth.complete(
      launch.callbackUrl,
      launch.state,
    );
    fixture.controls.revoked = true;
    expect(await fixture.auth.session(completed.reference)).toBeNull();
    fixture.controls.requiredAcr = ['urn:example:unconfigured'];
    await expect(fixture.begin()).rejects.toThrow('does not match');
  });
});

it.each([
  ['returnedStaffId', 'stf_'],
  ['returnedWalletId', 'vlt_'],
  ['returnedTokenId', 'ctk_'],
] as const)(
  'rejects the former noncanonical 32-hex %s shape in the actual public SDK',
  async (field, prefix) => {
    const fixture = await workforceFixture();
    const launch = await fixture.begin();
    fixture.controls[field] = prefix + 'a'.repeat(32);
    await expect(
      fixture.auth.complete(launch.callbackUrl, launch.state),
    ).rejects.toThrow(/Invalid workforce (staff|resource) identity/);
    expect(fixture.calls.product).toBe(0);
  },
);
