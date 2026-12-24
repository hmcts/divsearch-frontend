import session from 'express-session';
import type request from 'supertest';

import { app } from '../../main/app';
import * as drafts from '../../main/modules/drafts';
import * as idam from '../../main/modules/idam';
import { decreeAbsoluteSource, draftReference, draftStatus, finalOrderSource } from '../helpers/draft-fixtures';
import { field, idamLogin, reachAccount, reachLookup, signIn, signOut, submit } from '../helpers/forms';
import { mockSignIn, signedInUser } from '../helpers/idam-fixtures';
import { routeBrowser } from '../helpers/route-browser';

const newBrowser = routeBrowser(app);

const finalOrder = finalOrderSource.reference;
const decreeAbsolute = decreeAbsoluteSource.reference;
const sourcesByReference: Record<string, drafts.SourceCase | undefined> = {
  [finalOrder]: finalOrderSource,
  [decreeAbsolute]: decreeAbsoluteSource,
};

function reloadSessionWith(updated: Partial<session.SessionData>): void {
  const read = session.MemoryStore.prototype.get;
  jest
    .spyOn(session.MemoryStore.prototype, 'get')
    .mockImplementationOnce(read)
    .mockImplementationOnce(function (this: session.MemoryStore, id, callback) {
      read.call(this, id, (error, current) => {
        callback(error, current && { ...current, ...updated });
      });
    });
}

