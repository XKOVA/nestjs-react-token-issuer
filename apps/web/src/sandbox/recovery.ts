import {
  WorkforceRequestError,
  WorkforceRequestInterrupted,
} from './client.js';

/** A mutation whose response never arrived: its outcome is unknown and must be re-read, never resent. */
export function isInterruptedMutation(error: unknown) {
  return error instanceof WorkforceRequestInterrupted && error.mutation;
}

/** The BFF refused or ended the staff session (including `SESSION_ENDED` after an upstream rejection). */
export function isSessionEnded(error: unknown) {
  return error instanceof WorkforceRequestError && error.status === 401;
}

/**
 * A read that may succeed on the next bounded poll: local capacity (`LOCAL_STATE_BUSY`), a platform
 * `UPSTREAM_UNAVAILABLE`, or a read that did not load in time. Never applies to mutations.
 */
export function isTransientReadFailure(error: unknown) {
  return (
    (error instanceof WorkforceRequestInterrupted && !error.mutation) ||
    (error instanceof WorkforceRequestError &&
      error.status === 503 &&
      (error.code === 'LOCAL_STATE_BUSY' ||
        error.code === 'UPSTREAM_UNAVAILABLE'))
  );
}
