import assert from 'node:assert/strict';
import { open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

import { BrowserContext, Page } from 'playwright';
import { createClient } from 'redis';

import type { Journey } from '../../main/journey/state';
import type { SignedInUser } from '../../main/modules/idam';
import { localFileName } from '../../main/modules/local-files';

const { I } = inject();

const citizenEmail = process.env.CFTLIB_CITIZEN_EMAIL || 'divsearch-citizen@example.com';
const citizenPassword = 'password';
const otherCitizenEmail = process.env.CFTLIB_SECOND_CITIZEN_EMAIL || 'divsearch-other-citizen@example.com';
const frontendCookie = 'divsearch.journey';
const samples = {
  'final order': { reference: '1738-6691-1718-6360', source: 'CCD_NFD', filename: 'sample-final-order.pdf' },
  'decree absolute': { reference: '12345678901234', source: 'FAMILYMAN', filename: 'sample-decree-absolute.pdf' },
};

let firstCitizenDraft: string | undefined;
let session: { anonymousId?: string; authenticatedId?: string; lookupStartedAt?: number; draftReference?: string };

function sampleFor(value: string) {
  assert.ok(value === 'final order' || value === 'decree absolute');
  return samples[value];
}

function loopbackUrl(value: string, protocol: string): URL {
  const url = new URL(value);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === protocol);
  return url;
}

function localServices() {
  return {
    frontend: loopbackUrl(process.env.TEST_URL || 'http://localhost:3100', 'http:'),
    idam: loopbackUrl(process.env.DIVSEARCH_IDAM_ISSUER || 'http://localhost:5062/o', 'http:'),
    s2s: loopbackUrl(process.env.DIVSEARCH_S2S_URL || 'http://localhost:8489', 'http:'),
    caseApi: loopbackUrl(process.env.DIVSEARCH_CASE_API_URL || 'http://localhost:4013', 'http:'),
    ccd: loopbackUrl(process.env.CFTLIB_CCD_URL || 'http://localhost:4452/data', 'http:'),
    redis: process.env.DIVSEARCH_REDIS_URL ? loopbackUrl(process.env.DIVSEARCH_REDIS_URL, 'redis:') : undefined,
    localStorePath: process.env.DIVSEARCH_LOCAL_STORE_PATH || '.divsearch-store',
  };
}

type LocalServices = ReturnType<typeof localServices>;
type Browser = { page: Page; browserContext: BrowserContext };

function browserStep(description: string, run: (browser: Browser, services: LocalServices) => Promise<void>): void {
  I.usePlaywrightTo(description, async (browser: Browser) => {
    try {
      await run(browser, localServices());
    } catch {
      // Raw errors can include Playwright input values, callback URLs, cookies or token-bearing responses.
      throw new Error(`The CFTLib browser test could not ${description}.`);
    }
  });
}

async function frontendSessionId(context: BrowserContext, frontend: URL): Promise<string | undefined> {
  const cookie = (await context.cookies(frontend.href)).find(item => item.name === frontendCookie);
  const sessionId = cookie && /^s:([^.]+)\.[^.]+$/.exec(decodeURIComponent(cookie.value))?.[1];
  return sessionId;
}

async function readFrontendSession(services: LocalServices, id: string): Promise<string | null> {
  if (!services.redis) {
    const file = resolve(services.localStorePath, 'sessions', localFileName(id));
    return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    });
  }

  const redis = createClient({ url: services.redis.href, socket: { connectTimeout: 5000, reconnectStrategy: false } });
  redis.on('error', () => {});
  await redis.connect();
  try {
    return await redis.get(`divsearch:session:${id}`);
  } finally {
    await redis.close();
  }
}

async function answerEligibility(page: Page, frontend: URL): Promise<void> {
  await page.goto(new URL('/case-number', frontend).href);
  await continueThroughEligibility(page, frontend);
}

async function continueThroughEligibility(
  page: Page,
  frontend: URL,
  destination = '/sign-in-or-create'
): Promise<void> {
  for (const next of ['/can-pay-online', '/finalised-after-2015', destination]) {
    await page.getByRole('radio', { name: 'Yes', exact: true }).check();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.waitForURL(new URL(next, frontend).href);
  }
}

