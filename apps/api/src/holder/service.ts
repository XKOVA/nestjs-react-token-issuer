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
    tenantOnly: true,
    fetchImpl,
  });
  const transfers = new HolderTransfers(
    settings,
    relay.tokenization,
    new HelperStore<HolderWork>(pool, `${settings.starter}:transfers`, cipher),
    new HelperStore<HolderFence>(pool, `${settings.starter}:fences`, cipher),
  );
  return { auth, transfers };
}
