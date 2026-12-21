import { randomUUID } from 'node:crypto';

import * as idam from '../../main/modules/idam';

import { idamLogin, idamLogout } from './forms';

export function signedInUser(overrides: Partial<idam.SignedInUser> = {}): idam.SignedInUser {
  return {
    subject: randomUUID(),
    email: 'jordan@example.com',
    accessToken: 'access-token',
    idToken: 'id-token',
    expiresAt: Date.now() + 60000,
    ...overrides,
  };
}

export function mockSignIn(): void {
  jest.spyOn(idam, 'beginSignIn').mockResolvedValue({
    attempt: { state: 'state', nonce: 'nonce', verifier: 'verifier' },
    redirect: new URL(idamLogin),
  });
  jest.spyOn(idam, 'completeSignIn').mockResolvedValue(signedInUser());
  jest.spyOn(idam, 'endSignIn').mockResolvedValue(new URL(idamLogout));
}
