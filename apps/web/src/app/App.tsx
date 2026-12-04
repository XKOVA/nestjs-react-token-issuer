import { useEffect, useState } from 'react';
import {
  snapshotSchema,
  actorProfiles,
  type Operation,
} from '@starter/contracts';
import { useWorkspace } from './useWorkspace.js';
import { useDemoTour } from '../components/DemoTour.js';
import { issuerTour } from './tour.js';
import { Shell } from '../components/Shell.js';
import {
  AmountField,
  DemoScenarios,
  JourneyGuide,
  JourneyProgress,
  StatusHelp,
  TechnicalDetails,
  statusLabel,
  focusSection,
} from '../components/Experience.js';
import { amountError, displayAmount } from '../components/amount.js';
import { issuerJourney } from './journey.js';
import { useResultNotifications } from '../components/Notifications.js';

/** Independent issuer preview; staff, Safe-owner quorum and holder spending remain separate roles. */
export function App() {
  const w = useWorkspace(snapshotSchema),
    [name, setName] = useState('Demo Credits'),
    [symbol, setSymbol] = useState('CRED'),
    [decimals, setDecimals] = useState('6'),
    [kind, setKind] = useState('registry'),
    [recipient, setRecipient] = useState('alice'),
    [amount, setAmount] = useState('100'),
    [allowed, setAllowed] = useState(true),
    [paused, setPaused] = useState(true),
    [scenario, setScenario] = useState('confirmed'),
    [selected, setSelected] = useState('');
  const state = w.snapshot,
    token = state?.tokens[0],
    op =
      state?.operations.find((o) => o.id === selected) ?? state?.operations[0],
    role = w.session.signedIn ? w.session.role : '';
  const isStaff = ['admin', 'operator'].includes(role);
  useEffect(() => {
    if (role === 'operator') setKind('mint');
    if (role === 'holder') {
      setRecipient(state?.actor === 'alice' ? 'bob' : 'alice');
      setAmount('10');
    }
  }, [role, state?.actor]);
  function prepare() {
    if (!token) return;
    const input =
      kind === 'mint'
        ? { kind, recipient, amount, scenario }
        : kind === 'registry'
          ? { kind, recipient, allowed, scenario }
          : { kind, paused, scenario };
    void w.act(`/tokens/${token.id}/operations`, input).then((saved) => {
      if (saved) {
        setSelected('');
        focusSection('operation-review');
      }
    });
  }
  const journey = state ? issuerJourney(state, op, role) : undefined;
  const inFlight = state?.operations.find((item) =>
    ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(item.state),
  );
  const policyBlocked =
    !!token &&
    kind === 'mint' &&
    (token.paused || !token.allowlist.includes(recipient as 'alice' | 'bob'));
  useResultNotifications(
    [
      ...(state?.tokens ?? []).map((item) => ({
        key: `token:${item.id}`,
        status: item.status,
        noun: 'Deployment',
        detail: `${item.name} (${item.symbol}) · ${item.decimals} decimals · ${item.network}. This is a synthetic token, not an on-chain deployment.`,
      })),
      ...(state?.operations ?? []).map((item) => ({
        key: `operation:${item.id}`,
        status: item.state,
        noun: `${statusLabel(item.kind)} Operation`,
        detail: `Recipient ${item.recipient ?? 'not applicable'} · Amount ${item.amount ?? 'not applicable'} · Nonce ${item.nonce} · ${item.simulatedApprovals.length} of 2 simulated approvals. The saved operation determines supply and policy state.`,
      })),
    ],
    state?.actor,
  );
  function nextStep() {
    if (!journey) return;
    if (journey.actor) {
      void w.act('/preview/login', { actor: journey.actor }).then((saved) => {
        if (saved) focusSection('workspace-start');
      });
      return;
    }
    if (journey.target === 'refresh') {
      w.refresh();
      return;
    }
    if (
      journey.target === 'operation-review' ||
      journey.target === 'deploy-form' ||
      journey.target === 'holder-form'
    ) {
      if (journey.target === 'operation-review' && inFlight)
        setSelected(inFlight.id);
      focusSection(journey.target);
      return;
    }
    if (token && journey.target === 'new-operation')
      w.beginAnother(`/tokens/${token.id}/operations`);
    if (journey.target === 'allow-alice' || journey.target === 'allow-bob') {
      setKind('registry');
      setAllowed(true);
      setRecipient(journey.target === 'allow-alice' ? 'alice' : 'bob');
    }
    if (journey.target === 'mint') {
      setKind('mint');
      setRecipient('alice');
      setAmount('100');
    }
    if (journey.target === 'pause' || journey.target === 'resume') {
      setKind('pause');
      setPaused(journey.target === 'pause');
    }
    focusSection('operation-form');
  }
  useDemoTour(
    issuerTour(state, op, journey, role, { kind, recipient, allowed, paused }),
    w.busy || w.loading,
  );
  return (
    <Shell
      {...w}
      title="TAMS Demo Token Issuer"
      subtitle="Deploy demo credits, simulate Safe quorum, then explore minting and transfer restrictions."
      onAction={w.act}
      onRefresh={w.refresh}
    >
      {state && (
        <>
          {journey && <JourneyProgress journey={journey} />}
          <section className="card">
            <p className="eyebrow" data-tour-id="admin-safe">
              ADMIN SAFE PREREQUISITE
            </p>
            <h2>Preconfigured Synthetic Safe · 2 of 3</h2>
            <p className="intent">{state.adminSafe} · Preview network</p>
            <p className="muted">
              {state.owners.map((a) => actorProfiles[a].label).join(' · ')}.
              Token deployment does not create an admin Safe. Real setup
              requires a deployed same-chain Safe and independent owners.
            </p>
          </section>
          {!token && (
            <section className="card">
              <h2>Deploy Demo Credits</h2>
              {role === 'admin' ? (
                <form
                  id="deploy-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void w.act('/deployments', {
                      name,
                      symbol,
                      decimals: Number(decimals),
                      adminSafe: 'issuer-admin-safe',
                      scenario,
                    });
                  }}
                >
                  <label htmlFor="name">Token name</label>
                  <input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                  <label htmlFor="symbol">Token symbol</label>
                  <input
                    id="symbol"
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                    maxLength={8}
                    required
                  />
                  <label htmlFor="decimals">Decimals</label>
                  <input
                    id="decimals"
                    type="number"
                    min="0"
                    max="18"
                    value={decimals}
                    onChange={(e) => setDecimals(e.target.value)}
                    required
                  />
                  <p className="field-hint">
                    Precision controls the smallest fraction: 6 decimals means
                    one million base units per credit.
                  </p>
                  <DemoScenarios>
                    <label htmlFor="deploy-outcome">
                      Synthetic deployment outcome
                    </label>
                    <select
                      id="deploy-outcome"
                      value={scenario}
                      onChange={(e) => setScenario(e.target.value)}
                    >
                      {['confirmed', 'failed', 'unknown'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </DemoScenarios>
                  <button data-tour-id="deploy-token" disabled={w.busy}>
                    Deploy Synthetic Token
                  </button>
                </form>
              ) : (
                <p className="empty">
                  No token in your issuer workspace. The Issuer Admin must
                  prepare the fixture deployment.
                </p>
              )}
            </section>
          )}
          {token && (
            <>
              <div className="stats" data-tour-id="token-state">
                <section className="card balance">
                  <p className="eyebrow">
                    {token.name.toUpperCase()} · {token.symbol}
                  </p>
                  <div className="balance-value">
                    {displayAmount(token.supply)}
                    <small>CONFIRMED FIXTURE SUPPLY</small>
                  </div>
                  <p className="muted">
                    Decimals {token.decimals} · {token.network}
                  </p>
                  <p className="state">{token.status}</p>
                </section>
                <section className="card">
                  <h2>{token.paused ? 'Token Paused' : 'Token Unpaused'}</h2>
                  <p className="intent">
                    {token.address ?? 'No confirmed token address yet'}
                  </p>
                  <p className="muted">
                    Allowlist: {token.allowlist.join(', ') || 'empty'}. Nonce{' '}
                    {token.nonce}. Explorer verification is not applicable in
                    preview.
                  </p>
                  <p className="muted">
                    Alice: {token.balances.alice} · Bob: {token.balances.bob}
                  </p>
                </section>
              </div>
              {token.status === 'active' && (
                <div className="two-col">
                  <section className="card">
                    <h2>
                      {role === 'holder'
                        ? 'Your Holder Transfer'
                        : 'Prepare a Privileged Operation'}
                    </h2>
                    {isStaff ? (
                      <form
                        id="operation-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          prepare();
                        }}
                      >
                        <label htmlFor="kind">Operation</label>
                        <select
                          id="kind"
                          value={kind}
                          onChange={(e) => setKind(e.target.value)}
                        >
                          <option value="registry" disabled={role !== 'admin'}>
                            Allowlist change (admin)
                          </option>
                          <option value="mint">Mint credits</option>
                          <option value="pause" disabled={role !== 'admin'}>
                            Pause / resume (admin)
                          </option>
                        </select>
                        {kind !== 'pause' && (
                          <>
                            <label htmlFor="recipient">Recipient</label>
                            <select
                              id="recipient"
                              value={recipient}
                              onChange={(e) => setRecipient(e.target.value)}
                            >
                              <option value="alice">Alice</option>
                              <option value="bob">Bob</option>
                            </select>
                          </>
                        )}
                        {kind === 'mint' && (
                          <>
                            <AmountField
                              id="amount"
                              label="Mint amount"
                              value={amount}
                              onChange={setAmount}
                              decimals={token.decimals}
                              hint={`Use up to ${token.decimals} decimal places. Supply changes only after the saved mint confirms.`}
                            />
                          </>
                        )}
                        {kind === 'registry' && (
                          <>
                            <label htmlFor="allowed">Membership change</label>
                            <select
                              id="allowed"
                              value={String(allowed)}
                              onChange={(e) =>
                                setAllowed(e.target.value === 'true')
                              }
                            >
                              <option value="true">Allow recipient</option>
                              <option value="false">Remove recipient</option>
                            </select>
                          </>
                        )}
                        {kind === 'pause' && (
                          <>
                            <label htmlFor="paused">Pause action</label>
                            <select
                              id="paused"
                              value={String(paused)}
                              onChange={(e) =>
                                setPaused(e.target.value === 'true')
                              }
                            >
                              <option value="true">Pause token</option>
                              <option value="false">Resume token</option>
                            </select>
                          </>
                        )}
                        <DemoScenarios>
                          <label htmlFor="outcome">
                            Synthetic confirmation outcome
                          </label>
                          <select
                            id="outcome"
                            value={scenario}
                            onChange={(e) => setScenario(e.target.value)}
                          >
                            {['confirmed', 'failed', 'unknown'].map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </DemoScenarios>
                        {inFlight && (
                          <p className="field-hint">
                            Finish or reconcile the saved operation before
                            preparing another. The guide above takes you to its
                            next step.
                          </p>
                        )}
                        {policyBlocked && (
                          <p className="field-hint">
                            {token.paused
                              ? 'Resume the token before preparing a mint.'
                              : 'Confirm this recipient’s allowlist entry before minting.'}{' '}
                            The guide above shows the next role and step.
                          </p>
                        )}
                        <button
                          data-tour-id="prepare-operation"
                          disabled={
                            w.busy ||
                            !!inFlight ||
                            policyBlocked ||
                            (kind === 'mint' &&
                              !!amountError(amount, token.decimals))
                          }
                        >
                          Prepare Operation
                        </button>
                      </form>
                    ) : role === 'holder' ? (
                      <form
                        id="holder-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void w.act(`/preview/tokens/${token.id}/transfer`, {
                            recipient,
                            amount,
                          });
                        }}
                      >
                        <p className="notice">
                          You may spend only your current synthetic holder's
                          balance. Issuer staff cannot spend for Alice.
                        </p>
                        <label htmlFor="recipient">Transfer recipient</label>
                        <select
                          id="recipient"
                          value={recipient}
                          onChange={(e) => setRecipient(e.target.value)}
                        >
                          <option
                            value="alice"
                            disabled={state.actor === 'alice'}
                          >
                            Alice{state.actor === 'alice' ? ' (you)' : ''}
                          </option>
                          <option value="bob" disabled={state.actor === 'bob'}>
                            Bob{state.actor === 'bob' ? ' (you)' : ''}
                          </option>
                          <option value="charlie">
                            Charlie (not allowlisted)
                          </option>
                        </select>
                        <AmountField
                          id="amount"
                          label="Transfer amount"
                          value={amount}
                          onChange={setAmount}
                          decimals={token.decimals}
                          hint={`Only your own balance can be spent. ${token.decimals} decimal places are supported.`}
                        />
                        <button
                          disabled={
                            w.busy ||
                            !!inFlight ||
                            !!amountError(amount, token.decimals) ||
                            token.paused ||
                            !token.allowlist.includes(
                              recipient as 'alice' | 'bob',
                            )
                          }
                        >
                          Simulate Own Holder Transfer
                        </button>
                        {(token.paused ||
                          !token.allowlist.includes(
                            recipient as 'alice' | 'bob',
                          )) && (
                          <p className="field-hint">
                            {token.paused
                              ? 'Transfers are paused. The issuer must confirm a resume operation.'
                              : 'This recipient is not allowlisted. Choose an eligible recipient or ask the issuer to review access.'}
                          </p>
                        )}
                      </form>
                    ) : (
                      <p className="muted">
                        Signers review and approve only their own operation.
                        Viewers cannot mutate token state.
                      </p>
                    )}
                  </section>
                  <section className="card">
                    <h2>Token Operations</h2>
                    {!state.operations.length ? (
                      <p className="empty">
                        No operations yet. Allowlist a recipient before minting.
                      </p>
                    ) : (
                      <div className="entity-list">
                        {state.operations.map((o) => (
                          <button
                            className="entity-row"
                            aria-pressed={o.id === op?.id}
                            key={o.id}
                            data-tour-id={`token-operation-${o.id}`}
                            onClick={() => {
                              setSelected(o.id);

                              focusSection('operation-review');
                            }}
                          >
                            <span>
                              {statusLabel(o.kind)}
                              {o.recipient ? ` → ${o.recipient}` : ''}
                              <small>
                                {o.amount ?? ''} · Nonce {o.nonce}
                              </small>
                            </span>
                            <span className={`state ${o.state}`}>
                              {statusLabel(o.state)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}
              {op && (
                <section className="card" id="operation-review">
                  <p className="eyebrow">EXACT OPERATION REVIEW</p>
                  <h2>
                    {statusLabel(op.kind)} Operation · {statusLabel(op.state)}
                  </h2>
                  <OperationReview operation={op} />
                  <StatusHelp
                    status={op.state}
                    noun={op.kind === 'mint' ? 'Mint' : 'Operation'}
                  />
                  <p className="notice">
                    {op.kind === 'transfer'
                      ? 'Holder-controlled synthetic transfer; no real signature.'
                      : `${op.simulatedApprovals.length}/2 simulated owner approvals. No cryptographic signature or on-chain execution.`}
                  </p>
                  <div className="actions">
                    {role === 'signer' &&
                      ['awaiting_quorum', 'ready'].includes(op.state) && (
                        <button
                          data-tour-id="owner-approve"
                          disabled={
                            w.busy ||
                            op.simulatedApprovals.includes(state.actor)
                          }
                          onClick={() =>
                            void w.act(`/preview/operations/${op.id}/approve`, {
                              digest: op.digest,
                            })
                          }
                        >
                          Simulate Own Owner Approval
                        </button>
                      )}
                    {isStaff && op.state === 'ready' && (
                      <button
                        data-tour-id="submit-operation"
                        disabled={w.busy}
                        onClick={() =>
                          void w.act(`/preview/operations/${op.id}/submit`, {
                            digest: op.digest,
                          })
                        }
                      >
                        Submit Synthetic Operation
                      </button>
                    )}
                  </div>
                  {op.state === 'unknown' && (
                    <p className="notice">
                      Outcome unresolved. Supply and policy have not changed;
                      reconcile this operation before another.
                    </p>
                  )}
                </section>
              )}
            </>
          )}
          {journey && (
            <JourneyGuide journey={journey} busy={w.busy} onNext={nextStep} />
          )}
        </>
      )}
    </Shell>
  );
}
/** Shows the frozen token operation without interpreting approvals as actual Safe signatures. */
function OperationReview({ operation: o }: { operation: Operation }) {
  return (
    <>
      <dl>
        <dt>Token ID</dt>
        <dd className="intent">{o.tokenId}</dd>
        <dt>Admin Safe</dt>
        <dd className="intent">preview:issuer-admin-safe</dd>
        <dt>Network / nonce</dt>
        <dd>Preview network / {o.nonce}</dd>
        <dt>Recipient / amount</dt>
        <dd>
          {o.recipient ?? 'Not set'} / {o.amount ?? 'Not set'}
        </dd>
        <dt>Policy change</dt>
        <dd>
          {o.kind === 'registry'
            ? o.allowed
              ? 'Allow'
              : 'Remove'
            : o.kind === 'pause'
              ? o.paused
                ? 'Pause'
                : 'Resume'
              : 'Not set'}
        </dd>
        <dt>Simulated owners</dt>
        <dd>
          {o.simulatedApprovals.map((a) => actorProfiles[a].label).join(', ') ||
            'None'}
        </dd>
      </dl>
      <TechnicalDetails>
        <p className="intent">Frozen intent {o.digest}</p>
        <p className="intent">
          Operation {o.id} · Safe nonce {o.nonce}
        </p>
      </TechnicalDetails>
    </>
  );
}
