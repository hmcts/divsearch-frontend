import { setTimeout as wait } from 'node:timers/promises';

import { Request } from 'express';

import { HTTPError } from '../HttpError';
import { DraftApiError, DraftStatus, createDraft, getActiveDraft, getDraft } from '../modules/drafts';

import { activeUser } from './auth-routes';
import { journeyFor } from './state';

export class DraftRecoveryError extends Error {
  constructor(readonly reason: 'unavailable' | 'ineligible' | 'createUnavailable') {
    super('DA Search could not establish the active request');
  }
}

interface RecentRequest {
  draftReference?: string;
  cancelledCaseReference?: string;
  completedCaseReference?: string;
}

export function draftRequestError(error: unknown, message: string): HTTPError {
  if (error instanceof DraftApiError && error.status === 404) {
    return new HTTPError('DA Search request not found', 404);
  }
  return new HTTPError(message, 502);
}

export async function currentDraft(request: Request): Promise<DraftStatus | undefined> {
  const user = activeUser(request);
  const reference = journeyFor(request).draftReference;
  if (!user || !reference) {
    return undefined;
  }
  return getDraft(user.accessToken, reference).catch(error => {
    throw draftRequestError(error, 'DA Search could not load the current request');
  });
}

function isActive(draft: DraftStatus): boolean {
  return draft.state === 'Draft' || draft.state === 'AwaitingPayment';
}

async function recover(
  accessToken: string,
  { draftReference, cancelledCaseReference: excludeCancelledReference, completedCaseReference }: RecentRequest = {}
): Promise<DraftStatus | null> {
  try {
    const options = excludeCancelledReference ? { excludeCancelledReference } : undefined;
    let indexed = await getActiveDraft(accessToken, options);
    // Give Elasticsearch a brief chance to drop the completed request from active results.
    if (indexed && indexed.caseReference === completedCaseReference) {
      await wait(1200);
      indexed = await getActiveDraft(accessToken, options);
    }
    if (indexed) {
      // A stale completed hit could hide a different active request.
      if (
        isActive(indexed) &&
        indexed.caseReference !== excludeCancelledReference &&
        indexed.caseReference !== completedCaseReference
      ) {
        return indexed;
      }
      throw new DraftRecoveryError('unavailable');
    }

    // The current browser session can still hold a confirmed reference before it appears in the index.
    if (!draftReference || draftReference === excludeCancelledReference) {
      return null;
    }
    const known = await getDraft(accessToken, draftReference).catch(error => {
      if (error instanceof DraftApiError && error.status === 404) {
        return null;
      }
      throw error;
    });
    if (!known || known.state === 'Cancelled') {
      return null;
    }
    if (isActive(known)) {
      return known;
    }
    throw new DraftRecoveryError('unavailable');
  } catch (error) {
    const reason = error instanceof DraftApiError && error.status === 403 ? 'ineligible' : 'unavailable';
    throw new DraftRecoveryError(reason);
  }
}

export const draftRecovery = {
  recover,
  async findOrCreate(
    accessToken: string,
    recentRequest: RecentRequest = {}
  ): Promise<{ draft: DraftStatus } | { reference: string }> {
    const draft = await recover(accessToken, recentRequest);
    if (draft) {
      return { draft };
    }
    try {
      return { reference: await createDraft(accessToken) };
    } catch {
      throw new DraftRecoveryError('createUnavailable');
    }
  },
};
