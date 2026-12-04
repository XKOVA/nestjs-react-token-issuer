import { z } from 'zod';

/** Built-in XKOVA sandbox API origin. Do not append `/v1`; the SDK adds its own route prefix. */
export const DEFAULT_XKOVA_API_ORIGIN = 'https://sandbox-api.xkova.com';
/** Built-in XKOVA-hosted signing page origin. */
export const DEFAULT_XKOVA_SIGNING_ORIGIN = 'https://sign.xkova.com';
/** Production API origin. This sandbox-only starter refuses it even when it is configured explicitly. */
export const XKOVA_PRODUCTION_API_ORIGIN = 'https://api.xkova.com';

/**
 * Returns a reason when `value` is not an exact `https://` origin: no path, trailing slash, query,
 * fragment, credentials, wildcard or IP literal host. Returns `undefined` for a valid origin.
 */
export function exactHttpsOriginProblem(value: string): string | undefined {
  if (!value) return 'empty origin';
  if (value.includes('*')) return 'wildcards are not allowed';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'not a URL';
  }
  if (url.protocol !== 'https:') return 'only https:// origins are allowed';
  if (url.username || url.password) return 'credentials are not allowed';
  if (url.origin !== value)
    return 'use the exact origin without a path, trailing slash or query';
  if (url.hostname.startsWith('[') || /^[0-9.]+$/.test(url.hostname))
    return 'IP address hosts are not allowed';
  return undefined;
}

/** Runtime schema for an exact `https://` origin as described by {@link exactHttpsOriginProblem}. */
export const exactHttpsOrigin = z
  .string()
  .refine((value) => exactHttpsOriginProblem(value) === undefined, {
    message: 'Use an exact https:// origin',
  });

/** An exact sandbox API origin. The production API origin is refused. */
export const sandboxApiOrigin = exactHttpsOrigin.refine(
  (value) => value !== XKOVA_PRODUCTION_API_ORIGIN,
  { message: 'The production API origin is not supported' },
);
