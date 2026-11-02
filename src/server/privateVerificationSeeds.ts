import type { OpportunityVerificationSecret } from '../types/domain';

/**
 * Private server-only seed configuration for task verification secrets (AUD-06).
 * This file must ONLY be imported by server-side modules (`server.ts` / `src/server/*`)
 * and must NEVER be imported by frontend code or bundled into `/dist` client assets.
 */
export const INITIAL_VERIFICATION_SECRETS: OpportunityVerificationSecret[] = [
  {
    opportunityId: 'opp-2026-digital-budget-study',
    verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
    expectedVerificationAnswer: '42%',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    opportunityId: 'opp-2026-security-checklist',
    verificationMethod: 'PARTNER_CODE_ATTESTATION',
    expectedVerificationAnswer: 'SAFE-2026',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    opportunityId: 'opp-disabled-unapproved-directlink',
    verificationMethod: 'UNVERIFIED_MANUAL_ONLY',
    expectedVerificationAnswer: 'DISABLED',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];
