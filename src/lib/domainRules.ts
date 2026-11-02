import DOMPurify from 'isomorphic-dompurify';
import type {
  Article,
  AuditLogEntry,
  Author,
  Category,
  CompletionReceipt,
  MediaAssetItem,
  ProviderRegistryItem,
  PublicationStatus,
  ReceiptStatus,
  SiteSettings,
  SponsoredOpportunity,
  TaskSession,
  TaskSessionStatus,
} from '../types/domain';

export const EDITORIAL_ALLOWED_TAGS: readonly string[] = [
  'p',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'strong',
  'em',
  'a',
  'code',
  'pre',
] as const;

export const EDITORIAL_ALLOWED_ATTR: readonly string[] = ['href', 'title'] as const;

/**
 * Validates whether a decoded `href` attribute value is permitted by the Livestyle360
 * editorial link policy using the standard WHATWG URL parser (never regex alone).
 *
 * Policy:
 * - Rejects empty strings, ASCII control characters, internal whitespace before schemes,
 *   and ambiguous protocol-relative URLs (`//...` or `\\...`).
 * - Permits root-relative paths (`/article/...`, `/category/...`) and safe fragment anchors (`#section`).
 * - Permits explicit relative paths (`guide/privacy`, `./guide`) that resolve within the publication origin.
 * - Permits absolute `https:` URLs with a valid hostname.
 * - Permits well-formed `mailto:` links.
 * - Rejects all other schemes (`javascript:`, `vbscript:`, `data:`, `http:`, `file:`, `blob:`, etc.).
 */
export function isSafeEditorialHref(rawHref: string): boolean {
  if (typeof rawHref !== 'string') return false;

  // Reject any string containing ASCII control characters (0x00-0x1F, 0x7F)
  for (let i = 0; i < rawHref.length; i += 1) {
    const code = rawHref.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }

  const trimmed = rawHref.trim();
  if (!trimmed) return false;

  // Reject protocol-relative (`//example.com`) and backslash-prefixed URLs
  if (trimmed.startsWith('//') || trimmed.startsWith('\\') || trimmed.includes('\\')) {
    return false;
  }

  // Allow simple in-page fragment anchors (#section-1)
  if (trimmed.startsWith('#')) {
    return /^#[a-zA-Z0-9_-]+$/.test(trimmed);
  }

  // Root-relative path (`/article/my-slug`)
  if (trimmed.startsWith('/')) {
    try {
      const resolved = new URL(trimmed, 'https://livestyle360.com');
      return resolved.origin === 'https://livestyle360.com' && resolved.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // Check if the URL contains a colon before the first '/', '?', or '#'
  const firstColon = trimmed.indexOf(':');
  const firstSlash = trimmed.indexOf('/');
  const firstQuestion = trimmed.indexOf('?');
  const firstHash = trimmed.indexOf('#');
  const firstDelimiter = Math.min(
    firstSlash === -1 ? Infinity : firstSlash,
    firstQuestion === -1 ? Infinity : firstQuestion,
    firstHash === -1 ? Infinity : firstHash
  );

  const hasExplicitScheme = firstColon !== -1 && firstColon < firstDelimiter;

  if (!hasExplicitScheme) {
    // Relative path without scheme (e.g., `category/technology` or `./guide`)
    if (/\s/.test(trimmed)) return false;
    try {
      const resolved = new URL(trimmed, 'https://livestyle360.com/article/');
      return resolved.origin === 'https://livestyle360.com' && resolved.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // Explicit scheme: parse strictly with WHATWG URL (no base URL)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return Boolean(parsed.hostname && parsed.hostname.length > 0 && !parsed.username && !parsed.password);
    }
    if (parsed.protocol === 'mailto:') {
      const recipient = parsed.pathname.trim();
      return (
        recipient.length >= 3 &&
        /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(recipient) &&
        !parsed.search
      );
    }
    return false;
  } catch {
    return false;
  }
}

let hooksRegistered = false;
function ensureDomPurifyHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const tagName = node.tagName ? node.tagName.toLowerCase() : '';
    if (tagName !== 'a') {
      if (node.hasAttribute && node.hasAttribute('href')) {
        node.removeAttribute('href');
      }
      if (node.hasAttribute && node.hasAttribute('title')) {
        node.removeAttribute('title');
      }
      return;
    }

    if (node.hasAttribute && node.hasAttribute('href')) {
      const rawHref = node.getAttribute('href') || '';
      if (!isSafeEditorialHref(rawHref)) {
        node.removeAttribute('href');
      } else {
        node.setAttribute('href', rawHref.trim());
      }
    }
  });
}

/**
 * Sanitizes rich-text editorial HTML using DOMPurify (`isomorphic-dompurify`)
 * with a strict tag/attribute allowlist and WHATWG URL validation to prevent
 * Cross-Site Scripting (XSS) across all save and rendering boundaries (AUD-05).
 */
export function sanitizeEditorialHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';

  ensureDomPurifyHooks();

  const sanitized = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [...EDITORIAL_ALLOWED_TAGS],
    ALLOWED_ATTR: [...EDITORIAL_ALLOWED_ATTR],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_TAGS: [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'svg',
      'math',
      'meta',
      'link',
      'base',
    ],
    FORBID_CONTENTS: [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'button',
      'textarea',
      'select',
      'svg',
      'math',
    ],
  });

  return String(sanitized).trim();
}

/**
 * Normalizes a title or string into a clean URL slug.
 */
export function normalizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 110);
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9-]+$/.test(slug) && slug.length >= 3 && slug.length <= 120;
}

export function checkSlugUniqueness(
  candidateSlug: string,
  existingArticles: Pick<Article, 'id' | 'slug'>[],
  ignoreArticleId?: string
): { unique: boolean; reason?: string } {
  if (!isValidSlug(candidateSlug)) {
    return {
      unique: false,
      reason: 'Slug must be 3-120 characters and contain only lowercase letters, numbers, and hyphens.',
    };
  }
  const conflict = existingArticles.find(
    (a) => a.slug === candidateSlug && a.id !== ignoreArticleId
  );
  if (conflict) {
    return {
      unique: false,
      reason: `Slug "${candidateSlug}" is already in use by another article.`,
    };
  }
  return { unique: true };
}

export function calculateReadingTimeMinutes(htmlOrText: string): number {
  const plainText = htmlOrText.replace(/<[^>]+>/g, ' ').trim();
  if (!plainText) return 1;
  const wordCount = plainText.split(/\s+/).length;
  return Math.max(1, Math.min(120, Math.ceil(wordCount / 210)));
}

/**
 * Returns whether demonstration opportunities (`isDemoOpportunity === true` or `DEMO-...` approval references)
 * are allowed in the current runtime environment (Phase 5C.2 Section 1 strict allowlist):
 * - `NODE_ENV=production`: always disabled (`false`).
 * - `NODE_ENV=staging`: always disabled (`false`).
 * - `NODE_ENV` missing, undefined, empty, or unknown: always disabled (`false`).
 * - `NODE_ENV=development`: permitted ONLY when `ALLOW_DEMO_OPPORTUNITIES === 'true'` (`overrideFlag` cannot bypass env restriction).
 * - `NODE_ENV=test`: permitted ONLY when explicitly enabled for the test (`overrideFlag === true` or `ALLOW_DEMO_OPPORTUNITIES === 'true'`).
 */
