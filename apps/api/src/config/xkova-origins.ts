import {
  DEFAULT_XKOVA_API_ORIGIN,
  DEFAULT_XKOVA_SIGNING_ORIGIN,
  XKOVA_PRODUCTION_API_ORIGIN,
  exactHttpsOriginProblem,
} from '@starter/contracts';

/** Origins every server accepts without extra configuration. */
export const BUILT_IN_XKOVA_API_ORIGINS: readonly string[] = [
  DEFAULT_XKOVA_API_ORIGIN,
];

/** Server-validated XKOVA installation selection shared by the staff and holder servers. */
export interface XKOVAInstallation {
  /** Exact API origin the SDK clients call. */
  apiUrl: string;
  /** Built-in origins plus `XKOVA_ALLOWED_API_ORIGINS`. */
  allowedApiOrigins: readonly string[];
  /** Exact hosted signing page origin returned to the browser through the runtime endpoint. */
  signingOrigin: string;
}

/**
 * Parses `XKOVA_ALLOWED_API_ORIGINS`: an optional comma-separated list of exact `https://` origins
 * that are added to the built-in allowlist. Use it only for another XKOVA installation your XKOVA
 * contact gives you.
 * @returns The built-in origins followed by the configured extra origins, without duplicates.
 * @throws When any item is empty, not https, has a path or trailing slash, uses a wildcard or an
 * IP address host, or names the production API origin.
 * @example parseAllowedApiOrigins('https://api.example.test')
 */
export function parseAllowedApiOrigins(raw: string | undefined): string[] {
  const allowed = [...BUILT_IN_XKOVA_API_ORIGINS];
  if (raw === undefined || raw === '') return allowed;
  for (const item of raw.split(',').map((part) => part.trim())) {
    const problem = exactHttpsOriginProblem(item);
    if (problem)
      throw new Error(`XKOVA_ALLOWED_API_ORIGINS is invalid: ${problem}`);
    if (item === XKOVA_PRODUCTION_API_ORIGIN)
      throw new Error(
        'XKOVA_ALLOWED_API_ORIGINS must not name the production API origin',
      );
    if (!allowed.includes(item)) allowed.push(item);
  }
  return allowed;
}

/**
 * Parses `XKOVA_SIGNING_ORIGIN`, the exact origin of the XKOVA-hosted signing page.
 * @returns `https://sign.xkova.com` when unset.
 * @throws When the value is not an exact `https://` origin.
 */
export function parseSigningOrigin(raw: string | undefined): string {
  if (raw === undefined || raw === '') return DEFAULT_XKOVA_SIGNING_ORIGIN;
  const problem = exactHttpsOriginProblem(raw);
  if (problem) throw new Error(`XKOVA_SIGNING_ORIGIN is invalid: ${problem}`);
  return raw;
}

/**
 * Validates an API URL variable (`XKOVA_API_URL` or `HOLDER_API_URL`) against the allowlist and
 * reads the shared installation variables. Nothing is fetched.
 * @param variable Name used in error messages.
 * @throws When the API URL is not one of the allowed exact origins or either shared variable is invalid.
 */
export function loadXKOVAInstallation(
  env: NodeJS.ProcessEnv,
  variable: 'XKOVA_API_URL' | 'HOLDER_API_URL',
): XKOVAInstallation {
  const allowedApiOrigins = parseAllowedApiOrigins(
    env.XKOVA_ALLOWED_API_ORIGINS,
  );
  const signingOrigin = parseSigningOrigin(env.XKOVA_SIGNING_ORIGIN);
  const apiUrl = env[variable];
  if (!apiUrl || !allowedApiOrigins.includes(apiUrl))
    throw new Error(
      `${variable} must be ${DEFAULT_XKOVA_API_ORIGIN} or an origin listed in XKOVA_ALLOWED_API_ORIGINS`,
    );
  return { apiUrl, allowedApiOrigins, signingOrigin };
}
