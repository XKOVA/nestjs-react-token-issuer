import type { Operation, Snapshot } from '@starter/contracts';
import type { Journey } from '../components/Experience.js';

/** Guides one issuer/owner/holder at a time from confirmed fixture records, never from button clicks alone. */
export function issuerJourney(
  state: Snapshot,
  operation: Operation | undefined,
  role: string,
): Journey {
  const token = state.tokens[0],
    ops = state.operations,
    op =
      state.operations.find((item) =>
        ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(item.state),
      ) ?? operation;
  const minted = ops.some((o) => o.kind === 'mint' && o.state === 'confirmed'),
    transferred = ops.some(
      (o) => o.kind === 'transfer' && o.state === 'confirmed',
    ),
    paused = ops.some(
      (o) => o.kind === 'pause' && o.paused && o.state === 'confirmed',
    ),
    resumed = ops.some(
      (o) => o.kind === 'pause' && !o.paused && o.state === 'confirmed',
    );
  const steps = [
    { label: 'Deploy Credits', complete: token?.status === 'active' },
    { label: 'Allow Alice', complete: !!token?.allowlist.includes('alice') },
    { label: 'Mint Credits', complete: minted },
    { label: 'Holder Transfer', complete: transferred },
    { label: 'Pause & Resume', complete: paused && resumed },
  ];
  const base = { steps },
    admin = role === 'admin',
    staff = ['admin', 'operator'].includes(role);
  if (!token)
    return admin
      ? {
          ...base,
          title: 'Deploy Your First Demo Token',
          description:
            'A demo admin Safe is already selected. Keep the example name and precision, or customize them before deploying.',
          action: 'Go to Deployment Form',
          target: 'deploy-form',
        }
      : {
          ...base,
          title: 'The Issuer Starts with a Deployment',
          description:
            'Owners approve later admin operations, while holders control only their own balances.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  if (token.status !== 'active')
    return {
      ...base,
      title:
        token.status === 'pending_deploy'
          ? 'Waiting for Token Activation'
          : 'Deployment Is Not Confirmed',
      description:
        'An accepted deployment is not an active token. Follow the existing record; no address or supply should be assumed.',
      action: 'Refresh Deployment',
      target: 'refresh',
    };
  if (
    op &&
    ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(op.state)
  ) {
    if (['pending', 'unknown'].includes(op.state))
      return {
        ...base,
        title:
          op.state === 'unknown'
            ? 'This Operation Is Unresolved'
            : 'Waiting for the Saved Operation',
        description:
          'Supply and policy change only after confirmation. Refresh this operation before starting another.',
        action: 'Refresh Saved Status',
        target: 'refresh',
      };
    if (op.state === 'ready')
      return (op.kind === 'mint' ? staff : admin)
        ? {
            ...base,
            title: 'Two Owners Approved: Submit the Operation',
            description:
              'Check the exact operation below. Submission starts confirmation; it does not immediately change supply or policy.',
            action: 'Review Submission',
            target: 'operation-review',
          }
        : {
            ...base,
            title: 'Return to the Issuer to Submit',
            description:
              'The independent approvals are saved. The issuer must submit this exact operation next.',
            action: 'Continue as Issuer Admin',
            actor: 'admin',
          };
    if (role === 'signer' && !op.simulatedApprovals.includes(state.actor))
      return {
        ...base,
        title: 'Your Independent Owner Review Is Next',
        description:
          'Check the token, Safe, action and amount. Each owner may approve the same immutable operation only once.',
        action: 'Review Your Operation',
        target: 'operation-review',
      };
    const remaining = state.owners.find(
      (owner) => !op.simulatedApprovals.includes(owner),
    );
    return {
      ...base,
      title: op.simulatedApprovals.length
        ? 'A Second Owner Must Review'
        : 'Ask an Owner to Review',
      description:
        'Staff permission cannot replace an owner signature. Continue as a different fixture owner to simulate independent review.',
      action: `Continue as ${remaining === 'owner1' ? 'Owner One' : remaining === 'owner2' ? 'Owner Two' : 'Owner Three'}`,
      actor: remaining,
    };
  }
  if (op && ['failed', 'stale'].includes(op.state) && staff)
    return {
      ...base,
      title:
        op.state === 'stale'
          ? 'This Review Needs to Be Replaced'
          : 'This Operation Did Not Complete',
      description:
        'Inspect the saved outcome. Deliberately start a new operation when ready; previous approvals never authorize it.',
      action: 'Start a New Operation',
      target: 'new-operation',
    };
  if (token.paused)
    return admin
      ? {
          ...base,
          title: 'Resume Before Minting or Transferring',
          description:
            'The token is paused. Prepare a resume operation and collect two owner approvals before continuing the walkthrough.',
          action: 'Prepare Resume',
          target: 'resume',
        }
      : {
          ...base,
          title: 'The Issuer Must Resume This Token',
          description:
            'A confirmed pause prevents minting and holder transfers. Staff permission cannot skip the owner-approved resume.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  if (!token.allowlist.includes('alice'))
    return admin
      ? {
          ...base,
          title: 'Allow Alice Before Minting',
          description:
            'An allowlist names who may receive and transfer credits. Prepare the change, collect two approvals, then submit it.',
          action: 'Prepare Alice’s Allowlist Change',
          target: 'allow-alice',
        }
      : {
          ...base,
          title: 'Alice Needs Confirmed Allowlist Access',
          description:
            'The issuer must allow the recipient before minting can succeed.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  if (!minted)
    return staff
      ? {
          ...base,
          title: 'Mint Credits to Alice',
          description:
            'Alice is allowed. Prepare an exact amount; two owners must approve before the issuer submits the mint.',
          action: 'Prepare a Mint',
          target: 'mint',
        }
      : {
          ...base,
          title: 'The Issuer Can Now Prepare a Mint',
          description:
            'Confirmed allowlist access permits the next step, but it does not itself create supply.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  if (!token.allowlist.includes('bob'))
    return admin
      ? {
          ...base,
          title: 'Allow Bob to Receive a Holder Transfer',
          description:
            'Minted credits belong to Alice. Allow Bob first so Alice can transfer to an eligible recipient.',
          action: 'Prepare Bob’s Allowlist Change',
          target: 'allow-bob',
        }
      : {
          ...base,
          title: 'Bob Needs Recipient Access',
          description:
            'The issuer must confirm Bob’s allowlist entry before Alice can send him credits.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  if (!transferred)
    return role === 'holder' && state.actor === 'alice'
      ? {
          ...base,
          title: 'Transfer as Alice, Not as Issuer Staff',
          description:
            'Alice controls her own fixture balance. Bob is eligible; Charlie remains an example of a restricted recipient.',
          action: 'Review Your Holder Transfer',
          target: 'holder-form',
        }
      : {
          ...base,
          title: 'Continue as Alice to Transfer Her Credits',
          description:
            'Issuer staff cannot spend Alice’s balance. Switch to Alice to try the holder-controlled path.',
          action: 'Continue as Alice',
          actor: 'alice',
        };
  if (!(paused && resumed))
    return admin
      ? {
          ...base,
          title: token.paused
            ? 'Resume to Restore Eligible Transfers'
            : 'Try Pausing the Token',
          description:
            'A confirmed pause stops holder transfers. Collect two owner approvals for pause or resume, then observe the policy state.',
          action: token.paused ? 'Prepare Resume' : 'Prepare Pause',
          target: token.paused ? 'resume' : 'pause',
        }
      : {
          ...base,
          title: 'Explore Pause and Resume as Issuer',
          description:
            'Holder transfer worked. The issuer can now demonstrate the separate Safe-authorized policy controls.',
          action: 'Continue as Issuer Admin',
          actor: 'admin',
        };
  return {
    ...base,
    title: 'Your Issuer Walkthrough Is Complete',
    description:
      'You explored deployment, allowlisting, minting, holder authority and pause/resume using synthetic records.',
    action: staff ? 'Prepare Another Operation' : 'Refresh Token State',
    target: staff ? 'new-operation' : 'refresh',
  };
}
