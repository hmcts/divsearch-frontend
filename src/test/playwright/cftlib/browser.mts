import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';

import { expect, type BrowserContext, type Page } from '@playwright/test';

import {
  ccdCase,
  citizenIdentity,
  draftResponse,
  draftStatus,
  readSession,
  sessionId,
  sessionUser,
  simulatorToken,
} from './services.mjs';
import type { Services, SessionUser } from './services.mjs';

export const samples = {
  final: {
    reference: '1738-6691-1718-6360',
    source: 'CCD_NFD',
    filename: 'sample-final-order.pdf',
    name: 'final order',
  },
  decree: {
    reference: '12345678901234',
    source: 'FAMILYMAN',
    filename: 'sample-decree-absolute.pdf',
    name: 'decree absolute',
  },
} as const;
export type Sample = (typeof samples)[keyof typeof samples];
type Citizen = { uid: string; email: string; password: string };

export class SignedJourney {
  anonymousId?: string;
  authenticatedId?: string;
  draftReference?: string;
  lookupStartedAt?: number;

  constructor(
    readonly page: Page,
    readonly context: BrowserContext,
    readonly services: Services
  ) {}

  async eligibility() {
    await this.page.goto(new URL('/case-number', this.services.frontend).href);
    await this.answerEligibility('/sign-in-or-create');
  }

  async answerEligibility(destination: string) {
    for (const path of ['/can-pay-online', '/finalised-after-2015', destination]) {
      await this.page.getByRole('radio', { name: 'Yes', exact: true }).check();
      await this.page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(this.page).toHaveURL(new URL(path, this.services.frontend).href);
    }
  }

  async signIn(citizen: Citizen, destination = '/case-reference') {
    this.anonymousId = await sessionId(this.context, this.services);
    assert.ok(this.anonymousId);
    await this.page.getByRole('button', { name: 'Continue to HMCTS sign in', exact: true }).click();
    await this.page.waitForURL(url => url.origin === this.services.idam.origin && url.pathname === '/login');
    await this.page.locator('#username').fill(citizen.email);
    await this.page.locator('#password').fill(citizen.password);
    await this.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(this.page).toHaveURL(new URL(destination, this.services.frontend).href, { timeout: 40_000 });
    const authenticated = await sessionId(this.context, this.services);
    assert.ok(authenticated && authenticated !== this.anonymousId && authenticated !== this.authenticatedId);
    assert.equal(await readSession(this.services, this.anonymousId), null);
    this.authenticatedId = authenticated;
    const user = await this.user();
    assert.equal(user.email, citizen.email);
    assert.equal((await citizenIdentity(this.services, user.accessToken)).uid, citizen.uid);
    return user;
  }

  async user(): Promise<SessionUser> {
    assert.ok(this.authenticatedId);
    return sessionUser(this.services, this.authenticatedId);
  }

  async emptySearch() {
    await expect(this.page).toHaveURL(new URL('/case-reference', this.services.frontend).href);
    await this.page.getByRole('textbox', { name: 'Enter your case number' }).fill('');
    await this.page.getByRole('button', { name: 'Find case', exact: true }).click();
    await expect(this.page.getByRole('heading', { name: 'There is a problem' })).toBeVisible();
    assert.equal((await this.user()).draftReference, undefined);
  }

  async search(reference: string, destination: '/check-your-answers' | '/other-ways-to-apply' = '/check-your-answers') {
    await expect(this.page).toHaveURL(new URL('/case-reference', this.services.frontend).href);
    this.lookupStartedAt = Date.now();
    await this.page.getByRole('textbox', { name: 'Enter your case number' }).fill(reference);
    await this.page.getByRole('button', { name: 'Find case', exact: true }).click();
    if (destination === '/other-ways-to-apply') {
      await this.page.waitForURL(
        url =>
          url.origin === this.services.frontend.origin &&
          url.pathname === destination &&
          url.searchParams.get('from') === '/case-reference',
        { timeout: 40_000 }
      );
    } else {
      await expect(this.page).toHaveURL(new URL(destination, this.services.frontend).href, { timeout: 40_000 });
    }
    return this.user();
  }

