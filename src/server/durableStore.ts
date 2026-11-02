import crypto from 'node:crypto';
import fs from 'node:fs';
import { Timestamp, type Firestore } from '@google-cloud/firestore';
import {
  INITIAL_ARTICLES,
  INITIAL_AUTHORS,
  INITIAL_CATEGORIES,
  INITIAL_OPPORTUNITIES,
  INITIAL_PROVIDERS,
  INITIAL_SITE_SETTINGS,
} from '../data/seedData';
import {
  checkSlugUniqueness,
  evaluateOpportunityEligibility,
  isEditorialSeedFallbackAllowed,
  isOpportunityPubliclyEligible,
  normalizeSlug,
  sanitizeEditorialHtml,
  toPublicArticleView,
  toPublicOpportunityView,
  toPublicSiteSettingsView,
  validateAdminConfigSyncInput,
  validateReconciliationTransition,
  verifyTaskSubmission,
} from '../lib/domainRules';
import type {
  AdminLedgerQueryOptions,
  Article,
  ArticleSlugReservation,
  AuditLogEntry,
  Author,
  Category,
  CompletionReceipt,
  LedgerCounts,
  MediaAssetItem,
  OpportunityVerificationSecret,
  ParticipantOpportunityLock,
  ProviderRegistryItem,
  PublicEditorialSnapshot,
  RateLimitRecord,
  ReceiptStatus,
  SecurityEventEntry,
  SiteSettings,
  SponsoredOpportunity,
  TaskCompletion,
  TaskSession,
} from '../types/domain';
import { INITIAL_VERIFICATION_SECRETS } from './privateVerificationSeeds';

export const INITIAL_MEDIA_ASSETS: MediaAssetItem[] = [
  {
    id: 'media-1',
    title: 'Home Network Segmentation Diagram',
    altText: 'Diagram showing router VLAN separation between work laptops and smart home devices',
    categorySlug: 'technology',
    svgPreset: 'preset:tech-architecture',
    mimeType: 'image/svg+xml',
    sizeBytes: 14200,
    createdBy: 'clara-vance',
    createdAt: '2026-03-01T10:00:00.000Z',
  },
  {
    id: 'media-2',
    title: 'Mid-Career Portfolio Evidence Framework',
    altText: 'Editorial chart comparing resume bullet points against verifiable case studies',
    categorySlug: 'education-careers',
    svgPreset: 'preset:career-framework',
    mimeType: 'image/svg+xml',
    sizeBytes: 12800,
    createdBy: 'marcus-thorne',
    createdAt: '2026-03-02T11:00:00.000Z',
  },
  {
    id: 'media-3',
    title: 'Acoustic Zoning & Circadian Lighting Floorplan',
    altText: 'Architectural floorplan illustrating daylight orientation and quiet work zones',
    categorySlug: 'lifestyle',
    svgPreset: 'preset:home-ergonomics',
    mimeType: 'image/svg+xml',
    sizeBytes: 15400,
    createdBy: 'elena-rostova',
    createdAt: '2026-03-03T12:00:00.000Z',
  },
];

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hmacSha256Hex(secret: string, value: string): string {
  return crypto.createHmac('sha256', secret).update(value, 'utf8').digest('hex');
}

/**
 * Cryptographic domain separation (Consistency Check A):
 * Derives independent 256-bit subkeys from `RATE_LIMIT_HMAC_SECRET` so the same raw HMAC key
 * is NEVER used directly for both rate-limit bucket hashing and `ls360_pid` cookie signing.
 */
export function deriveRateLimitSubkey(masterSecret: string): string {
  return hmacSha256Hex(masterSecret, 'ls360-kdf-v1:rate-limit-bucket-key');
}

export function deriveParticipantCookieSubkey(masterSecret: string): string {
  return hmacSha256Hex(masterSecret, 'ls360-kdf-v1:participant-cookie-signing-key');
}

export function deriveParticipantLockSubkey(masterSecret: string): string {
  return hmacSha256Hex(masterSecret, 'ls360-kdf-v1:participant-lock-derivation-key');
}

export const PARTICIPANT_COOKIE_NAME = 'ls360_pid';

/**
 * Generates a fresh cryptographically random server-issued participant identifier.
 */
export function generateServerParticipantId(): string {
  return `pid-${crypto.randomBytes(16).toString('hex')}`;
}

/**
 * Determines whether a task session consumes a slot in an opportunity's rolling 24-hour `dailyLimit` (M-02).
 * Excludes:
 * 1. Sessions started before `oneDayAgoMs`
 * 2. `CANCELLED`, `FAILED`, and `EXPIRED` sessions
 * 3. Stale `IN_PROGRESS` sessions where `nowMs >= s.expiresAtMs`
 */
export function isSessionCountingTowardDailyLimit(
  s: Pick<TaskSession, 'startedAtMs' | 'status' | 'expiresAtMs'>,
  oneDayAgoMs: number,
  nowMs: number
): boolean {
  if (s.startedAtMs < oneDayAgoMs) {
    return false;
  }
  if (s.status === 'CANCELLED' || s.status === 'FAILED' || s.status === 'EXPIRED') {
    return false;
  }
  if (s.status === 'IN_PROGRESS' && nowMs >= s.expiresAtMs) {
    return false;
  }
  return true;
}

/**
 * Signs a server-issued participant ID using the domain-separated participant-cookie subkey.
 */
export function createSignedParticipantCookieValue(
  participantId: string,
  masterSecret: string
): string {
  const normalizedId = participantId.trim();
  const cookieSubkey = deriveParticipantCookieSubkey(masterSecret);
  const signature = hmacSha256Hex(cookieSubkey, `pid-cookie:${normalizedId}`);
  return `${normalizedId}.${signature}`;
}

/**
 * Verifies a signed `ls360_pid` cookie value in constant time using the domain-separated participant-cookie subkey.
 * Returns the verified `participantId` if authentic, or `null` if missing, malformed, or tampered.
 */
export function verifySignedParticipantCookieValue(
  cookieValue: string | undefined,
  masterSecret: string
): string | null {
  if (!cookieValue || typeof cookieValue !== 'string' || !masterSecret) return null;
  const trimmed = cookieValue.trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx <= 4 || dotIdx >= trimmed.length - 1) return null;

  const participantId = trimmed.slice(0, dotIdx);
  const providedSigHex = trimmed.slice(dotIdx + 1);

  if (!/^pid-[a-f0-9]{16,64}$/.test(participantId)) {
    return null;
  }
  if (!/^[a-f0-9]{64}$/.test(providedSigHex)) {
    return null;
  }

  const cookieSubkey = deriveParticipantCookieSubkey(masterSecret);
  const expectedSigHex = hmacSha256Hex(cookieSubkey, `pid-cookie:${participantId}`);
  const providedBuf = Buffer.from(providedSigHex, 'hex');
  const expectedBuf = Buffer.from(expectedSigHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf) ? participantId : null;
}

/**
 * Parses an HTTP `Cookie` request header into a key/value map.
 */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const rawVal = pair.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

/**
 * Derives the HMAC-hashed participant key and deterministic per-opportunity lock document ID (`lockId`)
 * using the domain-separated participant-lock subkey (`deriveParticipantLockSubkey`).
 */
export function deriveParticipantOpportunityLockId(
  opportunityId: string,
  participantIdentifierOrHash: string,
  masterSecret: string
): { lockId: string; participantHash: string } {
  const lockSubkey = deriveParticipantLockSubkey(masterSecret);
  const normalized = (participantIdentifierOrHash || 'anonymous').trim();
  const isAlreadyParticipantHash = /^ph-[a-f0-9]{48}$/.test(normalized);
  const participantHash = isAlreadyParticipantHash
    ? normalized
    : `ph-${hmacSha256Hex(lockSubkey, `part-id:${normalized}`).slice(0, 48)}`;
  const lockKeyDigest = hmacSha256Hex(
    lockSubkey,
    `part-lock:${opportunityId}:${participantHash}`
  ).slice(0, 32);
  const safeOppId = opportunityId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return {
    lockId: `lock_${safeOppId}_${lockKeyDigest}`,
    participantHash,
  };
}

export interface GeneratedReceiptCredentials {
  secretToken: string;
  tokenHash: string;
  tokenLastFour: string;
  publicLookupCode: string;
}

export function generateSecureReceiptCredentials(): GeneratedReceiptCredentials {
  const rawBytes = crypto.randomBytes(18).toString('hex').toUpperCase();
  const formattedToken = `LS360-TKN-${rawBytes.slice(0, 8)}-${rawBytes.slice(8, 16)}-${rawBytes.slice(16, 24)}`;
  const tokenHash = sha256Hex(formattedToken);
  const tokenLastFour = formattedToken.slice(-4);
  const lookupBytes = crypto.randomBytes(4).toString('hex').toUpperCase();
  const publicLookupCode = `LS360-${lookupBytes.slice(0, 4)}-${lookupBytes.slice(4, 8)}`;
  return {
    secretToken: formattedToken,
    tokenHash,
    tokenLastFour,
    publicLookupCode,
  };
}

export interface StartTaskSessionParams {
  opportunityId: string;
  participantSessionKey: string;
  trafficSource: string;
  nowMs: number;
}

export type StartTaskSessionResult =
  | {
      eligible: true;
      session: TaskSession;
    }
  | {
      eligible: false;
      code: string;
      error: string;
    };

export interface VerifyTaskSessionParams {
  sessionId: string;
  submittedAnswer?: string;
  timerCompletedOnly: boolean;
  nowMs: number;
}

export type VerifyTaskSessionResult =
  | {
      outcome: 'NOT_FOUND';
      error: string;
    }
  | {
      outcome: 'SUBSYSTEM_OR_PROVIDER_DISABLED';
      error: string;
      session: TaskSession;
    }
  | {
      outcome: 'REJECTED';
      error: string;
      session: TaskSession;
    }
  | {
      outcome: 'VERIFIED';
      session: TaskSession;
      completion: TaskCompletion;
      receipt: CompletionReceipt;
      secretCompletionToken: string;
    };

export interface ReconcileReceiptParams {
  receiptId: string;
  targetStatus: ReceiptStatus;
  externalPaymentReference: string;
  rejectionReason: string;
  adminAuditNote: string;
  adminConfirmedExternalPayment: boolean;
  allowExceptionalPaidOverride: boolean;
  adminUid: string;
  adminEmail: string;
  nowMs: number;
}

export type ReconcileReceiptResult =
  | {
      outcome: 'NOT_FOUND';
      error: string;
    }
  | {
      outcome: 'INVALID_TRANSITION';
      error: string;
    }
  | {
      outcome: 'UPDATED';
      receipt: CompletionReceipt;
      auditLog: AuditLogEntry;
    };

export interface SyncAdminConfigParams {
  siteSettings?: Partial<SiteSettings>;
  providers?: ProviderRegistryItem[];
  opportunities?: (SponsoredOpportunity & { expectedVerificationAnswer?: string })[];
  verificationSecrets?: OpportunityVerificationSecret[];
  auditNote?: string;
  adminUid: string;
  adminEmail: string;
  nowMs: number;
}

