import type { DraftStatus, SourceCase } from '../../main/modules/drafts';

export const draftReference = '1234567890123456';
export const finalOrderSource: SourceCase = { reference: '1738669117186360', source: 'CCD_NFD' };
export const decreeAbsoluteSource: SourceCase = { reference: '12345678901234', source: 'FAMILYMAN' };

export function draftStatus(overrides: Partial<DraftStatus> = {}): DraftStatus {
  return {
    caseReference: draftReference,
    state: 'Draft',
    sourceCase: null,
    latestSearch: null,
    paymentStatus: null,
    canCancel: true,
    canStartPayment: false,
    ...overrides,
  };
}
