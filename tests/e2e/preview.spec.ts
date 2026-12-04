import { captureStep, captureFailures } from './support/capture.js';
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { expectButtonStates } from './support/presentation.js';
async function login(page: Page, name: string) {
  await page
    .getByRole('button', { name: new RegExp(`Explore as ${name}`) })
    .click();
  await expect(
    page.getByRole('button', { name: `Sign Out ${name}` }),
  ).toBeVisible();
}
async function logout(page: Page, name: string) {
  await page.getByRole('button', { name: `Sign Out ${name}` }).click();
  await expect(
    page.getByRole('button', { name: /Explore as Issuer Admin/ }),
  ).toBeVisible();
}
async function quorum(page: Page, stage: string) {
  await expect(
    page.getByRole('heading', { name: /Operation · Awaiting Approvals/ }),
  ).toBeVisible();
  await captureStep(page, `${stage}-prepared`);
  await logout(page, 'Issuer Admin');
  for (const owner of ['Owner One', 'Owner Two']) {
    await login(page, owner);
    await page
      .getByRole('button', { name: 'Simulate Own Owner Approval' })
      .click();
    if (owner === 'Owner One')
      await expect(
        page.getByRole('heading', { name: /Operation · Awaiting Approvals/ }),
      ).toBeVisible();
    if (owner === 'Owner Two')
      await expect(
        page.getByRole('heading', { name: /Operation · Ready to Submit/ }),
      ).toBeVisible();
    await captureStep(
      page,
      `${stage}-${owner === 'Owner One' ? 'first-owner' : 'quorum-ready'}`,
    );
    await logout(page, owner);
  }
  await login(page, 'Issuer Admin');
  await page
    .getByRole('button', { name: 'Submit Synthetic Operation' })
    .click();
  await expect(
    page.getByRole('heading', { name: /Operation · Confirmed/ }),
  ).toBeVisible();
  await captureStep(page, `${stage}-confirmed`);
}
captureFailures();

test('T05/T07–T10/T14/T15 synthetic deployment, registry and two-owner mint update fixture supply only on confirmation', async ({
  page,
  context,
  baseURL,
}) => {
  const external: string[] = [];
  await context.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== baseURL) {
      external.push(u.origin);
      return r.abort();
    }
    return r.continue();
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: /Explore as Issuer Admin/ }),
  ).toBeVisible();
  await captureStep(page, '01-welcome');
  await login(page, 'Issuer Admin');
  await captureStep(page, '02-issuer-workspace');
  await page.getByRole('button', { name: 'Deploy Synthetic Token' }).click();
  await expect(page.getByText('active', { exact: true })).toBeVisible();
  await captureStep(page, '03-token-active');
  await page.getByRole('button', { name: 'Prepare Operation' }).click();
  await quorum(page, '04-allowlist');
  await expect(page.getByText(/Allowlist: alice\./)).toBeVisible();
  await page.getByLabel('Operation', { exact: true }).selectOption('mint');
  await page.getByLabel('Mint amount').fill('100.123456');
  await page.getByRole('button', { name: 'Prepare Operation' }).click();
  await quorum(page, '05-mint');
  await expect(page.locator('.balance-value')).toContainText('100.123456');
  await page.getByLabel('Operation', { exact: true }).selectOption('pause');
  await page.getByRole('button', { name: 'Prepare Operation' }).click();
  await quorum(page, '06-pause');
  await expect(page.locator('#journey-title')).toHaveText(
    'Resume Before Minting or Transferring',
  );
  let preparations = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/operations'))
      preparations++;
  });
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Prepare Resume' })
    .click();
  await expect(page.getByLabel('Pause action')).toHaveValue('false');
  expect(preparations).toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await expectButtonStates(page.locator('.entity-row').first());
  await page.screenshot({
    path: 'test-results/issuer-desktop.png',
    fullPage: true,
  });
  await logout(page, 'Issuer Admin');
  await captureStep(page, '07-logged-out');
  expect((await page.request.get('/api/snapshot')).status()).toBe(401);
  expect(external).toEqual([]);
});
test('T03/T15 narrow read-only issuer view is keyboard accessible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByText('More Demo Roles', { exact: true }).click();
  await page.getByRole('button', { name: /Explore as Viewer/ }).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Sign Out Viewer' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Prepare Operation' }),
  ).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Deploy Synthetic Token' }),
  ).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: 'test-results/issuer-mobile.png',
    fullPage: true,
  });
});
