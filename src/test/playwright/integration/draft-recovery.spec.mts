import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

import { expect, test } from '@playwright/test';
import express, { type Request } from 'express';
import { parse } from 'node-html-parser';
import request from 'supertest';

import { draftReference, draftSearchId, draftStatus, finalOrderSource } from '../../helpers/draft-fixtures.js';
import { field, idamLogin, signIn, submit } from '../../helpers/forms.js';

const require = createRequire(import.meta.url);
const draftPath = '/drafts/' + draftReference;
const searchPath = draftPath + '/case-searches';
const stubPaths = new Set(['/lease', '/drafts', '/drafts/active', draftPath, searchPath]);
const savedSearch = { searchId: draftSearchId, outcome: 'MATCHED' as const, sourceCase: finalOrderSource };
const matched = draftStatus({ latestSearch: savedSearch });
const stub = express();
const stubServer = createServer(stub);
const calls: string[] = [];
const exchanges: { method: string; url: string; requestBody: unknown; status: number; responseBody: string | null }[] =
  [];
let appServer: Server | undefined;
let agent: ReturnType<typeof request.agent>;
let activeStatus: 200 | 204 | 503;

function isSearchId(value: unknown): value is string {
  // Match CaseSearch.isValidSearchId in the Case API.
  return typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

function reportUrl(request: Request) {
  const url = new URL(`http://127.0.0.1:${request.socket.localPort}`);
  url.pathname = stubPaths.has(request.path) ? request.path : '/[redacted]';
  for (const [name, value] of new URL(request.originalUrl, url).searchParams) {
    if (name === 'excludeCancelledReference' && value === draftReference) url.searchParams.append(name, value);
    else url.searchParams.set('redacted', '[redacted]');
  }
  return url.href;
}

function reportRequestBody(request: Request) {
  if (!request.headers['transfer-encoding'] && !Number(request.headers['content-length'])) return null;
  const body = request.body ?? {};
  if (request.path === '/lease') {
    return {
      microservice: body.microservice === 'divsearch_frontend' ? body.microservice : '[redacted]',
      oneTimePassword: '[redacted]',
    };
  }
  if (request.path === searchPath) {
    return {
      reference: body.reference === finalOrderSource.reference ? body.reference : '[redacted]',
      searchId: isSearchId(body.searchId) ? body.searchId : '[redacted]',
    };
  }
  return '[redacted]';
}

stub.use(express.json(), (request, response, next) => {
  const send = response.send.bind(response);
  response.send = (body: unknown) => {
    const sent = send(body);
    const { path, method } = request;
    let responseBody = null;
    if (sent.statusCode !== 204 && sent.statusCode !== 304 && typeof body === 'string') {
      if (path === '/lease') responseBody = '[redacted service token]';
      else responseBody = stubPaths.has(path) ? body : '[redacted]';
    }
    exchanges.push({
      method,
      url: reportUrl(request),
      requestBody: reportRequestBody(request),
      status: sent.statusCode,
      responseBody,
    });
    return sent;
  };
  next();
});
stub.post('/lease', (_request, response) => {
  response.send('fixture-service-token');
});
stub.use((request, response, next) => {
  calls.push(`${request.method} ${request.path}`);
  if (
    request.get('Authorization') !== 'Bearer fixture-access-token' ||
    request.get('ServiceAuthorization') !== 'fixture-service-token'
  ) {
    response.sendStatus(403);
    return;
  }
  next();
});
stub.get('/drafts/active', (_request, response) => {
  if (activeStatus === 200) response.json(matched);
  else if (activeStatus === 503) {
    response.status(503).type('application/problem+json').json({
      status: 503,
      title: 'Service Unavailable',
      detail: 'Active request lookup is temporarily unavailable',
      code: 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE',
    });
  } else response.sendStatus(204);
});
stub.get(draftPath, (_request, response) => {
  response.json(matched);
});
stub.post('/drafts', (_request, response) => {
  response.status(201).json({ caseReference: draftReference });
});
stub.post(searchPath, (request, response) => {
  const { reference, searchId } = request.body ?? {};
  if (reference !== finalOrderSource.reference || !isSearchId(searchId)) {
    response.sendStatus(400);
    return;
  }
  response.json(draftStatus({ latestSearch: { ...savedSearch, searchId } }));
});

async function httpStep<T>(title: string, run: () => Promise<T>): Promise<T> {
  return test.step(title, async step => {
    const first = exchanges.length;
    try {
      return await run();
    } finally {
      if (exchanges.length > first) {
        await step.attach('draft-recovery-http', {
          contentType: 'application/json',
          body: JSON.stringify(exchanges.slice(first)),
        });
      }
    }
  });
}

async function start(server: Server) {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function close(server?: Server) {
  if (!server?.listening) return;
  await new Promise<void>((resolveClose, reject) => server.close(error => (error ? reject(error) : resolveClose())));
}

test.beforeAll(async () => {
  if (existsSync('/mnt/secrets')) throw new Error('Run integration tests without mounted service secrets');
  for (const key of Object.keys(process.env)) {
    if (/^(DIVSEARCH_|NODE_CONFIG|APPLICATIONINSIGHTS_|APPINSIGHTS_)/.test(key)) delete process.env[key];
  }
  const downstream = await start(stubServer);
  const defaults = require('../../../../config/default.json');
  Object.assign(process.env, {
    NODE_ENV: 'test',
    NODE_CONFIG_DIR: import.meta.dirname,
    NODE_CONFIG: JSON.stringify({
      ...defaults,
      localDevelopment: true,
      caseApiUrl: downstream,
      s2s: { ...defaults.s2s, url: downstream, secret: '' },
      idam: { ...defaults.idam, issuer: downstream + '/o' },
      appInsights: { connectionString: false },
    }),
  });
  const idam = require('../../../main/modules/idam.ts') as typeof import('../../../main/modules/idam.js');
  const { signedInUser } = require('../../helpers/idam-fixtures.ts') as typeof import('../../helpers/idam-fixtures.js');
  Object.assign(idam, {
    beginSignIn: async () => ({ attempt: { state: 'state', nonce: 'nonce' }, redirect: new URL(idamLogin) }),
    completeSignIn: async () => signedInUser({ accessToken: 'fixture-access-token' }),
  });
  const { app } = require('../../../main/app.ts') as typeof import('../../../main/app.js');
  appServer = createServer(app);
  await start(appServer);
});

test.afterAll(() => Promise.all([close(appServer), close(stubServer)]));
test.beforeEach(async () => {
  calls.length = 0;
  exchanges.length = 0;
  agent = request.agent(appServer!);
  await test.step('Sign in as a synthetic requester through the frontend session routes', () => signIn(agent));
});

test('200 active draft resumes the saved match', async () => {
  activeStatus = 200;
  await httpStep('GET /drafts/active returns 200 and recovery opens the saved match', async () => {
    await agent.get('/resume-request').expect(303).expect('Location', '/check-your-answers');
    const review = await agent.get('/check-your-answers').expect(200);
    expect(review.text.includes('Morgan Ellis and Robin Ellis')).toBe(true);
    expect(calls).toEqual(['GET /drafts/active', 'GET ' + draftPath]);
  });
});

test('204 opens case lookup and creates only after a valid search', async () => {
  activeStatus = 204;
  await httpStep('GET /drafts/active returns 204 and recovery opens case lookup', async () => {
    await agent.get('/resume-request').expect(303).expect('Location', '/case-reference');
    expect(calls).toEqual(['GET /drafts/active']);
  });
  await httpStep('Reject an empty search before creating one draft for the valid search', async () => {
    await submit(agent, '/case-reference', { reference: '' }, 400);
    expect(calls).toEqual(['GET /drafts/active']);
    const search = await submit(agent, '/case-reference', { reference: finalOrderSource.reference });
    expect(search.headers.location).toBe('/check-your-answers');
    expect(calls).toEqual(['GET /drafts/active', 'GET /drafts/active', 'POST /drafts', 'POST ' + searchPath]);
  });
});

test('503 keeps recovery retryable and blocks replacement', async () => {
  activeStatus = 503;
  const retryHref = await httpStep('GET /drafts/active returns 503 and recovery blocks a replacement', async () => {
    const resume = await agent.get('/resume-request').expect(503);
    expect(resume.text.includes('We could not check for an open request. Try again.')).toBe(true);
    const retry = parse(resume.text).querySelector('a.govuk-button[href="/resume-request"]');
    expect(retry?.textContent.trim()).toBe('Check again');
    await agent
      .post('/case-reference')
      .type('form')
      .send({ reference: finalOrderSource.reference, _csrf: field(resume.text, '_csrf') })
      .expect(303)
      .expect('Location', '/resume-request');
    expect(calls).toEqual(['GET /drafts/active']);
    expect(resume.status, 'Intentional failure for the Jenkins Odhín publication proof').toBe(200);
    return retry!.getAttribute('href')!;
  });
  await httpStep('Retry and open the lookup form in the same session without creating a draft', async () => {
    activeStatus = 204;
    await agent.get(retryHref).expect(303).expect('Location', '/case-reference');
    const lookup = await agent.get('/case-reference').expect(200);
    expect(parse(lookup.text).querySelector('form input[name="reference"]')).not.toBeNull();
    expect(calls).toEqual(['GET /drafts/active', 'GET /drafts/active']);
  });
});
