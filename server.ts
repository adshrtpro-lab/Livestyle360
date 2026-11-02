import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Firestore } from '@google-cloud/firestore';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { type DecodedIdToken, getAuth } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  buildRobotsTxt,
  buildSitemapXml,
  deriveCredentialRateLimitSubjectKey,
  isValidEntityId,
  isValidSecretCompletionTokenFormat,
  toPublicArticleView,
  toPublicOpportunityView,
  toPublicReceiptView,
  validateArticleInput,
  validateAuditLogInput,
  validateAuthorInput,
  validateCategoryInput,
  validateMediaAssetInput,
} from './src/lib/domainRules';
import {
  createSignedParticipantCookieValue,
  type DurableOperationalStore,
  FirestoreDurableStore,
  generateServerParticipantId,
  PARTICIPANT_COOKIE_NAME,
  parseCookies,
  sha256Hex,
  verifySignedParticipantCookieValue,
} from './src/server/durableStore';
import type {
  AdminLedgerQueryOptions,
  PublicEditorialSnapshot,
  ReceiptStatus,
} from './src/types/domain';

export const AUTHORIZED_SUPER_ADMIN_EMAIL = 'adshrtpro@gmail.com';
export const EDITORIAL_CACHE_TTL_MS = 5_000;
export const SITEMAP_CACHE_TTL_MS = 30_000;

const firebaseAdminApp =
  getApps().length === 0
    ? initializeApp({
        projectId: firebaseConfig.projectId,
      })
    : getApps()[0]!;

export const firebaseAdminAuth = getAuth(firebaseAdminApp);

/**
 * Supported GA `@google-cloud/firestore` server client configured explicitly
 * with the Livestyle360 GCP project ID and named Firestore database ID.
 * Replaces the `@beta` `getFirestore(app, databaseId)` signature from `firebase-admin/firestore`.
 */
export const firebaseAdminFirestore = new Firestore({
  projectId: firebaseConfig.projectId,
  databaseId: firebaseConfig.firestoreDatabaseId,
});

export interface AdminPrincipal {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type TokenVerifier = (idToken: string) => Promise<DecodedIdToken>;

export interface CreateAppOptions {
  verifyIdToken?: TokenVerifier;
  nowMs?: () => number;
  durableStore?: DurableOperationalStore;
  /**
   * Number of trusted reverse-proxy hops (`app.set('trust proxy', trustProxyHops)`).
   * Defaults to `Number(process.env.TRUSTED_PROXY_HOPS)` if set, or `false` (0 hops — never trust spoofable `X-Forwarded-For` headers directly from clients).
   */
  trustProxyHops?: number | boolean;
  /**
   * Secret key used to HMAC-SHA256 hash rate-limit subject keys and sign `HttpOnly` participant cookies.
   * Validated for presence and strength before operational routes execute.
   */
  rateLimitHmacSecret?: string;
  /**
   * Optional custom SPA HTML shell renderer (used by Vite dev middleware to transform index.html while preserving HTTP status codes).
   */
  renderSpaHtml?: (url: string) => Promise<string>;
}

export const PLACEHOLDER_HMAC_SECRETS = new Set([
  'CHANGE_ME_IN_PRODUCTION',
  'CHANGE_ME',
  'REPLACE_WITH_AT_LEAST_32_RANDOM_HEX_CHARS',
  'ls360-default-hmac-secret-override-in-prod',
  'MY_RATE_LIMIT_HMAC_SECRET',
  'changeme',
  'secret',
  'password',
  'default',
]);

const PLACEHOLDER_SECRET_PATTERNS = [
  'change_me',
  'changeme',
  'replace_with',
  'placeholder',
  'your_secret',
  'default-hmac-secret',
  'my_rate_limit_hmac_secret',
];

export function isStrongHmacSecret(
  candidate: string | undefined
): { valid: boolean; reason?: string } {
  const secret = (candidate || '').trim();
  if (!secret) {
    return {
      valid: false,
      reason: 'RATE_LIMIT_HMAC_SECRET is missing or empty.',
    };
  }
  if (
    PLACEHOLDER_HMAC_SECRETS.has(secret) ||
    PLACEHOLDER_HMAC_SECRETS.has(secret.toUpperCase()) ||
    PLACEHOLDER_HMAC_SECRETS.has(secret.toLowerCase())
  ) {
    return {
      valid: false,
      reason: 'RATE_LIMIT_HMAC_SECRET uses a rejected placeholder value.',
    };
  }
  const lower = secret.toLowerCase();
  if (PLACEHOLDER_SECRET_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return {
      valid: false,
      reason: 'RATE_LIMIT_HMAC_SECRET contains a rejected placeholder pattern.',
    };
  }
  if (secret.length < 32) {
    return {
      valid: false,
      reason:
        'RATE_LIMIT_HMAC_SECRET must be at least 32 characters (32 random bytes / 64 hex characters recommended).',
    };
  }
  const uniqueChars = new Set(secret).size;
  if (uniqueChars < 8) {
    return {
      valid: false,
      reason:
        'RATE_LIMIT_HMAC_SECRET has insufficient character entropy (minimum 8 distinct characters required).',
    };
  }
  return { valid: true };
}

export function validateOperationalEnvConfig(options?: {
  rateLimitHmacSecret?: string;
  rawTrustedProxyHops?: string | number | boolean;
}): { valid: boolean; reason?: string; resolvedHops: number | boolean } {
  const secret = (options?.rateLimitHmacSecret ?? process.env.RATE_LIMIT_HMAC_SECRET ?? '').trim();
  const secretCheck = isStrongHmacSecret(secret);
  if (!secretCheck.valid) {
    return {
      valid: false,
      reason: secretCheck.reason,
      resolvedHops: false,
    };
  }

  const rawHops = options?.rawTrustedProxyHops ?? process.env.TRUSTED_PROXY_HOPS;
  if (typeof rawHops === 'boolean') {
    return { valid: true, resolvedHops: rawHops };
  }
  if (typeof rawHops === 'number') {
    if (!Number.isInteger(rawHops) || rawHops < 0 || rawHops > 10) {
      return {
        valid: false,
        reason: 'TRUSTED_PROXY_HOPS must be an integer between 0 and 10.',
        resolvedHops: false,
      };
    }
    return { valid: true, resolvedHops: rawHops === 0 ? false : rawHops };
  }
  if (typeof rawHops === 'string' && rawHops.trim() !== '') {
    const parsed = Number(rawHops.trim());
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10) {
      return {
        valid: false,
        reason: 'TRUSTED_PROXY_HOPS environment variable must be an integer between 0 and 10.',
        resolvedHops: false,
      };
    }
    return { valid: true, resolvedHops: parsed === 0 ? false : parsed };
  }

