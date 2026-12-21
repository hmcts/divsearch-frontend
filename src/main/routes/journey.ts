import { randomUUID, timingSafeEqual } from 'node:crypto';

import { Application, Request, Response, Router } from 'express';

import { HTTPError } from '../HttpError';
import { en as accountContent } from '../content/account/content';
import { en as canPayOnlineContent } from '../content/can-pay-online/content';
import { en as cancelContent } from '../content/cancel-request/content';
import { en as caseNumberContent } from '../content/case-number/content';
import { en as commonContent } from '../content/common/content';
import { en as finalisedContent } from '../content/finalised-after-2015/content';
import { en as lookupContent } from '../content/lookup/content';
import { en as resumeContent } from '../content/resume-request/content';
import { en as reviewContent } from '../content/review/content';
import { en as signpostContent } from '../content/signpost/content';
import { activeUser, loginPath, logoutPath, newCsrfToken, registerAuthRoutes } from '../journey/auth-routes';
import { findSourceCase, normaliseReference } from '../journey/cases';
import { DraftRecoveryError, currentDraft, draftRecovery, draftRequestError } from '../journey/draft-recovery';
import { answerFrom, render } from '../journey/http';
import {
  account,
  canPayOnline,
  cancel,
  caseNumber,
  complete,
  confirmPayment,
  declined,
  download,
  finalised,
  lookup,
  match,
  payment,
  paymentDetails,
  resume,
  review,
  signpost,
} from '../journey/paths';
import {
  canCancel,
  guardPaymentMutation,
  paymentSimulationDestination,
  registerPaymentRoutes,
} from '../journey/payment-routes';
import { AuthenticatedMutation, SerializeJourneyMutation, saveSession } from '../journey/session-mutation';
import {
  Eligibility,
  Journey,
  eligibilityAnswered,
  journeyFor,
  migrateLegacyDraftProgress,
  resetRequestProgress,
} from '../journey/state';
import {
  CaseSearchRequest,
  DraftApiError,
  DraftStatus,
  cancelDraft,
  confirmCaseMatch,
  submitCaseSearch,
} from '../modules/drafts';
import { SignedInUser } from '../modules/idam';

const questions = [
  {
    path: caseNumber,
    back: '/',
    next: canPayOnline,
    field: 'hasCaseNumber',
    content: caseNumberContent,
  },
  {
    path: canPayOnline,
    back: caseNumber,
    next: finalised,
    field: 'canPayOnline',
    content: canPayOnlineContent,
  },
  {
    path: finalised,
    back: canPayOnline,
    next: account,
    field: 'finalisedAfter2015',
    content: finalisedContent,
  },
] satisfies {
  path: string;
  back: string;
  next: string;
  field: keyof Eligibility;
  content: { title: string; hint?: string; error: string };
}[];

const steps: { path: string; completed?: (journey: Journey, request: Request) => boolean }[] = [
  ...questions.map(question => ({
    path: question.path,
    completed: (journey: Journey) => eligibilityAnswered(journey, question.field),
  })),
  { path: account },
  { path: loginPath, completed: (_journey, request) => Boolean(activeUser(request)) },
  { path: resume, completed: journey => Boolean(journey.draftDiscoveryComplete) },
  { path: lookup },
  { path: match },
  { path: review },
  { path: payment },
  { path: cancel },
  { path: paymentDetails, completed: journey => Boolean(journey.reviewedSamplePayment) },
  { path: confirmPayment, completed: journey => Boolean(journey.applicationReference) },
  { path: complete },
  { path: download },
];

const signpostSources = new Set([...questions.map(question => question.path), lookup]);

function signpostFrom(source: string): string {
  return signpost + '?from=' + encodeURIComponent(source);
}

function summaryRow(key: string, text: string): { key: { text: string }; value: { text: string } } {
  return { key: { text: key }, value: { text } };
}

function firstIncompleteStep(request: Request, beforePath: string) {
  const beforeIndex = steps.findIndex(step => step.path === beforePath);
  if (beforeIndex < 1) {
    return undefined;
  }
  const journey = journeyFor(request);
  return steps.slice(0, beforeIndex).find(step => step.completed && !step.completed(journey, request));
}

function validCsrf(request: Request): boolean {
  const token = request.session.csrfToken;
  const supplied = answerFrom(request, '_csrf');
  return Boolean(
    token && /^[a-f0-9]{64}$/.test(supplied) && timingSafeEqual(Buffer.from(supplied), Buffer.from(token))
  );
}

function showRecoveryFailure(response: Response, error: unknown): void {
  if (!(error instanceof DraftRecoveryError)) {
    throw error;
  }
  const reason = error.reason;
  const status = reason === 'ineligible' ? 403 : 503;
  render(response, 'resume-request', resumeContent, { reason }, {}, status);
}

