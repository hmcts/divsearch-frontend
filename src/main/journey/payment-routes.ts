import { join } from 'node:path';

import { Request, Response, Router } from 'express';

import { HTTPError } from '../HttpError';
import { en as commonContent } from '../content/common/content';
import { en as completeContent } from '../content/complete/content';
import { en as confirmPaymentContent } from '../content/confirm-payment/content';
import { en as declinedContent } from '../content/declined/content';
import { en as downloadContent } from '../content/download/content';
import { en as paymentDetailsContent } from '../content/payment-details/content';
import { en as paymentContent } from '../content/payment-start/content';
import { DraftApiError, DraftStatus, simulatePaymentSuccess, usesCftlibPaymentSimulation } from '../modules/drafts';
import { SignedInUser } from '../modules/idam';

import { activeUser } from './auth-routes';
import { findSourceCase } from './cases';
import { currentDraft } from './draft-recovery';
import { answerFrom, render } from './http';
import {
  cancel,
  caseNumber,
  complete,
  confirmPayment,
  declined,
  download,
  lookup,
  match,
  payment,
  paymentDetails,
  review,
} from './paths';
import { AuthenticatedMutation, SerializeJourneyMutation, saveSession } from './session-mutation';
import { Journey, PaymentSimulation, journeyFor } from './state';

function paymentSimulationFor(user: SignedInUser | undefined, journey: Journey): PaymentSimulation | undefined {
  const simulation = journey.paymentSimulation;
  if (!user || !simulation || simulation.caseReference !== journey.draftReference) {
    return undefined;
  }
  if (!usesCftlibPaymentSimulation()) {
    throw new HTTPError('DA Search cannot resume a local payment simulation in this environment', 409);
  }
  return simulation;
}

async function completePaymentSimulation(
  request: Request,
  response: Response,
  user: SignedInUser,
  simulation: PaymentSimulation
): Promise<void> {
  const journey = journeyFor(request);
  try {
    await simulatePaymentSuccess(user.accessToken, simulation.caseReference);
  } catch (error) {
    if (error instanceof DraftApiError && [403, 404, 409].includes(error.status)) {
      delete journey.paymentSimulation;
      await saveSession(request);
      throw new HTTPError('DA Search could not complete the current request', error.status);
    }
    response.redirect(303, confirmPayment);
    return;
  }

  journey.applicationReference = simulation.caseReference;
  await saveSession(request);
  response.redirect(303, complete);
}

function paymentAllowed(draft: DraftStatus, journey: Journey): boolean {
  return draft.state === 'AwaitingPayment' && draft.canStartPayment && !journey.applicationReference;
}

export function paymentSimulationDestination(user: SignedInUser | undefined, journey: Journey): string | undefined {
  if (paymentSimulationFor(user, journey)) {
    return journey.applicationReference ? complete : confirmPayment;
  }
}

export function guardPaymentMutation(mutate: AuthenticatedMutation): AuthenticatedMutation {
  return handler =>
    mutate(async (request, response, user) => {
      const destination = paymentSimulationDestination(user, journeyFor(request));
      if (destination) {
        response.redirect(303, destination);
        return;
      }
      await handler(request, response, user);
    });
}

export function canCancel(draft: DraftStatus, journey: Journey): boolean {
  return draft.state === 'AwaitingPayment' && draft.canCancel && !journey.applicationReference;
}