  async newDraft() {
    const user = await this.user();
    const reference = user.draftReference;
    assert.ok(this.lookupStartedAt && reference && /^\d{16}$/.test(reference) && reference !== this.draftReference);
    const response = await ccdCase(this.services, user.accessToken, reference);
    assert.equal(response.status, 200);
    const saved = (await response.json()) as { id?: string | number; state?: string; created_on?: string };
    assert.equal(String(saved.id), reference);
    assert.equal(saved.state, 'Draft');
    assert.ok(saved.created_on);
    const timestamp = /(?:Z|[+-]\d{2}:\d{2})$/i.test(saved.created_on) ? saved.created_on : `${saved.created_on}Z`;
    const createdAt = Date.parse(timestamp);
    assert.ok(createdAt >= this.lookupStartedAt - 1000 && createdAt <= Date.now() + 1000);
    this.draftReference = reference;
    return reference;
  }

  async matching(sample: Sample) {
    const user = await this.user();
    assert.equal(user.draftReference, this.draftReference);
    const draft = await draftStatus(this.services, user, this.draftReference!);
    assert.equal(draft.state, 'Draft');
    assert.equal(draft.sourceCase, null);
    assert.equal(draft.latestSearch?.outcome, 'MATCHED');
    assert.deepEqual(draft.latestSearch.sourceCase, {
      reference: sample.reference.replaceAll('-', ''),
      source: sample.source,
    });
  }

  async preparePayment(sample: Sample) {
    await expect(this.page.getByText(sample.reference, { exact: true })).toBeVisible();
    await this.page.getByRole('button', { name: 'Continue and pay', exact: true }).click();
    await expect(this.page).toHaveURL(new URL('/payment-initial-page', this.services.frontend).href, {
      timeout: 40_000,
    });
    await expect(this.page.getByRole('heading', { name: 'Pay for your copy' })).toBeVisible();
    const user = await this.user();
    assert.equal(user.draftReference, this.draftReference);
    const draft = await draftStatus(this.services, user, this.draftReference!);
    assert.equal(draft.state, 'AwaitingPayment');
    assert.deepEqual(draft.sourceCase, { reference: sample.reference.replaceAll('-', ''), source: sample.source });
    assert.equal(draft.canCancel, true);
    assert.equal(draft.canStartPayment, true);
  }

  async paymentForm() {
    await this.page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
    await this.page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(this.page.getByRole('heading', { name: 'Confirm your payment' })).toBeVisible();
  }

  async download(sample: Sample) {
    await expect(this.page.getByRole('heading', { name: `Download your ${sample.name}` })).toBeVisible();
    assert.ok((await this.page.title()).startsWith(`Download your ${sample.name}`));
    await expect(this.page.getByText(`Your ${sample.name} is ready to download.`, { exact: true })).toBeVisible();
    await expect(
      this.page.getByText(`You can use your ${sample.name} as proof of your divorce. Keep a copy somewhere safe.`, {
        exact: true,
      })
    ).toBeVisible();
    const [download] = await Promise.all([
      this.page.waitForEvent('download'),
      this.page.getByRole('link', { name: `Download your ${sample.name} (PDF)`, exact: true }).click(),
    ]);
    assert.equal(download.suggestedFilename(), sample.filename);
    const file = await open(await download.path());
    try {
      const { buffer } = await file.read(Buffer.alloc(5), 0, 5, 0);
      assert.equal(buffer.toString('ascii'), '%PDF-');
    } finally {
      await file.close();
    }
  }

