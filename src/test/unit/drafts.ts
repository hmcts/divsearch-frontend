import config from 'config';
import { TOTP } from 'otpauth';

import {
  DraftApiError,
  DraftServiceTokenUnavailable,
  cancelDraft,
  confirmCaseMatch,
  createDraft,
  getActiveDraft,
  getDraft,
  simulatePaymentSuccess,
  submitCaseSearch,
  usesCftlibPaymentSimulation,
} from '../../main/modules/drafts';
import { mockConfig } from '../helpers/config';
import { draftReference, draftStatus, finalOrderSource } from '../helpers/draft-fixtures';

jest.mock('config', () => ({ get: jest.fn() }));

const accessToken = 'test-access-token';
const serviceToken = 'test-service-token';
const caseApi = 'http://localhost:4013';
const s2sUrl = 'http://localhost:8489';
const referencePath = '/drafts/' + draftReference;
const searchId = '132e73e0-c53c-4b75-b28f-72581c2f115a';

function configure(overrides: Record<string, unknown> = {}): void {
  mockConfig(config, {
    caseApiUrl: caseApi,
    localDevelopment: true,
    's2s.url': s2sUrl,
    's2s.secret': '',
    's2s.microservice': 'divsearch_frontend',
    ...overrides,
  });
}

describe('Case API client', () => {
  let fetchRequest: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    configure();
    fetchRequest = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected HTTP request in the Case API test');
    });
  });

  afterEach(() => jest.restoreAllMocks());

  function respond(response: Response): void {
    fetchRequest.mockResolvedValueOnce(new Response(' ' + serviceToken + '\n')).mockResolvedValueOnce(response);
  }

  function caseRequest(): [string, RequestInit | undefined] {
    const [input, options] = fetchRequest.mock.calls[1]!;
    return [String(input), options];
  }

  test('leases S2S and creates an empty draft as the requester', async () => {
    respond(Response.json({ caseReference: draftReference }, { status: 201 }));

    await expect(createDraft(accessToken)).resolves.toBe(draftReference);
    const [leaseUrl, leaseOptions] = fetchRequest.mock.calls[0]!;
    expect(String(leaseUrl)).toBe(s2sUrl + '/lease');
    expect(leaseOptions).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ microservice: 'divsearch_frontend' }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(caseRequest()).toEqual([
      caseApi + '/drafts',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, ServiceAuthorization: serviceToken },
        body: undefined,
        redirect: 'error',
        signal: expect.any(AbortSignal),
      },
    ]);
  });

  test.each([
    [caseApi, true, true],
    ['http://127.0.0.1:24115', true, true],
    ['https://localhost:4013', true, false],
    ['http://case-api.example.test', true, false],
    [caseApi, false, false],
  ])('uses the workflow simulator only in local HTTP loopback mode (%s, %s)', (url, localDevelopment, expected) => {
    configure({ caseApiUrl: url, localDevelopment });
    expect(usesCftlibPaymentSimulation()).toBe(expected);
  });

  test('confirms the same request reaches Completed through the CFTLib-only action', async () => {
    respond(Response.json({ caseReference: draftReference, state: 'Completed' }));

    await expect(simulatePaymentSuccess(accessToken, draftReference)).resolves.toBeUndefined();
    expect(caseRequest()).toEqual([
      caseApi + referencePath + '/simulate-payment-success',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, ServiceAuthorization: serviceToken },
        body: undefined,
      }),
    ]);
  });

  test.each([
    null,
    { caseReference: '9999999999999999', state: 'Completed' },
    { caseReference: draftReference, state: 'AwaitingPayment' },
  ])('does not treat an unconfirmed simulation response as completed (%p)', async body => {
    respond(Response.json(body));

    await expect(simulatePaymentSuccess(accessToken, draftReference)).rejects.toThrow('did not confirm');
  });

  test('includes a one-time password for a configured S2S identity', async () => {
    const settings = {
      's2s.url': 'https://s2s.example.test',
      localDevelopment: false,
      's2s.secret': 'JBSWY3DPEHPK3PXP',
    };
    configure(settings);
    const timestamp = 1760000000000;
    jest.spyOn(Date, 'now').mockReturnValue(timestamp);
    const expectedPassword = new TOTP({ secret: settings['s2s.secret'], digits: 6, period: 30 }).generate({
      timestamp,
    });
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken)).resolves.toBeNull();
    const [url, options] = fetchRequest.mock.calls[0]!;
    expect(String(url)).toBe(settings['s2s.url'] + '/lease');
    expect(JSON.parse(options?.body as string)).toEqual({
      microservice: 'divsearch_frontend',
      oneTimePassword: expectedPassword,
    });
  });

  test('allows a passwordless S2S lease at the IPv4 loopback address in local mode', async () => {
    configure({ 's2s.url': 'http://127.0.0.1:8489' });
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken)).resolves.toBeNull();
    expect(fetchRequest.mock.calls[0]?.[0]).toEqual(new URL('http://127.0.0.1:8489/lease'));
  });

  test.each([
    ['deployed', { localDevelopment: false }],
    ['non-loopback', { 's2s.url': 'http://s2s.example.test' }],
    ['HTTPS', { 's2s.url': 'https://localhost:8489' }],
  ])('requires a secret outside the HTTP loopback simulator (%s)', async (_environment, settings) => {
    configure(settings);
    await expect(getActiveDraft(accessToken)).rejects.toBeInstanceOf(DraftServiceTokenUnavailable);
    expect(fetchRequest).not.toHaveBeenCalled();
  });

  test.each([
    ['non-success response', () => new Response('unavailable', { status: 503 })],
    ['empty token', () => new Response('   ')],
    [
      'transport failure',
      () => {
        throw new TypeError('socket closed');
      },
    ],
  ])('never calls the Case API after an S2S %s', async (_failure, lease) => {
    fetchRequest.mockImplementationOnce(async () => lease());

    const result = createDraft(accessToken);
    await expect(result).rejects.toBeInstanceOf(DraftServiceTokenUnavailable);
    await expect(result).rejects.toThrow('DA Search could not obtain a service token before contacting the Case API');
    expect(fetchRequest).toHaveBeenCalledTimes(1);
  });

  test('propagates the shared abort deadline through the lease and Case API request', async () => {
    const deadline = new AbortController();
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken, { signal: deadline.signal })).resolves.toBeNull();
    const signals = fetchRequest.mock.calls.map(([, options]) => options?.signal);
    expect(signals).toHaveLength(2);
    expect(signals.map(signal => signal?.aborted)).toEqual([false, false]);
    deadline.abort();
    expect(signals.map(signal => signal?.aborted)).toEqual([true, true]);
  });

  test('bounds the S2S lease and Case API request with separate deadlines', async () => {
    const s2sDeadline = new AbortController();
    const caseDeadline = new AbortController();
    const timeout = jest
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(s2sDeadline.signal)
      .mockReturnValueOnce(caseDeadline.signal);
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken)).resolves.toBeNull();
    expect(timeout.mock.calls).toEqual([[5000], [30000]]);
    expect(fetchRequest.mock.calls.map(([, options]) => options?.signal)).toEqual([
      s2sDeadline.signal,
      caseDeadline.signal,
    ]);
  });

  test.each([
    null,
    { caseReference: 1 },
    { caseReference: '1234' },
    { caseReference: `A${draftReference}` },
    { caseReference: `${draftReference}A` },
  ])('rejects an unconfirmed create response %p', async body => {
    respond(Response.json(body, { status: 201 }));

    await expect(createDraft(accessToken)).rejects.toThrow('invalid draft reference');
  });

  test('distinguishes a successful empty active search from an unexpected empty point read', async () => {
    respond(new Response(null, { status: 204 }));
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken)).resolves.toBeNull();
    expect(caseRequest()).toEqual([
      caseApi + '/drafts/active',
      expect.objectContaining({ method: 'GET', body: undefined }),
    ]);
    await expect(getDraft(accessToken, draftReference)).rejects.toMatchObject({ status: 204, code: undefined });
  });

  test('sends the validated restart candidate only as the active search exclusion parameter', async () => {
    respond(new Response(null, { status: 204 }));

    await expect(getActiveDraft(accessToken, { excludeCancelledReference: draftReference })).resolves.toBeNull();
    expect(caseRequest()).toEqual([
      caseApi + '/drafts/active?excludeCancelledReference=' + draftReference,
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer ' + accessToken, ServiceAuthorization: serviceToken },
        body: undefined,
      }),
    ]);
  });

  test.each([
    [503, 'ACTIVE_DRAFT_LOOKUP_UNAVAILABLE'],
    [403, undefined],
  ])('retains the status and any problem code for an active discovery %i response', async (status, code) => {
    respond(Response.json({ code }, { status }));

    const result = getActiveDraft(accessToken);
    await expect(result).rejects.toBeInstanceOf(DraftApiError);
    await expect(result).rejects.toMatchObject({ status, code });
    await expect(result).rejects.toThrow(`DA Search Case API returned status ${status}`);
  });

  test.each(['upstream gateway', JSON.stringify({ code: 123 })])(
    'keeps the status for an unrecognised error payload %s',
    async body => {
      respond(new Response(body, { status: 502 }));

      await expect(getActiveDraft(accessToken)).rejects.toMatchObject({ status: 502, code: undefined });
    }
  );

  test('propagates a Case API network failure after obtaining S2S', async () => {
    const error = new TypeError('upstream connection lost');
    fetchRequest.mockResolvedValueOnce(new Response(serviceToken)).mockRejectedValueOnce(error);

    await expect(createDraft(accessToken)).rejects.toBe(error);
    expect(fetchRequest).toHaveBeenCalledTimes(2);
  });

  test('reads a valid draft and rejects a point response for a different case', async () => {
    const status = draftStatus();
    respond(Response.json(status));
    respond(Response.json(draftStatus({ caseReference: '2234567890123456' })));

    await expect(getDraft(accessToken, draftReference)).resolves.toEqual(status);
    expect(caseRequest()).toEqual([
      caseApi + referencePath,
      expect.objectContaining({ method: 'GET', body: undefined }),
    ]);
    await expect(getDraft(accessToken, draftReference)).rejects.toThrow('different draft reference');
  });

  test.each([
    {
      action: 'record search',
      call: () => submitCaseSearch(accessToken, draftReference, { searchId, reference: finalOrderSource.reference }),
      path: '/case-searches',
      payload: { searchId, reference: finalOrderSource.reference },
      status: draftStatus({ latestSearch: { searchId, outcome: 'MATCHED', sourceCase: finalOrderSource } }),
    },
    {
      action: 'confirm match',
      call: () => confirmCaseMatch(accessToken, draftReference, searchId),
      path: '/confirm-case-match',
      payload: { searchId },
      status: draftStatus({ state: 'AwaitingPayment', sourceCase: finalOrderSource, canStartPayment: true }),
    },
    {
      action: 'cancel',
      call: () => cancelDraft(accessToken, draftReference),
      path: '/cancel',
      payload: undefined,
      status: draftStatus({ state: 'Cancelled', canCancel: false }),
    },
  ])('sends the exact $action request and preserves the returned status', async ({ call, path, payload, status }) => {
    respond(Response.json(status));

    await expect(call()).resolves.toEqual(status);
    expect(caseRequest()).toEqual([
      caseApi + referencePath + path,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          ServiceAuthorization: serviceToken,
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: 'error',
        signal: expect.any(AbortSignal),
      },
    ]);
  });

  test.each(['NO_MATCH', 'ERROR'] as const)('accepts %s as a recorded search without a source case', async outcome => {
    const status = draftStatus({ latestSearch: { searchId, outcome, sourceCase: null } });
    respond(Response.json(status));

    await expect(getActiveDraft(accessToken)).resolves.toEqual(status);
  });

  test('preserves the provider payment status for an active request', async () => {
    const status = draftStatus({ state: 'AwaitingPayment', paymentStatus: 'inProgress', canCancel: false });
    respond(Response.json(status));

    await expect(getActiveDraft(accessToken)).resolves.toEqual(status);
  });

  test.each([
    ['missing status', null],
    ['non-string draft reference', { ...draftStatus(), caseReference: Number(draftReference) }],
    ['invalid draft reference', { ...draftStatus(), caseReference: '123' }],
    ['prefixed draft reference', { ...draftStatus(), caseReference: `A${draftReference}` }],
    ['suffixed draft reference', { ...draftStatus(), caseReference: `${draftReference}A` }],
    ['unknown state', { ...draftStatus(), state: 'Missing' }],
    ['missing cancellation flag', { ...draftStatus(), canCancel: undefined }],
    ['invalid payment flag', { ...draftStatus(), canStartPayment: 'false' }],
    ['invalid payment status', { ...draftStatus(), paymentStatus: true }],
    ['invalid recorded source', { ...draftStatus(), sourceCase: { source: 'CCD_NFD' } }],
    ['missing latest search', { ...draftStatus(), latestSearch: undefined }],
    ['unknown source system', { ...draftStatus(), sourceCase: { reference: '123', source: 'UNKNOWN' } }],
    ['match without a source', { ...draftStatus(), latestSearch: { searchId, outcome: 'MATCHED', sourceCase: null } }],
    [
      'miss with a source',
      { ...draftStatus(), latestSearch: { searchId, outcome: 'NO_MATCH', sourceCase: finalOrderSource } },
    ],
    ['unknown outcome', { ...draftStatus(), latestSearch: { searchId, outcome: 'MISSING', sourceCase: null } }],
  ])('rejects a malformed active status with %s', async (_reason, body) => {
    respond(Response.json(body));

    await expect(getActiveDraft(accessToken)).rejects.toThrow('invalid draft status');
  });
});
