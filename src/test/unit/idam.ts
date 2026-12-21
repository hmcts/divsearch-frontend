import type config from 'config';
import type * as oidc from 'openid-client';

import { mockConfig } from '../helpers/config';

jest.mock('config', () => ({ get: jest.fn() }));
jest.mock('openid-client', () => ({
  allowInsecureRequests: jest.fn(),
  enableNonRepudiationChecks: jest.fn(),
  discovery: jest.fn(),
  randomState: jest.fn(),
  randomNonce: jest.fn(),
  randomPKCECodeVerifier: jest.fn(),
  calculatePKCECodeChallenge: jest.fn(),
  buildAuthorizationUrl: jest.fn(),
  authorizationCodeGrant: jest.fn(),
  buildEndSessionUrl: jest.fn(),
}));

const state = 'test-state';
const nonce = 'test-nonce';
const verifier = 'test-pkce-verifier';
const callbackQuery = '?code=test-code&state=test-state';
const now = 1760000000000;
const deployedConfig = {
  localDevelopment: false,
  'idam.issuer': 'https://idam-api.example.test/o',
  'idam.browserBaseUrl': 'https://idam.example.test',
  'idam.clientId': 'divsearch-frontend',
  'idam.clientSecret': 'synthetic-client-secret',
  publicUrl: 'https://divsearch.example.test',
};
const localConfig = {
  localDevelopment: true,
  'idam.issuer': 'http://localhost:5062/o',
  'idam.browserBaseUrl': '',
  'idam.clientId': 'cftlib',
  'idam.clientSecret': 'cftlib',
  publicUrl: 'http://localhost:3100',
};