describe('Prototype copy request', () => {
  let draft: drafts.DraftStatus;

  beforeEach(() => {
    mockSignIn();
    draft = draftStatus();
    jest.spyOn(drafts, 'createDraft').mockResolvedValue(draftReference);
    jest.spyOn(drafts, 'usesCftlibPaymentSimulation').mockReturnValue(false);
    jest.spyOn(drafts, 'simulatePaymentSuccess').mockResolvedValue(undefined);
    jest.spyOn(drafts, 'getActiveDraft').mockResolvedValue(null);
    jest.spyOn(drafts, 'getDraft').mockImplementation(async () => draft);
    jest.spyOn(drafts, 'submitCaseSearch').mockImplementation(async (_token, _reference, search) => {
      const sourceCase = sourcesByReference[search.reference];
      const latestSearch: drafts.CaseSearch = sourceCase
        ? { searchId: search.searchId, outcome: 'MATCHED', sourceCase }
        : { searchId: search.searchId, outcome: 'NO_MATCH', sourceCase: null };
      draft = { ...draft, latestSearch };
      return draft;
    });
    jest.spyOn(drafts, 'confirmCaseMatch').mockImplementation(async () => {
      draft = { ...draft, state: 'AwaitingPayment', sourceCase: draft.latestSearch!.sourceCase, canStartPayment: true };
      return draft;
    });
    jest.spyOn(drafts, 'cancelDraft').mockImplementation(async () => {
      draft = { ...draft, state: 'Cancelled', canCancel: false, canStartPayment: false };
      return draft;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  test('does not open a draft or look up a case when the search input is invalid', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const missing = await submit(agent, '/case-reference', { reference: '   ' }, 400);
    expect(missing.text).toContain('There is a problem');
    expect(missing.text).toContain('href="#reference">Enter your case number</a>');
    await submit(agent, '/case-reference', { reference: ' - - ' }, 400);
    await submit(agent, '/case-reference', { reference: '1'.repeat(65) }, 400);
    expect(drafts.createDraft).not.toHaveBeenCalled();
    expect(drafts.submitCaseSearch).not.toHaveBeenCalled();
  });

  test('accepts padded form answers and allows a reference at the input length limit', async () => {
    const agent = newBrowser();
    const first = await submit(agent, '/case-number', { answer: ' yes ' });
    expect(first.headers.location).toBe('/can-pay-online');
    await reachLookup(agent);
    const reference = '1'.repeat(64);

    const result = await submit(agent, '/case-reference', { reference });

    expect(drafts.submitCaseSearch).toHaveBeenCalledWith(
      'access-token',
      draftReference,
      expect.objectContaining({ reference })
    );
    expect(result.headers.location).toBe('/other-ways-to-apply?from=%2Fcase-reference');
    const signpost = await agent.get(result.headers.location).expect(200);
    expect(signpost.text).toContain('href="/case-reference" class="govuk-back-link"');
  });

  test.each(['/CASE-REFERENCE', '/case-reference/', '/PAYMENT-DECLINED/'])(
    'applies the same eligibility guard to %s',
    async path => {
      const agent = newBrowser();

      await agent.get(path).expect(303).expect('Location', '/case-number');
      expect(drafts.getDraft).not.toHaveBeenCalled();
    }
  );

  test('keeps the active draft from a legacy session when reading and then submitting the lookup', async () => {
    const agent = newBrowser();
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce({
      ...signedInUser(),
      ...{ draftReference, draftDiscoveryComplete: true },
    });
    await signIn(agent);

    const persist = jest.spyOn(session.MemoryStore.prototype, 'set');
    await agent.get('/case-reference').expect(200);
    expect(persist).not.toHaveBeenCalled();
    await submit(agent, '/case-reference', { reference: finalOrder });
    expect(drafts.getDraft).toHaveBeenCalledWith('access-token', draftReference);
    expect(drafts.submitCaseSearch).toHaveBeenCalledWith('access-token', draftReference, expect.any(Object));
    expect(drafts.createDraft).not.toHaveBeenCalled();
    const saved = persist.mock.lastCall?.[1];
    expect(saved?.copyRequest).toMatchObject({ draftReference, draftDiscoveryComplete: true });
    expect(saved?.user?.subject).toBeDefined();
    expect(saved?.user).not.toHaveProperty('draftReference');
    expect(saved?.user).not.toHaveProperty('draftDiscoveryComplete');
  });

  test('checks CSRF before taking the lock and rejects another browser’s token or an appended digit', async () => {
    const agent = newBrowser();
    const other = newBrowser();
    await reachLookup(agent);
    const currentForm = await agent.get('/case-reference').expect(200);
    const otherForm = await other.get('/case-number').expect(200);
    const currentToken = field(currentForm.text, '_csrf');
    const otherToken = field(otherForm.text, '_csrf');
    expect(currentToken).toMatch(/^[a-f0-9]{64}$/);
    expect(otherToken).toMatch(/^[a-f0-9]{64}$/);
    expect(otherToken).not.toBe(currentToken);
    const read = jest.spyOn(session.MemoryStore.prototype, 'get');

    for (const invalid of [otherToken, `${currentToken}f`]) {
      await agent.post('/case-reference').type('form').send({ _csrf: invalid, reference: finalOrder }).expect(403);
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('rejects an old CSRF token if the session changes before the locked reload', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const form = await agent.get('/case-reference').expect(200);
    reloadSessionWith({ csrfToken: 'f'.repeat(64) });

    await agent
      .post('/case-reference')
      .type('form')
      .send({ _csrf: field(form.text, '_csrf'), reference: finalOrder })
      .expect(403);
    expect(drafts.createDraft).not.toHaveBeenCalled();
    expect(drafts.submitCaseSearch).not.toHaveBeenCalled();
  });

  test.each([true, false])('reuses the unindexed case after rotation only for the same subject (%s)', async same => {
    const agent = newBrowser();
    const user = signedInUser();
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce(user);
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    jest.mocked(drafts.getDraft).mockClear();

    jest.spyOn(Date, 'now').mockReturnValue(user.expiresAt);
    const nextUser = same ? signedInUser({ subject: user.subject }) : signedInUser();
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce({ ...nextUser, accessToken: 'new-access-token' });
    await agent.get('/login').expect(303).expect('Location', idamLogin);
    await agent.get('/auth/callback?code=code&state=state').expect(303).expect('Location', '/resume-request');
    await agent
      .get('/resume-request')
      .expect(303)
      .expect('Location', same ? '/check-your-answers' : '/case-reference');

    expect(drafts.getActiveDraft).toHaveBeenLastCalledWith('new-access-token', undefined);
    expect(jest.mocked(drafts.getDraft).mock.calls).toEqual(same ? [['new-access-token', draftReference]] : []);
  });

  test('rechecks the index after an uncertain create and resumes the request if it is now visible', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    jest.mocked(drafts.createDraft).mockRejectedValueOnce(new Error('Draft creation timed out'));

    const failure = await submit(agent, '/case-reference', { reference: finalOrder }, 200);
    expect(failure.text).toContain('We could not confirm whether your request was created. Try again.');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);

    draft = draftStatus({
      latestSearch: { searchId: 'indexed-search', outcome: 'MATCHED', sourceCase: finalOrderSource },
    });
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draft);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await agent.get('/check-your-answers').expect(200);
    expect(drafts.getActiveDraft).toHaveBeenCalledTimes(3);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('can retry after an uncertain create and fresh sign-in when discovery is empty', async () => {
    const first = newBrowser();
    await reachLookup(first);
    jest.mocked(drafts.createDraft).mockRejectedValueOnce(new Error('Draft creation timed out'));
    await submit(first, '/case-reference', { reference: finalOrder }, 200);
    await signOut(first, '/case-reference');

    const second = newBrowser();
    await reachLookup(second);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
    jest.mocked(drafts.getActiveDraft).mockClear();
    await submit(second, '/case-reference', { reference: finalOrder });
    expect(drafts.getActiveDraft).toHaveBeenCalledTimes(1);
    expect(drafts.createDraft).toHaveBeenCalledTimes(2);
  });

  test('recovers the same indexed draft across sign-out and routes to its saved match', async () => {
    const first = newBrowser();
    await reachLookup(first);
    await submit(first, '/case-reference', { reference: finalOrder });
    await signOut(first, '/check-your-answers');

    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draft);
    const second = newBrowser();
    await signIn(second);
    await second.get('/resume-request').expect(303).expect('Location', '/check-your-answers');
    expect((await second.get('/check-your-answers').expect(200)).text).toContain('Morgan Ellis and Robin Ellis');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('does not recover a request excluded from active discovery after sign-out', async () => {
    const first = newBrowser();
    await reachLookup(first);
    await submit(first, '/case-reference', { reference: finalOrder });
    await submit(first, '/check-your-answers');
    await signOut(first, '/payment-initial-page');

    jest.mocked(drafts.getActiveDraft).mockResolvedValue(null);
    const second = newBrowser();
    await signIn(second);
    await second.get('/resume-request').expect(303).expect('Location', '/case-reference');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('uses live payment flags after recovering an older indexed awaiting-payment snapshot', async () => {
    const agent = newBrowser();
    await signIn(agent);
    draft = {
      ...draft,
      state: 'AwaitingPayment',
      sourceCase: finalOrderSource,
      canCancel: false,
      canStartPayment: false,
    };
    jest.mocked(drafts.getActiveDraft).mockResolvedValue({ ...draft, canCancel: true, canStartPayment: true });

    await agent.get('/resume-request').expect(303).expect('Location', '/payment-initial-page');
    expect(drafts.getDraft).not.toHaveBeenCalled();
    const payment = await agent.get('/payment-initial-page').expect(200);
    expect(payment.text).not.toContain('Cancel this request and start again');
    expect(payment.text).not.toContain('href="/payment-details"');
    const answers = await agent.get('/check-your-answers').expect(200);
    expect(answers.text).toContain('Morgan Ellis and Robin Ellis');
    expect(answers.text).not.toContain('Continue and pay');
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test.each([
    [503, 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE', 'We could not check for an open request'],
    [403, undefined, 'We could not check for an open request with this sign-in'],
  ])(
    'blocks replacement when discovery returns %i, including direct form submission',
    async (status, code, message) => {
      const agent = newBrowser();
      await signIn(agent);
      jest.mocked(drafts.getActiveDraft).mockRejectedValue(new drafts.DraftApiError(status, code));
      const recovery = await agent.get('/resume-request').expect(status);
      expect(recovery.text).toContain(message);
      await agent.get('/case-reference').expect(303).expect('Location', '/resume-request');
      await agent
        .post('/case-reference')
        .type('form')
        .send({ reference: finalOrder, _csrf: field(recovery.text, '_csrf') })
        .expect(303)
        .expect('Location', '/resume-request');
      expect(drafts.createDraft).not.toHaveBeenCalled();

      jest.mocked(drafts.getActiveDraft).mockResolvedValue(null);
      await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
      expect(drafts.createDraft).not.toHaveBeenCalled();
      await submit(agent, '/case-reference', { reference: finalOrder });
      expect(drafts.createDraft).toHaveBeenCalledTimes(1);
    }
  );

  test('blocks old protected URLs after same-subject reauthentication if recovery fails', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    const initialUser = await jest.mocked(idam.completeSignIn).mock.results[0]!.value;
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000);
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce({ ...initialUser, expiresAt: Date.now() + 60000 });
    jest
      .mocked(drafts.getActiveDraft)
      .mockRejectedValue(new drafts.DraftApiError(503, 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE'));

    await agent.get('/login').expect(303).expect('Location', idamLogin);
    await agent.get('/auth/callback?code=code&state=state').expect(303).expect('Location', '/resume-request');
    const recovery = await agent.get('/resume-request').expect(503);
    for (const path of ['/case-reference', '/check-your-answers', '/payment-initial-page']) {
      await agent.get(path).expect(303).expect('Location', '/resume-request');
    }
    await agent
      .post('/case-reference')
      .type('form')
      .send({ reference: decreeAbsolute, _csrf: field(recovery.text, '_csrf') })
      .expect(303)
      .expect('Location', '/resume-request');
    expect(drafts.submitCaseSearch).toHaveBeenCalledTimes(1);
  });

  test('resumes the latest indexed case over an older session reference after reauthentication', async () => {
    const agent = newBrowser();
    jest.mocked(drafts.getActiveDraft).mockResolvedValue(draft);
    await reachLookup(agent);
    const initialUser = await jest.mocked(idam.completeSignIn).mock.results[0]!.value;
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 120000);
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce({ ...initialUser, expiresAt: Date.now() + 60000 });
    const latest = draftStatus({
      caseReference: '9834567890123456',
      latestSearch: { searchId: 'latest', outcome: 'MATCHED', sourceCase: decreeAbsoluteSource },
    });
    jest.mocked(drafts.getActiveDraft).mockResolvedValue(latest);
    jest.mocked(drafts.getDraft).mockResolvedValue(latest);

    await agent.get('/login').expect(303).expect('Location', idamLogin);
    await agent.get('/auth/callback?code=code&state=state').expect(303).expect('Location', '/resume-request');
    await agent.get('/resume-request').expect(303).expect('Location', '/check-your-answers');
    expect(drafts.getDraft).not.toHaveBeenCalled();
    const answers = await agent.get('/check-your-answers').expect(200);
    expect(answers.text).toContain('Alex Taylor');
    expect(drafts.getDraft).toHaveBeenCalledWith('access-token', latest.caseReference);
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('rechecks discovery on the first valid form even after sign-in found no draft', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    jest
      .mocked(drafts.getActiveDraft)
      .mockRejectedValue(new drafts.DraftApiError(503, 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE'));
    await submit(agent, '/case-reference', { reference: finalOrder }, 503);
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test.each([
    ['a definitive workflow unavailable response', new drafts.DraftApiError(503, 'WORKFLOW_UNAVAILABLE')],
    ['a service token failure before calling the Case API', new drafts.DraftServiceTokenUnavailable()],
  ])('permits a second attempt after %s', async (_description, failure) => {
    const agent = newBrowser();
    await reachLookup(agent);
    jest.mocked(drafts.createDraft).mockRejectedValueOnce(failure);
    const unavailable = await submit(agent, '/case-reference', { reference: finalOrder }, 200);
    expect(unavailable.text).toContain('We could not confirm whether your request was created. Try again.');
    await submit(agent, '/case-reference', { reference: finalOrder });
    expect(drafts.createDraft).toHaveBeenCalledTimes(2);
  });

  test('serializes concurrent Find case submissions before calling the Case API', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const form = await agent.get('/case-reference').expect(200);
    let announceCreate = () => {};
    let allowCreate = () => {};
    const started = new Promise<void>(resolve => {
      announceCreate = resolve;
    });
    const finish = new Promise<void>(resolve => {
      allowCreate = resolve;
    });
    jest.mocked(drafts.createDraft).mockImplementationOnce(async () => {
      announceCreate();
      await finish;
      return draftReference;
    });
    const data = { reference: finalOrder, _csrf: field(form.text, '_csrf') };
    const first = agent
      .post('/case-reference')
      .type('form')
      .send(data)
      .expect(303)
      .then(response => response);
    await started;
    try {
      await agent.post('/case-reference').type('form').send(data).expect(409);
    } finally {
      allowCreate();
      await first;
    }
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('shows form errors and signposts users who cannot continue online', async () => {
    const agent = newBrowser();
    const validation = await submit(agent, '/case-number', {}, 400);
    expect(validation.text).toContain('Select yes if you have a case reference number');

    const decline = await submit(agent, '/case-number', { answer: 'no' });
    expect(decline.headers.location).toBe('/other-ways-to-apply?from=%2Fcase-number');
    const guidance = await agent.get(decline.headers.location).expect(200);
    expect(guidance.text).toContain('Find out which court or service centre to apply to');
  });

  test('keeps prior eligibility answers and clears later ones when a citizen corrects an answer', async () => {
    const agent = newBrowser();
    await reachAccount(agent);

    const change = await submit(agent, '/can-pay-online', { answer: 'no' });
    expect(change.headers.location).toBe('/other-ways-to-apply?from=%2Fcan-pay-online');
    const guidance = await agent.get(change.headers.location).expect(200);
    expect(guidance.text).toContain('href="/can-pay-online" class="govuk-back-link"');

    const payment = await agent.get('/can-pay-online').expect(200);
    expect(payment.text).toMatch(/value="no"[^>]*\schecked\b/);
    const corrected = await submit(agent, '/can-pay-online', { answer: 'yes' });
    expect(corrected.headers.location).toBe('/finalised-after-2015');
    const finalised = await agent.get('/finalised-after-2015').expect(200);
    expect(finalised.text).not.toMatch(/value="(?:yes|no)"[^>]*\schecked\b/);
  });

  test('a signed-in citizen without a completed request reaches the account page from eligibility', async () => {
    const agent = newBrowser();
    await reachLookup(agent);

    const finalised = await submit(agent, '/finalised-after-2015', { answer: 'yes' });
    expect(finalised.headers.location).toBe('/sign-in-or-create');
  });

  test('creates before the first miss, records searches on one draft and requires its latest match', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const miss = await submit(agent, '/case-reference', { reference: '11111111111111', outcome: 'MATCHED' });
    expect(miss.headers.location).toBe('/other-ways-to-apply?from=%2Fcase-reference');
    const [createOrder] = jest.mocked(drafts.createDraft).mock.invocationCallOrder;
    const [searchOrder] = jest.mocked(drafts.submitCaseSearch).mock.invocationCallOrder;
    expect(createOrder).toBeLessThan(searchOrder);
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, {
      searchId: expect.any(String),
      reference: '11111111111111',
    });

    const found = await submit(agent, '/case-reference', {
      reference: ' 1738-6691-1718-6360 ',
      searchId: 'untrusted',
      outcome: 'NO_MATCH',
      sourceCase: decreeAbsolute,
    });
    expect(found.headers.location).toBe('/check-your-answers');
    expect(drafts.createDraft).toHaveBeenCalledWith('access-token');
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, {
      searchId: expect.not.stringMatching('untrusted'),
      reference: finalOrder,
    });
    const firstReview = await agent.get('/check-your-answers').expect(200);
    expect(firstReview.text).toContain('Morgan Ellis and Robin Ellis');
    expect(firstReview.text).toContain('Search for a different case');

    await submit(agent, '/case-reference', { reference: '11111111111111' });
    await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
    await submit(agent, '/case-reference', { reference: decreeAbsolute });

    const stale = await submit(agent, '/check-your-answers', {
      searchId: field(firstReview.text, 'searchId')!,
    });
    expect(stale.headers.location).toBe('/check-your-answers');
    expect(drafts.confirmCaseMatch).not.toHaveBeenCalled();
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);

    await agent.post('/check-your-answers').expect(403);
    const prepared = await submit(agent, '/check-your-answers', { reference: finalOrder, source: 'CCD_NFD' });
    expect(prepared.headers.location).toBe('/payment-initial-page');
    expect(drafts.submitCaseSearch).toHaveBeenCalledTimes(4);
    const latest = draft.latestSearch!;
    expect(latest).toMatchObject({
      outcome: 'MATCHED',
      sourceCase: { reference: decreeAbsolute, source: 'FAMILYMAN' },
    });
    expect(drafts.confirmCaseMatch).toHaveBeenCalledWith('access-token', draftReference, latest.searchId);
    const locked = await agent.get('/check-your-answers').expect(200);
    expect(locked.text).toContain('Alex Taylor and Sam Taylor');
    expect(locked.text).not.toContain('Continue and pay');
    expect(locked.text).not.toContain('Search for a different case');
    await agent.get('/confirm-case').expect(303).expect('Location', '/check-your-answers');
    await agent.get('/case-reference').expect(303).expect('Location', '/payment-initial-page');
    await agent
      .post('/case-reference')
      .type('form')
      .send({ reference: finalOrder, _csrf: field(locked.text, '_csrf') })
      .expect(303)
      .expect('Location', '/payment-initial-page');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('uses a lookup error recorded by CCD and clears the old match', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    jest.mocked(drafts.submitCaseSearch).mockImplementationOnce(async (_token, _reference, search) => {
      draft = { ...draft, latestSearch: { searchId: search.searchId, outcome: 'ERROR', sourceCase: null } };
      return draft;
    });
    const response = await submit(agent, '/case-reference', { reference: decreeAbsolute });
    expect(response.headers.location).toBe('/case-reference');
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, {
      searchId: expect.any(String),
      reference: decreeAbsolute,
    });
    await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
    const lookup = await agent.get('/case-reference').expect(200);
    expect(lookup.text).toContain('We could not look up your case. Try searching again.');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('retries a search with its original reference and ID and blocks a stale confirmation while pending', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    const firstReview = await agent.get('/check-your-answers').expect(200);
    jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(new Error('Search update response lost'));

    await submit(agent, '/case-reference', { reference: decreeAbsolute });
    const retry = await agent.get('/case-reference').expect(200);
    expect(retry.text).toContain('Try the search again');
    expect(retry.text).not.toContain('name="reference"');
    await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
    await agent
      .post('/check-your-answers')
      .type('form')
      .send({ _csrf: field(firstReview.text, '_csrf'), searchId: field(firstReview.text, 'searchId') })
      .expect(303);
    expect(drafts.confirmCaseMatch).not.toHaveBeenCalled();
    await submit(agent, '/case-reference', { reference: finalOrder });
    expect(drafts.submitCaseSearch).toHaveBeenCalledTimes(2);

    const pending = jest.mocked(drafts.submitCaseSearch).mock.calls[1]![2];
    const saved = await submit(agent, '/case-reference', { retrySearch: pending.searchId, reference: finalOrder });
    expect(saved.headers.location).toBe('/check-your-answers');
    expect(drafts.submitCaseSearch).toHaveBeenCalledTimes(3);
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, pending);
    expect((await agent.get('/check-your-answers').expect(200)).text).toContain('Alex Taylor and Sam Taylor');
  });

  test('allows an exact search retry when the Case API status read fails', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(new Error('Search update response lost'));
    await submit(agent, '/case-reference', { reference: finalOrder });
    const pending = jest.mocked(drafts.submitCaseSearch).mock.calls[0]![2];
    const readDraft = jest.mocked(drafts.getDraft);
    readDraft.mockRejectedValue(new Error('Status read unavailable'));

    const saved = await submit(agent, '/case-reference', { retrySearch: pending.searchId });
    expect(saved.headers.location).toBe('/check-your-answers');
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, pending);
    expect(readDraft).toHaveBeenCalledTimes(1);
  });

  test.each([400, 409])(
    'allows a fresh search after a definitive Case API %i and blocks the previous match',
    async status => {
      const agent = newBrowser();
      await reachLookup(agent);
      await submit(agent, '/case-reference', { reference: finalOrder });
      const firstReview = await agent.get('/check-your-answers').expect(200);
      jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(new drafts.DraftApiError(status));

      await submit(agent, '/case-reference', { reference: decreeAbsolute });
      const lookup = await agent.get('/case-reference').expect(200);
      expect(lookup.text).toContain('We could not save your search. Search for your case again.');
      expect(lookup.text).not.toContain('Try the search again');
      await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
      await agent
        .post('/check-your-answers')
        .type('form')
        .send({ _csrf: field(firstReview.text, '_csrf'), searchId: field(firstReview.text, 'searchId') })
        .expect(303);
      expect(drafts.confirmCaseMatch).not.toHaveBeenCalled();

      const found = await submit(agent, '/case-reference', { reference: decreeAbsolute });
      expect(found.headers.location).toBe('/check-your-answers');
      expect((await agent.get('/check-your-answers').expect(200)).text).toContain('Alex Taylor and Sam Taylor');
      expect(drafts.createDraft).toHaveBeenCalledTimes(1);
    }
  );

  test('does not present a superseded result as current after an idempotent retry', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(new Error('Search update response lost'));
    await submit(agent, '/case-reference', { reference: finalOrder });
    const pending = jest.mocked(drafts.submitCaseSearch).mock.calls[0]![2];
    draft = {
      ...draft,
      latestSearch: { searchId: '6b7a70cf-e369-4a19-89b1-a04be61230bb', outcome: 'NO_MATCH', sourceCase: null },
    };
    jest.mocked(drafts.submitCaseSearch).mockResolvedValueOnce(draft);

    const saved = await submit(agent, '/case-reference', { retrySearch: pending.searchId });
    expect(saved.headers.location).toBe('/case-reference');
    await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
    expect((await agent.get('/case-reference').expect(200)).text).toContain('Find case');
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', draftReference, pending);
  });

  test('shows the same 404 when CCD hides a pending request and preserves the draft pointer', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const lookup = await agent.get('/case-reference').expect(200);
    jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(new Error('Search acknowledgement lost'));
    await submit(agent, '/case-reference', { reference: finalOrder });
    const pending = jest.mocked(drafts.submitCaseSearch).mock.calls[0]![2];
    const notFound = new drafts.DraftApiError(404, 'REQUEST_NOT_FOUND');
    jest.mocked(drafts.getDraft).mockRejectedValue(notFound);
    jest.mocked(drafts.submitCaseSearch).mockRejectedValueOnce(notFound);

    const hidden = await agent.get('/case-reference').expect(404);
    expect(hidden.text).toContain('Page not found');
    expect(hidden.text).not.toContain('Try the search again');
    const denied = await agent
      .post('/case-reference')
      .type('form')
      .send({ _csrf: field(lookup.text, '_csrf'), retrySearch: pending.searchId })
      .expect(404);
    expect(denied.text).toContain('Page not found');
    await agent.get('/check-your-answers').expect(404);
    await agent
      .post('/case-reference')
      .type('form')
      .send({ _csrf: field(lookup.text, '_csrf'), reference: decreeAbsolute })
      .expect(404);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('reopens an active draft discovered just before a search without creating or replacing the match', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    draft = draftStatus({
      latestSearch: { searchId: 'existing', outcome: 'MATCHED', sourceCase: finalOrderSource },
    });
    jest.mocked(drafts.getActiveDraft).mockResolvedValue(draft);

    const resumed = await submit(agent, '/case-reference', { reference: decreeAbsolute });
    expect(resumed.headers.location).toBe('/check-your-answers');
    expect((await agent.get('/check-your-answers').expect(200)).text).toContain('Morgan Ellis and Robin Ellis');
    expect(drafts.createDraft).not.toHaveBeenCalled();
    expect(drafts.submitCaseSearch).not.toHaveBeenCalled();
  });

  test('returns a requester with no saved match to lookup when they open payment or submit an old review form', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const lookup = await agent.get('/case-reference').expect(200);

    await agent.get('/payment-initial-page').expect(303).expect('Location', '/check-your-answers');
    await agent.get('/check-your-answers').expect(303).expect('Location', '/case-reference');
    await agent
      .post('/check-your-answers')
      .type('form')
      .send({ _csrf: field(lookup.text, '_csrf'), searchId: 'old-search' })
      .expect(303)
      .expect('Location', '/case-reference');
    expect(drafts.confirmCaseMatch).not.toHaveBeenCalled();
  });

  test('keeps the review available when CCD rejects confirmation of a stale match', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    jest.mocked(drafts.confirmCaseMatch).mockRejectedValueOnce(new drafts.DraftApiError(409, 'REQUEST_CONFLICT'));

    const conflict = await submit(agent, '/check-your-answers');
    expect(conflict.headers.location).toBe('/check-your-answers');
    expect((await agent.get('/check-your-answers').expect(200)).text).toContain('Continue and pay');
  });

  test.each([
    ['rejected by the Case API', () => Promise.reject(new drafts.DraftApiError(503))],
    ['confirmed without payment preparation', async () => draftStatus()],
  ])('blocks payment when confirmation is %s', async (_reason, confirm) => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    jest.mocked(drafts.confirmCaseMatch).mockImplementationOnce(confirm);

    const failure = await submit(agent, '/check-your-answers', {}, 502);
    expect(failure.text).toContain('Something went wrong');
    await agent.get('/payment-initial-page').expect(303).expect('Location', '/check-your-answers');
  });

  test('rechecks a late search result and follows the payment state when the draft is already locked', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    jest.mocked(drafts.submitCaseSearch).mockImplementationOnce(async () => {
      draft = { ...draft, state: 'AwaitingPayment', sourceCase: finalOrderSource, canStartPayment: true };
      return draft;
    });

    const locked = await submit(agent, '/case-reference', { reference: decreeAbsolute });
    expect(locked.headers.location).toBe('/payment-initial-page');
    expect((await agent.get('/check-your-answers').expect(200)).text).toContain('Morgan Ellis and Robin Ellis');
  });

  test('does not repeat confirmation when the submitted form is from before payment was prepared', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    const review = await agent.get('/check-your-answers').expect(200);
    await submit(agent, '/check-your-answers');

    await agent
      .post('/check-your-answers')
      .type('form')
      .send({ _csrf: field(review.text, '_csrf'), searchId: field(review.text, 'searchId') })
      .expect(303)
      .expect('Location', '/payment-initial-page');
    expect(drafts.confirmCaseMatch).toHaveBeenCalledTimes(1);
  });

  test('blocks the review and download when the confirmed source has no sample document', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    draft = draftStatus({
      state: 'AwaitingPayment',
      sourceCase: { reference: '9999000000000000', source: 'CCD_DIVORCE' },
      canStartPayment: true,
    });

    const failure = await agent.get('/check-your-answers').expect(502);
    expect(failure.text).toContain('Something went wrong');
    await agent.get('/payment-details').expect(303).expect('Location', '/payment-initial-page');
  });

  test('uses the eligibility page as Back when the signpost source is unknown', async () => {
    const page = await newBrowser().get('/other-ways-to-apply?from=/unexpected').expect(200);
    expect(page.text).toMatch(/href="\/case-number"[^>]*>\s*(?:<svg[\s\S]*?<\/svg>)?\s*Back/);
    expect(page.text).not.toContain('href="/unexpected"');
  });

  test('requires protected cancellation before finding a match for a new request', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: decreeAbsolute });
    await submit(agent, '/check-your-answers');
    const cancel = await agent.get('/cancel-request').expect(200);
    await agent.post('/cancel-request').expect(403);
    await agent
      .post('/cancel-request')
      .type('form')
      .send({ caseReference: '9999999999999999', _csrf: field(cancel.text, '_csrf') })
      .expect(303)
      .expect('Location', '/payment-initial-page');
    expect(drafts.cancelDraft).not.toHaveBeenCalled();

    for (const status of [null, 'inProgress', 'success']) {
      draft = { ...draft, paymentStatus: status, canCancel: false, canStartPayment: false };
      const blocked = await agent.get('/payment-initial-page').expect(200);
      expect(blocked.text).not.toContain('Cancel this request and start again');
      expect(blocked.text).toContain('You cannot start a payment for this request at the moment.');
      expect(blocked.text).not.toContain('View your confirmation');
      await agent.get('/payment-details').expect(303).expect('Location', '/payment-initial-page');
      await agent
        .post('/cancel-request')
        .type('form')
        .send({ caseReference: draftReference, _csrf: field(cancel.text, '_csrf') })
        .expect(303)
        .expect('Location', '/payment-initial-page');
    }
    expect(drafts.cancelDraft).not.toHaveBeenCalled();

    draft = { ...draft, paymentStatus: null, canCancel: true, canStartPayment: true };
    const available = await agent.get('/payment-initial-page').expect(200);
    expect(available.text).toContain('href="/check-your-answers" class="govuk-back-link"');
    expect(available.text).not.toContain('This request has been cancelled');
    jest.mocked(drafts.cancelDraft).mockRejectedValueOnce(new drafts.DraftApiError(409, 'REQUEST_CONFLICT'));
    const conflicted = await submit(agent, '/cancel-request');
    expect(conflicted.headers.location).toBe('/payment-initial-page');
    await agent.get('/case-reference').expect(303).expect('Location', '/payment-initial-page');
    jest.mocked(drafts.cancelDraft).mockRejectedValueOnce(new drafts.DraftApiError(404, 'REQUEST_NOT_FOUND'));
    await submit(agent, '/cancel-request', {}, 404);

    const cancelled = await submit(agent, '/cancel-request');
    expect(cancelled.headers.location).toBe('/case-reference');
    expect(drafts.cancelDraft).toHaveBeenLastCalledWith('access-token', draftReference);
    const nextReference = '9876543210123456';
    jest.mocked(drafts.createDraft).mockImplementationOnce(async () => {
      draft = {
        ...draft,
        caseReference: nextReference,
        state: 'Draft',
        latestSearch: null,
        sourceCase: null,
        canCancel: true,
      };
      return nextReference;
    });
    await submit(agent, '/case-reference', { reference: finalOrder });
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith('access-token', nextReference, expect.any(Object));
    expect(drafts.createDraft).toHaveBeenCalledTimes(2);
  });

  test.each([false, true])(
    'restarts immediately with an indexed cancelled draft and another active draft %s',
    async hasOtherDraft => {
      const agent = newBrowser();
      await reachLookup(agent);
      await submit(agent, '/case-reference', { reference: finalOrder, cancelledCaseReference: '0000000000000000' });
      expect(drafts.getActiveDraft).toHaveBeenLastCalledWith('access-token', undefined);
      await submit(agent, '/check-your-answers');
      const staleIndexedStatus = draft;
      await submit(agent, '/cancel-request');

      const nextReference = '9876543210123456';
      const other = draftStatus({
        caseReference: nextReference,
        latestSearch: { searchId: 'other-match', outcome: 'MATCHED', sourceCase: finalOrderSource },
      });
      jest
        .mocked(drafts.getActiveDraft)
        .mockImplementation(async (_token, options) =>
          options?.excludeCancelledReference === draftReference ? (hasOtherDraft ? other : null) : staleIndexedStatus
        );
      jest
        .mocked(drafts.getDraft)
        .mockImplementation(async (_token, reference) =>
          hasOtherDraft && reference === other.caseReference ? other : draft
        );
      jest.mocked(drafts.createDraft).mockImplementationOnce(async () => {
        draft = draftStatus({ caseReference: nextReference });
        return nextReference;
      });
      const next = await submit(agent, '/case-reference', {
        reference: decreeAbsolute,
        cancelledCaseReference: nextReference,
      });

      expect(next.headers.location).toBe('/check-your-answers');
      expect(drafts.getActiveDraft).toHaveBeenLastCalledWith('access-token', {
        excludeCancelledReference: draftReference,
      });
      expect(drafts.createDraft).toHaveBeenCalledTimes(hasOtherDraft ? 1 : 2);
      expect(drafts.submitCaseSearch).toHaveBeenCalledTimes(hasOtherDraft ? 1 : 2);
      expect(drafts.cancelDraft).toHaveBeenCalledTimes(1);
      const review = await agent.get(next.headers.location).expect(200);
      expect(review.text).toContain(hasOtherDraft ? 'Morgan Ellis' : 'Alex Taylor');
      expect(drafts.getDraft).toHaveBeenLastCalledWith('access-token', nextReference);
    }
  );

  test('retains the confirmed cancellation reference when restart discovery fails', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    await submit(agent, '/cancel-request');
    jest
      .mocked(drafts.getActiveDraft)
      .mockRejectedValueOnce(new drafts.DraftApiError(503, 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE'));

    await submit(agent, '/case-reference', { reference: decreeAbsolute }, 503);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
    await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
    expect(drafts.getActiveDraft).toHaveBeenLastCalledWith('access-token', undefined);
    await submit(agent, '/case-reference', { reference: decreeAbsolute });
    expect(drafts.getActiveDraft).toHaveBeenLastCalledWith('access-token', {
      excludeCancelledReference: draftReference,
    });
    expect(drafts.createDraft).toHaveBeenCalledTimes(2);
  });

  test('recovers after a cancellation response is lost and CCD already has a cancelled draft', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    jest.mocked(drafts.cancelDraft).mockImplementationOnce(async () => {
      draft = { ...draft, state: 'Cancelled', canCancel: false, canStartPayment: false };
      throw new Error('Cancellation response lost');
    });

    await submit(agent, '/cancel-request', {}, 502);
    await agent.get('/check-your-answers').expect(303).expect('Location', '/payment-initial-page');
    const payment = await agent.get('/payment-initial-page').expect(200);
    expect(payment.text).toContain('This request has been cancelled');
    const retry = await submit(agent, '/cancel-request');
    expect(retry.headers.location).toBe('/case-reference');
    expect(drafts.cancelDraft).toHaveBeenCalledTimes(1);
  });

  test('keeps the request active if cancellation returns an unexpected nonterminal status', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    jest.mocked(drafts.cancelDraft).mockResolvedValueOnce(draft);

    await submit(agent, '/cancel-request', {}, 502);
    await agent.get('/case-reference').expect(303).expect('Location', '/payment-initial-page');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('keeps a case in Draft when a stale payment or cancellation form is posted', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    const answers = await agent.get('/check-your-answers').expect(200);
    draft = { ...draft, canStartPayment: true, canCancel: true };

    for (const path of ['/payment-details', '/cancel-request']) {
      await agent
        .post(path)
        .type('form')
        .send({ _csrf: field(answers.text, '_csrf'), caseReference: draftReference })
        .expect(303)
        .expect('Location', '/payment-initial-page');
    }
    expect(drafts.cancelDraft).not.toHaveBeenCalled();
    await agent.get('/confirm-payment').expect(303).expect('Location', '/payment-details');
  });

  test('requires the requester to review the payment details before simulating success', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    const detail = await agent.get('/payment-details').expect(200);

    await agent
      .post('/confirm-payment')
      .type('form')
      .send({ _csrf: field(detail.text, '_csrf'), caseReference: draftReference, outcome: 'success' })
      .expect(303)
      .expect('Location', '/payment-details');
    expect(drafts.simulatePaymentSuccess).not.toHaveBeenCalled();
    await agent.get('/application-complete').expect(303).expect('Location', '/payment-details');
    await agent.get('/payment-declined').expect(303).expect('Location', '/payment-details');
  });

  test.each([true, false])(
    'keeps reviewed payment details only when recovery finds the same draft (%s)',
    async same => {
      const agent = newBrowser();
      await reachLookup(agent);
      await submit(agent, '/case-reference', { reference: finalOrder });
      await submit(agent, '/check-your-answers');
      await submit(agent, '/payment-details');
      draft = { ...draft, caseReference: same ? draftReference : '9876543210123456' };
      jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draft);

      await agent.get('/resume-request').expect(303).expect('Location', '/payment-initial-page');

      if (same) {
        await agent.get('/confirm-payment').expect(200);
      } else {
        await agent.get('/confirm-payment').expect(303).expect('Location', '/payment-details');
      }
    }
  );

  test('rejects stale payment forms after progress is blocked by the Case API', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    await submit(agent, '/payment-details');
    const form = await agent.get('/confirm-payment').expect(200);
    const token = field(form.text, '_csrf');
    draft = { ...draft, canStartPayment: false, canCancel: false };

    for (const path of ['/payment-details', '/confirm-payment']) {
      await agent
        .post(path)
        .type('form')
        .send({ _csrf: token, caseReference: draftReference, outcome: 'success' })
        .expect(303)
        .expect('Location', '/payment-initial-page');
    }
    await agent.get('/cancel-request').expect(303).expect('Location', '/payment-initial-page');
    await agent.get('/download?_file=yes').expect(303).expect('Location', '/confirm-payment');
    const payment = await agent.get('/payment-initial-page').expect(200);
    expect(payment.text).not.toContain('href="/payment-details"');
  });

  test('rejects a payment form for a different draft and redisplays invalid payment outcomes', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');

    const mismatch = await submit(agent, '/payment-details', { caseReference: '9999999999999999' });
    expect(mismatch.headers.location).toBe('/payment-initial-page');
    await submit(agent, '/payment-details');
    const retry = await submit(agent, '/confirm-payment', { outcome: 'unexpected' });
    expect(retry.headers.location).toBe('/confirm-payment');
  });

  test.each([
    [finalOrder, 'final order', 'sample-final-order.pdf'],
    [decreeAbsolute, 'decree absolute', 'sample-decree-absolute.pdf'],
  ])('serves the download and confirmation link for the paid request %s', async (reference, document, filename) => {
    const agent = newBrowser();
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference });
    await submit(agent, '/check-your-answers');
    await submit(agent, '/payment-details');
    await submit(agent, '/confirm-payment', { outcome: 'success' });

    const page = await agent.get('/download').expect(200);
    expect(page.text).toContain(`<title>Download your ${document}`);
    expect(page.text).toContain(`<h1 class="govuk-heading-l">Download your ${document}</h1>`);
    expect(page.text).toContain(`Your ${document} is ready to download.`);
    expect(page.text).toContain(`You can use your ${document} as proof of your divorce. Keep a copy somewhere safe.`);
    expect(page.text).toContain(`href="/download?_file=yes">Download your ${document} (PDF)</a>`);
    expect(page.text).not.toContain('Request another copy');
    await submit(agent, '/download', { caseReference: draftReference }, 409);
    const file = await agent
      .get('/download?_file=yes')
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    expect(file.headers['content-disposition']).toContain(filename);
    expect(Buffer.isBuffer(file.body) && file.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const payment = await agent.get('/payment-initial-page').expect(200);
    expect(payment.text).not.toContain('Cancel this request and start again');
    expect(payment.text).not.toContain('You cannot start a payment for this request at the moment.');
    expect(payment.text).toContain('href="/application-complete">View your confirmation</a>');
    await agent.get('/payment-details').expect(303).expect('Location', '/application-complete');
  });

  async function reachCftlibPayment(agent: ReturnType<typeof request.agent>): Promise<void> {
    jest.mocked(drafts.usesCftlibPaymentSimulation).mockReturnValue(true);
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: finalOrder });
    await submit(agent, '/check-your-answers');
    await submit(agent, '/payment-details');
  }

  test('rejects simulation when the bound source no longer has a sample document', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    const form = await agent.get('/confirm-payment').expect(200);
    draft = { ...draft, sourceCase: { reference: '99999999999999', source: 'FAMILYMAN' } };

    await agent
      .post('/confirm-payment')
      .type('form')
      .send({ _csrf: field(form.text, '_csrf'), caseReference: draftReference, outcome: 'success' })
      .expect(409);
    expect(drafts.simulatePaymentSuccess).not.toHaveBeenCalled();
  });

  test('requires confirmation from the CFTLib workflow and serves the bound sample after CCD closes citizen reads', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    jest.mocked(drafts.simulatePaymentSuccess).mockImplementationOnce(async () => {
      jest.mocked(drafts.getDraft).mockRejectedValue(new drafts.DraftApiError(404));
    });
    await submit(agent, '/confirm-payment', { outcome: 'success', caseReference: '9999999999999999' });
    expect(drafts.simulatePaymentSuccess).not.toHaveBeenCalled();

    const paid = await submit(agent, '/confirm-payment', { outcome: 'success' });
    expect(paid.headers.location).toBe('/application-complete');
    expect(drafts.simulatePaymentSuccess).toHaveBeenCalledWith('access-token', draftReference);

    const confirmation = await agent.get('/application-complete').expect(200);
    expect(confirmation.text).toContain(`Your reference number<br><strong>${draftReference}</strong>`);
    const file = await agent
      .get('/download?_file=yes')
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    expect(file.headers['content-disposition']).toContain('sample-final-order.pdf');
    await agent.get('/case-reference').expect(303).expect('Location', '/application-complete');
    await agent.get('/confirm-payment').expect(303).expect('Location', '/application-complete');
    await agent
      .post('/confirm-payment')
      .type('form')
      .send({ _csrf: field(confirmation.text, '_csrf'), caseReference: draftReference, outcome: 'success' })
      .expect(303)
      .expect('Location', '/application-complete');
    await agent.get('/resume-request').expect(303).expect('Location', '/application-complete');

    const other = newBrowser();
    await reachLookup(other);
    await other.get('/download?_file=yes').expect(303).expect('Location', '/payment-details');
    expect(drafts.simulatePaymentSuccess).toHaveBeenCalledTimes(1);
  });

  test('starts another request from eligibility after confirmed completion and creates a different draft on valid search', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    const confirm = await agent.get('/confirm-payment').expect(200);
    const token = field(confirm.text, '_csrf');
    await agent
      .post('/download')
      .type('form')
      .send({ caseReference: draftReference, _csrf: token })
      .expect(303)
      .expect('Location', '/confirm-payment');
    await submit(agent, '/confirm-payment', { outcome: 'success' });

    const download = await agent.get('/download').expect(200);
    expect(download.text).toContain('Request another copy');
    expect(download.text).toContain('href="/download?_file=yes"');
    await agent.post('/download').type('form').send({ caseReference: draftReference }).expect(403);
    await submit(agent, '/download', { caseReference: '9999999999999999' }, 409);
    const restart = await submit(agent, '/download');
    expect(restart.headers.location).toBe('/case-number');
    await agent.get('/download?_file=yes').expect(303).expect('Location', '/case-number');
    const eligibility = await agent.get('/case-number').expect(200);
    expect(eligibility.text).not.toContain(' checked');
    await agent.get('/can-pay-online').expect(303).expect('Location', '/case-number');
    const caseNumber = await submit(agent, '/case-number', { answer: 'yes' });
    expect(caseNumber.headers.location).toBe('/can-pay-online');
    const canPayOnline = await submit(agent, '/can-pay-online', { answer: 'yes' });
    expect(canPayOnline.headers.location).toBe('/finalised-after-2015');
    const finalEligibility = await submit(agent, '/finalised-after-2015', { answer: 'yes' });
    expect(finalEligibility.headers.location).toBe('/resume-request');
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draft);
    await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
    const lookup = await agent.get('/case-reference').expect(200);
    expect(lookup.text).toContain('href="/finalised-after-2015" class="govuk-back-link"');
    const invalid = await submit(agent, '/case-reference', { reference: '' }, 400);
    expect(invalid.text).toContain('href="/finalised-after-2015" class="govuk-back-link"');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);

    const newReference = '1234567890999999';
    jest.mocked(drafts.createDraft).mockResolvedValueOnce(newReference);
    draft = draftStatus({ caseReference: newReference });
    const found = await submit(agent, '/case-reference', { reference: decreeAbsolute });
    expect(found.headers.location).toBe('/check-your-answers');
    expect(drafts.createDraft).toHaveBeenCalledTimes(2);
    expect(drafts.submitCaseSearch).toHaveBeenLastCalledWith(
      'access-token',
      newReference,
      expect.objectContaining({ reference: decreeAbsolute })
    );
    expect(drafts.cancelDraft).not.toHaveBeenCalled();
  });

  test('rejects another-copy form when the session no longer holds that completion at reload', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    await submit(agent, '/confirm-payment', { outcome: 'success' });
    const download = await agent.get('/download').expect(200);
    reloadSessionWith({ copyRequest: {} });

    await agent
      .post('/download')
      .type('form')
      .send({ _csrf: field(download.text, '_csrf'), caseReference: draftReference })
      .expect(409);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('never grants a completed download using payment state from a different draft', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    await submit(agent, '/confirm-payment', { outcome: 'success' });
    const nextReference = '9876543210123456';
    jest.mocked(drafts.getDraft).mockResolvedValueOnce(draftStatus({ caseReference: nextReference }));
    const read = session.MemoryStore.prototype.get;
    jest.spyOn(session.MemoryStore.prototype, 'get').mockImplementationOnce(function (
      this: session.MemoryStore,
      id,
      callback
    ) {
      read.call(this, id, (error, current) => {
        callback(
          error,
          current && { ...current, copyRequest: { ...current.copyRequest, draftReference: nextReference } }
        );
      });
    });

    const response = await agent.get('/download?_file=yes').expect(303).expect('Location', '/payment-initial-page');
    expect(response.headers['content-disposition']).toBeUndefined();
    expect(drafts.getDraft).toHaveBeenLastCalledWith('access-token', nextReference);
  });

  test('waits for an active search to stop returning the completed request before creating another', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    await submit(agent, '/confirm-payment', { outcome: 'success' });
    await submit(agent, '/download');
    await reachAccount(agent);
    const indexedBeforeCompletion = draft;
    jest
      .mocked(drafts.getActiveDraft)
      .mockResolvedValueOnce(indexedBeforeCompletion)
      .mockResolvedValueOnce(indexedBeforeCompletion);
    await agent.get('/resume-request').expect(503);
    await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
    jest
      .mocked(drafts.getActiveDraft)
      .mockResolvedValueOnce(indexedBeforeCompletion)
      .mockResolvedValueOnce(indexedBeforeCompletion);
    await submit(agent, '/case-reference', { reference: decreeAbsolute }, 503);
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);

    const otherDraft = draftStatus({ caseReference: '1234567890999999', state: 'AwaitingPayment' });
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(otherDraft);
    await agent.get('/resume-request').expect(303).expect('Location', '/payment-initial-page');
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });

  test('keeps the same CFTLib payment retryable after an uncertain result and blocks downloads until confirmed', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    jest.mocked(drafts.simulatePaymentSuccess).mockImplementationOnce(async () => {
      jest.mocked(drafts.getDraft).mockRejectedValue(new drafts.DraftApiError(404));
      throw new drafts.DraftApiError(502, 'REQUEST_UPDATE_UNCONFIRMED');
    });

    const uncertain = await submit(agent, '/confirm-payment', { outcome: 'success' });
    expect(uncertain.headers.location).toBe('/confirm-payment');
    const retry = await agent.get('/confirm-payment').expect(200);
    expect(retry.text).toContain('We could not confirm that your request was completed.');
    expect(retry.text).not.toContain('Simulate declined payment');
    expect(retry.text).not.toContain('class="govuk-back-link"');
    for (const path of ['/download?_file=yes', '/case-reference', '/payment-details', '/payment-declined']) {
      await agent.get(path).expect(303).expect('Location', '/confirm-payment');
    }
    await agent
      .post('/payment-details')
      .type('form')
      .send({ caseReference: draftReference, _csrf: field(retry.text, '_csrf') })
      .expect(303)
      .expect('Location', '/confirm-payment');
    await submit(agent, '/confirm-payment', { outcome: 'declined' });
    await submit(agent, '/confirm-payment', { outcome: 'success', caseReference: '9999999999999999' });
    expect(drafts.simulatePaymentSuccess).toHaveBeenCalledTimes(1);

    const confirmed = await submit(agent, '/confirm-payment', { outcome: 'success' });
    expect(confirmed.headers.location).toBe('/application-complete');
    expect(jest.mocked(drafts.simulatePaymentSuccess).mock.calls).toEqual([
      ['access-token', draftReference],
      ['access-token', draftReference],
    ]);
    await agent
      .get('/download?_file=yes')
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  test('does not let an earlier cancellation form interrupt a pending CFTLib simulation', async () => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    const cancel = await agent.get('/cancel-request').expect(200);
    jest
      .mocked(drafts.simulatePaymentSuccess)
      .mockRejectedValueOnce(new drafts.DraftApiError(503, 'WORKFLOW_UNAVAILABLE'));
    await submit(agent, '/confirm-payment', { outcome: 'success' });

    const staleCancel = await agent
      .post('/cancel-request')
      .type('form')
      .send({ caseReference: draftReference, _csrf: field(cancel.text, '_csrf') })
      .expect(303);
    expect(staleCancel.headers.location).toBe('/confirm-payment');
    expect(drafts.cancelDraft).not.toHaveBeenCalled();
    expect((await submit(agent, '/confirm-payment', { outcome: 'success' })).headers.location).toBe(
      '/application-complete'
    );
  });

  test.each([false, true])('blocks a saved CFTLib simulation after a mode change (completed: %s)', async completed => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    const confirm = await agent.get('/confirm-payment').expect(200);
    if (!completed) {
      jest.mocked(drafts.simulatePaymentSuccess).mockRejectedValueOnce(new drafts.DraftApiError(502));
    }
    await submit(agent, '/confirm-payment', { outcome: 'success' });
    jest.mocked(drafts.usesCftlibPaymentSimulation).mockReturnValue(false);

    const stale = await agent
      .post('/confirm-payment')
      .type('form')
      .send({ caseReference: draftReference, _csrf: field(confirm.text, '_csrf'), outcome: 'success' })
      .expect(409);
    expect(stale.text).not.toContain('Application complete');
    await agent.get(completed ? '/download?_file=yes' : '/confirm-payment').expect(409);
    expect(drafts.simulatePaymentSuccess).toHaveBeenCalledTimes(1);
  });

  test.each([403, 404, 409])('does not grant the sample if simulation definitively returns %i', async status => {
    const agent = newBrowser();
    await reachCftlibPayment(agent);
    jest.mocked(drafts.simulatePaymentSuccess).mockRejectedValueOnce(new drafts.DraftApiError(status));

    await submit(agent, '/confirm-payment', { outcome: 'success' }, status);
    const download = await agent.get('/download?_file=yes').expect(303);
    expect(download.headers.location).toBe('/confirm-payment');
  });

  test('keeps the sample download behind a successful mock payment', async () => {
    const agent = newBrowser();
    jest.mocked(idam.completeSignIn).mockResolvedValueOnce(signedInUser({ email: 'jordan&tag@example.com' }));
    await reachLookup(agent);
    await submit(agent, '/case-reference', { reference: decreeAbsolute });

    const checkAnswers = await agent.get('/check-your-answers').expect(200);
    expect(checkAnswers.text).toContain('Alex Taylor and Sam Taylor');
    expect(checkAnswers.text).toContain('jordan&amp;tag@example.com');

    const beforePayment = await agent.get('/download?_file=yes').expect(303);
    expect(beforePayment.headers.location).toBe('/payment-details');

    await submit(agent, '/check-your-answers');
    await submit(agent, '/payment-details');
    const decline = await submit(agent, '/confirm-payment', { outcome: 'declined' });
    expect(decline.headers.location).toBe('/payment-declined');
    const declinedPage = await agent.get(decline.headers.location).expect(200);
    expect(declinedPage.text).toContain('The simulated payment was declined');

    const afterDecline = await agent.get('/download?_file=yes').expect(303);
    expect(afterDecline.headers.location).toBe('/confirm-payment');
    await submit(agent, '/payment-details');
    const paid = await submit(agent, '/confirm-payment', { outcome: 'success' });
    expect(paid.headers.location).toBe('/application-complete');
    const receipt = await agent.get(paid.headers.location).expect(200);
    expect(receipt.text).toContain(`Your reference number<br><strong>${draftReference}</strong>`);
    expect(receipt.text).toContain(
      'We’ll send an email to <strong>jordan&amp;tag@example.com</strong> with a secure link to download your copy.'
    );
    expect(receipt.text).toContain('Check your junk or spam email folder if you cannot find the email.');
    expect(receipt.text).toContain('Your copy is ready to download.');

    const file = await agent
      .get('/download?_file=yes')
      .expect(200)
      .expect('content-type', /application\/pdf/);
    expect(file.headers['content-disposition']).toContain('sample-decree-absolute.pdf');

    const otherBrowser = await newBrowser().get('/download?_file=yes').expect(303);
    expect(otherBrowser.headers.location).toBe('/case-number');
  });
});
