import type { FormEvent } from 'react';
import { useNotifications } from '../components/Notifications.js';
import type {
  BuildBlocked,
  RegistryWire,
  WorkforceSnapshot,
} from './client.js';

/** Plain-language label for an operation kind; `set_policy` is the access-registry attachment. */
export function operationTitle(kind: string) {
  if (kind === 'set_policy') return 'Attach Access Registry';
  return kind.replaceAll('_', ' ').replace(/\b\w/g, (s) => s.toUpperCase());
}

function describeBlocker(blocker: NonNullable<RegistryWire['waitingOn']>) {
  return blocker.operationId
    ? `${operationTitle(blocker.kind ?? 'operation')} operation ${blocker.operationId} (Safe nonce ${blocker.safeNonce}) still needs signatures or execution, or cancellation.`
    : `Treasury transfer ${blocker.transferId} from vault ${blocker.vaultId ?? 'unknown'} (Safe nonce ${blocker.safeNonce}) still needs execution or cancellation.`;
}

/** Read-only access-registry attachment status. Mint is offered only after XKOVA confirms the attachment. */
export function RegistryStatus({ registry }: { registry: RegistryWire }) {
  if (registry.state === 'not_configured') return null;
  const label: Record<RegistryWire['state'], string> = {
    not_configured: 'No Access Registry',
    pending_build: 'Attachment Not Built Yet',
    waiting: 'Attachment Waiting',
    awaiting_signature: 'Attachment Needs Signatures',
    executing: 'Attachment Executing',
    attached: 'Access Registry Attached',
    unattached: 'Access Registry Not Attached',
  };
  return (
    <div
      className="registry-status"
      data-registry-state={registry.state}
      role="status"
    >
      <h3>{label[registry.state]}</h3>
      <p>
        {registry.accessControl === 'denylist' ? 'Denylist' : 'Allowlist'}{' '}
        registry {registry.address ?? 'address pending'}.
        {registry.message ? ` ${registry.message}` : ''}
      </p>
      {registry.waitingOn && (
        <p>Waits on: {describeBlocker(registry.waitingOn)}</p>
      )}
    </div>
  );
}

/** Persistent refusal details for `tokenization_safe_nonce_blocked`. Dismissing it never retries anything. */
export function BuildBlockedPanel({
  blocked,
  onDismiss,
}: {
  blocked: BuildBlocked;
  onDismiss: () => void;
}) {
  return (
    <div className="build-blocked" role="alert" data-tour-id="build-blocked">
      <h3>Token Operation Blocked</h3>
      <p>
        XKOVA refused to build this operation because a lower nonce on the same
        Control Safe cannot run yet. Nothing was reserved, and this page will
        not retry it. Resolve the entries below, refresh existing state, then
        prepare the operation again.
      </p>
      <ul>
        {blocked.operations.map((op) => (
          <li key={op.operationId}>
            {operationTitle(op.kind ?? 'operation')} operation {op.operationId}{' '}
            at Safe nonce {op.safeNonce}: sign it in nonce order, or cancel it.
            {op.kind === 'set_policy'
              ? ' Sign this attachment when it can run; a cancelled attachment is not built again.'
              : ''}
          </li>
        ))}
        {blocked.transfers.map((t) => (
          <li key={t.transferId}>
            Treasury transfer {t.transferId}
            {t.vaultId ? ` from vault ${t.vaultId}` : ''} at Safe nonce{' '}
            {t.safeNonce}: execute it, or cancel it.
          </li>
        ))}
        {blocked.unreservedSafeNonces.length > 0 && (
          <li>
            Safe nonce {blocked.unreservedSafeNonces.join(', ')} is held by no
            operation. Nothing above the lowest listed nonce can execute: cancel
            each blocking operation above it before building again.
          </li>
        )}
        {blocked.truncated && (
          <li>
            XKOVA shortened this list. Review the Control Safe's pending entries
            in the XKOVA Console.
          </li>
        )}
      </ul>
      <button className="quiet" onClick={onDismiss}>
        Dismiss Blocked Details
      </button>
    </div>
  );
}

