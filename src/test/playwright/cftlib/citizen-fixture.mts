import { test as base } from '@playwright/test';

import {
  acquireCftlibCitizenLease,
  assertNoActiveCftlibDraft,
  cftlibCitizens,
  dynamicCftlibCitizens,
  provisionCftlibCitizenPair,
  verifyCftlibCitizen,
  type ProvisionedCitizen,
} from './citizens.mjs';

export { expect } from '@playwright/test';

export type CitizenPair = Readonly<{ primary: ProvisionedCitizen; other: ProvisionedCitizen }>;

export const test = base.extend<{ citizens: CitizenPair }>({
  citizens: [
    async ({}, use) => {
      const issuer = process.env.DIVSEARCH_IDAM_ISSUER || 'http://localhost:5062/o';
      if (dynamicCftlibCitizens(process.env.DA_CFTLIB_DYNAMIC_CITIZENS, true)) {
        await use(await provisionCftlibCitizenPair(issuer));
        return;
      }

      const release = acquireCftlibCitizenLease(issuer);
      try {
        const seeded = cftlibCitizens();
        const primary = await verifyCftlibCitizen(issuer, seeded.primary);
        const other = await verifyCftlibCitizen(issuer, seeded.other);
        if (primary.uid === other.uid) {
          throw new Error('Signed CFTLib isolation requires two distinct IDAM identities');
        }
        const caseApi = process.env.DIVSEARCH_CASE_API_URL || 'http://localhost:4013';
        const s2s = process.env.DIVSEARCH_S2S_URL || 'http://localhost:8489';
        await assertNoActiveCftlibDraft(issuer, primary, caseApi, s2s);
        await assertNoActiveCftlibDraft(issuer, other, caseApi, s2s);
        await use({ primary, other });
      } finally {
        release();
      }
    },
    { scope: 'test' },
  ],
});
