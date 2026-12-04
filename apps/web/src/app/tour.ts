import type { Operation, Snapshot } from '@starter/contracts';
import type { Journey } from '../components/Experience.js';
import {
  handoffTour,
  welcomeTour,
  type DemoTourStage,
} from '../components/DemoTour.js';

/** Form selections are UI context, never authority. Policy and supply come only from the validated snapshot. */
interface FormSelection {
  kind: string;
  recipient: string;
  allowed: boolean;
  paused: boolean;
}

/** Guides deployment, both allowlist entries, mint, holder transfer and owner-approved pause/resume. */
export function issuerTour(
  state: Snapshot | undefined,
  operation: Operation | undefined,
  journey: Journey | undefined,
  role: string,
  form: FormSelection,
): DemoTourStage {
  if (!state || !journey)
    return welcomeTour(
      'TAMS Demo Token Issuer',
      'admin',
      'Deploy demo credits, allow Alice, mint with two owners, allow Bob, transfer as Alice, then pause and resume through independent owner reviews. No real keys, signatures or assets are used.',
    );
  const token = state.tokens[0];
  const active = state.operations.find((item) =>
    ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(item.state),
  );
  if (active && active.id !== operation?.id)
    return {
      id: `${state.actor}:select-active:${active.id}`,
      title: 'Return to the Active Review',
      instruction:
        'Select the highlighted saved record before reviewing its next step.',
      actionTarget: `token-operation-${active.id}`,
      points: [
        {
          target: `token-operation-${active.id}`,
          title: 'Continue the Existing Operation',
          body: 'This record is still active or unresolved. Select it to inspect its exact state; an older confirmed record cannot stand in for this operation.',
        },
      ],
    };
  const id = `${state.actor}:${token?.nonce ?? 'new'}:${operation?.id ?? 'none'}:${operation?.simulatedApprovals.length ?? 0}`;
  if (journey.actor)
    return handoffTour(
      `${id}:handoff:${journey.actor}:${operation?.state}`,
      journey.title,
      journey.description,
    );
  if (!token)
    return {
      id: `${state.actor}:deploy`,
      title: 'Deploy the Demo Credits',
      instruction:
        'Check the name, symbol and precision, then select Deploy Synthetic Token.',
      actionTarget: '#name',
      points: [
        {
          target: 'admin-safe',
          title: 'The Admin Safe Is a Prerequisite',
          body: 'The fixture has a preconfigured same-chain 2-of-3 admin Safe. Token deployment does not create a live Safe or grant staff owner authority.',
        },
        {
          target: '#decimals',
          title: 'Choose the Token Precision',
          body: 'Six decimals means one million base units per credit. The same precision is used for mint and holder-transfer amounts.',
        },
        {
          target: 'deploy-token',
          title: 'Request a Synthetic Deployment',
          body: 'The saved deployment must become active before a token address, supply or policy result can be assumed.',
        },
      ],
    };
  if (token.status !== 'active')
    return {
      id: `${state.actor}:deployment:${token.status}`,
      title: journey.title,
      instruction: journey.description,
      actionTarget: 'journey-next',
      waiting: true,
      points: [
        {
          target: 'token-state',
          title: 'Wait for Saved Activation',
          body: 'An accepted deployment is not an active token. Refresh this record; the guide never starts a replacement deployment.',
        },
      ],
    };
  if (operation && ['awaiting_quorum', 'ready'].includes(operation.state)) {
    const approving = role === 'signer';
    return {
      id: `${id}:${approving ? 'approve' : 'submit'}:${operation.state}`,
      title: approving
        ? 'Review as an Independent Owner'
        : 'Submit the Approved Operation',
      instruction: approving
        ? 'Review this exact token, Safe, action, recipient, amount and nonce, then simulate your own owner approval.'
        : 'Check the two saved owner approvals and choose Submit Synthetic Operation.',
      actionTarget: approving ? 'owner-approve' : 'submit-operation',
      points: [
        {
          target: '#operation-review',
          title: 'The Exact Intent Stays Frozen',
          body: 'Allowlist, mint and pause/resume are distinct intents. An approval applies only to this action, token, nonce and owner set.',
        },
        {
          target: approving ? 'owner-approve' : 'submit-operation',
          title: approving
            ? 'Each Owner Counts Once'
            : 'Quorum Is Not Confirmation',
          body: approving
            ? 'The guide hands off to another owner afterward. Staff permission and repeated approvals from one owner cannot replace independent reviews.'
            : 'Submission starts outcome tracking. Supply and policy change only after matching saved confirmation; the tour never submits for you.',
        },
      ],
    };
  }
  if (operation && ['pending', 'unknown'].includes(operation.state))
    return {
      id: `${id}:outcome:${operation.state}`,
      title: journey.title,
      instruction: journey.description,
      actionTarget: 'journey-next',
      waiting: true,
      points: [
        {
          target: '#operation-review',
          title: 'Follow the Saved Operation',
          body: 'Pending or unknown remains unresolved. Refresh the existing record instead of repeating a mint, transfer or policy change.',
        },
      ],
    };
  if (journey.steps.every((step) => step.complete))
    return {
      id: `${state.actor}:complete:${token.nonce}`,
      title: 'Your Full Issuer Journey Is Complete',
      instruction:
        'Inspect supply, balances, allowlist and the resumed policy. Sign out when finished.',
      actionTarget: 'sign-out',
      complete: true,
      points: [
        {
          target: 'token-state',
          title: 'Review the Saved Token Result',
          body: 'You have confirmed synthetic deployment, allowlisting, minting, Alice’s holder transfer and both pause and resume. The final policy is unpaused.',
        },
        {
          target: '#operation-review',
          title: 'Keep the Operation History',
          body: 'Each policy or supply change has its own saved intent and outcome. Old approvals never authorize the next action.',
        },
        {
          target: 'sign-out',
          title: 'Keep Staff, Owners and Holders Separate',
          body: 'Finish the guide and sign out when done. Real provider login, staff authority, independent signatures and on-chain supply remain separate live acceptance gates.',
        },
      ],
    };
  if (journey.target === 'holder-form')
    return {
      id: `${id}:holder`,
      title: 'Transfer as Alice',
      instruction:
        'Choose the eligible recipient Bob, check an exact amount within Alice’s balance, then simulate your own holder transfer.',
      actionTarget: '#holder-form #recipient',
      points: [
        {
          target: 'token-state',
          title: 'These Credits Belong to the Holder',
          body: 'Alice’s confirmed mint balance is hers to spend. Issuer staff cannot authorize a transfer from Alice’s balance.',
        },
        {
          target: '#holder-form #recipient',
          title: 'Choose an Eligible Recipient',
          body: 'Bob must have a confirmed allowlist entry. Charlie remains an example of a restricted recipient; a pause also blocks transfers.',
        },
        {
          target: '#holder-form #amount',
          title: 'Use the Holder’s Exact Amount',
          body: 'Only this holder’s balance can be spent. The guide never rounds, transfers or bypasses a restriction.',
        },
      ],
    };
  const expected =
    journey.target === 'allow-alice'
      ? { kind: 'registry', recipient: 'alice', allowed: true }
      : journey.target === 'allow-bob'
        ? { kind: 'registry', recipient: 'bob', allowed: true }
        : journey.target === 'mint'
          ? { kind: 'mint', recipient: 'alice' }
          : journey.target === 'pause'
            ? { kind: 'pause', paused: true }
            : journey.target === 'resume'
              ? { kind: 'pause', paused: false }
              : undefined;
  if (expected) {
    const configured = Object.entries(expected).every(
      ([key, value]) => form[key as keyof FormSelection] === value,
    );
    const settings =
      expected.kind === 'registry'
        ? `Choose Allowlist change, ${expected.recipient === 'alice' ? 'Alice' : 'Bob'}, and Allow recipient.`
        : expected.kind === 'mint'
          ? 'Choose Mint credits and Alice, then review an exact amount.'
          : `Choose Pause / resume and ${expected.paused ? 'Pause token' : 'Resume token'}.`;
    if (!configured)
      return {
        id: `${id}:configure:${journey.target}`,
        title: journey.title,
        instruction: `Use ${journey.action} below to fill the next form. It does not prepare or submit an operation.`,
        actionTarget: 'journey-next',
        points: [
          {
            target: '#journey-title',
            title: 'Prepare the Next Kind of Operation',
            body: journey.description,
          },
          {
            target: 'journey-next',
            title: 'Fill the Form Deliberately',
            body: 'This continuation only selects form defaults. Review those fields, then prepare the saved operation yourself.',
          },
        ],
      };
    return {
      id: `${id}:prepare:${journey.target}`,
      title: journey.title,
      instruction: `${settings} Then choose Prepare Operation.`,
      actionTarget: '#operation-form #kind',
      points: [
        {
          target: '#operation-form #kind',
          title: 'Check the Selected Action',
          body: settings,
        },
        {
          target: '#operation-form',
          title: 'Review the Policy or Supply Change',
          body:
            expected.kind === 'registry'
              ? 'Allowlisting changes eligibility; it creates no supply. Two independent owners must approve the exact change.'
              : expected.kind === 'mint'
                ? 'Alice must already be allowed and the token unpaused. Supply increases only after the independently approved mint confirms.'
                : 'A confirmed pause blocks minting and holder transfers. Resuming is a new operation requiring its own two owner approvals.',
        },
        {
          target: 'prepare-operation',
          title: 'Save an Intent for Owner Review',
          body: 'Preparing does not change supply or policy. The tour continues with independent owners only after the saved review exists.',
        },
      ],
    };
  }
  return {
    id: `${id}:recovery:${journey.target}`,
    title: journey.title,
    instruction: journey.description,
    actionTarget: 'journey-next',
    waiting: true,
    points: [
      {
        target: '#journey',
        title: 'Inspect Before Starting Another Operation',
        body: 'A failed or stale review does not authorize another action. Follow the saved state and deliberately create a new review only when appropriate.',
      },
    ],
  };
}