export function isDemoOpportunitiesAllowed(
  overrideFlag?: boolean,
  nodeEnv?: string
): boolean {
  const effectiveEnv = arguments.length >= 2 ? nodeEnv : process.env.NODE_ENV;
  const normalizedEnv = (effectiveEnv || '').trim().toLowerCase();
  if (normalizedEnv === 'development') {
    if (overrideFlag === false) return false;
    return process.env.ALLOW_DEMO_OPPORTUNITIES === 'true';
  }
  if (normalizedEnv === 'test') {
    if (typeof overrideFlag === 'boolean') return overrideFlag;
    return process.env.ALLOW_DEMO_OPPORTUNITIES === 'true';
  }
  return false;
}

/**
 * Returns whether fallback to static demonstration editorial seed data (`INITIAL_ARTICLES`,
 * `INITIAL_CATEGORIES`, `INITIAL_AUTHORS`) and public display of `isDemoContent` / `isDemoProfile`
 * records are permitted in the current environment (Phase 5C.2 Section 4).
 * - `production`, `staging`, missing/undefined, or unknown `NODE_ENV`: always `false`.
 * - `development` or `test`: `true` by default unless `allowSeedOverride === false` is explicitly passed.
 */
export function isEditorialSeedFallbackAllowed(
  nodeEnv?: string,
  allowSeedOverride?: boolean
): boolean {
  const effectiveEnv = arguments.length >= 1 ? nodeEnv : process.env.NODE_ENV;
  const normalizedEnv = (effectiveEnv || '').trim().toLowerCase();
  if (normalizedEnv !== 'development' && normalizedEnv !== 'test') {
    return false;
  }
  if (typeof allowSeedOverride === 'boolean') {
    return allowSeedOverride;
  }
  return true;
}

/**
 * Validates that a provider's `writtenApprovalReference` is a real, non-placeholder authorization identifier.
 * Rejects empty strings, `< 8` characters, `'NONE...'`, `'PENDING...'`, `'TBD'`, `'N/A'`, and `'DEMO-...'`
 * (unless `allowDemoOpportunities` is explicitly enabled for isolated testing) (P5B-01 / P5B-03 / Safeguard D).
 */
export function isValidProviderWrittenApproval(
  rawRef: string | undefined,
  allowDemoOpportunities = isDemoOpportunitiesAllowed()
): boolean {
  if (typeof rawRef !== 'string') return false;
  const trimmed = rawRef.trim();
  if (trimmed.length < 8) return false;
  const upper = trimmed.toUpperCase();
  if (
    upper.startsWith('NONE') ||
    upper.startsWith('PENDING') ||
    upper === 'TBD' ||
    upper === 'N/A' ||
    upper.includes('DO NOT ENABLE') ||
    upper.includes('UNAPPROVED')
  ) {
    return false;
  }
  if (!allowDemoOpportunities && upper.startsWith('DEMO-')) {
    return false;
  }
  return true;
}

/**
 * Evaluates whether a Sponsored Opportunity is eligible for public listing or task initiation.
 * Enforces:
 * 1. Global kill switch (`siteSettings.sponsoredSubsystemEnabled`)
 * 2. Demo isolation (`opportunity.isDemoOpportunity` blocked unless `allowDemoOpportunities` is true)
 * 3. Provider registry approval (`provider.status === 'APPROVED'`) and valid `writtenApprovalReference`
 * 4. Verification method validity (rejects `UNVERIFIED_MANUAL_ONLY` and `SERVER_CALLBACK_SIGNED`)
 * 5. Opportunity approval (`opportunity.approvalStatus === 'APPROVED'` and `enabled === true`)
 * 6. Provider & opportunity explicit incentive permission if `rewardAmount > 0`
 * 7. Traffic source compliance (`permittedTrafficSources`)
 * 8. Daily and per-user session limits
 */
export interface EligibilityEvaluationInput {
  siteSettings: SiteSettings;
  provider?: ProviderRegistryItem | null;
  opportunity?: SponsoredOpportunity | null;
  trafficSource: string;
  activeTodayCount: number;
  participantCompletedCount: number;
  allowDemoOpportunities?: boolean;
}

export interface EligibilityEvaluationResult {
  eligible: boolean;
  code:
    | 'ELIGIBLE'
    | 'KILL_SWITCH_ACTIVE'
    | 'OPPORTUNITY_NOT_FOUND'
    | 'DEMO_OPPORTUNITY_BLOCKED'
    | 'PROVIDER_NOT_APPROVED'
    | 'PROVIDER_APPROVAL_REFERENCE_INVALID'
    | 'UNVERIFIED_METHOD_BLOCKED'
    | 'CALLBACK_WEBHOOK_NOT_IMPLEMENTED'
    | 'OPPORTUNITY_NOT_APPROVED'
    | 'INCENTIVES_NOT_PERMITTED'
    | 'SOCIAL_TRAFFIC_RESTRICTED'
    | 'TRAFFIC_SOURCE_NOT_PERMITTED'
    | 'DAILY_LIMIT_REACHED'
    | 'USER_LIMIT_REACHED';
  message: string;
}

export function evaluateOpportunityEligibility(
  input: EligibilityEvaluationInput
): EligibilityEvaluationResult {
  const {
    siteSettings,
    provider,
    opportunity,
    trafficSource,
    activeTodayCount,
    participantCompletedCount,
    allowDemoOpportunities,
  } = input;

  const allowDemo = isDemoOpportunitiesAllowed(allowDemoOpportunities);

  if (!siteSettings.sponsoredSubsystemEnabled) {
    return {
      eligible: false,
      code: 'KILL_SWITCH_ACTIVE',
      message:
        siteSettings.sponsoredKillSwitchReason ||
        'Sponsored opportunities are temporarily paused by the publication administrator.',
    };
  }

  if (!opportunity) {
    return {
      eligible: false,
      code: 'OPPORTUNITY_NOT_FOUND',
      message: 'The requested sponsored opportunity does not exist.',
    };
  }

  if (opportunity.isDemoOpportunity && !allowDemo) {
    return {
      eligible: false,
      code: 'DEMO_OPPORTUNITY_BLOCKED',
      message:
        'Demonstration sponsored opportunities are disabled in public environments and cannot initiate task sessions or issue reward receipts.',
    };
  }

  if (!provider || provider.status !== 'APPROVED') {
    return {
      eligible: false,
      code: 'PROVIDER_NOT_APPROVED',
      message: `Provider "${opportunity.providerName}" is currently ${provider?.status || 'DISABLED'} and not authorized to run sponsored tasks.`,
    };
  }

  if (!isValidProviderWrittenApproval(provider.writtenApprovalReference, allowDemo)) {
    return {
      eligible: false,
      code: 'PROVIDER_APPROVAL_REFERENCE_INVALID',
      message: `Provider "${provider.name}" does not have a valid non-demo written approval reference for incentivized tasks.`,
    };
  }

  if (
    provider.verificationMethod === 'UNVERIFIED_MANUAL_ONLY' ||
    opportunity.verificationMethod === 'UNVERIFIED_MANUAL_ONLY'
  ) {
    return {
      eligible: false,
      code: 'UNVERIFIED_METHOD_BLOCKED',
      message:
        'Opportunities using UNVERIFIED_MANUAL_ONLY verification cannot be enabled for public task participation.',
    };
  }

  if (
    provider.verificationMethod === 'SERVER_CALLBACK_SIGNED' ||
    opportunity.verificationMethod === 'SERVER_CALLBACK_SIGNED'
  ) {
    return {
      eligible: false,
      code: 'CALLBACK_WEBHOOK_NOT_IMPLEMENTED',
      message:
        'SERVER_CALLBACK_SIGNED webhook verification is not yet implemented; this opportunity cannot be enabled without a signed provider callback endpoint.',
    };
  }

  if (opportunity.approvalStatus !== 'APPROVED' || !opportunity.enabled) {
    return {
      eligible: false,
      code: 'OPPORTUNITY_NOT_APPROVED',
      message: 'This sponsored opportunity is currently disabled or awaiting compliance review.',
    };
  }

  if (
    opportunity.rewardAmount > 0 &&
    (!provider.incentivesPermitted || !opportunity.incentivesPermitted)
  ) {
    return {
      eligible: false,
      code: 'INCENTIVES_NOT_PERMITTED',
      message: 'This provider does not permit incentivized reward participation.',
    };
  }

  const normalizedSource = (trafficSource || 'DIRECT').toUpperCase().trim();
  const isSocialSource = ['FACEBOOK', 'INSTAGRAM', 'TIKTOK', 'X', 'SOCIAL'].includes(
    normalizedSource
  );

  if (isSocialSource && (!provider.socialTrafficPermitted || !opportunity.socialTrafficPermitted)) {
    return {
      eligible: false,
      code: 'SOCIAL_TRAFFIC_RESTRICTED',
      message: `Traffic source "${normalizedSource}" is not permitted for this provider's offer terms.`,
    };
  }

  if (
    opportunity.permittedTrafficSources.length > 0 &&
    !opportunity.permittedTrafficSources.map((s) => s.toUpperCase()).includes(normalizedSource) &&
    !opportunity.permittedTrafficSources.map((s) => s.toUpperCase()).includes('ALL_PERMITTED')
  ) {
    return {
      eligible: false,
      code: 'TRAFFIC_SOURCE_NOT_PERMITTED',
      message: `Arrival source "${normalizedSource}" is outside the permitted traffic sources (${opportunity.permittedTrafficSources.join(', ')}).`,
    };
  }

  if (activeTodayCount >= opportunity.dailyLimit) {
    return {
      eligible: false,
      code: 'DAILY_LIMIT_REACHED',
      message: 'The daily participation cap for this sponsored opportunity has been reached.',
    };
  }

  if (participantCompletedCount >= opportunity.perUserLimit) {
    return {
      eligible: false,
      code: 'USER_LIMIT_REACHED',
      message: 'You have already reached the per-participant completion limit for this opportunity.',
    };
  }

  return {
    eligible: true,
    code: 'ELIGIBLE',
    message: 'Eligible to participate under verified provider terms.',
  };
}

