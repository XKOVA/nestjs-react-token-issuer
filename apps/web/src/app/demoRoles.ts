import type { DemoRole } from '../components/Experience.js';
/** Labels only for the server-isolated preview selector; never a source of live authority. */
export const demoRoles: DemoRole[] = [
  {
    id: 'admin',
    label: 'Issuer Admin',
    detail: 'Deploy demo credits and prepare policy changes.',
    recommended: true,
    extra: false,
  },
  {
    id: 'owner1',
    label: 'Owner One',
    detail: 'Review and add the first simulated approval.',
    recommended: false,
    extra: false,
  },
  {
    id: 'owner2',
    label: 'Owner Two',
    detail: 'Independently review and add the second approval.',
    recommended: false,
    extra: false,
  },
  {
    id: 'alice',
    label: 'Alice',
    detail: 'Spend only your own holder balance.',
    recommended: false,
    extra: false,
  },
  {
    id: 'operator',
    label: 'Token Operator',
    detail: 'Prepare mint operations without policy administration.',
    recommended: false,
    extra: true,
  },
  {
    id: 'owner3',
    label: 'Owner Three',
    detail: 'Try the alternate third owner.',
    recommended: false,
    extra: true,
  },
  {
    id: 'bob',
    label: 'Bob',
    detail: 'Inspect the recipient holder balance.',
    recommended: false,
    extra: true,
  },
  {
    id: 'viewer',
    label: 'Viewer',
    detail: 'Read token state without admin permissions.',
    recommended: false,
    extra: true,
  },
  {
    id: 'outsider',
    label: 'Other issuer viewer',
    detail: 'Verify that other issuer records stay isolated.',
    recommended: false,
    extra: true,
  },
];
