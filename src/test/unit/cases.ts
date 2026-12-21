import { findSourceCase, normaliseReference } from '../../main/journey/cases';
import { finalOrderSource } from '../helpers/draft-fixtures';

describe('Sample case lookup', () => {
  test('resolves a synthetic copy only for the matching reference and source together', () => {
    expect(
      findSourceCase({ ...finalOrderSource, reference: normaliseReference(finalOrderSource.reference) })
    ).toMatchObject({ document: 'finalOrder', filename: 'sample-final-order.pdf' });
    expect(
      findSourceCase({ reference: normaliseReference(finalOrderSource.reference), source: 'CCD_DIVORCE' })
    ).toBeUndefined();
    expect(findSourceCase({ reference: '0000000000000000', source: finalOrderSource.source })).toBeUndefined();
    expect(findSourceCase(null)).toBeUndefined();
  });

  test('normalises formatting without dropping FamilyMan letters or leading zeroes', () => {
    expect(normaliseReference(' \tWA-001-23\n')).toBe('WA00123');
  });
});