/**
 * Evaluates whether a SponsoredOpportunity should be included in public catalog listings
 * (`GET /api/opportunities`, `GET /api/opportunities/:slug`, `GET /sponsored/:slug`).
 */
export function isOpportunityPubliclyEligible(
  siteSettings: SiteSettings,
  provider: ProviderRegistryItem | undefined | null,
  opportunity: SponsoredOpportunity | undefined | null,
  optionsOrAllowDemo?: boolean | { allowDemoOpportunities?: boolean }
): boolean {
  if (!opportunity || !provider) return false;
  const allowDemoOpportunities =
    typeof optionsOrAllowDemo === 'boolean'
      ? optionsOrAllowDemo
      : optionsOrAllowDemo?.allowDemoOpportunities;
  const evalResult = evaluateOpportunityEligibility({
    siteSettings,
    provider,
    opportunity,
    trafficSource: opportunity.permittedTrafficSources[0] || 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
    allowDemoOpportunities,
  });
  return evalResult.eligible;
}

/**
 * Task Session State Machine transitions
 */
const ALLOWED_TASK_TRANSITIONS: Record<TaskSessionStatus, TaskSessionStatus[]> = {
  CREATED: ['IN_PROGRESS', 'AWAITING_VERIFICATION', 'CANCELLED', 'EXPIRED'],
  IN_PROGRESS: ['AWAITING_VERIFICATION', 'VERIFIED', 'FAILED', 'CANCELLED', 'EXPIRED'],
  AWAITING_VERIFICATION: ['VERIFIED', 'UNDER_REVIEW', 'FAILED', 'EXPIRED'],
  UNDER_REVIEW: ['VERIFIED', 'FAILED', 'CANCELLED'],
  VERIFIED: [], // Terminal
  FAILED: [], // Terminal (requires new session if retry allowed)
  EXPIRED: [], // Terminal
  CANCELLED: [], // Terminal
};