export function registerPaymentRoutes(
  router: Router,
  mutate: AuthenticatedMutation,
  serializeWithCsrf: SerializeJourneyMutation
): void {
  router.get([lookup, match, review, payment, cancel], (request, response, next) => {
    const destination = paymentSimulationDestination(activeUser(request), journeyFor(request));
    if (destination) {
      response.redirect(303, destination);
      return;
    }
    next();
  });

  router.get(payment, async (request, response) => {
    const draft = await currentDraft(request);
    if (!draft || draft.state === 'Draft') {
      response.redirect(303, review);
      return;
    }
    const journey = journeyFor(request);
    render(response, 'payment-start', paymentContent, {
      back: draft.state === 'Cancelled' ? undefined : review,
      cancelled: draft.state === 'Cancelled',
      allowPayment: paymentAllowed(draft, journey),
      allowCancel: canCancel(draft, journey),
      complete: Boolean(journey.applicationReference) && draft.state === 'AwaitingPayment',
    });
  });

  // Recheck the Case API state on old URLs and on every simulated payment action.
  router.use([paymentDetails, confirmPayment, declined, complete, download], async (request, response, next) => {
    if (request.method === 'POST') {
      next();
      return;
    }
    const user = activeUser(request);
    const path = request.baseUrl.toLowerCase().replace(/\/$/, '');
    const journey = journeyFor(request);
    const simulation = paymentSimulationFor(user, journey);
    if (simulation) {
      const completed = journey.applicationReference === simulation.caseReference;
      if (completed && (path === complete || path === download)) {
        response.locals.draftReference = simulation.caseReference;
        response.locals.boundCase = findSourceCase(simulation.sourceCase);
        response.locals.canRequestAnotherCopy = true;
        next();
      } else if (!completed && path === confirmPayment) {
        response.locals.draftReference = simulation.caseReference;
        response.locals.completionPending = true;
        next();
      } else {
        response.redirect(303, completed ? complete : confirmPayment);
      }
      return;
    }

    const draft = await currentDraft(request);
    if (draft?.state === 'AwaitingPayment' && findSourceCase(draft.sourceCase)) {
      response.locals.draftReference = draft.caseReference;
      if (journey.applicationReference) {
        if (path === complete || path === download) {
          response.locals.boundCase = findSourceCase(draft.sourceCase);
          next();
        } else {
          response.redirect(303, complete);
        }
        return;
      }
      if (paymentAllowed(draft, journey) && path !== complete && path !== download) {
        next();
        return;
      }
    }
    response.redirect(303, payment);
  });

  router.get(paymentDetails, (_request, response) => {
    render(response, 'payment-details', paymentDetailsContent, { back: payment });
  });

  router.post(
    paymentDetails,
    guardPaymentMutation(mutate)(async (request, response) => {
      const draft = await currentDraft(request);
      const journey = journeyFor(request);
      if (!draft || !paymentAllowed(draft, journey) || answerFrom(request, 'caseReference') !== draft.caseReference) {
        response.redirect(303, payment);
        return;
      }
      journey.reviewedSamplePayment = true;
      await saveSession(request);
      response.redirect(303, confirmPayment);
    })
  );

  router.get(confirmPayment, (_request, response) => {
    render(response, 'confirm-payment', confirmPaymentContent, {
      back: response.locals.completionPending ? undefined : paymentDetails,
    });
  });

  router.post(
    confirmPayment,
    mutate(async (request, response, user) => {
      const journey = journeyFor(request);
      const outcome = answerFrom(request, 'outcome');
      const reference = answerFrom(request, 'caseReference');
      const simulation = paymentSimulationFor(user, journey);
      if (simulation) {
        if (journey.applicationReference) {
          response.redirect(303, complete);
        } else if (reference === simulation.caseReference && outcome === 'success') {
          await completePaymentSimulation(request, response, user, simulation);
        } else {
          response.redirect(303, confirmPayment);
        }
        return;
      }

      const draft = await currentDraft(request);
      if (!draft || !paymentAllowed(draft, journey) || reference !== draft.caseReference) {
        response.redirect(303, payment);
        return;
      }
      if (!journey.reviewedSamplePayment) {
        response.redirect(303, paymentDetails);
        return;
      }

      if (outcome === 'declined') {
        response.redirect(303, declined);
      } else if (outcome === 'success') {
        if (usesCftlibPaymentSimulation()) {
          const sample = findSourceCase(draft.sourceCase);
          if (!sample) {
            throw new HTTPError('DA Search could not find the sample copy for the request', 409);
          }
          const pending = { caseReference: draft.caseReference, sourceCase: sample.sourceCase };
          journey.paymentSimulation = pending;
          await saveSession(request);
          await completePaymentSimulation(request, response, user, pending);
          return;
        }

        journey.applicationReference = draft.caseReference;
        await saveSession(request);
        response.redirect(303, complete);
      } else {
        response.redirect(303, confirmPayment);
      }
    })
  );

  router.get(declined, (_request, response) => {
    render(response, 'declined', declinedContent, { back: paymentDetails });
  });

  router.get(complete, (request, response) => {
    render(response, 'complete', completeContent, { email: activeUser(request)?.email });
  });

  router.get(download, (request, response) => {
    const record = response.locals.boundCase as ReturnType<typeof findSourceCase>;
    if (!record) {
      response.redirect(303, lookup);
      return;
    }
    if (request.query._file === 'yes') {
      response.download(join(__dirname, 'downloads', record.filename));
      return;
    }
    const documentName = commonContent.documents[record.document].toLowerCase();
    render(response, 'download', downloadContent(documentName), { back: complete });
  });

  router.post(
    download,
    serializeWithCsrf(async (request, response) => {
      const user = activeUser(request);
      const journey = journeyFor(request);
      const reference = journey.applicationReference;
      if (
        !user ||
        !reference ||
        paymentSimulationFor(user, journey)?.caseReference !== reference ||
        answerFrom(request, 'caseReference') !== reference
      ) {
        throw new HTTPError('DA Search could not restart from the completed request', 409);
      }

      request.session.copyRequest = { completedCaseReference: reference };
      await saveSession(request);
      response.redirect(303, caseNumber);
    })
  );
}
