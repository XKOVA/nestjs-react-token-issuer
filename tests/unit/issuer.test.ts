import { describe, it, expect } from 'vitest';
import { IssuerService } from '../../apps/api/src/tokens/token-issuer.service.js';
import { deploySchema, type operationInputSchema } from '@starter/contracts';
import type { z } from 'zod';
const deployment = {
  name: 'Demo Credits',
  symbol: 'CRED',
  decimals: 6,
  adminSafe: 'issuer-admin-safe' as const,
  scenario: 'confirmed' as const,
};
function fixture() {
  let now = Date.now();
  const s = new IssuerService(() => now);
  const t = s.deploy('admin', deployment, 'deploy-operation-attempt');
  const advance = () => {
    now += 501;
    s.snapshot('admin');
  };
  advance();
  const execute = (input: z.infer<typeof operationInputSchema>) => {
    const op = s.prepare('admin', t.id, input, crypto.randomUUID());
    s.approve('owner1', op.id, op.digest);
    s.approve('owner2', op.id, op.digest);
    s.submit('admin', op.id, op.digest, crypto.randomUUID());
    advance();
    return op;
  };
  return { s, t, advance, execute };
}
describe('T03–T12 synthetic token controls and holder authority', () => {
  it.each([0, 6, 18])(
    'preserves exact catalog units for %i decimals',
    (decimals) => {
      let now = Date.now();
      const s = new IssuerService(() => now),
        t = s.deploy(
          'admin',
          { ...deployment, decimals },
          'deploy-operation-attempt',
        );
      now += 501;
      s.token('admin', t.id);
      const run = (input: z.infer<typeof operationInputSchema>) => {
        const o = s.prepare('admin', t.id, input, crypto.randomUUID());
        s.approve('owner1', o.id, o.digest);
        s.approve('owner2', o.id, o.digest);
        s.submit('admin', o.id, o.digest, crypto.randomUUID());
        now += 501;
        s.token('admin', t.id);
      };
      run({
        kind: 'registry',
        recipient: 'alice',
        allowed: true,
        scenario: 'confirmed',
      });
      run({
        kind: 'mint',
        recipient: 'alice',
        amount: '100',
        scenario: 'confirmed',
      });
      expect(s.token('admin', t.id).supply).toBe(
        decimals ? '100.' + '0'.repeat(decimals) : '100',
      );
    },
  );

  it('requires a configured Safe, operator role, correct issuer and actual fixture activation before admin operations', () => {
    let now = Date.now();
    const s = new IssuerService(() => now);
    expect(() =>
      deploySchema.parse({ ...deployment, adminSafe: 'plain-wallet' }),
    ).toThrow();
    expect(() =>
      s.deploy('viewer', deployment, 'deploy-operation-attempt'),
    ).toThrow('Role');
    const t = s.deploy('admin', deployment, 'deploy-operation-attempt');
    expect(t.status).toBe('pending_deploy');
    expect(t.address).toBeNull();
    expect(s.deploy('admin', deployment, 'deploy-operation-attempt').id).toBe(
      t.id,
    );
    expect(() =>
      s.prepare(
        'admin',
        t.id,
        { kind: 'pause', paused: true, scenario: 'confirmed' },
        'prepare-operation-attempt',
      ),
    ).toThrow('activation');
    now += 501;
    expect(s.token('admin', t.id).status).toBe('active');
    expect(() => s.token('outsider', t.id)).toThrow('not found');
    expect(s.token('admin', t.id).sourceVerification).toBe(
      'not_applicable_in_preview',
    );
  });
  it('separates confirmed registry, distinct quorum and pending mint from confirmed supply', () => {
    const { s, t, advance, execute } = fixture();
    expect(() =>
      s.prepare(
        'operator',
        t.id,
        {
          kind: 'mint',
          recipient: 'alice',
          amount: '100',
          scenario: 'confirmed',
        },
        'mint-operation-attempt',
      ),
    ).toThrow('allowlisted');
    execute({
      kind: 'registry',
      recipient: 'alice',
      allowed: true,
      scenario: 'confirmed',
    });
    const mint = s.prepare(
      'operator',
      t.id,
      {
        kind: 'mint',
        recipient: 'alice',
        amount: '100.123456',
        scenario: 'confirmed',
      },
      'mint-operation-attempt',
    );
    expect(() =>
      s.prepare(
        'operator',
        t.id,
        {
          kind: 'mint',
          recipient: 'alice',
          amount: '1',
          scenario: 'confirmed',
        },
        'mint-another-attempt',
      ),
    ).toThrow('existing');
    s.approve('owner1', mint.id, mint.digest);
    expect(
      s.approve('owner1', mint.id, mint.digest).simulatedApprovals,
    ).toHaveLength(1);
    expect(() =>
      s.submit('operator', mint.id, mint.digest, 'submit-operation-attempt'),
    ).toThrow('Two independent');
    expect(() => s.approve('owner2', mint.id, 'wrong')).toThrow('changed');
    s.approve('owner2', mint.id, mint.digest);
    s.submit('operator', mint.id, mint.digest, 'submit-operation-attempt');
    expect(s.token('viewer', t.id).supply).toBe('0.000000');
    advance();
    expect(s.token('viewer', t.id).supply).toBe('100.123456');
    s.submit('operator', mint.id, mint.digest, 'submit-operation-attempt');
    expect(s.token('viewer', t.id).supply).toBe('100.123456');
  });
  it.each(['failed', 'unknown'] as const)(
    '%s mint never increments supply',
    (scenario) => {
      const { s, t, execute } = fixture();
      execute({
        kind: 'registry',
        recipient: 'alice',
        allowed: true,
        scenario: 'confirmed',
      });
      execute({ kind: 'mint', recipient: 'alice', amount: '10', scenario });
      expect(s.token('viewer', t.id).supply).toBe('0.000000');
    },
  );
  it('keeps staff from spending holder balances, restricts unlisted transfers and applies confirmed pause/resume', () => {
    const { s, t, advance, execute } = fixture();
    execute({
      kind: 'registry',
      recipient: 'alice',
      allowed: true,
      scenario: 'confirmed',
    });
    execute({
      kind: 'mint',
      recipient: 'alice',
      amount: '100',
      scenario: 'confirmed',
    });
    expect(() =>
      s.transfer(
        'admin',
        t.id,
        { recipient: 'bob', amount: '1' },
        'holder-transfer-attempt',
      ),
    ).toThrow('Role');
    expect(() =>
      s.transfer(
        'alice',
        t.id,
        { recipient: 'charlie', amount: '1' },
        'holder-transfer-attempt',
      ),
    ).toThrow('restricted');
    execute({
      kind: 'registry',
      recipient: 'bob',
      allowed: true,
      scenario: 'confirmed',
    });
    s.transfer(
      'alice',
      t.id,
      { recipient: 'bob', amount: '20.000001' },
      'holder-transfer-attempt',
    );
    advance();
    expect(s.token('viewer', t.id).balances.bob).toBe('20.000001');
    expect(s.token('viewer', t.id).supply).toBe('100.000000');
    execute({ kind: 'pause', paused: true, scenario: 'confirmed' });
    expect(() =>
      s.transfer(
        'alice',
        t.id,
        { recipient: 'bob', amount: '1' },
        'holder-paused-attempt',
      ),
    ).toThrow('restricted');
    execute({ kind: 'pause', paused: false, scenario: 'confirmed' });
    s.transfer(
      'alice',
      t.id,
      { recipient: 'bob', amount: '1' },
      'holder-resumed-attempt',
    );
    advance();
    expect(s.token('viewer', t.id).balances.bob).toBe('21.000001');
  });
  it('rejects privilege escalation, excess precision, supply overflow and stale approvals', () => {
    const { s, t, execute } = fixture();
    expect(() =>
      s.prepare(
        'operator',
        t.id,
        { kind: 'pause', paused: true, scenario: 'confirmed' },
        'prepare-operation-attempt',
      ),
    ).toThrow('Role');
    execute({
      kind: 'registry',
      recipient: 'alice',
      allowed: true,
      scenario: 'confirmed',
    });
    expect(() =>
      s.prepare(
        'operator',
        t.id,
        {
          kind: 'mint',
          recipient: 'alice',
          amount: '1.0000001',
          scenario: 'confirmed',
        },
        'mint-operation-attempt',
      ),
    ).toThrow('precision');
    expect(() =>
      s.prepare(
        'operator',
        t.id,
        {
          kind: 'mint',
          recipient: 'alice',
          amount: '1000001',
          scenario: 'confirmed',
        },
        'mint-operation-attempt',
      ),
    ).toThrow('cap');
    const o = s.prepare(
      'admin',
      t.id,
      { kind: 'pause', paused: true, scenario: 'confirmed' },
      'pause-operation-attempt',
    );
    s.approve('owner1', o.id, o.digest);
    s.advanceNonce('admin', t.id);
    expect(() => s.approve('owner2', o.id, o.digest)).toThrow('changed');
  });
});
