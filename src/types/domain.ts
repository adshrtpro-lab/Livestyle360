export type PublicationStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';

export type ProviderStatus = 'DISABLED' | 'PENDING_REVIEW' | 'APPROVED' | 'SUSPENDED';

export type VerificationMethod =
  | 'SERVER_CALLBACK_SIGNED'
  | 'EDITORIAL_COMPREHENSION_QUIZ'
  | 'PARTNER_CODE_ATTESTATION'
  | 'UNVERIFIED_MANUAL_ONLY';

export type SponsoredActivityType =
  | 'RESEARCH_BRIEF_REVIEW'
  | 'PRODUCT_FEEDBACK_CHECKLIST'
  | 'SPONSORED_GUIDE_ATTESTATION'
  | 'EXTERNAL_OFFER_CALLBACK';

export type TaskSessionStatus =
  | 'CREATED'
  | 'IN_PROGRESS'
  | 'AWAITING_VERIFICATION'
  | 'VERIFIED'
  | 'FAILED'
  | 'EXPIRED'
  | 'UNDER_REVIEW'
  | 'CANCELLED';

export type ReceiptStatus =
  | 'PENDING_REVIEW'
  | 'PENDING_PAYMENT'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'PAID'
  | 'REJECTED'
  | 'EXPIRED';

export type AdminRole = 'SUPER_ADMIN' | 'EDITOR' | 'COMPLIANCE_AUDITOR';