describe('IDAM client', () => {
  let idam: typeof import('../../main/modules/idam');
  let oidcClient: jest.Mocked<typeof oidc>;
  let configuration: typeof config;
  let supportsPKCE: jest.Mock<boolean, [string]>;

  beforeEach(() => {
    jest.isolateModules(() => {
      configuration = require('config');
      oidcClient = require('openid-client');
      idam = require('../../main/modules/idam');
    });
    mockConfig(configuration, localConfig);
    supportsPKCE = jest.fn().mockReturnValue(false);
    const settings = { serverMetadata: () => ({ supportsPKCE }) } as unknown as oidc.Configuration;
    oidcClient.discovery.mockResolvedValue(settings);
    oidcClient.randomState.mockReturnValue(state);
    oidcClient.randomNonce.mockReturnValue(nonce);
    oidcClient.randomPKCECodeVerifier.mockReturnValue(verifier);
    oidcClient.calculatePKCECodeChallenge.mockResolvedValue('test-challenge');
    oidcClient.buildAuthorizationUrl.mockImplementation(
      (_client, params) => new URL('http://localhost:5062/o/authorize?' + params.toString())
    );
    oidcClient.buildEndSessionUrl.mockImplementation(
      (_client, params) => new URL('http://localhost:5062/o/endSession?' + params?.toString())
    );
  });

  afterEach(() => jest.restoreAllMocks());

  function tokenResponse({
    email,
    includeClaims = true,
    idToken = 'test-id-token',
    expiresIn = 60,
    idTokenSeconds = 120,
  }: {
    email?: string;
    includeClaims?: boolean;
    idToken?: string;
    expiresIn?: number | null;
    idTokenSeconds?: number;
  } = {}): void {
    const claims = { sub: 'test-subject', email, exp: now / 1000 + idTokenSeconds };
    oidcClient.authorizationCodeGrant.mockResolvedValue({
      access_token: 'test-access-token',
      id_token: idToken,
      claims: () => (includeClaims ? claims : undefined),
      expiresIn: () => expiresIn ?? undefined,
    } as unknown as Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>);
  }

  test('requires S256 in deployment and sends the browser to the configured public IDAM origin', async () => {
    mockConfig(configuration, deployedConfig);

    const { attempt, redirect } = await idam.beginSignIn();

    expect(attempt).toEqual({ state, nonce, verifier });
    expect(oidcClient.discovery).toHaveBeenCalledWith(
      new URL(deployedConfig['idam.issuer']),
      'divsearch-frontend',
      { client_secret: 'synthetic-client-secret', id_token_signed_response_alg: 'RS256' },
      undefined,
      { execute: [oidcClient.enableNonRepudiationChecks] }
    );
    expect(redirect.origin).toBe('https://idam.example.test');
    expect(redirect.pathname).toBe('/o/authorize');
    expect(Object.fromEntries(redirect.searchParams)).toEqual({
      redirect_uri: 'https://divsearch.example.test/auth/callback',
      scope: 'openid profile roles',
      state,
      nonce,
      code_challenge: 'test-challenge',
      code_challenge_method: 'S256',
    });
  });

  test.each([false, true])('respects advertised S256 support in the loopback simulator (%s)', async supportsS256 => {
    supportsPKCE.mockReturnValue(supportsS256);

    const { attempt, redirect } = await idam.beginSignIn();

    expect(oidcClient.discovery).toHaveBeenCalledWith(
      new URL(localConfig['idam.issuer']),
      'cftlib',
      expect.any(Object),
      undefined,
      { execute: [oidcClient.allowInsecureRequests, oidcClient.enableNonRepudiationChecks] }
    );
    expect(supportsPKCE).toHaveBeenCalledWith('S256');
    expect(redirect.origin).toBe('http://localhost:5062');
    expect(redirect.searchParams.get('code_challenge_method')).toBe(supportsS256 ? 'S256' : null);
    expect(attempt.verifier).toBe(supportsS256 ? verifier : undefined);
  });

  test('passes state, nonce and verifier to the code grant and uses the shorter token expiry', async () => {
    mockConfig(configuration, deployedConfig);
    jest.spyOn(Date, 'now').mockReturnValue(now);
    tokenResponse({ email: 'citizen@example.test' });

    await expect(idam.completeSignIn(callbackQuery, { state, nonce, verifier })).resolves.toEqual({
      subject: 'test-subject',
      email: 'citizen@example.test',
      accessToken: 'test-access-token',
      idToken: 'test-id-token',
      expiresAt: now + 60000,
    });
    expect(oidcClient.authorizationCodeGrant).toHaveBeenCalledWith(
      expect.any(Object),
      new URL('https://divsearch.example.test/auth/callback' + callbackQuery),
      { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier }
    );
  });

  test('uses the subject when email is absent and caps the default expiry at the ID token’s expiry', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    tokenResponse({ expiresIn: null, idTokenSeconds: 120 });

    await expect(idam.completeSignIn(callbackQuery, { state, nonce })).resolves.toMatchObject({
      email: 'test-subject',
      expiresAt: now + 120000,
    });
  });

  test('limits the session to one hour when the access token omits expiry and the ID token lasts longer', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
    tokenResponse({ expiresIn: null, idTokenSeconds: 7200 });

    await expect(idam.completeSignIn(callbackQuery, { state, nonce })).resolves.toMatchObject({
      expiresAt: now + 3600000,
    });
  });

  test('stops a deployed callback before code exchange if its verifier is missing', async () => {
    mockConfig(configuration, deployedConfig);

    await expect(idam.completeSignIn(callbackQuery, { state, nonce })).rejects.toThrow('Missing PKCE verifier');
    expect(oidcClient.authorizationCodeGrant).not.toHaveBeenCalled();
  });

  test.each([{ includeClaims: false }, { idToken: '' }])('rejects incomplete ID token responses %p', async options => {
    tokenResponse(options);

    await expect(idam.completeSignIn(callbackQuery, { state, nonce })).rejects.toThrow('did not return an ID token');
  });

  test('propagates a code grant rejected by IDAM', async () => {
    const error = new Error('IDAM rejected the callback state');
    oidcClient.authorizationCodeGrant.mockRejectedValue(error);

    await expect(idam.completeSignIn(callbackQuery, { state, nonce })).rejects.toBe(error);
  });

  test('uses the public browser origin and the frontend return URL for sign-out', async () => {
    mockConfig(configuration, { ...deployedConfig, publicUrl: 'https://divsearch.example.test/preview/' });
    oidcClient.buildEndSessionUrl.mockImplementation((_client, params) => {
      return new URL(
        'https://idam-api.example.test/o/endSession?' + new URLSearchParams(params as Record<string, string>)
      );
    });

    const redirect = await idam.endSignIn('test-id-token');

    expect(redirect.origin).toBe('https://idam.example.test');
    expect(redirect.pathname).toBe('/o/endSession');
    expect(Object.fromEntries(redirect.searchParams)).toEqual({
      id_token_hint: 'test-id-token',
      post_logout_redirect_uri: 'https://divsearch.example.test/',
    });
  });

  test('shares successful discovery and retries after a discovery failure', async () => {
    oidcClient.discovery.mockRejectedValueOnce(new Error('IDAM unavailable'));
    await expect(idam.beginSignIn()).rejects.toThrow('IDAM unavailable');

    await idam.beginSignIn();
    await idam.endSignIn('test-id-token');

    expect(oidcClient.discovery).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['HTTP deployment issuer', { ...deployedConfig, 'idam.issuer': 'http://idam-api.example.test/o' }],
    ['simulator client in deployment', { ...deployedConfig, 'idam.clientId': 'cftlib' }],
    ['simulator secret in deployment', { ...deployedConfig, 'idam.clientSecret': 'cftlib' }],
    ['HTTP loopback in deployment', { ...localConfig, localDevelopment: false }],
    [
      'simulator credentials with an HTTPS loopback issuer',
      { ...localConfig, 'idam.issuer': 'https://localhost:5062/o' },
    ],
    ['missing client secret', { ...localConfig, 'idam.clientSecret': '' }],
    ['remote HTTP issuer in development', { ...localConfig, 'idam.issuer': 'http://idam-api.example.test/o' }],
    ['invalid simulator path', { ...localConfig, 'idam.issuer': 'http://localhost:5062/other' }],
    ['issuer with query', { ...localConfig, 'idam.issuer': 'http://localhost:5062/o?extra=1' }],
    ['issuer with fragment', { ...localConfig, 'idam.issuer': 'http://localhost:5062/o#extra' }],
    ['issuer with username', { ...localConfig, 'idam.issuer': 'http://test-user@localhost:5062/o' }],
    ['issuer with password only', { ...localConfig, 'idam.issuer': 'http://:test-value@localhost:5062/o' }],
  ])('rejects %s before contacting IDAM', async (_reason, settings) => {
    mockConfig(configuration, settings);

    await expect(idam.beginSignIn()).rejects.toThrow('Configure an HTTPS IDAM issuer');
    expect(oidcClient.discovery).not.toHaveBeenCalled();
  });

  test('requires HTTPS for the deployed browser and public URLs', async () => {
    mockConfig(configuration, {
      ...deployedConfig,
      'idam.browserBaseUrl': 'http://idam.example.test',
      publicUrl: 'http://divsearch.example.test',
    });

    expect(() => idam.idamBrowserOrigin()).toThrow('Configure an HTTPS IDAM browser origin');
    await expect(idam.beginSignIn()).rejects.toThrow('Configure an HTTPS DA Search public URL');
  });

  test('allows HTTP only at loopback browser and public origins in the simulator', async () => {
    mockConfig(configuration, {
      ...localConfig,
      'idam.browserBaseUrl': 'http://idam.example.test',
      publicUrl: 'http://divsearch.example.test',
    });

    expect(() => idam.idamBrowserOrigin()).toThrow('Configure an HTTPS IDAM browser origin');
    await expect(idam.beginSignIn()).rejects.toThrow('Configure an HTTPS DA Search public URL');
  });

  test('accepts the IPv4 loopback address for all three URLs in the simulator', async () => {
    mockConfig(configuration, {
      ...localConfig,
      'idam.issuer': 'http://127.0.0.1:5062/o',
      'idam.browserBaseUrl': 'http://127.0.0.1:5062',
      publicUrl: 'http://127.0.0.1:3100',
    });

    const { redirect } = await idam.beginSignIn();
    expect(redirect.origin).toBe('http://127.0.0.1:5062');
    expect(redirect.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:3100/auth/callback');
  });

  test('rejects other URL schemes even for the loopback simulator', async () => {
    mockConfig(configuration, {
      ...localConfig,
      'idam.browserBaseUrl': 'ftp://localhost:5062',
      publicUrl: 'ftp://localhost:3100',
    });

    expect(() => idam.idamBrowserOrigin()).toThrow('Configure an HTTPS IDAM browser origin');
    await expect(idam.beginSignIn()).rejects.toThrow('Configure an HTTPS DA Search public URL');
  });
});
