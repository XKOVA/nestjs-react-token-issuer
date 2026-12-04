import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { holderFixture, HolderMemoryStore } from '../support/holder-fixture.js';
import type { HolderFence } from '../../apps/api/src/holder/transfers.js';
import {
  HolderTransfers,
  verifyHolderTypedData,
} from '../../apps/api/src/holder/transfers.js';
import { holderSelection } from '../../apps/api/src/holder/config.js';

describe('HT01–HT08 synthetic holder transfer authority and recovery; no live provider/chain evidence', () => {
  it('freezes exact integer units and relays only the verified hosted transfer ID', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    const review = await f.service.build(f.member, f.input.reference);
    expect(review.phase).toBe('ready');
    expect(review.amountRaw).toBe('1234567');
    expect(review.typedData?.message.nonce).toBe('9007199254740993');
    const relayed = await f.service.relay(f.member, f.input.reference);
    expect(relayed.phase).toBe('pending');
    expect(relayed.outcome).toBe('unresolved');
    expect(relayed.typedData).toEqual(review.typedData);
    expect(f.calls.find((v) => v.kind === 'relay')?.body).toEqual({
      operation_id: f.operationId,
    });
    f.patch({ status: 'confirmed', amount: '1234568' });
    await expect(
      f.service.reconcile(f.member, f.input.reference),
    ).rejects.toThrow(
      'The operation response is not the exact saved holder transfer',
    );
    f.patch({ status: 'confirmed' });
    expect(
      (await f.service.reconcile(f.member, f.input.reference)).outcome,
    ).toBe('confirmed');
  });
  it.each(['future_review_state', 'failed', 'reverted'])(
    'uses the SDK outcome for %s without replacing or relaying the saved operation',
    async (status) => {
      const f = holderFixture();
      await f.service.prepare(f.member, f.input);
      await f.service.build(f.member, f.input.reference);
      f.patch({ status });
      const result = await f.service.reconcile(f.member, f.input.reference);
      expect(result.outcome).toBe(
        status === 'future_review_state' ? 'unresolved' : 'failed',
      );
      expect(result.operationId).toBe(f.operationId);
      expect(f.calls.filter((call) => call.kind === 'relay')).toHaveLength(0);
    },
  );
  it('matches numeric public chain refs to the unchanged private CAIP pin', async () => {
    const f = holderFixture();
    expect(f.settings.chainRef).toBe('eip155:43113');
    expect((await f.tokenization.retrieve(f.settings.tokenId)).chain.ref).toBe(
      '43113',
    );
    expect(
      (await f.member.resources.self.walletReadiness()).wallets[0]!.chain.ref,
    ).toBe('43113');
    const workspace = await f.service.workspace(f.member);
    expect(workspace.token.chainRef).toBe('eip155:43113');
    expect(workspace.wallet?.address).toBe(f.account.address);
    await f.service.prepare(f.member, f.input);
    const review = await f.service.build(f.member, f.input.reference);
    expect(review.phase).toBe('ready');
    expect(review.typedData?.domain.chainId).toBe(43113);
  });
  it.each(['43114', 'eip155:43113', '043113'])(
    'rejects public ref %s at token, wallet and operation boundaries',
    async (ref) => {
      const tokenFixture = holderFixture();
      const token = await tokenFixture.tokenization.retrieve(
        tokenFixture.settings.tokenId,
      );
      tokenFixture.tokenization.retrieve = async () => ({
        ...token,
        chain: { ...token.chain, ref },
      });
      await expect(
        tokenFixture.service.workspace(tokenFixture.member),
      ).rejects.toThrow('deployment or sandbox chain changed');
      expect(tokenFixture.calls).toEqual([]);

      const walletFixture = holderFixture();
      const readiness =
        await walletFixture.member.resources.self.walletReadiness();
      walletFixture.member.resources.self.walletReadiness = async () => ({
        ...readiness,
        wallets: readiness.wallets.map((wallet) => ({
          ...wallet,
          chain: { ...wallet.chain, ref },
        })),
      });
      await expect(
        walletFixture.service.prepare(
          walletFixture.member,
          walletFixture.input,
        ),
      ).rejects.toThrow('active and ready');
      expect(walletFixture.calls).toEqual([]);

      const operationFixture = holderFixture();
      await operationFixture.service.prepare(
        operationFixture.member,
        operationFixture.input,
      );
      const selected = await operationFixture.tokenization.retrieve(
        operationFixture.settings.tokenId,
      );
      operationFixture.patch({ chain: { ...selected.chain, ref } });
      await expect(
        operationFixture.service.build(
          operationFixture.member,
          operationFixture.input.reference,
        ),
      ).rejects.toThrow('exact saved holder transfer');
      expect(
        operationFixture.calls.filter((call) => call.kind === 'relay'),
      ).toEqual([]);
    },
  );
  it('rejects browser-selected authority, changed-input retry, another member/app and another holder signature', async () => {
    const f = holderFixture();
    await expect(
      f.service.prepare(f.member, { ...f.input, from: f.other.address }),
    ).rejects.toThrow();
    await f.service.prepare(f.member, f.input);
    await expect(
      f.service.prepare(f.member, { ...f.input, amount: '2' }),
    ).rejects.toThrow('different');
    await expect(
      f.service.prepare(f.member, { ...f.input, reference: randomUUID() }),
    ).rejects.toThrow('unresolved');
    const outsider = structuredClone({
      session: f.member.session,
      binding: { settings: f.member.binding.settings },
    });
    const other = {
      ...f.member,
      ...outsider,
      session: { ...outsider.session, accountHolderId: 'ah_other' },
    } as typeof f.member;
    await expect(f.service.read(other, f.input.reference)).rejects.toThrow(
      'unavailable',
    );
    await expect(
      f.service.read(
        {
          ...f.member,
          binding: {
            ...f.member.binding,
            settings: {
              ...f.member.binding.settings,
              providerNamespace: 'synthetic:cognito',
            },
          },
        },
        f.input.reference,
      ),
    ).rejects.toThrow('unavailable');
    await f.service.build(f.member, f.input.reference);
    f.member.resources.self.hostedTokenTransferStatus = async () => ({
      status: 'review',
      hosted_action_id: randomUUID(),
    });
    await expect(f.service.relay(f.member, f.input.reference)).rejects.toThrow(
      'Complete the review',
    );
    expect(f.calls.filter((v) => v.kind === 'relay')).toHaveLength(0);
  });
  it('rejects precision, balance, zero recipient and paused-token input without a build', async () => {
    for (const patch of [
      { amount: '0.0000001' },
      { amount: '101' },
      { recipient: `0x${'0'.repeat(40)}` },
    ]) {
      const f = holderFixture();
      await expect(
        f.service.prepare(f.member, { ...f.input, ...patch }),
      ).rejects.toThrow();
      expect(f.calls).toEqual([]);
    }
    const f = holderFixture();
    f.pause();
    await expect(f.service.prepare(f.member, f.input)).rejects.toThrow(
      'active',
    );
  });
  it('refuses paused and restricted transfers before reservation, including pause after review', async () => {
    const paused = holderFixture();
    paused.pauseOnChain();
    await expect(
      paused.service.prepare(paused.member, paused.input),
    ).rejects.toThrow('paused on this network');
    expect(paused.calls).toEqual([]);
    const restricted = holderFixture();
    restricted.restrictRecipient();
    await expect(
      restricted.service.prepare(restricted.member, restricted.input),
    ).rejects.toThrow('restricts this sender or recipient');
    expect(restricted.calls).toEqual([]);
    const raced = holderFixture();
    await raced.service.prepare(raced.member, raced.input);
    await raced.service.build(raced.member, raced.input.reference);
    raced.pauseOnChain();
    await expect(
      raced.service.relay(raced.member, raced.input.reference),
    ).rejects.toThrow('paused on this network');
    expect(raced.calls.filter((call) => call.kind === 'relay')).toHaveLength(0);
  });
  it('rejects altered recipient calldata, signer, domain, forwarder, chain, types and expired deadlines', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    const review = await f.service.build(f.member, f.input.reference);
    const data = review.typedData!;
    for (const alter of [
      { ...data, domain: { ...data.domain, chainId: 1 } },
      {
        ...data,
        domain: { ...data.domain, verifyingContract: f.other.address },
      },
      { ...data, domain: { ...data.domain, name: 'other' } },
      { ...data, message: { ...data.message, from: f.other.address } },
      { ...data, message: { ...data.message, deadline: '1' } },
      { ...data, message: { ...data.message, value: '1' } },
      { ...data, message: { ...data.message, data: '0x' } },
      {
        ...data,
        types: { ForwardRequest: [...data.types.ForwardRequest].reverse() },
      },
    ])
      expect(() => verifyHolderTypedData(alter, review, f.settings)).toThrow();
  });
  it('recovers a lost build using one persisted key after restart and never replaces its operation', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    f.loseBuild();
    await expect(f.service.build(f.member, f.input.reference)).rejects.toThrow(
      'lost build',
    );
    expect((await f.service.read(f.member, f.input.reference)).phase).toBe(
      'build_unknown',
    );
    const restarted = new HolderTransfers(
      f.settings,
      f.tokenization,
      f.works,
      f.fences,
    );
    const review = await restarted.build(f.member, f.input.reference);
    expect(review.operationId).toBe(f.operationId);
    const builds = f.calls.filter((v) => v.kind === 'build');
    expect(builds).toHaveLength(2);
    expect(builds[0]!.key).toBe(builds[1]!.key);
  });
  it('reads a lost relay without a second write, preserves unresolved fences and requires authoritative confirmation', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    await f.service.build(f.member, f.input.reference);
    f.loseRelay();
    await expect(f.service.relay(f.member, f.input.reference)).rejects.toThrow(
      'lost relay',
    );
    expect(
      (await f.service.reconcile(f.member, f.input.reference)).outcome,
    ).toBe('unresolved');
    expect(f.calls.filter((v) => v.kind === 'relay')).toHaveLength(1);
    f.patch({ status: 'confirmed', tx_hash: null });
    await expect(
      f.service.reconcile(f.member, f.input.reference),
    ).rejects.toThrow('transaction evidence');
    f.patch({ status: 'confirmed', from: f.other.address });
    await expect(
      f.service.reconcile(f.member, f.input.reference),
    ).rejects.toThrow('exact saved');
  });
  it('gates on the selected chain readiness entry, not the aggregate status', async () => {
    const f = holderFixture();
    const readiness = await f.member.resources.self.walletReadiness();
    // Another chain's monitoring lag makes the aggregate read provisioning; the selected chain is ready.
    f.member.resources.self.walletReadiness = async () => ({
      ...readiness,
      status: 'provisioning',
    });
    expect((await f.service.workspace(f.member)).walletStatus).toBe('ready');
    f.member.resources.self.walletReadiness = async () => ({
      ...readiness,
      status: 'ready',
      chains: readiness.chains.map((entry) => ({
        ...entry,
        ready: false,
        monitoring_status: 'provisioning',
      })),
    });
    expect((await f.service.workspace(f.member)).walletStatus).toBe(
      'provisioning',
    );
  });
  it('checks the canonical current wallet before opening a hosted review', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    await f.service.build(f.member, f.input.reference);
    await expect(
      f.service.beginHosted(f.member, f.input.reference),
    ).resolves.toHaveProperty('launch_url');
    f.member.resources.self.walletReadiness = async () => ({
      status: 'not_registered',
      wallets: [],
      chains: [],
    });
    await expect(
      f.service.beginHosted(f.member, f.input.reference),
    ).rejects.toThrow('no longer matches');
  });
  it('does not build an orphan review after another reference acquired the holder fence, or retry under a changed principal/origin', async () => {
    const f = holderFixture();
    await f.service.prepare(f.member, f.input);
    const saved = (await f.works.get(f.input.reference))!;
    (f.fences as HolderMemoryStore<HolderFence>).values.delete(saved.owner);
    await f.service.prepare(f.member, { ...f.input, reference: randomUUID() });
    await expect(f.service.build(f.member, f.input.reference)).rejects.toThrow(
      'fence',
    );
    expect(f.calls).toEqual([]);
    const changed = new HolderTransfers(
      { ...f.settings, relayApiKey: 'xkv_test_different-principal' },
      f.tokenization,
      f.works,
      f.fences,
    );
    await expect(changed.read(f.member, f.input.reference)).rejects.toThrow(
      'configuration',
    );
  });
  it('forbids production and shared member/relay credentials in private selection', () => {
    const f = holderFixture();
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
    } = f.settings;
    selection.providers = [
      {
        id: 'auth0',
        issuer: 'https://provider.example/',
        providerNamespace: 'synthetic:auth0',
        clientId: 'synthetic-client',
        clientSecret: 'synthetic-secret',
        jwksUri: 'https://provider.example/jwks',
        applicationId: randomUUID(),
        publishableKey: 'synthetic-public-selector-only',
        apiKey: 'xkv_test_synthetic-member',
        applicationConfigVersion: 1,
      },
    ];
    expect(holderSelection.safeParse(selection).success).toBe(true);
    expect(
      holderSelection.safeParse({
        ...selection,
        relayApiKey: 'xkv_live_placeholder',
      }).success,
    ).toBe(false);
    expect(
      holderSelection.safeParse({
        ...selection,
        relayApiKey: selection.providers[0]!.apiKey,
      }).success,
    ).toBe(false);
    expect(
      holderSelection.safeParse({ ...selection, chainRef: 'eip155:1' }).success,
    ).toBe(false);
  });
});