export function canTransitionTaskStatus(
  from: TaskSessionStatus,
  to: TaskSessionStatus
): boolean {
  return ALLOWED_TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Verifies task completion.
 * CRITICAL MONETIZATION RULE:
 * A timer alone is NEVER treated as sufficient proof of completion.
 * The submission must pass:
 * 1. Session state validity (not already VERIFIED, EXPIRED, or CANCELLED)
 * 2. Server-side clock expiry check (`nowMs <= session.expiresAtMs`)
 * 3. Server-side minimum dwell check (`nowMs - session.startedAtMs >= minimumDwellSeconds * 1000`)
 * 4. Verification method check (rejects `UNVERIFIED_MANUAL_ONLY` and `SERVER_CALLBACK_SIGNED`)
 * 5. Provider-specific verification evidence checked against private server-side `expectedVerificationAnswer`
 */
export interface TaskVerificationInput {
  session: TaskSession;
  opportunity: SponsoredOpportunity;
  expectedVerificationAnswer?: string;
  nowMs: number;
  submittedAnswer?: string;
  timerCompletedOnly?: boolean;
}

export interface TaskVerificationOutcome {
  verified: boolean;
  nextStatus: TaskSessionStatus;
  reason: string;
  evidenceSummary?: string;
}

export function verifyTaskSubmission(input: TaskVerificationInput): TaskVerificationOutcome {
  const {
    session,
    opportunity,
    expectedVerificationAnswer,
    nowMs,
    submittedAnswer,
    timerCompletedOnly,
  } = input;

  if (session.status === 'VERIFIED') {
    return {
      verified: false,
      nextStatus: 'VERIFIED',
      reason: 'This task session has already been verified. Duplicate claims are blocked.',
    };
  }

  if (['EXPIRED', 'CANCELLED', 'FAILED'].includes(session.status)) {
    return {
      verified: false,
      nextStatus: session.status,
      reason: `Session is in terminal state (${session.status}) and cannot be verified.`,
    };
  }

  if (nowMs > session.expiresAtMs) {
    return {
      verified: false,
      nextStatus: 'EXPIRED',
      reason: 'The task session expired before verification was completed.',
    };
  }

  const elapsedSeconds = Math.floor((nowMs - session.startedAtMs) / 1000);
  if (elapsedSeconds < session.minimumDwellSeconds) {
    return {
      verified: false,
      nextStatus: 'IN_PROGRESS',
      reason: `Minimum review time not yet met (${elapsedSeconds}s / ${session.minimumDwellSeconds}s elapsed). Note: time elapsed is a precondition, not independent proof of completion.`,
    };
  }

  if (timerCompletedOnly || !submittedAnswer || submittedAnswer.trim().length === 0) {
    return {
      verified: false,
      nextStatus: 'AWAITING_VERIFICATION',
      reason: 'A timer alone does not verify a task. You must provide the required completion verification response.',
    };
  }

  if (opportunity.verificationMethod === 'UNVERIFIED_MANUAL_ONLY') {
    return {
      verified: false,
      nextStatus: 'UNDER_REVIEW',
      reason: 'This provider lacks automated verification. Your submission has been placed Under Review for manual audit.',
    };
  }

  if (opportunity.verificationMethod === 'SERVER_CALLBACK_SIGNED') {
    return {
      verified: false,
      nextStatus: 'UNDER_REVIEW',
      reason:
        'SERVER_CALLBACK_SIGNED webhook verification is not yet implemented; static answers cannot substitute for a signed provider conversion callback.',
    };
  }

  const normalizedSubmitted = submittedAnswer.trim().toLowerCase();
  const normalizedExpected = (expectedVerificationAnswer || '').trim().toLowerCase();

  if (!normalizedExpected || normalizedSubmitted !== normalizedExpected) {
    return {
      verified: false,
      nextStatus: 'FAILED',
      reason: 'The submitted verification response did not match the sponsor material requirements.',
    };
  }

  return {
    verified: true,
    nextStatus: 'VERIFIED',
    reason: 'Completion requirements and verification response confirmed.',
    evidenceSummary: `Method=${opportunity.verificationMethod}; Dwell=${elapsedSeconds}s; ResponseVerified=true`,
  };
}

/**
 * Strict server-side validation for `POST /api/admin/sync-config` (P5B-03 & Safeguard D).
 * Rejects activating any provider (`status === 'APPROVED'` or `incentivesPermitted === true`)
 * or opportunity (`enabled === true` or `approvalStatus === 'APPROVED'`) unless all compliance
 * and verification preconditions are satisfied.
 */
export interface AdminConfigSyncValidationInput {
  siteSettings?: Partial<SiteSettings>;
  providers?: ProviderRegistryItem[];
  opportunities?: (SponsoredOpportunity & { expectedVerificationAnswer?: string })[];
  verificationSecrets?: {
    opportunityId: string;
    verificationMethod: string;
    expectedVerificationAnswer: string;
  }[];
  existingProviders?: ProviderRegistryItem[] | Record<string, ProviderRegistryItem>;
  existingSecrets?: Record<string, { expectedVerificationAnswer?: string }>;
  existingSecretsMap?: Record<string, string>;
  allowDemoOpportunities?: boolean;
}

export function validateAdminConfigSyncInput(
  input: AdminConfigSyncValidationInput
): { valid: boolean; error?: string } {
  const allowDemo = isDemoOpportunitiesAllowed(input.allowDemoOpportunities);

  const providerMap = new Map<string, ProviderRegistryItem>();
  if (Array.isArray(input.existingProviders)) {
    for (const p of input.existingProviders) {
      if (p && typeof p.providerId === 'string') {
        providerMap.set(p.providerId, p);
      }
    }
  } else if (input.existingProviders && typeof input.existingProviders === 'object') {
    for (const p of Object.values(input.existingProviders)) {
      if (p && typeof p.providerId === 'string') {
        providerMap.set(p.providerId, p);
      }
    }
  }

  if (Array.isArray(input.providers)) {
    for (const p of input.providers) {
      if (!p || typeof p.providerId !== 'string' || !p.providerId.trim()) {
        return { valid: false, error: 'Each provider entry must include a valid providerId.' };
      }
      providerMap.set(p.providerId, p);

      const isActivatingProvider = p.status === 'APPROVED' || p.incentivesPermitted === true;
      if (isActivatingProvider) {
        if (!isValidProviderWrittenApproval(p.writtenApprovalReference, allowDemo)) {
          return {
            valid: false,
            error: `Cannot approve provider "${p.name || p.providerId}": writtenApprovalReference ("${p.writtenApprovalReference || ''}") is missing, uses a placeholder/NONE value, or uses a DEMO-* reference while ALLOW_DEMO_OPPORTUNITIES is disabled.`,
          };
        }
        if (p.verificationMethod === 'UNVERIFIED_MANUAL_ONLY') {
          return {
            valid: false,
            error: `Cannot approve provider "${p.name || p.providerId}" with verificationMethod UNVERIFIED_MANUAL_ONLY.`,
          };
        }
        if (p.verificationMethod === 'SERVER_CALLBACK_SIGNED') {
          return {
            valid: false,
            error: `Cannot approve provider "${p.name || p.providerId}" with verificationMethod SERVER_CALLBACK_SIGNED because signed webhook callback verification is not yet implemented.`,
          };
        }
      }
    }
  }

  const secretsMap = new Map<string, string>();
  if (input.existingSecrets && typeof input.existingSecrets === 'object') {
    for (const [k, v] of Object.entries(input.existingSecrets)) {
      if (v && typeof v.expectedVerificationAnswer === 'string' && v.expectedVerificationAnswer.trim().length > 0) {
        secretsMap.set(k, v.expectedVerificationAnswer.trim());
      }
    }
  }
  if (input.existingSecretsMap && typeof input.existingSecretsMap === 'object') {
    for (const [k, v] of Object.entries(input.existingSecretsMap)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        secretsMap.set(k, v.trim());
      }
    }
  }
  if (Array.isArray(input.verificationSecrets)) {
    for (const s of input.verificationSecrets) {
      if (
        s &&
        typeof s.opportunityId === 'string' &&
        typeof s.expectedVerificationAnswer === 'string' &&
        s.expectedVerificationAnswer.trim().length > 0
      ) {
        secretsMap.set(s.opportunityId, s.expectedVerificationAnswer.trim());
      }
    }
  }

  if (Array.isArray(input.opportunities)) {
    for (const o of input.opportunities) {
      if (!o || typeof o.opportunityId !== 'string' || !o.opportunityId.trim()) {
        return { valid: false, error: 'Each opportunity entry must include a valid opportunityId.' };
      }
      if (
        typeof o.expectedVerificationAnswer === 'string' &&
        o.expectedVerificationAnswer.trim().length > 0
      ) {
        secretsMap.set(o.opportunityId, o.expectedVerificationAnswer.trim());
      }

      const isActivatingOpportunity = o.enabled === true || o.approvalStatus === 'APPROVED';
      if (isActivatingOpportunity) {
        if (o.isDemoOpportunity && !allowDemo) {
          return {
            valid: false,
            error: `Cannot enable demonstration opportunity "${o.title || o.opportunityId}" while ALLOW_DEMO_OPPORTUNITIES is disabled.`,
          };
        }

        const linkedProvider = providerMap.get(o.providerId);
        if (!linkedProvider || linkedProvider.status !== 'APPROVED') {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" because its provider ("${o.providerId}") is not in APPROVED status.`,
          };
        }

        if (!isValidProviderWrittenApproval(linkedProvider.writtenApprovalReference, allowDemo)) {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" because provider "${linkedProvider.name}" lacks a valid non-demo writtenApprovalReference.`,
          };
        }

        if (o.rewardAmount > 0 && (!linkedProvider.incentivesPermitted || !o.incentivesPermitted)) {
          return {
            valid: false,
            error: `Cannot enable incentivized opportunity "${o.title || o.opportunityId}" when incentivesPermitted is false on the provider or opportunity.`,
          };
        }

        if (o.verificationMethod === 'UNVERIFIED_MANUAL_ONLY') {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" with verificationMethod UNVERIFIED_MANUAL_ONLY.`,
          };
        }

        if (o.verificationMethod === 'SERVER_CALLBACK_SIGNED') {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" with verificationMethod SERVER_CALLBACK_SIGNED because signed webhook verification is not implemented.`,
          };
        }

        if (typeof o.verificationPrompt !== 'string' || o.verificationPrompt.trim().length < 10) {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" without a descriptive verificationPrompt (minimum 10 characters).`,
          };
        }

        const secretAnswer = secretsMap.get(o.opportunityId);
        if (!secretAnswer || secretAnswer.trim().length < 2) {
          return {
            valid: false,
            error: `Cannot enable opportunity "${o.title || o.opportunityId}" without a configured server-private verification secret in opportunityVerificationSecrets.`,
          };
        }
      }
    }
  }

  return { valid: true };
}

