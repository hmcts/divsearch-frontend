import { Request } from 'express';

import { CaseSearch, CaseSearchRequest, SourceCase } from '../modules/drafts';
import { SignedInUser } from '../modules/idam';

type Answer = 'yes' | 'no';

const eligibilityFields = ['hasCaseNumber', 'canPayOnline', 'finalisedAfter2015'] as const;
export type Eligibility = Partial<Record<(typeof eligibilityFields)[number], Answer>>;

interface DraftProgress {
  draftReference?: string;
  draftDiscoveryComplete?: boolean;
}

export interface PaymentSimulation {
  caseReference: string;
  sourceCase: SourceCase;
}

export interface Journey extends Eligibility, DraftProgress {
  pendingSearch?: CaseSearchRequest | CaseSearch;
  cancelledCaseReference?: string;
  completedCaseReference?: string;
  searchRecordingRejected?: boolean;
  reviewedSamplePayment?: boolean;
  paymentSimulation?: PaymentSimulation;
  applicationReference?: string;
}

declare module 'express-session' {
  interface SessionData {
    copyRequest?: Journey;
    csrfToken?: string;
  }
}

export function eligibilityAnswered(journey: Eligibility, field: keyof Eligibility): boolean {
  return journey[field] === 'yes';
}

export function isEligible(journey: Eligibility): boolean {
  return eligibilityFields.every(field => eligibilityAnswered(journey, field));
}

export function journeyFor(request: Request): Journey {
  const journey = (request.session.copyRequest ??= {});
  const priorUser = legacyUser(request);
  return priorUser
    ? {
        ...journey,
        draftReference: journey.draftReference ?? priorUser.draftReference,
        draftDiscoveryComplete: journey.draftDiscoveryComplete ?? priorUser.draftDiscoveryComplete,
      }
    : journey;
}

function legacyUser(request: Request): (SignedInUser & DraftProgress) | undefined {
  const priorUser = request.session.user as (SignedInUser & DraftProgress) | undefined;
  if (priorUser && ('draftReference' in priorUser || 'draftDiscoveryComplete' in priorUser)) {
    return priorUser;
  }
}

export function migrateLegacyDraftProgress(request: Request): void {
  // Read legacy progress without updating the stored session until we hold the mutation lock.
  const priorUser = legacyUser(request);
  if (priorUser) {
    request.session.copyRequest = journeyFor(request);
    delete priorUser.draftReference;
    delete priorUser.draftDiscoveryComplete;
  }
}

export function resetRequestProgress(journey: Journey): void {
  delete journey.pendingSearch;
  delete journey.searchRecordingRejected;
  delete journey.reviewedSamplePayment;
  delete journey.paymentSimulation;
  delete journey.applicationReference;
}