export function buildConfigSyncAuditLog(params: {
  input: SyncAdminConfigParams;
  nextSettings: SiteSettings;
  nowIso: string;
}): AuditLogEntry {
  const { input, nextSettings, nowIso } = params;
  const logId = `log-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
  const noteSuffix = input.auditNote?.trim() ? ` Note: ${input.auditNote.trim()}` : '';

  const hasSettings = Boolean(input.siteSettings && Object.keys(input.siteSettings).length > 0);
  const provCount = Array.isArray(input.providers) ? input.providers.length : 0;
  const oppCount = Array.isArray(input.opportunities) ? input.opportunities.length : 0;

  if (provCount === 1 && !hasSettings && oppCount === 0) {
    const p = input.providers![0]!;
    return {
      logId,
      actorUid: input.adminUid,
      actorEmail: input.adminEmail,
      action: `PROVIDER_${p.status}`,
      targetType: 'ProviderRegistry',
      targetId: p.providerId,
      summary: `Provider "${p.name}" (${p.providerId}) saved with status=${p.status}, approvalRef=${p.writtenApprovalReference || 'NONE'}.${noteSuffix}`,
      createdAt: nowIso,
    };
  }

  if (oppCount === 1 && !hasSettings && provCount === 0) {
    const o = input.opportunities![0]!;
    return {
      logId,
      actorUid: input.adminUid,
      actorEmail: input.adminEmail,
      action: `OPPORTUNITY_${o.approvalStatus}`,
      targetType: 'SponsoredOpportunity',
      targetId: o.opportunityId,
      summary: `Opportunity "${o.title}" (${o.opportunityId}) saved with status=${o.approvalStatus}, enabled=${o.enabled}, method=${o.verificationMethod}.${noteSuffix}`,
      createdAt: nowIso,
    };
  }

  if (hasSettings && provCount === 0 && oppCount === 0) {
    return {
      logId,
      actorUid: input.adminUid,
      actorEmail: input.adminEmail,
      action: 'SITE_SETTINGS_UPDATED',
      targetType: 'SiteSettings',
      targetId: 'global',
      summary: `Site settings updated by ${input.adminEmail} (sponsoredSubsystemEnabled=${nextSettings.sponsoredSubsystemEnabled}).${noteSuffix}`,
      createdAt: nowIso,
    };
  }

  return {
    logId,
    actorUid: input.adminUid,
    actorEmail: input.adminEmail,
    action: 'ADMIN_CONFIG_SYNCED',
    targetType: 'SiteSettings',
    targetId: 'global',
    summary: `Admin ${input.adminEmail} synchronized operational configuration (sponsoredSubsystemEnabled=${nextSettings.sponsoredSubsystemEnabled}, providers=${provCount}, opportunities=${oppCount}).${noteSuffix}`,
    createdAt: nowIso,
  };
}

export const ADMIN_LEDGER_DEFAULT_LIMIT = 150;
export const ADMIN_LEDGER_MAX_LIMIT = 500;

export function resolveAdminLedgerQueryLimit(rawLimit?: number): number {
  if (typeof rawLimit !== 'number' || !Number.isFinite(rawLimit)) {
    return ADMIN_LEDGER_DEFAULT_LIMIT;
  }
  const intLimit = Math.trunc(rawLimit);
  if (intLimit < 1) return 1;
  if (intLimit > ADMIN_LEDGER_MAX_LIMIT) return ADMIN_LEDGER_MAX_LIMIT;
  return intLimit;
}

export interface LedgerSnapshot {
  siteSettings: SiteSettings;
  articles: Article[];
  categories: Category[];
  authors: Author[];
  mediaAssets: MediaAssetItem[];
  providers: ProviderRegistryItem[];
  opportunities: SponsoredOpportunity[];
  taskSessions: TaskSession[];
  taskCompletions: TaskCompletion[];
  completionReceipts: CompletionReceipt[];
  securityEvents: SecurityEventEntry[];
  auditLogs: AuditLogEntry[];
  ledgerCounts: LedgerCounts;
  queryLimit: number;
}

export interface DurableOperationalStore {
  readonly backendKind: 'firestore' | 'file-transactional-test';
  readonly databaseId: string;
  consumeRateLimit(params: {
    scope: string;
    subjectKey: string;
    maxRequests: number;
    windowMs: number;
    nowMs: number;
  }): Promise<{ allowed: boolean; count: number; resetAtMs: number }>;
  recordSecurityEvent(params: {
    severity: SecurityEventEntry['severity'];
    eventType: string;
    details: string;
    nowMs: number;
  }): Promise<SecurityEventEntry>;
  getPublicEditorialSnapshot(): Promise<PublicEditorialSnapshot>;
  saveArticle(params: {
    article: Article;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ article: Article; auditLog: AuditLogEntry }>;
  deleteArticle(params: {
    articleId: string;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ deletedId: string; auditLog: AuditLogEntry }>;
  saveCategory(params: {
    category: Category;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ category: Category; auditLog: AuditLogEntry }>;
  saveAuthor(params: {
    author: Author;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ author: Author; auditLog: AuditLogEntry }>;
  saveMediaAsset(params: {
    asset: MediaAssetItem;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ asset: MediaAssetItem; auditLog: AuditLogEntry }>;
  appendAuditLog(params: { entry: AuditLogEntry }): Promise<AuditLogEntry>;
  listPublicOpportunities(): Promise<SponsoredOpportunity[]>;
  getPublicOpportunityBySlug(slug: string): Promise<SponsoredOpportunity | null>;
  startTaskSession(params: StartTaskSessionParams): Promise<StartTaskSessionResult>;
  verifyTaskSessionAndIssueReceipt(
    params: VerifyTaskSessionParams
  ): Promise<VerifyTaskSessionResult>;
  lookupReceiptBySecretToken(params: {
    tokenHash: string;
    nowMs: number;
  }): Promise<CompletionReceipt | null>;
  reconcileReceipt(params: ReconcileReceiptParams): Promise<ReconcileReceiptResult>;
  syncAdminConfig(
    params: SyncAdminConfigParams
  ): Promise<{ siteSettings: SiteSettings; auditLog: AuditLogEntry }>;
  provisionInitialCatalog(params: {
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{
    provisionedCounts: {
      siteSettings: number;
      articles: number;
      categories: number;
      authors: number;
      providers: number;
      opportunities: number;
      verificationSecrets: number;
    };
    auditLogId: string;
  }>;
  getAdminLedgerSnapshot(options?: AdminLedgerQueryOptions): Promise<LedgerSnapshot>;
}

/**
 * Production Firestore Durable Operational Store.
 * Uses `@google-cloud/firestore` server transactions for rate limits, task sessions,
 * participant-opportunity locks, completions, receipts, editorial CMS records, and reconciliation.
 * Never falls back to in-memory Maps; if Firestore is unreachable or uncredentialed, throws so the API fails closed (HTTP 503).
 */
export class FirestoreDurableStore implements DurableOperationalStore {
  public readonly backendKind = 'firestore' as const;
  public readonly databaseId: string;
  private readonly db: Firestore;
  private readonly rateLimitHmacSecret: string;
  private readonly nodeEnv?: string;
  private readonly allowEditorialSeedFallback?: boolean;

  constructor(
    db: Firestore,
    databaseId: string,
    options?: {
      rateLimitHmacSecret?: string;
      nodeEnv?: string;
      allowEditorialSeedFallback?: boolean;
    }
  ) {
    this.db = db;
    this.databaseId = databaseId;
    this.rateLimitHmacSecret =
      options?.rateLimitHmacSecret ||
      process.env.RATE_LIMIT_HMAC_SECRET ||
      'ls360-default-hmac-secret-override-in-prod';
    this.nodeEnv = options?.nodeEnv;
    this.allowEditorialSeedFallback = options?.allowEditorialSeedFallback;
  }

  public async consumeRateLimit(params: {
    scope: string;
    subjectKey: string;
    maxRequests: number;
    windowMs: number;
    nowMs: number;
  }): Promise<{ allowed: boolean; count: number; resetAtMs: number }> {
    const rateLimitSubkey = deriveRateLimitSubkey(this.rateLimitHmacSecret);
    const bucketHash = hmacSha256Hex(rateLimitSubkey, `${params.scope}:${params.subjectKey}`);
    const bucketId = `rl-${bucketHash}`;
    const docRef = this.db.collection('rateLimits').doc(bucketId);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const nowIso = new Date(params.nowMs).toISOString();

      if (!snap.exists) {
        const expiresAtMs = params.nowMs + params.windowMs;
        const record: RateLimitRecord = {
          bucketId,
          scope: params.scope,
          count: 1,
          windowStartMs: params.nowMs,
          expiresAtMs,
          expiresAt: Timestamp.fromMillis(expiresAtMs),
          updatedAt: nowIso,
        };
        tx.set(docRef, record);
        return { allowed: true, count: 1, resetAtMs: record.expiresAtMs };
      }

      const existing = snap.data() as RateLimitRecord;
      if (params.nowMs >= existing.expiresAtMs) {
        const expiresAtMs = params.nowMs + params.windowMs;
        const resetRecord: RateLimitRecord = {
          bucketId,
          scope: params.scope,
          count: 1,
          windowStartMs: params.nowMs,
          expiresAtMs,
          expiresAt: Timestamp.fromMillis(expiresAtMs),
          updatedAt: nowIso,
        };
        tx.set(docRef, resetRecord);
        return { allowed: true, count: 1, resetAtMs: resetRecord.expiresAtMs };
      }

      const nextCount = existing.count + 1;
      const updatedRecord: RateLimitRecord = {
        ...existing,
        count: nextCount,
        updatedAt: nowIso,
      };
      tx.set(docRef, updatedRecord);
      return {
        allowed: nextCount <= params.maxRequests,
        count: nextCount,
        resetAtMs: existing.expiresAtMs,
      };
    });
  }

  public async recordSecurityEvent(params: {
    severity: SecurityEventEntry['severity'];
    eventType: string;
    details: string;
    nowMs: number;
  }): Promise<SecurityEventEntry> {
    const nonce = crypto.randomBytes(4).toString('hex');
    const entry: SecurityEventEntry = {
      eventId: `sec-${params.nowMs}-${nonce}`,
      severity: params.severity,
      eventType: params.eventType.slice(0, 100),
      details: params.details.slice(0, 1000),
      createdAt: new Date(params.nowMs).toISOString(),
    };
    await this.db.collection('securityEvents').doc(entry.eventId).set(entry);
    return entry;
  }

  public async getPublicEditorialSnapshot(): Promise<PublicEditorialSnapshot> {
    const articlesCollection = this.db.collection('articles') as unknown as {
      where?: (
        field: string,
        op: string,
        value: unknown
      ) => { get: () => Promise<{ empty: boolean; docs: { id: string; data: () => unknown }[] }> };
      get: () => Promise<{ empty: boolean; docs: { id: string; data: () => unknown }[] }>;
    };
    const publishedArticlesQuery =
      typeof articlesCollection.where === 'function'
        ? articlesCollection.where('status', '==', 'PUBLISHED')
        : articlesCollection;

    const [settingsSnap, articlesSnap, categoriesSnap, authorsSnap] = await Promise.all([
      this.db.collection('siteSettings').doc('global').get(),
      publishedArticlesQuery.get(),
      this.db.collection('categories').get(),
      this.db.collection('authors').get(),
    ]);

    const allowSeedFallback = isEditorialSeedFallbackAllowed(
      this.nodeEnv ?? process.env.NODE_ENV,
      this.allowEditorialSeedFallback
    );

    const rawSettings = settingsSnap.exists
      ? (settingsSnap.data() as SiteSettings)
      : INITIAL_SITE_SETTINGS;

    const rawArticles = articlesSnap.empty
      ? allowSeedFallback
        ? INITIAL_ARTICLES
        : []
      : articlesSnap.docs.map((d) => ({ ...(d.data() as Article), id: d.id }));

    const publishedArticles = rawArticles
      .filter((a) => a.status === 'PUBLISHED' && (allowSeedFallback || !a.isDemoContent))
      .map((a) => toPublicArticleView(a));

    const categories = categoriesSnap.empty
      ? allowSeedFallback
        ? INITIAL_CATEGORIES
        : []
      : categoriesSnap.docs
          .map((d) => ({ ...(d.data() as Category), id: d.id }))
          .sort((a, b) => a.displayOrder - b.displayOrder);

    const rawAuthors = authorsSnap.empty
      ? allowSeedFallback
        ? INITIAL_AUTHORS
        : []
      : authorsSnap.docs.map((d) => ({ ...(d.data() as Author), id: d.id }));

    const authors = rawAuthors.filter((au) => allowSeedFallback || !au.isDemoProfile);

    return {
      siteSettings: toPublicSiteSettingsView(rawSettings),
      articles: publishedArticles,
      categories,
      authors,
    };
  }

  public async saveArticle(params: {
    article: Article;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ article: Article; auditLog: AuditLogEntry }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const sanitizedBody = sanitizeEditorialHtml(params.article.body);
    const normalizedSlug = normalizeSlug(params.article.slug);

    return this.db.runTransaction(async (tx) => {
      const articlesCol = this.db.collection('articles');
      const slugReservationsCol = this.db.collection('articleSlugReservations');
      const docRef = articlesCol.doc(params.article.id);
      const newSlugRef = slugReservationsCol.doc(normalizedSlug);

      // 1. Perform all transactional reads BEFORE any transactional writes
      const existingDocSnap = await tx.get(docRef);
      const existingData = existingDocSnap?.exists
        ? (existingDocSnap.data() as Partial<Article>)
        : undefined;

      const newSlugSnap = await tx.get(newSlugRef);
      const previousNormalizedSlug = existingData?.slug
        ? normalizeSlug(existingData.slug)
        : undefined;

      let oldSlugRef: ReturnType<typeof slugReservationsCol.doc> | undefined;
      let oldSlugSnap: typeof newSlugSnap | undefined;
      if (previousNormalizedSlug && previousNormalizedSlug !== normalizedSlug) {
        oldSlugRef = slugReservationsCol.doc(previousNormalizedSlug);
        oldSlugSnap = await tx.get(oldSlugRef);
      }

      if (newSlugSnap?.exists) {
        const reservationData = newSlugSnap.data() as Partial<ArticleSlugReservation> | undefined;
        if (reservationData?.articleId && reservationData.articleId !== params.article.id) {
          const err = new Error(
            `Article slug "${normalizedSlug}" is already reserved by another article (${reservationData.articleId}).`
          );
          (err as Error & { code?: string }).code = 'DUPLICATE_ARTICLE_SLUG';
          throw err;
        }
      }

      if (typeof (articlesCol as unknown as { where?: unknown }).where === 'function') {
        const slugQuery = articlesCol.where('slug', '==', normalizedSlug);
        const slugSnap = await tx.get(slugQuery);
        const conflictDoc = slugSnap.docs.find((d) => {
          const docData = d.data() as Partial<Article> | undefined;
          const docId = d.id || docData?.id || '';
          return docId !== params.article.id;
        });
        if (conflictDoc) {
          const err = new Error(
            `Article slug "${normalizedSlug}" is already in use by another article.`
          );
          (err as Error & { code?: string }).code = 'DUPLICATE_ARTICLE_SLUG';
          throw err;
        }
      }

      const sanitizedArticle: Article = {
        ...params.article,
        slug: normalizedSlug,
        body: sanitizedBody,
        createdAt: existingData?.createdAt || params.article.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: existingDocSnap?.exists ? 'ARTICLE_UPDATED' : 'ARTICLE_CREATED',
        targetType: 'Article',
        targetId: sanitizedArticle.id,
        summary: `Saved article "${sanitizedArticle.title}" (status=${sanitizedArticle.status}, slug=${sanitizedArticle.slug}).`,
        createdAt: nowIso,
      };

      // 2. Perform all transactional writes atomically
      if (oldSlugRef) {
        const oldReservation = oldSlugSnap?.exists
          ? (oldSlugSnap.data() as Partial<ArticleSlugReservation>)
          : undefined;
        if (
          !oldSlugSnap?.exists ||
          !oldReservation?.articleId ||
          oldReservation.articleId === params.article.id
        ) {
          if (typeof (tx as unknown as { delete?: (r: unknown) => void }).delete === 'function') {
            tx.delete(oldSlugRef);
          }
        }
      }

      const slugReservation: ArticleSlugReservation = {
        slug: normalizedSlug,
        articleId: sanitizedArticle.id,
        updatedAt: nowIso,
        updatedBy: params.adminEmail,
      };
      tx.set(newSlugRef, slugReservation);

      const { id: _id, ...firestoreData } = sanitizedArticle;
      tx.set(docRef, firestoreData);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);

      return { article: sanitizedArticle, auditLog };
    });
  }

  public async deleteArticle(params: {
    articleId: string;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ deletedId: string; auditLog: AuditLogEntry }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const auditLog: AuditLogEntry = {
      logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      action: 'ARTICLE_DELETED',
      targetType: 'Article',
      targetId: params.articleId,
      summary: `Deleted article ${params.articleId}.`,
      createdAt: nowIso,
    };

    await this.db.runTransaction(async (tx) => {
      const articleRef = this.db.collection('articles').doc(params.articleId);
      const slugReservationsCol = this.db.collection('articleSlugReservations');
      let slugRefToRelease: ReturnType<typeof slugReservationsCol.doc> | undefined;

      if (typeof (tx as unknown as { get?: unknown }).get === 'function') {
        const existingSnap = await tx.get(articleRef);
        const existingArticle = existingSnap?.exists
          ? (existingSnap.data() as Partial<Article>)
          : undefined;
        const existingSlug = existingArticle?.slug
          ? normalizeSlug(existingArticle.slug)
          : undefined;
        if (existingSlug) {
          const candidateSlugRef = slugReservationsCol.doc(existingSlug);
          const slugSnap = await tx.get(candidateSlugRef);
          const slugReservation = slugSnap?.exists
            ? (slugSnap.data() as Partial<ArticleSlugReservation>)
            : undefined;
          if (
            !slugSnap?.exists ||
            !slugReservation?.articleId ||
            slugReservation.articleId === params.articleId
          ) {
            slugRefToRelease = candidateSlugRef;
          }
        }
      }

      if (slugRefToRelease) {
        tx.delete(slugRefToRelease);
      }
      tx.delete(articleRef);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);
    });

    return { deletedId: params.articleId, auditLog };
  }

  public async saveCategory(params: {
    category: Category;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ category: Category; auditLog: AuditLogEntry }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const updatedCategory: Category = {
      ...params.category,
      updatedAt: nowIso,
    };
    const auditLog: AuditLogEntry = {
      logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      action: 'CATEGORY_SAVED',
      targetType: 'Category',
      targetId: updatedCategory.id,
      summary: `Saved category "${updatedCategory.name}" (slug=${updatedCategory.slug}).`,
      createdAt: nowIso,
    };

    const { id, ...firestoreData } = updatedCategory;
    await this.db.runTransaction(async (tx) => {
      tx.set(this.db.collection('categories').doc(id), firestoreData);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);
    });

    return { category: updatedCategory, auditLog };
  }

  public async saveAuthor(params: {
    author: Author;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ author: Author; auditLog: AuditLogEntry }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const updatedAuthor: Author = {
      ...params.author,
      updatedAt: nowIso,
    };
    const auditLog: AuditLogEntry = {
      logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      action: 'AUTHOR_SAVED',
      targetType: 'Author',
      targetId: updatedAuthor.id,
      summary: `Saved author profile "${updatedAuthor.name}" (slug=${updatedAuthor.slug}).`,
      createdAt: nowIso,
    };

    const { id, ...firestoreData } = updatedAuthor;
    await this.db.runTransaction(async (tx) => {
      tx.set(this.db.collection('authors').doc(id), firestoreData);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);
    });

    return { author: updatedAuthor, auditLog };
  }

  public async saveMediaAsset(params: {
    asset: MediaAssetItem;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ asset: MediaAssetItem; auditLog: AuditLogEntry }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const savedAsset: MediaAssetItem = {
      ...params.asset,
      createdBy: params.adminEmail,
      createdAt: params.asset.createdAt || nowIso,
    };
    const auditLog: AuditLogEntry = {
      logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      actorUid: params.adminUid,
      actorEmail: params.adminEmail,
      action: 'MEDIA_ASSET_SAVED',
      targetType: 'MediaAsset',
      targetId: savedAsset.id,
      summary: `Registered media asset "${savedAsset.title}" (${savedAsset.svgPreset}) with alt text "${savedAsset.altText}".`,
      createdAt: nowIso,
    };

    const { id, ...firestoreData } = savedAsset;
    await this.db.runTransaction(async (tx) => {
      tx.set(this.db.collection('mediaAssets').doc(id), firestoreData);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);
    });

    return { asset: savedAsset, auditLog };
  }

  public async appendAuditLog(params: { entry: AuditLogEntry }): Promise<AuditLogEntry> {
    await this.db.collection('auditLogs').doc(params.entry.logId).set(params.entry);
    return params.entry;
  }

  public async listPublicOpportunities(): Promise<SponsoredOpportunity[]> {
    const [settingsSnap, oppsSnap, provSnap] = await Promise.all([
      this.db.collection('siteSettings').doc('global').get(),
      this.db.collection('sponsoredOpportunities').get(),
      this.db.collection('providerRegistry').get(),
    ]);

    const siteSettings = settingsSnap.exists
      ? (settingsSnap.data() as SiteSettings)
      : INITIAL_SITE_SETTINGS;

    if (!siteSettings.sponsoredSubsystemEnabled) {
      return [];
    }

    const providers = provSnap.empty
      ? INITIAL_PROVIDERS
      : provSnap.docs.map((d) => d.data() as ProviderRegistryItem);
    const providerMap = new Map(providers.map((p) => [p.providerId, p]));

    const opps = oppsSnap.empty
      ? INITIAL_OPPORTUNITIES
      : oppsSnap.docs.map((d) => d.data() as SponsoredOpportunity);

    return opps
      .filter((o) =>
        isOpportunityPubliclyEligible(siteSettings, providerMap.get(o.providerId) ?? null, o)
      )
      .map((o) => toPublicOpportunityView(o));
  }

  public async getPublicOpportunityBySlug(slug: string): Promise<SponsoredOpportunity | null> {
    const publicOpps = await this.listPublicOpportunities();
    const found = publicOpps.find((o) => o.slug === slug);
    return found ? toPublicOpportunityView(found) : null;
  }

  public async startTaskSession(input: StartTaskSessionParams): Promise<StartTaskSessionResult> {
    const settingsRef = this.db.collection('siteSettings').doc('global');
    const oppRef = this.db.collection('sponsoredOpportunities').doc(input.opportunityId);
    const { lockId, participantHash } = deriveParticipantOpportunityLockId(
      input.opportunityId,
      input.participantSessionKey,
      this.rateLimitHmacSecret
    );
    const lockRef = this.db.collection('opportunityParticipantLocks').doc(lockId);
    const oneDayAgoMs = input.nowMs - 24 * 60 * 60 * 1000;

    return this.db.runTransaction(async (tx) => {
      // Phase 5C.2 Section 5: Bounded rolling 24-hour query on `taskSessions`
      // (`opportunityId == input.opportunityId` AND `startedAtMs >= oneDayAgoMs`), backed by the
      // composite index `(opportunityId ASC, startedAtMs ASC)` in `firestore.indexes.json`.
      // Avoids loading historical sessions older than 24 hours while preserving exact rolling 24-hour
      // `dailyLimit` semantics, exclusion of `CANCELLED`/`FAILED` sessions, and atomic per-participant
      // completion & concurrency enforcement via `opportunityParticipantLocks/{lockId}` (`tx.get(lockRef)`).
      const rollingWindowSessionsQuery = this.db
        .collection('taskSessions')
        .where('opportunityId', '==', input.opportunityId)
        .where('startedAtMs', '>=', oneDayAgoMs);

      const [settingsSnap, oppSnap, sessionsQuerySnap, lockSnap] = await Promise.all([
        tx.get(settingsRef),
        tx.get(oppRef),
        tx.get(rollingWindowSessionsQuery),
        tx.get(lockRef),
      ]);

      const siteSettings = settingsSnap.exists
        ? (settingsSnap.data() as SiteSettings)
        : INITIAL_SITE_SETTINGS;

      const opportunity = oppSnap.exists
        ? (oppSnap.data() as SponsoredOpportunity)
        : (INITIAL_OPPORTUNITIES.find((o) => o.opportunityId === input.opportunityId) ?? null);

      let provider: ProviderRegistryItem | null = null;
      if (opportunity) {
        const provRef = this.db.collection('providerRegistry').doc(opportunity.providerId);
        const provSnap = await tx.get(provRef);
        provider = provSnap.exists
          ? (provSnap.data() as ProviderRegistryItem)
          : (INITIAL_PROVIDERS.find((p) => p.providerId === opportunity.providerId) ?? null);
      }

      const recentSessions = sessionsQuerySnap.docs.map((d) => d.data() as TaskSession);
      // Daily limit counting (M-02): exclude CANCELLED, FAILED, EXPIRED, and stale IN_PROGRESS sessions
      // where nowMs >= expiresAtMs. Note: sharded daily counters remain a separate future requirement
      // before high-volume public task campaigns.
      const activeTodayCount = recentSessions.filter((s) =>
        isSessionCountingTowardDailyLimit(s, oneDayAgoMs, input.nowMs)
      ).length;

      const existingLock = lockSnap.exists
        ? (lockSnap.data() as ParticipantOpportunityLock)
        : null;

      let hasLiveReservation = false;
      let expiredSessionToUpdate: TaskSession | null = null;

      if (existingLock && existingLock.activeSessionId) {
        let activeSessionDoc = recentSessions.find(
          (s) => s.sessionId === existingLock.activeSessionId
        );
        if (!activeSessionDoc) {
          const directActiveSnap = await tx.get(
            this.db.collection('taskSessions').doc(existingLock.activeSessionId)
          );
          if (directActiveSnap.exists) {
            activeSessionDoc = directActiveSnap.data() as TaskSession;
          }
        }
        if (activeSessionDoc) {
          if (
            activeSessionDoc.status === 'IN_PROGRESS' &&
            input.nowMs < activeSessionDoc.expiresAtMs &&
            input.nowMs < existingLock.activeSessionExpiresAtMs
          ) {
            hasLiveReservation = true;
          } else if (
            activeSessionDoc.status === 'IN_PROGRESS' &&
            input.nowMs >= activeSessionDoc.expiresAtMs
          ) {
            expiredSessionToUpdate = {
              ...activeSessionDoc,
              status: 'EXPIRED',
              failureReason: 'Session expired prior to new session initiation.',
              updatedAt: new Date(input.nowMs).toISOString(),
            };
          }
        }
      }

      const recentVerifiedCount = recentSessions.filter(
        (s) =>
          (s.participantSessionKey === participantHash ||
            s.participantSessionKey === input.participantSessionKey) &&
          s.status === 'VERIFIED'
      ).length;

      const verifiedCount = Math.max(existingLock?.verifiedCount ?? 0, recentVerifiedCount);
      const participantCompletedCount = hasLiveReservation
        ? Math.max(verifiedCount + 1, opportunity?.perUserLimit ?? 1)
        : verifiedCount;

      const eligibility = evaluateOpportunityEligibility({
        siteSettings,
        provider,
        opportunity,
        trafficSource: input.trafficSource,
        activeTodayCount,
        participantCompletedCount,
      });

      if (!eligibility.eligible || !opportunity) {
        const nowIso = new Date(input.nowMs).toISOString();
        const secId = `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
        tx.set(this.db.collection('securityEvents').doc(secId), {
          eventId: secId,
          severity: eligibility.code === 'KILL_SWITCH_ACTIVE' ? 'MEDIUM' : 'LOW',
          eventType: `TASK_START_REJECTED_${eligibility.code}`,
          details: `Task start blocked for opportunity=${input.opportunityId}, source=${input.trafficSource}: ${eligibility.message}`,
          createdAt: nowIso,
        } satisfies SecurityEventEntry);

        if (expiredSessionToUpdate) {
          tx.set(
            this.db.collection('taskSessions').doc(expiredSessionToUpdate.sessionId),
            expiredSessionToUpdate
          );
        }

        return {
          eligible: false,
          code: eligibility.code,
          error:
            hasLiveReservation && verifiedCount < (opportunity?.perUserLimit ?? 1)
              ? 'An active task session is already in progress for this opportunity, or your per-participant completion limit has been reached.'
              : eligibility.message,
        };
      }

      if (expiredSessionToUpdate) {
        tx.set(
          this.db.collection('taskSessions').doc(expiredSessionToUpdate.sessionId),
          expiredSessionToUpdate
        );
      }

      const nowIso = new Date(input.nowMs).toISOString();
      const sessionId = `sess-${input.nowMs}-${crypto.randomBytes(5).toString('hex')}`;
      const expiresAtMs = input.nowMs + 30 * 60 * 1000;
      const session: TaskSession = {
        sessionId,
        opportunityId: opportunity.opportunityId,
        opportunitySlug: opportunity.slug,
        opportunityTitle: opportunity.title,
        providerId: opportunity.providerId,
        participantSessionKey: participantHash,
        trafficSource: input.trafficSource.toUpperCase().trim(),
        status: 'IN_PROGRESS',
        verificationMethod: opportunity.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: input.nowMs,
        expiresAtMs,
        verifiedAt: '',
        receiptId: '',
        failureReason: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const updatedLock: ParticipantOpportunityLock = {
        lockId,
        opportunityId: opportunity.opportunityId,
        participantHash,
        verifiedCount,
        activeSessionId: sessionId,
        activeSessionExpiresAtMs: expiresAtMs,
        updatedAt: nowIso,
      };

      tx.set(this.db.collection('taskSessions').doc(sessionId), session);
      tx.set(lockRef, updatedLock);
      return {
        eligible: true,
        session,
      };
    });
  }

  public async verifyTaskSessionAndIssueReceipt(
    input: VerifyTaskSessionParams
  ): Promise<VerifyTaskSessionResult> {
    const sessionRef = this.db.collection('taskSessions').doc(input.sessionId);
    const settingsRef = this.db.collection('siteSettings').doc('global');

    return this.db.runTransaction(async (tx) => {
      const [sessionSnap, settingsSnap] = await Promise.all([
        tx.get(sessionRef),
        tx.get(settingsRef),
      ]);

      if (!sessionSnap.exists) {
        return {
          outcome: 'NOT_FOUND',
          error: 'Task session not found or invalid sessionId.',
        };
      }

      const session = sessionSnap.data() as TaskSession;
      const siteSettings = settingsSnap.exists
        ? (settingsSnap.data() as SiteSettings)
        : INITIAL_SITE_SETTINGS;

      const oppRef = this.db.collection('sponsoredOpportunities').doc(session.opportunityId);
      const provRef = this.db.collection('providerRegistry').doc(session.providerId);
      const secretRef = this.db
        .collection('opportunityVerificationSecrets')
        .doc(session.opportunityId);
      const { lockId, participantHash } = deriveParticipantOpportunityLockId(
        session.opportunityId,
        session.participantSessionKey,
        this.rateLimitHmacSecret
      );
      const lockRef = this.db.collection('opportunityParticipantLocks').doc(lockId);

      // Deterministic receipt & completion IDs per sessionId prevent duplicate issuance on concurrent requests
      const deterministicCompletionId = `comp-${session.sessionId}`;
      const deterministicReceiptId = `rcpt-${session.sessionId}`;
      const completionRef = this.db.collection('taskCompletions').doc(deterministicCompletionId);
      const receiptRef = this.db.collection('completionReceipts').doc(deterministicReceiptId);

      const [oppSnap, provSnap, secretSnap, existingCompletionSnap, existingReceiptSnap, lockSnap] =
        await Promise.all([
          tx.get(oppRef),
          tx.get(provRef),
          tx.get(secretRef),
          tx.get(completionRef),
          tx.get(receiptRef),
          tx.get(lockRef),
        ]);

      const opportunity = oppSnap.exists
        ? (oppSnap.data() as SponsoredOpportunity)
        : (INITIAL_OPPORTUNITIES.find((o) => o.opportunityId === session.opportunityId) ?? null);

      const provider = provSnap.exists
        ? (provSnap.data() as ProviderRegistryItem)
        : (INITIAL_PROVIDERS.find((p) => p.providerId === session.providerId) ?? null);

      const existingLock = lockSnap.exists
        ? (lockSnap.data() as ParticipantOpportunityLock)
        : null;

      const nowIso = new Date(input.nowMs).toISOString();

      if (
        !opportunity ||
        !provider ||
        !isOpportunityPubliclyEligible(siteSettings, provider, opportunity)
      ) {
        const cancelledSession: TaskSession = {
          ...session,
          status: 'CANCELLED',
          failureReason:
            'Sponsored subsystem or provider was paused before verification completed.',
          updatedAt: nowIso,
        };
        tx.set(sessionRef, cancelledSession);
        if (existingLock && existingLock.activeSessionId === session.sessionId) {
          tx.set(lockRef, {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          } satisfies ParticipantOpportunityLock);
        }
        return {
          outcome: 'SUBSYSTEM_OR_PROVIDER_DISABLED',
          error:
            'Sponsored subsystem or provider was disabled before verification could be finalized.',
          session: cancelledSession,
        };
      }

      if (
        session.status === 'VERIFIED' ||
        existingCompletionSnap.exists ||
        existingReceiptSnap.exists
      ) {
        const secId = `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
        tx.set(this.db.collection('securityEvents').doc(secId), {
          eventId: secId,
          severity: 'MEDIUM',
          eventType: 'TASK_VERIFY_DUPLICATE_BLOCKED',
          details: `Duplicate verification attempt blocked for session=${session.sessionId} (${session.opportunityId}).`,
          createdAt: nowIso,
        } satisfies SecurityEventEntry);
        return {
          outcome: 'REJECTED',
          error: 'This task session has already been verified. Duplicate claims are blocked.',
          session,
        };
      }

      // Enforce per-opportunity participant completion limit inside verification transaction
      const currentVerifiedCount = existingLock?.verifiedCount ?? 0;
      if (opportunity.perUserLimit > 0 && currentVerifiedCount >= opportunity.perUserLimit) {
        const limitFailedSession: TaskSession = {
          ...session,
          status: 'FAILED',
          failureReason:
            'Per-participant completion limit has already been reached for this opportunity.',
          updatedAt: nowIso,
        };
        tx.set(sessionRef, limitFailedSession);
        if (existingLock && existingLock.activeSessionId === session.sessionId) {
          tx.set(lockRef, {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          } satisfies ParticipantOpportunityLock);
        }
        const secId = `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
        tx.set(this.db.collection('securityEvents').doc(secId), {
          eventId: secId,
          severity: 'MEDIUM',
          eventType: 'PARTICIPANT_LIMIT_EXCEEDED_ON_VERIFY',
          details: `Blocked parallel/repeat verification for lock=${lockId}, session=${session.sessionId}.`,
          createdAt: nowIso,
        } satisfies SecurityEventEntry);
        return {
          outcome: 'REJECTED',
          error: 'You have already reached the per-participant completion limit for this opportunity.',
          session: limitFailedSession,
        };
      }

      const secretRecord = secretSnap.exists
        ? (secretSnap.data() as OpportunityVerificationSecret)
        : (INITIAL_VERIFICATION_SECRETS.find((s) => s.opportunityId === session.opportunityId) ??
          null);

      const verification = verifyTaskSubmission({
        session,
        opportunity,
        expectedVerificationAnswer: secretRecord?.expectedVerificationAnswer,
        nowMs: input.nowMs,
        submittedAnswer: input.submittedAnswer,
        timerCompletedOnly: input.timerCompletedOnly,
      });

      if (!verification.verified) {
        const updatedSession: TaskSession = {
          ...session,
          status: verification.nextStatus,
          failureReason: verification.reason,
          updatedAt: nowIso,
        };
        tx.set(sessionRef, updatedSession);

        if (
          existingLock &&
          existingLock.activeSessionId === session.sessionId &&
          ['FAILED', 'EXPIRED', 'CANCELLED'].includes(verification.nextStatus)
        ) {
          tx.set(lockRef, {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          } satisfies ParticipantOpportunityLock);
        }

        const secId = `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
        tx.set(this.db.collection('securityEvents').doc(secId), {
          eventId: secId,
          severity: input.timerCompletedOnly ? 'HIGH' : 'MEDIUM',
          eventType: input.timerCompletedOnly
            ? 'TIMER_ONLY_VERIFICATION_BLOCKED'
            : 'TASK_VERIFY_REJECTED',
          details: `Session ${session.sessionId} (${session.opportunityId}) rejected: ${verification.reason}`,
          createdAt: nowIso,
        } satisfies SecurityEventEntry);

        return {
          outcome: 'REJECTED',
          error: verification.reason,
          session: updatedSession,
        };
      }

      const creds = generateSecureReceiptCredentials();
      const expiresAtIso = new Date(input.nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

      const verifiedSession: TaskSession = {
        ...session,
        status: 'VERIFIED',
        verifiedAt: nowIso,
        receiptId: deterministicReceiptId,
        failureReason: '',
        updatedAt: nowIso,
      };

      const completion: TaskCompletion = {
        completionId: deterministicCompletionId,
        sessionId: session.sessionId,
        opportunityId: opportunity.opportunityId,
        providerId: opportunity.providerId,
        verificationMethod: opportunity.verificationMethod,
        evidenceSummary: verification.evidenceSummary || 'Verified by server.',
        receiptId: deterministicReceiptId,
        completedAt: nowIso,
      };

      const receipt: CompletionReceipt = {
        receiptId: deterministicReceiptId,
        publicLookupCode: creds.publicLookupCode,
        tokenHash: creds.tokenHash,
        tokenLastFour: creds.tokenLastFour,
        sessionId: session.sessionId,
        opportunityId: opportunity.opportunityId,
        opportunityTitle: opportunity.title,
        providerId: opportunity.providerId,
        rewardAmount: opportunity.rewardAmount,
        rewardCurrency: opportunity.rewardCurrency,
        status: 'PENDING_REVIEW',
        isDemoReceipt: Boolean(opportunity.isDemoOpportunity),
        externalPaymentReference: '',
        reconciledBy: '',
        reconciledAt: '',
        rejectionReason: '',
        adminAuditNote:
          'System generated upon on-site task submission. Awaiting independent administrative verification; static comprehension responses do not establish an external advertiser conversion.',
        expiresAt: expiresAtIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const updatedLock: ParticipantOpportunityLock = {
        lockId,
        opportunityId: opportunity.opportunityId,
        participantHash,
        verifiedCount: currentVerifiedCount + 1,
        activeSessionId:
          existingLock && existingLock.activeSessionId !== session.sessionId
            ? existingLock.activeSessionId
            : '',
        activeSessionExpiresAtMs:
          existingLock && existingLock.activeSessionId !== session.sessionId
            ? existingLock.activeSessionExpiresAtMs
            : 0,
        updatedAt: nowIso,
      };

      tx.set(sessionRef, verifiedSession);
      tx.set(completionRef, completion);
      tx.set(receiptRef, receipt);
      tx.set(lockRef, updatedLock);

      return {
        outcome: 'VERIFIED',
        session: verifiedSession,
        completion,
        receipt,
        secretCompletionToken: creds.secretToken,
      };
    });
  }

  public async lookupReceiptBySecretToken(params: {
    tokenHash: string;
    nowMs: number;
  }): Promise<CompletionReceipt | null> {
    const snap = await this.db
      .collection('completionReceipts')
      .where('tokenHash', '==', params.tokenHash)
      .limit(1)
      .get();

    if (snap.empty) {
      await this.recordSecurityEvent({
        severity: 'LOW',
        eventType: 'RECEIPT_LOOKUP_MISS',
        details: `Receipt lookup miss for tokenHash prefix=${params.tokenHash.slice(0, 10)}...`,
        nowMs: params.nowMs,
      });
      return null;
    }

    return snap.docs[0]!.data() as CompletionReceipt;
  }

  public async reconcileReceipt(input: ReconcileReceiptParams): Promise<ReconcileReceiptResult> {
    const receiptRef = this.db.collection('completionReceipts').doc(input.receiptId);

    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(receiptRef);
      if (!snap.exists) {
        return {
          outcome: 'NOT_FOUND',
          error: 'Completion receipt not found.',
        };
      }

      const rawReceipt = snap.data() as CompletionReceipt;
      const oppSnap = await tx.get(
        this.db.collection('sponsoredOpportunities').doc(rawReceipt.opportunityId)
      );
      const linkedOpportunity = oppSnap.exists
        ? (oppSnap.data() as SponsoredOpportunity)
        : (INITIAL_OPPORTUNITIES.find((o) => o.opportunityId === rawReceipt.opportunityId) ?? null);
      const isDemo = Boolean(rawReceipt.isDemoReceipt || linkedOpportunity?.isDemoOpportunity);
      const currentReceipt: CompletionReceipt = {
        ...rawReceipt,
        isDemoReceipt: isDemo,
      };
      const nowIso = new Date(input.nowMs).toISOString();

      const validation = validateReconciliationTransition({
        currentReceipt,
        targetStatus: input.targetStatus,
        externalPaymentReference: input.externalPaymentReference,
        rejectionReason: input.rejectionReason,
        adminAuditNote: input.adminAuditNote,
        adminConfirmedExternalPayment: input.adminConfirmedExternalPayment,
        allowExceptionalPaidOverride: input.allowExceptionalPaidOverride,
      });

      if (!validation.valid) {
        const secId = `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`;
        tx.set(this.db.collection('securityEvents').doc(secId), {
          eventId: secId,
          severity: 'MEDIUM',
          eventType: 'RECONCILIATION_TRANSITION_BLOCKED',
          details: `Blocked transition ${currentReceipt.status} -> ${input.targetStatus} on ${currentReceipt.receiptId} by ${input.adminEmail}: ${validation.error}`,
          createdAt: nowIso,
        } satisfies SecurityEventEntry);

        return {
          outcome: 'INVALID_TRANSITION',
          error: validation.error || 'Invalid reconciliation state transition.',
        };
      }

      const updatedReceipt: CompletionReceipt = {
        ...currentReceipt,
        status: input.targetStatus,
        externalPaymentReference:
          input.targetStatus === 'PAID'
            ? input.externalPaymentReference.trim()
            : currentReceipt.externalPaymentReference,
        rejectionReason:
          input.targetStatus === 'REJECTED' ? input.rejectionReason.trim() : '',
        reconciledBy: input.adminEmail,
        reconciledAt: nowIso,
        adminAuditNote: input.adminAuditNote.trim(),
        updatedAt: nowIso,
      };

      const auditLog: AuditLogEntry = {
        logId: `log-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: input.adminUid,
        actorEmail: input.adminEmail,
        action: `RECEIPT_RECONCILED_${input.targetStatus}`,
        targetType: 'CompletionReceipt',
        targetId: updatedReceipt.receiptId,
        summary: `Reconciled receipt ${updatedReceipt.publicLookupCode} (${updatedReceipt.receiptId}) from ${currentReceipt.status} to ${input.targetStatus}. External Ref: ${updatedReceipt.externalPaymentReference || 'N/A'}. Note: ${updatedReceipt.adminAuditNote}`,
        createdAt: nowIso,
      };

      tx.set(receiptRef, updatedReceipt);
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);

      return {
        outcome: 'UPDATED',
        receipt: updatedReceipt,
        auditLog,
      };
    });
  }

  public async syncAdminConfig(
    input: SyncAdminConfigParams
  ): Promise<{ siteSettings: SiteSettings; auditLog: AuditLogEntry }> {
    const settingsRef = this.db.collection('siteSettings').doc('global');
    const nowIso = new Date(input.nowMs).toISOString();

    return this.db.runTransaction(async (tx) => {
      const [settingsSnap, provSnap, secretSnap] = await Promise.all([
        tx.get(settingsRef),
        tx.get(this.db.collection('providerRegistry')),
        tx.get(this.db.collection('opportunityVerificationSecrets')),
      ]);

      const currentSettings = settingsSnap.exists
        ? (settingsSnap.data() as SiteSettings)
        : INITIAL_SITE_SETTINGS;

      const existingProviders: Record<string, ProviderRegistryItem> = {};
      for (const p of INITIAL_PROVIDERS) {
        existingProviders[p.providerId] = p;
      }
      for (const d of provSnap.docs) {
        const data = d.data() as ProviderRegistryItem;
        existingProviders[data.providerId] = data;
      }

      const existingSecrets: Record<string, OpportunityVerificationSecret> = {};
      for (const s of INITIAL_VERIFICATION_SECRETS) {
        existingSecrets[s.opportunityId] = s;
      }
      for (const d of secretSnap.docs) {
        const data = d.data() as OpportunityVerificationSecret;
        existingSecrets[data.opportunityId] = data;
      }

      const validation = validateAdminConfigSyncInput({
        providers: input.providers,
        opportunities: input.opportunities,
        verificationSecrets: input.verificationSecrets,
        existingProviders,
        existingSecrets,
      });

      if (!validation.valid) {
        const err = new Error(validation.error || 'Invalid administrative configuration sync.');
        (err as Error & { code?: string }).code = 'INVALID_ADMIN_CONFIG_SYNC';
        throw err;
      }

      let nextSettings = currentSettings;
      if (input.siteSettings && typeof input.siteSettings === 'object') {
        nextSettings = {
          ...currentSettings,
          ...input.siteSettings,
          updatedBy: input.adminEmail,
          updatedAt: nowIso,
        };
        tx.set(settingsRef, nextSettings);
      }

      if (Array.isArray(input.providers)) {
        for (const p of input.providers) {
          if (p && typeof p.providerId === 'string') {
            tx.set(this.db.collection('providerRegistry').doc(p.providerId), p);
          }
        }
      }

      if (Array.isArray(input.opportunities)) {
        for (const o of input.opportunities) {
          if (o && typeof o.opportunityId === 'string') {
            const safeOpp = toPublicOpportunityView(o);
            tx.set(this.db.collection('sponsoredOpportunities').doc(safeOpp.opportunityId), safeOpp);
            if (
              typeof o.expectedVerificationAnswer === 'string' &&
              o.expectedVerificationAnswer.trim().length > 0
            ) {
              const secretDoc: OpportunityVerificationSecret = {
                opportunityId: safeOpp.opportunityId,
                verificationMethod: safeOpp.verificationMethod,
                expectedVerificationAnswer: o.expectedVerificationAnswer.trim(),
                updatedAt: nowIso,
              };
              tx.set(
                this.db.collection('opportunityVerificationSecrets').doc(safeOpp.opportunityId),
                secretDoc
              );
            }
          }
        }
      }

      if (Array.isArray(input.verificationSecrets)) {
        for (const s of input.verificationSecrets) {
          if (
            s &&
            typeof s.opportunityId === 'string' &&
            typeof s.expectedVerificationAnswer === 'string'
          ) {
            tx.set(
              this.db.collection('opportunityVerificationSecrets').doc(s.opportunityId),
              {
                ...s,
                updatedAt: nowIso,
              } satisfies OpportunityVerificationSecret
            );
          }
        }
      }

      const auditLog = buildConfigSyncAuditLog({
        input,
        nextSettings,
        nowIso,
      });
      tx.set(this.db.collection('auditLogs').doc(auditLog.logId), auditLog);

      return { siteSettings: nextSettings, auditLog };
    });
  }

  public async provisionInitialCatalog(params: {
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{
    provisionedCounts: {
      siteSettings: number;
      articles: number;
      categories: number;
      authors: number;
      providers: number;
      opportunities: number;
      verificationSecrets: number;
    };
    auditLogId: string;
  }> {
    const nowIso = new Date(params.nowMs).toISOString();
    const auditLogId = `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`;

    return this.db.runTransaction(async (tx) => {
      const settingsRef = this.db.collection('siteSettings').doc('global');
      const settingsSnap = await tx.get(settingsRef);

      let siteSettingsCount = 0;
      let articlesCount = 0;
      let categoriesCount = 0;
      let authorsCount = 0;
      let providersCount = 0;
      let opportunitiesCount = 0;
      let verificationSecretsCount = 0;

      const articleSnaps = await Promise.all(
        INITIAL_ARTICLES.map((a) => tx.get(this.db.collection('articles').doc(a.id)))
      );
      const articleSlugSnaps = await Promise.all(
        INITIAL_ARTICLES.map((a) =>
          tx.get(this.db.collection('articleSlugReservations').doc(normalizeSlug(a.slug)))
        )
      );
      const categorySnaps = await Promise.all(
        INITIAL_CATEGORIES.map((c) => tx.get(this.db.collection('categories').doc(c.id)))
      );
      const authorSnaps = await Promise.all(
        INITIAL_AUTHORS.map((au) => tx.get(this.db.collection('authors').doc(au.id)))
      );
      const providerSnaps = await Promise.all(
        INITIAL_PROVIDERS.map((p) =>
          tx.get(this.db.collection('providerRegistry').doc(p.providerId))
        )
      );
      const oppSnaps = await Promise.all(
        INITIAL_OPPORTUNITIES.map((o) =>
          tx.get(this.db.collection('sponsoredOpportunities').doc(o.opportunityId))
        )
      );
      const secretSnaps = await Promise.all(
        INITIAL_VERIFICATION_SECRETS.map((s) =>
          tx.get(this.db.collection('opportunityVerificationSecrets').doc(s.opportunityId))
        )
      );

      if (!settingsSnap.exists) {
        tx.set(settingsRef, {
          ...INITIAL_SITE_SETTINGS,
          updatedBy: params.adminEmail,
          updatedAt: nowIso,
        });
        siteSettingsCount = 1;
      }

      INITIAL_ARTICLES.forEach((a, idx) => {
        const normalizedSlug = normalizeSlug(a.slug);
        if (!articleSnaps[idx]!.exists) {
          const { id, ...articleData } = a;
          tx.set(this.db.collection('articles').doc(id), {
            ...articleData,
            slug: normalizedSlug,
            body: sanitizeEditorialHtml(articleData.body),
            updatedAt: nowIso,
          });
          articlesCount += 1;
        }
        if (!articleSlugSnaps[idx]!.exists) {
          tx.set(this.db.collection('articleSlugReservations').doc(normalizedSlug), {
            slug: normalizedSlug,
            articleId: a.id,
            updatedAt: nowIso,
            updatedBy: params.adminEmail,
          });
        }
      });

      INITIAL_CATEGORIES.forEach((c, idx) => {
        if (!categorySnaps[idx]!.exists) {
          const { id, ...categoryData } = c;
          tx.set(this.db.collection('categories').doc(id), {
            ...categoryData,
            updatedAt: nowIso,
          });
          categoriesCount += 1;
        }
      });

      INITIAL_AUTHORS.forEach((au, idx) => {
        if (!authorSnaps[idx]!.exists) {
          const { id, ...authorData } = au;
          tx.set(this.db.collection('authors').doc(id), {
            ...authorData,
            updatedAt: nowIso,
          });
          authorsCount += 1;
        }
      });

      INITIAL_PROVIDERS.forEach((p, idx) => {
        if (!providerSnaps[idx]!.exists) {
          tx.set(this.db.collection('providerRegistry').doc(p.providerId), {
            ...p,
            updatedBy: params.adminEmail,
            updatedAt: nowIso,
          });
          providersCount += 1;
        }
      });

      INITIAL_OPPORTUNITIES.forEach((o, idx) => {
        if (!oppSnaps[idx]!.exists) {
          const safeOpp = toPublicOpportunityView(o);
          tx.set(this.db.collection('sponsoredOpportunities').doc(safeOpp.opportunityId), {
            ...safeOpp,
            updatedAt: nowIso,
          });
          opportunitiesCount += 1;
        }
      });

      INITIAL_VERIFICATION_SECRETS.forEach((s, idx) => {
        if (!secretSnaps[idx]!.exists) {
          tx.set(this.db.collection('opportunityVerificationSecrets').doc(s.opportunityId), {
            ...s,
            updatedAt: nowIso,
          });
          verificationSecretsCount += 1;
        }
      });

      const auditLog: AuditLogEntry = {
        logId: auditLogId,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: 'INITIAL_CATALOG_PROVISIONED',
        targetType: 'FirestoreDatabase',
        targetId: this.databaseId,
        summary: `Provisioned initial catalog records into ${this.databaseId} (settings=${siteSettingsCount}, articles=${articlesCount}, categories=${categoriesCount}, authors=${authorsCount}, providers=${providersCount}, opportunities=${opportunitiesCount}, secrets=${verificationSecretsCount}).`,
        createdAt: nowIso,
      };
      tx.set(this.db.collection('auditLogs').doc(auditLogId), auditLog);

      return {
        provisionedCounts: {
          siteSettings: siteSettingsCount,
          articles: articlesCount,
          categories: categoriesCount,
          authors: authorsCount,
          providers: providersCount,
          opportunities: opportunitiesCount,
          verificationSecrets: verificationSecretsCount,
        },
        auditLogId,
      };
    });
  }

  private buildBoundedCollectionQuery(
    collectionName: string,
    orderByField: string,
    tieBreakerField: string,
    limit: number,
    cursorAfter?: string | number,
    cursorAfterId?: string
  ): {
    get: () => Promise<{ empty: boolean; docs: { id: string; data: () => unknown }[] }>;
  } {
    type QueryLike = {
      orderBy?: (field: string, direction: 'asc' | 'desc') => QueryLike;
      startAfter?: (...cursorValues: (string | number)[]) => QueryLike;
      limit?: (n: number) => QueryLike;
      get: () => Promise<{ empty: boolean; docs: { id: string; data: () => unknown }[] }>;
    };

    const col = this.db.collection(collectionName) as unknown as QueryLike;

    if (typeof col.orderBy !== 'function') {
      return col;
    }

    let query = col.orderBy(orderByField, 'desc');
    let hasSecondaryOrderBy = false;
    if (tieBreakerField && typeof query.orderBy === 'function') {
      query = query.orderBy(tieBreakerField, 'desc');
      hasSecondaryOrderBy = true;
    }

    if (
      cursorAfter !== undefined &&
      cursorAfter !== '' &&
      typeof query.startAfter === 'function'
    ) {
      if (hasSecondaryOrderBy && cursorAfterId !== undefined && cursorAfterId !== '') {
        query = query.startAfter(cursorAfter, cursorAfterId);
      } else {
        query = query.startAfter(cursorAfter);
      }
    }
    if (typeof query.limit === 'function') {
      return query.limit(limit);
    }
    return query;
  }

  private async runCollectionCount(
    collectionName: string,
    whereFilter?: { field: string; op: string; value: unknown },
    fallbackCount = 0
  ): Promise<number> {
    const col = this.db.collection(collectionName) as unknown as {
      where?: (
        field: string,
        op: string,
        value: unknown
      ) => {
        count?: () => { get: () => Promise<{ data: () => { count: number } }> };
      };
      count?: () => { get: () => Promise<{ data: () => { count: number } }> };
    };

    try {
      if (whereFilter) {
        if (typeof col.where === 'function') {
          const filtered = col.where(whereFilter.field, whereFilter.op, whereFilter.value);
          if (filtered && typeof filtered.count === 'function') {
            const snap = await filtered.count().get();
            return Number(snap.data().count ?? fallbackCount);
          }
        }
        return fallbackCount;
      }

      if (typeof col.count === 'function') {
        const snap = await col.count().get();
        return Number(snap.data().count ?? fallbackCount);
      }
    } catch {
      return fallbackCount;
    }
    return fallbackCount;
  }

  public async getAdminLedgerSnapshot(
    options?: AdminLedgerQueryOptions
  ): Promise<LedgerSnapshot> {
    const limit = resolveAdminLedgerQueryLimit(options?.limit);

    const [
      settingsSnap,
      articlesSnap,
      categoriesSnap,
      authorsSnap,
      mediaSnap,
      providersSnap,
      oppsSnap,
      sessionsSnap,
      completionsSnap,
      receiptsSnap,
      secSnap,
      auditSnap,
    ] = await Promise.all([
      this.db.collection('siteSettings').doc('global').get(),
      this.db.collection('articles').get(),
      this.db.collection('categories').get(),
      this.db.collection('authors').get(),
      this.buildBoundedCollectionQuery(
        'mediaAssets',
        'createdAt',
        'id',
        limit,
        options?.mediaAssetsAfterCreatedAt,
        options?.mediaAssetsAfterId
      ).get(),
      this.db.collection('providerRegistry').get(),
      this.db.collection('sponsoredOpportunities').get(),
      this.buildBoundedCollectionQuery(
        'taskSessions',
        'startedAtMs',
        'sessionId',
        limit,
        options?.sessionsAfterStartedAtMs,
        options?.sessionsAfterId
      ).get(),
      this.buildBoundedCollectionQuery(
        'taskCompletions',
        'completedAt',
        'completionId',
        limit,
        options?.completionsAfterCompletedAt,
        options?.completionsAfterId
      ).get(),
      this.buildBoundedCollectionQuery(
        'completionReceipts',
        'createdAt',
        'receiptId',
        limit,
        options?.receiptsAfterCreatedAt,
        options?.receiptsAfterId
      ).get(),
      this.buildBoundedCollectionQuery(
        'securityEvents',
        'createdAt',
        'eventId',
        limit,
        options?.securityEventsAfterCreatedAt,
        options?.securityEventsAfterId
      ).get(),
      this.buildBoundedCollectionQuery(
        'auditLogs',
        'createdAt',
        'logId',
        limit,
        options?.auditLogsAfterCreatedAt,
        options?.auditLogsAfterId
      ).get(),
    ]);

    const allowSeedFallback = isEditorialSeedFallbackAllowed(
      this.nodeEnv ?? process.env.NODE_ENV,
      this.allowEditorialSeedFallback
    );

    const siteSettings = settingsSnap.exists
      ? (settingsSnap.data() as SiteSettings)
      : INITIAL_SITE_SETTINGS;
    const articles = articlesSnap.empty
      ? allowSeedFallback
        ? INITIAL_ARTICLES
        : []
      : articlesSnap.docs.map((d) => ({ ...(d.data() as Article), id: d.id }));
    const categories = categoriesSnap.empty
      ? allowSeedFallback
        ? INITIAL_CATEGORIES
        : []
      : categoriesSnap.docs
          .map((d) => ({ ...(d.data() as Category), id: d.id }))
          .sort((a, b) => a.displayOrder - b.displayOrder);
    const authors = authorsSnap.empty
      ? allowSeedFallback
        ? INITIAL_AUTHORS
        : []
      : authorsSnap.docs.map((d) => ({ ...(d.data() as Author), id: d.id }));
    const mediaAssets = mediaSnap.empty
      ? INITIAL_MEDIA_ASSETS
      : mediaSnap.docs
          .map((d) => ({ ...(d.data() as MediaAssetItem), id: d.id }))
          .sort((a, b) => {
            const cmp = b.createdAt.localeCompare(a.createdAt);
            return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
          })
          .filter((m) =>
            options?.mediaAssetsAfterCreatedAt
              ? options.mediaAssetsAfterId
                ? m.createdAt < options.mediaAssetsAfterCreatedAt ||
                  (m.createdAt === options.mediaAssetsAfterCreatedAt &&
                    m.id < options.mediaAssetsAfterId)
                : m.createdAt < options.mediaAssetsAfterCreatedAt
              : true
          )
          .slice(0, limit);
    const providers = providersSnap.empty
      ? INITIAL_PROVIDERS
      : providersSnap.docs.map((d) => d.data() as ProviderRegistryItem);
    const opportunities = oppsSnap.empty
      ? INITIAL_OPPORTUNITIES.map((o) => toPublicOpportunityView(o))
      : oppsSnap.docs.map((d) => toPublicOpportunityView(d.data() as SponsoredOpportunity));

    const taskSessions = sessionsSnap.docs
      .map((d) => d.data() as TaskSession)
      .sort((a, b) => {
        const diff = b.startedAtMs - a.startedAtMs;
        return diff !== 0 ? diff : b.sessionId.localeCompare(a.sessionId);
      })
      .filter((s) =>
        typeof options?.sessionsAfterStartedAtMs === 'number' &&
        Number.isFinite(options.sessionsAfterStartedAtMs)
          ? options.sessionsAfterId
            ? s.startedAtMs < options.sessionsAfterStartedAtMs ||
              (s.startedAtMs === options.sessionsAfterStartedAtMs &&
                s.sessionId < options.sessionsAfterId)
            : s.startedAtMs < options.sessionsAfterStartedAtMs
          : true
      )
      .slice(0, limit);
    const taskCompletions = completionsSnap.docs
      .map((d) => d.data() as TaskCompletion)
      .sort((a, b) => {
        const cmp = b.completedAt.localeCompare(a.completedAt);
        return cmp !== 0 ? cmp : b.completionId.localeCompare(a.completionId);
      })
      .filter((c) =>
        options?.completionsAfterCompletedAt
          ? options.completionsAfterId
            ? c.completedAt < options.completionsAfterCompletedAt ||
              (c.completedAt === options.completionsAfterCompletedAt &&
                c.completionId < options.completionsAfterId)
            : c.completedAt < options.completionsAfterCompletedAt
          : true
      )
      .slice(0, limit);
    const completionReceipts = receiptsSnap.docs
      .map((d) => d.data() as CompletionReceipt)
      .sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.receiptId.localeCompare(a.receiptId);
      })
      .filter((r) =>
        options?.receiptsAfterCreatedAt
          ? options.receiptsAfterId
            ? r.createdAt < options.receiptsAfterCreatedAt ||
              (r.createdAt === options.receiptsAfterCreatedAt &&
                r.receiptId < options.receiptsAfterId)
            : r.createdAt < options.receiptsAfterCreatedAt
          : true
      )
      .slice(0, limit);
    const securityEvents = secSnap.docs
      .map((d) => d.data() as SecurityEventEntry)
      .sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.eventId.localeCompare(a.eventId);
      })
      .filter((ev) =>
        options?.securityEventsAfterCreatedAt
          ? options.securityEventsAfterId
            ? ev.createdAt < options.securityEventsAfterCreatedAt ||
              (ev.createdAt === options.securityEventsAfterCreatedAt &&
                ev.eventId < options.securityEventsAfterId)
            : ev.createdAt < options.securityEventsAfterCreatedAt
          : true
      )
      .slice(0, limit);
    const auditLogs = auditSnap.docs
      .map((d) => d.data() as AuditLogEntry)
      .sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.logId.localeCompare(a.logId);
      })
      .filter((log) =>
        options?.auditLogsAfterCreatedAt
          ? options.auditLogsAfterId
            ? log.createdAt < options.auditLogsAfterCreatedAt ||
              (log.createdAt === options.auditLogsAfterCreatedAt &&
                log.logId < options.auditLogsAfterId)
            : log.createdAt < options.auditLogsAfterCreatedAt
          : true
      )
      .slice(0, limit);

    const fallbackPendingReview = completionReceipts.filter(
      (r) => r.status === 'PENDING_REVIEW'
    ).length;
    const fallbackPendingPayment = completionReceipts.filter(
      (r) => r.status === 'PENDING_PAYMENT'
    ).length;
    const fallbackApproved = completionReceipts.filter((r) => r.status === 'APPROVED').length;
    const fallbackPaid = completionReceipts.filter((r) => r.status === 'PAID').length;
    const fallbackRejected = completionReceipts.filter((r) => r.status === 'REJECTED').length;
    const fallbackExpired = completionReceipts.filter((r) => r.status === 'EXPIRED').length;

    const [
      totalTaskSessions,
      totalTaskCompletions,
      totalReceipts,
      pendingReviewReceiptsCount,
      pendingPaymentReceiptsCount,
      approvedReceiptsCount,
      paidReceiptsCount,
      rejectedReceiptsCount,
      expiredReceiptsCount,
      totalSecurityEvents,
      totalAuditLogs,
    ] = await Promise.all([
      this.runCollectionCount('taskSessions', undefined, taskSessions.length),
      this.runCollectionCount('taskCompletions', undefined, taskCompletions.length),
      this.runCollectionCount('completionReceipts', undefined, completionReceipts.length),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'PENDING_REVIEW' },
        fallbackPendingReview
      ),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'PENDING_PAYMENT' },
        fallbackPendingPayment
      ),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'APPROVED' },
        fallbackApproved
      ),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'PAID' },
        fallbackPaid
      ),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'REJECTED' },
        fallbackRejected
      ),
      this.runCollectionCount(
        'completionReceipts',
        { field: 'status', op: '==', value: 'EXPIRED' },
        fallbackExpired
      ),
      this.runCollectionCount('securityEvents', undefined, securityEvents.length),
      this.runCollectionCount('auditLogs', undefined, auditLogs.length),
    ]);

    const ledgerCounts: LedgerCounts = {
      totalTaskSessions,
      totalTaskCompletions,
      totalReceipts,
      pendingReceiptsCount: pendingReviewReceiptsCount + pendingPaymentReceiptsCount,
      approvedReceiptsCount,
      paidReceiptsCount,
      rejectedOrExpiredReceiptsCount: rejectedReceiptsCount + expiredReceiptsCount,
      totalSecurityEvents,
      totalAuditLogs,
    };

    return {
      siteSettings,
      articles,
      categories,
      authors,
      mediaAssets,
      providers,
      opportunities,
      taskSessions,
      taskCompletions,
      completionReceipts,
      securityEvents,
      auditLogs,
      ledgerCounts,
      queryLimit: limit,
    };
  }
}