/**
 * Validates that a candidate lookup string is a full cryptographically random secret completion token
 * (`LS360-TKN-XXXXXXXX-XXXXXXXX-XXXXXXXX`) and NOT merely a receiptId (`rcpt-...`) or short publicLookupCode (`LS360-XXXX-XXXX`).
 */
export function isValidSecretCompletionTokenFormat(candidate: string): boolean {
  if (typeof candidate !== 'string') return false;
  const normalized = candidate.trim().toUpperCase();
  return /^LS360-TKN-[A-F0-9]{8}-[A-F0-9]{8}-[A-F0-9]{8}$/.test(normalized);
}

/**
 * Derives the per-credential rate-limit subject key for HMAC-SHA256 hashing (AUD-09).
 * - Strips the static prefix (`LS360-TKN-` or `LS360-`) so distinct tokens are NEVER grouped
 *   under the shared `LS360-TKN-` prefix.
 * - Uses the full remaining credential body (`XXXXXXXX-XXXXXXXX-XXXXXXXX`) so each individual
 *   credential has its own distinct HMAC-SHA256 rate-limit bucket (`rl-<64-char hex>`).
 * - Returns `null` if the input contains only the prefix or fewer than 4 alphanumeric characters.
 */
export function deriveCredentialRateLimitSubjectKey(candidate: string): string | null {
  if (typeof candidate !== 'string') return null;
  const normalized = candidate.trim().toUpperCase();
  if (!normalized) return null;

  const withoutPrefix = normalized.replace(/^LS360-TKN-/, '').replace(/^LS360-/, '');
  const alphanumericOnly = withoutPrefix.replace(/[^A-Z0-9]/g, '');
  if (alphanumericOnly.length < 4) {
    return null;
  }

  return `cred:${withoutPrefix.slice(0, 64)}`;
}

/**
 * Projects a full internal `CompletionReceipt` into the minimal public receipt view (`PublicReceiptView`).
 * Strictly strips `tokenHash`, `reconciledBy`, `adminAuditNote`, `sessionId`, `receiptId`, `tokenLastFour`,
 * `providerId`, and `externalPaymentReference` (AUD-07 / AUD-09).
 */
export function toPublicReceiptView(receipt: CompletionReceipt): {
  publicLookupCode: string;
  opportunityTitle: string;
  rewardAmount: number;
  rewardCurrency: string;
  status: ReceiptStatus;
  reconciledAt: string;
  rejectionReason: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
} {
  return {
    publicLookupCode: receipt.publicLookupCode,
    opportunityTitle: receipt.opportunityTitle,
    rewardAmount: receipt.rewardAmount,
    rewardCurrency: receipt.rewardCurrency,
    status: receipt.status,
    reconciledAt: receipt.reconciledAt,
    rejectionReason: receipt.rejectionReason,
    expiresAt: receipt.expiresAt,
    createdAt: receipt.createdAt,
    updatedAt: receipt.updatedAt,
  };
}

/**
 * Projects a `SponsoredOpportunity` for public API delivery, ensuring `expectedVerificationAnswer`
 * or any private verification secret field is never present even if an untyped object is passed (AUD-06),
 * and sanitizing `editorialBriefContent` via `sanitizeEditorialHtml`.
 */
export function toPublicOpportunityView(
  opp: SponsoredOpportunity & { expectedVerificationAnswer?: unknown }
): SponsoredOpportunity {
  const { expectedVerificationAnswer: _omitted, ...safeOpp } = opp;
  if (typeof safeOpp.editorialBriefContent === 'string') {
    return {
      ...safeOpp,
      editorialBriefContent: sanitizeEditorialHtml(safeOpp.editorialBriefContent),
    };
  }
  return safeOpp;
}

/**
 * Manual Payment Reconciliation State Machine (Phase 5C.2 Section 3 & Safeguards A / E)
 * Rules:
 * - Newly issued receipts start in `PENDING_REVIEW` (awaiting independent administrative verification;
 *   static comprehension answers do not establish external advertiser conversions).
 * - Legacy `PENDING_PAYMENT` receipts are recognized safely as a legacy pending-review status:
 *   they can transition to `APPROVED`, `UNDER_REVIEW`, or `REJECTED`, and can NEVER jump directly to `PAID`.
 * - DEMO/TEST receipts (`currentReceipt.isDemoReceipt === true`) can NEVER enter real payment approval (`APPROVED`) or payout (`PAID`).
 * - Enforces mandatory two-stage reconciliation lifecycle: `PENDING_REVIEW -> APPROVED -> PAID`.
 *   Direct transitions from `PENDING_REVIEW`, `PENDING_PAYMENT`, `UNDER_REVIEW`, `REJECTED`, or `EXPIRED` to `PAID` are rejected.
 * - Rejects transitions from terminal `REJECTED` or `EXPIRED` to `APPROVED` or `PAID`.
 * - Never mark PAID unless `adminConfirmedExternalPayment === true` and `externalPaymentReference` is provided.
 * - Rejects transitions out of `PAID` unless `allowExceptionalPaidOverride === true` and `adminAuditNote` >= 15 chars.
 * - Requires a rejection reason when transitioning to `REJECTED`.
 */
export interface ReconciliationRequest {
  currentReceipt: CompletionReceipt;
  targetStatus: ReceiptStatus;
  externalPaymentReference: string;
  rejectionReason: string;
  adminAuditNote: string;
  adminConfirmedExternalPayment: boolean;
  allowExceptionalPaidOverride?: boolean;
}

export interface ReconciliationValidationResult {
  valid: boolean;
  error?: string;
}