interface ProductWorkspaceProps {
  treasury: boolean;
  snapshot?: WorkforceSnapshot;
  busy: boolean;
  selected: string;
  asset: string;
  amount: string;
  to: string;
  memo: string;
  tokenAction: string;
  onSelectionChange: (value: string) => void;
  onAssetChange: (value: string) => void;
  onAmountChange: (value: string) => void;
  onToChange: (value: string) => void;
  onMemoChange: (value: string) => void;
  onTokenActionChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onRefresh: () => void;
  onDetails: (value: unknown) => void;
  onReview: (resourceId: string, tokenId?: string) => void;
  onExecute: (resourceId: string) => void;
  buildBlocked?: BuildBlocked | null;
  onDismissBlocked?: () => void;
}
/** Controlled resource workspace. It accepts safe projections and explicit actions, never SDK credentials. */
export function ProductWorkspace(props: ProductWorkspaceProps) {
  const {
    treasury,
    snapshot,
    busy,
    selected,
    asset,
    amount,
    to,
    memo,
    tokenAction,
    onSelectionChange,
    onAssetChange,
    onAmountChange,
    onToChange,
    onMemoChange,
    onTokenActionChange,
    onSubmit,
    onRefresh,
    onDetails,
    onReview,
    onExecute,
    buildBlocked,
    onDismissBlocked,
  } = props;
  const notices = useNotifications();
  const wallets =
    snapshot?.workspace.kind === 'treasury' ? snapshot.workspace.wallets : [];
  const tokens =
    snapshot?.workspace.kind === 'issuer' ? snapshot.workspace.tokens : [];
  const vault = wallets.find((v) => v.id === selected) ?? wallets[0],
    token = tokens.find((v) => v.id === selected) ?? tokens[0];
  const currentAsset =
    vault?.assets.find((v) => v.id === asset) ?? vault?.assets[0];
  const selectionId = treasury ? vault?.id : token?.id;
  const mintUnavailable =
    !treasury && tokenAction === 'mint' && !!token && !token.mintAvailable;
  return (
    <section
      className="card"
      id="workspace"
      data-tour-id="workspace"
      tabIndex={-1}
    >
      <h2>
        {treasury
          ? 'Granted Vaults and Proposals'
          : 'Granted Tokens and Operations'}
      </h2>
      <div className="actions">
        <button
          className="secondary"
          data-tour-id="workforce-refresh"
          disabled={busy}
          onClick={onRefresh}
        >
          Refresh Existing State
        </button>
        <button
          className="quiet"
          disabled={busy || !snapshot}
          onClick={() => onDetails(snapshot)}
        >
          View Workspace Details
        </button>
      </div>
      {buildBlocked && onDismissBlocked && (
        <BuildBlockedPanel
          blocked={buildBlocked}
          onDismiss={onDismissBlocked}
        />
      )}
      {selectionId ? (
        <>
          <label>
            Resource
            <select
              value={selectionId}
              onChange={(e) => onSelectionChange(e.target.value)}
            >
              {wallets.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.chainRef}
                </option>
              ))}
              {tokens.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.symbol}) · {v.chainRef}
                </option>
              ))}
            </select>
          </label>
          {treasury && vault ? (
            <>
              <p>
                Safe {vault.address} · {vault.threshold} owner signatures
                required · {vault.state}
              </p>
              <ul>
                {vault.balances.map((b) => (
                  <li key={b.assetId}>
                    {b.formatted} {b.symbol}
                    {!b.available ? ' · balance unavailable' : ''}
                  </li>
                ))}
              </ul>
              <div className="workforce-records">
                {vault.proposals.map((p) => (
                  <article
                    key={p.id}
                    data-resource-id={p.id}
                    data-resource-kind="treasury-transfer"
                  >
                    <h3>
                      {p.kind === 'transfer'
                        ? p.state === 'confirmed'
                          ? 'Confirmed Transfer'
                          : 'Saved Transfer Proposal'
                        : p.kind === 'add_signer'
                          ? 'Add Owner Proposal'
                          : p.kind === 'remove_signer'
                            ? 'Remove Owner Proposal'
                            : 'Threshold Change Proposal'}
                    </h3>
                    <p>
                      {p.kind === 'transfer'
                        ? `${p.amount ?? 'Unavailable amount'} base units to ${p.to}`
                        : 'Safe configuration change. Review the exact Safe transaction before signing.'}
                    </p>
                    <p>
                      {p.signatures} / {p.threshold} signatures · {p.state}
                    </p>
                    <div className="actions">
                      <button
                        disabled={
                          busy ||
                          ![
                            'drafted',
                            'partially_signed',
                            'ready_to_execute',
                          ].includes(p.state)
                        }
                        onClick={() => onReview(p.id)}
                      >
                        Review for Signing
                      </button>
                      <button
                        className="secondary"
                        disabled={
                          busy ||
                          !p.thresholdMet ||
                          p.state !== 'ready_to_execute'
                        }
                        onClick={() => onExecute(p.id)}
                      >
                        Review Submission
                      </button>
                      <button className="quiet" onClick={() => onDetails(p)}>
                        View Details
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            token && (
              <>
                <p>
                  {token.symbol} · {token.status} ·{' '}
                  {token.address ?? 'Deployment pending'}
                </p>
                <RegistryStatus registry={token.registry} />
                <div className="workforce-records">
                  {token.operations.map((op) => (
                    <article
                      key={op.id}
                      data-resource-id={op.id}
                      data-resource-kind="token-operation"
                    >
                      <h3>{operationTitle(op.kind)}</h3>
                      <p>
                        {op.signatures} / {op.threshold} signatures ·{' '}
                        {op.status}
                      </p>
                      <div className="actions">
                        <button
                          disabled={busy || op.status !== 'pending_sign'}
                          onClick={() => onReview(op.id, token.id)}
                        >
                          Review for Signing
                        </button>
                        <button className="quiet" onClick={() => onDetails(op)}>
                          View Details
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )
          )}
          <form
            onSubmit={onSubmit}
            onInvalid={() =>
              notices.notify({
                kind: 'error',
                title: 'Check Required Fields',
                message:
                  'Complete the highlighted field before preparing this exact request.',
                key: 'workforce-form-validation',
              })
            }
          >
            <h3>
              {treasury
                ? 'Prepare a Transfer Proposal'
                : 'Prepare a Token Operation'}
            </h3>
            {!treasury && (
              <label>
                Operation
                <select
                  value={tokenAction}
                  onChange={(e) => onTokenActionChange(e.target.value)}
                >
                  <option
                    value="mint"
                    disabled={!!token && !token.mintAvailable}
                  >
                    Mint
                  </option>
                  <option value="allow">Allow Address</option>
                  <option value="remove">Remove Address</option>
                  <option value="pause">Pause</option>
                  <option value="unpause">Unpause</option>
                </select>
              </label>
            )}
            {treasury && (
              <label>
                Stable Asset
                <select
                  value={currentAsset?.id ?? ''}
                  onChange={(e) => onAssetChange(e.target.value)}
                >
                  {vault?.assets.map((v) => (
                    <option value={v.id} key={v.id}>
                      {v.symbol} · {v.decimals} decimals
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(treasury ||
              ['mint', 'allow', 'remove'].includes(tokenAction)) && (
              <label>
                Destination Address
                <input
                  value={to}
                  onChange={(e) => onToChange(e.target.value)}
                  autoComplete="off"
                  required
                  pattern="0x[0-9a-fA-F]{40}"
                />
              </label>
            )}
            {(treasury || tokenAction === 'mint') && (
              <label>
                Amount
                <input
                  aria-label="Amount"
                  aria-describedby="workforce-precision"
                  value={amount}
                  onChange={(e) => onAmountChange(e.target.value)}
                  inputMode="decimal"
                  required
                  maxLength={116}
                />
                <small id="workforce-precision">
                  Converted exactly using the resource's verified precision; no
                  rounding.
                </small>
              </label>
            )}
            {treasury && (
              <label>
                Memo
                <input
                  value={memo}
                  onChange={(e) => onMemoChange(e.target.value)}
                  maxLength={200}
                />
              </label>
            )}
            {mintUnavailable && (
              <p className="field-note" id="mint-unavailable">
                Mint is unavailable until XKOVA confirms the access-registry
                attachment. {token?.registry.message}
              </p>
            )}
            <button
              disabled={
                busy ||
                !selectionId ||
                (treasury && !currentAsset) ||
                mintUnavailable
              }
              aria-describedby={
                mintUnavailable ? 'mint-unavailable' : undefined
              }
            >
              Prepare Exact Request
            </button>
          </form>
        </>
      ) : (
        <p>
          {snapshot
            ? 'No resources are granted yet. Ask the Console administrator to finish explicit resource setup and admission.'
            : 'Loading the current staff resources. Use Refresh Existing State if the read does not complete.'}
        </p>
      )}
    </section>
  );
}