interface PersistedFileStoreState {
  siteSettings: SiteSettings;
  articles: Record<string, Article>;
  articleSlugReservations: Record<string, ArticleSlugReservation>;
  categories: Record<string, Category>;
  authors: Record<string, Author>;
  mediaAssets: Record<string, MediaAssetItem>;
  providers: Record<string, ProviderRegistryItem>;
  opportunities: Record<string, SponsoredOpportunity>;
  verificationSecrets: Record<string, OpportunityVerificationSecret>;
  participantLocks: Record<string, ParticipantOpportunityLock>;
  taskSessions: Record<string, TaskSession>;
  taskCompletions: Record<string, TaskCompletion>;
  completionReceipts: Record<string, CompletionReceipt>;
  securityEvents: SecurityEventEntry[];
  auditLogs: AuditLogEntry[];
  rateLimits: Record<string, RateLimitRecord>;
}

/**
 * File-Backed Transactional Durable Store for automated multi-instance restart & concurrency verification
 * when the local AI Studio preview container does not have live GCP service-account credentials.
 * Uses atomic file renames and serialized async transaction locking so state survives process restarts
 * and concurrent HTTP requests cannot race or double-issue receipts or bypass participant locks.
 */
export class FileBackedTransactionalStore implements DurableOperationalStore {
  public readonly backendKind = 'file-transactional-test' as const;
  public readonly databaseId: string;
  private readonly filePath: string;
  private readonly rateLimitHmacSecret: string;
  private readonly allowDemoOpportunities?: boolean;
  private readonly seedActiveTestCatalog: boolean;
  private readonly nodeEnv?: string;
  private readonly allowEditorialSeedFallback?: boolean;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(
    filePath: string,
    options?: {
      databaseId?: string;
      rateLimitHmacSecret?: string;
      allowDemoOpportunities?: boolean;
      seedActiveTestCatalog?: boolean;
      nodeEnv?: string;
      allowEditorialSeedFallback?: boolean;
    }
  ) {
    this.filePath = filePath;
    this.databaseId =
      options?.databaseId ||
      'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69';
    this.rateLimitHmacSecret =
      options?.rateLimitHmacSecret ||
      process.env.RATE_LIMIT_HMAC_SECRET ||
      'ls360-test-hmac-secret-key';
    this.allowDemoOpportunities = options?.allowDemoOpportunities;
    this.seedActiveTestCatalog = Boolean(options?.seedActiveTestCatalog);
    this.nodeEnv = options?.nodeEnv;
    this.allowEditorialSeedFallback = options?.allowEditorialSeedFallback;
    this.ensureInitializedOnDisk();
  }