export type SecuritySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  featuredImage: string;
  imageAlt: string;
  categorySlug: string;
  tags: string[];
  authorSlug: string;
  status: PublicationStatus;
  isFeatured: boolean;
  isDemoContent: boolean;
  seoTitle: string;
  metaDescription: string;
  canonicalUrl: string;
  editorialNotes: string;
  readingTimeMinutes: number;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  leadKicker: string;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Author {
  id: string;
  name: string;
  slug: string;
  roleTitle: string;
  bio: string;
  beats: string[];
  isDemoProfile: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SiteSettings {
  siteName: string;
  domain: string;
  sponsoredSubsystemEnabled: boolean;
  sponsoredKillSwitchReason: string;
  analyticsEnabled: boolean;
  editorialContactEmail: string;
  updatedBy: string;
  updatedAt: string;
}

export interface ProviderRegistryItem {
  providerId: string;
  name: string;
  status: ProviderStatus;
  permittedTrafficSources: string[];
  permittedPlacements: string[];
  incentivesPermitted: boolean;
  socialTrafficPermitted: boolean;
  redirectRestrictions: string;
  verificationMethod: VerificationMethod;
  writtenApprovalReference: string;
  adminNotes: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SponsoredOpportunity {
  opportunityId: string;
  slug: string;
  providerId: string;
  providerName: string;
  providerStatus: ProviderStatus;
  title: string;
  description: string;
  activityType: SponsoredActivityType;
  eligibilityConditions: string;
  permittedTrafficSources: string[];
  incentivesPermitted: boolean;
  socialTrafficPermitted: boolean;
  destinationUrl: string;
  redirectBehavior: string;
  completionRequirements: string;
  verificationMethod: VerificationMethod;
  verificationPrompt: string;
  rewardAmount: number;
  rewardCurrency: string;
  dailyLimit: number;
  perUserLimit: number;
  termsAndDisclosure: string;
  editorialBriefContent?: string;
  approvalStatus: ProviderStatus;
  enabled: boolean;
  isDemoOpportunity: boolean;
  adminNotes: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Private server-only verification configuration stored in `/opportunityVerificationSecrets/{opportunityId}`.
 * Must NEVER be included in public API responses, public Firestore documents, or client bundles (AUD-06).
 */
export interface OpportunityVerificationSecret {
  opportunityId: string;
  verificationMethod: VerificationMethod;
  expectedVerificationAnswer: string;
  updatedAt: string;
}

export interface TaskSession {
  sessionId: string;
  opportunityId: string;
  opportunitySlug: string;
  opportunityTitle: string;
  providerId: string;
  participantSessionKey: string;
  trafficSource: string;
  status: TaskSessionStatus;
  verificationMethod: VerificationMethod;
  minimumDwellSeconds: number;
  startedAtMs: number;
  expiresAtMs: number;
  verifiedAt: string;
  receiptId: string;
  failureReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskCompletion {
  completionId: string;
  sessionId: string;
  opportunityId: string;
  providerId: string;
  verificationMethod: VerificationMethod;
  evidenceSummary: string;
  receiptId: string;
  completedAt: string;
}

export interface CompletionReceipt {
  receiptId: string;
  publicLookupCode: string;
  tokenHash: string;
  tokenLastFour: string;
  sessionId: string;
  opportunityId: string;
  opportunityTitle: string;
  providerId: string;
  rewardAmount: number;
  rewardCurrency: string;
  status: ReceiptStatus;
  isDemoReceipt?: boolean;
  externalPaymentReference: string;
  reconciledBy: string;
  reconciledAt: string;
  rejectionReason: string;
  adminAuditNote: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Minimal allowlisted receipt projection returned to public clients upon valid secret token verification (AUD-07 / AUD-09).
 * Strictly excludes `tokenHash`, `reconciledBy`, `adminAuditNote`, `sessionId`, `receiptId`, and `tokenLastFour`.
 */
export interface PublicReceiptView {
  publicLookupCode: string;
  opportunityTitle: string;
  rewardAmount: number;
  rewardCurrency: string;
  status: ReceiptStatus;
  isDemoReceipt?: boolean;
  reconciledAt: string;
  rejectionReason: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface RateLimitRecord {
  bucketId: string;
  scope: string;
  count: number;
  windowStartMs: number;
  expiresAtMs: number;
  /**
   * Firestore Timestamp (or ISO string in local test store) populated for TTL policy compatibility.
   * Note: Populating this field alone does NOT cause automatic document deletion until a Firestore TTL
   * policy on `rateLimits.expiresAt` is separately configured and verified in the live database.
   */
  expiresAt?: unknown;
  updatedAt: string;
}

export interface AdminUser {
  uid: string;
  email: string;
  role: AdminRole;
  createdAt: string;
}

export interface AuditLogEntry {
  logId: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface SecurityEventEntry {
  eventId: string;
  severity: SecuritySeverity;
  eventType: string;
  details: string;
  createdAt: string;
}

export interface MediaAssetItem {
  id: string;
  title: string;
  altText: string;
  categorySlug: string;
  svgPreset: string;
  mimeType: string;
  sizeBytes: number;
  createdBy: string;
  createdAt: string;
}

export type AnalyticsEventName =
  | 'article_view'
  | 'category_view'
  | 'search_performed'
  | 'article_engagement'
  | 'sponsored_section_opened'
  | 'opportunity_details_viewed'
  | 'task_started'
  | 'task_verified'
  | 'receipt_status_changed';

/**
  * Server-authoritative per-opportunity participant lock record.
  * Enforces `perUserLimit` atomically across active `IN_PROGRESS` session reservations
  * and `VERIFIED` completions without relying on client-supplied `localStorage` keys.
  */
export interface ParticipantOpportunityLock {
  lockId: string;
  opportunityId: string;
  participantHash: string;
  verifiedCount: number;
  activeSessionId: string;
  activeSessionExpiresAtMs: number;
  updatedAt: string;
}

export interface PublicEditorialSnapshot {
  siteSettings: SiteSettings;
  articles: Article[];
  categories: Category[];
  authors: Author[];
}

export interface LedgerCounts {
  totalTaskSessions: number;
  totalTaskCompletions: number;
  totalReceipts: number;
  pendingReceiptsCount: number;
  approvedReceiptsCount: number;
  paidReceiptsCount: number;
  rejectedOrExpiredReceiptsCount: number;
  totalSecurityEvents: number;
  totalAuditLogs: number;
}

export interface ArticleSlugReservation {
  slug: string;
  articleId: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AdminLedgerQueryOptions {
  limit?: number;
  sessionsAfterStartedAtMs?: number;
  sessionsAfterId?: string;
  completionsAfterCompletedAt?: string;
  completionsAfterId?: string;
  receiptsAfterCreatedAt?: string;
  receiptsAfterId?: string;
  securityEventsAfterCreatedAt?: string;
  securityEventsAfterId?: string;
  auditLogsAfterCreatedAt?: string;
  auditLogsAfterId?: string;
  mediaAssetsAfterCreatedAt?: string;
  mediaAssetsAfterId?: string;
}



