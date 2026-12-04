import { z } from 'zod';

/**
 * Identity provider IDs for staff and holder sign-in. `auth0` and `cognito` are the tested providers; `oidc` is
 * one ID for any other OpenID Connect provider that meets the same checks (see docs/providers/oidc.md). The
 * `oidc` ID is tested only with a simulated provider.
 */
export const providerIdSchema = z.enum(['auth0', 'cognito', 'oidc']);
export type ProviderId = z.infer<typeof providerIdSchema>;
