import { test, expect } from '@playwright/test';
import { captureFailures, captureStep } from './support/capture.js';
import { tourDriver, verifyTourControls } from './support/tour.js';
captureFailures();

test('T15 TourKit is opt-in, keyboard/mobile accessible and reports missing targets without mutations', async ({
  page,
}) => verifyTourControls(page));
test('T15 TourKit completes deployment, both allowlists, mint, holder transfer, pause and resume', async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const external: string[] = [];
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== baseURL) {
      external.push('external request');
      return route.abort();
    }
    return route.continue();
  });
  const tour = tourDriver(page);
  async function privileged(target: string, checkpoint: string) {
    const card = page.locator('.demo-tour-card');
    await expect(card).toHaveAttribute(
      'data-demo-tour-stage',
      new RegExp(`:(?:configure|prepare):${target}$`),
      { timeout: 10_000 },
    );
    const configure = (await card.getAttribute(
      'data-demo-tour-stage',
    ))!.includes(':configure:');
    await tour.study(
      new RegExp(`:${configure ? 'configure' : 'prepare'}:${target}$`),
      `tour-${checkpoint}-form`,
    );
    if (configure) {
      await page.locator('[data-tour-id="journey-next"]').click();
      await tour.study(new RegExp(`:prepare:${target}$`));
    }
    await page
      .getByRole('button', { name: 'Prepare Operation', exact: true })
      .click();
    await tour.study(/:handoff:owner1:/);
    await page
      .locator('#journey')
      .getByRole('button', { name: 'Continue as Owner One' })
      .click();
    await tour.study(
      /:approve:awaiting_quorum$/,
      `tour-${checkpoint}-owner-one`,
    );
    await page
      .getByRole('button', { name: 'Simulate Own Owner Approval' })
      .click();
    await tour.study(/:handoff:owner2:/);
    await page
      .locator('#journey')
      .getByRole('button', { name: 'Continue as Owner Two' })
      .click();
    await tour.study(
      /:approve:awaiting_quorum$/,
      `tour-${checkpoint}-owner-two`,
    );
    await page
      .getByRole('button', { name: 'Simulate Own Owner Approval' })
      .click();
    await tour.study(/:handoff:admin:/);
    await page
      .locator('#journey')
      .getByRole('button', { name: 'Continue as Issuer Admin' })
      .click();
    await tour.study(/:submit:ready$/, `tour-${checkpoint}-submission`);
    await page
      .getByRole('button', { name: 'Submit Synthetic Operation' })
      .click();
  }
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/^welcome$/, 'tour-welcome');
  await page.getByRole('button', { name: /Explore as Issuer Admin/ }).click();
  await tour.study(/:deploy$/, 'tour-deployment');
  await page.getByRole('button', { name: 'Deploy Synthetic Token' }).click();
  await privileged('allow-alice', 'allow-alice');
  await privileged('mint', 'mint');
  await privileged('allow-bob', 'allow-bob');
  await tour.study(/:handoff:alice:/, 'tour-holder-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Alice' })
    .click();
  await tour.study(/:holder$/, 'tour-holder-transfer');
  await page.getByLabel('Transfer amount').fill('1.25');
  await page
    .getByRole('button', { name: 'Simulate Own Holder Transfer' })
    .click();
  await tour.study(/:handoff:admin:/, 'tour-pause-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Issuer Admin' })
    .click();
  await privileged('pause', 'pause');
  await privileged('resume', 'resume');
  await tour.study(/:complete:/, 'tour-complete-token-state', true);
  await expect(
    page.getByRole('heading', { name: 'Token Unpaused', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-tour-id="token-state"]')).toContainText(
    'Bob: 1.25',
  );
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Prepare Another Operation' })
    .click();
  await page.getByLabel('Operation', { exact: true }).selectOption('mint');
  await page.getByLabel('Recipient', { exact: true }).selectOption('alice');
  await page.getByLabel('Mint amount').fill('1');
  await page
    .getByRole('button', { name: 'Prepare Operation', exact: true })
    .click();
  await page
    .locator('.entity-row')
    .filter({ hasText: 'Confirmed' })
    .first()
    .click();
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/:select-active:/, 'tour-restarted-active-operation');
  await page
    .locator('.entity-row')
    .filter({ hasText: 'Awaiting Approvals' })
    .first()
    .click();
  await expect(page.locator('.demo-tour-card')).toHaveAttribute(
    'data-demo-tour-stage',
    /:handoff:owner1:/,
  );
  await page
    .getByRole('button', { name: 'End Guided Tour', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Mint Operation · Awaiting Approvals' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign Out Issuer Admin' }).click();
  expect((await page.request.get('/api/snapshot')).status()).toBe(401);
  await captureStep(page, 'tour-logged-out');
  expect(external).toEqual([]);
});
