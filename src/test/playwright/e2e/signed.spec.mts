import assert from 'node:assert/strict';

import type { BrowserContext } from '@playwright/test';

import { SignedJourney, samples } from '../cftlib/browser.mjs';
import { expect, test } from '../cftlib/citizen-fixture.mjs';
import { draftResponse, draftStatus, localServices, sessionId, type Services } from '../cftlib/services.mjs';

test.use({ screenshot: 'off', acceptDownloads: true });

async function restrictBrowser(context: BrowserContext, services: Services) {
  const origins = [services.frontend.origin, services.idam.origin];
  await context.route('**/*', route =>
    origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()
  );
}

test.describe('Signed CCD journey', () => {
  test.describe.configure({ timeout: 300_000 });

  test('recover a draft, cancel a prepared request and download both copies', async ({ page, context, citizens }) => {
    const services = localServices();
    const journey = new SignedJourney(page, context, services);
    await restrictBrowser(context, services);

    await test.step('Sign in with a new session and persist the lookup miss', async () => {
      await journey.eligibility();
      assert.equal((await journey.signIn(citizens.primary)).draftReference, undefined);
      await journey.emptySearch();
      await journey.search('11111111111111', '/other-ways-to-apply');
      await expect(page.getByRole('heading', { name: 'Other ways to get a copy' })).toBeVisible();
      const reference = await journey.newDraft();
      const miss = await draftStatus(services, await journey.user(), reference);
      assert.equal(miss.state, 'Draft');
      assert.equal(miss.sourceCase, null);
      assert.equal(miss.latestSearch?.outcome, 'NO_MATCH');
      assert.equal(miss.latestSearch.sourceCase, null);
      await journey.activeIndex(reference);
      await journey.assertOtherCitizenCannotRead(citizens.other);
      await page.getByRole('link', { name: 'Back', exact: true }).click();
      await expect(page).toHaveURL(new URL('/case-reference', services.frontend).href);
    });

    const resume = async (path: string) => {
      await journey.signOut();
      await journey.eligibility();
      const user = await journey.signIn(citizens.primary, path);
      assert.equal(user.draftReference, journey.draftReference);
      return user;
    };

    await test.step('Recover the same draft after a miss and after a saved match', async () => {
      await resume('/case-reference');
      await journey.search(samples.final.reference);
      await journey.matching(samples.final);
      await journey.activeIndex(journey.draftReference!);
      await resume('/check-your-answers');
      await expect(page.getByText(samples.final.reference, { exact: true })).toBeVisible();
    });

    await test.step('Clear a match after a lookup error, then bind the new match for payment', async () => {
      await page.getByRole('link', { name: 'Search for a different case', exact: true }).click();
      await page.getByRole('textbox', { name: 'Enter your case number' }).fill('99999999999999');
      await page.getByRole('button', { name: 'Find case', exact: true }).click();
      await expect(
        page.getByText('We could not look up your case. Try searching again.', { exact: true })
      ).toBeVisible();
      const afterError = await journey.user();
      assert.equal(afterError.draftReference, journey.draftReference);
      const error = await draftStatus(services, afterError, journey.draftReference!);
      assert.equal(error.state, 'Draft');
      assert.equal(error.latestSearch?.outcome, 'ERROR');
      assert.equal(error.latestSearch.sourceCase, null);
      assert.equal(error.sourceCase, null);
      const review = await context.request.get(new URL('/check-your-answers', services.frontend).href, {
        maxRedirects: 0,
      });
      assert.equal(review.status(), 303);
      assert.equal(review.headers().location, '/case-reference');

      await journey.search(samples.decree.reference);
      await journey.matching(samples.decree);
      await journey.preparePayment(samples.decree);
      await journey.activeIndex(journey.draftReference!);
    });

    await test.step('Recover read-only payment, cancel and start with a clean session', async () => {
      await resume('/payment-initial-page');
      await page.getByRole('link', { name: 'check your answers', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Check your answers' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Continue and pay', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Search for a different case', exact: true })).toHaveCount(0);
      await page.goto(new URL('/case-reference', services.frontend).href);
      await expect(page).toHaveURL(new URL('/payment-initial-page', services.frontend).href);
      await journey.cancelRequest();
      await journey.signOut();
      await journey.eligibility();
      assert.equal((await journey.signIn(citizens.primary)).draftReference, undefined);
    });

    await test.step('Prepare a new final order request for payment', async () => {
      await journey.search(samples.final.reference);
      const reference = await journey.newDraft();
      await journey.matching(samples.final);
      await journey.preparePayment(samples.final);
      await journey.activeIndex(reference);
      await journey.paymentForm();
    });

    await test.step('Simulate successful payment and download the final order PDF', async () => {
      await journey.completePayment(samples.final);
    });

    await test.step('Request another copy and prepare a distinct decree absolute draft', async () => {
      await page.getByRole('button', { name: 'Request another copy', exact: true }).click();
      await expect(page).toHaveURL(new URL('/case-number', services.frontend).href);
      await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
      await journey.answerEligibility('/case-reference');
      await expect(page.getByRole('link', { name: 'Back', exact: true })).toHaveAttribute(
        'href',
        '/finalised-after-2015'
      );
      assert.equal(await sessionId(context, services), journey.authenticatedId);
      const user = await journey.user();
      assert.equal(user.draftReference, undefined);
      assert.equal((await draftResponse(services, user, 'active')).status, 204);
      await journey.emptySearch();
      await journey.search(samples.decree.reference);
      await journey.newDraft();
      await journey.matching(samples.decree);
      await journey.preparePayment(samples.decree);
      await journey.paymentForm();
    });

    await test.step('Simulate successful payment for the second request and download the decree absolute PDF', async () => {
      await journey.completePayment(samples.decree);
    });

    await test.step('Sign out and verify the protected lookup requires a new sign-in', async () => {
      await journey.signOut();
      const response = await context.request.get(new URL('/case-reference', services.frontend).href, {
        maxRedirects: 0,
      });
      assert.equal(response.status(), 303);
      assert.equal(response.headers().location, '/case-number');
      await journey.eligibility();
      await page.getByRole('button', { name: 'Continue to HMCTS sign in', exact: true }).click();
      await page.waitForURL(url => url.origin === services.idam.origin && url.pathname === '/login');
      await expect(page.locator('#password')).toBeVisible();
    });
  });

  test('an independent citizen retries a declined payment and downloads a decree absolute', async ({
    browser,
    page,
    context,
    citizens,
  }) => {
    const services = localServices();
    const journey = new SignedJourney(page, context, services);
    await restrictBrowser(context, services);

    await test.step('Verify an independent requester cannot discover or read an active owner draft', async () => {
      const ownerContext = await browser.newContext({ serviceWorkers: 'block' });
      try {
        await restrictBrowser(ownerContext, services);
        const owner = new SignedJourney(await ownerContext.newPage(), ownerContext, services);
        await owner.eligibility();
        assert.equal((await owner.signIn(citizens.primary)).draftReference, undefined);
        await owner.search(samples.final.reference);
        const reference = await owner.newDraft();
        await owner.matching(samples.final);
        await owner.activeIndex(reference);
        await owner.assertOtherCitizenCannotRead(citizens.other);
        await owner.preparePayment(samples.final);
        await owner.cancelRequest();
        await owner.signOut();
      } finally {
        await ownerContext.close();
      }
      await journey.eligibility();
      const user = await journey.signIn(citizens.other);
      assert.equal(user.draftReference, undefined);
      assert.equal((await draftResponse(services, user, 'active')).status, 204);
    });

    const reference = await test.step('Prepare the decree absolute request for payment', async () => {
      await journey.search(samples.decree.reference);
      const draftReference = await journey.newDraft();
      await journey.matching(samples.decree);
      await journey.preparePayment(samples.decree);
      await journey.paymentForm();
      return draftReference;
    });

    await test.step('Simulate declined payment and verify the request remains payable', async () => {
      await page.getByRole('button', { name: 'Simulate declined payment', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Payment declined' })).toBeVisible();
      const user = await journey.user();
      assert.equal(user.draftReference, reference);
      const draft = await draftStatus(services, user, reference);
      assert.equal(draft.state, 'AwaitingPayment');
      assert.equal(draft.canStartPayment, true);
    });

    await test.step('Retry payment successfully on the same request and download the decree absolute PDF', async () => {
      await page.getByRole('button', { name: 'Try again', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Enter payment details' })).toBeVisible();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Confirm your payment' })).toBeVisible();
      await journey.completePayment(samples.decree);
    });
  });
});
