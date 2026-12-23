import { expect, test } from '@playwright/test';

test.describe('Eligibility', () => {
  test('a citizen corrects their payment answer and reaches sign-in', async ({ page }) => {
    const target = process.env.TEST_URL || `http://127.0.0.1:${process.env.DA_BROWSER_PORT}`;
    const startUrl = new URL('/?lng=en', target);
    // Block direct requests to other origins in the local HTTPS browser context.
    if (startUrl.protocol === 'https:' && ['localhost', '127.0.0.1', '[::1]'].includes(startUrl.hostname)) {
      await page.route('**/*', route =>
        new URL(route.request().url()).origin === startUrl.origin ? route.continue() : route.abort()
      );
    }
    const no = page.getByRole('radio', { name: 'No', exact: true });
    const yes = page.getByRole('radio', { name: 'Yes', exact: true });
    const next = page.getByRole('button', { name: 'Continue', exact: true });

    await test.step('Start the service with the production browser assets', async () => {
      await page.goto(startUrl.href);
      await expect(page).toHaveURL(url => url.origin === startUrl.origin && url.pathname === '/');
      await expect(
        page.getByRole('heading', { name: 'Get a copy of a divorce final order or decree absolute', level: 1 })
      ).toBeVisible();
      await expect(page.locator('body')).toHaveClass(/govuk-frontend-supported/);
      const start = page.getByRole('button', { name: 'Start now', exact: true });
      await expect(start).toHaveAttribute('data-govuk-button-init', '');
      await start.click();
      await expect(page.getByRole('heading', { name: 'Do you have a case reference number?' })).toBeVisible();
    });

    await test.step('Follow alternative guidance after answering No', async () => {
      await yes.check();
      await next.click();
      await expect(page.getByRole('heading', { name: 'Can you pay online?' })).toBeVisible();
      await no.check();
      await next.click();
      await expect(page.getByRole('heading', { name: 'Other ways to get a copy', level: 1 })).toBeVisible();
    });

    await test.step('Back returns to the payment question with No selected', async () => {
      await page.getByRole('link', { name: 'Back', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Can you pay online?' })).toBeVisible();
      await expect(no).toBeChecked();
    });

    await test.step('Correct the answer and reach the HMCTS sign-in handoff', async () => {
      await yes.check();
      await next.click();
      await expect(page.getByRole('heading', { name: 'Was the case finalised after 2015?' })).toBeVisible();
      await yes.check();
      await next.click();
      await expect(page).toHaveURL(new URL('/sign-in-or-create', target).href);
      await expect(page.getByRole('heading', { name: 'Sign in or create an account', level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Continue to HMCTS sign in' })).toHaveAttribute('href', '/login');
    });
  });
});