function resumeDestination(draft: DraftStatus | null, journey: Journey): string {
  if (draft?.state === 'AwaitingPayment') {
    return payment;
  }
  return draft?.latestSearch?.outcome === 'MATCHED' && !searchNeedsResolution(journey) ? review : lookup;
}

async function attachRecoveredDraft(request: Request, draft: DraftStatus | null): Promise<void> {
  const journey = journeyFor(request);
  if (journey.draftReference !== draft?.caseReference) {
    resetRequestProgress(journey);
  }
  if (draft && draft.caseReference !== journey.cancelledCaseReference) {
    delete journey.cancelledCaseReference;
  }
  if (draft) {
    delete journey.completedCaseReference;
  }
  journey.draftReference = draft?.caseReference;
  journey.draftDiscoveryComplete = true;
  await saveSession(request);
}

function searchNeedsResolution(journey: Journey): boolean {
  return Boolean(journey.pendingSearch || journey.searchRecordingRejected);
}

function retryableSearch(journey: Journey): CaseSearchRequest | undefined {
  const pending = journey.pendingSearch;
  return pending && 'reference' in pending ? pending : undefined;
}

function lookupBack(journey: Journey): string {
  return journey.completedCaseReference ? finalised : account;
}

async function searchOnDraft(
  request: Request,
  response: Response,
  user: SignedInUser,
  draftReference: string,
  search: CaseSearchRequest
): Promise<void> {
  const journey = journeyFor(request);
  let draft: DraftStatus;
  try {
    draft = await submitCaseSearch(user.accessToken, draftReference, search);
  } catch (error) {
    if (error instanceof DraftApiError && [400, 404, 409].includes(error.status)) {
      delete journey.pendingSearch;
      journey.searchRecordingRejected = true;
      await saveSession(request);
      if (error.status === 404) {
        throw draftRequestError(error, 'DA Search could not search on the current request');
      }
    }
    response.redirect(303, lookup);
    return;
  }

  delete journey.pendingSearch;
  await saveSession(request);
  const result = draft.latestSearch;
  if (draft.state !== 'Draft') {
    response.redirect(303, payment);
  } else if (result?.searchId !== search.searchId) {
    response.redirect(303, lookup);
  } else {
    const destination =
      result.outcome === 'MATCHED' ? review : result.outcome === 'NO_MATCH' ? signpostFrom(lookup) : lookup;
    response.redirect(303, destination);
  }
}

