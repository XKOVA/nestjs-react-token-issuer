import type { HolderTransfer } from '@starter/contracts';
import type { DemoTourStage } from '../components/DemoTour.js';

/** Pure explanation of validated safe state. No credentials, signing callbacks or mutation handlers enter the tour. */
export function holderTour(
  signedIn: boolean,
  walletReady: boolean,
  work?: Pick<HolderTransfer, 'reference' | 'phase' | 'outcome'> | null,
): DemoTourStage {
  const complete = work?.outcome === 'confirmed';
  return {
    id: `holder:${signedIn}:${walletReady}:${work?.reference ?? 'none'}:${work?.phase ?? 'none'}`,
    title: complete
      ? 'Inspect the Confirmed Transfer'
      : !signedIn
        ? 'Sign In as the Actual Holder'
        : !walletReady
          ? 'Prepare the Canonical Member Wallet'
          : !work || work.outcome !== 'unresolved'
            ? 'Review a Holder-Owned Transfer'
            : work.phase === 'ready'
              ? 'Sign the Exact Forward Request'
              : 'Continue the Saved Transfer',
    instruction: complete
      ? 'Inspect the API-confirmed operation and transaction reference. The tour did not authorize or settle it.'
      : !signedIn
        ? 'Use the real provider sign-in control. Workforce login does not control a holder balance.'
        : 'Pause the guide, inspect the exact saved review and use the real continuation control. A connection or accepted request does not prove settlement.',
    actionTarget: !signedIn
      ? 'holder-login'
      : complete
        ? 'holder-details'
        : 'holder-continue',
    complete,
    points: [
      {
        target: 'holder-workspace',
        title: 'Distinct Holder Authority',
        body: 'The backend derives the member and canonical wallet from the verified application session. It uses a separate tenant relay principal for this selected token only.',
      },
      {
        target: work ? 'holder-review' : 'holder-workspace',
        title: 'One Exact Saved Operation',
        body: 'The sender, recipient, amount, token, chain, forwarder, nonce and deadline remain frozen. Unknown responses require reading the same operation.',
      },
    ],
  };
}
