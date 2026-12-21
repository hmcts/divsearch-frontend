import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';

import { Request, Router } from 'express';

import { HTTPError } from '../HttpError';
import { SignInAttempt, SignedInUser, beginSignIn, callbackPath, completeSignIn, endSignIn } from '../modules/idam';
import { sessionCookieName } from '../modules/session';

import { SerializeJourneyMutation, saveSession } from './session-mutation';
import { isEligible, journeyFor } from './state';

declare module 'express-session' {
  interface SessionData {
    signInAttempt?: SignInAttempt;
    user?: SignedInUser;
  }
}

export const loginPath = '/login';
export const logoutPath = '/logout';

export function newCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

export function activeUser(request: Request): SignedInUser | undefined {
  const user = request.session.user;
  return user && user.expiresAt > Date.now() ? user : undefined;
}

export function registerAuthRoutes(
  router: Router,
  resumePath: string,
  serialize: SerializeJourneyMutation,
  serializeWithCsrf: SerializeJourneyMutation
): void {
  router.get(
    loginPath,
    serialize(async (request, response) => {
      if (activeUser(request)) {
        response.redirect(303, resumePath);
        return;
      }

      const { attempt, redirect } = await beginSignIn().catch(() => {
        throw new HTTPError('Unable to start IDAM sign-in', 502);
      });
      request.session.signInAttempt = attempt;
      await saveSession(request);
      response.redirect(303, redirect.href);
    })
  );

  router.get(
    callbackPath,
    (request, _response, next) => {
      if (!request.session.signInAttempt) {
        throw new HTTPError('No eligible IDAM sign-in is in progress', 400);
      }
      next();
    },
    serialize(async (request, response) => {
      const { signInAttempt, user: previousUser } = request.session;
      const previousJourney = journeyFor(request);
      if (!signInAttempt || !isEligible(previousJourney)) {
        throw new HTTPError('No eligible IDAM sign-in is in progress', 400);
      }
      delete request.session.signInAttempt;
      await saveSession(request);
      const query = new URL(request.originalUrl, 'http://localhost').search;
      const user = await completeSignIn(query, signInAttempt).catch(() => {
        throw new HTTPError('IDAM sign-in could not be verified', 400);
      });

      await promisify(request.session.regenerate).call(request.session);
      const { hasCaseNumber, canPayOnline, finalisedAfter2015 } = previousJourney;
      request.session.copyRequest = { hasCaseNumber, canPayOnline, finalisedAfter2015 };
      request.session.user = user;
      request.session.csrfToken = newCsrfToken();
      if (previousUser?.subject === user.subject) {
        delete previousJourney.draftDiscoveryComplete;
        request.session.copyRequest = previousJourney;
      }
      await saveSession(request);
      response.redirect(303, resumePath);
    })
  );

  router.post(
    logoutPath,
    serializeWithCsrf(async (request, response) => {
      const idToken = request.session.user?.idToken;
      await promisify(request.session.destroy).call(request.session);
      response.clearCookie(sessionCookieName, { httpOnly: true, sameSite: 'lax', secure: request.secure });
      const redirect =
        idToken &&
        (await endSignIn(idToken).catch(() => {
          throw new HTTPError('The local session ended but IDAM sign-out could not be started', 502);
        }));
      response.redirect(303, redirect ? redirect.href : '/');
    })
  );
}