  private ensureInitializedOnDisk(): void {
    if (fs.existsSync(this.filePath)) {
      return;
    }
    const allowSeedFallback = isEditorialSeedFallbackAllowed(
      this.nodeEnv ?? process.env.NODE_ENV,
      this.allowEditorialSeedFallback
    );
    const articles: Record<string, Article> = {};
    const articleSlugReservations: Record<string, ArticleSlugReservation> = {};
    if (allowSeedFallback) {
      for (const a of INITIAL_ARTICLES) {
        const normalizedSlug = normalizeSlug(a.slug);
        articles[a.id] = {
          ...a,
          slug: normalizedSlug,
          body: sanitizeEditorialHtml(a.body),
        };
        articleSlugReservations[normalizedSlug] = {
          slug: normalizedSlug,
          articleId: a.id,
          updatedAt: a.updatedAt,
          updatedBy: 'system-seed',
        };
      }
    }
    const categories: Record<string, Category> = {};
    if (allowSeedFallback) {
      for (const c of INITIAL_CATEGORIES) {
        categories[c.id] = { ...c };
      }
    }
    const authors: Record<string, Author> = {};
    if (allowSeedFallback) {
      for (const au of INITIAL_AUTHORS) {
        authors[au.id] = { ...au };
      }
    }
    const mediaAssets: Record<string, MediaAssetItem> = {};
    for (const m of INITIAL_MEDIA_ASSETS) {
      mediaAssets[m.id] = { ...m };
    }
    const providers: Record<string, ProviderRegistryItem> = {};
    for (const p of INITIAL_PROVIDERS) {
      if (
        this.seedActiveTestCatalog &&
        (p.providerId === 'prov-civic-research' || p.providerId === 'prov-fintech-literacy')
      ) {
        providers[p.providerId] = {
          ...p,
          status: 'APPROVED',
          incentivesPermitted: true,
          verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
          writtenApprovalReference: `AUTH-CONTRACT-2026-${p.providerId.toUpperCase()}`,
        };
      } else {
        providers[p.providerId] = { ...p };
      }
    }
    const opportunities: Record<string, SponsoredOpportunity> = {};
    for (const o of INITIAL_OPPORTUNITIES) {
      if (
        this.seedActiveTestCatalog &&
        (o.opportunityId === 'opp-2026-digital-budget-study' ||
          o.opportunityId === 'opp-2026-security-checklist')
      ) {
        opportunities[o.opportunityId] = toPublicOpportunityView({
          ...o,
          providerStatus: 'APPROVED',
          approvalStatus: 'APPROVED',
          enabled: true,
          incentivesPermitted: true,
          verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
          isDemoOpportunity: false,
        });
      } else {
        opportunities[o.opportunityId] = toPublicOpportunityView({ ...o });
      }
    }
    const verificationSecrets: Record<string, OpportunityVerificationSecret> = {};
    for (const s of INITIAL_VERIFICATION_SECRETS) {
      verificationSecrets[s.opportunityId] = { ...s };
    }

    const initialState: PersistedFileStoreState = {
      siteSettings: this.seedActiveTestCatalog
        ? {
            ...INITIAL_SITE_SETTINGS,
            sponsoredSubsystemEnabled: true,
            sponsoredKillSwitchReason: '',
          }
        : { ...INITIAL_SITE_SETTINGS },
      articles,
      articleSlugReservations,
      categories,
      authors,
      mediaAssets,
      providers,
      opportunities,
      verificationSecrets,
      participantLocks: {},
      taskSessions: {},
      taskCompletions: {},
      completionReceipts: {},
      securityEvents: [],
      auditLogs: [],
      rateLimits: {},
    };
    this.writeStateToDiskSync(initialState);
  }

