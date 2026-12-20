/**
 * enhance-oidc-sign-in.spec.ts
 *
 * OpenID Connect sign-in, end to end against the mock provider on the shared
 * mocks server (mocks/oidc/provider.mjs, :4001/oidc). Each test first turns OIDC
 * on the way an admin does, through the Authentication dialog on
 * /admin/settings, pointed at the mock provider. It is left on afterwards, so
 * later specs see a "Sign in with SSO" button on /login. Locally the mock runs
 * under ./restart.sh --with-mocks.
 *
 * Group 1 of docs/guides/e2e-test-policy.md (auth session lifecycle): the
 * redirect chain through the provider, the callback cookie and the provider
 * logout hop have no representation below the browser.
 *
 * What it proves:
 *   0. An admin can configure OIDC from the Authentication dialog, with no
 *      environment variables.
 *   1. A verified address links to the existing account with that address, and
 *      the link retires its password.
 *   2. Signing out of Wayfinder also ends the provider session, then returns to
 *      /login.
 *   3. An address the provider has not verified does not link: the login page
 *      says why, and the account keeps its password.
 *   4. The card's OpenID Connect Test passes against a second provider (the
 *      Keycloak-shaped mock) and names a wrong client secret as rejected. The
 *      Test is a live call from the server, so it belongs with the sign-in
 *      flow it predicts rather than below the browser.
 */

import type { Browser, Page } from '@playwright/test';
import { test, expect } from './helpers/base';
import { openAccountMenu } from './helpers/account-menu';
import { openSettingsSection } from './helpers/settings';

const MOCKS_ORIGIN = `http://localhost:${process.env.MOCKS_PORT ?? '4001'}`;

interface OidcSettingsInput {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

// The generic mock (any address, "not verified" option) carries the sign-in tests.
const GENERIC_MOCK: OidcSettingsInput = {
  issuer: `${MOCKS_ORIGIN}/oidc`,
  clientId: 'mock-client',
  clientSecret: 'mock-secret',
};

// The Keycloak-shaped mock really checks its client secret (mocks/keycloak/realm.mjs).
const KEYCLOAK_MOCK: OidcSettingsInput = {
  issuer: `${MOCKS_ORIGIN}/keycloak/realms/wayfinder`,
  clientId: 'wayfinder',
  clientSecret: 'mock-keycloak-secret',
};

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

// Idempotent: ticks the method only when it is off, and re-enters the same
// values, so every test can call it whatever order the workers run in.
const enableOidcFromAdminSettings = async (
  page: Page,
  settings: OidcSettingsInput = GENERIC_MOCK,
): Promise<void> => {
  await page.goto('/admin/settings');
  await openSettingsSection(page, 'General');
  await expect(page.getByTestId('auth-summary-oidc')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('auth-methods-edit').click();

  const checkbox = page.getByTestId('auth-oidc-checkbox');
  await expect(checkbox).toBeVisible({ timeout: 10000 });
  await checkbox.check();
  await expect(page.getByTestId('auth-oidc-fields')).toBeVisible();
  await expect(page.locator('#auth-oidc-redirect')).toHaveValue(/\/api\/auth\/callback\/oidc$/);
  await page.locator('#auth-oidc-issuer').fill(settings.issuer);
  await page.locator('#auth-oidc-client').fill(settings.clientId);
  await page.locator('#auth-oidc-secret').fill(settings.clientSecret);
  await page.locator('#auth-oidc-label').fill('SSO');
  await page.getByRole('button', { name: /^save$/i }).click();

  await expect(page.getByTestId('auth-oidc-fields')).toBeHidden({ timeout: 10000 });
  await expect(page.getByTestId('auth-summary-oidc')).toContainText('On');
};

test.describe('Enhance: OIDC sign-in', () => {
  // The default page fixture is the signed-in admin.
  test.beforeEach(async ({ page }) => {
    await enableOidcFromAdminSettings(page);
  });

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

  test('the OpenID Connect Test passes against the Keycloak mock and names a wrong secret', async ({ page }) => {
    const runOidcTest = async () => {
      await page.getByTestId('test-connectivity-auth-oidc').click();
      const badge = page.getByTestId('connectivity-badge-auth-oidc');
      await expect(badge).not.toHaveAttribute('data-status', 'testing', { timeout: 20000 });
      return badge;
    };

    try {
      await enableOidcFromAdminSettings(page, KEYCLOAK_MOCK);
      await expect(await runOidcTest()).toHaveAttribute('data-status', 'ok');
      await page.screenshot({ path: 'screenshots/oidc-test-connection-ok.png', fullPage: true });

      await enableOidcFromAdminSettings(page, { ...KEYCLOAK_MOCK, clientSecret: 'wrong-secret' });
      const badge = await runOidcTest();
      await expect(badge).toHaveAttribute('data-status', 'failed');
      await expect(badge).toContainText(/rejected the client ID or secret/i);
    } finally {
      // Back to the provider the rest of the run signs in through.
      await enableOidcFromAdminSettings(page, GENERIC_MOCK);
    }
  });
});
