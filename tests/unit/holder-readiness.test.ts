import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  READINESS_RECHECK_DELAYS_MS,
  watchReadiness,
} from '../../apps/web/src/holder/readiness.js';

type Workspace = { walletStatus: 'provisioning' | 'ready' };
const state = (walletStatus: Workspace['walletStatus']): Workspace => ({
  walletStatus,
});

describe('holder UI wallet readiness re-check', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('re-checks with backoff and stops once readiness reports ready', async () => {
    let status: Workspace['walletStatus'] = 'provisioning';
    const check = vi.fn(async () => state(status));
    const seen: string[] = [];
    watchReadiness({
      check,
      isReady: (value) => value.walletStatus === 'ready',
      onResult: (value) => seen.push(value.walletStatus),
    });
    await vi.advanceTimersByTimeAsync(READINESS_RECHECK_DELAYS_MS[0]!);
    expect(check).toHaveBeenCalledTimes(1);
    status = 'ready';
    await vi.advanceTimersByTimeAsync(READINESS_RECHECK_DELAYS_MS[1]!);
    expect(seen).toEqual(['provisioning', 'ready']);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('stays bounded while never ready, survives failed checks and re-checks on demand', async () => {
    let fail = true;
    const check = vi.fn(async () => {
      if (fail) throw new Error('transient');
      return state('provisioning');
    });
    const seen: string[] = [];
    const watch = watchReadiness({
      check,
      isReady: (value) => value.walletStatus === 'ready',
      onResult: (value) => seen.push(value.walletStatus),
    });
    await vi.advanceTimersByTimeAsync(READINESS_RECHECK_DELAYS_MS[0]!);
    fail = false;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(check).toHaveBeenCalledTimes(READINESS_RECHECK_DELAYS_MS.length);
    check.mockResolvedValueOnce(state('ready'));
    watch.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)).toBe('ready');
    watch.checkNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(READINESS_RECHECK_DELAYS_MS.length + 1);
  });

  it('pauses without spending attempts and stops cleanly', async () => {
    let paused = true;
    const check = vi.fn(async () => state('provisioning'));
    const watch = watchReadiness({
      check,
      isReady: () => false,
      onResult: () => undefined,
      paused: () => paused,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(check).not.toHaveBeenCalled();
    paused = false;
    await vi.advanceTimersByTimeAsync(READINESS_RECHECK_DELAYS_MS[0]!);
    expect(check).toHaveBeenCalledTimes(1);
    watch.stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
