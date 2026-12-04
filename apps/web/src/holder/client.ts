import { z } from 'zod';
import {
  holderHostedLaunch,
  holderHostedStatus,
  holderRuntime,
  holderSession,
  holderTransfer,
  holderWorkspace,
} from '@starter/contracts';

const failure = z.object({
  code: z.string().max(128),
  message: z.string().max(512),
  requestId: z.string().uuid().optional(),
});
/** Reads fail fast enough to offer a refresh; the page keeps whatever it already shows. */
export const READ_TIMEOUT_MS = 20_000;
/**
 * Mutations wait for real platform latency (accepted mutations have taken over 11 seconds). The
 * BFF's own upstream deadline (55 seconds) is shorter, so it answers before the browser gives up.
 */
export const MUTATION_TIMEOUT_MS = 60_000;

/** The holder BFF answered with a bounded error envelope. The message format is unchanged for notices. */
export class HolderRequestFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(message);
    this.name = 'HolderRequestFailure';
  }
}

/**
 * No response arrived (deadline or dropped connection). For a mutation the outcome is unknown:
 * re-read the saved transfer and continue from its real state; never submit a second operation.
 */
export class HolderRequestInterrupted extends Error {
  constructor(
    readonly mutation: boolean,
    readonly reason: 'timeout' | 'network',
  ) {
    super(
      mutation
        ? 'The connection ended before the result arrived. Checking the saved transfer.'
        : 'This information did not load in time. Use Refresh Workspace to retry.',
    );
    this.name = 'HolderRequestInterrupted';
  }
}

/**
 * Calls only this holder BFF. Runtime schemas keep unexpected credentials and unsafe upstream responses
 * out of React state. Reads have a 20 second budget and mutations 60 seconds. A caller's own abort is
 * rethrown as is; a deadline or dropped connection becomes `HolderRequestInterrupted`.
 */
export async function holderRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  options: {
    data?: unknown;
    csrf?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  if (!/^\/(?:holder|auth|runtime)(?:\/|$)/.test(path))
    throw new Error('Invalid holder application route');
  const mutation = options.data !== undefined;
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      deadline.abort();
    },
    options.timeoutMs ?? (mutation ? MUTATION_TIMEOUT_MS : READ_TIMEOUT_MS),
  );
  const forward = () => deadline.abort(options.signal?.reason);
  if (options.signal?.aborted) forward();
  options.signal?.addEventListener('abort', forward);
  let response: Response;
  let value: unknown;
  let parsed: z.infer<typeof failure> | undefined;
  try {
    response = await fetch(`/api${path}`, {
      method: mutation ? 'POST' : 'GET',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: deadline.signal,
      headers: {
        ...(mutation ? { 'Content-Type': 'application/json' } : {}),
        ...(options.csrf ? { 'X-CSRF-Token': options.csrf } : {}),
      },
      ...(mutation ? { body: JSON.stringify(options.data) } : {}),
    });
    if (!response.ok) {
      try {
        parsed = failure.parse(await response.json());
      } catch {
        /* Only safe bounded BFF errors are displayable. */
      }
    } else
      value =
        response.status === 204
          ? null
          : await response.json().catch((error: unknown) => {
              // A malformed body fails validation below; only a lost connection is an interruption.
              if (error instanceof SyntaxError) return undefined;
              throw error;
            });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new HolderRequestInterrupted(
      mutation,
      timedOut ? 'timeout' : 'network',
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forward);
  }
  if (!response.ok)
    throw new HolderRequestFailure(
      parsed
        ? `${parsed.message}${parsed.requestId ? ` (${parsed.requestId})` : ''}`
        : 'The holder request could not be verified. Read the saved transfer before retrying.',
      response.status,
      parsed?.code,
    );
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Error(
      'The holder response could not be validated. Read the saved transfer before retrying.',
    );
  return result.data;
}
export const holderApi = {
  runtime: holderRuntime,
  session: holderSession,
  workspace: holderWorkspace,
  transfer: holderTransfer,
  hostedLaunch: holderHostedLaunch,
  hostedStatus: holderHostedStatus,
};
export const holderRedirect = z
  .object({
    authorizationUrl: z
      .url()
      .refine((url) => new URL(url).protocol === 'https:'),
  })
  .strict();
