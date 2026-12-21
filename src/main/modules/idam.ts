import config from 'config';
import * as oidc from 'openid-client';

export const callbackPath = '/auth/callback';

export interface SignInAttempt {
  state: string;
  nonce: string;
  verifier?: string;
}

export interface SignedInUser {
  subject: string;
  email: string;
  accessToken: string;
  idToken: string;
  expiresAt: number;
}

let discovery: Promise<oidc.Configuration> | undefined;

function localSimulator(): boolean {
  const issuer = new URL(config.get<string>('idam.issuer'));
  return (
    config.get<boolean>('localDevelopment') &&
    issuer.protocol === 'http:' &&
    isLoopback(issuer) &&
    issuer.pathname === '/o' &&
    !issuer.username &&
    !issuer.password &&
    !issuer.search &&
    !issuer.hash
  );
}

function isLoopback(url: URL): boolean {
  return ['localhost', '127.0.0.1'].includes(url.hostname);
}

export function idamBrowserOrigin(): string {
  const url = new URL(config.get<string>('idam.browserBaseUrl') || config.get<string>('idam.issuer'));
  if (url.protocol !== 'https:' && !(localSimulator() && url.protocol === 'http:' && isLoopback(url))) {
    throw new Error('Configure an HTTPS IDAM browser origin');
  }
  return url.origin;
}

function browserUrl(endpoint: URL): URL {
  const url = new URL(idamBrowserOrigin());
  url.pathname = endpoint.pathname;
  url.search = endpoint.search;
  return url;
}

function publicUrl(path: string): URL {
  const base = new URL(config.get<string>('publicUrl'));
  if (base.protocol !== 'https:' && !(localSimulator() && base.protocol === 'http:' && isLoopback(base))) {
    throw new Error('Configure an HTTPS DA Search public URL');
  }
  return new URL(path, base);
}

function client(): Promise<oidc.Configuration> {
  const issuer = new URL(config.get<string>('idam.issuer'));
  const local = localSimulator();
  const clientId = config.get<string>('idam.clientId');
  const clientSecret = config.get<string>('idam.clientSecret');
  if (
    (!local && (issuer.protocol !== 'https:' || clientId === 'cftlib' || clientSecret === 'cftlib')) ||
    !clientSecret
  ) {
    throw new Error('Configure an HTTPS IDAM issuer and DA Search OAuth client credentials');
  }
  return (discovery ??= oidc
    .discovery(
      issuer,
      clientId,
      {
        client_secret: clientSecret,
        id_token_signed_response_alg: 'RS256',
      },
      undefined,
      {
        execute: [...(local ? [oidc.allowInsecureRequests] : []), oidc.enableNonRepudiationChecks],
      }
    )
    .catch(error => {
      discovery = undefined;
      throw error;
    }));
}

function usePkce(settings: oidc.Configuration): boolean {
  return !localSimulator() || settings.serverMetadata().supportsPKCE('S256');
}

export async function beginSignIn(): Promise<{ attempt: SignInAttempt; redirect: URL }> {
  const settings = await client();
  const attempt: SignInAttempt = { state: oidc.randomState(), nonce: oidc.randomNonce() };
  const parameters = new URLSearchParams({
    redirect_uri: publicUrl(callbackPath).href,
    scope: 'openid profile roles',
    state: attempt.state,
    nonce: attempt.nonce,
  });
  if (usePkce(settings)) {
    attempt.verifier = oidc.randomPKCECodeVerifier();
    parameters.set('code_challenge', await oidc.calculatePKCECodeChallenge(attempt.verifier));
    parameters.set('code_challenge_method', 'S256');
  }
  return { attempt, redirect: browserUrl(oidc.buildAuthorizationUrl(settings, parameters)) };
}

export async function completeSignIn(query: string, attempt: SignInAttempt): Promise<SignedInUser> {
  const settings = await client();
  if (usePkce(settings) && !attempt.verifier) {
    throw new Error('Missing PKCE verifier for IDAM callback');
  }
  const url = publicUrl(callbackPath);
  url.search = query;
  const tokens = await oidc.authorizationCodeGrant(settings, url, {
    expectedState: attempt.state,
    expectedNonce: attempt.nonce,
    pkceCodeVerifier: attempt.verifier,
  });
  const claims = tokens.claims();
  if (!claims || !tokens.id_token) {
    throw new Error('IDAM did not return an ID token');
  }
  const email = typeof claims.email === 'string' ? claims.email : claims.sub;
  return {
    subject: claims.sub,
    email,
    accessToken: tokens.access_token,
    idToken: tokens.id_token,
    expiresAt: Math.min(claims.exp * 1000, Date.now() + (tokens.expiresIn() ?? 3600) * 1000),
  };
}

export async function endSignIn(idToken: string): Promise<URL> {
  return browserUrl(
    oidc.buildEndSessionUrl(await client(), {
      id_token_hint: idToken,
      post_logout_redirect_uri: publicUrl('/').href,
    })
  );
}