  private readStateFromDiskSync(): PersistedFileStoreState {
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedFileStoreState>;
    const defaultMedia: Record<string, MediaAssetItem> = {};
    for (const m of INITIAL_MEDIA_ASSETS) {
      defaultMedia[m.id] = { ...m };
    }
    const articles = parsed.articles || {};
    const articleSlugReservations: Record<string, ArticleSlugReservation> = {
      ...(parsed.articleSlugReservations || {}),
    };
    for (const art of Object.values(articles)) {
      const normalized = normalizeSlug(art.slug);
      if (normalized && !articleSlugReservations[normalized]) {
        articleSlugReservations[normalized] = {
          slug: normalized,
          articleId: art.id,
          updatedAt: art.updatedAt,
          updatedBy: 'backfill',
        };
      }
    }
    return {
      siteSettings: parsed.siteSettings || { ...INITIAL_SITE_SETTINGS },
      articles,
      articleSlugReservations,
      categories: parsed.categories || {},
      authors: parsed.authors || {},
      mediaAssets: parsed.mediaAssets || defaultMedia,
      providers: parsed.providers || {},
      opportunities: parsed.opportunities || {},
      verificationSecrets: parsed.verificationSecrets || {},
      participantLocks: parsed.participantLocks || {},
      taskSessions: parsed.taskSessions || {},
      taskCompletions: parsed.taskCompletions || {},
      completionReceipts: parsed.completionReceipts || {},
      securityEvents: parsed.securityEvents || [],
      auditLogs: parsed.auditLogs || [],
      rateLimits: parsed.rateLimits || {},
    };
  }

