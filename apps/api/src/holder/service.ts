import type { Pool } from 'pg';
import { XKOVAClient } from '@xkova/sdk';
import { HolderMemberAuth, UPSTREAM_TIMEOUT_MS } from './member-auth.js';
import {
  HolderTransfers,
  type HolderWork,
  type HolderFence,
} from './transfers.js';
import { RecordCipher } from '../persistence/cipher.js';
import { HelperStore } from '../persistence/helper-store.js';
import type { HolderSettings } from './config.js';

/** Composes separately registered member auth and an ordinary tenant relay principal. There is no workforce fallback. */
export function createHolderService(
  settings: HolderSettings,
  pool: Pool,
  fetchImpl?: typeof fetch,
) {
  if (
    !settings.allowedApiOrigins.includes(settings.apiUrl) ||
    !settings.relayApiKey.startsWith('xkv_test_') ||
    settings.providers.some(
      (p) =>
        !p.apiKey.startsWith('xkv_test_') || p.apiKey === settings.relayApiKey,
    ) ||
    settings.chainRef !== 'eip155:43113'
  )
    throw new Error(
      'Holder service requires distinct sandbox credentials and the exact selected test chain',
    );
  const auth = new HolderMemberAuth(settings, pool, fetchImpl);
  const cipher = new RecordCipher(
    'current',
    new Map([['current', settings.encryptionKey]]),
  );
  const relay = XKOVAClient.forTenant({
    baseUrl: settings.apiUrl,
    apiKey: settings.relayApiKey,
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    fetchImpl: async (url, init) => {
      const headers = new Headers(init?.headers);
      // Neither a browser nor a resolved member/staff resource client may inject identity headers into the relay principal.
      for (const name of [
        'X-Member-Session-Id',
        'X-Account-Holder-Id',
        'X-XKOVA-Publishable-Key',
        'X-Workforce-Session',
        'X-XKOVA-Workforce-Key',
        'X-XKOVA-Workforce-Request',
        'X-XKOVA-Human-Authorization',
        'X-OIDC-ID-Token',
        'X-End-User-Id',
      ])
        if (headers.has(name))
          throw new Error(
            'Identity headers are forbidden on the holder relay transport',
          );
      return (fetchImpl ?? fetch)(url, init);
    },
  });
  const transfers = new HolderTransfers(
    settings,
    relay.tokenization,
    new HelperStore<HolderWork>(pool, `${settings.starter}:transfers`, cipher),
    new HelperStore<HolderFence>(pool, `${settings.starter}:fences`, cipher),
  );
  return { auth, transfers };
}
