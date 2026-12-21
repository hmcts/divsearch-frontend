import { Request } from 'express';

import { Journey, journeyFor, migrateLegacyDraftProgress } from '../../main/journey/state';
import { draftReference } from '../helpers/draft-fixtures';
import { signedInUser } from '../helpers/idam-fixtures';

describe('Legacy draft progress', () => {
  test.each([{ draftReference }, { draftDiscoveryComplete: true }])(
    'reads and migrates sessions that saved only %j',
    legacyProgress => {
      const user = { ...signedInUser(), ...legacyProgress };
      const request = { session: { user } } as unknown as Request;

      expect(journeyFor(request)).toMatchObject(legacyProgress);
      expect(request.session.user).toMatchObject(legacyProgress);
      expect(request.session.copyRequest).toEqual({});

      migrateLegacyDraftProgress(request);

      expect(request.session.copyRequest).toMatchObject(legacyProgress);
      expect(request.session.user).toEqual(expect.objectContaining({ subject: user.subject }));
      expect(request.session.user).not.toHaveProperty('draftReference');
      expect(request.session.user).not.toHaveProperty('draftDiscoveryComplete');
    }
  );

  test('keeps newer journey state when both session formats are present', () => {
    const journey: Journey = { draftReference: '9999999999999999', draftDiscoveryComplete: false };
    const user = { ...signedInUser(), draftReference, draftDiscoveryComplete: true };
    const request = { session: { copyRequest: journey, user } } as unknown as Request;

    migrateLegacyDraftProgress(request);

    expect(request.session.copyRequest).toEqual(journey);
    expect(request.session.user).not.toHaveProperty('draftReference');
  });
});