  // Default to false (0 hops) if omitted
  return { valid: true, resolvedHops: false };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Extracts the administrator Firebase ID token from `X-Firebase-Auth` first (for Cloud Run IAM proxy compatibility
 * where `Authorization: Bearer <OIDC_TOKEN>` is consumed by the Cloud Run ingress proxy), falling back to
 * `Authorization: Bearer <FIREBASE_ID_TOKEN>` for direct local/dev requests (P5B-02 & Safeguard C).
 * Never logs raw token or header values.
 */
export function extractAdminFirebaseToken(req: Request): string | null {
  const rawCustomHeader = req.headers['x-firebase-auth'];
  const customHeaderValue = Array.isArray(rawCustomHeader) ? rawCustomHeader[0] : rawCustomHeader;
  if (typeof customHeaderValue === 'string' && customHeaderValue.trim().length > 0) {
    const trimmed = customHeaderValue.trim();
    if (trimmed.toLowerCase().startsWith('bearer ')) {
      const stripped = trimmed.slice(7).trim();
      if (stripped.length > 0) return stripped;
    } else {
      return trimmed;
    }
  }
  return extractBearerToken(req.headers.authorization);
}

export function evaluateAdminClaims(decoded: DecodedIdToken): {
  authorized: boolean;
  status: 401 | 403 | 200;
  reason?: string;
  principal?: AdminPrincipal;
} {
  if (!decoded || !decoded.uid) {
    return {
      authorized: false,
      status: 401,
      reason: 'Invalid authentication token payload.',
    };
  }

  const normalizedEmail = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  const emailVerified = decoded.email_verified === true;

  if (!emailVerified) {
    return {
      authorized: false,
      status: 403,
      reason: 'Administrator access requires a verified email address.',
    };
  }

  if (normalizedEmail !== AUTHORIZED_SUPER_ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 403,
      reason: 'Authenticated user is not an authorized Livestyle360 administrator.',
    };
  }

  return {
    authorized: true,
    status: 200,
    principal: {
      uid: decoded.uid,
      email: normalizedEmail,
      emailVerified: true,
    },
  };
}

/**
 * Resolves the client IP address for rate limiting without trusting spoofable `X-Forwarded-For`
 * headers unless `trust proxy` has been explicitly configured on the Express app.
 */
export function resolveClientIpAddress(req: Request, trustProxyConfigured: boolean): string {
  if (trustProxyConfigured && typeof req.ip === 'string' && req.ip.trim().length > 0) {
    return req.ip.trim();
  }
  const socketIp = req.socket?.remoteAddress;
  if (typeof socketIp === 'string' && socketIp.trim().length > 0) {
    return socketIp.trim();
  }
  return 'unknown-ip';
}

