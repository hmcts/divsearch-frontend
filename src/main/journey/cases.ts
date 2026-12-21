import { SourceCase } from '../modules/drafts';

export interface SampleCase {
  reference: string;
  sourceCase: SourceCase;
  document: 'finalOrder' | 'decreeAbsolute';
  filename: string;
  firstName: string;
  lastName: string;
  respondent: string;
  finalisedOn: string;
}

const sampleCases: SampleCase[] = [
  {
    reference: '1738-6691-1718-6360',
    sourceCase: { reference: '1738669117186360', source: 'CCD_NFD' },
    document: 'finalOrder',
    filename: 'sample-final-order.pdf',
    firstName: 'Morgan',
    lastName: 'Ellis',
    respondent: 'Robin Ellis',
    finalisedOn: '12 June 2024',
  },
  {
    reference: '12345678901234',
    sourceCase: { reference: '12345678901234', source: 'FAMILYMAN' },
    document: 'decreeAbsolute',
    filename: 'sample-decree-absolute.pdf',
    firstName: 'Alex',
    lastName: 'Taylor',
    respondent: 'Sam Taylor',
    finalisedOn: '21 November 2018',
  },
];

export function normaliseReference(reference: string): string {
  return reference.replace(/[\s-]/g, '');
}

export function findSourceCase(sourceCase: SourceCase | null): SampleCase | undefined {
  return sampleCases.find(
    sample => sample.sourceCase.reference === sourceCase?.reference && sample.sourceCase.source === sourceCase.source
  );
}
