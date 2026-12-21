import config from 'config';
import { TOTP } from 'otpauth';

function requestTimeout(milliseconds: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(milliseconds);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

async function leaseServiceToken(signal?: AbortSignal): Promise<string> {
  const microservice = config.get<string>('s2s.microservice');
  const secret = config.get<string>('s2s.secret');
  const s2sUrl = new URL(config.get<string>('s2s.url'));
  const localSimulator =
    config.get<boolean>('localDevelopment') &&
    s2sUrl.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(s2sUrl.hostname);
  if (!secret && !localSimulator) {
    throw new Error('Configure the DA Search S2S secret');
  }
  const oneTimePassword = secret ? new TOTP({ secret, digits: 6, period: 30 }).generate() : undefined;
  const response = await fetch(new URL('/lease', s2sUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ microservice, oneTimePassword }),
    redirect: 'error',
    signal: requestTimeout(5000, signal),
  });
  if (!response.ok) {
    throw new Error(`S2S token lease failed with status ${response.status}`);
  }
  const token = (await response.text()).trim();
  if (!token) {
    throw new Error('The S2S provider returned an empty token');
  }
  return token;
}

const sources = ['CCD_DIVORCE', 'CCD_NFD', 'FAMILYMAN'] as const;
const states = ['Draft', 'AwaitingPayment', 'Cancelled', 'Completed', 'Submitted'] as const;

export interface SourceCase {
  reference: string;
  source: (typeof sources)[number];
}

export interface CaseSearchRequest {
  searchId: string;
  reference: string;
}

export type CaseSearch = { searchId: string } & (
  { outcome: 'MATCHED'; sourceCase: SourceCase } | { outcome: 'NO_MATCH' | 'ERROR'; sourceCase: null }
);

export interface DraftStatus {
  caseReference: string;
  state: (typeof states)[number];
  sourceCase: SourceCase | null;
  latestSearch: CaseSearch | null;
  paymentStatus: string | null;
  canCancel: boolean;
  canStartPayment: boolean;
}

export class DraftApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string
  ) {
    super(`DA Search Case API returned status ${status}`);
  }
}

export class DraftServiceTokenUnavailable extends Error {
  constructor() {
    super('DA Search could not obtain a service token before contacting the Case API');
  }
}

async function draftRequest(
  accessToken: string,
  path: string,
  method: 'GET' | 'POST',
  successStatus: number,
  payload?: object,
  options: { allowNoContent?: boolean; signal?: AbortSignal } = {}
): Promise<unknown> {
  const url = new URL(path, config.get<string>('caseApiUrl'));
  const serviceToken = await leaseServiceToken(options.signal).catch(() => {
    throw new DraftServiceTokenUnavailable();
  });
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ServiceAuthorization: serviceToken,
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: 'error',
    signal: requestTimeout(30000, options.signal),
  });
  if (options.allowNoContent && response.status === 204) {
    return undefined;
  }
  if (response.status !== successStatus) {
    const problem = (await response.json().catch(() => null)) as { code?: unknown } | null;
    throw new DraftApiError(response.status, typeof problem?.code === 'string' ? problem.code : undefined);
  }
  return response.json();
}

export async function createDraft(accessToken: string): Promise<string> {
  const body = (await draftRequest(accessToken, '/drafts', 'POST', 201)) as { caseReference?: unknown } | null;
  if (typeof body?.caseReference !== 'string' || !/^\d{16}$/.test(body.caseReference)) {
    throw new Error('DA Search Case API returned an invalid draft reference');
  }
  return body.caseReference;
}

function isSourceCase(sourceCase: SourceCase | undefined): boolean {
  return typeof sourceCase?.reference === 'string' && sources.includes(sourceCase.source);
}

function isCaseSearch(search: CaseSearch | undefined): boolean {
  return (
    typeof search?.searchId === 'string' &&
    (search.outcome === 'MATCHED'
      ? isSourceCase(search.sourceCase)
      : (search.outcome === 'NO_MATCH' || search.outcome === 'ERROR') && search.sourceCase === null)
  );
}

async function draftStatus(
  accessToken: string,
  reference: string,
  action?: 'case-searches' | 'confirm-case-match' | 'cancel',
  payload?: object
): Promise<DraftStatus> {
  const path = '/drafts/' + encodeURIComponent(reference) + (action ? '/' + action : '');
  const body = (await draftRequest(accessToken, path, action ? 'POST' : 'GET', 200, payload)) as DraftStatus | null;
  const draft = requireDraftStatus(body);
  if (draft.caseReference !== reference) {
    throw new Error('DA Search Case API returned a different draft reference');
  }
  return draft;
}

function requireDraftStatus(body: DraftStatus | null): DraftStatus {
  if (
    !body ||
    typeof body.caseReference !== 'string' ||
    !/^\d{16}$/.test(body.caseReference) ||
    !states.includes(body.state) ||
    typeof body.canCancel !== 'boolean' ||
    typeof body.canStartPayment !== 'boolean' ||
    (body.paymentStatus !== null && typeof body.paymentStatus !== 'string') ||
    (body.sourceCase !== null && !isSourceCase(body.sourceCase)) ||
    (body.latestSearch !== null && !isCaseSearch(body.latestSearch))
  ) {
    throw new Error('DA Search Case API returned an invalid draft status');
  }
  return body;
}

export async function getActiveDraft(
  accessToken: string,
  { signal, excludeCancelledReference }: { signal?: AbortSignal; excludeCancelledReference?: string } = {}
): Promise<DraftStatus | null> {
  const search = excludeCancelledReference ? '?' + new URLSearchParams({ excludeCancelledReference }).toString() : '';
  const body = (await draftRequest(accessToken, '/drafts/active' + search, 'GET', 200, undefined, {
    allowNoContent: true,
    signal,
  })) as DraftStatus | null | undefined;
  return body === undefined ? null : requireDraftStatus(body);
}

export function getDraft(accessToken: string, reference: string): Promise<DraftStatus> {
  return draftStatus(accessToken, reference);
}

export function submitCaseSearch(
  accessToken: string,
  draftReference: string,
  { searchId, reference }: CaseSearchRequest
): Promise<DraftStatus> {
  return draftStatus(accessToken, draftReference, 'case-searches', { searchId, reference });
}

export function confirmCaseMatch(accessToken: string, reference: string, searchId: string): Promise<DraftStatus> {
  return draftStatus(accessToken, reference, 'confirm-case-match', { searchId });
}

export function cancelDraft(accessToken: string, reference: string): Promise<DraftStatus> {
  return draftStatus(accessToken, reference, 'cancel');
}

export function usesCftlibPaymentSimulation(): boolean {
  const api = new URL(config.get<string>('caseApiUrl'));
  return (
    config.get<boolean>('localDevelopment') &&
    api.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(api.hostname)
  );
}

export async function simulatePaymentSuccess(accessToken: string, reference: string): Promise<void> {
  const path = '/drafts/' + encodeURIComponent(reference) + '/simulate-payment-success';
  const body = (await draftRequest(accessToken, path, 'POST', 200)) as {
    caseReference?: unknown;
    state?: unknown;
  } | null;
  if (body?.caseReference !== reference || body.state !== 'Completed') {
    throw new Error('DA Search Case API did not confirm the request was completed');
  }
}
