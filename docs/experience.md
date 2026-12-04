# Preview Walkthrough

The preview is a synthetic journey that needs no credentials. The guide reads validated server data. A completed step is preview progress only; it is not real sign-in, authorization, owner signing or settlement. Real provider checks are described in [optional live testing](optional-live-testing.md).

## Contents

- [Follow the Guide](#follow-the-guide)
- [Explore on Your Own](#explore-on-your-own)
- [Maintain the Experience](#maintain-the-experience)
- [Run Browser Tests Alongside a Preview](#run-browser-tests-alongside-a-preview)
- [Presentation Conventions](#presentation-conventions)
- [Workspace Flow and Sidebar](#workspace-flow-and-sidebar)
- [Notifications and Information Dialogs](#notifications-and-information-dialogs)
- [Guided Tour](#guided-tour)

## Follow the Guide

1. Choose **Explore as Issuer Admin**. Follow **Go to Deployment Form**; the precision help explains that six decimals means one million base units per credit. Deploy with the selected synthetic admin Safe.
2. Follow **Prepare Alice's Allowlist Change**. Prepare the operation, switch to Owner One and Owner Two for separate simulated approvals, then return to Issuer Admin to submit.
3. Follow **Prepare a Mint** and repeat the owner review and submission. Supply changes only after synthetic confirmation.
4. Allow Bob with the same owner sequence. Continue as Alice to review a transfer from Alice's own balance; issuer staff cannot spend it.
5. Try pause and resume, each with two owner approvals. While the token is paused, the guide points the issuer to resume before minting or transferring. Pending or unknown operations point to refreshing the saved record.

## Explore on Your Own

**Switch Demo Role** changes the fixture session on the server without clearing saved records. It exists only in the preview and is not a real role switch or sign-in. The current role is disabled in the picker. Escape or Close dismisses the dialog, restores focus and sends no request. A failed change stays visible in the picker and asks you to refresh the session.

More roles are under **More Demo Roles**. **Try Other Outcomes** shows failed or unknown deployments and privileged operations. Charlie stays a restricted recipient. The guide focuses or fills in a form; preparing and submitting still need your click.

Amounts stay decimal text and are never rounded through floating point. Inline guidance explains invalid or excess precision; the server still checks the amount, authority, balance and policy. Key review fields stay visible, and opaque IDs and digests are under **Technical Details**.

Pending means saved and waiting for an outcome. Unknown means unresolved, neither failed nor successful. Refresh the operation before repeating a change. A failed confirmation dialog keeps its message in the dialog and points you to refresh the record. Inputs stay editable. State is held in memory and resets when the API restarts.

## Maintain the Experience

`apps/web/src/app/journey.ts` derives guidance from token policy and saved operations, putting unresolved work first. `App.tsx` owns form defaults, the review, recipient and pause hints and role-specific controls. Starting a new operation clears the client retry identity; focusing a form keeps it.

| File                                     | Purpose                                                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/app/demoRoles.ts`          | Purpose and order of the fixture role cards; grants nothing                                                                            |
| `apps/web/src/components/Experience.tsx` | Progress strip, the continue card below the work and review, role picker, amount field, status help, confirmations and support details |
| `apps/web/src/components/amount.ts`      | Display and input guidance without precision loss; server rules decide                                                                 |
| `apps/web/src/experience.css`            | Responsive guide and dialog styles and visible focus                                                                                   |
| `tests/e2e/experience.spec.ts`           | Interaction regressions for T15; `preview.spec.ts` keeps the main product and permission journey                                       |

Native dialogs keep keyboard focus inside, and Escape or Back changes nothing. Next-step links focus their destination and respect reduced-motion settings. This folder owns its components and styles.

Keep guidance based on server state. A guide button may focus or fill in a form, change the preview identity, or request a read-only refresh or receipt. It must never prepare, approve, sign or submit a financial action by itself. Keep fixture controls out of any real sign-in path.

## Run Browser Tests Alongside a Preview

```sh
npm run build
E2E_PORT=4446 npm run test:e2e
```

The default test port is 3446. The override starts a separate HTTPS server with fresh fixture state, so a running preview can stay on 3446. An occupied test port fails the run; no other app is stopped or reused. Tests use bundled headless Chromium and need no accounts or keys.

Covered: guided deployment focus and precision help; the handoff from staff to owners without staff controls; a failed deployment that keeps inputs and support IDs; deployment, confirmed allowlist, two-owner mint, supply confirmation, confirmed pause and a resume-form guide that changes nothing; viewer permissions, logout, narrow layout and blocked external requests.

Not yet covered: the full guided holder transfer and confirmed resume in the browser.

Desktop and 390px checks, keyboard tests and axe supplement visual review. They do not cover every browser, assistive technology, wallet prompt, device or real provider. See [testing](testing.md).

## Presentation Conventions

Headings, buttons, dialog titles, disclosure controls, walkthrough steps and browser tab titles use Title Case. Short words such as "a", "the", "as", "of" and "to" stay lower case inside a title, and acronyms such as XKOVA, SPS, TAMS and API are kept. Descriptions use sentence case. User-entered names, amounts, addresses and IDs keep their own casing.

`apps/web/src/style.css` defines a full palette per button variant with `--button-bg`, `--button-hover-bg`, `--button-active-bg`, `--button-color` and `--button-border`. Primary, secondary, quiet, saved-record, activity, role-card and destructive-confirmation buttons keep readable text in every state. `experience.css` owns role-card palettes, status feedback and the focus ring. Disabled controls use a neutral surface and a not-allowed cursor; hover and pressed styles apply only to enabled buttons. Destructive confirmations are red, unresolved and review states amber, and confirmed states green, always with text and symbols.

`tests/e2e/presentation.spec.ts` and `support/presentation.ts` measure rendered text contrast (at least 4.5:1), field border contrast (3:1), distinct hover and pressed states, stable disabled styles, visible keyboard outlines (3:1), reduced motion and narrow dialog layout.

## Workspace Flow and Sidebar

Progress sits above the workspace with no button. The single **Continue the Demo** card follows the forms, saved records and review, before the footer, and takes its next action from validated state. A role change moves focus to the new workspace heading.

`apps/web/src/components/DemoGuide.tsx` gives the sidebar a short outcome, the flow, the current fixture role, who does what and a key concept. The disclosure is open on desktop and collapses at 850px or narrower; **About This Demo** stays keyboard-accessible on phones. The guide explains and grants nothing.

The presentation test checks that the continue card follows the visible work, progress has no button, the selected role is explained, and the mobile guide opens and closes with the keyboard without overflow or axe violations.

## Notifications and Information Dialogs

`apps/web/src/components/Notifications.tsx` wraps the exact-pinned Sonner 2.0.8. Routine role changes, refreshes, navigation and record selection stay quiet. A meaningful request shows one keyed progress and outcome notice; progress appears only after 600 ms, so quick requests do not flash. Field guidance stays inline, and native validation explains the highlighted field without changing its value or focus.

Errors stay until dismissed. Success and information messages expire after 4.5 seconds of display, with Sonner handling hover and focus pause, swipe, stacking and exit animation. Up to three notices show at once, and repeated keyed errors are merged. Dismissing a request stops late responses from bringing back its message. Changing identity clears earlier messages. No toast retries a change or reports settlement from a request acknowledgment.

Toasts stack at the bottom right and stay inside narrow screens. The container moves into an open native dialog so messages stay above its backdrop without covering the heading or close button. Errors offer **View Details** with recovery guidance and an optional support request ID in a read-only dialog. The stack hides while details are open, and Escape or Close returns focus to the details button. Never pass tokens, cookies, provider proofs, raw responses or stack traces to this component.

The page announces pending, review, blocked, failed, unknown and synthetic-confirmed results with distinct wording. History loaded on start or after a role change sets a baseline and is not announced again.

`tests/e2e/feedback.spec.ts` checks that a synthetic error stays visible after eleven seconds and scrolling, details stay in the dialog, Escape restores focus, dismissal works and nothing is retried. A 390px failure in the role picker stays above the backdrop and keeps the current role.

## Guided Tour

Choose **Start Guided Tour** on the welcome page or below the workspace. The opt-in tour uses exact-pinned [TourKit React 0.2.0](https://github.com/yz174/tourkit) with a local card and the starter's colors. It starts from the current saved state and never resets the demo. New reviews take priority over earlier successes, and an active record must be selected before its next approval is explained.

**Next** and **Back** move within the current task. **Try This Step** closes the overlay and focuses the real control; you then perform the action. A change in validated state opens the next chapter, including role handoffs. Pending and unknown chapters stay available through **Resume Guided Tour** while status reads continue. A failed request keeps the task and values with its normal toast. No tour control signs in, approves, funds, submits, retries or grants permission. **Finish Guided Tour** ends the tour only.

**Pause Tour**, Escape and **End Tour** are always available. Resume reopens the current task from its first step; reloading ends the tour without resetting saved records. The card traps focus only while open. Tours inside native dialogs stay in the same top layer and return focus to the dialog on close. A missing target ends the tour with an error toast instead of skipping a step. The card fits 390px screens and respects reduced motion. The local card keeps TourKit 0.2.0 placement inside the viewport; keep that browser test when upgrading. Tours are held in memory with no analytics, recorder, AI service, localStorage or external request.

| File                                        | Purpose                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `apps/web/src/app/tour.ts`                  | Chapters, copy and targets derived from safe state, including incomplete and error outcomes |
| `apps/web/src/components/DemoTour.tsx`      | TourKit provider, card, lifecycle, launcher, dialog container and focus handoff             |
| `apps/web/src/tour.css`                     | Responsive cards and launcher with matching state palettes                                  |
| `tests/e2e/tour.spec.ts`, `support/tour.ts` | Opt-in, keyboard, mobile and missing-target tests, and a full guided synthetic journey      |

The `guided-tour` Playwright project uses its own fixture server. With `E2E_PORT=4446`, its default port is 4546; override it with `E2E_TOUR_PORT`. Both ports must be free and different. Build first, then run `E2E_PORT=4446 npm run test:e2e` for both projects. Screenshots are ignored by Git.

Sonner's published `sonner/dist/styles.css` is bundled as a same-origin CSS file. `apps/web/build/sonner-styles.ts` removes only the module's redundant style injection, and the build fails on an unexpected layout. Keep this helper and the CSS import together, and do not add `unsafe-inline` to the CSP. After an upgrade, check CSS and CSP, dialogs on desktop and mobile, keyboard focus, merging and expiry. The browser notice generator keeps Sonner's MIT text.