const PARTICIPANT_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function setSignedParticipantCookieHeader(
  req: Request,
  res: Response,
  participantId: string,
  hmacSecret: string
): void {
  const signedValue = createSignedParticipantCookieValue(participantId, hmacSecret);
  const isSecure = req.secure || isDeployedServerEnv(process.env.NODE_ENV);
  const directives = [
    `${PARTICIPANT_COOKIE_NAME}=${encodeURIComponent(signedValue)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${PARTICIPANT_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (isSecure) {
    directives.push('Secure');
  }
  res.setHeader('Set-Cookie', directives.join('; '));
}

/**
 * Resolves or issues the server-signed anonymous participant identifier cookie (`ls360_pid`).
 * - Never trusts client-supplied `localStorage` keys.
 * - Detects cookie signature tampering in constant time and flags `tampered: true` while issuing a fresh replacement cookie.
 */
export function resolveOrIssueParticipantIdentity(
  req: Request,
  res: Response,
  hmacSecret: string
): { participantId: string; tampered: boolean; newlyIssued: boolean } {
  const cookies = parseCookies(req.headers.cookie);
  const rawCookieVal = cookies[PARTICIPANT_COOKIE_NAME];

  if (rawCookieVal !== undefined) {
    const verifiedId = verifySignedParticipantCookieValue(rawCookieVal, hmacSecret);
    if (verifiedId) {
      return { participantId: verifiedId, tampered: false, newlyIssued: false };
    }
    const replacementId = generateServerParticipantId();
    setSignedParticipantCookieHeader(req, res, replacementId, hmacSecret);
    return { participantId: replacementId, tampered: true, newlyIssued: true };
  }

  const freshId = generateServerParticipantId();
  setSignedParticipantCookieHeader(req, res, freshId, hmacSecret);
  return { participantId: freshId, tampered: false, newlyIssued: true };
}

export function createExpressApp(options: CreateAppOptions = {}) {
  const app = express();

  const resolvedRateLimitHmacSecret =
    options.rateLimitHmacSecret !== undefined
      ? options.rateLimitHmacSecret
      : (process.env.RATE_LIMIT_HMAC_SECRET ?? '');

  const envValidation = validateOperationalEnvConfig({
    rateLimitHmacSecret: resolvedRateLimitHmacSecret,
    rawTrustedProxyHops: options.trustProxyHops,
  });

  app.set('trust proxy', envValidation.resolvedHops);
  const isTrustProxyEnabled = Boolean(envValidation.resolvedHops);

  app.use(express.json({ limit: '250kb' }));

  const verifyToken: TokenVerifier =
    options.verifyIdToken ?? ((idToken: string) => firebaseAdminAuth.verifyIdToken(idToken));

  const getNowMs: () => number = options.nowMs ?? (() => Date.now());

  const durableStore: DurableOperationalStore =
    options.durableStore ??
    new FirestoreDurableStore(firebaseAdminFirestore, firebaseConfig.firestoreDatabaseId, {
      rateLimitHmacSecret: resolvedRateLimitHmacSecret,
    });

  // Security & Compliance Headers Middleware
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    next();
  });

  function sendDurableStoreFailure(res: Response, operationName: string, _err: unknown) {
    res.status(503).json({
      error: `Durable storage unavailable during ${operationName}. In-memory fallback is disabled by security policy (AUD-04). Ensure Firestore database (${durableStore.databaseId}) credentials and permissions are active.`,
      code: 'DURABLE_STORAGE_UNAVAILABLE',
    });
  }

  function requireOperationalConfig(_req: Request, res: Response, next: NextFunction) {
    if (!envValidation.valid) {
      res.status(503).json({
        error: `Operational security configuration invalid or unavailable: ${envValidation.reason}`,
        code: 'SERVER_CONFIG_UNAVAILABLE',
      });
      return;
    }
    next();
  }

  async function enforceDurableIpRateLimit(
    req: Request,
    res: Response,
    scope: string,
    maxRequests: number,
    windowMs: number
  ): Promise<boolean> {
    const now = getNowMs();
    const clientIp = resolveClientIpAddress(req, isTrustProxyEnabled);
    const result = await durableStore.consumeRateLimit({
      scope,
      subjectKey: `ip:${clientIp}`,
      maxRequests,
      windowMs,
      nowMs: now,
    });

    if (!result.allowed) {
      await durableStore.recordSecurityEvent({
        severity: 'MEDIUM',
        eventType: 'RATE_LIMIT_EXCEEDED',
        details: `Rate limit exceeded on scope=${scope} (count=${result.count}/${maxRequests}).`,
        nowMs: now,
      });
      res.status(429).json({
        error: 'Too many requests in a short window. Please wait a moment before retrying.',
      });
      return false;
    }
    return true;
  }

  async function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
    const now = getNowMs();
    const bearerToken = extractAdminFirebaseToken(req);
    if (!bearerToken) {
      try {
        await durableStore.recordSecurityEvent({
          severity: 'MEDIUM',
          eventType: 'ADMIN_AUTH_MISSING_TOKEN',
          details: `Unauthenticated request blocked on ${req.method} ${req.originalUrl || req.url}`,
          nowMs: now,
        });
      } catch {
        // Ignore logging failure on unauthenticated probe
      }
      res.status(401).json({
        error: 'Authentication required: missing Firebase ID token (X-Firebase-Auth or Authorization Bearer).',
      });
      return;
    }

    try {
      const decoded = await verifyToken(bearerToken);
      const evaluation = evaluateAdminClaims(decoded);
      if (!evaluation.authorized || !evaluation.principal) {
        try {
          await durableStore.recordSecurityEvent({
            severity: 'HIGH',
            eventType: 'ADMIN_AUTH_FORBIDDEN_USER',
            details: `Forbidden admin access attempt by uid=${decoded.uid || 'unknown'} on ${req.method} ${req.originalUrl || req.url}: ${evaluation.reason}`,
            nowMs: now,
          });
        } catch {
          // Ignore logging error
        }
        res.status(evaluation.status).json({
          error: evaluation.reason || 'Forbidden: insufficient administrator privileges.',
        });
        return;
      }

      res.locals.adminPrincipal = evaluation.principal;
      next();
    } catch {
      try {
        await durableStore.recordSecurityEvent({
          severity: 'MEDIUM',
          eventType: 'ADMIN_AUTH_INVALID_TOKEN',
          details: `Invalid or expired Firebase ID token presented on ${req.method} ${req.originalUrl || req.url}`,
          nowMs: now,
        });
      } catch {
        // Ignore logging error
      }
      res.status(401).json({
        error: 'Invalid or expired Firebase authentication token.',
      });
    }
  }

  const currentFileDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot =
    path.basename(currentFileDir) === 'dist-server'
      ? path.resolve(currentFileDir, '..')
      : currentFileDir;

  let lastKnownGoodEditorial: { snapshot: PublicEditorialSnapshot; fetchedAtMs: number } | null =
    null;
  let sitemapCache: { xml: string; cachedAtMs: number } | null = null;

  /**
   * Clears process-local in-memory editorial and sitemap caches on the current container instance.
   * MULTI-INSTANCE STALENESS NOTE (Safeguard 4):
   * In a multi-instance Cloud Run deployment (`max-instances > 1`), `invalidateEditorialCaches()`
   * only clears the in-memory cache of the specific container instance that processed the admin write.
   * Other active Cloud Run instances do NOT share in-memory state and may continue serving their cached
   * snapshot until their TTL expires:
   * - Maximum cross-instance editorial staleness window: `EDITORIAL_CACHE_TTL_MS` (5,000 ms / 5 seconds).
   * - Maximum cross-instance sitemap staleness window: `SITEMAP_CACHE_TTL_MS` (30,000 ms / 30 seconds).
   */
  function invalidateEditorialCaches(): void {
    lastKnownGoodEditorial = null;
    sitemapCache = null;
  }

  /**
   * Loads the authoritative public editorial snapshot from the durable store.
   * - Serves fresh in-memory cached snapshot within `EDITORIAL_CACHE_TTL_MS` (5,000 ms) to prevent
   *   4-collection read amplification on every page view (P5B-08).
   * - Across multiple Cloud Run instances, the maximum staleness window is bounded by `EDITORIAL_CACHE_TTL_MS` (5s).
   * - Never falls back to static `INITIAL_ARTICLES` seed data if the durable store fails (AUD-08 / AUD-10).
   * - If a previous read from the durable store succeeded in this process, serves that cached
   *   last-known-good durable snapshot (`fromStaleCache: true`); otherwise rethrows so callers
   *   return an explicit HTTP 503 (`DURABLE_STORAGE_UNAVAILABLE`).
   */
  async function loadAuthoritativeEditorialSnapshot(): Promise<{
    snapshot: PublicEditorialSnapshot;
    fromStaleCache: boolean;
  }> {
    const now = getNowMs();
    if (
      lastKnownGoodEditorial &&
      now - lastKnownGoodEditorial.fetchedAtMs < EDITORIAL_CACHE_TTL_MS
    ) {
      return { snapshot: lastKnownGoodEditorial.snapshot, fromStaleCache: false };
    }
    try {
      const snapshot = await durableStore.getPublicEditorialSnapshot();
      lastKnownGoodEditorial = { snapshot, fetchedAtMs: now };
      return { snapshot, fromStaleCache: false };
    } catch (err) {
      if (lastKnownGoodEditorial) {
        return { snapshot: lastKnownGoodEditorial.snapshot, fromStaleCache: true };
      }
      throw err;
    }
  }

  async function serveSpaShell(req: Request, res: Response, statusCode: 200 | 404): Promise<void> {
    res.status(statusCode).setHeader('Content-Type', 'text/html; charset=utf-8');
    if (options.renderSpaHtml) {
      const html = await options.renderSpaHtml(req.originalUrl || req.url);
      res.send(html);
      return;
    }
    const distIndex = path.join(projectRoot, 'dist', 'index.html');
    const rootIndex = path.join(projectRoot, 'index.html');
    const htmlPath =
      isDeployedServerEnv(process.env.NODE_ENV) && fs.existsSync(distIndex) ? distIndex : rootIndex;
    const html = fs.readFileSync(htmlPath, 'utf8');
    res.send(html);
  }

  // 1. Dynamic robots.txt and sitemap.xml (AUD-10)
  app.get('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(buildRobotsTxt());
  });

  app.get('/sitemap.xml', async (_req, res) => {
    const now = getNowMs();
    if (sitemapCache && now - sitemapCache.cachedAtMs < SITEMAP_CACHE_TTL_MS) {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('X-Sitemap-Cache', 'HIT');
      res.status(200).send(sitemapCache.xml);
      return;
    }

    try {
      const { snapshot, fromStaleCache } = await loadAuthoritativeEditorialSnapshot();
      const xml = buildSitemapXml(snapshot.articles, snapshot.categories, snapshot.authors);
      if (!fromStaleCache) {
        sitemapCache = { xml, cachedAtMs: now };
      }
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('X-Sitemap-Cache', fromStaleCache ? 'STALE-FALLBACK' : 'MISS');
      res.status(200).send(xml);
    } catch {
      res.setHeader('Retry-After', '120');
      res.status(503).json({
        error:
          'Durable editorial store is currently unavailable and no cached durable snapshot exists to generate an authoritative sitemap.',
        code: 'DURABLE_STORAGE_UNAVAILABLE',
      });
    }
  });

  // 1B. HTML Route Status Verification for Article and Sponsored Pages (AUD-08)
  app.get('/article/:slug', async (req, res) => {
    const requestedSlug = (req.params.slug || '').trim();
    try {
      const { snapshot } = await loadAuthoritativeEditorialSnapshot();
      const publishedMatch = snapshot.articles.find(
        (a) => a.slug === requestedSlug && a.status === 'PUBLISHED'
      );
      if (!publishedMatch) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        await serveSpaShell(req, res, 404);
        return;
      }
      await serveSpaShell(req, res, 200);
    } catch {
      res.setHeader('Retry-After', '120');
      res.setHeader('X-Error-Code', 'DURABLE_STORAGE_UNAVAILABLE');
      res
        .status(503)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>503 Service Temporarily Unavailable — Livestyle360</title></head><body><h1>503 Service Temporarily Unavailable</h1><p>Livestyle360 could not verify the publication status of this article because the durable editorial database is temporarily unreachable.</p></body></html>'
        );
    }
  });

  app.get('/', async (req, res) => {
    await serveSpaShell(req, res, 200);
  });

  app.get('/category/:slug', async (req, res) => {
    await serveSpaShell(req, res, 200);
  });

  app.get('/authors/:slug', async (req, res) => {
    await serveSpaShell(req, res, 200);
  });

  app.get('/sponsored', async (req, res) => {
    await serveSpaShell(req, res, 200);
  });

  app.get('/sponsored/how-it-works', async (req, res) => {
    await serveSpaShell(req, res, 200);
  });

  app.get('/sponsored/:slug', async (req, res) => {
    const requestedSlug = (req.params.slug || '').trim();
    try {
      const found = await durableStore.getPublicOpportunityBySlug(requestedSlug);
      if (!found) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        await serveSpaShell(req, res, 404);
        return;
      }
      await serveSpaShell(req, res, 200);
    } catch {
      res.setHeader('Retry-After', '120');
      res.setHeader('X-Error-Code', 'DURABLE_STORAGE_UNAVAILABLE');
      res
        .status(503)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>503 Service Temporarily Unavailable — Livestyle360</title></head><body><h1>503 Service Temporarily Unavailable</h1><p>Livestyle360 could not verify the status of this sponsored opportunity because the durable database is temporarily unreachable.</p></body></html>'
        );
    }
  });

  // 2. Public Health & Compliance Status Endpoint
  app.get('/api/health', async (_req, res) => {
    try {
      const opportunities = await durableStore.listPublicOpportunities();
      res.json({
        status: 'ok',
        service: 'Livestyle360 Editorial & Sponsored Verification Engine',
        durableBackend: durableStore.backendKind,
        databaseId: durableStore.databaseId,
        operationalConfigValid: envValidation.valid,
        activePublicOpportunitiesCount: opportunities.length,
        timestamp: new Date(getNowMs()).toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        service: 'Livestyle360 Editorial & Sponsored Verification Engine',
        durableBackend: durableStore.backendKind,
        databaseId: durableStore.databaseId,
        operationalConfigValid: envValidation.valid,
        code: 'DURABLE_STORAGE_UNAVAILABLE',
        timestamp: new Date(getNowMs()).toISOString(),
      });
    }
  });

  // 2B. Public Editorial Snapshot Endpoint (Server-mediated read for published articles, categories, authors, and public site settings)
  app.get('/api/public/editorial', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (envValidation.valid) {
      resolveOrIssueParticipantIdentity(req, res, resolvedRateLimitHmacSecret);
    }

    try {
      const { snapshot, fromStaleCache } = await loadAuthoritativeEditorialSnapshot();
      if (fromStaleCache) {
        res.setHeader('X-Editorial-Cache', 'stale-last-known-good');
      }
      res.json({
        siteSettings: snapshot.siteSettings,
        articles: snapshot.articles,
        categories: snapshot.categories,
        authors: snapshot.authors,
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'GET /api/public/editorial', err);
    }
  });

  // 2C. Public Individual Article Lookup Endpoint (AUD-08: HTTP 200 for PUBLISHED, HTTP 404 for missing/DRAFT/SCHEDULED/ARCHIVED, HTTP 503 if durable store unavailable)
  app.get('/api/public/articles/:slug', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (envValidation.valid) {
      resolveOrIssueParticipantIdentity(req, res, resolvedRateLimitHmacSecret);
    }

    const requestedSlug = (req.params.slug || '').trim();
    try {
      const { snapshot } = await loadAuthoritativeEditorialSnapshot();
      const found = snapshot.articles.find(
        (a) => a.slug === requestedSlug && a.status === 'PUBLISHED'
      );
      if (!found) {
        res.status(404).json({
          error: 'Article not found or not published.',
          code: 'ARTICLE_NOT_FOUND',
        });
        return;
      }
      res.status(200).json({
        article: toPublicArticleView(found),
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'GET /api/public/articles/:slug', err);
    }
  });

  // 3. Public Opportunities Listing (AUD-06: strictly strips expectedVerificationAnswer)
  app.get('/api/opportunities', requireOperationalConfig, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    resolveOrIssueParticipantIdentity(req, res, resolvedRateLimitHmacSecret);
    try {
      const opportunities = await durableStore.listPublicOpportunities();
      res.json({
        opportunities: opportunities.map((o) => toPublicOpportunityView(o)),
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'GET /api/opportunities', err);
    }
  });

  app.get('/api/opportunities/:slug', requireOperationalConfig, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    resolveOrIssueParticipantIdentity(req, res, resolvedRateLimitHmacSecret);
    try {
      const found = await durableStore.getPublicOpportunityBySlug(req.params.slug);
      if (!found) {
        res.status(404).json({ error: 'Sponsored opportunity not found.' });
        return;
      }
      res.json({
        opportunity: toPublicOpportunityView(found),
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'GET /api/opportunities/:slug', err);
    }
  });

  // 4. Server-Validated Task Session Initiation (AUD-04 + Server-Issued Participant Lock)
  app.post('/api/tasks/start', requireOperationalConfig, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const allowed = await enforceDurableIpRateLimit(req, res, 'task_start', 12, 60_000);
      if (!allowed) return;

      const participantIdentity = resolveOrIssueParticipantIdentity(
        req,
        res,
        resolvedRateLimitHmacSecret
      );

      if (participantIdentity.tampered) {
        await durableStore.recordSecurityEvent({
          severity: 'HIGH',
          eventType: 'PARTICIPANT_COOKIE_TAMPERED',
          details:
            'Rejected task initiation request presenting a tampered ls360_pid cookie signature.',
          nowMs: getNowMs(),
        });
        res.status(403).json({
          eligible: false,
          code: 'INVALID_PARTICIPANT_COOKIE',
          error:
            'Participant session cookie signature verification failed. A fresh server-signed cookie has been issued; please retry.',
        });
        return;
      }

      const { opportunityId, trafficSource = 'DIRECT' } = req.body || {};
      if (!opportunityId || typeof opportunityId !== 'string') {
        res.status(400).json({ error: 'opportunityId is required.' });
        return;
      }

      const result = await durableStore.startTaskSession({
        opportunityId: opportunityId.trim(),
        participantSessionKey: participantIdentity.participantId,
        trafficSource: String(trafficSource),
        nowMs: getNowMs(),
      });

      if (!result.eligible) {
        res.status(403).json({
          eligible: false,
          code: result.code,
          error: result.error,
        });
        return;
      }

      res.status(200).json({
        eligible: true,
        session: result.session,
        sessionLimitationsNotice:
          'Anonymous task participation is bound to a server-signed HttpOnly cookie and atomic per-opportunity completion lock. Clearing cookies or switching devices before verification prevents session recovery.',
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'POST /api/tasks/start', err);
    }
  });

  // 5. Server-Validated Task Completion & Cryptographic Receipt Generation (AUD-04, AUD-06, AUD-07)
  app.post('/api/tasks/verify', requireOperationalConfig, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const allowed = await enforceDurableIpRateLimit(req, res, 'task_verify', 10, 60_000);
      if (!allowed) return;

      const { sessionId, submittedAnswer, timerCompletedOnly } = req.body || {};
      if (!sessionId || typeof sessionId !== 'string') {
        res.status(400).json({ error: 'sessionId is required.' });
        return;
      }

      const result = await durableStore.verifyTaskSessionAndIssueReceipt({
        sessionId: sessionId.trim(),
        submittedAnswer: typeof submittedAnswer === 'string' ? submittedAnswer : undefined,
        timerCompletedOnly: Boolean(timerCompletedOnly),
        nowMs: getNowMs(),
      });

      if (result.outcome === 'NOT_FOUND') {
        res.status(404).json({ error: result.error });
        return;
      }

      if (result.outcome === 'SUBSYSTEM_OR_PROVIDER_DISABLED') {
        res.status(403).json({
          verified: false,
          status: result.session.status,
          error: result.error,
          session: result.session,
        });
        return;
      }

      if (result.outcome === 'REJECTED') {
        res.status(200).json({
          verified: false,
          status: result.session.status,
          error: result.error,
          session: result.session,
        });
        return;
      }

      res.status(200).json({
        verified: true,
        status: 'VERIFIED',
        session: result.session,
        completion: result.completion,
        receipt: toPublicReceiptView(result.receipt),
        secretCompletionToken: result.secretCompletionToken,
        reconciliationDisclosure:
          'Your completion token is recorded in PENDING_REVIEW status. Static comprehension responses do not establish an external advertiser conversion. Payment is NOT automatic and requires independent administrative verification (APPROVED) followed by external settlement reconciliation (PAID).',
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'POST /api/tasks/verify', err);
    }
  });

  // 6. Public Receipt Status Lookup by Full Secret Completion Token Only (AUD-07 & AUD-09)
  app.post('/api/receipts/lookup', requireOperationalConfig, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const now = getNowMs();
      const rawCandidate =
        typeof req.body?.secretCompletionToken === 'string'
          ? req.body.secretCompletionToken
          : typeof req.body?.queryTokenOrCode === 'string'
            ? req.body.queryTokenOrCode
            : '';

      const normalizedCandidate = rawCandidate.trim().toUpperCase();

      // 1. Durable per-IP rate limit (10 attempts / 60s)
      const ipAllowed = await enforceDurableIpRateLimit(req, res, 'receipt_lookup_ip', 10, 60_000);
      if (!ipAllowed) return;

      // 2. Durable per-credential rate limit (6 attempts / 60s per distinct credential body)
      const credentialSubjectKey = deriveCredentialRateLimitSubjectKey(normalizedCandidate);
      if (credentialSubjectKey) {
        const credLimit = await durableStore.consumeRateLimit({
          scope: 'receipt_lookup_credential',
          subjectKey: credentialSubjectKey,
          maxRequests: 6,
          windowMs: 60_000,
          nowMs: now,
        });
        if (!credLimit.allowed) {
          await durableStore.recordSecurityEvent({
            severity: 'MEDIUM',
            eventType: 'RECEIPT_CREDENTIAL_RATE_LIMIT_EXCEEDED',
            details: `Per-credential lookup rate limit exceeded (count=${credLimit.count}/6).`,
            nowMs: now,
          });
          res.status(429).json({
            error:
              'Too many lookup attempts for this token prefix. Please wait before trying again.',
          });
          return;
        }
      }

      // 3. Enforce full secretCompletionToken format (reject receiptId or short publicLookupCode)
      if (!isValidSecretCompletionTokenFormat(normalizedCandidate)) {
        res.status(400).json({
          error:
            'Full secret completion token (format: LS360-TKN-XXXXXXXX-XXXXXXXX-XXXXXXXX) is required to look up a receipt. Short lookup references or internal receipt IDs are not accepted.',
        });
        return;
      }

      const tokenHash = sha256Hex(normalizedCandidate);
      const found = await durableStore.lookupReceiptBySecretToken({
        tokenHash,
        nowMs: now,
      });

      if (!found) {
        res.status(404).json({
          error:
            'No matching completion receipt found. Ensure you entered the exact full secret token (LS360-TKN-...).',
        });
        return;
      }

      res.json({
        receipt: toPublicReceiptView(found),
      });
    } catch (err) {
      sendDurableStoreFailure(res, 'POST /api/receipts/lookup', err);
    }
  });

  // 7. Admin Manual Reconciliation Endpoint (Protected by requireAdminAuth + Durable Transaction)
  app.post(
    '/api/admin/reconcile',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const ipAllowed = await enforceDurableIpRateLimit(
          req,
          res,
          'admin_reconcile',
          15,
          60_000
        );
        if (!ipAllowed) return;

        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const {
          receiptId,
          targetStatus,
          externalPaymentReference = '',
          rejectionReason = '',
          adminAuditNote = '',
          adminConfirmedExternalPayment = false,
          allowExceptionalPaidOverride = false,
        } = req.body || {};

        if (!receiptId || typeof receiptId !== 'string' || !targetStatus) {
          res.status(400).json({ error: 'receiptId and targetStatus are required.' });
          return;
        }

        const result = await durableStore.reconcileReceipt({
          receiptId: receiptId.trim(),
          targetStatus: targetStatus as ReceiptStatus,
          externalPaymentReference: String(externalPaymentReference),
          rejectionReason: String(rejectionReason),
          adminAuditNote: String(adminAuditNote),
          adminConfirmedExternalPayment: Boolean(adminConfirmedExternalPayment),
          allowExceptionalPaidOverride: Boolean(allowExceptionalPaidOverride),
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: getNowMs(),
        });

        if (result.outcome === 'NOT_FOUND') {
          res.status(404).json({ error: result.error });
          return;
        }

        if (result.outcome === 'INVALID_TRANSITION') {
          res.status(400).json({ error: result.error });
          return;
        }

        res.json({
          ok: true,
          receipt: result.receipt,
          auditLog: result.auditLog,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'POST /api/admin/reconcile', err);
      }
    }
  );

  // 8. Admin Editorial Endpoints (Articles, Categories, Authors, Media Assets, Audit Logs)
  app.post(
    '/api/admin/articles',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const now = getNowMs();
        const nowIso = new Date(now).toISOString();

        // Validate payload structure and slug format without reading the full admin ledger;
        // race-aware slug uniqueness is enforced atomically inside durableStore.saveArticle().
        const validation = validateArticleInput(
          req.body?.article ?? req.body,
          [],
          nowIso
        );
        if (!validation.valid || !validation.article) {
          res.status(400).json({ error: validation.error || 'Invalid article payload.' });
          return;
        }

        const saved = await durableStore.saveArticle({
          article: validation.article,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: now,
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          article: saved.article,
          auditLog: saved.auditLog,
        });
      } catch (err) {
        if ((err as { code?: string })?.code === 'DUPLICATE_ARTICLE_SLUG') {
          res.status(400).json({
            error:
              err instanceof Error
                ? err.message
                : 'Article slug is already in use by another article.',
            code: 'DUPLICATE_ARTICLE_SLUG',
          });
          return;
        }
        sendDurableStoreFailure(res, 'POST /api/admin/articles', err);
      }
    }
  );

  app.delete(
    '/api/admin/articles/:articleId',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const articleId = (req.params.articleId || '').trim();
        if (!isValidEntityId(articleId)) {
          res.status(400).json({ error: 'Valid articleId is required.' });
          return;
        }

        const deleted = await durableStore.deleteArticle({
          articleId,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: getNowMs(),
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          deletedId: deleted.deletedId,
          auditLog: deleted.auditLog,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'DELETE /api/admin/articles/:articleId', err);
      }
    }
  );

  app.post(
    '/api/admin/categories',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const now = getNowMs();
        const nowIso = new Date(now).toISOString();

        const validation = validateCategoryInput(req.body?.category ?? req.body, nowIso);
        if (!validation.valid || !validation.category) {
          res.status(400).json({ error: validation.error || 'Invalid category payload.' });
          return;
        }

        const saved = await durableStore.saveCategory({
          category: validation.category,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: now,
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          category: saved.category,
          auditLog: saved.auditLog,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'POST /api/admin/categories', err);
      }
    }
  );

  app.post(
    '/api/admin/authors',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const now = getNowMs();
        const nowIso = new Date(now).toISOString();

        const validation = validateAuthorInput(req.body?.author ?? req.body, nowIso);
        if (!validation.valid || !validation.author) {
          res.status(400).json({ error: validation.error || 'Invalid author payload.' });
          return;
        }

        const saved = await durableStore.saveAuthor({
          author: validation.author,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: now,
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          author: saved.author,
          auditLog: saved.auditLog,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'POST /api/admin/authors', err);
      }
    }
  );

  app.post(
    '/api/admin/media',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const now = getNowMs();
        const nowIso = new Date(now).toISOString();

        const validation = validateMediaAssetInput(
          req.body?.asset ?? req.body,
          adminPrincipal.email,
          nowIso
        );
        if (!validation.valid || !validation.asset) {
          res.status(400).json({ error: validation.error || 'Invalid media asset payload.' });
          return;
        }

        const saved = await durableStore.saveMediaAsset({
          asset: validation.asset,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: now,
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          asset: saved.asset,
          auditLog: saved.auditLog,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'POST /api/admin/media', err);
      }
    }
  );

  app.post(
    '/api/admin/audit-logs',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      // P5B-06 & Safeguard F: Arbitrary client-supplied audit logs are disabled so client requests cannot masquerade as verified server mutations or duplicate server-written audit entries.
      void validateAuditLogInput;
      const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
      try {
        await durableStore.recordSecurityEvent({
          severity: 'LOW',
          eventType: 'CLIENT_AUDIT_LOG_REJECTED',
          details: `Blocked direct client audit-log write attempt by ${adminPrincipal.email} on ${req.originalUrl || req.url}.`,
          nowMs: getNowMs(),
        });
      } catch {
        // Ignore logging error
      }
      res.status(403).json({
        error:
          'Direct client-supplied audit log creation is disabled by security policy (P5B-06). Administrative audit logs are generated exclusively inside authoritative server mutation transactions.',
        code: 'CLIENT_AUDIT_LOG_DISABLED',
      });
    }
  );

  // 9. Admin Configuration Sync Endpoint (Kill switch, providers, opportunities, private verification secrets)
  app.post(
    '/api/admin/sync-config',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const { siteSettings, providers, opportunities, verificationSecrets, auditNote } =
          req.body || {};

        const updated = await durableStore.syncAdminConfig({
          siteSettings,
          providers,
          opportunities,
          verificationSecrets,
          auditNote: typeof auditNote === 'string' ? auditNote : undefined,
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: getNowMs(),
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          siteSettings: updated.siteSettings,
          auditLog: updated.auditLog,
        });
      } catch (err) {
        if ((err as { code?: string })?.code === 'INVALID_ADMIN_CONFIG_SYNC') {
          res.status(400).json({
            error: (err as Error).message,
            code: 'INVALID_ADMIN_CONFIG_SYNC',
          });
          return;
        }
        sendDurableStoreFailure(res, 'POST /api/admin/sync-config', err);
      }
    }
  );

  // 9B. Admin Initial Catalog Provisioning Endpoint (Idempotently seeds siteSettings, articles, categories, authors, providerRegistry, sponsoredOpportunities, and opportunityVerificationSecrets)
  app.post(
    '/api/admin/provision-initial-catalog',
    requireAdminAuth,
    requireOperationalConfig,
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const adminPrincipal = res.locals.adminPrincipal as AdminPrincipal;
        const result = await durableStore.provisionInitialCatalog({
          adminUid: adminPrincipal.uid,
          adminEmail: adminPrincipal.email,
          nowMs: getNowMs(),
        });
        invalidateEditorialCaches();

        res.json({
          ok: true,
          databaseId: durableStore.databaseId,
          provisionedCounts: result.provisionedCounts,
          auditLogId: result.auditLogId,
        });
      } catch (err) {
        sendDurableStoreFailure(res, 'POST /api/admin/provision-initial-catalog', err);
      }
    }
  );

  // 10. Admin Ledger & Editorial State Read Endpoint (Protected by requireAdminAuth)
  app.get(
    '/api/admin/ledger-state',
    requireAdminAuth,
    requireOperationalConfig,
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const rawLimit =
          typeof req.query.limit === 'string' && req.query.limit.trim().length > 0
            ? Number(req.query.limit)
            : undefined;
        const rawSessionsAfter =
          typeof req.query.sessionsAfterStartedAtMs === 'string' &&
          req.query.sessionsAfterStartedAtMs.trim().length > 0
            ? Number(req.query.sessionsAfterStartedAtMs)
            : undefined;

        const queryOptions: AdminLedgerQueryOptions = {
          limit: rawLimit,
          sessionsAfterStartedAtMs:
            typeof rawSessionsAfter === 'number' && Number.isFinite(rawSessionsAfter)
              ? rawSessionsAfter
              : undefined,
          sessionsAfterId:
            typeof req.query.sessionsAfterId === 'string'
              ? req.query.sessionsAfterId.trim()
              : undefined,
          completionsAfterCompletedAt:
            typeof req.query.completionsAfterCompletedAt === 'string'
              ? req.query.completionsAfterCompletedAt.trim()
              : undefined,
          completionsAfterId:
            typeof req.query.completionsAfterId === 'string'
              ? req.query.completionsAfterId.trim()
              : undefined,
          receiptsAfterCreatedAt:
            typeof req.query.receiptsAfterCreatedAt === 'string'
              ? req.query.receiptsAfterCreatedAt.trim()
              : undefined,
          receiptsAfterId:
            typeof req.query.receiptsAfterId === 'string'
              ? req.query.receiptsAfterId.trim()
              : undefined,
          securityEventsAfterCreatedAt:
            typeof req.query.securityEventsAfterCreatedAt === 'string'
              ? req.query.securityEventsAfterCreatedAt.trim()
              : undefined,
          securityEventsAfterId:
            typeof req.query.securityEventsAfterId === 'string'
              ? req.query.securityEventsAfterId.trim()
              : undefined,
          auditLogsAfterCreatedAt:
            typeof req.query.auditLogsAfterCreatedAt === 'string'
              ? req.query.auditLogsAfterCreatedAt.trim()
              : undefined,
          auditLogsAfterId:
            typeof req.query.auditLogsAfterId === 'string'
              ? req.query.auditLogsAfterId.trim()
              : undefined,
          mediaAssetsAfterCreatedAt:
            typeof req.query.mediaAssetsAfterCreatedAt === 'string'
              ? req.query.mediaAssetsAfterCreatedAt.trim()
              : undefined,
          mediaAssetsAfterId:
            typeof req.query.mediaAssetsAfterId === 'string'
              ? req.query.mediaAssetsAfterId.trim()
              : undefined,
        };

        const snapshot = await durableStore.getAdminLedgerSnapshot(queryOptions);
        res.json(snapshot);
      } catch (err) {
        sendDurableStoreFailure(res, 'GET /api/admin/ledger-state', err);
      }
    }
  );

  return app;
}

export function isDeployedServerEnv(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  const normalized = (nodeEnv ?? '').trim().toLowerCase();
  return normalized === 'production' || normalized === 'staging';
}

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const isDeployedEnv = isDeployedServerEnv(process.env.NODE_ENV);

  if (isDeployedEnv) {
    const envCheck = validateOperationalEnvConfig();
    if (!envCheck.valid) {
      console.error(
        `[FATAL] Livestyle360 ${process.env.NODE_ENV || 'deployed'} startup aborted: ${envCheck.reason}`
      );
      process.exit(1);
    }
  }

  const currentFileDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot =
    path.basename(currentFileDir) === 'dist-server'
      ? path.resolve(currentFileDir, '..')
      : currentFileDir;

  let activeHttpServer: ReturnType<express.Application['listen']>;

  if (!isDeployedEnv) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    const app = createExpressApp({
      renderSpaHtml: async (url: string) => {
        const template = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf8');
        return vite.transformIndexHtml(url, template);
      },
    });
    app.use(vite.middlewares);
    activeHttpServer = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Livestyle360 Server running on http://localhost:${PORT}`);
    });
  } else {
    const distPath = path.join(projectRoot, 'dist');
    if (!fs.existsSync(path.join(distPath, 'index.html'))) {
      console.error(
        `[FATAL] Livestyle360 production startup aborted: built frontend assets not found at ${distPath}. Run "npm run build" first.`
      );
      process.exit(1);
    }
    const app = createExpressApp();
    app.use(express.static(distPath));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    activeHttpServer = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Livestyle360 Production Server running on http://localhost:${PORT}`);
    });
  }

  let shuttingDown = false;
  const handleGracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[INFO] Livestyle360 received ${signal}; draining active HTTP connections...`);
    const forceExitTimer = setTimeout(() => {
      console.error('[WARN] Graceful shutdown timed out after 10s; forcing exit.');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    activeHttpServer.close(() => {
      clearTimeout(forceExitTimer);
      console.log('[INFO] Livestyle360 HTTP server closed cleanly.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule && process.env.LIVESTYLE360_DISABLE_AUTO_LISTEN !== '1') {
  startServer();
}