async function openIdamSignIn(page: Page, idam: URL): Promise<void> {
  await page.getByRole('button', { name: 'Continue to HMCTS sign in', exact: true }).click();
  await page.waitForURL(url => url.origin === idam.origin && url.pathname === '/login');
}

async function checkDraft(
  accessToken: string,
  caseReference: string,
  lookupStartedAt: number,
  services: LocalServices
): Promise<void> {
  const requester = await fetch(new URL(`${services.idam.pathname}/userinfo`, services.idam), {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(requester.status, 200);
  assert.deepEqual(((await requester.json()) as { roles?: string[] }).roles, ['citizen']);

  const response = await readCcdCase(services, accessToken, caseReference);
  assert.equal(response.status, 200);
  const draft = (await response.json()) as { id?: string | number; state?: string; created_on?: string };
  assert.equal(String(draft.id), caseReference);
  assert.equal(draft.state, 'Draft');
  assert.ok(draft.created_on);
  // CCD can return its UTC creation timestamp without an explicit offset.
  const timestamp = /(?:Z|[+-]\d{2}:\d{2})$/i.test(draft.created_on) ? draft.created_on : `${draft.created_on}Z`;
  const createdAt = Date.parse(timestamp);
  assert.ok(createdAt >= lookupStartedAt - 1000 && createdAt <= Date.now() + 1000);
}

type SessionUser = Pick<SignedInUser, 'accessToken' | 'email'>;

async function readUser(services: LocalServices): Promise<SessionUser & Pick<Journey, 'draftReference'>> {
  const { authenticatedId } = session;
  assert.ok(authenticatedId);
  const record = await readFrontendSession(services, authenticatedId);
  assert.ok(record);
  const { user, copyRequest } = JSON.parse(record) as { user?: SessionUser; copyRequest?: Journey };
  assert.ok(user?.accessToken);
  return { accessToken: user.accessToken, email: user.email, draftReference: copyRequest?.draftReference };
}

async function serviceAuthorization(services: LocalServices, microservice: string): Promise<string> {
  const lease = await fetch(new URL('/lease', services.s2s), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ microservice }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(lease.status, 200);
  return (await lease.text()).trim();
}

async function readCcdCase(services: LocalServices, accessToken: string, reference: string): Promise<Response> {
  const ccdPath = services.ccd.pathname.replace(/\/$/, '');
  return fetch(new URL(`${ccdPath}/cases/${reference}`, services.ccd), {
    headers: {
      Accept: 'application/vnd.uk.gov.hmcts.ccd-data-store-api.case.v2+json;charset=UTF-8',
      experimental: 'true',
      Authorization: `Bearer ${accessToken}`,
      ServiceAuthorization: await serviceAuthorization(services, 'ccd_gw'),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
}

async function verifyCompletedInCcd(services: LocalServices, user: SessionUser, reference: string): Promise<void> {
  const token = await fetch(new URL(`${services.idam.pathname}/token`, services.idam), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'cftlib',
      client_secret: 'cftlib',
      scope: 'openid profile roles',
      username: 'divsearch-workflow@example.com',
      password: 'password',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(token.status, 200);
  const credentials = (await token.json()) as { access_token?: string };
  assert.ok(credentials.access_token);
  const response = await readCcdCase(services, credentials.access_token, reference);
  assert.equal(response.status, 200);
  const request = (await response.json()) as {
    id: string | number;
    state: string;
    data: { paymentStatus?: string; copyDocument?: object; copyLinkEmail?: { sentTo?: string; sentAt?: string } };
  };
  assert.equal(String(request.id), reference);
  assert.equal(request.state, 'Completed');
  assert.equal(request.data.paymentStatus, 'success');
  assert.ok(request.data.copyDocument);
  assert.ok(request.data.copyLinkEmail?.sentTo === user.email);
  assert.ok(request.data.copyLinkEmail.sentAt);
  assert.equal((await readDraftResponse(services, user.accessToken, reference)).status, 404);
}

async function readDraftResponse(services: LocalServices, accessToken: string, reference: string): Promise<Response> {
  return fetch(new URL('/drafts/' + encodeURIComponent(reference), services.caseApi), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ServiceAuthorization: await serviceAuthorization(services, 'divsearch_frontend'),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
}

async function readDraftStatus(
  services: LocalServices,
  accessToken: string,
  reference: string
): Promise<{
  caseReference: string;
  state: string;
  sourceCase: { reference: string; source: string } | null;
  latestSearch: { searchId: string; outcome: string; sourceCase: { reference: string; source: string } | null } | null;
  canCancel: boolean;
  canStartPayment: boolean;
}> {
  const response = await readDraftResponse(services, accessToken, reference);
  assert.equal(response.status, 200);
  return response.json();
}

async function findCase(page: Page, frontend: URL, reference: string): Promise<void> {
  await page.waitForURL(new URL('/case-reference', frontend).href);
  await page.getByRole('textbox', { name: 'Enter your case number' }).fill(reference);
  await page.getByRole('button', { name: 'Find case', exact: true }).click();
}

Given('I have answered the public eligibility questions', () => {
  browserStep('complete the public eligibility questions', async ({ page, browserContext }, services) => {
    session = {};
    const origins = [services.frontend.origin, services.idam.origin];
    await browserContext.route('**/*', route =>
      origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()
    );
    await answerEligibility(page, services.frontend);
    session.anonymousId = await frontendSessionId(browserContext, services.frontend);
    assert.ok(session.anonymousId);
  });
});

async function signIn(page: Page, services: LocalServices, email: string, path: string): Promise<void> {
  await openIdamSignIn(page, services.idam);
  await page.locator('#username').fill(email);
  await page.locator('#password').fill(citizenPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(new URL(path, services.frontend).href, { timeout: 40000 });
}

When('I sign in as the CFTLib citizen', () => {
  browserStep(
    'sign in as the CFTLib citizen and reach the case-reference screen',
    async ({ page, browserContext }, services) => {
      session.anonymousId = await frontendSessionId(browserContext, services.frontend);
      if (!session.anonymousId) {
        await answerEligibility(page, services.frontend);
        session.anonymousId = await frontendSessionId(browserContext, services.frontend);
      }
      await signIn(page, services, citizenEmail, '/case-reference');
    }
  );
});

When('I sign in as the other CFTLib citizen', () => {
  browserStep('sign in with the independent CFTLib citizen', async ({ page }, services) => {
    await signIn(page, services, otherCitizenEmail, '/case-reference');
  });
});

When('I sign in again to resume at {string}', (screen: string) => {
  browserStep(
    'sign in again and verify the same request opens at the expected screen',
    async ({ page, browserContext }, services) => {
      const path = new Map([
        ['Find case', '/case-reference'],
        ['Check your answers', '/check-your-answers'],
        ['Pay for your copy', '/payment-initial-page'],
      ]).get(screen);
      assert.ok(path && session.draftReference);
      const previousSession = session.authenticatedId;
      await answerEligibility(page, services.frontend);
      await signIn(page, services, citizenEmail, path);
      session.authenticatedId = await frontendSessionId(browserContext, services.frontend);
      assert.ok(session.authenticatedId && session.authenticatedId !== previousSession);
      assert.equal((await readUser(services)).draftReference, session.draftReference);
    }
  );
});

async function waitForActiveIndex(
  services: LocalServices,
  accessToken: string,
  matches: (draft: Awaited<ReturnType<typeof readDraftStatus>> | null) => boolean
): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await readDraftResponse(services, accessToken, 'active');
    assert.ok(response.status === 200 || response.status === 204);
    const draft = response.status === 200 ? await response.json() : null;
    if (matches(draft)) {
      return;
    }
    await pause(500);
  }
  throw new Error('The active draft index did not reach the expected state');
}

Then('my draft is visible in CCD search', () => {
  browserStep('wait until Elasticsearch shows the same draft and current state', async (_browser, services) => {
    const { accessToken, draftReference } = await readUser(services);
    assert.ok(draftReference);
    const current = await readDraftStatus(services, accessToken, draftReference);
    await waitForActiveIndex(
      services,
      accessToken,
      result =>
        result?.caseReference === draftReference &&
        result.state === current.state &&
        result.latestSearch?.searchId === current.latestSearch?.searchId
    );
  });
});

Then('my cancelled request is no longer active in CCD search', () => {
  browserStep(
    'wait until Elasticsearch excludes the cancelled request from active discovery',
    async (_browser, services) => {
      const { accessToken } = await readUser(services);
      await waitForActiveIndex(services, accessToken, result => result === null);
    }
  );
});

Then('CCD search does not return the first citizen’s request', () => {
  browserStep(
    'verify the other citizen has no active request and cannot read the first citizen’s request',
    async (_browser, services) => {
      const { accessToken } = await readUser(services);
      assert.ok(firstCitizenDraft);
      assert.equal((await readDraftResponse(services, accessToken, 'active')).status, 204);
      assert.equal((await readDraftResponse(services, accessToken, firstCitizenDraft)).status, 404);
    }
  );
});

Then('I am signed in with a new session and no draft', () => {
  browserStep('verify the rotated session and that sign-in created no draft', async ({ browserContext }, services) => {
    const { anonymousId } = session;
    const authenticatedId = await frontendSessionId(browserContext, services.frontend);
    assert.ok(anonymousId && authenticatedId && authenticatedId !== anonymousId);
    session.authenticatedId = authenticatedId;
    assert.ok((await readFrontendSession(services, anonymousId)) === null, 'The anonymous session should be removed');
    assert.equal((await readUser(services)).draftReference, undefined);
  });
});

When('I submit an empty case search', () => {
  browserStep('submit an empty case reference', async ({ page }, services) => {
    await findCase(page, services.frontend, '');
  });
});

Then('the case search is rejected without creating a draft', () => {
  browserStep('verify validation rejects the empty search without creating a draft', async ({ page }, services) => {
    await page.getByRole('heading', { name: 'There is a problem' }).waitFor();
    assert.equal((await readUser(services)).draftReference, undefined);
  });
});

When('I try a case reference that does not match', () => {
  browserStep(
    'search for an unknown reference and return from the alternative guidance',
    async ({ page }, services) => {
      session.lookupStartedAt = Date.now();
      await findCase(page, services.frontend, '11111111111111');
      await page.getByRole('heading', { name: 'Other ways to get a copy' }).waitFor();
      await page.getByRole('link', { name: 'Back', exact: true }).click();
    }
  );
});

When('I find the sample {string}', (document: string) => {
  browserStep('find the sample case and open Check your answers', async ({ page }, services) => {
    session.lookupStartedAt = Date.now();
    await findCase(page, services.frontend, sampleFor(document).reference);
    await page.waitForURL(new URL('/check-your-answers', services.frontend).href, { timeout: 40000 });
  });
});

Then('I can read a new Draft in CCD as the citizen', () => {
  browserStep('verify that the citizen can read the new CCD draft', async (_browser, services) => {
    const { lookupStartedAt, draftReference: previous } = session;
    const { accessToken, draftReference } = await readUser(services);
    assert.ok(lookupStartedAt && draftReference && /^\d{16}$/.test(draftReference) && draftReference !== previous);
    await checkDraft(accessToken, draftReference, lookupStartedAt, services);
    session.draftReference = draftReference;
  });
});

Then('its latest search records no match', () => {
  browserStep('verify the new Draft records the lookup miss without a source', async (_browser, services) => {
    const { accessToken, draftReference } = await readUser(services);
    assert.ok(draftReference && draftReference === session.draftReference);
    const draft = await readDraftStatus(services, accessToken, draftReference);
    assert.equal(draft.state, 'Draft');
    assert.equal(draft.sourceCase, null);
    assert.equal(draft.latestSearch?.outcome, 'NO_MATCH');
    assert.equal(draft.latestSearch.sourceCase, null);
  });
});

Then('the same draft records the sample {string} match', (document: string) => {
  browserStep('verify a saved match on the same Draft before confirmation', async ({ page }, services) => {
    const sample = sampleFor(document);
    await page.getByText(sample.reference, { exact: true }).waitFor();
    const { accessToken, draftReference } = await readUser(services);
    assert.ok(draftReference && draftReference === session.draftReference);
    const draft = await readDraftStatus(services, accessToken, draftReference);
    assert.equal(draft.state, 'Draft');
    assert.equal(draft.sourceCase, null);
    assert.equal(draft.latestSearch?.outcome, 'MATCHED');
    assert.deepEqual(draft.latestSearch.sourceCase, {
      reference: sample.reference.replace(/-/g, ''),
      source: sample.source,
    });
  });
});

When('I look for a different case before confirming', () => {
  browserStep('return to lookup from Check your answers', async ({ page }, services) => {
    await page.getByRole('link', { name: 'Search for a different case', exact: true }).click();
    await page.waitForURL(new URL('/case-reference', services.frontend).href);
  });
});

When('I try the synthetic case reference that returns a lookup error', () => {
  browserStep('search for the CFTLib lookup error fixture', async ({ page }, services) => {
    await findCase(page, services.frontend, '99999999999999');
    await page.getByText('We could not look up your case. Try searching again.', { exact: true }).waitFor();
  });
});

Then('the same draft records a lookup error and clears the match', () => {
  browserStep(
    'verify that CCD recorded the error and no match remains available',
    async ({ browserContext }, services) => {
      const { accessToken, draftReference } = await readUser(services);
      assert.ok(draftReference && draftReference === session.draftReference);
      const draft = await readDraftStatus(services, accessToken, draftReference);
      assert.equal(draft.state, 'Draft');
      assert.equal(draft.sourceCase, null);
      assert.equal(draft.latestSearch?.outcome, 'ERROR');
      assert.equal(draft.latestSearch.sourceCase, null);
      const review = await browserContext.request.get(new URL('/check-your-answers', services.frontend).href, {
        maxRedirects: 0,
      });
      assert.equal(review.status(), 303);
      assert.equal(review.headers().location, '/case-reference');
    }
  );
});

Then('Continue and pay binds the sample {string} to the same draft', (document: string) => {
  browserStep(
    'prepare payment and verify the existing CCD draft is bound to the confirmed source',
    async ({ page }, services) => {
      const sample = sampleFor(document);
      await page.getByText(sample.reference, { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Continue and pay', exact: true }).click();
      await page.waitForURL(new URL('/payment-initial-page', services.frontend).href, { timeout: 40000 });
      await page.getByRole('heading', { name: 'Pay for your copy' }).waitFor();
      const { accessToken, draftReference } = await readUser(services);
      assert.ok(draftReference && draftReference === session.draftReference);
      const draft = await readDraftStatus(services, accessToken, draftReference);
      if (document === 'final order') {
        firstCitizenDraft = draftReference;
      }
      assert.equal(draft.state, 'AwaitingPayment');
      assert.deepEqual(draft.sourceCase, { reference: sample.reference.replace(/-/g, ''), source: sample.source });
      assert.equal(draft.canCancel, true);
      assert.equal(draft.canStartPayment, true);
    }
  );
});

Then('the answers are read-only and the old lookup returns to payment', () => {
  browserStep('verify read-only answers and that an old lookup URL returns to payment', async ({ page }, services) => {
    await page.getByRole('link', { name: 'check your answers', exact: true }).click();
    await page.getByRole('heading', { name: 'Check your answers' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Continue and pay', exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Search for a different case', exact: true }).count(), 0);
    await page.goto(new URL('/case-reference', services.frontend).href);
    await page.waitForURL(new URL('/payment-initial-page', services.frontend).href);
  });
});

When('I cancel the request to start again', () => {
  browserStep('cancel the prepared request in CCD and return to an empty lookup', async ({ page }, services) => {
    await page.getByRole('link', { name: 'Cancel this request and start again', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel request and start again', exact: true }).click();
    await page.waitForURL(new URL('/case-reference', services.frontend).href, { timeout: 40000 });
    assert.equal(await page.getByRole('textbox', { name: 'Enter your case number' }).inputValue(), '');
    const { accessToken, draftReference } = await readUser(services);
    assert.equal(draftReference, undefined);
    assert.ok(session.draftReference);
    const cancelled = await readDraftStatus(services, accessToken, session.draftReference);
    assert.equal(cancelled.state, 'Cancelled');
    assert.equal(cancelled.canCancel, false);
    assert.equal(cancelled.canStartPayment, false);
  });
});

async function reachMockPayment(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'Confirm your payment' }).waitFor();
}

When('I simulate a declined payment and retry', () => {
  browserStep('simulate a decline, then return to the same payment', async ({ page }) => {
    await reachMockPayment(page);
    await page.getByRole('button', { name: 'Simulate declined payment', exact: true }).click();
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Confirm your payment' }).waitFor();
  });
});

Then('I can simulate success and download the sample {string} PDF', (document: string) => {
  browserStep('complete the simulated payment and download the expected sample PDF', async ({ page }, services) => {
    const user = await readUser(services);
    const { draftReference, email } = user;
    assert.ok(draftReference);
    if (new URL(page.url()).pathname === '/payment-initial-page') {
      await reachMockPayment(page);
    }
    await page.getByRole('button', { name: 'Simulate successful payment', exact: true }).click();
    await page.locator('.govuk-panel__body').getByText(draftReference, { exact: true }).waitFor();
    await verifyCompletedInCcd(services, user, draftReference);
    await page
      .getByText(
        `We’ll send an email to ${email} with a secure link to download your copy. Check your junk or spam email folder if you cannot find the email.`,
        { exact: true }
      )
      .waitFor();
    await page.getByText('Your copy is ready to download.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Continue to download', exact: true }).click();
    await page.getByRole('heading', { name: `Download your ${document}`, exact: true }).waitFor();
    assert.ok((await page.title()).startsWith(`Download your ${document}`));
    await page.getByText(`Your ${document} is ready to download.`, { exact: true }).waitFor();
    await page
      .getByText(`You can use your ${document} as proof of your divorce. Keep a copy somewhere safe.`, { exact: true })
      .waitFor();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: `Download your ${document} (PDF)`, exact: true }).click(),
    ]);
    assert.equal(download.suggestedFilename(), sampleFor(document).filename);
    const file = await open(await download.path());
    try {
      const { buffer } = await file.read(Buffer.alloc(5), 0, 5, 0);
      assert.equal(buffer.toString('ascii'), '%PDF-');
    } finally {
      await file.close();
    }
  });
});

When('I request another copy and repeat eligibility', () => {
  browserStep(
    'restart eligibility and reach an empty lookup in the same signed-in session',
    async ({ page, browserContext }, services) => {
      await page.getByRole('button', { name: 'Request another copy', exact: true }).click();
      await page.waitForURL(new URL('/case-number', services.frontend).href);
      assert.equal(await page.getByRole('radio', { checked: true }).count(), 0);
      await continueThroughEligibility(page, services.frontend, '/case-reference');
      assert.equal(
        await page.getByRole('link', { name: 'Back', exact: true }).getAttribute('href'),
        '/finalised-after-2015'
      );
      assert.equal(await frontendSessionId(browserContext, services.frontend), session.authenticatedId);
      const { accessToken, draftReference } = await readUser(services);
      assert.equal(draftReference, undefined);
      assert.equal((await readDraftResponse(services, accessToken, 'active')).status, 204);
    }
  );
});

When('I sign out through IDAM', () => {
  browserStep(
    'sign out through IDAM and verify the authenticated session was removed',
    async ({ page, browserContext }, services) => {
      assert.ok((await browserContext.cookies(services.idam.href)).some(cookie => cookie.name === 'Idam.Session'));
      const [idamLogout] = await Promise.all([
        page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.origin === services.idam.origin && url.pathname === `${services.idam.pathname}/endSession`;
        }),
        page.getByRole('button', { name: 'Sign out', exact: true }).click(),
      ]);
      assert.equal(idamLogout.status(), 302);
      await page.waitForURL(new URL('/', services.frontend).href);
      assert.ok(!(await browserContext.cookies(services.idam.href)).some(cookie => cookie.name === 'Idam.Session'));
      assert.ok(!(await browserContext.cookies(services.frontend.href)).some(cookie => cookie.name === frontendCookie));
      const { authenticatedId } = session;
      assert.ok(authenticatedId);
      assert.ok(
        (await readFrontendSession(services, authenticatedId)) === null,
        'The authenticated session should be removed'
      );
    }
  );
});

Then('the protected case lookup requires me to sign in again', () => {
  browserStep('verify the protected case lookup requires a new sign-in', async ({ page, browserContext }, services) => {
    const protectedUrl = new URL('/case-reference', services.frontend);
    const response = await browserContext.request.get(protectedUrl.href, { maxRedirects: 0 });
    assert.equal(response.status(), 303);
    assert.equal(response.headers().location, '/case-number');
    await answerEligibility(page, services.frontend);
    await openIdamSignIn(page, services.idam);
    assert.ok(await page.locator('#password').isVisible());
  });
});
