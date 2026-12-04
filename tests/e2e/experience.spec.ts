import { captureFailures } from './support/capture.js';
import { test, expect } from '@playwright/test';
import AxeBuilder from './support/axe.js';

captureFailures();

test('T03/T15 guided deployment explains precision and role changes do not grant staff permissions', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Issuer Admin/ }).click();
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Go to Deployment Form' })
    .click();
  await expect(page.getByLabel('Token name')).toBeFocused();
  await expect(
    page.getByText(/one million base units per credit/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Switch Demo Role' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose a Demo Role' });
  await picker.getByRole('button', { name: /Explore as Owner One/ }).click();
  await expect(
    page.getByRole('button', { name: 'Sign Out Owner One' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Deploy Synthetic Token' }),
  ).not.toBeVisible();
  await expect(
    page
      .locator('#journey')
      .getByRole('button', { name: 'Continue as Issuer Admin' }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('T14/T15 a failed request retains editable token inputs and keeps support IDs out of the main error', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Issuer Admin/ }).click();
  await page.getByLabel('Token name').fill('');
  await page.getByRole('button', { name: 'Deploy Synthetic Token' }).click();
  await expect(page.locator('.toast-error').getByRole('alert')).toContainText(
    'Check the Highlighted Field',
  );
  await expect(page.getByLabel('Token name')).toBeFocused();
  await page.getByLabel('Token name').fill('Preserved Demo Credits');
  await expect(page.getByLabel('Token name')).toHaveValue(
    'Preserved Demo Credits',
  );
  await page.route('**/api/deployments', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'HTTP_503',
        message: 'Preview temporarily unavailable',
        requestId: '11111111-1111-4111-8111-111111111111',
      }),
    }),
  );
  await page.getByRole('button', { name: 'Deploy Synthetic Token' }).click();
  const alert = page.getByRole('alert');
  await expect(
    alert.getByText('Preview temporarily unavailable', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Token name')).toHaveValue(
    'Preserved Demo Credits',
  );
  await expect(
    alert.getByText('Request ID: 11111111-1111-4111-8111-111111111111'),
  ).not.toBeVisible();
  await page
    .locator('.toast-error')
    .getByRole('button', { name: 'View Details' })
    .click();
  const info = page.getByRole('dialog', { name: 'Action Needs Attention' });
  await expect(
    info.getByText('Request ID: 11111111-1111-4111-8111-111111111111'),
  ).toBeVisible();
  await info.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Deploy Synthetic Token' }),
  ).toBeEnabled();
});