  private writeStateToDiskSync(state: PersistedFileStoreState): void {
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  private runTransaction<T>(fn: (state: PersistedFileStoreState) => T): Promise<T> {
    const next = this.writeChain.then(() => {
      const state = this.readStateFromDiskSync();
      const result = fn(state);
      this.writeStateToDiskSync(state);
      return result;
    });
    this.writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public consumeRateLimit(params: {
    scope: string;
    subjectKey: string;
    maxRequests: number;
    windowMs: number;
    nowMs: number;
  }): Promise<{ allowed: boolean; count: number; resetAtMs: number }> {
    const rateLimitSubkey = deriveRateLimitSubkey(this.rateLimitHmacSecret);
    const bucketHash = hmacSha256Hex(rateLimitSubkey, `${params.scope}:${params.subjectKey}`);
    const bucketId = `rl-${bucketHash}`;

    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const existing = state.rateLimits[bucketId];
      if (!existing || params.nowMs >= existing.expiresAtMs) {
        const expiresAtMs = params.nowMs + params.windowMs;
        const record: RateLimitRecord = {
          bucketId,
          scope: params.scope,
          count: 1,
          windowStartMs: params.nowMs,
          expiresAtMs,
          expiresAt: new Date(expiresAtMs).toISOString(),
          updatedAt: nowIso,
        };
        state.rateLimits[bucketId] = record;
        return { allowed: true, count: 1, resetAtMs: record.expiresAtMs };
      }

      const nextCount = existing.count + 1;
      state.rateLimits[bucketId] = {
        ...existing,
        count: nextCount,
        updatedAt: nowIso,
      };
      return {
        allowed: nextCount <= params.maxRequests,
        count: nextCount,
        resetAtMs: existing.expiresAtMs,
      };
    });
  }

  public recordSecurityEvent(params: {
    severity: SecurityEventEntry['severity'];
    eventType: string;
    details: string;
    nowMs: number;
  }): Promise<SecurityEventEntry> {
    return this.runTransaction((state) => {
      const entry: SecurityEventEntry = {
        eventId: `sec-${params.nowMs}-${crypto.randomBytes(4).toString('hex')}`,
        severity: params.severity,
        eventType: params.eventType.slice(0, 100),
        details: params.details.slice(0, 1000),
        createdAt: new Date(params.nowMs).toISOString(),
      };
      state.securityEvents.unshift(entry);
      if (state.securityEvents.length > 300) {
        state.securityEvents.length = 300;
      }
      return entry;
    });
  }

  public getPublicEditorialSnapshot(): Promise<PublicEditorialSnapshot> {
    return this.runTransaction((state) => {
      const allowSeedFallback = isEditorialSeedFallbackAllowed(
        this.nodeEnv ?? process.env.NODE_ENV,
        this.allowEditorialSeedFallback
      );
      const publishedArticles = Object.values(state.articles)
        .filter((a) => a.status === 'PUBLISHED' && (allowSeedFallback || !a.isDemoContent))
        .map((a) => toPublicArticleView(a));

      const categories = Object.values(state.categories).sort(
        (a, b) => a.displayOrder - b.displayOrder
      );
      const authors = Object.values(state.authors).filter(
        (au) => allowSeedFallback || !au.isDemoProfile
      );

      return {
        siteSettings: toPublicSiteSettingsView(state.siteSettings),
        articles: publishedArticles,
        categories,
        authors,
      };
    });
  }

