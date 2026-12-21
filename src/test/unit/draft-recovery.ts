import { draftRecovery } from '../../main/journey/draft-recovery';
import * as drafts from '../../main/modules/drafts';
import { draftReference, draftStatus } from '../helpers/draft-fixtures';
import { signedInUser } from '../helpers/idam-fixtures';

describe('Draft recovery', () => {
  const user = signedInUser();

  beforeEach(() => {
    jest.spyOn(drafts, 'getActiveDraft').mockResolvedValue(null);
    jest.spyOn(drafts, 'getDraft').mockResolvedValue(draftStatus());
    jest.spyOn(drafts, 'createDraft').mockResolvedValue(draftReference);
  });

  afterEach(() => jest.restoreAllMocks());

  test('rechecks CCD and reuses the latest indexed case without creating another', async () => {
    const indexed = draftStatus({ caseReference: '9834567890123456' });
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(indexed);

    await expect(draftRecovery.findOrCreate(user.accessToken, { draftReference })).resolves.toEqual({ draft: indexed });
    expect(drafts.getDraft).not.toHaveBeenCalled();
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('recovers an unindexed case using the reference in the current session', async () => {
    await expect(draftRecovery.recover(user.accessToken, { draftReference })).resolves.toEqual(draftStatus());
    expect(drafts.getDraft).toHaveBeenCalledWith(user.accessToken, draftReference);
  });

  test('leaves recovery empty when the known case is hidden or cancelled', async () => {
    jest.mocked(drafts.getDraft).mockRejectedValueOnce(new drafts.DraftApiError(404));
    jest.mocked(drafts.getDraft).mockResolvedValueOnce(draftStatus({ state: 'Cancelled' }));

    await expect(draftRecovery.recover(user.accessToken, { draftReference })).resolves.toBeNull();
    await expect(draftRecovery.recover(user.accessToken, { draftReference })).resolves.toBeNull();
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('stops a create when the known-case read fails', async () => {
    jest.mocked(drafts.getDraft).mockRejectedValueOnce(new drafts.DraftApiError(503));

    await expect(draftRecovery.findOrCreate(user.accessToken, { draftReference })).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('does not attach a Submitted case read through an older session reference', async () => {
    jest.mocked(drafts.getDraft).mockResolvedValueOnce(draftStatus({ state: 'Submitted' }));

    await expect(draftRecovery.recover(user.accessToken, { draftReference })).rejects.toMatchObject({
      reason: 'unavailable',
    });
  });

  test('rejects a terminal case returned by active discovery', async () => {
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draftStatus({ state: 'Cancelled' }));

    await expect(draftRecovery.findOrCreate(user.accessToken)).rejects.toMatchObject({ reason: 'unavailable' });
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('rejects discovery that unexpectedly returns the excluded cancelled reference', async () => {
    jest.mocked(drafts.getActiveDraft).mockResolvedValueOnce(draftStatus());

    await expect(
      draftRecovery.findOrCreate(user.accessToken, { cancelledCaseReference: draftReference })
    ).rejects.toMatchObject({
      reason: 'unavailable',
    });
    expect(drafts.createDraft).not.toHaveBeenCalled();
  });

  test('restarts after the Case API validates an exclusion and finds no other active case', async () => {
    await expect(
      draftRecovery.findOrCreate(user.accessToken, { draftReference, cancelledCaseReference: draftReference })
    ).resolves.toEqual({ reference: draftReference });

    expect(drafts.getActiveDraft).toHaveBeenCalledWith(user.accessToken, { excludeCancelledReference: draftReference });
    expect(drafts.getDraft).not.toHaveBeenCalled();
    expect(drafts.createDraft).toHaveBeenCalledTimes(1);
  });
});