  async signOut() {
    assert.ok(this.authenticatedId);
    const old = this.authenticatedId;
    assert.ok((await this.context.cookies(this.services.idam.href)).some(cookie => cookie.name === 'Idam.Session'));
    const [logout] = await Promise.all([
      this.page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === this.services.idam.origin && url.pathname === `${this.services.idam.pathname}/endSession`;
      }),
      this.page.getByRole('button', { name: 'Sign out', exact: true }).click(),
    ]);
    assert.equal(logout.status(), 302);
    await expect(this.page).toHaveURL(this.services.frontend.href);
    assert.ok(
      !(await this.context.cookies(this.services.frontend.href)).some(cookie => cookie.name === 'divsearch.journey')
    );
    assert.equal(await sessionId(this.context, this.services), undefined);
    assert.ok(!(await this.context.cookies(this.services.idam.href)).some(cookie => cookie.name === 'Idam.Session'));
    assert.equal(await readSession(this.services, old), null);
  }

  async activeIndex(expectedReference: string | null) {
    const user = await this.user();
    const current = expectedReference ? await draftStatus(this.services, user, expectedReference) : null;
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await draftResponse(this.services, user, 'active');
      assert.ok([200, 204].includes(response.status));
      const found = response.status === 200 ? await response.json() : null;
      const indexed =
        found?.caseReference === expectedReference &&
        found?.state === current?.state &&
        found?.latestSearch?.searchId === current?.latestSearch?.searchId;
      if (expectedReference === null ? found === null : indexed) return;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error('The CCD active draft index did not reach the expected state');
  }

  async assertOtherCitizenCannotRead(other: Citizen) {
    const user = await this.user();
    const owner = await citizenIdentity(this.services, user.accessToken);
    assert.ok(owner.uid && owner.uid !== other.uid);
    const token = await simulatorToken(this.services, other.email);
    const outsider = { accessToken: token, email: other.email };
    assert.equal((await citizenIdentity(this.services, token)).uid, other.uid);
    assert.equal((await draftResponse(this.services, outsider, 'active')).status, 204);
    assert.ok(this.draftReference);
    const denied = await draftResponse(this.services, outsider, this.draftReference);
    assert.equal(denied.status, 404);
    assert.equal((await denied.json()).code, 'REQUEST_NOT_FOUND');
  }

  async completePayment(sample: Sample) {
    const user = await this.user();
    assert.ok(user.draftReference && user.draftReference === this.draftReference);
    await this.page.getByRole('button', { name: 'Simulate successful payment', exact: true }).click();
    await expect(this.page.getByRole('heading', { name: 'Application complete', exact: true })).toBeVisible();
    await expect(this.page.locator('.govuk-panel__body').getByText(user.draftReference, { exact: true })).toBeVisible();
    const workflow = await simulatorToken(this.services, 'divsearch-workflow@example.com');
    const response = await ccdCase(this.services, workflow, user.draftReference);
    assert.equal(response.status, 200);
    const saved = (await response.json()) as {
      id: string | number;
      state: string;
      data: { paymentStatus?: string; copyDocument?: object; copyLinkEmail?: { sentTo?: string; sentAt?: string } };
    };
    assert.equal(String(saved.id), user.draftReference);
    assert.equal(saved.state, 'Completed');
    assert.equal(saved.data.paymentStatus, 'success');
    assert.ok(saved.data.copyDocument);
    assert.equal(saved.data.copyLinkEmail?.sentTo, user.email);
    assert.ok(saved.data.copyLinkEmail?.sentAt);
    assert.equal((await draftResponse(this.services, user, user.draftReference)).status, 404);
    await expect(
      this.page.getByText(
        `We’ll send an email to ${user.email} with a secure link to download your copy. Check your junk or spam email folder if you cannot find the email.`,
        { exact: true }
      )
    ).toBeVisible();
    await expect(this.page.getByText('Your copy is ready to download.', { exact: true })).toBeVisible();
    await this.page.getByRole('button', { name: 'Continue to download', exact: true }).click();
    await this.download(sample);
  }

  async cancelRequest() {
    await this.page.getByRole('link', { name: 'Cancel this request and start again', exact: true }).click();
    await this.page.getByRole('button', { name: 'Cancel request and start again', exact: true }).click();
    await expect(this.page).toHaveURL(new URL('/case-reference', this.services.frontend).href, { timeout: 40_000 });
    assert.equal(await this.page.getByRole('textbox', { name: 'Enter your case number' }).inputValue(), '');
    const user = await this.user();
    assert.equal(user.draftReference, undefined);
    assert.ok(this.draftReference);
    const cancelled = await draftStatus(this.services, user, this.draftReference);
    assert.equal(cancelled.state, 'Cancelled');
    assert.equal(cancelled.canCancel, false);
    assert.equal(cancelled.canStartPayment, false);
    await this.activeIndex(null);
  }
}