export function validateReconciliationTransition(
  req: ReconciliationRequest
): ReconciliationValidationResult {
  const {
    currentReceipt,
    targetStatus,
    externalPaymentReference,
    rejectionReason,
    adminAuditNote,
    adminConfirmedExternalPayment,
    allowExceptionalPaidOverride,
  } = req;

  const allowedStatuses: ReceiptStatus[] = [
    'PENDING_REVIEW',
    'PENDING_PAYMENT',
    'UNDER_REVIEW',
    'APPROVED',
    'PAID',
    'REJECTED',
    'EXPIRED',
  ];
  if (!allowedStatuses.includes(targetStatus)) {
    return {
      valid: false,
      error: `Invalid target reconciliation status: ${String(targetStatus)}.`,
    };
  }

  // Legacy PENDING_PAYMENT is read-compatible as a source status, but verified/reviewed receipts cannot regress to legacy PENDING_PAYMENT
  if (
    targetStatus === 'PENDING_PAYMENT' &&
    currentReceipt.status !== 'PENDING_PAYMENT'
  ) {
    return {
      valid: false,
      error:
        'PENDING_PAYMENT is a deprecated legacy status. Use PENDING_REVIEW or UNDER_REVIEW for pending administrative verification.',
    };
  }

  // Safeguard A & E: DEMO/TEST receipts must NEVER enter real payment approval or payout
  if (
    currentReceipt.isDemoReceipt === true &&
    (targetStatus === 'APPROVED' || targetStatus === 'PAID')
  ) {
    return {
      valid: false,
      error:
        'DEMO/TEST receipts cannot enter the real payment approval or payout workflow (isDemoReceipt: true). Demo test records never create monetary obligations or withdrawable balances.',
    };
  }

  if (currentReceipt.status === 'PAID' && targetStatus !== 'PAID') {
    if (!allowExceptionalPaidOverride) {
      return {
        valid: false,
        error:
          'A PAID receipt is locked against routine status resets. Enable the Exceptional Correction Override with a mandatory audit explanation to amend a paid record.',
      };
    }
    if (!adminAuditNote || adminAuditNote.trim().length < 15) {
      return {
        valid: false,
        error:
          'Exceptional correction of a PAID receipt requires a detailed audit note (minimum 15 characters).',
      };
    }
  }

  // Block transitioning REJECTED or EXPIRED receipts into APPROVED or PAID
  if (
    (currentReceipt.status === 'REJECTED' || currentReceipt.status === 'EXPIRED') &&
    (targetStatus === 'APPROVED' || targetStatus === 'PAID')
  ) {
    return {
      valid: false,
      error: `Cannot transition a ${currentReceipt.status} receipt to ${targetStatus}.`,
    };
  }

  // Phase 5C.2 Section 3: Require two-stage transition (PENDING_REVIEW -> APPROVED -> PAID)
  if (targetStatus === 'PAID') {
    if (currentReceipt.status !== 'APPROVED' && currentReceipt.status !== 'PAID') {
      return {
        valid: false,
        error: `Receipts must be transitioned to APPROVED after independent administrative verification before they can be marked PAID (current status: ${currentReceipt.status}; required lifecycle: PENDING_REVIEW -> APPROVED -> PAID).`,
      };
    }
    if (!adminConfirmedExternalPayment) {
      return {
        valid: false,
        error:
          'You must explicitly confirm that payment was verified in the separate external payment system before marking a receipt as PAID.',
      };
    }
    if (!externalPaymentReference || externalPaymentReference.trim().length < 4) {
      return {
        valid: false,
        error:
          'An external payment-system reference ID (minimum 4 characters) is required when recording a PAID outcome.',
      };
    }
  }

  if (targetStatus === 'REJECTED') {
    if (!rejectionReason || rejectionReason.trim().length < 5) {
      return {
        valid: false,
        error: 'A clear rejection reason (minimum 5 characters) is required when rejecting a receipt.',
      };
    }
  }

  if (!adminAuditNote || adminAuditNote.trim().length < 5) {
    return {
      valid: false,
      error: 'An internal audit note (minimum 5 characters) is required for every reconciliation action.',
    };
  }

  return { valid: true };
}

/**
 * Generates Schema.org JSON-LD for a published editorial article.
 */
export function buildArticleJsonLd(article: Article, authorName: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.seoTitle || article.title,
    description: article.metaDescription || article.excerpt,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    author: {
      '@type': 'Person',
      name: authorName,
      url: `https://livestyle360.com/authors/${article.authorSlug}`,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Livestyle360',
      url: 'https://livestyle360.com',
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': article.canonicalUrl || `https://livestyle360.com/article/${article.slug}`,
    },
  };
}

/**
 * Escapes characters that are special in XML (`&`, `<`, `>`, `"`, `'`).
 */
export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Formats an ISO timestamp or date string into a safe `YYYY-MM-DD` sitemap `<lastmod>` value.
 */
function toSafeSitemapDate(dateStr: string | undefined): string {
  if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateStr.trim())) {
    return dateStr.trim().slice(0, 10);
  }
  return '2026-10-28';
}

/**
 * Builds XML Sitemap containing ONLY public editorial pages and published articles (AUD-10 & Phase 5C.2 Section 4).
 * - Strictly includes only `PUBLISHED` articles with valid slugs.
 * - Excludes demonstration articles (`isDemoContent === true`) and demonstration author profiles (`isDemoProfile === true`)
 *   whenever editorial seed fallback is disabled (e.g. `NODE_ENV=production` or `NODE_ENV=staging`).
 * - Strictly excludes `DRAFT`, `SCHEDULED`, `ARCHIVED` articles, `/admin/*`, `/task/*`, `/receipt`, and `/api/*`.
 * - Deduplicates canonical URLs and XML-escapes all `<loc>` and `<lastmod>` values.
 */
