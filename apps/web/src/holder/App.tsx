import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { z } from 'zod';
import {
  providerIdSchema,
  type HolderSession,
  type HolderTransfer,
  type HolderWorkspace,
  type ProviderId,
} from '@starter/contracts';
import {
  InformationDialog,
  useNotifications,
} from '../components/Notifications.js';
import { TourControls, useDemoTour } from '../components/DemoTour.js';
import {
  HolderRequestFailure,
  HolderRequestInterrupted,
  holderApi,
  holderRedirect,
  holderRequest,
} from './client.js';
import { holderTour } from './tour.js';
import { watchReadiness } from './readiness.js';

const nothing = z.null();
/** Sign-in button and session label for a provider ID. Rename `oidc` to your provider's name if you use that ID. */
const providerName = (provider: ProviderId) =>
  provider === 'auth0'
    ? 'Auth0'
    : provider === 'cognito'
      ? 'Cognito'
      : 'Single Sign-On';
/** Real member holder workspace, isolated from fixture role switching and issuer workforce signing. */
export function HolderApp() {
  const [session, setSession] = useState<HolderSession>({ signedIn: false }),
    [workspace, setWorkspace] = useState<HolderWorkspace | null>(null),
    [work, setWork] = useState<HolderTransfer | null>(null);
  const [providers, setProviders] = useState<ProviderId[]>([]),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [recipient, setRecipient] = useState(''),
    [amount, setAmount] = useState(''),
    [details, setDetails] = useState(false);
  const [conceptsOpen, setConceptsOpen] = useState(
    () => window.innerWidth > 820,
  );
  const generation = useRef(0),
    reads = useRef(0),
    identity = useRef(''),
    controller = useRef(new AbortController()),
    ceremony = useRef<Window | null>(null),
    retry = useRef<{
      reference: string;
      recipient: string;
      amount: string;
    } | null>(null),
    opener = useRef<HTMLButtonElement>(null);
  const notices = useNotifications();
  const stop = useCallback(() => {
    generation.current++;
    reads.current++;
    controller.current.abort();
    controller.current = new AbortController();
    const current = ceremony.current;
    ceremony.current = null;
    current?.close();
  }, []);
  const acceptSession = useCallback(
    (next: HolderSession) => {
      const key = next.signedIn
        ? `${next.provider}:${next.accountHolderId}`
        : '';
      if (identity.current !== key) {
        stop();
        identity.current = key;
        setWorkspace(null);
        setWork(null);
        setRecipient('');
        setAmount('');
        setDetails(false);
        setBusy(false);
        retry.current = null;
        notices.clear();
      }
      setSession(next);
      return generation.current;
    },
    [stop, notices.clear],
  );
  const load = useCallback(async () => {
    const before = generation.current;
    const sessionRead = ++reads.current;
    let next: HolderSession;
    try {
      next = await holderRequest('/holder/session', holderApi.session, {
        signal: controller.current.signal,
      });
    } catch (error) {
      // 401 SESSION_ENDED: the provider-bound session ended (the BFF cleared it). Show sign-in, not an error.
      if (!(error instanceof HolderRequestFailure && error.status === 401))
        throw error;
      if (before !== generation.current || sessionRead !== reads.current)
        return;
      const wasSignedIn = identity.current !== '';
      acceptSession({ signedIn: false });
      if (wasSignedIn)
        notices.notify({
          kind: 'error',
          title: 'Sign In Again',
          message:
            'Your session ended when your provider sign-in expired. Sign in again.',
          key: 'holder-action-error',
        });
      setReady(true);
      return;
    }
    if (before !== generation.current || sessionRead !== reads.current) return;
    const lost = !next.signedIn && identity.current !== '';
    const current = acceptSession(next);
    if (lost)
      notices.notify({
        kind: 'error',
        title: 'Sign In Again',
        message:
          'Your session ended when your provider sign-in expired. Sign in again.',
        key: 'holder-action-error',
      });
    if (next.signedIn) {
      const workspaceRead = ++reads.current;
      const value = await holderRequest(
        '/holder/workspace',
        holderApi.workspace,
        { signal: controller.current.signal },
      );
      if (current === generation.current && workspaceRead === reads.current) {
        setWorkspace(value);
        setWork(value.currentTransfer);
      }
    }
    setReady(true);
  }, [acceptSession, notices.notify]);
  useEffect(() => {
    const signal = controller.current.signal;
    const runtime = new AbortController();
    void holderRequest('/runtime', holderApi.runtime, {
      signal: runtime.signal,
    })
      .then((value) => {
        if (!runtime.signal.aborted) setProviders(value.providers);
      })
      .catch((error: unknown) => {
        if (!runtime.signal.aborted) notices.error(error);
      });
    void load().catch((error: unknown) => {
      if (!signal.aborted) {
        setReady(true);
        notices.error(error, 'holder-action-error');
      }
    });
    const timer = setInterval(() => {
      void load().catch(() => {
        /* A bounded explicit refresh reports infrastructure errors; no financial mutation is retried. */
      });
    }, 30_000);
    return () => {
      clearInterval(timer);
      runtime.abort();
      stop();
    };
  }, [load, stop, notices.error]);
  const walletReady = !!workspace?.wallet && workspace.walletStatus === 'ready';
  const readinessWatch =
    session.signedIn && workspace && !walletReady
      ? `${session.provider}:${session.accountHolderId}`
      : '';
  useEffect(() => {
    // Readiness can transiently report provisioning for an active wallet. Re-check on a bounded backoff so
    // the transfer controls recover without a reload; the server-side readiness gate is unchanged.
    if (!readinessWatch) return;
    const started = generation.current;
    const watch = watchReadiness({
      check: async (signal) => {
        const read = ++reads.current;
        const value = await holderRequest(
          '/holder/workspace',
          holderApi.workspace,
          { signal: AbortSignal.any([signal, controller.current.signal]) },
        );
        return { value, read };
      },
      isReady: ({ value }) => !!value.wallet && value.walletStatus === 'ready',
      onResult: ({ value, read }) => {
        if (started !== generation.current || read !== reads.current) return;
        setWorkspace(value);
        setWork(value.currentTransfer);
        if (value.wallet && value.walletStatus === 'ready')
          notices.dismiss('holder-wallet-ready');
      },
      paused: () => document.hidden,
    });
    const recheck = () => {
      if (!document.hidden) watch.checkNow();
    };
    addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
      watch.stop();
    };
  }, [readinessWatch, notices.dismiss]);
  // A real identity/session change invalidates every in-flight response and browser ceremony.
  useDemoTour(
    holderTour(
      session.signedIn,
      !!workspace?.wallet,
      work
        ? {
            reference: work.reference,
            phase: work.phase,
            outcome: work.outcome,
          }
        : null,
    ),
    busy || !ready,
  );
  const active = work?.outcome === 'unresolved';
  const expired = !!work && Date.parse(work.expiresAt) <= Date.now();
  /**
   * A mutation's response never arrived. Re-reads the session and workspace (which carries the saved
   * transfer) and reports its real state; the mutation itself is never submitted again.
   */
  const recoverInterrupted = async (started: number) => {
    try {
      await load();
    } catch (error) {
      if (started !== generation.current) return;
      if (error instanceof HolderRequestFailure && error.status === 401) {
        acceptSession({ signedIn: false });
        notices.notify({
          kind: 'error',
          title: 'Sign In Again',
          message: 'Your session ended. Sign in again.',
          key: 'holder-action-error',
        });
        return;
      }
      notices.notify({
        kind: 'error',
        title: 'Outcome Not Confirmed',
        key: 'holder-action-error',
        message:
          'The connection ended before the result arrived, and the saved transfer could not be read yet. Use Refresh Workspace; the saved operation is never submitted again automatically.',
      });
      return;
    }
    if (started !== generation.current) return;
    notices.notify({
      kind: 'info',
      title: 'Connection Ended Early',
      key: 'holder-action-error',
      message:
        'The current saved transfer is shown below. Continue from this state; nothing was submitted again.',
    });
  };
  const run = async (
    action: (csrf: string, signal: AbortSignal) => Promise<void>,
  ) => {
    if (busy) return;
    const started = generation.current;
    notices.dismiss('holder-action-error');
    setBusy(true);
    const notice = notices.notify({
      kind: 'pending',
      title: 'Checking the Saved Holder State',
      message: 'Keep this exact transfer open while the request completes.',
      key: 'holder-request',
    });
    try {
      await action(
        session.signedIn ? session.csrf : '',
        controller.current.signal,
      );
      notices.dismiss(notice);
    } catch (error) {
      if (
        started === generation.current &&
        !controller.current.signal.aborted
      ) {
        notices.dismiss(notice);
        if (error instanceof HolderRequestFailure && error.status === 401) {
          // The BFF ended the member session (for example SESSION_ENDED after XKOVA rejected it).
          acceptSession({ signedIn: false });
          notices.notify({
            kind: 'error',
            title: 'Sign In Again',
            message: 'Your session ended. Sign in again.',
            key: 'holder-action-error',
          });
        } else if (error instanceof HolderRequestInterrupted && error.mutation)
          await recoverInterrupted(started);
        else notices.error(error, 'holder-action-error');
      }
    } finally {
      if (started === generation.current) setBusy(false);
    }
  };
  const updateWork = (value: HolderTransfer, started: number) => {
    if (started !== generation.current) return;
    reads.current++;
    setWork(value);
    if (value.outcome === 'confirmed')
      notices.notify({
        key: `holder-outcome:${value.reference}`,
        kind: 'success',
        priority: 'high',
        title: 'Transfer Confirmed',
        message:
          'The exact holder operation is confirmed by the API with its transaction reference. Inspect the receipt details.',
      });
    if (value.outcome === 'failed')
      notices.notify({
        key: `holder-outcome:${value.reference}`,
        kind: 'error',
        title: 'Transfer Did Not Complete',
        message:
          'The authoritative operation reports failure or reversion. Inspect this operation before preparing another transfer.',
      });
  };
  const login = (provider: string, recover = false) =>
    run(async (_csrf, signal) => {
      if (recover) {
        const result = await holderRequest(
          `/auth/${provider}/retry`,
          z.object({ complete: z.boolean() }).strict(),
          { data: {}, signal },
        );
        if (!result.complete)
          throw new Error('Sign-in recovery remains unresolved');
        await load();
      } else {
        const result = await holderRequest(
          `/auth/${provider}/start`,
          holderRedirect,
          { data: {}, signal },
        );
        if (!signal.aborted) location.assign(result.authorizationUrl);
      }
    });
  const continueTransfer = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const popup =
      work?.phase === 'ready' &&
      !expired &&
      workspace?.token.status === 'active'
        ? window.open('about:blank', '_blank', 'popup,width=520,height=680')
        : null;
    let navigationDispatched = false;
    if (popup) {
      popup.opener = null;
      ceremony.current = popup;
    }
    void run(async (csrf, signal) => {
      const started = generation.current;
      if (!workspace?.wallet) {
        await holderRequest(
          '/holder/wallet/provision',
          z.object({ status: z.string() }).strict(),
          { data: {}, csrf, signal },
        );
        await load();
        return;
      }
      if (!active || !work) {
        // Re-check wallet readiness before saving a new review; the server enforces it independently.
        const read = ++reads.current;
        const fresh = await holderRequest(
          '/holder/workspace',
          holderApi.workspace,
          { signal },
        );
        if (started !== generation.current || signal.aborted) return;
        if (read === reads.current) setWorkspace(fresh);
        if (!fresh.wallet || fresh.walletStatus !== 'ready') {
          notices.notify({
            kind: 'error',
            key: 'holder-wallet-ready',
            title: 'Wallet Not Ready',
            message:
              'Your wallet is still being prepared. Saving a review becomes available when readiness reports ready. Your input has been kept.',
          });
          return;
        }
        notices.dismiss('holder-wallet-ready');
        if (
          !retry.current ||
          retry.current.recipient !== recipient ||
          retry.current.amount !== amount
        )
          retry.current = { reference: crypto.randomUUID(), recipient, amount };
        updateWork(
          await holderRequest('/holder/transfers', holderApi.transfer, {
            data: retry.current,
            csrf,
            signal,
          }),
          started,
        );
        return;
      }
      const path = `/holder/transfers/${work.reference}`;
      if (expired) {
        updateWork(
          await holderRequest(`${path}/reconcile`, holderApi.transfer, {
            data: {},
            csrf,
            signal,
          }),
          started,
        );
        return;
      }
      if (
        ['prepared', 'building', 'build_unknown'].includes(work.phase) &&
        !work.operationId
      ) {
        updateWork(
          await holderRequest(`${path}/build`, holderApi.transfer, {
            data: {},
            csrf,
            signal,
          }),
          started,
        );
        return;
      }
      if (work.phase === 'ready' && workspace.token.status === 'active') {
        const hosted = await holderRequest(
          `${path}/hosted`,
          holderApi.hostedStatus,
          { signal },
        );
        if (started !== generation.current || signal.aborted) return;
        if (hosted.status === 'signed') {
          updateWork(
            await holderRequest(`${path}/relay`, holderApi.transfer, {
              data: {},
              csrf,
              signal,
            }),
            started,
          );
          return;
        }
        if (!popup || popup.closed)
          throw new Error('Allow pop-ups to open the XKOVA signing window');
        const runtime = await holderRequest('/runtime', holderApi.runtime, {
          signal,
        });
        // Server-validated XKOVA_SIGNING_ORIGIN; launch URLs must match it exactly.
        const signingOrigin = runtime.signingOrigin;
        if (hosted.status === 'review' && hosted.hosted_action_id) {
          popup.location.replace(
            signingOrigin + '/holder-transfer?id=' + hosted.hosted_action_id,
          );
          return;
        }
        if (!['unstarted', 'expired', 'cancelled'].includes(hosted.status))
          throw new Error(
            'Read the existing signing request before trying again',
          );
        const launch = await holderRequest(
          `${path}/hosted`,
          holderApi.hostedLaunch,
          { data: {}, csrf, signal },
        );
        const url = new URL(launch.launch_url);
        if (
          url.origin !== signingOrigin ||
          url.pathname !== '/holder-transfer' ||
          url.search ||
          url.username ||
          url.password
        )
          throw new Error('Invalid XKOVA signing destination');
        if (started !== generation.current || signal.aborted) return;
        popup.location.replace(url.href);
        navigationDispatched = true;
        return;
      }
      updateWork(
        await holderRequest(`${path}/reconcile`, holderApi.transfer, {
          data: {},
          csrf,
          signal,
        }),
        started,
      );
    }).finally(() => {
      // A cross-origin navigation may still look blank until it commits.
      if (popup && !popup.closed && !navigationDispatched) popup.close();
    });
  };
  const label = !workspace?.wallet
    ? 'Provision My Wallet'
    : !active
      ? 'Save Exact Transfer Review'
      : expired
        ? 'Read Existing Operation'
        : work?.phase === 'ready' && workspace.token.status === 'active'
          ? 'Open or Continue XKOVA Signing'
          : ['prepared', 'building', 'build_unknown'].includes(
                work?.phase ?? '',
              ) && !work?.operationId
            ? work?.phase === 'prepared'
              ? 'Build Exact Forward Request'
              : 'Recover the Same Build'
            : 'Read Existing Operation';
  const loginQuery = new URLSearchParams(location.search);
  const recoverProvider = providerIdSchema.safeParse(
    loginQuery.get('provider'),
  ).data;
  return (
    <>
      <div
        className="preview-banner"
        role="region"
        aria-label="Holder Sandbox Notice"
      >
        <strong>HOLDER SANDBOX</strong>Genuine member signing · Fuji test assets
        only · Live qualification remains unverified
      </div>
      <div className="holder-shell">
        <aside>
          <a className="brand" href="/">
            XKOVA
          </a>
          <p>Token Issuer · Holder</p>
          <details
            className="holder-concepts"
            open={conceptsOpen}
            onToggle={(event) => setConceptsOpen(event.currentTarget.open)}
          >
            <summary>Purpose And Flow</summary>
            <p>
              Workforce deploys, allowlists and mints. A separately
              authenticated holder reviews and signs a transfer from their own
              canonical wallet.
            </p>
            <ol>
              <li>Sign In as a Member</li>
              <li>Review One Exact Transfer</li>
              <li>Connect And Sign</li>
              <li>Read Authoritative Outcome</li>
            </ol>
            <p>
              Wallet connection admits a vendor session. Only the exact holder
              signature authorizes the frozen forward request.
            </p>
          </details>
          <TourControls />
        </aside>
        <main id="holder-workspace" data-tour-id="holder-workspace">
          <header>
            <div>
              <p className="eyebrow">Independent Holder Authority</p>
              <h1>Transfer My Tokens</h1>
              <p>
                Transfer the configured issuer token using your own member
                wallet. Institution staff cannot spend your balance.
              </p>
            </div>
            {session.signedIn && (
              <button
                className="quiet"
                disabled={busy}
                onClick={() =>
                  void run(async (csrf, signal) => {
                    await holderRequest('/holder/logout', nothing, {
                      data: {},
                      csrf,
                      signal,
                    });
                    acceptSession({ signedIn: false });
                    setBusy(false);
                  })
                }
              >
                Sign Out
              </button>
            )}
          </header>
          <ol className="holder-progress" aria-label="Transfer Progress">
            <li>Member Login</li>
            <li>Exact Review</li>
            <li>Holder Signature</li>
            <li>Authoritative Outcome</li>
          </ol>
          {!session.signedIn ? (
            <section className="panel">
              <h2>Member Sign In</h2>
              <p>
                Use the provider registered for your exact member application.
                Email never links identities across providers.
              </p>
              {providers.map((provider, index) => (
                <button
                  key={provider}
                  data-tour-id={index === 0 ? 'holder-login' : undefined}
                  disabled={busy || !ready}
                  onClick={() => void login(provider)}
                >
                  Continue With {providerName(provider)}
                </button>
              ))}
              {loginQuery.get('login') === 'recoverable' &&
                recoverProvider &&
                providers.includes(recoverProvider) && (
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() => void login(recoverProvider, true)}
                  >
                    Recover Saved Sign In
                  </button>
                )}
              {loginQuery.get('login') === 'failed' && (
                <p role="status">
                  Sign-in was not completed. Start a fresh provider sign-in.
                </p>
              )}
            </section>
          ) : (
            <>
              <section className="panel">
                <h2>Current Member And Token</h2>
                <dl>
                  <dt>Provider</dt>
                  <dd>{providerName(session.provider)}</dd>
                  <dt>Member</dt>
                  <dd>
                    <code>{session.accountHolderId}</code>
                  </dd>
                  <dt>Selected Token</dt>
                  <dd>
                    {workspace
                      ? `${workspace.token.name} (${workspace.token.symbol}) · ${workspace.token.status}`
                      : 'Reading selected token…'}
                  </dd>
                  <dt>Network</dt>
                  <dd>Fuji · eip155:43113</dd>
                  <dt>My Wallet</dt>
                  <dd>
                    <code>
                      {workspace?.wallet?.address ??
                        workspace?.walletStatus ??
                        'Reading wallet…'}
                    </code>
                  </dd>
                  <dt>My Token Balance</dt>
                  <dd>
                    {workspace?.wallet
                      ? `${workspace.wallet.balance} ${workspace.token.symbol}`
                      : 'Canonical provisioning required'}
                  </dd>
                  <dt>Access Policy</dt>
                  <dd>
                    {workspace?.token.accessControl ?? 'No registry reported'} ·
                    policy, screening, access, pause and balance are rechecked
                    by the API and chain
                  </dd>
                </dl>
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() => void run(async () => load())}
                >
                  Refresh Workspace
                </button>
              </section>
              <form className="panel" onSubmit={continueTransfer}>
                <h2>{active ? 'Exact Saved Review' : 'Prepare a Transfer'}</h2>
                {workspace?.wallet && (
                  <div className="holder-fields">
                    <label>
                      Recipient Address
                      <input
                        aria-label="Recipient Address"
                        required={!active}
                        disabled={busy || active}
                        value={active ? work!.recipient : recipient}
                        onChange={(event) => setRecipient(event.target.value)}
                        pattern="0x[0-9a-fA-F]{40}"
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                    <label>
                      Token Amount
                      <input
                        aria-label="Token Amount"
                        required={!active}
                        disabled={busy || active}
                        value={active ? work!.amount : amount}
                        onChange={(event) => setAmount(event.target.value)}
                        inputMode="decimal"
                        pattern="(0|[1-9][0-9]{0,18})(\.[0-9]{1,18})?"
                        autoComplete="off"
                      />
                    </label>
                    <p>
                      Use exact decimal text. Amounts with excess token
                      precision are rejected without rounding.
                    </p>
                  </div>
                )}
                {work && (
                  <section
                    id="holder-review"
                    data-tour-id="holder-review"
                    className="holder-review"
                  >
                    <h3>Saved Transfer</h3>
                    <dl>
                      <dt>Reference</dt>
                      <dd>
                        <code>{work.reference}</code>
                      </dd>
                      <dt>Sender</dt>
                      <dd>
                        <code>{work.from}</code>
                      </dd>
                      <dt>Recipient</dt>
                      <dd>
                        <code>{work.recipient}</code>
                      </dd>
                      <dt>Amount</dt>
                      <dd>
                        {work.amount} {work.symbol} · {work.amountRaw} base
                        units
                      </dd>
                      <dt>Token</dt>
                      <dd>
                        <code>{work.tokenAddress}</code>
                      </dd>
                      <dt>Operation</dt>
                      <dd>
                        <code>{work.operationId ?? 'Not yet built'}</code>
                      </dd>
                      <dt>State</dt>
                      <dd>{work.phase}</dd>
                      <dt>Review Expires</dt>
                      <dd>{work.expiresAt}</dd>
                      {work.typedData && (
                        <>
                          <dt>Forwarder</dt>
                          <dd>
                            <code>
                              {work.typedData.domain.verifyingContract}
                            </code>
                          </dd>
                          <dt>Domain</dt>
                          <dd>
                            {work.typedData.domain.name} · Version{' '}
                            {work.typedData.domain.version} · Chain{' '}
                            {work.typedData.domain.chainId}
                          </dd>
                          <dt>Forward Request Deadline</dt>
                          <dd>
                            {work.typedData.message.deadline} Unix seconds
                          </dd>
                          <dt>Nonce</dt>
                          <dd>{work.typedData.message.nonce}</dd>
                          <dt>Digest</dt>
                          <dd>
                            <code>{work.digest}</code>
                          </dd>
                        </>
                      )}
                    </dl>
                    <p>
                      {expired && active
                        ? 'This review expired. Read the existing operation; an expired review cannot authorize a replacement transfer. '
                        : ''}
                      {work.outcome === 'confirmed'
                        ? 'The API reports this exact operation confirmed with its transaction reference.'
                        : work.outcome === 'failed'
                          ? 'The authoritative operation did not complete.'
                          : 'This transfer is unresolved. Signing, request acceptance and relayer submission do not confirm settlement.'}
                    </p>
                    <button
                      ref={opener}
                      data-tour-id="holder-details"
                      className="quiet"
                      type="button"
                      onClick={() => setDetails(true)}
                    >
                      View Transfer Details
                    </button>
                  </section>
                )}
                <div className="holder-continuation">
                  <p>
                    {work?.phase === 'ready'
                      ? 'Review every field above before the bounded, memory-only wallet connection and exact EIP-712 signature.'
                      : 'Continue only with this saved operation. An ambiguous response never starts a replacement financial mutation.'}
                  </p>
                  <button
                    data-tour-id="holder-continue"
                    disabled={
                      busy ||
                      !workspace ||
                      (!!workspace.wallet &&
                        workspace.token.status !== 'active' &&
                        !active)
                    }
                  >
                    {busy ? 'Checking Saved State…' : label}
                  </button>
                </div>
              </form>
            </>
          )}
        </main>
      </div>
      <InformationDialog
        open={details && !!work}
        title="Transfer Details"
        onClose={() => {
          setDetails(false);
          requestAnimationFrame(() => opener.current?.focus());
        }}
      >
        <p>This read-only receipt never retries, signs or relays a transfer.</p>
        {work && (
          <>
            <dl>
              <dt>Outcome</dt>
              <dd>{work.outcome}</dd>
              <dt>Transaction Reference</dt>
              <dd>
                <code>{work.transactionHash ?? 'Not confirmed'}</code>
              </dd>
            </dl>
            <pre>{JSON.stringify(work, null, 2)}</pre>
          </>
        )}
      </InformationDialog>
    </>
  );
}
