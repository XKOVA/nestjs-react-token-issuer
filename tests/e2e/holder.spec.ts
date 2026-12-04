import { randomUUID } from 'node:crypto';
import { test, expect, type BrowserContext } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import type { HolderTransfer } from '@starter/contracts';

const address = `0x${'1'.repeat(40)}`,
  recipient = `0x${'2'.repeat(40)}`,
  tokenAddress = `0x${'3'.repeat(40)}`;
/** Synthetic holder BFF only; every upstream/provider/vendor request is rejected. No wallet admission or real financial action occurs. */
async function controlledHolder(context: BrowserContext, origin: string) {
  let holder = 'ah_A1b2C3d4E5f6G7h8J9k0L1',
    current: HolderTransfer | null = null,
    failPrepare = false;
  const calls: string[] = [];
  /** Models platform readiness briefly reporting provisioning for an already active wallet. */
  const readiness = { walletStatus: 'ready', reads: 0 };
  await context.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const p = document.createElement('p');
      p.textContent =
        'Controlled Holder UI Test · Synthetic BFF Responses · No Live Provider or Signing';
      p.setAttribute('role', 'region');
      p.setAttribute('aria-label', 'Controlled Test Scope');
      document.body.prepend(p);
    });
  });
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== origin) {
      await route.abort('blockedbyclient');
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }
    const path = url.pathname;
    calls.push(`${request.method()} ${path}`);
    const ok = (json: unknown) => route.fulfill({ status: 200, json });
    if (path === '/api/runtime')
      return ok({
        mode: 'sandbox',
        identity: 'holder',
        starter: 'token-issuer',
        apiOrigin: 'https://sandbox-api.xkova.com',
        signingOrigin: 'https://sign.xkova.com',
        tenantId: '00000000-0000-4000-8000-000000000001',
        workspaceId: '00000000-0000-4000-8000-000000000002',
        providers: ['auth0', 'cognito'],
        chainRef: 'eip155:43113',
        liveQualification: 'unverified',
      });
    if (path === '/api/holder/session')
      return ok({
        signedIn: true,
        provider: 'auth0',
        accountHolderId: holder,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        csrf: 'synthetic-holder-csrf-only-value',
        authority: 'member',
      });
    if (path === '/api/holder/workspace') {
      readiness.reads++;
      return ok({
        token: {
          id: 'ctk_B1c2D3e4F5g6H7j8K9m0N1',
          name: 'Synthetic Issuer Token',
          symbol: 'SYN',
          decimals: 6,
          address: tokenAddress,
          chainRef: 'eip155:43113',
          status: 'active',
          accessControl: 'allowlist',
        },
        walletStatus: readiness.walletStatus,
        wallet: {
          id: 'wal_fixture',
          address,
          balanceRaw: '10000000',
          balance: '10.000000',
        },
        currentTransfer: current,
      });
    }
    if (path === '/api/holder/transfers' && request.method() === 'POST') {
      if (failPrepare)
        return route.fulfill({
          status: 409,
          json: {
            code: 'HOLDER_HTTP_409',
            message:
              'Read the existing unresolved holder transfer before preparing another',
            requestId: randomUUID(),
          },
        });
      const input = request.postDataJSON() as {
        reference: string;
        recipient: string;
        amount: string;
      };
      current = {
        reference: input.reference,
        tokenId: 'ctk_B1c2D3e4F5g6H7j8K9m0N1',
        tokenAddress,
        chainRef: 'eip155:43113',
        from: address,
        recipient: input.recipient,
        amount: input.amount,
        amountRaw: '1234567',
        symbol: 'SYN',
        phase: 'prepared',
        operationId: null,
        digest: null,
        typedData: null,
        transactionHash: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        outcome: 'unresolved',
      };
      return ok(current);
    }
    if (path.endsWith('/build') && current) {
      current = {
        ...current,
        phase: 'pending',
        operationId: 'tkop_C1d2E3f4G5h6J7k8L9n0P1',
      };
      return ok(current);
    }
    if (path.endsWith('/reconcile') && current) {
      current = {
        ...current,
        phase: 'confirmed',
        outcome: 'confirmed',
        transactionHash: `0x${'a'.repeat(64)}`,
      };
      return ok(current);
    }
    return route.fulfill({
      status: 404,
      json: {
        code: 'FIXTURE_DENIED',
        message: 'Operation is outside the synthetic test',
      },
    });
  });
  return {
    calls,
    readiness,
    fail: () => {
      failPrepare = true;
    },
    changeIdentity: () => {
      holder = 'ah_D1e2F3g4H5j6K7m8N9p0Q1';
      current = null;
    },
  };
}
test('HT16 holder review, exact saved recovery and confirmed read are accessible without provider calls', async ({
  page,
  context,
  baseURL,
}, info) => {
  const f = await controlledHolder(context, baseURL!);
  await page.goto('/holder.html');
  await expect(
    page.getByRole('heading', { name: 'Transfer My Tokens' }),
  ).toBeVisible();
  await page.getByLabel('Recipient Address').fill(recipient);
  await page.getByLabel('Token Amount').fill('1.234567');
  await page
    .getByRole('button', { name: 'Save Exact Transfer Review' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Saved Transfer', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('1234567 base units', { exact: false }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Build Exact Forward Request' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Read Existing Operation' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Transfer Confirmed' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Read Existing Operation' }).click();
  await expect(
    page.getByText(
      'The API reports this exact operation confirmed with its transaction reference.',
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'View Transfer Details' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Transfer Details' }),
  ).toBeVisible();
  await expect(
    page.getByRole('dialog').getByText(`0x${'a'.repeat(64)}`, { exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: 'View Transfer Details' }),
  ).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const sidebar = await page.locator('.holder-shell > aside').boundingBox();
  const tourControl = await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .boundingBox();
  expect(tourControl!.x + tourControl!.width).toBeLessThanOrEqual(
    sidebar!.x + sidebar!.width - 16,
  );
  const introduction = await page
    .locator('.holder-shell header p')
    .last()
    .boundingBox();
  const progress = await page
    .getByRole('list', { name: 'Transfer Progress' })
    .boundingBox();
  expect(introduction!.y + introduction!.height).toBeLessThanOrEqual(
    progress!.y,
  );
  await page.screenshot({
    path: info.outputPath('holder-synthetic-confirmed.png'),
    fullPage: true,
  });
  expect(f.calls.some((v) => /admission|relay$/.test(v))).toBe(false);
});
test('HT17 mobile errors persist at the viewport, retain controlled input and show safe modal details', async ({
  page,
  context,
  baseURL,
}, info) => {
  const f = await controlledHolder(context, baseURL!);
  f.fail();
  await page.setViewportSize({ width: 390, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/holder.html');
  await page.getByLabel('Recipient Address').fill(recipient);
  await page.getByLabel('Token Amount').fill('1.234567');
  await page
    .getByRole('button', { name: 'Save Exact Transfer Review' })
    .click();
  await expect(page.getByRole('alert')).toContainText(
    'Read the existing unresolved holder transfer',
  );
  await expect(page.getByLabel('Token Amount')).toHaveValue('1.234567');
  await page.waitForTimeout(100);
  await page.getByRole('button', { name: 'View Details', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'Your input has been kept',
  );
  await page.keyboard.press('Escape');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  );
  expect(overflow).toBe(false);
  await page.screenshot({
    path: info.outputPath('holder-synthetic-mobile-error.png'),
    fullPage: true,
  });
});
test('HT18 opt-in pure tour does not submit and identity change clears review, private inputs and details', async ({
  page,
  context,
  baseURL,
}) => {
  const f = await controlledHolder(context, baseURL!);
  await page.setViewportSize({ width: 390, height: 740 });
  await page.clock.install();
  await page.goto('/holder.html');
  await page.getByLabel('Recipient Address').fill(recipient);
  await page.getByLabel('Token Amount').fill('1.234567');
  await page
    .getByRole('button', { name: 'Save Exact Transfer Review' })
    .click();
  await page.getByRole('button', { name: 'View Transfer Details' }).click();
  f.changeIdentity();
  await page.clock.fastForward(30_001);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByLabel('Token Amount')).toHaveValue('');
  await expect(
    page.getByRole('heading', { name: 'Saved Transfer', exact: true }),
  ).toHaveCount(0);
  const writes = f.calls.filter((v) => v.startsWith('POST')).length;
  const tour = page.getByRole('button', {
    name: 'Start Guided Tour',
    exact: true,
  });
  await tour.click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Try This Step' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Try This Step' }).click();
  await expect(
    page.getByRole('button', { name: 'Save Exact Transfer Review' }),
  ).toBeFocused();
  expect(f.calls.filter((v) => v.startsWith('POST'))).toHaveLength(writes);
});
test('HT20 wallet readiness is re-checked without a reload and again before saving a review (synthetic frontend)', async ({
  page,
  context,
  baseURL,
}) => {
  const f = await controlledHolder(context, baseURL!);
  f.readiness.walletStatus = 'provisioning';
  await page.goto('/holder.html');
  await page.getByLabel('Recipient Address').fill(recipient);
  await page.getByLabel('Token Amount').fill('1.234567');
  const save = page.getByRole('button', { name: 'Save Exact Transfer Review' });
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Wallet Not Ready');
  expect(f.calls).not.toContain('POST /api/holder/transfers');
  await expect(page.getByLabel('Token Amount')).toHaveValue('1.234567');
  const reads = f.readiness.reads;
  f.readiness.walletStatus = 'ready';
  await expect
    .poll(() => f.readiness.reads, { timeout: 15_000 })
    .toBeGreaterThan(reads);
  await expect(page.getByText('Wallet Not Ready')).toBeHidden({
    timeout: 15_000,
  });
  await save.click();
  await expect(
    page.getByRole('heading', { name: 'Saved Transfer', exact: true }),
  ).toBeVisible();
  expect(
    f.calls.filter((v) => v === 'POST /api/holder/transfers'),
  ).toHaveLength(1);
});