export function buildSitemapXml(
  publishedArticles: (Pick<Article, 'slug' | 'updatedAt' | 'status'> & { isDemoContent?: boolean })[],
  categories?: Pick<Category, 'slug' | 'updatedAt'>[],
  authors?: (Pick<Author, 'slug' | 'updatedAt'> & { isDemoProfile?: boolean })[],
  options?: {
    nodeEnv?: string;
    allowEditorialSeedFallback?: boolean;
    allowDemoContent?: boolean;
  }
): string {
  const effectiveNodeEnv =
    options && 'nodeEnv' in options ? options.nodeEnv : process.env.NODE_ENV;
  const allowOverride =
    options?.allowEditorialSeedFallback ?? options?.allowDemoContent;
  const allowDemoEditorial = isEditorialSeedFallbackAllowed(effectiveNodeEnv, allowOverride);

  const defaultCategoryPaths =
    categories === undefined && allowDemoEditorial
      ? [
          '/category/technology',
          '/category/education-careers',
          '/category/lifestyle',
          '/category/entertainment',
          '/category/money',
        ]
      : [];

  const staticPaths = [
    '/',
    ...defaultCategoryPaths,
    '/sponsored',
    '/sponsored/how-it-works',
    '/rewards/terms',
    '/about',
    '/contact',
    '/privacy-policy',
    '/terms',
    '/editorial-policy',
    '/advertising-disclosure',
    '/cookies',
  ];

  const seenLocs = new Set<string>();
  const urlBlocks: string[] = [];

  const appendUrlEntry = (pathOrUrl: string, changefreq: 'weekly' | 'monthly', lastmod?: string) => {
    let canonicalLoc = pathOrUrl.trim();
    if (canonicalLoc.startsWith('/')) {
      canonicalLoc = `https://livestyle360.com${canonicalLoc}`;
    }
    try {
      const parsed = new URL(canonicalLoc);
      if (parsed.origin !== 'https://livestyle360.com' || parsed.protocol !== 'https:') {
        return;
      }
      // Never include private, admin, task, receipt, or API paths
      const pathname = parsed.pathname;
      if (
        pathname === '/admin' ||
        pathname.startsWith('/admin/') ||
        pathname.startsWith('/task/') ||
        pathname === '/receipt' ||
        pathname.startsWith('/api/')
      ) {
        return;
      }
      const normalizedLoc = `${parsed.origin}${pathname}`;
      if (seenLocs.has(normalizedLoc)) {
        return;
      }
      seenLocs.add(normalizedLoc);

      const escapedLoc = escapeXml(normalizedLoc);
      if (lastmod) {
        const safeLastMod = escapeXml(toSafeSitemapDate(lastmod));
        urlBlocks.push(
          `  <url>\n    <loc>${escapedLoc}</loc>\n    <lastmod>${safeLastMod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n  </url>`
        );
      } else {
        urlBlocks.push(
          `  <url>\n    <loc>${escapedLoc}</loc>\n    <changefreq>${changefreq}</changefreq>\n  </url>`
        );
      }
    } catch {
      // Ignore malformed URLs
    }
  };

  for (const staticPath of staticPaths) {
    appendUrlEntry(staticPath, 'weekly');
  }

  if (Array.isArray(categories)) {
    for (const cat of categories) {
      if (cat && typeof cat.slug === 'string' && /^[a-z0-9-]+$/.test(cat.slug.trim())) {
        appendUrlEntry(`/category/${cat.slug.trim()}`, 'weekly', cat.updatedAt);
      }
    }
  }

  if (Array.isArray(authors)) {
    for (const author of authors) {
      if (author && author.isDemoProfile === true && !allowDemoEditorial) {
        continue;
      }
      if (author && typeof author.slug === 'string' && /^[a-z0-9-]+$/.test(author.slug.trim())) {
        appendUrlEntry(`/authors/${author.slug.trim()}`, 'monthly', author.updatedAt);
      }
    }
  }

  for (const article of publishedArticles) {
    if (article && article.isDemoContent === true && !allowDemoEditorial) {
      continue;
    }
    if (
      article &&
      article.status === 'PUBLISHED' &&
      typeof article.slug === 'string' &&
      isValidSlug(article.slug.trim())
    ) {
      appendUrlEntry(`/article/${article.slug.trim()}`, 'monthly', article.updatedAt);
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlBlocks.join('\n')}\n</urlset>`;
}

export function buildRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /task/',
    'Disallow: /receipt',
    'Disallow: /api/',
    '',
    'Sitemap: https://livestyle360.com/sitemap.xml',
  ].join('\n');
}

/**
 * Projects a published `Article` for public API delivery (`GET /api/public/editorial`).
 * Strictly strips internal `editorialNotes` and sanitizes `body` HTML via `sanitizeEditorialHtml`.
 */
export function toPublicArticleView(article: Article): Article {
  return {
    id: article.id,
    title: article.title,
    slug: article.slug,
    excerpt: article.excerpt,
    body: sanitizeEditorialHtml(article.body),
    featuredImage: article.featuredImage,
    imageAlt: article.imageAlt,
    categorySlug: article.categorySlug,
    tags: Array.isArray(article.tags) ? article.tags.slice(0, 10) : [],
    authorSlug: article.authorSlug,
    status: article.status,
    isFeatured: Boolean(article.isFeatured),
    isDemoContent: Boolean(article.isDemoContent),
    seoTitle: article.seoTitle,
    metaDescription: article.metaDescription,
    canonicalUrl: article.canonicalUrl,
    editorialNotes: '',
    readingTimeMinutes: article.readingTimeMinutes,
    publishedAt: article.publishedAt,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
  };
}

/**
 * Projects `SiteSettings` for public API delivery, stripping internal administrator identity (`updatedBy`).
 */
export function toPublicSiteSettingsView(settings: SiteSettings): SiteSettings {
  return {
    siteName: settings.siteName,
    domain: settings.domain,
    sponsoredSubsystemEnabled: Boolean(settings.sponsoredSubsystemEnabled),
    sponsoredKillSwitchReason: settings.sponsoredKillSwitchReason || '',
    analyticsEnabled: Boolean(settings.analyticsEnabled),
    editorialContactEmail: settings.editorialContactEmail,
    updatedBy: '',
    updatedAt: settings.updatedAt,
  };
}

const VALID_PUBLICATION_STATUSES: readonly PublicationStatus[] = [
  'DRAFT',
  'SCHEDULED',
  'PUBLISHED',
  'ARCHIVED',
] as const;

export function isValidEntityId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

/**
 * Validates and normalizes an incoming `Article` payload for `POST /api/admin/articles`.
 * Enforces field-level bounds, slug format & uniqueness, and server-side `sanitizeEditorialHtml`.
 */
export function validateArticleInput(
  raw: unknown,
  existingArticles: Pick<Article, 'id' | 'slug'>[],
  nowIso: string
): { valid: boolean; article?: Article; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Article payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!isValidEntityId(id)) {
    return { valid: false, error: 'Article id is required and must be 1-128 alphanumeric/hyphen characters.' };
  }

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length < 3 || title.length > 180) {
    return { valid: false, error: 'Article title must be between 3 and 180 characters.' };
  }

  const rawSlug = typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : title;
  const slug = normalizeSlug(rawSlug);
  const slugCheck = checkSlugUniqueness(slug, existingArticles, id);
  if (!slugCheck.unique) {
    return { valid: false, error: slugCheck.reason || 'Invalid or duplicate article slug.' };
  }

  const excerpt = typeof input.excerpt === 'string' ? input.excerpt.trim() : '';
  if (excerpt.length < 10 || excerpt.length > 500) {
    return { valid: false, error: 'Article excerpt must be between 10 and 500 characters.' };
  }

  const rawBody = typeof input.body === 'string' ? input.body : '';
  const body = sanitizeEditorialHtml(rawBody);
  if (body.length < 20 || body.length > 50000) {
    return {
      valid: false,
      error: 'Sanitized article body must be between 20 and 50,000 characters.',
    };
  }

  const featuredImage =
    typeof input.featuredImage === 'string' && input.featuredImage.trim()
      ? input.featuredImage.trim().slice(0, 1000)
      : 'preset:tech-architecture';

  const imageAlt = typeof input.imageAlt === 'string' ? input.imageAlt.trim() : '';
  if (imageAlt.length < 3 || imageAlt.length > 250) {
    return { valid: false, error: 'Accessible imageAlt is required (3 to 250 characters).' };
  }

  const categorySlug = typeof input.categorySlug === 'string' ? input.categorySlug.trim() : '';
  if (categorySlug.length < 2 || categorySlug.length > 64 || !/^[a-z0-9-]+$/.test(categorySlug)) {
    return { valid: false, error: 'Valid categorySlug (2-64 lowercase alphanumeric/hyphen chars) is required.' };
  }

  const authorSlug = typeof input.authorSlug === 'string' ? input.authorSlug.trim() : '';
  if (authorSlug.length < 2 || authorSlug.length > 80 || !/^[a-z0-9-]+$/.test(authorSlug)) {
    return { valid: false, error: 'Valid authorSlug (2-80 lowercase alphanumeric/hyphen chars) is required.' };
  }

  const status = input.status as PublicationStatus;
  if (!VALID_PUBLICATION_STATUSES.includes(status)) {
    return {
      valid: false,
      error: `Article status must be one of: ${VALID_PUBLICATION_STATUSES.join(', ')}.`,
    };
  }

  const tags = Array.isArray(input.tags)
    ? input.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10)
    : [];

  const seoTitle =
    typeof input.seoTitle === 'string' && input.seoTitle.trim()
      ? input.seoTitle.trim().slice(0, 180)
      : `${title} | Livestyle360`;
  const metaDescription =
    typeof input.metaDescription === 'string' && input.metaDescription.trim()
      ? input.metaDescription.trim().slice(0, 320)
      : excerpt.slice(0, 160);
  const canonicalUrl =
    typeof input.canonicalUrl === 'string' && input.canonicalUrl.trim()
      ? input.canonicalUrl.trim().slice(0, 500)
      : `https://livestyle360.com/article/${slug}`;
  const editorialNotes =
    typeof input.editorialNotes === 'string' ? input.editorialNotes.trim().slice(0, 2000) : '';

  const readingTimeMinutes = calculateReadingTimeMinutes(body);
  const publishedAt =
    typeof input.publishedAt === 'string' && input.publishedAt.trim()
      ? input.publishedAt.trim().slice(0, 64)
      : nowIso;
  const createdAt =
    typeof input.createdAt === 'string' && input.createdAt.trim()
      ? input.createdAt.trim().slice(0, 64)
      : nowIso;

  return {
    valid: true,
    article: {
      id,
      title,
      slug,
      excerpt,
      body,
      featuredImage,
      imageAlt,
      categorySlug,
      tags,
      authorSlug,
      status,
      isFeatured: Boolean(input.isFeatured),
      isDemoContent: Boolean(input.isDemoContent),
      seoTitle,
      metaDescription,
      canonicalUrl,
      editorialNotes,
      readingTimeMinutes,
      publishedAt,
      createdAt,
      updatedAt: nowIso,
    },
  };
}

/**
 * Validates and normalizes an incoming `Category` payload for `POST /api/admin/categories`.
 */
export function validateCategoryInput(
  raw: unknown,
  nowIso: string
): { valid: boolean; category?: Category; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Category payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    return { valid: false, error: 'Category name must be between 2 and 80 characters.' };
  }

  const rawSlug = typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : name;
  const slug = normalizeSlug(rawSlug);
  if (slug.length < 2 || slug.length > 64 || !/^[a-z0-9-]+$/.test(slug)) {
    return { valid: false, error: 'Category slug must be 2-64 lowercase alphanumeric or hyphen characters.' };
  }

  const id = typeof input.id === 'string' && isValidEntityId(input.id.trim()) ? input.id.trim() : `cat-${slug}`;
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length < 10 || description.length > 400) {
    return { valid: false, error: 'Category description must be between 10 and 400 characters.' };
  }

  const leadKicker =
    typeof input.leadKicker === 'string' && input.leadKicker.trim()
      ? input.leadKicker.trim().slice(0, 80)
      : `${name} Desk`;
  const displayOrder =
    typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)
      ? Math.max(0, Math.min(100, Math.floor(input.displayOrder)))
      : 10;
  const createdAt =
    typeof input.createdAt === 'string' && input.createdAt.trim()
      ? input.createdAt.trim().slice(0, 64)
      : nowIso;

  return {
    valid: true,
    category: {
      id,
      name,
      slug,
      description,
      leadKicker,
      displayOrder,
      createdAt,
      updatedAt: nowIso,
    },
  };
}

