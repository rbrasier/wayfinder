/**
 * enhance-oidc-sign-in.spec.ts
 *
 * OpenID Connect sign-in, end to end against the mock provider on the shared
 * mocks server (mocks/oidc/provider.mjs, :4001/oidc). The e2e workflow sets
 * OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET for the main suite, so the
 * login page offers "Sign in with SSO" throughout. Locally: ./restart.sh
 * --with-mocks prints the three values to add to .env.
 *
 * Group 1 of docs/guides/e2e-test-policy.md (auth session lifecycle): the
 * redirect chain through the provider, the callback cookie and the provider
 * logout hop have no representation below the browser.
 *
 * What it proves:
 *   1. A verified address links to the existing account with that address, and
 *      the link retires its password.
 *   2. Signing out of Wayfinder also ends the provider session, then returns to
 *      /login.
 *   3. An address the provider has not verified does not link: the login page
 *      says why, and the account keeps its password.
 */

import type { Browser, Page } from '@playwright/test';
import { test, expect } from './helpers/base';
import { openAccountMenu } from './helpers/account-menu';

const PASSWORD = 'OidcTest!2345';

const uniqueEmail = () => `oidc-${Date.now()}-${Math.floor(Math.random() * 1000)}@example.com`;

const registerPasswordUser = async (browser: Browser, email: string): Promise<void> => {
  const context = await browser.newContext({ storageState: undefined });
  try {
    const page = await context.newPage();
    await page.goto('/register');
    await page.locator('#name').fill('OIDC Test User');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#confirm-password').fill(PASSWORD);
    await page.getByRole('button', { name: /create account|register|sign up/i }).click();
    await expect(page).not.toHaveURL(/\/register/, { timeout: 15000 });
  } finally {
    await context.close();
  }
};

const signInThroughProvider = async (page: Page, email: string, options: { unverified?: boolean } = {}) => {
  await page.goto('/login');
  await page.getByTestId('login-oidc').click();

  await expect(page.getByTestId('mock-oidc-email')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('mock-oidc-email').fill(email);
  if (options.unverified) await page.getByTestId('mock-oidc-unverified').check();
  await page.getByTestId('mock-oidc-submit').click();
};

// Lands back on /login when the password no longer opens the account.
const signInWithPassword = async (browser: Browser, email: string): Promise<Page> => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  return page;
};

test.describe('Enhance: OIDC sign-in', () => {
  test('a verified address links to its account, retires the password, and signs out at the provider', async ({
    browser,
  }) => {
    const email = uniqueEmail();
    await registerPasswordUser(browser, email);

    const context = await browser.newContext({ storageState: undefined });
    try {
      const page = await context.newPage();
      await signInThroughProvider(page, email);

      await expect(page).toHaveURL(/\/chats/, { timeout: 20000 });
      await page.goto('/settings');
      await expect(page.locator('#profile-email')).toHaveValue(email);
      // A first sign-in meets the welcome tour, whose modal hides the sidebar.
      const welcomeTour = page.getByTestId('welcome-tour');
      await welcomeTour.getByRole('button', { name: 'Skip for now' }).click();
      await expect(welcomeTour).toBeHidden();
      await page.screenshot({ path: 'screenshots/oidc-signed-in.png', fullPage: true });

      await openAccountMenu(page);
      const providerLogout = page.waitForRequest((request) => request.url().includes('/oidc/logout'));
      await page.getByRole('menuitem', { name: /sign out/i }).click();

      const logoutUrl = new URL((await providerLogout).url());
      expect(logoutUrl.searchParams.get('id_token_hint')).toBeTruthy();
      expect(logoutUrl.searchParams.get('post_logout_redirect_uri')).toMatch(/\/login$/);
      await expect(page).toHaveURL(/\/login/, { timeout: 20000 });
    } finally {
      await context.close();
    }

    const passwordPage = await signInWithPassword(browser, email);
    try {
      // The link deleted the credential row, so the form reports a failure.
      await expect(passwordPage.locator('form p.text-destructive')).toBeVisible({ timeout: 15000 });
      await expect(passwordPage).toHaveURL(/\/login/);
    } finally {
      await passwordPage.context().close();
    }
  });

  test('an address the provider has not verified does not link, and the password still works', async ({
    browser,
  }) => {
    const email = uniqueEmail();
    await registerPasswordUser(browser, email);

    const context = await browser.newContext({ storageState: undefined });
    try {
      const page = await context.newPage();
      await signInThroughProvider(page, email, { unverified: true });

      await expect(page).toHaveURL(/\/login\?.*sso=oidc/, { timeout: 20000 });
      await expect(page.getByTestId('login-oidc-error')).toContainText(/not verified your email address/i);
      await page.screenshot({ path: 'screenshots/oidc-unverified-refused.png', fullPage: true });
    } finally {
      await context.close();
    }

    const passwordPage = await signInWithPassword(browser, email);
    try {
      await expect(passwordPage).not.toHaveURL(/\/login/, { timeout: 15000 });
    } finally {
      await passwordPage.context().close();
    }
  });
});
