import { describe, expect, it } from 'vitest';
import {
  loadXKOVAInstallation,
  parseAllowedApiOrigins,
  parseSigningOrigin,
} from '../../apps/api/src/config/xkova-origins.js';

/** Another XKOVA installation is explicit server configuration; nothing is derived from the API host. */
describe('XKOVA installation origins', () => {
  it('names only the built-in sandbox API origin by default', () => {
    expect(parseAllowedApiOrigins(undefined)).toEqual([
      'https://sandbox-api.xkova.com',
    ]);
    expect(parseAllowedApiOrigins('')).toEqual([
      'https://sandbox-api.xkova.com',
    ]);
  });
  it('adds exact https origins from XKOVA_ALLOWED_API_ORIGINS', () => {
    expect(
      parseAllowedApiOrigins(
        'https://api.example.test, https://api.example.test:8443',
      ),
    ).toEqual([
      'https://sandbox-api.xkova.com',
      'https://api.example.test',
      'https://api.example.test:8443',
    ]);
  });
  it.each([
    'http://api.example.test',
    'https://api.example.test/',
    'https://api.example.test/v1',
    'https://*.example.test',
    'https://192.0.2.10',
    'https://[2001:db8::1]',
    'https://user@api.example.test',
    'https://api.example.test?x=1',
    'https://api.example.test,,https://other.example.test',
    'https://api.example.test,',
    ' , ',
    'https://api.xkova.com',
    'api.example.test',
  ])('rejects %s', (raw) => {
    expect(() => parseAllowedApiOrigins(raw)).toThrow(
      /XKOVA_ALLOWED_API_ORIGINS/,
    );
  });
  it('defaults the signing origin and validates an explicit one', () => {
    expect(parseSigningOrigin(undefined)).toBe('https://sign.xkova.com');
    expect(parseSigningOrigin('https://sign.example.test')).toBe(
      'https://sign.example.test',
    );
    for (const raw of [
      'http://sign.example.test',
      'https://sign.example.test/',
      'https://*.example.test',
      'https://198.51.100.7',
    ])
      expect(() => parseSigningOrigin(raw)).toThrow(/XKOVA_SIGNING_ORIGIN/);
  });
  it('accepts an API URL only from the allowlist, for staff and holder variables', () => {
    expect(
      loadXKOVAInstallation(
        { XKOVA_API_URL: 'https://sandbox-api.xkova.com' },
        'XKOVA_API_URL',
      ),
    ).toEqual({
      apiUrl: 'https://sandbox-api.xkova.com',
      allowedApiOrigins: ['https://sandbox-api.xkova.com'],
      signingOrigin: 'https://sign.xkova.com',
    });
    expect(
      loadXKOVAInstallation(
        {
          HOLDER_API_URL: 'https://api.example.test',
          XKOVA_ALLOWED_API_ORIGINS: 'https://api.example.test',
          XKOVA_SIGNING_ORIGIN: 'https://sign.example.test',
        },
        'HOLDER_API_URL',
      ),
    ).toMatchObject({
      apiUrl: 'https://api.example.test',
      signingOrigin: 'https://sign.example.test',
    });
    for (const value of [
      'https://api.example.test',
      'https://sandbox-api.xkova.com/v1',
      undefined,
    ])
      expect(() =>
        loadXKOVAInstallation({ XKOVA_API_URL: value }, 'XKOVA_API_URL'),
      ).toThrow(/XKOVA_API_URL/);
  });
});