  public saveArticle(params: {
    article: Article;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ article: Article; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const normalizedSlug = normalizeSlug(params.article.slug);

      const existingReservation = state.articleSlugReservations[normalizedSlug];
      if (existingReservation && existingReservation.articleId !== params.article.id) {
        const err = new Error(
          `Article slug "${normalizedSlug}" is already reserved by another article (${existingReservation.articleId}).`
        );
        (err as Error & { code?: string }).code = 'DUPLICATE_ARTICLE_SLUG';
        throw err;
      }

      const slugCheck = checkSlugUniqueness(
        normalizedSlug,
        Object.values(state.articles),
        params.article.id
      );
      if (!slugCheck.unique) {
        const err = new Error(
          slugCheck.reason ||
            `Article slug "${normalizedSlug}" is already in use by another article.`
        );
        (err as Error & { code?: string }).code = 'DUPLICATE_ARTICLE_SLUG';
        throw err;
      }

      const existing = state.articles[params.article.id];
      if (existing) {
        const previousSlug = normalizeSlug(existing.slug);
        if (
          previousSlug &&
          previousSlug !== normalizedSlug &&
          state.articleSlugReservations[previousSlug]?.articleId === params.article.id
        ) {
          delete state.articleSlugReservations[previousSlug];
        }
      }

      const sanitizedArticle: Article = {
        ...params.article,
        slug: normalizedSlug,
        body: sanitizeEditorialHtml(params.article.body),
        createdAt: existing ? existing.createdAt : params.article.createdAt || nowIso,
        updatedAt: nowIso,
      };
      state.articles[sanitizedArticle.id] = sanitizedArticle;
      state.articleSlugReservations[normalizedSlug] = {
        slug: normalizedSlug,
        articleId: sanitizedArticle.id,
        updatedAt: nowIso,
        updatedBy: params.adminEmail,
      };

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: existing ? 'ARTICLE_UPDATED' : 'ARTICLE_CREATED',
        targetType: 'Article',
        targetId: sanitizedArticle.id,
        summary: `Saved article "${sanitizedArticle.title}" (status=${sanitizedArticle.status}, slug=${sanitizedArticle.slug}).`,
        createdAt: nowIso,
      };
      state.auditLogs.unshift(auditLog);
      return { article: sanitizedArticle, auditLog };
    });
  }

  public deleteArticle(params: {
    articleId: string;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ deletedId: string; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const existing = state.articles[params.articleId];
      if (existing) {
        const existingSlug = normalizeSlug(existing.slug);
        if (
          existingSlug &&
          state.articleSlugReservations[existingSlug]?.articleId === params.articleId
        ) {
          delete state.articleSlugReservations[existingSlug];
        }
      }
      delete state.articles[params.articleId];

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: 'ARTICLE_DELETED',
        targetType: 'Article',
        targetId: params.articleId,
        summary: `Deleted article ${params.articleId}.`,
        createdAt: nowIso,
      };
      state.auditLogs.unshift(auditLog);
      return { deletedId: params.articleId, auditLog };
    });
  }

  public saveCategory(params: {
    category: Category;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ category: Category; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const existing = state.categories[params.category.id];
      const updatedCategory: Category = {
        ...params.category,
        createdAt: existing ? existing.createdAt : params.category.createdAt || nowIso,
        updatedAt: nowIso,
      };
      state.categories[updatedCategory.id] = updatedCategory;

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: existing ? 'CATEGORY_UPDATED' : 'CATEGORY_CREATED',
        targetType: 'Category',
        targetId: updatedCategory.id,
        summary: `Saved category "${updatedCategory.name}" (slug=${updatedCategory.slug}).`,
        createdAt: nowIso,
      };
      state.auditLogs.unshift(auditLog);
      return { category: updatedCategory, auditLog };
    });
  }

  public saveAuthor(params: {
    author: Author;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ author: Author; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const existing = state.authors[params.author.id];
      const updatedAuthor: Author = {
        ...params.author,
        createdAt: existing ? existing.createdAt : params.author.createdAt || nowIso,
        updatedAt: nowIso,
      };
      state.authors[updatedAuthor.id] = updatedAuthor;

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: existing ? 'AUTHOR_UPDATED' : 'AUTHOR_CREATED',
        targetType: 'Author',
        targetId: updatedAuthor.id,
        summary: `Saved author profile "${updatedAuthor.name}" (slug=${updatedAuthor.slug}).`,
        createdAt: nowIso,
      };
      state.auditLogs.unshift(auditLog);
      return { author: updatedAuthor, auditLog };
    });
  }

  public saveMediaAsset(params: {
    asset: MediaAssetItem;
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{ asset: MediaAssetItem; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const savedAsset: MediaAssetItem = {
        ...params.asset,
        createdBy: params.adminEmail,
        createdAt: params.asset.createdAt || nowIso,
      };
      state.mediaAssets[savedAsset.id] = savedAsset;

      const auditLog: AuditLogEntry = {
        logId: `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: 'MEDIA_ASSET_SAVED',
        targetType: 'MediaAsset',
        targetId: savedAsset.id,
        summary: `Registered media asset "${savedAsset.title}" (${savedAsset.svgPreset}) with alt text "${savedAsset.altText}".`,
        createdAt: nowIso,
      };
      state.auditLogs.unshift(auditLog);
      return { asset: savedAsset, auditLog };
    });
  }

  public appendAuditLog(params: { entry: AuditLogEntry }): Promise<AuditLogEntry> {
    return this.runTransaction((state) => {
      state.auditLogs.unshift(params.entry);
      if (state.auditLogs.length > 300) {
        state.auditLogs.length = 300;
      }
      return params.entry;
    });
  }

  public listPublicOpportunities(): Promise<SponsoredOpportunity[]> {
    return this.runTransaction((state) => {
      if (!state.siteSettings.sponsoredSubsystemEnabled) {
        return [];
      }
      return Object.values(state.opportunities)
        .filter((o) => {
          const prov = state.providers[o.providerId] ?? null;
          return isOpportunityPubliclyEligible(
            state.siteSettings,
            prov,
            o,
            this.allowDemoOpportunities
          );
        })
        .map((o) => toPublicOpportunityView(o));
    });
  }

  public getPublicOpportunityBySlug(slug: string): Promise<SponsoredOpportunity | null> {
    return this.runTransaction((state) => {
      if (!state.siteSettings.sponsoredSubsystemEnabled) {
        return null;
      }
      const found = Object.values(state.opportunities).find((o) => {
        if (o.slug !== slug) return false;
        const prov = state.providers[o.providerId] ?? null;
        return isOpportunityPubliclyEligible(
          state.siteSettings,
          prov,
          o,
          this.allowDemoOpportunities
        );
      });
      return found ? toPublicOpportunityView(found) : null;
    });
  }

  public startTaskSession(input: StartTaskSessionParams): Promise<StartTaskSessionResult> {
    return this.runTransaction((state) => {
      const opportunity = state.opportunities[input.opportunityId] ?? null;
      const provider = opportunity ? (state.providers[opportunity.providerId] ?? null) : null;

      const { lockId, participantHash } = deriveParticipantOpportunityLockId(
        input.opportunityId,
        input.participantSessionKey,
        this.rateLimitHmacSecret
      );

      const sessions = Object.values(state.taskSessions).filter(
        (s) => s.opportunityId === input.opportunityId
      );
      const oneDayAgoMs = input.nowMs - 24 * 60 * 60 * 1000;
      // Daily limit counting (M-02): exclude CANCELLED, FAILED, EXPIRED, and stale IN_PROGRESS sessions
      // where nowMs >= expiresAtMs. Note: sharded daily counters remain a separate future requirement
      // before high-volume public task campaigns.
      const activeTodayCount = sessions.filter((s) =>
        isSessionCountingTowardDailyLimit(s, oneDayAgoMs, input.nowMs)
      ).length;

      const existingLock = state.participantLocks[lockId] ?? null;
      let hasLiveReservation = false;

      if (existingLock && existingLock.activeSessionId) {
        const activeSession = state.taskSessions[existingLock.activeSessionId];
        if (activeSession) {
          if (
            activeSession.status === 'IN_PROGRESS' &&
            input.nowMs < activeSession.expiresAtMs &&
            input.nowMs < existingLock.activeSessionExpiresAtMs
          ) {
            hasLiveReservation = true;
          } else if (
            activeSession.status === 'IN_PROGRESS' &&
            input.nowMs >= activeSession.expiresAtMs
          ) {
            state.taskSessions[activeSession.sessionId] = {
              ...activeSession,
              status: 'EXPIRED',
              failureReason: 'Session expired prior to new session initiation.',
              updatedAt: new Date(input.nowMs).toISOString(),
            };
          }
        }
      }

      const legacyVerifiedCount = sessions.filter(
        (s) =>
          (s.participantSessionKey === participantHash ||
            s.participantSessionKey === input.participantSessionKey) &&
          s.status === 'VERIFIED'
      ).length;

      const verifiedCount = Math.max(existingLock?.verifiedCount ?? 0, legacyVerifiedCount);
      const participantCompletedCount = hasLiveReservation
        ? Math.max(verifiedCount + 1, opportunity?.perUserLimit ?? 1)
        : verifiedCount;

      const eligibility = evaluateOpportunityEligibility({
        siteSettings: state.siteSettings,
        provider,
        opportunity,
        trafficSource: input.trafficSource,
        activeTodayCount,
        participantCompletedCount,
        allowDemoOpportunities: this.allowDemoOpportunities,
      });

      const nowIso = new Date(input.nowMs).toISOString();

      if (!eligibility.eligible || !opportunity) {
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: eligibility.code === 'KILL_SWITCH_ACTIVE' ? 'MEDIUM' : 'LOW',
          eventType: `TASK_START_REJECTED_${eligibility.code}`,
          details: `Task start blocked for opportunity=${input.opportunityId}, source=${input.trafficSource}: ${eligibility.message}`,
          createdAt: nowIso,
        });
        return {
          eligible: false,
          code: eligibility.code,
          error:
            hasLiveReservation && verifiedCount < (opportunity?.perUserLimit ?? 1)
              ? 'An active task session is already in progress for this opportunity, or your per-participant completion limit has been reached.'
              : eligibility.message,
        };
      }

      const sessionId = `sess-${input.nowMs}-${crypto.randomBytes(5).toString('hex')}`;
      const expiresAtMs = input.nowMs + 30 * 60 * 1000;
      const session: TaskSession = {
        sessionId,
        opportunityId: opportunity.opportunityId,
        opportunitySlug: opportunity.slug,
        opportunityTitle: opportunity.title,
        providerId: opportunity.providerId,
        participantSessionKey: participantHash,
        trafficSource: input.trafficSource.toUpperCase().trim(),
        status: 'IN_PROGRESS',
        verificationMethod: opportunity.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: input.nowMs,
        expiresAtMs,
        verifiedAt: '',
        receiptId: '',
        failureReason: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      state.taskSessions[sessionId] = session;
      state.participantLocks[lockId] = {
        lockId,
        opportunityId: opportunity.opportunityId,
        participantHash,
        verifiedCount,
        activeSessionId: sessionId,
        activeSessionExpiresAtMs: expiresAtMs,
        updatedAt: nowIso,
      };

      return {
        eligible: true,
        session,
      };
    });
  }

  public verifyTaskSessionAndIssueReceipt(
    input: VerifyTaskSessionParams
  ): Promise<VerifyTaskSessionResult> {
    return this.runTransaction((state) => {
      const session = state.taskSessions[input.sessionId];
      if (!session) {
        return {
          outcome: 'NOT_FOUND',
          error: 'Task session not found or invalid sessionId.',
        };
      }

      const opportunity = state.opportunities[session.opportunityId] ?? null;
      const provider = state.providers[session.providerId] ?? null;
      const nowIso = new Date(input.nowMs).toISOString();

      const { lockId, participantHash } = deriveParticipantOpportunityLockId(
        session.opportunityId,
        session.participantSessionKey,
        this.rateLimitHmacSecret
      );
      const existingLock = state.participantLocks[lockId] ?? null;

      if (
        !isOpportunityPubliclyEligible(
          state.siteSettings,
          provider,
          opportunity,
          this.allowDemoOpportunities
        )
      ) {
        const cancelledSession: TaskSession = {
          ...session,
          status: 'CANCELLED',
          failureReason:
            'Sponsored subsystem or provider was paused before verification completed.',
          updatedAt: nowIso,
        };
        state.taskSessions[session.sessionId] = cancelledSession;
        if (existingLock && existingLock.activeSessionId === session.sessionId) {
          state.participantLocks[lockId] = {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          };
        }
        return {
          outcome: 'SUBSYSTEM_OR_PROVIDER_DISABLED',
          error:
            'Sponsored subsystem or provider was disabled before verification could be finalized.',
          session: cancelledSession,
        };
      }

      const deterministicCompletionId = `comp-${session.sessionId}`;
      const deterministicReceiptId = `rcpt-${session.sessionId}`;

      if (
        session.status === 'VERIFIED' ||
        state.taskCompletions[deterministicCompletionId] ||
        state.completionReceipts[deterministicReceiptId]
      ) {
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: 'MEDIUM',
          eventType: 'TASK_VERIFY_DUPLICATE_BLOCKED',
          details: `Duplicate verification attempt blocked for session=${session.sessionId} (${session.opportunityId}).`,
          createdAt: nowIso,
        });
        return {
          outcome: 'REJECTED',
          error: 'This task session has already been verified. Duplicate claims are blocked.',
          session,
        };
      }

      // Enforce per-opportunity participant completion limit inside verification transaction
      const currentVerifiedCount = existingLock?.verifiedCount ?? 0;
      if (opportunity.perUserLimit > 0 && currentVerifiedCount >= opportunity.perUserLimit) {
        const limitFailedSession: TaskSession = {
          ...session,
          status: 'FAILED',
          failureReason:
            'Per-participant completion limit has already been reached for this opportunity.',
          updatedAt: nowIso,
        };
        state.taskSessions[session.sessionId] = limitFailedSession;
        if (existingLock && existingLock.activeSessionId === session.sessionId) {
          state.participantLocks[lockId] = {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          };
        }
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: 'MEDIUM',
          eventType: 'PARTICIPANT_LIMIT_EXCEEDED_ON_VERIFY',
          details: `Blocked parallel/repeat verification for lock=${lockId}, session=${session.sessionId}.`,
          createdAt: nowIso,
        });
        return {
          outcome: 'REJECTED',
          error:
            'You have already reached the per-participant completion limit for this opportunity.',
          session: limitFailedSession,
        };
      }

      const secretRecord = state.verificationSecrets[session.opportunityId];
      const verification = verifyTaskSubmission({
        session,
        opportunity,
        expectedVerificationAnswer: secretRecord?.expectedVerificationAnswer,
        nowMs: input.nowMs,
        submittedAnswer: input.submittedAnswer,
        timerCompletedOnly: input.timerCompletedOnly,
      });

      if (!verification.verified) {
        const updatedSession: TaskSession = {
          ...session,
          status: verification.nextStatus,
          failureReason: verification.reason,
          updatedAt: nowIso,
        };
        state.taskSessions[session.sessionId] = updatedSession;
        if (
          existingLock &&
          existingLock.activeSessionId === session.sessionId &&
          ['FAILED', 'EXPIRED', 'CANCELLED'].includes(verification.nextStatus)
        ) {
          state.participantLocks[lockId] = {
            ...existingLock,
            activeSessionId: '',
            activeSessionExpiresAtMs: 0,
            updatedAt: nowIso,
          };
        }
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: input.timerCompletedOnly ? 'HIGH' : 'MEDIUM',
          eventType: input.timerCompletedOnly
            ? 'TIMER_ONLY_VERIFICATION_BLOCKED'
            : 'TASK_VERIFY_REJECTED',
          details: `Session ${session.sessionId} (${session.opportunityId}) rejected: ${verification.reason}`,
          createdAt: nowIso,
        });
        return {
          outcome: 'REJECTED',
          error: verification.reason,
          session: updatedSession,
        };
      }

      const creds = generateSecureReceiptCredentials();
      const expiresAtIso = new Date(input.nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

      const verifiedSession: TaskSession = {
        ...session,
        status: 'VERIFIED',
        verifiedAt: nowIso,
        receiptId: deterministicReceiptId,
        failureReason: '',
        updatedAt: nowIso,
      };

      const completion: TaskCompletion = {
        completionId: deterministicCompletionId,
        sessionId: session.sessionId,
        opportunityId: opportunity.opportunityId,
        providerId: opportunity.providerId,
        verificationMethod: opportunity.verificationMethod,
        evidenceSummary: verification.evidenceSummary || 'Verified by server.',
        receiptId: deterministicReceiptId,
        completedAt: nowIso,
      };

      const receipt: CompletionReceipt = {
        receiptId: deterministicReceiptId,
        publicLookupCode: creds.publicLookupCode,
        tokenHash: creds.tokenHash,
        tokenLastFour: creds.tokenLastFour,
        sessionId: session.sessionId,
        opportunityId: opportunity.opportunityId,
        opportunityTitle: opportunity.title,
        providerId: opportunity.providerId,
        rewardAmount: opportunity.rewardAmount,
        rewardCurrency: opportunity.rewardCurrency,
        status: 'PENDING_REVIEW',
        isDemoReceipt: Boolean(opportunity.isDemoOpportunity),
        externalPaymentReference: '',
        reconciledBy: '',
        reconciledAt: '',
        rejectionReason: '',
        adminAuditNote:
          'System generated upon on-site task submission. Awaiting independent administrative verification; static comprehension responses do not establish an external advertiser conversion.',
        expiresAt: expiresAtIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      state.taskSessions[session.sessionId] = verifiedSession;
      state.taskCompletions[deterministicCompletionId] = completion;
      state.completionReceipts[deterministicReceiptId] = receipt;
      state.participantLocks[lockId] = {
        lockId,
        opportunityId: opportunity.opportunityId,
        participantHash,
        verifiedCount: currentVerifiedCount + 1,
        activeSessionId:
          existingLock && existingLock.activeSessionId !== session.sessionId
            ? existingLock.activeSessionId
            : '',
        activeSessionExpiresAtMs:
          existingLock && existingLock.activeSessionId !== session.sessionId
            ? existingLock.activeSessionExpiresAtMs
            : 0,
        updatedAt: nowIso,
      };

      return {
        outcome: 'VERIFIED',
        session: verifiedSession,
        completion,
        receipt,
        secretCompletionToken: creds.secretToken,
      };
    });
  }

  public lookupReceiptBySecretToken(params: {
    tokenHash: string;
    nowMs: number;
  }): Promise<CompletionReceipt | null> {
    return this.runTransaction((state) => {
      const found = Object.values(state.completionReceipts).find(
        (r) => r.tokenHash === params.tokenHash
      );
      if (!found) {
        state.securityEvents.unshift({
          eventId: `sec-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: 'LOW',
          eventType: 'RECEIPT_LOOKUP_MISS',
          details: `Receipt lookup miss for tokenHash prefix=${params.tokenHash.slice(0, 10)}...`,
          createdAt: new Date(params.nowMs).toISOString(),
        });
        return null;
      }
      return found;
    });
  }

  public reconcileReceipt(input: ReconcileReceiptParams): Promise<ReconcileReceiptResult> {
    return this.runTransaction((state) => {
      const rawReceipt = state.completionReceipts[input.receiptId];
      if (!rawReceipt) {
        return {
          outcome: 'NOT_FOUND',
          error: 'Completion receipt not found.',
        };
      }

      const linkedOpportunity = state.opportunities[rawReceipt.opportunityId] ?? null;
      const isDemo = Boolean(rawReceipt.isDemoReceipt || linkedOpportunity?.isDemoOpportunity);
      const currentReceipt: CompletionReceipt = {
        ...rawReceipt,
        isDemoReceipt: isDemo,
      };

      const nowIso = new Date(input.nowMs).toISOString();
      const validation = validateReconciliationTransition({
        currentReceipt,
        targetStatus: input.targetStatus,
        externalPaymentReference: input.externalPaymentReference,
        rejectionReason: input.rejectionReason,
        adminAuditNote: input.adminAuditNote,
        adminConfirmedExternalPayment: input.adminConfirmedExternalPayment,
        allowExceptionalPaidOverride: input.allowExceptionalPaidOverride,
      });

      if (!validation.valid) {
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: 'MEDIUM',
          eventType: 'RECONCILIATION_TRANSITION_BLOCKED',
          details: `Blocked transition ${currentReceipt.status} -> ${input.targetStatus} on ${currentReceipt.receiptId} by ${input.adminEmail}: ${validation.error}`,
          createdAt: nowIso,
        });
        return {
          outcome: 'INVALID_TRANSITION',
          error: validation.error || 'Invalid reconciliation state transition.',
        };
      }

      const updatedReceipt: CompletionReceipt = {
        ...currentReceipt,
        status: input.targetStatus,
        externalPaymentReference:
          input.targetStatus === 'PAID'
            ? input.externalPaymentReference.trim()
            : currentReceipt.externalPaymentReference,
        rejectionReason:
          input.targetStatus === 'REJECTED' ? input.rejectionReason.trim() : '',
        reconciledBy: input.adminEmail,
        reconciledAt: nowIso,
        adminAuditNote: input.adminAuditNote.trim(),
        updatedAt: nowIso,
      };

      const auditLog: AuditLogEntry = {
        logId: `log-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
        actorUid: input.adminUid,
        actorEmail: input.adminEmail,
        action: `RECEIPT_RECONCILED_${input.targetStatus}`,
        targetType: 'CompletionReceipt',
        targetId: updatedReceipt.receiptId,
        summary: `Reconciled receipt ${updatedReceipt.publicLookupCode} (${updatedReceipt.receiptId}) from ${currentReceipt.status} to ${input.targetStatus}. External Ref: ${updatedReceipt.externalPaymentReference || 'N/A'}. Note: ${updatedReceipt.adminAuditNote}`,
        createdAt: nowIso,
      };

      state.completionReceipts[updatedReceipt.receiptId] = updatedReceipt;
      state.auditLogs.unshift(auditLog);

      return {
        outcome: 'UPDATED',
        receipt: updatedReceipt,
        auditLog,
      };
    });
  }

  public syncAdminConfig(
    input: SyncAdminConfigParams
  ): Promise<{ siteSettings: SiteSettings; auditLog: AuditLogEntry }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(input.nowMs).toISOString();

      const validation = validateAdminConfigSyncInput({
        providers: input.providers,
        opportunities: input.opportunities,
        verificationSecrets: input.verificationSecrets,
        existingProviders: state.providers,
        existingSecrets: state.verificationSecrets,
        allowDemoOpportunities: this.allowDemoOpportunities,
      });

      if (!validation.valid) {
        state.securityEvents.unshift({
          eventId: `sec-${input.nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          severity: 'MEDIUM',
          eventType: 'ADMIN_CONFIG_SYNC_REJECTED',
          details: `Rejected administrative configuration sync by ${input.adminEmail}: ${validation.error}`,
          createdAt: nowIso,
        });
        const err = new Error(validation.error || 'Invalid administrative configuration sync.');
        (err as Error & { code?: string }).code = 'INVALID_ADMIN_CONFIG_SYNC';
        throw err;
      }

      if (input.siteSettings && typeof input.siteSettings === 'object') {
        state.siteSettings = {
          ...state.siteSettings,
          ...input.siteSettings,
          updatedBy: input.adminEmail,
          updatedAt: nowIso,
        };
      }

      if (Array.isArray(input.providers)) {
        for (const p of input.providers) {
          if (p && typeof p.providerId === 'string') {
            state.providers[p.providerId] = { ...p };
          }
        }
      }

      if (Array.isArray(input.opportunities)) {
        for (const o of input.opportunities) {
          if (o && typeof o.opportunityId === 'string') {
            const safeOpp = toPublicOpportunityView(o);
            state.opportunities[safeOpp.opportunityId] = safeOpp;
            if (
              typeof o.expectedVerificationAnswer === 'string' &&
              o.expectedVerificationAnswer.trim().length > 0
            ) {
              state.verificationSecrets[safeOpp.opportunityId] = {
                opportunityId: safeOpp.opportunityId,
                verificationMethod: safeOpp.verificationMethod,
                expectedVerificationAnswer: o.expectedVerificationAnswer.trim(),
                updatedAt: nowIso,
              };
            }
          }
        }
      }

      if (Array.isArray(input.verificationSecrets)) {
        for (const s of input.verificationSecrets) {
          if (
            s &&
            typeof s.opportunityId === 'string' &&
            typeof s.expectedVerificationAnswer === 'string'
          ) {
            state.verificationSecrets[s.opportunityId] = {
              ...s,
              updatedAt: nowIso,
            };
          }
        }
      }

      const auditLog = buildConfigSyncAuditLog({
        input,
        nextSettings: state.siteSettings,
        nowIso,
      });
      state.auditLogs.unshift(auditLog);

      return { siteSettings: state.siteSettings, auditLog };
    });
  }

  public provisionInitialCatalog(params: {
    adminUid: string;
    adminEmail: string;
    nowMs: number;
  }): Promise<{
    provisionedCounts: {
      siteSettings: number;
      articles: number;
      categories: number;
      authors: number;
      providers: number;
      opportunities: number;
      verificationSecrets: number;
    };
    auditLogId: string;
  }> {
    return this.runTransaction((state) => {
      const nowIso = new Date(params.nowMs).toISOString();
      const auditLogId = `log-${params.nowMs}-${crypto.randomBytes(3).toString('hex')}`;

      let articlesCount = 0;
      let categoriesCount = 0;
      let authorsCount = 0;
      let providersCount = 0;
      let opportunitiesCount = 0;
      let verificationSecretsCount = 0;

      for (const a of INITIAL_ARTICLES) {
        const normalizedSlug = normalizeSlug(a.slug);
        if (!state.articles[a.id]) {
          state.articles[a.id] = {
            ...a,
            slug: normalizedSlug,
            body: sanitizeEditorialHtml(a.body),
            updatedAt: nowIso,
          };
          articlesCount += 1;
        }
        if (!state.articleSlugReservations[normalizedSlug]) {
          state.articleSlugReservations[normalizedSlug] = {
            slug: normalizedSlug,
            articleId: a.id,
            updatedAt: nowIso,
            updatedBy: params.adminEmail,
          };
        }
      }
      for (const c of INITIAL_CATEGORIES) {
        if (!state.categories[c.id]) {
          state.categories[c.id] = {
            ...c,
            updatedAt: nowIso,
          };
          categoriesCount += 1;
        }
      }
      for (const au of INITIAL_AUTHORS) {
        if (!state.authors[au.id]) {
          state.authors[au.id] = {
            ...au,
            updatedAt: nowIso,
          };
          authorsCount += 1;
        }
      }
      for (const p of INITIAL_PROVIDERS) {
        if (!state.providers[p.providerId]) {
          state.providers[p.providerId] = {
            ...p,
            updatedBy: params.adminEmail,
            updatedAt: nowIso,
          };
          providersCount += 1;
        }
      }
      for (const o of INITIAL_OPPORTUNITIES) {
        if (!state.opportunities[o.opportunityId]) {
          state.opportunities[o.opportunityId] = {
            ...toPublicOpportunityView(o),
            updatedAt: nowIso,
          };
          opportunitiesCount += 1;
        }
      }
      for (const s of INITIAL_VERIFICATION_SECRETS) {
        if (!state.verificationSecrets[s.opportunityId]) {
          state.verificationSecrets[s.opportunityId] = {
            ...s,
            updatedAt: nowIso,
          };
          verificationSecretsCount += 1;
        }
      }

      state.auditLogs.unshift({
        logId: auditLogId,
        actorUid: params.adminUid,
        actorEmail: params.adminEmail,
        action: 'INITIAL_CATALOG_PROVISIONED',
        targetType: 'FirestoreDatabase',
        targetId: this.databaseId,
        summary: `Provisioned initial catalog records into ${this.databaseId} (articles=${articlesCount}, categories=${categoriesCount}, authors=${authorsCount}, providers=${providersCount}, opportunities=${opportunitiesCount}, secrets=${verificationSecretsCount}).`,
        createdAt: nowIso,
      });

      return {
        provisionedCounts: {
          siteSettings: 0,
          articles: articlesCount,
          categories: categoriesCount,
          authors: authorsCount,
          providers: providersCount,
          opportunities: opportunitiesCount,
          verificationSecrets: verificationSecretsCount,
        },
        auditLogId,
      };
    });
  }

  public getAdminLedgerSnapshot(options?: AdminLedgerQueryOptions): Promise<LedgerSnapshot> {
    return this.runTransaction((state) => {
      const limit = resolveAdminLedgerQueryLimit(options?.limit);

      const allTaskSessions = Object.values(state.taskSessions).sort((a, b) => {
        const diff = b.startedAtMs - a.startedAtMs;
        return diff !== 0 ? diff : b.sessionId.localeCompare(a.sessionId);
      });
      const allTaskCompletions = Object.values(state.taskCompletions).sort((a, b) => {
        const cmp = b.completedAt.localeCompare(a.completedAt);
        return cmp !== 0 ? cmp : b.completionId.localeCompare(a.completionId);
      });
      const allReceipts = Object.values(state.completionReceipts).sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.receiptId.localeCompare(a.receiptId);
      });
      const allSecurityEvents = [...state.securityEvents].sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.eventId.localeCompare(a.eventId);
      });
      const allAuditLogs = [...state.auditLogs].sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.logId.localeCompare(a.logId);
      });
      const allMediaAssets = Object.values(state.mediaAssets).sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
      });

      const ledgerCounts: LedgerCounts = {
        totalTaskSessions: allTaskSessions.length,
        totalTaskCompletions: allTaskCompletions.length,
        totalReceipts: allReceipts.length,
        pendingReceiptsCount: allReceipts.filter(
          (r) => r.status === 'PENDING_REVIEW' || r.status === 'PENDING_PAYMENT'
        ).length,
        approvedReceiptsCount: allReceipts.filter((r) => r.status === 'APPROVED').length,
        paidReceiptsCount: allReceipts.filter((r) => r.status === 'PAID').length,
        rejectedOrExpiredReceiptsCount: allReceipts.filter(
          (r) => r.status === 'REJECTED' || r.status === 'EXPIRED'
        ).length,
        totalSecurityEvents: allSecurityEvents.length,
        totalAuditLogs: allAuditLogs.length,
      };

      const filteredSessions =
        typeof options?.sessionsAfterStartedAtMs === 'number' &&
        Number.isFinite(options.sessionsAfterStartedAtMs)
          ? allTaskSessions.filter((s) =>
              options.sessionsAfterId
                ? s.startedAtMs < options.sessionsAfterStartedAtMs! ||
                  (s.startedAtMs === options.sessionsAfterStartedAtMs! &&
                    s.sessionId < options.sessionsAfterId)
                : s.startedAtMs < options.sessionsAfterStartedAtMs!
            )
          : allTaskSessions;

      const filteredCompletions = options?.completionsAfterCompletedAt
        ? allTaskCompletions.filter((c) =>
            options.completionsAfterId
              ? c.completedAt < options.completionsAfterCompletedAt! ||
                (c.completedAt === options.completionsAfterCompletedAt! &&
                  c.completionId < options.completionsAfterId)
              : c.completedAt < options.completionsAfterCompletedAt!
          )
        : allTaskCompletions;

      const filteredReceipts = options?.receiptsAfterCreatedAt
        ? allReceipts.filter((r) =>
            options.receiptsAfterId
              ? r.createdAt < options.receiptsAfterCreatedAt! ||
                (r.createdAt === options.receiptsAfterCreatedAt! &&
                  r.receiptId < options.receiptsAfterId)
              : r.createdAt < options.receiptsAfterCreatedAt!
          )
        : allReceipts;

      const filteredSecurityEvents = options?.securityEventsAfterCreatedAt
        ? allSecurityEvents.filter((ev) =>
            options.securityEventsAfterId
              ? ev.createdAt < options.securityEventsAfterCreatedAt! ||
                (ev.createdAt === options.securityEventsAfterCreatedAt! &&
                  ev.eventId < options.securityEventsAfterId)
              : ev.createdAt < options.securityEventsAfterCreatedAt!
          )
        : allSecurityEvents;

      const filteredAuditLogs = options?.auditLogsAfterCreatedAt
        ? allAuditLogs.filter((log) =>
            options.auditLogsAfterId
              ? log.createdAt < options.auditLogsAfterCreatedAt! ||
                (log.createdAt === options.auditLogsAfterCreatedAt! &&
                  log.logId < options.auditLogsAfterId)
              : log.createdAt < options.auditLogsAfterCreatedAt!
          )
        : allAuditLogs;

      const filteredMediaAssets = options?.mediaAssetsAfterCreatedAt
        ? allMediaAssets.filter((m) =>
            options.mediaAssetsAfterId
              ? m.createdAt < options.mediaAssetsAfterCreatedAt! ||
                (m.createdAt === options.mediaAssetsAfterCreatedAt! &&
                  m.id < options.mediaAssetsAfterId)
              : m.createdAt < options.mediaAssetsAfterCreatedAt!
          )
        : allMediaAssets;

      return {
        siteSettings: state.siteSettings,
        articles: Object.values(state.articles),
        categories: Object.values(state.categories).sort(
          (a, b) => a.displayOrder - b.displayOrder
        ),
        authors: Object.values(state.authors),
        mediaAssets: filteredMediaAssets.slice(0, limit),
        providers: Object.values(state.providers),
        opportunities: Object.values(state.opportunities).map((o) => toPublicOpportunityView(o)),
        taskSessions: filteredSessions.slice(0, limit),
        taskCompletions: filteredCompletions.slice(0, limit),
        completionReceipts: filteredReceipts.slice(0, limit),
        securityEvents: filteredSecurityEvents.slice(0, limit),
        auditLogs: filteredAuditLogs.slice(0, limit),
        ledgerCounts,
        queryLimit: limit,
      };
    });
  }
}