export default function registerJourney(app: Application): void {
  const router = Router();
  const lockMutation = app.locals.serializeJourneyMutation as SerializeJourneyMutation;
  const serialize: SerializeJourneyMutation = handler =>
    lockMutation(async (request, response) => {
      migrateLegacyDraftProgress(request);
      await handler(request, response);
    });
  const serializeWithCsrf: SerializeJourneyMutation = handler =>
    serialize(async (request, response) => {
      if (!validCsrf(request)) {
        response.status(403).render('error');
        return;
      }
      await handler(request, response);
    });
  const mutate: AuthenticatedMutation = handler =>
    serializeWithCsrf(async (request, response) => {
      const user = activeUser(request);
      const missing = firstIncompleteStep(request, lookup);
      if (missing || !user) {
        response.redirect(303, missing?.path ?? loginPath);
        return;
      }
      await handler(request, response, user);
    });
  const mutateBeforePayment = guardPaymentMutation(mutate);
  const paths = [...steps.map(step => step.path), signpost, declined, logoutPath];

  router.use(paths, (request, response, next) => {
    const token = (request.session.csrfToken ??= newCsrfToken());
    if (request.method === 'POST' && !validCsrf(request)) {
      response.status(403).render('error');
      return;
    }
    response.locals.csrfToken = token;
    response.locals.signedIn = Boolean(request.session.user);
    next();
  });

  router.use((request, response, next) => {
    const currentPath = request.path.toLowerCase().replace(/\/$/, '');
    const destination = currentPath === declined ? confirmPayment : currentPath;
    const missing = firstIncompleteStep(request, destination);
    if (missing) {
      response.redirect(303, missing.path);
      return;
    }
    next();
  });

  registerPaymentRoutes(router, mutate, serializeWithCsrf);

  questions.forEach((question, index) => {
    router.get(question.path, (request, response) => {
      render(response, 'question', question.content, {
        back: question.back,
        answer: journeyFor(request)[question.field],
      });
    });

    router.post(
      question.path,
      serializeWithCsrf(async (request, response) => {
        const missing = firstIncompleteStep(request, question.path);
        if (missing) {
          response.redirect(303, missing.path);
          return;
        }
        const journey = journeyFor(request);
        const answer = answerFrom(request, 'answer');
        if (answer !== 'yes' && answer !== 'no') {
          render(
            response,
            'question',
            question.content,
            { back: question.back, answer: journey[question.field] },
            { answer: question.content.error }
          );
          return;
        }

        const earlierAnswers: Eligibility = {};
        for (const earlier of questions.slice(0, index)) {
          earlierAnswers[earlier.field] = journey[earlier.field];
        }
        for (const key of questions.map(item => item.field)) {
          delete journey[key];
        }
        Object.assign(journey, earlierAnswers, { [question.field]: answer });
        await saveSession(request);
        const next =
          question.next === account && journey.completedCaseReference && activeUser(request) ? resume : question.next;
        response.redirect(303, answer === 'yes' ? next : signpostFrom(question.path));
      })
    );
  });

  router.get(account, (_request, response) => {
    render(response, 'account', accountContent, { back: finalised });
  });

  registerAuthRoutes(router, resume, serialize, serializeWithCsrf);

  router.get(
    resume,
    serialize(async (request, response) => {
      const missing = firstIncompleteStep(request, resume);
      const user = activeUser(request);
      if (missing || !user) {
        response.redirect(303, missing?.path ?? loginPath);
        return;
      }
      const journey = journeyFor(request);
      const simulationDestination = paymentSimulationDestination(user, journey);
      if (simulationDestination) {
        journey.draftDiscoveryComplete = true;
        await saveSession(request);
        response.redirect(303, simulationDestination);
        return;
      }
      try {
        const draft = await draftRecovery.recover(user.accessToken, {
          draftReference: journey.draftReference,
          completedCaseReference: journey.completedCaseReference,
        });
        await attachRecoveredDraft(request, draft);
        response.redirect(303, resumeDestination(draft, journeyFor(request)));
      } catch (error) {
        delete journey.draftDiscoveryComplete;
        await saveSession(request);
        showRecoveryFailure(response, error);
      }
    })
  );

  router.get(lookup, async (request, response) => {
    const journey = journeyFor(request);
    const pendingSearch = retryableSearch(journey);
    const searchRecordingRejected = journey.searchRecordingRejected || Boolean(journey.pendingSearch && !pendingSearch);
    const draft = await currentDraft(request).catch((error: HTTPError) => {
      if (pendingSearch && error.status === 502) {
        return undefined;
      }
      throw error;
    });
    if (draft && draft.state !== 'Draft') {
      response.redirect(303, payment);
      return;
    }
    render(response, 'lookup', lookupContent, {
      back: lookupBack(journey),
      reference: searchRecordingRejected
        ? undefined
        : findSourceCase(draft?.latestSearch?.sourceCase ?? null)?.reference,
      pendingSearch: pendingSearch?.searchId,
      searchRecordingRejected,
      lookupError: !pendingSearch && !searchRecordingRejected && draft?.latestSearch?.outcome === 'ERROR',
    });
  });

  router.post(
    lookup,
    mutateBeforePayment(async (request, response, user) => {
      const journey = journeyFor(request);
      const pendingSearch = retryableSearch(journey);
      const retrySearch = answerFrom(request, 'retrySearch');
      if (pendingSearch || retrySearch) {
        if (!journey.draftReference || !pendingSearch || retrySearch !== pendingSearch.searchId) {
          response.redirect(303, lookup);
          return;
        }
        // CCD authorises the citizen event. The Case API can acknowledge an already-saved search.
        await searchOnDraft(request, response, user, journey.draftReference, pendingSearch);
        return;
      }

      const draft = await currentDraft(request);
      if (draft && draft.state !== 'Draft') {
        response.redirect(303, payment);
        return;
      }
      const reference = answerFrom(request, 'reference');
      const normalizedReference = normaliseReference(reference);
      const tooLong = reference.length > 64;
      if (tooLong || !normalizedReference) {
        render(
          response,
          'lookup',
          lookupContent,
          { back: lookupBack(journey), reference },
          { reference: tooLong ? lookupContent.errors.tooLong : lookupContent.errors.required }
        );
        return;
      }

      let draftReference = draft?.caseReference;
      if (!draftReference) {
        try {
          const result = await draftRecovery.findOrCreate(user.accessToken, journey);
          if ('draft' in result) {
            await attachRecoveredDraft(request, result.draft);
            response.redirect(303, resumeDestination(result.draft, journeyFor(request)));
            return;
          }
          draftReference = result.reference;
        } catch (error) {
          if (error instanceof DraftRecoveryError && error.reason === 'createUnavailable') {
            render(response, 'lookup', lookupContent, {
              back: lookupBack(journey),
              reference,
              workflowUnavailable: true,
            });
            return;
          }
          // Direct entry to the lookup must pass recovery again before offering a new search.
          delete journey.draftDiscoveryComplete;
          await saveSession(request);
          showRecoveryFailure(response, error);
          return;
        }

        journey.draftReference = draftReference;
        delete journey.cancelledCaseReference;
        delete journey.completedCaseReference;
        journey.draftDiscoveryComplete = true;
        await saveSession(request);
      }
      const search = { searchId: randomUUID(), reference: normalizedReference };
      resetRequestProgress(journey);
      journey.pendingSearch = search;
      await saveSession(request);
      await searchOnDraft(request, response, user, draftReference, search);
    })
  );

  router.get(match, (_request, response) => response.redirect(303, review));

  router.get(signpost, (request, response) => {
    const from = request.query.from;
    render(response, 'signpost', signpostContent, {
      back: typeof from === 'string' && signpostSources.has(from) ? from : caseNumber,
    });
  });

  router.get(review, async (request, response) => {
    const draft = await currentDraft(request);
    const journey = journeyFor(request);
    if (draft?.state === 'Cancelled') {
      response.redirect(303, payment);
      return;
    }
    if (!draft || (draft.state === 'Draft' && searchNeedsResolution(journey))) {
      response.redirect(303, lookup);
      return;
    }
    const readOnly = draft.state !== 'Draft';
    const search = draft.latestSearch;
    const record = findSourceCase(readOnly ? draft.sourceCase : (search?.sourceCase ?? null));
    if (!record && readOnly) {
      throw new HTTPError('DA Search could not load the confirmed case details', 502);
    }
    if (!record) {
      response.redirect(303, lookup);
      return;
    }

    const { caseLabels, documents, namesOnCase } = commonContent;
    const { contactLabels } = reviewContent;
    render(response, 'review', reviewContent, {
      back: readOnly ? payment : lookup,
      readOnly,
      searchId: search?.searchId,
      caseRows: [
        summaryRow(caseLabels.reference, record.reference),
        summaryRow(caseLabels.document, documents[record.document]),
        summaryRow(caseLabels.names, namesOnCase(record.firstName, record.lastName, record.respondent)),
        summaryRow(caseLabels.finalisedOn, record.finalisedOn),
      ],
      contactRows: [
        summaryRow(contactLabels.firstName, record.firstName),
        summaryRow(contactLabels.lastName, record.lastName),
        summaryRow(contactLabels.email, activeUser(request)?.email ?? ''),
      ],
    });
  });

  router.post(
    review,
    mutateBeforePayment(async (request, response, user) => {
      const draft = await currentDraft(request);
      const journey = journeyFor(request);
      if (!draft) {
        response.redirect(303, lookup);
        return;
      }
      if (draft.state !== 'Draft') {
        response.redirect(303, payment);
        return;
      }
      const search = draft.latestSearch;
      if (
        searchNeedsResolution(journey) ||
        search?.outcome !== 'MATCHED' ||
        answerFrom(request, 'searchId') !== search.searchId
      ) {
        response.redirect(303, review);
        return;
      }
      const prepared = await confirmCaseMatch(user.accessToken, draft.caseReference, search.searchId).catch(error => {
        if (error instanceof DraftApiError && error.status === 409) {
          return undefined;
        }
        throw draftRequestError(error, 'DA Search could not confirm the request was prepared');
      });
      if (prepared && prepared.state !== 'AwaitingPayment') {
        throw new HTTPError('DA Search returned an unexpected payment preparation state', 502);
      }
      response.redirect(303, prepared ? payment : review);
    })
  );

  router.get(cancel, async (request, response) => {
    const draft = await currentDraft(request);
    if (!draft || (!canCancel(draft, journeyFor(request)) && draft.state !== 'Cancelled')) {
      response.redirect(303, payment);
      return;
    }
    render(response, 'cancel-request', cancelContent, {
      back: payment,
      caseReference: draft.caseReference,
      cancelled: draft.state === 'Cancelled',
    });
  });

  router.post(
    cancel,
    mutateBeforePayment(async (request, response, user) => {
      const draft = await currentDraft(request);
      if (
        !draft ||
        answerFrom(request, 'caseReference') !== draft.caseReference ||
        (!canCancel(draft, journeyFor(request)) && draft.state !== 'Cancelled')
      ) {
        response.redirect(303, payment);
        return;
      }

      const cancelled =
        draft.state === 'Cancelled'
          ? draft
          : await cancelDraft(user.accessToken, draft.caseReference).catch(error => {
              if (error instanceof DraftApiError && error.status === 409) {
                return undefined;
              }
              throw draftRequestError(error, 'DA Search could not confirm the request was cancelled');
            });
      if (!cancelled) {
        response.redirect(303, payment);
        return;
      }
      if (cancelled.state !== 'Cancelled') {
        throw new HTTPError('DA Search returned an unexpected cancellation state', 502);
      }
      const journey = journeyFor(request);
      delete journey.draftReference;
      resetRequestProgress(journey);
      journey.cancelledCaseReference = cancelled.caseReference;
      await saveSession(request);
      response.redirect(303, lookup);
    })
  );

  app.use(router);
}
