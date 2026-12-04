import type { Pool } from 'pg';
import type {
  StoredXKOVAMemberSession,
  XKOVAMemberSessionStore,
} from '@xkova/sdk/member-bff';
import { HelperStore } from '../persistence/helper-store.js';
import type { RecordCipher } from '../persistence/cipher.js';

/** Holder-only session adapter uses the existing encrypted records schema and replica-effective advisory locks. */
export function createHolderStores<T>(
  pool: Pool,
  cipher: RecordCipher,
  prefix: string,
) {
  const sessionStore: XKOVAMemberSessionStore<T> = new HelperStore<
    StoredXKOVAMemberSession<T>
  >(pool, `${prefix}:sessions`, cipher);
  return { sessionStore };
}
