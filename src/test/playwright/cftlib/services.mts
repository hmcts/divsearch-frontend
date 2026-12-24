import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { BrowserContext } from '@playwright/test';
import { createClient } from 'redis';

import { localFileName } from '../../../main/modules/local-files.js';

export type Services = ReturnType<typeof localServices>;
export type DraftStatus = {
  caseReference: string;
  state: string;
  sourceCase: { reference: string; source: string } | null;
  latestSearch: { searchId: string; outcome: string; sourceCase: { reference: string; source: string } | null } | null;
  canCancel: boolean;
  canStartPayment: boolean;
};
export type SessionUser = { accessToken: string; email: string; draftReference?: string };

function loopback(value: string, protocol: string): URL {
  const url = URL.parse(value);
  assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === protocol);
  return url;
}

export function localFrontend(env: NodeJS.ProcessEnv = process.env) {
  return loopback(env.PW_CFTLIB_URL || env.TEST_URL || 'http://localhost:3100', 'http:');
}

export function localServices(env: NodeJS.ProcessEnv = process.env) {
  return {
    frontend: localFrontend(env),
    idam: loopback(env.DIVSEARCH_IDAM_ISSUER || 'http://localhost:5062/o', 'http:'),
    s2s: loopback(env.DIVSEARCH_S2S_URL || 'http://localhost:8489', 'http:'),
    caseApi: loopback(env.DIVSEARCH_CASE_API_URL || 'http://localhost:4013', 'http:'),
    ccd: loopback(env.CFTLIB_CCD_URL || 'http://localhost:4452/data', 'http:'),
    redis: env.DIVSEARCH_REDIS_URL ? loopback(env.DIVSEARCH_REDIS_URL, 'redis:') : undefined,
    localStorePath: resolve(import.meta.dirname, '../../../..', env.DIVSEARCH_LOCAL_STORE_PATH || '.divsearch-store'),
  };
}

export async function sessionId(context: BrowserContext, services: Services): Promise<string | undefined> {
  const cookie = (await context.cookies(services.frontend.href)).find(item => item.name === 'divsearch.journey');
  return cookie && /^s:([^.]+)\.[^.]+$/.exec(decodeURIComponent(cookie.value))?.[1];
}

export async function readSession(services: Services, id: string): Promise<string | null> {
  if (!services.redis) {
    return readFile(resolve(services.localStorePath, 'sessions', localFileName(id)), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    );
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

export async function sessionUser(services: Services, id: string): Promise<SessionUser> {
  const record = await readSession(services, id);
  assert.ok(record);
  const parsed = JSON.parse(record) as {
    user?: { accessToken?: string; email?: string };
    copyRequest?: { draftReference?: string };
  };
  assert.ok(parsed.user?.accessToken && parsed.user.email);
  return {
    accessToken: parsed.user.accessToken,
    email: parsed.user.email,
    draftReference: parsed.copyRequest?.draftReference,
  };
}

async function serviceToken(services: Services, microservice: string): Promise<string> {
  const lease = await fetch(new URL('/lease', services.s2s), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ microservice }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(lease.status, 200);
  return (await lease.text()).trim();
}

export async function draftResponse(services: Services, user: SessionUser, reference: string): Promise<Response> {
  return fetch(new URL('/drafts/' + encodeURIComponent(reference), services.caseApi), {
    headers: {
      Authorization: `Bearer ${user.accessToken}`,
      ServiceAuthorization: await serviceToken(services, 'divsearch_frontend'),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
}

export async function draftStatus(services: Services, user: SessionUser, reference: string): Promise<DraftStatus> {
  const response = await draftResponse(services, user, reference);
  assert.equal(response.status, 200);
  return response.json();
}

export async function ccdCase(services: Services, accessToken: string, reference: string): Promise<Response> {
  const path = services.ccd.pathname.replace(/\/$/, '');
  return fetch(new URL(`${path}/cases/${reference}`, services.ccd), {
    headers: {
      Accept: 'application/vnd.uk.gov.hmcts.ccd-data-store-api.case.v2+json;charset=UTF-8',
      experimental: 'true',
      Authorization: `Bearer ${accessToken}`,
      ServiceAuthorization: await serviceToken(services, 'ccd_gw'),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
}

export async function citizenIdentity(services: Services, accessToken: string) {
  const response = await fetch(new URL(`${services.idam.pathname}/userinfo`, services.idam), {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200);
  const identity = (await response.json()) as { roles?: string[]; uid?: string; sub?: string };
  assert.deepEqual(identity.roles, ['citizen']);
  return identity;
}

export async function simulatorToken(services: Services, username: string): Promise<string> {
  const response = await fetch(new URL(`${services.idam.pathname}/token`, services.idam), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'cftlib',
      client_secret: 'cftlib',
      scope: 'openid profile roles',
      username,
      password: 'password',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200);
  const credentials = (await response.json()) as { access_token?: string };
  assert.ok(credentials.access_token);
  return credentials.access_token;
}
