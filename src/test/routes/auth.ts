import { app } from '../../main/app';
import * as drafts from '../../main/modules/drafts';
import * as idam from '../../main/modules/idam';
import { draftReference } from '../helpers/draft-fixtures';
import { field, idamLogin, idamLogout, reachAccount, reachLookup, submit } from '../helpers/forms';
import { mockSignIn } from '../helpers/idam-fixtures';
import { routeBrowser } from '../helpers/route-browser';

const newBrowser = routeBrowser(app);

describe('Journey sign-in and sign-out', () => {
  beforeEach(() => {
    mockSignIn();
    jest.spyOn(drafts, 'createDraft').mockResolvedValue(draftReference);
    jest.spyOn(drafts, 'getActiveDraft').mockResolvedValue(null);
  });

  afterEach(() => jest.restoreAllMocks());

  test('rotates the session without creating a draft and ends the session on sign-out', async () => {
    const agent = newBrowser();
    await agent.get('/auth/callback?code=code&state=state').expect(400);
    expect(idam.completeSignIn).not.toHaveBeenCalled();
    await reachAccount(agent);
    const eligible = await agent.get('/sign-in-or-create').expect(200);
    const preSignIn = await agent.get('/case-number').expect(200);
    const auth = await agent.get('/login').expect(303);
    const callback = await agent.get('/auth/callback?code=code&state=state').expect(303);
    expect(auth.get('set-cookie')?.[0]).toContain('divsearch.journey=');
    expect(callback.get('set-cookie')?.[0]).toContain('divsearch.journey=');
    const oldCookie = auth.get('set-cookie')![0].split(';')[0];
    expect(callback.get('set-cookie')![0].split(';')[0]).not.toBe(oldCookie);
    expect(eligible.text).toContain('Continue to HMCTS sign in');
    await newBrowser().get('/case-reference').set('Cookie', oldCookie).expect(303).expect('Location', '/case-number');
    await agent.get('/login').expect(303).expect('Location', '/resume-request');
    await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
    await agent.get('/auth/callback?code=code&state=state').expect(400);
    expect(drafts.createDraft).not.toHaveBeenCalled();

    const lookup = await agent.get('/case-reference').expect(200);
    const serviceNavigation = lookup.text.match(
      /<nav[^>]*class="govuk-service-navigation__wrapper[^>]*>[\s\S]*?<\/nav>/
    )?.[0];
    expect(serviceNavigation).toContain('method="post" action="/logout"');
    expect(serviceNavigation).toContain('Sign out');
    expect(lookup.headers['content-security-policy']).toContain("form-action 'self' http://localhost:5062");
    expect(lookup.headers['cache-control']).toBe('no-cache, max-age=0, must-revalidate, no-store');
    const token = lookup.text.match(/name="_csrf" value="([a-f0-9]{64})"/)?.[1];
    const anonymousToken = field(preSignIn.text, '_csrf');
    expect(anonymousToken).toMatch(/^[a-f0-9]{64}$/);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(token).not.toBe(anonymousToken);
    await agent.post('/logout').expect(403);
    await agent.post('/logout').type('form').send({ _csrf: anonymousToken }).expect(403);
    const logout = await agent
      .post('/logout')
      .type('form')
      .send({ _csrf: token })
      .expect(303)
      .expect('Location', idamLogout);
    expect(logout.get('set-cookie')?.[0]).toMatch(/HttpOnly; SameSite=Lax/i);
    expect(idam.endSignIn).toHaveBeenCalledWith('id-token');
    await agent.get('/case-reference').expect(303).expect('Location', '/case-number');
  });

  test('keeps the journey eligible when IDAM cannot start sign-in', async () => {
    const agent = newBrowser();
    await reachAccount(agent);
    jest.mocked(idam.beginSignIn).mockRejectedValueOnce(new Error('IDAM temporarily unavailable'));

    await agent.get('/login').expect(502);
    await agent.get('/login').expect(303).expect('Location', idamLogin);
    expect(idam.completeSignIn).not.toHaveBeenCalled();
  });

  test('consumes a sign-in attempt when callback verification fails', async () => {
    const agent = newBrowser();
    await reachAccount(agent);
    await agent.get('/login').expect(303);
    jest.mocked(idam.completeSignIn).mockRejectedValueOnce(new Error('Invalid sign-in transaction'));

    await agent.get('/auth/callback?code=code&state=state').expect(400);
    await agent.get('/auth/callback?code=code&state=state').expect(400);
    expect(idam.completeSignIn).toHaveBeenCalledTimes(1);
  });

  test('rejects a pending callback after the user changes an eligibility answer', async () => {
    const agent = newBrowser();
    await reachAccount(agent);
    await agent.get('/login').expect(303).expect('Location', idamLogin);
    await submit(agent, '/finalised-after-2015', { answer: 'no' });

    await agent.get('/auth/callback?code=code&state=state').expect(400);
    expect(idam.completeSignIn).not.toHaveBeenCalled();
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('destroys the local session when IDAM sign-out is unavailable', async () => {
    const agent = newBrowser();
    await reachLookup(agent);
    const form = await agent.get('/case-reference').expect(200);
    jest.mocked(idam.endSignIn).mockRejectedValueOnce(new Error('IDAM temporarily unavailable'));

    const failure = await agent
      .post('/logout')
      .type('form')
      .send({ _csrf: field(form.text, '_csrf') })
      .expect(502);
    expect(failure.get('set-cookie')?.[0]).toMatch(/^divsearch\.journey=;/);
    await agent.get('/case-reference').expect(303).expect('Location', '/case-number');
  });

  test('clears an anonymous journey locally without starting IDAM sign-out', async () => {
    const agent = newBrowser();
    const form = await agent.get('/case-number').expect(200);

    const response = await agent
      .post('/logout')
      .type('form')
      .send({ _csrf: field(form.text, '_csrf') })
      .expect(303)
      .expect('Location', '/');

    expect(response.get('set-cookie')?.[0]).toMatch(/^divsearch\.journey=;/);
    expect(idam.endSignIn).not.toHaveBeenCalled();
  });
});
