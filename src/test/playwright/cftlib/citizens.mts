import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Citizen = Readonly<{ email: string; password: string }>;
type Citizens = Readonly<{ primary: Citizen; other: Citizen }>;
export type ProvisionedCitizen = Citizen & Readonly<{ uid: string }>;

function localUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('CFTLib identity checks require loopback services');
  }
  return url;
}

async function cftlibAccessToken(issuer: URL, citizen: Citizen): Promise<string> {
  const token = await fetch(new URL('/o/token', issuer), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'cftlib',
      client_secret: 'cftlib',
      scope: 'openid profile roles',
      username: citizen.email,
      password: citizen.password,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const credentials = (await token.json().catch(() => null)) as { access_token?: unknown } | null;
  if (token.status !== 200 || typeof credentials?.access_token !== 'string') {
    throw new Error(`Local CFTLib citizen login verification failed (${token.status})`);
  }
  return credentials.access_token;
}

export async function assertNoActiveCftlibDraft(
  idamIssuer: string,
  citizen: Citizen,
  caseApiUrl: string,
  s2sUrl: string
): Promise<void> {
  const issuer = localUrl(idamIssuer);
  const caseApi = localUrl(caseApiUrl);
  const s2s = localUrl(s2sUrl);
  const lease = await fetch(new URL('/lease', s2s), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ microservice: 'divsearch_frontend' }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (lease.status !== 200) {
    throw new Error(`Local CFTLib S2S lease failed (${lease.status})`);
  }
  const serviceToken = (await lease.text()).trim();
  if (!serviceToken) {
    throw new Error('Local CFTLib S2S lease was empty');
  }
  const active = await fetch(new URL('/drafts/active', caseApi), {
    headers: {
      authorization: `Bearer ${await cftlibAccessToken(issuer, citizen)}`,
      serviceauthorization: serviceToken,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (active.status !== 204) {
    throw new Error(`Seeded CFTLib citizen has an active draft or the active index is unavailable (${active.status})`);
  }
}

export function dynamicCftlibCitizens(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) {
    return defaultValue;
  }
  if (value === '0') {
    return false;
  }
  if (value === '1') {
    return true;
  }
  throw new Error('DA_CFTLIB_DYNAMIC_CITIZENS must be 0 or 1');
}

export async function verifyCftlibCitizen(
  idamIssuer: string,
  citizen: Citizen,
  expectedUid?: string
): Promise<ProvisionedCitizen> {
  const issuer = localUrl(idamIssuer);
  const options = { redirect: 'error' as const, signal: AbortSignal.timeout(10_000) };
  const userinfo = await fetch(new URL('/o/userinfo', issuer), {
    ...options,
    headers: { authorization: `Bearer ${await cftlibAccessToken(issuer, citizen)}` },
  });
  const identity = (await userinfo.json().catch(() => null)) as {
    uid?: unknown;
    sub?: unknown;
    roles?: unknown;
  } | null;
  if (
    userinfo.status !== 200 ||
    typeof identity?.uid !== 'string' ||
    !identity.uid ||
    (expectedUid && identity.uid !== expectedUid) ||
    identity.sub !== citizen.email ||
    !Array.isArray(identity.roles) ||
    identity.roles.length !== 1 ||
    identity.roles[0] !== 'citizen'
  ) {
    throw new Error('Local CFTLib citizen identity verification failed');
  }
  return { ...citizen, uid: identity.uid };
}

// bootWithCCD seeds these two citizens; the local provisioner creates fresh actors when needed.
export function cftlibCitizens(env: NodeJS.ProcessEnv = process.env): Citizens {
  const primary = (env.CFTLIB_CITIZEN_EMAIL ?? 'divsearch-citizen@example.com').trim().toLowerCase();
  const other = (env.CFTLIB_SECOND_CITIZEN_EMAIL ?? 'divsearch-other-citizen@example.com').trim().toLowerCase();
  if (!primary || !other || primary === other) {
    throw new Error('Signed CFTLib journeys require two distinct provisioned citizens');
  }
  return { primary: { email: primary, password: 'password' }, other: { email: other, password: 'password' } };
}

// One signed run owns both fixed users and their CCD drafts for the duration of the process.
export function acquireCftlibCitizenLease(idamIssuer: string, directory = tmpdir()): () => void {
  const issuer = new URL(idamIssuer);
  if (issuer.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(issuer.hostname)) {
    throw new Error('Signed CFTLib fixture leasing requires a loopback IDAM issuer');
  }
  const stack = `http://localhost:${issuer.port || '80'}`;
  const key = createHash('sha256').update(stack).digest('hex').slice(0, 16);
  const file = join(directory, `da-cftlib-citizens-${key}.lock`);
  const owner = randomUUID();
  let descriptor: number;
  try {
    descriptor = openSync(file, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw Object.assign(new Error('Signed CFTLib citizens are already in use on this local IDAM stack'), {
        cause: error,
      });
    }
    throw error;
  }
  try {
    writeFileSync(descriptor, owner);
  } catch (error) {
    unlinkSync(file);
    throw error;
  } finally {
    closeSync(descriptor);
  }
  let released = false;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    process.off('exit', release);
    try {
      if (readFileSync(file, 'utf8') === owner) {
        unlinkSync(file);
      }
    } catch {
      // A missing or replaced lock is not ours to remove.
    }
  };
  process.once('exit', release);
  return release;
}

export async function provisionCftlibCitizen(idamIssuer: string): Promise<ProvisionedCitizen> {
  const issuer = new URL(idamIssuer);
  if (issuer.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(issuer.hostname)) {
    throw new Error('Dynamic CFTLib citizens require a loopback IDAM issuer');
  }
  const email = `da-citizen-${randomUUID()}@example.com`;
  const password = 'password';
  const options = { redirect: 'error' as const, signal: AbortSignal.timeout(10_000) };
  const created = await fetch(new URL('/testing-support/accounts', issuer), {
    ...options,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      forename: 'DA',
      surname: 'Synthetic',
      roles: [{ code: 'citizen' }],
      quickLogin: true,
      quickLoginLabel: 'DA synthetic citizen',
    }),
  });
  const added = (await created.json().catch(() => null)) as { uuid?: unknown } | null;
  if (created.status !== 200 || typeof added?.uuid !== 'string' || !added.uuid) {
    throw new Error(`Local CFTLib citizen provisioning failed (${created.status})`);
  }
  return verifyCftlibCitizen(idamIssuer, { email, password }, added.uuid);
}

export async function provisionCftlibCitizenPair(idamIssuer: string): Promise<{
  primary: ProvisionedCitizen;
  other: ProvisionedCitizen;
}> {
  const primary = await provisionCftlibCitizen(idamIssuer);
  const other = await provisionCftlibCitizen(idamIssuer);
  if (primary.email === other.email || primary.uid === other.uid) {
    throw new Error('Signed CFTLib isolation requires two distinct IDAM identities');
  }
  return { primary, other };
}