/**
 * Validates and normalizes an incoming `Author` payload for `POST /api/admin/authors`.
 */
export function validateAuthorInput(
  raw: unknown,
  nowIso: string
): { valid: boolean; author?: Author; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Author payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 100) {
    return { valid: false, error: 'Author name must be between 2 and 100 characters.' };
  }

  const rawSlug = typeof input.slug === 'string' && input.slug.trim() ? input.slug.trim() : name;
  const slug = normalizeSlug(rawSlug);
  if (slug.length < 2 || slug.length > 80 || !/^[a-z0-9-]+$/.test(slug)) {
    return { valid: false, error: 'Author slug must be 2-80 lowercase alphanumeric or hyphen characters.' };
  }

  const id = typeof input.id === 'string' && isValidEntityId(input.id.trim()) ? input.id.trim() : `author-${slug}`;
  const roleTitle = typeof input.roleTitle === 'string' ? input.roleTitle.trim() : '';
  if (roleTitle.length < 2 || roleTitle.length > 120) {
    return { valid: false, error: 'Author roleTitle must be between 2 and 120 characters.' };
  }

  const bio = typeof input.bio === 'string' ? input.bio.trim() : '';
  if (bio.length < 10 || bio.length > 1000) {
    return { valid: false, error: 'Author bio must be between 10 and 1000 characters.' };
  }

  const beats = Array.isArray(input.beats)
    ? input.beats
        .filter((b): b is string => typeof b === 'string')
        .map((b) => b.trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const createdAt =
    typeof input.createdAt === 'string' && input.createdAt.trim()
      ? input.createdAt.trim().slice(0, 64)
      : nowIso;

  return {
    valid: true,
    author: {
      id,
      name,
      slug,
      roleTitle,
      bio,
      beats,
      isDemoProfile: Boolean(input.isDemoProfile),
      createdAt,
      updatedAt: nowIso,
    },
  };
}

/**
 * Validates an incoming admin audit log entry (`POST /api/admin/audit-logs`).
 */
export function validateAuditLogInput(
  raw: unknown,
  actorUid: string,
  actorEmail: string,
  nowIso: string,
  logId: string
): { valid: boolean; entry?: AuditLogEntry; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Audit log payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const action = typeof input.action === 'string' ? input.action.trim() : '';
  if (action.length < 3 || action.length > 120) {
    return { valid: false, error: 'Audit log action must be between 3 and 120 characters.' };
  }
  const targetType = typeof input.targetType === 'string' ? input.targetType.trim() : '';
  if (targetType.length < 3 || targetType.length > 80) {
    return { valid: false, error: 'Audit log targetType must be between 3 and 80 characters.' };
  }
  const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : '';
  if (targetId.length < 1 || targetId.length > 128) {
    return { valid: false, error: 'Audit log targetId must be between 1 and 128 characters.' };
  }
  const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
  if (summary.length < 5 || summary.length > 1000) {
    return { valid: false, error: 'Audit log summary must be between 5 and 1000 characters.' };
  }

  return {
    valid: true,
    entry: {
      logId,
      actorUid,
      actorEmail,
      action,
      targetType,
      targetId,
      summary,
      createdAt: nowIso,
    },
  };
}

export const ALLOWED_MEDIA_SVG_PRESETS: readonly string[] = [
  'preset:tech-architecture',
  'preset:finance-ledger',
  'preset:careers-studio',
  'preset:career-framework',
  'preset:lifestyle-interior',
  'preset:home-ergonomics',
  'preset:entertainment-cinema',
] as const;

/**
 * Validates an incoming CMS media asset registration payload (`POST /api/admin/media`).
 * Enforces strict SVG preset allowlisting, descriptive alt text, and rejects raw bucket paths or unsafe schemes.
 */
export function validateMediaAssetInput(
  raw: unknown,
  actorEmail: string,
  nowIso: string
): { valid: boolean; asset?: MediaAssetItem; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Media asset payload must be a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (title.length < 3 || title.length > 140) {
    return { valid: false, error: 'Media asset title must be between 3 and 140 characters.' };
  }

  const altText = typeof input.altText === 'string' ? input.altText.trim() : '';
  if (altText.length < 5 || altText.length > 250) {
    return {
      valid: false,
      error: 'Descriptive accessible altText (5 to 250 characters) is required for every media asset.',
    };
  }

  const svgPreset =
    typeof input.svgPreset === 'string' ? input.svgPreset.trim() : 'preset:tech-architecture';
  if (!ALLOWED_MEDIA_SVG_PRESETS.includes(svgPreset)) {
    return {
      valid: false,
      error: `svgPreset must be one of the approved illustration presets: ${ALLOWED_MEDIA_SVG_PRESETS.join(', ')}.`,
    };
  }

  const categorySlug =
    typeof input.categorySlug === 'string' && /^[a-z0-9-]+$/.test(input.categorySlug.trim())
      ? input.categorySlug.trim().slice(0, 64)
      : 'technology';

  const id =
    typeof input.id === 'string' && isValidEntityId(input.id.trim())
      ? input.id.trim()
      : `media-${Date.now()}`;

  const sizeBytes =
    typeof input.sizeBytes === 'number' && Number.isFinite(input.sizeBytes)
      ? Math.max(100, Math.min(5_000_000, Math.floor(input.sizeBytes)))
      : 4120;

  return {
    valid: true,
    asset: {
      id,
      title,
      altText,
      categorySlug,
      svgPreset,
      mimeType: 'image/svg+xml',
      sizeBytes,
      createdBy: actorEmail,
      createdAt: nowIso,
    },
  };
}


