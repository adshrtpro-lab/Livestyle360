process.env.LIVESTYLE360_DISABLE_AUTO_LISTEN = '1';
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_HMAC_SECRET =
  '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from '@google-cloud/firestore';
import DOMPurify from 'isomorphic-dompurify';
import {
  sanitizeEditorialHtml,
  EDITORIAL_ALLOWED_TAGS,
  EDITORIAL_ALLOWED_ATTR,
  isSafeEditorialHref,
  normalizeSlug,
  checkSlugUniqueness,
  evaluateOpportunityEligibility,
  verifyTaskSubmission,
  validateReconciliationTransition,
  buildSitemapXml,
  buildRobotsTxt,
  escapeXml,
  isValidSecretCompletionTokenFormat,
  deriveCredentialRateLimitSubjectKey,
  toPublicReceiptView,
  toPublicOpportunityView,
  validateMediaAssetInput,
  isDemoOpportunitiesAllowed,
  isEditorialSeedFallbackAllowed,
  isOpportunityPubliclyEligible,
  isValidProviderWrittenApproval,
  validateAdminConfigSyncInput,
} from './domainRules';
import {
  INITIAL_ARTICLES,
  INITIAL_OPPORTUNITIES,
  INITIAL_PROVIDERS,
  INITIAL_SITE_SETTINGS,
} from '../data/seedData';
import {
  createExpressApp,
  EDITORIAL_CACHE_TTL_MS,
  isDeployedServerEnv,
  isStrongHmacSecret,
  setSignedParticipantCookieHeader,
  SITEMAP_CACHE_TTL_MS,
  validateOperationalEnvConfig,
} from '../../server';
import {
  ADMIN_LEDGER_DEFAULT_LIMIT,
  ADMIN_LEDGER_MAX_LIMIT,
  createSignedParticipantCookieValue,
  deriveParticipantCookieSubkey,
  deriveParticipantLockSubkey,
  deriveRateLimitSubkey,
  FileBackedTransactionalStore,
  FirestoreDurableStore,
  hmacSha256Hex,
  isSessionCountingTowardDailyLimit,
  resolveAdminLedgerQueryLimit,
  verifySignedParticipantCookieValue,
} from '../server/durableStore';
import type {
  Article,
  CompletionReceipt,
  MediaAssetItem,
  ProviderRegistryItem,
  PublicReceiptView,
  SiteSettings,
  SponsoredOpportunity,
  TaskSession,
} from '../types/domain';

function createTempStoreFilePath(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ls360-${prefix}-`));
  return path.join(dir, 'durable-store.json');
}

function cleanupTempStoreFile(filePath: string): void {
  try {
    const dir = path.dirname(filePath);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

function assertParsedDomIsStrictlySafe(sanitizedHtml: string): HTMLElement {
  const body = DOMPurify.sanitize(sanitizedHtml, {
    RETURN_DOM: true,
    ALLOWED_TAGS: [
      ...EDITORIAL_ALLOWED_TAGS,
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
      'svg',
      'math',
      'img',
    ],
    ALLOWED_ATTR: ['href', 'title', 'src', 'style', 'onclick', 'onerror', 'onload', 'onmouseover'],
  }) as HTMLElement;

  const elements = Array.from(body.querySelectorAll('*')) as Element[];

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    assert.equal(
      EDITORIAL_ALLOWED_TAGS.includes(tag),
      true,
      `Disallowed element <${tag}> survived sanitization in: ${sanitizedHtml}`
    );

    const attrNames = el.getAttributeNames();
    for (const attr of attrNames) {
      const lowerAttr = attr.toLowerCase();
      assert.equal(
        lowerAttr.startsWith('on'),
        false,
        `Event handler attribute "${attr}" survived sanitization`
      );
      assert.equal(
        EDITORIAL_ALLOWED_ATTR.includes(lowerAttr),
        true,
        `Disallowed attribute "${attr}" on <${tag}> survived sanitization`
      );
      assert.equal(
        tag === 'a',
        true,
        `Attribute "${attr}" was permitted on non-anchor element <${tag}>`
      );
    }

    if (tag === 'a' && el.hasAttribute('href')) {
      const hrefVal = el.getAttribute('href') || '';
      assert.equal(
        isSafeEditorialHref(hrefVal),
        true,
        `Unsafe href="${hrefVal}" survived on <a> element`
      );
      assert.equal(
        /^\s*(javascript|vbscript|data):/i.test(hrefVal),
        false,
        `Dangerous URI scheme survived in href="${hrefVal}"`
      );
    }
  }
  return body;
}

const mockSettings: SiteSettings = {
  siteName: 'Livestyle360',
  domain: 'https://livestyle360.com',
  sponsoredSubsystemEnabled: true,
  sponsoredKillSwitchReason: '',
  analyticsEnabled: true,
  editorialContactEmail: 'editorial@livestyle360.com',
  updatedBy: 'adshrtpro@gmail.com',
  updatedAt: '2026-10-28T00:00:00.000Z',
};

const mockApprovedProvider: ProviderRegistryItem = {
  providerId: 'prov-civic-research',
  name: 'Civic Consumer Insights Partner',
  status: 'APPROVED',
  permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK'],
  permittedPlacements: ['SPONSORED_HUB'],
  incentivesPermitted: true,
  socialTrafficPermitted: true,
  redirectRestrictions: 'No automatic redirects; user-initiated single-tab navigation only.',
  verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
  writtenApprovalReference: 'APPROVAL-2026-CCR-8841',
  adminNotes: 'Explicitly approved for educational comprehension micro-studies.',
  updatedBy: 'adshrtpro@gmail.com',
  createdAt: '2026-10-28T00:00:00.000Z',
  updatedAt: '2026-10-28T00:00:00.000Z',
};

const mockApprovedOpportunity: SponsoredOpportunity = {
  opportunityId: 'opp-2026-digital-budget-study',
  slug: 'household-cloud-spending-brief-2026',
  providerId: 'prov-civic-research',
  providerName: 'Civic Consumer Insights Partner',
  providerStatus: 'APPROVED',
  title: '2026 Household Subscription & Cloud Storage Literacy Brief',
  description: 'Review our 3-minute consumer transparency brief and answer a verification question.',
  activityType: 'RESEARCH_BRIEF_REVIEW',
  eligibilityConditions: 'Open to readers reviewing the full disclosure brief.',
  permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK'],
  incentivesPermitted: true,
  socialTrafficPermitted: true,
  destinationUrl: 'https://livestyle360.com/sponsored/household-cloud-spending-brief-2026',
  redirectBehavior: 'Same-page disclosure brief; zero automatic redirects.',
  completionRequirements:
    'Read the full brief (min 15s) and accurately answer the comprehension verification prompt.',
  verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
  verificationPrompt:
    'According to the brief, what percentage of audited households held duplicate cloud storage tiers?',
  rewardAmount: 1.5,
  rewardCurrency: 'USD',
  dailyLimit: 50,
  perUserLimit: 1,
  termsAndDisclosure:
    'Completion generates a cryptographic task receipt for manual administrator reconciliation.',
  approvalStatus: 'APPROVED',
  enabled: true,
  isDemoOpportunity: false,
  adminNotes: 'Compliant non-demo opportunity fixture.',
  createdAt: '2026-10-28T00:00:00.000Z',
  updatedAt: '2026-10-28T00:00:00.000Z',
};

test('Editorial HTML sanitizer strips XSS vectors while keeping semantic tags (Phase 2 AUD-05 comprehensive suite)', () => {
  const case1 = sanitizeEditorialHtml('<a href=javascript:alert(1)>Click</a>');
  const body1 = assertParsedDomIsStrictlySafe(case1);
  assert.equal(body1.querySelector('a')?.hasAttribute('href'), false);
  assert.equal(body1.textContent, 'Click');

  const case2 = sanitizeEditorialHtml('<a href="&#106;avascript:alert(1)">Click</a>');
  const body2 = assertParsedDomIsStrictlySafe(case2);
  assert.equal(body2.querySelector('a')?.hasAttribute('href'), false);
  assert.equal(body2.textContent, 'Click');

  const case3 = sanitizeEditorialHtml('<a href="JaVaScRiPt:alert(1)">Click</a>');
  const body3 = assertParsedDomIsStrictlySafe(case3);
  assert.equal(body3.querySelector('a')?.hasAttribute('href'), false);
  assert.equal(body3.textContent, 'Click');

  const case4 = sanitizeEditorialHtml(
    '<p onclick=alert(1) onmouseover="evil()"><strong onload=\'hack()\'>Safe Text</strong><img src=x onerror=alert(2)></p>'
  );
  const body4 = assertParsedDomIsStrictlySafe(case4);
  assert.equal(body4.querySelector('img'), null);
  assert.equal(body4.querySelector('p')?.getAttributeNames().length, 0);
  assert.equal(body4.querySelector('strong')?.getAttributeNames().length, 0);
  assert.equal(body4.textContent, 'Safe Text');

  const case5 = sanitizeEditorialHtml(
    '<h2>Heading</h2><script>window.evil=1;</script><scr<script>ipt>alert(1)</scr</script>ipt><p>After script</p><script src="https://evil.example/x.js">'
  );
  const body5 = assertParsedDomIsStrictlySafe(case5);
  assert.equal(body5.querySelector('script'), null);
  assert.equal(case5.includes('<script'), false);
  assert.equal(body5.querySelector('h2')?.textContent, 'Heading');

  const case6 = sanitizeEditorialHtml(
    '<svg onload="alert(1)"><circle cx="10" cy="10" r="5"></circle><script>alert(2)</script></svg>' +
      '<math><mtext><script>alert(3)</script></mtext></math>' +
      '<iframe src="https://evil.example"></iframe>' +
      '<object data="javascript:alert(4)"></object>' +
      '<embed src="data:text/html,<script>alert(5)</script>">' +
      '<form action="https://evil.example"><input name="x"><button>Submit</button></form>' +
      '<style>body{display:none}</style><p style="background:url(javascript:alert(6))">Clean Paragraph</p>'
  );
  const body6 = assertParsedDomIsStrictlySafe(case6);
  assert.equal(body6.querySelector('svg'), null);
  assert.equal(body6.querySelector('math'), null);
  assert.equal(body6.querySelector('iframe'), null);
  assert.equal(body6.querySelector('object'), null);
  assert.equal(body6.querySelector('embed'), null);
  assert.equal(body6.querySelector('form'), null);
  assert.equal(body6.querySelector('style'), null);
  assert.equal(body6.querySelector('p')?.hasAttribute('style'), false);
  assert.equal(body6.textContent?.trim(), 'Clean Paragraph');

  const dangerousLinks = [
    '<a href="java&#x09;script:alert(1)">Tab</a>',
    '<a href="java&#x0a;script:alert(1)">Newline</a>',
    '<a href="&#x6a;&#x61;&#x76;&#x61;&#x73;&#x63;&#x72;&#x69;&#x70;&#x74;:alert(1)">Hex</a>',
    '<a href="\u0001javascript:alert(1)">ControlChar</a>',
    '<a href="   javascript:alert(1)">LeadingSpaces</a>',
    '<a href="vbscript:msgbox(1)">VBScript</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">DataURI</a>',
    '<a href="//evil.example.com/phish">ProtocolRelative</a>',
    '<a href="http://insecure.example.com/page">InsecureHTTP</a>',
    '<p href="https://livestyle360.com" title="NotAnAnchor">AttrOnParagraph</p>',
  ];
  for (const snippet of dangerousLinks) {
    const cleaned = sanitizeEditorialHtml(snippet);
    const parsedBody = assertParsedDomIsStrictlySafe(cleaned);
    const anchor = parsedBody.querySelector('a');
    if (anchor) {
      assert.equal(
        anchor.hasAttribute('href'),
        false,
        `Expected dangerous link to have href removed: ${snippet} -> ${cleaned}`
      );
    }
    const paragraph = parsedBody.querySelector('p');
    if (paragraph) {
      assert.equal(paragraph.hasAttribute('href'), false);
      assert.equal(paragraph.hasAttribute('title'), false);
    }
  }

  const case8 = sanitizeEditorialHtml(
    '<p><a href="https://livestyle360.com/editorial-policy" title="Editorial Standards">Our Standards</a></p>'
  );
  const body8 = assertParsedDomIsStrictlySafe(case8);
  assert.equal(
    body8.querySelector('a')?.getAttribute('href'),
    'https://livestyle360.com/editorial-policy'
  );
  assert.equal(body8.querySelector('a')?.getAttribute('title'), 'Editorial Standards');

  const case9 = sanitizeEditorialHtml(
    '<ul>' +
      '<li><a href="/article/home-network-segmentation-guide">Root Relative</a></li>' +
      '<li><a href="category/technology">Relative Path</a></li>' +
      '<li><a href="#audit-checklist">Section Anchor</a></li>' +
      '</ul>'
  );
  const body9 = assertParsedDomIsStrictlySafe(case9);
  const links9 = Array.from(body9.querySelectorAll('a')).map((a) => a.getAttribute('href'));
  assert.deepEqual(links9, [
    '/article/home-network-segmentation-guide',
    'category/technology',
    '#audit-checklist',
  ]);

  const case10Safe = sanitizeEditorialHtml(
    '<p><a href="mailto:editorial@livestyle360.com">Email Desk</a></p>'
  );
  const body10Safe = assertParsedDomIsStrictlySafe(case10Safe);
  assert.equal(
    body10Safe.querySelector('a')?.getAttribute('href'),
    'mailto:editorial@livestyle360.com'
  );

  const case10Unsafe = sanitizeEditorialHtml(
    '<p><a href="mailto:editorial@livestyle360.com?body=<script>alert(1)</script>">Bad Mailto</a></p>'
  );
  const body10Unsafe = assertParsedDomIsStrictlySafe(case10Unsafe);
  assert.equal(body10Unsafe.querySelector('a')?.hasAttribute('href'), false);

  const articleMarkup = [
    '<h2>01. Network Segmentation Principles</h2>',
    '<h3>Isolating Untrusted IoT Traffic</h3>',
    '<h4>VLAN Tagging Overview</h4>',
    '<p>Modern residential routers support <strong>guest VLAN isolation</strong> and <em>firewall rules</em>.</p>',
    '<ul><li>Primary workstation subnet</li><li>Restricted IoT subnet</li></ul>',
    '<ol><li>Log into gateway</li><li>Enable WPA3-Personal</li></ol>',
    '<blockquote>Never expose router administration ports to the public WAN.</blockquote>',
    '<pre><code>interface vlan 20\n ip address 192.168.20.1 255.255.255.0</code></pre>',
  ].join('\n');
  const case11 = sanitizeEditorialHtml(articleMarkup);
  const body11 = assertParsedDomIsStrictlySafe(case11);
  for (const requiredTag of [
    'h2',
    'h3',
    'h4',
    'p',
    'strong',
    'em',
    'ul',
    'ol',
    'li',
    'blockquote',
    'pre',
    'code',
  ]) {
    assert.notEqual(
      body11.querySelector(requiredTag),
      null,
      `Expected semantic tag <${requiredTag}> to be preserved`
    );
  }

  assert.equal(sanitizeEditorialHtml(''), '');
  assert.equal(sanitizeEditorialHtml('   '), '');
  const malformed = sanitizeEditorialHtml('<p>Unclosed paragraph<strong>bold text<em>italic');
  const body12 = assertParsedDomIsStrictlySafe(malformed);
  assert.equal(body12.textContent, 'Unclosed paragraphbold textitalic');
  assert.notEqual(body12.querySelector('p'), null);
  assert.notEqual(body12.querySelector('strong'), null);
  assert.notEqual(body12.querySelector('em'), null);
});

test('Slug normalization and uniqueness validation prevents duplicate slugs', () => {
  const slug = normalizeSlug('The 2026 Guide to Personal Privacy & Home Networks!');
  assert.equal(slug, 'the-2026-guide-to-personal-privacy-home-networks');

  const existing = [{ id: 'art-1', slug: 'existing-guide-slug' }];
  assert.equal(checkSlugUniqueness('existing-guide-slug', existing).unique, false);
  assert.equal(checkSlugUniqueness('existing-guide-slug', existing, 'art-1').unique, true);
  assert.equal(checkSlugUniqueness('new-unique-slug', existing).unique, true);
});

test('Kill switch and disabled providers block new sponsored task sessions', () => {
  const killedResult = evaluateOpportunityEligibility({
    siteSettings: { ...mockSettings, sponsoredSubsystemEnabled: false },
    provider: mockApprovedProvider,
    opportunity: mockApprovedOpportunity,
    trafficSource: 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
  });
  assert.equal(killedResult.eligible, false);
  assert.equal(killedResult.code, 'KILL_SWITCH_ACTIVE');

  const disabledProviderResult = evaluateOpportunityEligibility({
    siteSettings: mockSettings,
    provider: { ...mockApprovedProvider, status: 'DISABLED' },
    opportunity: mockApprovedOpportunity,
    trafficSource: 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
  });
  assert.equal(disabledProviderResult.eligible, false);
  assert.equal(disabledProviderResult.code, 'PROVIDER_NOT_APPROVED');

  const validResult = evaluateOpportunityEligibility({
    siteSettings: mockSettings,
    provider: mockApprovedProvider,
    opportunity: mockApprovedOpportunity,
    trafficSource: 'FACEBOOK',
    activeTodayCount: 5,
    participantCompletedCount: 0,
  });
  assert.equal(validResult.eligible, true);
});

test('A timer alone NEVER verifies a task; valid comprehension evidence is required', () => {
  const startMs = 1_700_000_000_000;
  const session: TaskSession = {
    sessionId: 'sess-12345678',
    opportunityId: mockApprovedOpportunity.opportunityId,
    opportunitySlug: mockApprovedOpportunity.slug,
    opportunityTitle: mockApprovedOpportunity.title,
    providerId: mockApprovedOpportunity.providerId,
    participantSessionKey: 'anon-session-key-1234',
    trafficSource: 'DIRECT',
    status: 'IN_PROGRESS',
    verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
    minimumDwellSeconds: 15,
    startedAtMs: startMs,
    expiresAtMs: startMs + 600_000,
    verifiedAt: '',
    receiptId: '',
    failureReason: '',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  };

  const timerOnlyAttempt = verifyTaskSubmission({
    session,
    opportunity: mockApprovedOpportunity,
    expectedVerificationAnswer: '42%',
    nowMs: startMs + 20_000,
    timerCompletedOnly: true,
  });
  assert.equal(timerOnlyAttempt.verified, false);
  assert.equal(timerOnlyAttempt.nextStatus, 'AWAITING_VERIFICATION');

  const prematureAttempt = verifyTaskSubmission({
    session,
    opportunity: mockApprovedOpportunity,
    expectedVerificationAnswer: '42%',
    nowMs: startMs + 5_000,
    submittedAnswer: '42%',
  });
  assert.equal(prematureAttempt.verified, false);

  const validAttempt = verifyTaskSubmission({
    session,
    opportunity: mockApprovedOpportunity,
    expectedVerificationAnswer: '42%',
    nowMs: startMs + 18_000,
    submittedAnswer: '42%',
  });
  assert.equal(validAttempt.verified, true);
  assert.equal(validAttempt.nextStatus, 'VERIFIED');

  const duplicateAttempt = verifyTaskSubmission({
    session: { ...session, status: 'VERIFIED' },
    opportunity: mockApprovedOpportunity,
    expectedVerificationAnswer: '42%',
    nowMs: startMs + 25_000,
    submittedAnswer: '42%',
  });
  assert.equal(duplicateAttempt.verified, false);
});

test('Manual payment reconciliation enforces confirmation, external ref, and locks PAID receipts', () => {
  const baseReceipt: CompletionReceipt = {
    receiptId: 'rcpt-10000001',
    publicLookupCode: 'LS360-9F8A-221B',
    tokenHash: 'a'.repeat(64),
    tokenLastFour: '9X2Q',
    sessionId: 'sess-12345678',
    opportunityId: mockApprovedOpportunity.opportunityId,
    opportunityTitle: mockApprovedOpportunity.title,
    providerId: mockApprovedOpportunity.providerId,
    rewardAmount: 1.5,
    rewardCurrency: 'USD',
    status: 'PENDING_PAYMENT',
    externalPaymentReference: '',
    reconciledBy: '',
    reconciledAt: '',
    rejectionReason: '',
    adminAuditNote: '',
    expiresAt: '2026-11-28T00:00:00.000Z',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  };

  const directPendingToPaid = validateReconciliationTransition({
    currentReceipt: baseReceipt,
    targetStatus: 'PAID',
    externalPaymentReference: 'EXT-PAY-9912',
    rejectionReason: '',
    adminAuditNote: 'Attempted direct jump from PENDING_PAYMENT to PAID.',
    adminConfirmedExternalPayment: true,
  });
  assert.equal(
    directPendingToPaid.valid,
    false,
    'Two-stage state machine (P5B-05) must reject direct PENDING_PAYMENT -> PAID transition'
  );

  const validApprove = validateReconciliationTransition({
    currentReceipt: baseReceipt,
    targetStatus: 'APPROVED',
    externalPaymentReference: '',
    rejectionReason: '',
    adminAuditNote: 'Verified task completion evidence for settlement batch.',
    adminConfirmedExternalPayment: false,
  });
  assert.equal(validApprove.valid, true);

  const approvedReceipt: CompletionReceipt = { ...baseReceipt, status: 'APPROVED' };

  const unconfirmedPaid = validateReconciliationTransition({
    currentReceipt: approvedReceipt,
    targetStatus: 'PAID',
    externalPaymentReference: 'EXT-PAY-9912',
    rejectionReason: '',
    adminAuditNote: 'Checked ledger.',
    adminConfirmedExternalPayment: false,
  });
  assert.equal(unconfirmedPaid.valid, false);

  const validPaid = validateReconciliationTransition({
    currentReceipt: approvedReceipt,
    targetStatus: 'PAID',
    externalPaymentReference: 'EXT-PAY-9912',
    rejectionReason: '',
    adminAuditNote: 'Verified payout in external settlement ledger.',
    adminConfirmedExternalPayment: true,
  });
  assert.equal(validPaid.valid, true);

  const paidReceipt: CompletionReceipt = { ...baseReceipt, status: 'PAID' };
  const casualReset = validateReconciliationTransition({
    currentReceipt: paidReceipt,
    targetStatus: 'PENDING_PAYMENT',
    externalPaymentReference: '',
    rejectionReason: '',
    adminAuditNote: 'Resetting status',
    adminConfirmedExternalPayment: false,
    allowExceptionalPaidOverride: false,
  });
  assert.equal(casualReset.valid, false);
});

test('Sitemap XML and robots.txt include published articles and exclude admin/private routes', () => {
  const xml = buildSitemapXml([
    { slug: 'published-story', updatedAt: '2026-10-28T00:00:00.000Z', status: 'PUBLISHED' },
    { slug: 'secret-draft-story', updatedAt: '2026-10-28T00:00:00.000Z', status: 'DRAFT' },
  ]);
  assert.equal(xml.includes('/article/published-story'), true);
  assert.equal(xml.includes('/article/secret-draft-story'), false);
  assert.equal(xml.includes('/admin'), false);
  assert.equal(xml.includes('/receipt'), false);

  const robots = buildRobotsTxt();
  assert.equal(robots.includes('Disallow: /admin'), true);
  assert.equal(robots.includes('Disallow: /receipt'), true);
});

test('Phase 1 (Tests 1, 2, 6, 7, 8): Real Firebase Admin SDK rejects missing/invalid/expired tokens (401), ignores siteSettingsOverride, and rejects t=0s dwell bypass', async () => {
  const storePath = createTempStoreFilePath('phase1-real-auth');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'test-hmac-secret-phase1-strong-key-2026',
    seedActiveTestCatalog: true,
  });
  const app = createExpressApp({ durableStore });
  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const noAuthLedger = await fetch(`${baseUrl}/api/admin/ledger-state`);
    assert.equal(noAuthLedger.status, 401);

    const noAuthSync = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteSettings: { sponsoredSubsystemEnabled: false } }),
    });
    assert.equal(noAuthSync.status, 401);

    const noAuthReconcile = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiptId: 'rcpt-1', targetStatus: 'APPROVED' }),
    });
    assert.equal(noAuthReconcile.status, 401);

    const forgedJwt =
      'eyJhbGciOiJSUzI1NiIsImtpZCI6IjEyMzQ1NiIsInR5cCI6IkpXVCJ9.' +
      Buffer.from(
        JSON.stringify({
          iss: 'https://securetoken.google.com/ai-studio-applet-webapp-40cae',
          aud: 'ai-studio-applet-webapp-40cae',
          sub: 'fake-admin-uid',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
          exp: Math.floor(Date.now() / 1000) - 3600,
          iat: Math.floor(Date.now() / 1000) - 7200,
        })
      ).toString('base64url') +
      '.invalidsignaturebytes';

    for (const invalidHeader of ['Bearer malformed-token-string', `Bearer ${forgedJwt}`, 'Basic abc']) {
      const r1 = await fetch(`${baseUrl}/api/admin/ledger-state`, {
        headers: { Authorization: invalidHeader },
      });
      assert.equal(r1.status, 401);

      const r2 = await fetch(`${baseUrl}/api/admin/sync-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: invalidHeader },
        body: JSON.stringify({ siteSettings: { sponsoredSubsystemEnabled: false } }),
      });
      assert.equal(r2.status, 401);

      const r3 = await fetch(`${baseUrl}/api/admin/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: invalidHeader },
        body: JSON.stringify({ receiptId: 'rcpt-1', targetStatus: 'PAID' }),
      });
      assert.equal(r3.status, 401);
    }

    const startWithOverride = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'test-participant-override-attempt',
        trafficSource: 'DIRECT',
        siteSettingsOverride: {
          sponsoredSubsystemEnabled: false,
          sponsoredKillSwitchReason: 'Attacker attempted to kill subsystem',
        },
      }),
    });
    assert.equal(startWithOverride.status, 200);
    const startData = (await startWithOverride.json()) as { eligible: boolean; session: TaskSession };
    assert.equal(startData.eligible, true);

    const secondStart = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'test-participant-second-user',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(secondStart.status, 200);

    const verifyAtZero = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: startData.session.sessionId,
        submittedAnswer: '42%',
        bypassDwellForAutomatedTest: true,
        fastForwardDwell: true,
      }),
    });
    assert.equal(verifyAtZero.status, 200);
    const verifyZeroBody = (await verifyAtZero.json()) as {
      verified: boolean;
      status: string;
      error: string;
      receipt?: unknown;
    };
    assert.equal(verifyZeroBody.verified, false);
    assert.equal(verifyZeroBody.status, 'IN_PROGRESS');
    assert.equal(verifyZeroBody.receipt, undefined);
    assert.match(verifyZeroBody.error, /Minimum review time not yet met/i);
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 1 (Tests 3, 4, 5, 9, 11): Non-admin 403, Verified Admin 200, Unauthenticated Reconcile No-Mutation, Elapsed Dwell Verification, and Concurrency/Provider Safeguards', async () => {
  let syntheticNowMs = 1_760_000_000_000;
  const storePath = createTempStoreFilePath('phase1-admin-flow');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'test-hmac-secret-flow-strong-key-2026',
    seedActiveTestCatalog: true,
  });

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      if (token === 'VALID_NON_ADMIN_TOKEN') {
        return {
          uid: 'user-uid-regular',
          email: 'otheruser@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      if (token === 'UNVERIFIED_ADMIN_EMAIL_TOKEN') {
        return {
          uid: 'user-uid-unverified',
          email: 'adshrtpro@gmail.com',
          email_verified: false,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Firebase ID token is invalid or expired.');
    },
  });

  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    for (const forbiddenToken of ['VALID_NON_ADMIN_TOKEN', 'UNVERIFIED_ADMIN_EMAIL_TOKEN']) {
      const resLedger = await fetch(`${baseUrl}/api/admin/ledger-state`, {
        headers: { Authorization: `Bearer ${forbiddenToken}` },
      });
      assert.equal(resLedger.status, 403);

      const resSync = await fetch(`${baseUrl}/api/admin/sync-config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${forbiddenToken}`,
        },
        body: JSON.stringify({ siteSettings: { sponsoredSubsystemEnabled: false } }),
      });
      assert.equal(resSync.status, 403);

      const resReconcile = await fetch(`${baseUrl}/api/admin/reconcile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${forbiddenToken}`,
        },
        body: JSON.stringify({ receiptId: 'rcpt-any', targetStatus: 'APPROVED' }),
      });
      assert.equal(resReconcile.status, 403);
    }

    const startRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-dwell-test-01',
        trafficSource: 'DIRECT',
        rewardAmount: 99999,
      }),
    });
    assert.equal(startRes.status, 200);
    const { session } = (await startRes.json()) as { session: TaskSession };

    syntheticNowMs += 5_000;
    const earlyRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        submittedAnswer: '42%',
        bypassDwellForAutomatedTest: true,
      }),
    });
    const earlyData = (await earlyRes.json()) as { verified: boolean; status: string };
    assert.equal(earlyData.verified, false);
    assert.equal(earlyData.status, 'IN_PROGRESS');

    syntheticNowMs += 12_000;

    const timerOnlyAfterDwell = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        submittedAnswer: '',
        timerCompletedOnly: true,
      }),
    });
    const timerOnlyData = (await timerOnlyAfterDwell.json()) as { verified: boolean; status: string };
    assert.equal(timerOnlyData.verified, false);
    assert.equal(timerOnlyData.status, 'AWAITING_VERIFICATION');

    const concurrentVerify = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        fetch(`${baseUrl}/api/tasks/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.sessionId,
            submittedAnswer: '42%',
          }),
        }).then(
          async (r) =>
            (await r.json()) as {
              verified: boolean;
              receipt?: PublicReceiptView;
              secretCompletionToken?: string;
            }
        )
      )
    );
    const verifiedResponses = concurrentVerify.filter((r) => r.verified === true);
    const rejectedResponses = concurrentVerify.filter((r) => r.verified === false);
    assert.equal(verifiedResponses.length, 1);
    assert.equal(rejectedResponses.length, 4);

    const issuedPublicReceipt = verifiedResponses[0]!.receipt!;
    assert.equal(issuedPublicReceipt.rewardAmount, 1.5);
    assert.equal(issuedPublicReceipt.status, 'PENDING_REVIEW');

    // Read full receiptId from admin ledger
    const initialAdminLedgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    assert.equal(initialAdminLedgerRes.status, 200);
    const initialLedger = (await initialAdminLedgerRes.json()) as {
      completionReceipts: CompletionReceipt[];
    };
    assert.equal(initialLedger.completionReceipts.length, 1);
    const fullReceiptId = initialLedger.completionReceipts[0]!.receiptId;

    const unauthApprove = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'APPROVED',
        adminAuditNote: 'Unauthenticated attempt to approve',
      }),
    });
    assert.equal(unauthApprove.status, 401);

    const unauthPaid = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'PAID',
        externalPaymentReference: 'EXT-9999',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'Unauthenticated attempt to mark paid',
      }),
    });
    assert.equal(unauthPaid.status, 401);

    const nonAdminPaid = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_NON_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'PAID',
        externalPaymentReference: 'EXT-9999',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'Non-admin attempt to mark paid',
      }),
    });
    assert.equal(nonAdminPaid.status, 403);

    const adminLedgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    assert.equal(adminLedgerRes.status, 200);
    const ledgerData = (await adminLedgerRes.json()) as {
      completionReceipts: CompletionReceipt[];
    };
    const ledgerReceipt = ledgerData.completionReceipts.find((r) => r.receiptId === fullReceiptId);
    assert.ok(ledgerReceipt);
    assert.equal(ledgerReceipt.status, 'PENDING_REVIEW');
    assert.equal(ledgerReceipt.reconciledBy, '');

    const adminApproveRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'APPROVED',
        adminAuditNote: 'Verified task completion token for settlement batch.',
      }),
    });
    assert.equal(adminApproveRes.status, 200);
    const approvedData = (await adminApproveRes.json()) as {
      ok: boolean;
      receipt: CompletionReceipt;
    };
    assert.equal(approvedData.ok, true);
    assert.equal(approvedData.receipt.status, 'APPROVED');
    assert.equal(approvedData.receipt.reconciledBy, 'adshrtpro@gmail.com');

    const adminInvalidPaidRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'PAID',
        externalPaymentReference: '',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'Missing external payment reference test.',
      }),
    });
    assert.equal(adminInvalidPaidRes.status, 400);

    const adminValidPaidRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: fullReceiptId,
        targetStatus: 'PAID',
        externalPaymentReference: 'SETTLE-2026-7741',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'Confirmed external manual settlement.',
      }),
    });
    assert.equal(adminValidPaidRes.status, 200);
    const paidData = (await adminValidPaidRes.json()) as { ok: boolean; receipt: CompletionReceipt };
    assert.equal(paidData.receipt.status, 'PAID');
    assert.equal(paidData.receipt.externalPaymentReference, 'SETTLE-2026-7741');
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 1 (Test 10): Admin UI and context no longer contain any local-admin activation control or client dwell bypass', () => {
  const rootDir = process.cwd();
  const contextSource = fs.readFileSync(
    path.join(rootDir, 'src/context/PlatformContext.tsx'),
    'utf8'
  );
  const adminPageSource = fs.readFileSync(path.join(rootDir, 'src/pages/AdminPages.tsx'), 'utf8');
  const sponsoredPageSource = fs.readFileSync(
    path.join(rootDir, 'src/pages/SponsoredPages.tsx'),
    'utf8'
  );
  const serverSource = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');

  assert.equal(contextSource.includes('enableLocalAdminSession'), false);
  assert.equal(contextSource.includes('setIsLocalAdminSession'), false);
  assert.equal(adminPageSource.includes('enableLocalAdminSession'), false);
  assert.equal(adminPageSource.includes('Activate Local Administrator Session'), false);

  assert.equal(sponsoredPageSource.includes('fastForwardDwell'), false);
  assert.equal(sponsoredPageSource.includes('bypassDwellForAutomatedTest'), false);
  assert.equal(sponsoredPageSource.includes('siteSettingsOverride'), false);
  assert.equal(serverSource.includes('req.body.bypassDwellForAutomatedTest'), false);
});

// ============================================================================
// PHASE 3 TESTS: AUD-04, AUD-06, AUD-07, AUD-09
// ============================================================================

test('Phase 3 (AUD-04): Persistence across server restarts and multi-instance concurrency (sessions, completions, receipts, securityEvents, auditLogs, rateLimits)', async () => {
  let syntheticNowMs = 1_770_000_000_000;
  const sharedStorePath = createTempStoreFilePath('phase3-restart-concurrency');

  const adminTokenVerifier = async (token: string): Promise<DecodedIdToken> => {
    if (token === 'VALID_ADMIN_TOKEN') {
      return {
        uid: 'admin-uid-adshrtpro',
        email: 'adshrtpro@gmail.com',
        email_verified: true,
      } as unknown as DecodedIdToken;
    }
    throw new Error('Invalid token');
  };

  // Server Instance #1 (Before Restart)
  const storeInstance1 = new FileBackedTransactionalStore(sharedStorePath, {
    rateLimitHmacSecret: 'hmac-secret-persistence-strong-key-2026',
    seedActiveTestCatalog: true,
  });
  const appInstance1 = createExpressApp({
    durableStore: storeInstance1,
    nowMs: () => syntheticNowMs,
    verifyIdToken: adminTokenVerifier,
  });
  const server1 = appInstance1.listen(0);
  const baseUrl1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

  let createdSessionId = '';
  try {
    const startRes = await fetch(`${baseUrl1}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-persistent-001',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(startRes.status, 200);
    const startBody = (await startRes.json()) as { eligible: boolean; session: TaskSession };
    assert.equal(startBody.eligible, true);
    createdSessionId = startBody.session.sessionId;
  } finally {
    // Shut down Server Instance #1 completely (simulating process restart)
    server1.close();
  }

  // Advance clock 18 seconds past minimum dwell time
  syntheticNowMs += 18_000;

  // Boot TWO concurrent new server instances (#2A and #2B) reading the same durable backing store
  const storeInstance2A = new FileBackedTransactionalStore(sharedStorePath, {
    rateLimitHmacSecret: 'hmac-secret-persistence-strong-key-2026',
  });
  const storeInstance2B = new FileBackedTransactionalStore(sharedStorePath, {
    rateLimitHmacSecret: 'hmac-secret-persistence-strong-key-2026',
  });
  const appInstance2A = createExpressApp({
    durableStore: storeInstance2A,
    nowMs: () => syntheticNowMs,
    verifyIdToken: adminTokenVerifier,
  });
  const appInstance2B = createExpressApp({
    durableStore: storeInstance2B,
    nowMs: () => syntheticNowMs,
    verifyIdToken: adminTokenVerifier,
  });

  const server2A = appInstance2A.listen(0);
  const server2B = appInstance2B.listen(0);
  const baseUrl2A = `http://127.0.0.1:${(server2A.address() as AddressInfo).port}`;
  const baseUrl2B = `http://127.0.0.1:${(server2B.address() as AddressInfo).port}`;

  try {
    // Fire concurrent verification requests across BOTH server instances (#2A and #2B) for the session created on Instance #1
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl2A}/api/tasks/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: createdSessionId,
          submittedAnswer: '42%',
        }),
      }).then(
        async (r) =>
          (await r.json()) as {
            verified: boolean;
            receipt?: PublicReceiptView;
            secretCompletionToken?: string;
          }
      ),
      fetch(`${baseUrl2B}/api/tasks/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: createdSessionId,
          submittedAnswer: '42%',
        }),
      }).then(
        async (r) =>
          (await r.json()) as {
            verified: boolean;
            receipt?: PublicReceiptView;
            secretCompletionToken?: string;
          }
      ),
    ]);

    const winners = [resA, resB].filter((r) => r.verified === true);
    const losers = [resA, resB].filter((r) => r.verified === false);
    assert.equal(winners.length, 1, 'Exactly one concurrent verification across instances must win');
    assert.equal(losers.length, 1, 'Duplicate concurrent verification across instances must fail');

    const issuedToken = winners[0]!.secretCompletionToken!;
    assert.equal(isValidSecretCompletionTokenFormat(issuedToken), true);

    // Shut down 2A and 2B, then boot Server Instance #3 to verify receipt, completion, securityEvents, and auditLogs survived restart
    server2A.close();
    server2B.close();

    const storeInstance3 = new FileBackedTransactionalStore(sharedStorePath, {
      rateLimitHmacSecret: 'hmac-secret-persistence-strong-key-2026',
    });
    const appInstance3 = createExpressApp({
      durableStore: storeInstance3,
      nowMs: () => syntheticNowMs,
      verifyIdToken: adminTokenVerifier,
    });
    const server3 = appInstance3.listen(0);
    const baseUrl3 = `http://127.0.0.1:${(server3.address() as AddressInfo).port}`;

    try {
      // Lookup receipt on Instance #3 using secretCompletionToken issued on Instance #2
      const lookupRes = await fetch(`${baseUrl3}/api/receipts/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretCompletionToken: issuedToken }),
      });
      assert.equal(lookupRes.status, 200);
      const lookupData = (await lookupRes.json()) as { receipt: PublicReceiptView };
      assert.equal(lookupData.receipt.status, 'PENDING_REVIEW');
      assert.equal(lookupData.receipt.rewardAmount, 1.5);

      // Admin ledger on Instance #3 has exactly 1 session, 1 completion, 1 receipt, and security events
      const ledgerRes = await fetch(`${baseUrl3}/api/admin/ledger-state`, {
        headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
      });
      assert.equal(ledgerRes.status, 200);
      const ledger = (await ledgerRes.json()) as {
        taskSessions: TaskSession[];
        taskCompletions: unknown[];
        completionReceipts: CompletionReceipt[];
        securityEvents: unknown[];
      };
      assert.equal(ledger.taskSessions.length, 1);
      assert.equal(ledger.taskCompletions.length, 1);
      assert.equal(ledger.completionReceipts.length, 1);
      assert.equal(ledger.securityEvents.length >= 1, true);

      const receiptId = ledger.completionReceipts[0]!.receiptId;

      // Transition receipt to APPROVED first (per two-stage P5B-05 state machine) before testing concurrent PAID vs REJECTED
      const approveStep = await fetch(`${baseUrl3}/api/admin/reconcile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer VALID_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          receiptId,
          targetStatus: 'APPROVED',
          adminAuditNote: 'Approved for settlement batch before concurrent test.',
        }),
      });
      assert.equal(approveStep.status, 200);

      // Concurrent admin reconciliation requests on the same APPROVED receiptId
      const [rec1, rec2] = await Promise.all([
        fetch(`${baseUrl3}/api/admin/reconcile`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer VALID_ADMIN_TOKEN',
          },
          body: JSON.stringify({
            receiptId,
            targetStatus: 'PAID',
            externalPaymentReference: 'EXT-CONC-100',
            adminConfirmedExternalPayment: true,
            adminAuditNote: 'Concurrent settlement 1',
          }),
        }),
        fetch(`${baseUrl3}/api/admin/reconcile`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer VALID_ADMIN_TOKEN',
          },
          body: JSON.stringify({
            receiptId,
            targetStatus: 'REJECTED',
            rejectionReason: 'Concurrent rejection attempt after paid',
            adminAuditNote: 'Concurrent settlement 2',
          }),
        }),
      ]);

      // Because both PAID and REJECTED are terminal states (P5B-05), whichever runs first succeeds (200) and the second fails (400)!
      const statuses = [rec1.status, rec2.status].sort();
      assert.deepEqual(statuses, [200, 400]);
      const afterLedgerRes = await fetch(`${baseUrl3}/api/admin/ledger-state`, {
        headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
      });
      const afterLedger = (await afterLedgerRes.json()) as {
        completionReceipts: CompletionReceipt[];
        auditLogs: unknown[];
      };
      assert.equal(afterLedger.completionReceipts.length, 1);
      assert.equal(afterLedger.auditLogs.length >= 1, true);
    } finally {
      server3.close();
    }
  } finally {
    server2A.close();
    server2B.close();
    cleanupTempStoreFile(sharedStorePath);
  }
});

test('Phase 3 (AUD-04): Default FirestoreDurableStore fails closed with HTTP 503 (never falls back to in-memory Maps) when Firestore cannot complete an operation', async () => {
  // Calling createExpressApp() with no durableStore override binds to FirestoreDurableStore on
  // database `ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69`.
  // In the uncredentialed preview container, Firestore rejects Admin SDK calls with PERMISSION_DENIED.
  // Verify the server returns HTTP 503 DURABLE_STORAGE_UNAVAILABLE and never creates in-memory records.
  const app = createExpressApp();
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const res = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-fail-closed-check',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { code: string; error: string };
    assert.equal(body.code, 'DURABLE_STORAGE_UNAVAILABLE');
    assert.match(body.error, /In-memory fallback is disabled by security policy/i);
  } finally {
    server.close();
  }
});

test('Phase 3 (AUD-06): Verification-answer confidentiality across public APIs, seedData, and UI source files', async () => {
  let syntheticNowMs = 1_780_000_000_000;
  const storePath = createTempStoreFilePath('phase3-aud06');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-aud06-strong-key-2026',
    seedActiveTestCatalog: true,
  });
  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Seed data in src/data/seedData.ts must NOT contain expectedVerificationAnswer or answer hints
    const seedJson = JSON.stringify(INITIAL_OPPORTUNITIES);
    assert.equal(seedJson.includes('expectedVerificationAnswer'), false);
    assert.equal(seedJson.includes('42%'), false);
    assert.equal(seedJson.includes('SAFE-2026'), false);

    // 2. Public GET /api/opportunities and GET /api/opportunities/:slug must NOT expose expectedVerificationAnswer
    const listRes = await fetch(`${baseUrl}/api/opportunities`);
    assert.equal(listRes.status, 200);
    const listRaw = await listRes.text();
    assert.equal(listRaw.includes('expectedVerificationAnswer'), false);
    assert.equal(listRaw.includes('42%'), false);
    assert.equal(listRaw.includes('SAFE-2026'), false);

    const detailRes = await fetch(
      `${baseUrl}/api/opportunities/household-cloud-spending-brief-2026`
    );
    assert.equal(detailRes.status, 200);
    const detailRaw = await detailRes.text();
    assert.equal(detailRaw.includes('expectedVerificationAnswer'), false);
    assert.equal(detailRaw.includes('42%'), false);

    // 3. Task start response must NOT expose expectedVerificationAnswer
    const startRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-secret-check-01',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(startRes.status, 200);
    const startText = await startRes.text();
    assert.equal(startText.includes('expectedVerificationAnswer'), false);
    assert.equal(startText.includes('42%'), false);
    const { session } = JSON.parse(startText) as { session: TaskSession };

    // 4. Advance clock past 15s dwell time; wrong answer is rejected, right answer succeeds via server-private store
    syntheticNowMs += 18_000;

    const wrongRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        submittedAnswer: '31%',
      }),
    });
    assert.equal(wrongRes.status, 200);
    const wrongData = (await wrongRes.json()) as { verified: boolean; status: string };
    assert.equal(wrongData.verified, false);
    assert.equal(wrongData.status, 'FAILED');

    // Start a fresh session and submit the correct answer ('42%')
    const startRes2 = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-secret-check-02',
        trafficSource: 'DIRECT',
      }),
    });
    const { session: session2 } = (await startRes2.json()) as { session: TaskSession };
    syntheticNowMs += 18_000;

    const rightRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session2.sessionId,
        submittedAnswer: '42%',
      }),
    });
    assert.equal(rightRes.status, 200);
    const rightData = (await rightRes.json()) as { verified: boolean };
    assert.equal(rightData.verified, true);

    // 5. Inspect UI source files to confirm expectedVerificationAnswer is absent from frontend code
    const rootDir = process.cwd();
    const sponsoredPagesSrc = fs.readFileSync(
      path.join(rootDir, 'src/pages/SponsoredPages.tsx'),
      'utf8'
    );
    const adminPagesSrc = fs.readFileSync(path.join(rootDir, 'src/pages/AdminPages.tsx'), 'utf8');
    assert.equal(sponsoredPagesSrc.includes('expectedVerificationAnswer'), false);
    assert.equal(adminPagesSrc.includes('expectedVerificationAnswer'), false);
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 3 (AUD-07 & AUD-09): Receipt privacy, full secret token requirement, allowlisted PublicReceiptView, and Firestore rules lockdown', async () => {
  let syntheticNowMs = 1_790_000_000_000;
  const storePath = createTempStoreFilePath('phase3-aud07-09');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-aud07-strong-key-2026',
    seedActiveTestCatalog: true,
  });
  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    verifyIdToken: async (token: string) => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Start and verify a task to issue a receipt and secretCompletionToken
    const startRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-receipt-privacy-01',
        trafficSource: 'DIRECT',
      }),
    });
    const { session } = (await startRes.json()) as { session: TaskSession };
    syntheticNowMs += 18_000;

    const verifyRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        submittedAnswer: '42%',
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = (await verifyRes.json()) as {
      verified: boolean;
      receipt: Record<string, unknown>;
      secretCompletionToken: string;
    };
    assert.equal(verifyBody.verified, true);
    const secretToken = verifyBody.secretCompletionToken;
    const publicLookupCode = String(verifyBody.receipt.publicLookupCode);

    // Verify public verification response does NOT leak tokenHash, reconciledBy, adminAuditNote, receiptId, or sessionId on receipt object
    assert.equal('tokenHash' in verifyBody.receipt, false);
    assert.equal('reconciledBy' in verifyBody.receipt, false);
    assert.equal('adminAuditNote' in verifyBody.receipt, false);
    assert.equal('receiptId' in verifyBody.receipt, false);
    assert.equal('sessionId' in verifyBody.receipt, false);

    // Fetch full receipt from admin ledger to get its internal receiptId and verify plaintext token is NOT stored in DB
    const ledgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    const ledger = (await ledgerRes.json()) as { completionReceipts: CompletionReceipt[] };
    const storedReceipt = ledger.completionReceipts[0]!;
    const rawDiskContent = fs.readFileSync(storePath, 'utf8');
    assert.equal(
      rawDiskContent.includes(secretToken),
      false,
      'Plaintext secretCompletionToken must NEVER be stored in durable database records'
    );
    assert.equal(storedReceipt.tokenHash.length, 64);

    // 1. Lookup by receiptId alone MUST be rejected (HTTP 400)
    const byReceiptIdRes = await fetch(`${baseUrl}/api/receipts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queryTokenOrCode: storedReceipt.receiptId }),
    });
    assert.equal(byReceiptIdRes.status, 400);

    // 2. Lookup by short publicLookupCode (LS360-XXXX-XXXX) alone MUST be rejected (HTTP 400)
    const byShortCodeRes = await fetch(`${baseUrl}/api/receipts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queryTokenOrCode: publicLookupCode }),
    });
    assert.equal(byShortCodeRes.status, 400);

    // 3. Lookup with a non-matching full-format token returns 404 without leaking securityEvent
    const wrongTokenRes = await fetch(`${baseUrl}/api/receipts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secretCompletionToken: 'LS360-TKN-00000000-00000000-00000000',
      }),
    });
    assert.equal(wrongTokenRes.status, 404);
    const wrongTokenBody = (await wrongTokenRes.json()) as Record<string, unknown>;
    assert.equal('securityEvent' in wrongTokenBody, false);

    // 4. Lookup with the valid full secretCompletionToken returns 200 and ONLY allowlisted PublicReceiptView fields
    const validLookupRes = await fetch(`${baseUrl}/api/receipts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secretCompletionToken: secretToken }),
    });
    assert.equal(validLookupRes.status, 200);
    const validLookupBody = (await validLookupRes.json()) as {
      receipt: Record<string, unknown>;
      securityEvent?: unknown;
    };
    assert.equal(validLookupBody.securityEvent, undefined);

    const allowedKeys = [
      'createdAt',
      'expiresAt',
      'opportunityTitle',
      'publicLookupCode',
      'reconciledAt',
      'rejectionReason',
      'rewardAmount',
      'rewardCurrency',
      'status',
      'updatedAt',
    ];
    assert.deepEqual(Object.keys(validLookupBody.receipt).sort(), allowedKeys);
    assert.equal('tokenHash' in validLookupBody.receipt, false);
    assert.equal('reconciledBy' in validLookupBody.receipt, false);
    assert.equal('adminAuditNote' in validLookupBody.receipt, false);
    assert.equal('sessionId' in validLookupBody.receipt, false);
    assert.equal('receiptId' in validLookupBody.receipt, false);
    assert.equal('tokenLastFour' in validLookupBody.receipt, false);

    // 5. Verify SponsoredPages.tsx never writes secretCompletionToken to sessionStorage or localStorage or URL query ?code=
    const sponsoredPagesSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/SponsoredPages.tsx'),
      'utf8'
    );
    assert.equal(sponsoredPagesSrc.includes('sessionStorage'), false);
    assert.equal(sponsoredPagesSrc.includes('LAST_VERIFIED_RECEIPT_STORAGE'), false);
    assert.equal(sponsoredPagesSrc.includes('/receipt?code='), false);

    // 6. Verify firestore.rules and DRAFT_firestore.rules deny public get/list on completionReceipts, taskSessions, opportunityVerificationSecrets, and rateLimits
    for (const rulesFile of ['firestore.rules', 'DRAFT_firestore.rules']) {
      const rulesSrc = fs.readFileSync(path.join(process.cwd(), rulesFile), 'utf8');
      assert.equal(
        rulesSrc.includes('existing().receiptId == receiptId'),
        false,
        `${rulesFile} must not allow public get on completionReceipts by receiptId`
      );
      assert.equal(
        rulesSrc.includes('existing().sessionId == sessionId'),
        false,
        `${rulesFile} must not allow public get on taskSessions by sessionId`
      );
      assert.equal(
        rulesSrc.includes('match /opportunityVerificationSecrets/{opportunityId}'),
        true,
        `${rulesFile} must define admin-only opportunityVerificationSecrets rules`
      );
      assert.equal(
        rulesSrc.includes('match /rateLimits/{bucketId}'),
        true,
        `${rulesFile} must define default-deny rateLimits rules`
      );
    }
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 3 (AUD-09): Durable rate limiting resists X-Forwarded-For spoofing, enforces credential limits across rotating IPs, and hashes limiter keys', async () => {
  const syntheticNowMs = 1_800_000_000_000;
  const storePath = createTempStoreFilePath('phase3-rate-limit');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-ratelimit-strong-key-2026',
  });
  // Default trustProxyHops is false (0 hops), so X-Forwarded-For headers from untrusted clients are ignored
  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Send 10 receipt lookup requests rotating X-Forwarded-For on EVERY request and using distinct token prefixes.
    // Because X-Forwarded-For is ignored when trust proxy is disabled, all 10 requests map to the same socket IP (127.0.0.1),
    // and the 11th request MUST be blocked with HTTP 429!
    for (let i = 1; i <= 10; i++) {
      const hexSuffix = i.toString(16).padStart(8, '0').toUpperCase();
      const res = await fetch(`${baseUrl}/api/receipts/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `203.0.113.${i}`,
        },
        body: JSON.stringify({
          secretCompletionToken: `LS360-TKN-${hexSuffix}-AAAAAAAA-BBBBBBBB`,
        }),
      });
      assert.equal(res.status, 404, `Expected request #${i} to reach lookup (404)`);
    }

    const eleventhRes = await fetch(`${baseUrl}/api/receipts/lookup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.250',
      },
      body: JSON.stringify({
        secretCompletionToken: 'LS360-TKN-99999999-AAAAAAAA-BBBBBBBB',
      }),
    });
    assert.equal(
      eleventhRes.status,
      429,
      'Spoofing X-Forwarded-For must NOT bypass the IP rate limit when proxy trust is disabled'
    );

    // 2. Verify rate-limit keys on disk are HMAC-SHA256 hashed (`rl-<64 hex chars>`) and never contain raw IP `127.0.0.1` or raw tokens
    const rawStore = fs.readFileSync(storePath, 'utf8');
    assert.equal(rawStore.includes('127.0.0.1'), false, 'Raw IP address must not be stored in rateLimits');
    assert.equal(
      rawStore.includes('LS360-TKN-99999999'),
      false,
      'Raw lookup token must not be stored in rateLimits'
    );
    const parsedStore = JSON.parse(rawStore) as {
      rateLimits: Record<string, { bucketId: string }>;
    };
    const bucketKeys = Object.keys(parsedStore.rateLimits);
    assert.equal(bucketKeys.length > 0, true);
    for (const key of bucketKeys) {
      assert.match(key, /^rl-[a-f0-9]{64}$/);
    }
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }

  // 3. Verify per-credential rate limit distinguishes individual credentials (never grouping under LS360-TKN-)
  // and blocks repeated attempts against the SAME credential across rotating client IPs (`trustProxyHops: 1`)
  assert.equal(
    deriveCredentialRateLimitSubjectKey('LS360-TKN-'),
    null,
    'Bare prefix LS360-TKN- must return null and never form a shared bucket'
  );
  assert.equal(
    deriveCredentialRateLimitSubjectKey('LS360-TKN-AB'),
    null,
    'Short prefix with < 4 alphanumeric characters after LS360-TKN- must return null'
  );
  const keyA = deriveCredentialRateLimitSubjectKey('LS360-TKN-CAFE1234-00000001-BBBBBBBB');
  const keyB = deriveCredentialRateLimitSubjectKey('LS360-TKN-CAFE1234-00000002-BBBBBBBB');
  assert.equal(keyA, 'cred:CAFE1234-00000001-BBBBBBBB');
  assert.equal(keyB, 'cred:CAFE1234-00000002-BBBBBBBB');
  assert.notEqual(keyA, keyB, 'Distinct tokens sharing an initial segment must produce distinct subject keys');

  const storePathCred = createTempStoreFilePath('phase3-cred-limit');
  const durableStoreCred = new FileBackedTransactionalStore(storePathCred, {
    rateLimitHmacSecret: 'hmac-secret-cred-limit-validation-key',
  });
  const appWithProxy = createExpressApp({
    durableStore: durableStoreCred,
    nowMs: () => syntheticNowMs,
    trustProxyHops: 1,
    rateLimitHmacSecret: 'hmac-secret-cred-limit-validation-key',
  });
  const serverProxy = appWithProxy.listen(0);
  const baseUrlProxy = `http://127.0.0.1:${(serverProxy.address() as AddressInfo).port}`;

  try {
    // 3a. 10 distinct tokens (even sharing LS360-TKN-CAFE1234-) from 10 distinct client IPs must NOT collide in a shared bucket
    for (let i = 1; i <= 10; i++) {
      const tokenSuffix = i.toString().padStart(8, '0');
      const res = await fetch(`${baseUrlProxy}/api/receipts/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `198.51.100.${i}`,
        },
        body: JSON.stringify({
          secretCompletionToken: `LS360-TKN-CAFE1234-${tokenSuffix}-BBBBBBBB`,
        }),
      });
      assert.equal(
        res.status,
        404,
        `Distinct credential #${i} from distinct IP must not be grouped under LS360-TKN- or LS360-TKN-CAFE1234`
      );
    }

    // 3b. Targeting the SAME individual credential across 7 rotating client IPs is blocked on attempt #7 (limit = 6/min)
    const targetToken = 'LS360-TKN-DEAD9999-11112222-33334444';
    for (let i = 1; i <= 6; i++) {
      const res = await fetch(`${baseUrlProxy}/api/receipts/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `192.0.2.${i}`,
        },
        body: JSON.stringify({
          secretCompletionToken: targetToken,
        }),
      });
      assert.equal(res.status, 404, `Expected attempt #${i} for targetToken to reach lookup (404)`);
    }

    const seventhCredRes = await fetch(`${baseUrlProxy}/api/receipts/lookup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '192.0.2.99',
      },
      body: JSON.stringify({
        secretCompletionToken: targetToken,
      }),
    });
    assert.equal(
      seventhCredRes.status,
      429,
      'Per-credential rate limit must block distributed brute-force attempts targeting the same credential across rotating IPs'
    );

    const rawCredStore = fs.readFileSync(storePathCred, 'utf8');
    assert.equal(
      rawCredStore.includes('DEAD9999'),
      false,
      'Plaintext credential segments must never be stored in rateLimits'
    );
  } finally {
    serverProxy.close();
    cleanupTempStoreFile(storePathCred);
  }
});

test('Unit helpers toPublicReceiptView and toPublicOpportunityView strip all private fields', () => {
  const fullReceipt: CompletionReceipt = {
    receiptId: 'rcpt-secret-id-999',
    publicLookupCode: 'LS360-ABCD-1234',
    tokenHash: 'f'.repeat(64),
    tokenLastFour: '7788',
    sessionId: 'sess-private-999',
    opportunityId: 'opp-2026-digital-budget-study',
    opportunityTitle: '2026 Household Subscription & Cloud Storage Literacy Brief',
    providerId: 'prov-civic-research',
    rewardAmount: 1.5,
    rewardCurrency: 'USD',
    status: 'PENDING_PAYMENT',
    externalPaymentReference: '',
    reconciledBy: 'adshrtpro@gmail.com',
    reconciledAt: '',
    rejectionReason: '',
    adminAuditNote: 'Internal confidential audit note',
    expiresAt: '2026-11-28T00:00:00.000Z',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  };

  const pubReceipt = toPublicReceiptView(fullReceipt) as unknown as Record<string, unknown>;
  assert.equal('tokenHash' in pubReceipt, false);
  assert.equal('reconciledBy' in pubReceipt, false);
  assert.equal('adminAuditNote' in pubReceipt, false);
  assert.equal('sessionId' in pubReceipt, false);
  assert.equal('receiptId' in pubReceipt, false);
  assert.equal('tokenLastFour' in pubReceipt, false);

  const oppWithSecret = {
    ...mockApprovedOpportunity,
    expectedVerificationAnswer: '42%',
  };
  const pubOpp = toPublicOpportunityView(oppWithSecret) as unknown as Record<string, unknown>;
  assert.equal('expectedVerificationAnswer' in pubOpp, false);
});

test('Phase 3 Final Validation: Server fails closed (503 SERVER_CONFIG_UNAVAILABLE) when RATE_LIMIT_HMAC_SECRET or TRUSTED_PROXY_HOPS is missing/invalid, and supports idempotent admin catalog provisioning', async () => {
  const storePath = createTempStoreFilePath('phase3-fail-closed-config');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'valid-hmac-secret-for-store-init-1234',
  });

  // 1. Missing/placeholder RATE_LIMIT_HMAC_SECRET fails closed with 503 SERVER_CONFIG_UNAVAILABLE
  const appMissingSecret = createExpressApp({
    durableStore,
    rateLimitHmacSecret: '',
    trustProxyHops: 0,
  });
  const srv1 = appMissingSecret.listen(0);
  const url1 = `http://127.0.0.1:${(srv1.address() as AddressInfo).port}`;

  try {
    const oppRes = await fetch(`${url1}/api/opportunities`);
    assert.equal(oppRes.status, 503);
    const oppBody = (await oppRes.json()) as { code?: string };
    assert.equal(oppBody.code, 'SERVER_CONFIG_UNAVAILABLE');

    const lookupRes = await fetch(`${url1}/api/receipts/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secretCompletionToken: 'LS360-TKN-11112222-33334444-55556666' }),
    });
    assert.equal(lookupRes.status, 503);
    const lookupBody = (await lookupRes.json()) as { code?: string };
    assert.equal(lookupBody.code, 'SERVER_CONFIG_UNAVAILABLE');
  } finally {
    srv1.close();
  }

  // 2. Invalid TRUSTED_PROXY_HOPS fails closed with 503 SERVER_CONFIG_UNAVAILABLE
  const savedHops = process.env.TRUSTED_PROXY_HOPS;
  process.env.TRUSTED_PROXY_HOPS = 'invalid-hops';
  const appInvalidProxy = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'valid-hmac-secret-for-store-init-1234',
  });
  if (savedHops === undefined) {
    delete process.env.TRUSTED_PROXY_HOPS;
  } else {
    process.env.TRUSTED_PROXY_HOPS = savedHops;
  }
  const srv2 = appInvalidProxy.listen(0);
  const url2 = `http://127.0.0.1:${(srv2.address() as AddressInfo).port}`;

  try {
    const startRes = await fetch(`${url2}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ opportunityId: 'opp-2026-digital-budget-study', visitorKey: 'v1' }),
    });
    assert.equal(startRes.status, 503);
    const startBody = (await startRes.json()) as { code?: string };
    assert.equal(startBody.code, 'SERVER_CONFIG_UNAVAILABLE');
  } finally {
    srv2.close();
  }

  // 3. Authenticated admin initial catalog provisioning endpoint
  const appValid = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'valid-hmac-secret-for-store-init-1234',
    trustProxyHops: 0,
    verifyIdToken: async (token: string) => {
      if (token === 'valid-admin-token') {
        return {
          uid: 'admin-uid-1',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
  });
  const srv3 = appValid.listen(0);
  const url3 = `http://127.0.0.1:${(srv3.address() as AddressInfo).port}`;

  try {
    const unauthRes = await fetch(`${url3}/api/admin/provision-initial-catalog`, {
      method: 'POST',
    });
    assert.equal(unauthRes.status, 401);

    const authRes = await fetch(`${url3}/api/admin/provision-initial-catalog`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-admin-token' },
    });
    assert.equal(authRes.status, 200);
    const authBody = (await authRes.json()) as {
      ok: boolean;
      databaseId: string;
      provisionedCounts: {
        siteSettings: number;
        providers: number;
        opportunities: number;
        verificationSecrets: number;
      };
      auditLogId: string;
    };
    assert.equal(authBody.ok, true);
    assert.equal(typeof authBody.provisionedCounts.verificationSecrets, 'number');
    assert.equal(authBody.auditLogId.startsWith('log-'), true);
  } finally {
    srv3.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Option B Architecture (Test 17): Server uses GA @google-cloud/firestore with named database ID, and browser code contains zero firebase/firestore imports or calls', () => {
  const rootDir = process.cwd();
  const appletConfig = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8')
  ) as { projectId: string; firestoreDatabaseId: string };

  assert.equal(appletConfig.projectId, 'ai-studio-applet-webapp-40cae');
  assert.equal(
    appletConfig.firestoreDatabaseId,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69'
  );

  const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  assert.equal(
    serverSrc.includes("from '@google-cloud/firestore'"),
    true,
    'server.ts must import Firestore from @google-cloud/firestore'
  );
  assert.equal(
    serverSrc.includes("from 'firebase-admin/firestore'"),
    false,
    'server.ts must not use @beta getFirestore from firebase-admin/firestore'
  );
  assert.equal(
    serverSrc.includes('databaseId: firebaseConfig.firestoreDatabaseId'),
    true,
    'server.ts must configure Firestore with the named database ID'
  );

  // Verify browser files (src/firebase.ts, src/context/PlatformContext.tsx, src/pages/*, src/components/*) have zero firebase/firestore imports
  const frontendFilesToInspect = [
    'src/firebase.ts',
    'src/context/PlatformContext.tsx',
    'src/App.tsx',
    'src/pages/EditorialPages.tsx',
    'src/pages/SponsoredPages.tsx',
    'src/pages/AdminPages.tsx',
  ];

  for (const relPath of frontendFilesToInspect) {
    const src = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
    assert.equal(
      src.includes('firebase/firestore'),
      false,
      `${relPath} must not import firebase/firestore`
    );
    assert.equal(
      src.includes('getFirestore('),
      false,
      `${relPath} must not call getFirestore(`
    );
    assert.equal(
      src.includes('getDocFromServer('),
      false,
      `${relPath} must not call getDocFromServer(`
    );
  }

  // Verify firestore.rules and DRAFT_firestore.rules lock down direct client reads/writes
  for (const rulesFile of ['firestore.rules', 'DRAFT_firestore.rules']) {
    const rulesSrc = fs.readFileSync(path.join(rootDir, rulesFile), 'utf8');
    assert.equal(
      rulesSrc.includes('match /opportunityParticipantLocks/{lockId}'),
      true,
      `${rulesFile} must include opportunityParticipantLocks lockdown rule`
    );
    assert.equal(
      rulesSrc.includes('allow get:'),
      false,
      `${rulesFile} must not expose client get rules now that all reads are server-mediated`
    );
  }
});

test('Option B Editorial & Admin APIs (Test 18): Public editorial API serves only PUBLISHED articles without editorialNotes, and protected admin endpoints enforce auth, sanitization, and audit logging', async () => {
  const syntheticNowMs = 1_810_000_000_000;
  const storePath = createTempStoreFilePath('optionb-editorial-cms');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-optionb-editorial-cms-test',
  });

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    rateLimitHmacSecret: 'hmac-secret-optionb-editorial-cms-test',
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      if (token === 'VALID_NON_ADMIN_TOKEN') {
        return {
          uid: 'reader-uid-1',
          email: 'reader@example.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Unauthenticated and non-admin requests to admin editorial endpoints must fail with 401 / 403
    const unauthArticleRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'art-unauth', title: 'Unauth' }),
    });
    assert.equal(unauthArticleRes.status, 401);

    const nonAdminArticleRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_NON_ADMIN_TOKEN',
      },
      body: JSON.stringify({ id: 'art-forbidden', title: 'Forbidden' }),
    });
    assert.equal(nonAdminArticleRes.status, 403);

    const unauthDeleteRes = await fetch(`${baseUrl}/api/admin/articles/art-1`, {
      method: 'DELETE',
    });
    assert.equal(unauthDeleteRes.status, 401);

    const unauthCatRes = await fetch(`${baseUrl}/api/admin/categories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Cat' }),
    });
    assert.equal(unauthCatRes.status, 401);

    const unauthAuthorRes = await fetch(`${baseUrl}/api/admin/authors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Author' }),
    });
    assert.equal(unauthAuthorRes.status, 401);

    // 2. Admin creates a DRAFT article with internal editorialNotes and XSS payload in body
    const createDraftRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        article: {
          id: 'art-optionb-draft-1',
          title: 'Unreleased Security Architecture Draft Report',
          slug: 'unreleased-security-architecture-draft-report',
          excerpt: 'Internal draft analyzing named Firestore database architecture options.',
          body: '<p>Verified paragraph content for readers.</p><script>window.__xss=1</script><p><a href="javascript:alert(1)">Bad link</a> and <a href="https://livestyle360.com/about">Safe link</a></p>',
          featuredImage: 'preset:tech-architecture',
          imageAlt: 'Architecture diagram for named database review',
          categorySlug: 'technology',
          tags: ['Security', 'Architecture'],
          authorSlug: 'clara-vance',
          status: 'DRAFT',
          isFeatured: false,
          isDemoContent: false,
          editorialNotes: 'CONFIDENTIAL_EMBARGO_NOTE_DO_NOT_PUBLISH_YET',
        },
      }),
    });
    assert.equal(createDraftRes.status, 200);
    const createdDraftData = (await createDraftRes.json()) as {
      ok: boolean;
      article: Article;
    };
    assert.equal(createdDraftData.ok, true);
    assert.equal(createdDraftData.article.body.includes('<script'), false);
    assert.equal(createdDraftData.article.body.includes('javascript:'), false);
    assert.equal(
      createdDraftData.article.editorialNotes,
      'CONFIDENTIAL_EMBARGO_NOTE_DO_NOT_PUBLISH_YET'
    );

    // 3. Public GET /api/public/editorial and /sitemap.xml must NOT include the DRAFT article or any editorialNotes
    const pubRes1 = await fetch(`${baseUrl}/api/public/editorial`);
    assert.equal(pubRes1.status, 200);
    const pubText1 = await pubRes1.text();
    assert.equal(
      pubText1.includes('unreleased-security-architecture-draft-report'),
      false,
      'Public editorial endpoint must never return DRAFT articles'
    );
    assert.equal(
      pubText1.includes('CONFIDENTIAL_EMBARGO_NOTE_DO_NOT_PUBLISH_YET'),
      false,
      'Public editorial endpoint must never leak editorialNotes'
    );
    const pubData1 = JSON.parse(pubText1) as {
      siteSettings: { updatedBy: string };
      articles: Article[];
      categories: unknown[];
      authors: unknown[];
    };
    assert.equal(pubData1.siteSettings.updatedBy, '');
    assert.equal(
      pubData1.articles.every((a) => a.status === 'PUBLISHED' && a.editorialNotes === ''),
      true
    );

    const sitemapRes1 = await fetch(`${baseUrl}/sitemap.xml`);
    const sitemapXml1 = await sitemapRes1.text();
    assert.equal(
      sitemapXml1.includes('unreleased-security-architecture-draft-report'),
      false,
      'Sitemap must exclude DRAFT articles'
    );

    // 4. Admin ledger state DOES include the DRAFT article and its confidential editorialNotes
    const adminLedgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    assert.equal(adminLedgerRes.status, 200);
    const adminLedger = (await adminLedgerRes.json()) as {
      articles: Article[];
      auditLogs: { action: string; targetId: string }[];
    };
    const foundDraftInAdmin = adminLedger.articles.find((a) => a.id === 'art-optionb-draft-1');
    assert.ok(foundDraftInAdmin, 'Admin ledger must include DRAFT articles');
    assert.equal(
      foundDraftInAdmin.editorialNotes,
      'CONFIDENTIAL_EMBARGO_NOTE_DO_NOT_PUBLISH_YET'
    );

    // 5. Admin publishes the article; verify it now appears on GET /api/public/editorial with editorialNotes stripped
    const publishRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        article: {
          ...createdDraftData.article,
          status: 'PUBLISHED',
        },
      }),
    });
    assert.equal(publishRes.status, 200);

    const pubRes2 = await fetch(`${baseUrl}/api/public/editorial`);
    const pubData2 = (await pubRes2.json()) as { articles: Article[] };
    const foundPublished = pubData2.articles.find((a) => a.id === 'art-optionb-draft-1');
    assert.ok(foundPublished, 'Published article must appear in GET /api/public/editorial');
    assert.equal(
      foundPublished.editorialNotes,
      '',
      'Published article in public endpoint must have editorialNotes stripped'
    );

    // 6. Admin saves category, author, and audit log, then deletes the test article
    const saveCatRes = await fetch(`${baseUrl}/api/admin/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        category: {
          id: 'cat-cybersecurity',
          name: 'Cybersecurity',
          slug: 'cybersecurity',
          description: 'Practical guides on consumer device security and privacy hygiene.',
          leadKicker: 'Security Desk',
          displayOrder: 6,
        },
      }),
    });
    assert.equal(saveCatRes.status, 200);

    const saveAuthorRes = await fetch(`${baseUrl}/api/admin/authors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        author: {
          id: 'author-devon-brooks',
          name: 'Devon Brooks',
          slug: 'devon-brooks',
          roleTitle: 'Systems & Privacy Editor',
          bio: 'Covers residential network security, browser isolation, and consumer privacy regulations.',
          beats: ['Security', 'Privacy'],
          isDemoProfile: false,
        },
      }),
    });
    assert.equal(saveAuthorRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/admin/articles/art-optionb-draft-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    assert.equal(delRes.status, 200);

    const pubRes3 = await fetch(`${baseUrl}/api/public/editorial`);
    const pubData3 = (await pubRes3.json()) as {
      articles: Article[];
      categories: { slug: string }[];
      authors: { slug: string }[];
    };
    assert.equal(
      pubData3.articles.some((a) => a.id === 'art-optionb-draft-1'),
      false,
      'Deleted article must no longer appear in GET /api/public/editorial'
    );
    assert.equal(
      pubData3.categories.some((c) => c.slug === 'cybersecurity'),
      true,
      'Saved category must appear in GET /api/public/editorial'
    );
    assert.equal(
      pubData3.authors.some((au) => au.slug === 'devon-brooks'),
      true,
      'Saved author must appear in GET /api/public/editorial'
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Participant-Lock Security (Test 19): Server-signed HttpOnly cookie resists localStorage rotation & signature tampering, blocks parallel double-rewards, releases expired/failed locks, and permits unrelated opportunities', async () => {
  let syntheticNowMs = 1_820_000_000_000;
  const storePath = createTempStoreFilePath('optionb-participant-lock');
  const hmacSecret = 'hmac-secret-participant-lock-verification-key-2026';
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: hmacSecret,
    seedActiveTestCatalog: true,
  });

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    rateLimitHmacSecret: hmacSecret,
    trustProxyHops: 0,
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Obtain a server-issued signed HttpOnly participant cookie via GET /api/opportunities
    const initRes = await fetch(`${baseUrl}/api/opportunities`);
    assert.equal(initRes.status, 200);
    const setCookieHeader = initRes.headers.get('set-cookie') || '';
    assert.equal(
      setCookieHeader.includes('ls360_pid='),
      true,
      'Server must issue signed ls360_pid cookie'
    );
    assert.equal(
      setCookieHeader.includes('HttpOnly'),
      true,
      'Participant cookie must be HttpOnly'
    );
    assert.equal(
      setCookieHeader.includes('SameSite=Lax'),
      true,
      'Participant cookie must set SameSite=Lax'
    );
    const cookiePair = setCookieHeader.split(';')[0]!; // e.g., "ls360_pid=pid-...%2E<sig>"

    // 2. Tampering with the cookie signature must be detected and rejected with HTTP 403 INVALID_PARTICIPANT_COOKIE
    const tamperedCookiePair = `${cookiePair.slice(0, -6)}ffffff`;
    const tamperedStartRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: tamperedCookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'forged-localstorage-key-1',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(tamperedStartRes.status, 403);
    const tamperedBody = (await tamperedStartRes.json()) as {
      eligible: boolean;
      code: string;
    };
    assert.equal(tamperedBody.eligible, false);
    assert.equal(tamperedBody.code, 'INVALID_PARTICIPANT_COOKIE');

    // 3. Fire TWO parallel POST /api/tasks/start requests for the same participant cookie and opportunity (`opp-2026-security-checklist`, `perUserLimit: 1`),
    // even while rotating `participantSessionKey` in the JSON body (simulating localStorage rotation).
    const [parallelStart1, parallelStart2] = await Promise.all([
      fetch(`${baseUrl}/api/tasks/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({
          opportunityId: 'opp-2026-security-checklist',
          participantSessionKey: 'rotated-localstorage-key-AAA',
          trafficSource: 'DIRECT',
        }),
      }),
      fetch(`${baseUrl}/api/tasks/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({
          opportunityId: 'opp-2026-security-checklist',
          participantSessionKey: 'rotated-localstorage-key-BBB',
          trafficSource: 'DIRECT',
        }),
      }),
    ]);

    const startStatuses = [parallelStart1.status, parallelStart2.status].sort();
    assert.deepEqual(
      startStatuses,
      [200, 403],
      'Exactly one parallel task start for the same participant and opportunity (perUserLimit=1) may succeed; the second must be blocked (403)'
    );

    const startJson1 = (await parallelStart1.json()) as {
      eligible: boolean;
      session?: TaskSession;
      code?: string;
    };
    const startJson2 = (await parallelStart2.json()) as {
      eligible: boolean;
      session?: TaskSession;
      code?: string;
    };
    const activeSession1 = (startJson1.eligible ? startJson1.session : startJson2.session)!;
    assert.ok(activeSession1);

    // 4. Verify that a FAILED verification releases the lock so the legitimate participant is not permanently blocked
    syntheticNowMs += 18_000;
    const failedVerifyRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        sessionId: activeSession1.sessionId,
        submittedAnswer: 'wrong-answer-99%',
      }),
    });
    assert.equal(failedVerifyRes.status, 200);
    const failedVerifyBody = (await failedVerifyRes.json()) as {
      verified: boolean;
      status: string;
    };
    assert.equal(failedVerifyBody.verified, false);
    assert.equal(failedVerifyBody.status, 'FAILED');

    // Because activeSession1 failed, the participant can start a new session (`activeSession2`)
    const retryAfterFailRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-security-checklist',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(
      retryAfterFailRes.status,
      200,
      'Failed session must release the active reservation so the participant can retry'
    );
    const { session: activeSession2 } = (await retryAfterFailRes.json()) as {
      session: TaskSession;
    };

    // 5. Verify that an abandoned session that exceeds its 30-minute expiry releases the lock upon expiry
    // While activeSession2 is still within 30 minutes, starting another session is blocked:
    const blockedWhileActiveRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-security-checklist',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(blockedWhileActiveRes.status, 403);

    // Advance synthetic clock by 31 minutes past activeSession2 expiry
    syntheticNowMs += 31 * 60 * 1000;

    const retryAfterExpiryRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-security-checklist',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(
      retryAfterExpiryRes.status,
      200,
      'Expired session reservation must automatically release so participant is not permanently locked out'
    );
    const { session: activeSession3 } = (await retryAfterExpiryRes.json()) as {
      session: TaskSession;
    };
    assert.notEqual(activeSession3.sessionId, activeSession2.sessionId);

    // 6. Advance 18s and fire parallel verification requests on activeSession3
    syntheticNowMs += 18_000;
    const [verifyA, verifyB] = await Promise.all([
      fetch(`${baseUrl}/api/tasks/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({
          sessionId: activeSession3.sessionId,
          submittedAnswer: 'SAFE-2026',
        }),
      }).then(async (r) => (await r.json()) as { verified: boolean; secretCompletionToken?: string }),
      fetch(`${baseUrl}/api/tasks/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({
          sessionId: activeSession3.sessionId,
          submittedAnswer: 'SAFE-2026',
        }),
      }).then(async (r) => (await r.json()) as { verified: boolean; secretCompletionToken?: string }),
    ]);

    const verifiedList = [verifyA, verifyB].filter((v) => v.verified === true);
    assert.equal(verifiedList.length, 1, 'Only one parallel verification may succeed');

    // 7. After VERIFIED completion, attempting to start the same opportunity (`perUserLimit: 1`) again (even with a rotated localStorage key in body) is blocked!
    const repeatStartAfterVerifiedRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-security-checklist',
        participantSessionKey: 'brand-new-rotated-localstorage-key-99999',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(
      repeatStartAfterVerifiedRes.status,
      403,
      'Rotating localStorage participantSessionKey must NOT bypass the server-enforced per-opportunity completion limit'
    );
    const repeatStartBody = (await repeatStartAfterVerifiedRes.json()) as {
      eligible: boolean;
      code: string;
    };
    assert.equal(repeatStartBody.eligible, false);
    assert.equal(repeatStartBody.code, 'USER_LIMIT_REACHED');

    // 8. Confirm the same participant CAN still start and complete a DIFFERENT eligible opportunity (`opp-2026-digital-budget-study`)
    const diffOppStartRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(
      diffOppStartRes.status,
      200,
      'Participant lock for Opportunity A must not block the same participant from starting Opportunity B'
    );
    const { session: diffOppSession } = (await diffOppStartRes.json()) as {
      session: TaskSession;
    };

    syntheticNowMs += 18_000;
    const diffOppVerifyRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({
        sessionId: diffOppSession.sessionId,
        submittedAnswer: '42%',
      }),
    });
    assert.equal(diffOppVerifyRes.status, 200);
    const diffOppVerifyBody = (await diffOppVerifyRes.json()) as {
      verified: boolean;
      secretCompletionToken?: string;
    };
    assert.equal(
      diffOppVerifyBody.verified,
      true,
      'Participant must be able to verify and complete a different eligible opportunity'
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

// ============================================================================
// PHASE 4 TESTS: AUD-08, AUD-10, AUD-11 & CONSISTENCY CHECKS A–D
// ============================================================================

test('Phase 4 (Test 20 — AUD-08): Correct HTTP status codes (200, 404, 503) for published, nonexistent, DRAFT, SCHEDULED, ARCHIVED article and sponsored-offer routes without leaking unpublished content', async () => {
  const syntheticNowMs = 1_830_000_000_000;
  const storePath = createTempStoreFilePath('phase4-aud08-routes');
  const hmacSecret = 'hmac-secret-phase4-aud08-verification-key';
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: hmacSecret,
    seedActiveTestCatalog: true,
  });

  const adminTokenVerifier = async (token: string): Promise<DecodedIdToken> => {
    if (token === 'VALID_ADMIN_TOKEN') {
      return {
        uid: 'admin-uid-adshrtpro',
        email: 'adshrtpro@gmail.com',
        email_verified: true,
      } as unknown as DecodedIdToken;
    }
    throw new Error('Unauthorized');
  };

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    rateLimitHmacSecret: hmacSecret,
    trustProxyHops: 0,
    verifyIdToken: adminTokenVerifier,
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Seed a SCHEDULED article and an ARCHIVED article via admin API so all 4 publication statuses exist
    for (const statusItem of [
      {
        id: 'art-phase4-scheduled',
        slug: 'phase4-scheduled-embargo-briefing',
        status: 'SCHEDULED',
        editorialNotes: 'SECRET_SCHEDULED_EDITORIAL_NOTE_9001',
        body: '<p>UNRELEASED_SCHEDULED_BODY_MARKER_9001</p>',
      },
      {
        id: 'art-phase4-archived',
        slug: 'phase4-archived-legacy-guide',
        status: 'ARCHIVED',
        editorialNotes: 'SECRET_ARCHIVED_EDITORIAL_NOTE_9002',
        body: '<p>UNRELEASED_ARCHIVED_BODY_MARKER_9002</p>',
      },
    ] as const) {
      const saveRes = await fetch(`${baseUrl}/api/admin/articles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer VALID_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          article: {
            id: statusItem.id,
            title: `Phase 4 ${statusItem.status} Test Article`,
            slug: statusItem.slug,
            excerpt: 'Test article excerpt for AUD-08 route status code verification.',
            body: statusItem.body,
            featuredImage: 'preset:tech-architecture',
            imageAlt: 'Diagram for status verification',
            categorySlug: 'technology',
            tags: ['Security'],
            authorSlug: 'clara-vance',
            status: statusItem.status,
            isFeatured: false,
            isDemoContent: false,
            editorialNotes: statusItem.editorialNotes,
          },
        }),
      });
      assert.equal(saveRes.status, 200);
    }

    // 2. Existing PUBLISHED article URL (/article/:slug and /api/public/articles/:slug) -> HTTP 200
    const pubHtmlRes = await fetch(
      `${baseUrl}/article/segment-home-network-work-smart-appliances`
    );
    assert.equal(pubHtmlRes.status, 200, 'Published article HTML route must return HTTP 200');
    const pubHtmlText = await pubHtmlRes.text();
    assert.equal(
      pubHtmlText.includes('<div id="root">'),
      true,
      'Published article HTML route must serve the React SPA shell'
    );

    const pubApiRes = await fetch(
      `${baseUrl}/api/public/articles/segment-home-network-work-smart-appliances`
    );
    assert.equal(pubApiRes.status, 200, 'Published article API lookup must return HTTP 200');
    const pubApiData = (await pubApiRes.json()) as { article: Article };
    assert.equal(pubApiData.article.slug, 'segment-home-network-work-smart-appliances');
    assert.equal(pubApiData.article.editorialNotes, '', 'editorialNotes must be stripped');

    // 3. Nonexistent, DRAFT, SCHEDULED, and ARCHIVED article URLs -> genuine HTTP 404 on both HTML and API routes
    const nonPubSlugs = [
      'nonexistent-article-slug-404-check',
      'encrypted-backup-blueprint-independent-creators-draft', // Seed DRAFT
      'phase4-scheduled-embargo-briefing', // SCHEDULED
      'phase4-archived-legacy-guide', // ARCHIVED
    ];

    for (const slug of nonPubSlugs) {
      const htmlRes = await fetch(`${baseUrl}/article/${slug}`);
      assert.equal(
        htmlRes.status,
        404,
        `GET /article/${slug} must return genuine HTTP 404 status`
      );
      assert.equal(
        htmlRes.headers.get('x-robots-tag'),
        'noindex, nofollow',
        `GET /article/${slug} 404 response must set X-Robots-Tag: noindex, nofollow`
      );
      const htmlBody = await htmlRes.text();
      assert.equal(
        htmlBody.includes('<div id="root">'),
        true,
        `GET /article/${slug} 404 response must still serve the SPA shell to render the not-found view`
      );
      assert.equal(htmlBody.includes('SECRET_SCHEDULED_EDITORIAL_NOTE_9001'), false);
      assert.equal(htmlBody.includes('SECRET_ARCHIVED_EDITORIAL_NOTE_9002'), false);
      assert.equal(htmlBody.includes('UNRELEASED_SCHEDULED_BODY_MARKER_9001'), false);
      assert.equal(htmlBody.includes('UNRELEASED_ARCHIVED_BODY_MARKER_9002'), false);

      const apiRes = await fetch(`${baseUrl}/api/public/articles/${slug}`);
      assert.equal(
        apiRes.status,
        404,
        `GET /api/public/articles/${slug} must return HTTP 404`
      );
      const apiText = await apiRes.text();
      assert.equal(apiText.includes('SECRET_SCHEDULED_EDITORIAL_NOTE_9001'), false);
      assert.equal(apiText.includes('SECRET_ARCHIVED_EDITORIAL_NOTE_9002'), false);
      assert.equal(apiText.includes('UNRELEASED_SCHEDULED_BODY_MARKER_9001'), false);
      assert.equal(apiText.includes('UNRELEASED_ARCHIVED_BODY_MARKER_9002'), false);
    }

    // 4. Sponsored static routes (/sponsored and /sponsored/how-it-works) and approved opportunity detail route -> HTTP 200
    const spIndexRes = await fetch(`${baseUrl}/sponsored`);
    assert.equal(spIndexRes.status, 200);
    const spHowRes = await fetch(`${baseUrl}/sponsored/how-it-works`);
    assert.equal(spHowRes.status, 200);
    const spApprovedRes = await fetch(
      `${baseUrl}/sponsored/household-cloud-spending-brief-2026`
    );
    assert.equal(spApprovedRes.status, 200);

    // 5. Nonexistent and disabled/unapproved sponsored opportunity detail URLs -> genuine HTTP 404 on both HTML and API routes
    for (const badOppSlug of [
      'nonexistent-sponsored-opportunity-404',
      'unapproved-external-ad-link-example', // Seed DISABLED opportunity
    ]) {
      const spHtml404 = await fetch(`${baseUrl}/sponsored/${badOppSlug}`);
      assert.equal(
        spHtml404.status,
        404,
        `GET /sponsored/${badOppSlug} must return genuine HTTP 404`
      );
      assert.equal(spHtml404.headers.get('x-robots-tag'), 'noindex, nofollow');

      const spApi404 = await fetch(`${baseUrl}/api/opportunities/${badOppSlug}`);
      assert.equal(
        spApi404.status,
        404,
        `GET /api/opportunities/${badOppSlug} must return HTTP 404`
      );
    }
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }

  // 6. Explicit database unavailability behavior: when the default Firestore store is unreachable and no cached durable snapshot exists,
  // routes return HTTP 503 DURABLE_STORAGE_UNAVAILABLE rather than a false 404 or silent seed fallback.
  const appUnavail = createExpressApp({
    rateLimitHmacSecret: hmacSecret,
    trustProxyHops: 0,
  });
  const srvUnavail = appUnavail.listen(0);
  const urlUnavail = `http://127.0.0.1:${(srvUnavail.address() as AddressInfo).port}`;

  try {
    const artHtml503 = await fetch(
      `${urlUnavail}/article/segment-home-network-work-smart-appliances`
    );
    assert.equal(
      artHtml503.status,
      503,
      'Unreachable durable store without cached durable snapshot must return HTTP 503, not a false 404 or silent seed 200'
    );
    assert.equal(artHtml503.headers.get('x-error-code'), 'DURABLE_STORAGE_UNAVAILABLE');

    const artApi503 = await fetch(
      `${urlUnavail}/api/public/articles/segment-home-network-work-smart-appliances`
    );
    assert.equal(artApi503.status, 503);

    const spHtml503 = await fetch(
      `${urlUnavail}/sponsored/household-cloud-spending-brief-2026`
    );
    assert.equal(spHtml503.status, 503);
    assert.equal(spHtml503.headers.get('x-error-code'), 'DURABLE_STORAGE_UNAVAILABLE');
  } finally {
    srvUnavail.close();
  }
});

test('Phase 4 (Test 21 — AUD-10): Dynamic /sitemap.xml reflects newly published articles, slug updates, status changes, deletions, XML escaping, and fails closed with 503 when durable store has no cached snapshot', async () => {
  const syntheticNowMs = 1_840_000_000_000;
  const storePath = createTempStoreFilePath('phase4-aud10-sitemap');
  const hmacSecret = 'hmac-secret-phase4-aud10-sitemap-key';
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: hmacSecret,
  });

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    rateLimitHmacSecret: hmacSecret,
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Unit-test XML escaping and deduplication in buildSitemapXml
    assert.equal(escapeXml('https://livestyle360.com/a?x=1&y=<2>"\''), 'https://livestyle360.com/a?x=1&amp;y=&lt;2&gt;&quot;&apos;');
    const unitXml = buildSitemapXml(
      [
        { slug: 'valid-published-slug', status: 'PUBLISHED', updatedAt: '2026-10-29T12:00:00.000Z' },
        { slug: 'valid-published-slug', status: 'PUBLISHED', updatedAt: '2026-10-29T12:00:00.000Z' }, // duplicate
        { slug: 'draft-excluded-slug', status: 'DRAFT', updatedAt: '2026-10-29T12:00:00.000Z' },
        { slug: 'scheduled-excluded-slug', status: 'SCHEDULED', updatedAt: '2026-10-29T12:00:00.000Z' },
        { slug: 'archived-excluded-slug', status: 'ARCHIVED', updatedAt: '2026-10-29T12:00:00.000Z' },
      ],
      [{ slug: 'custom-category-slug', updatedAt: '2026-10-29T12:00:00.000Z' }],
      [{ slug: 'custom-author-slug', updatedAt: '2026-10-29T12:00:00.000Z' }]
    );
    assert.equal(
      unitXml.split('<loc>https://livestyle360.com/article/valid-published-slug</loc>').length - 1,
      1,
      'Duplicate canonical article URLs must be deduplicated in sitemap.xml'
    );
    assert.equal(unitXml.includes('draft-excluded-slug'), false);
    assert.equal(unitXml.includes('scheduled-excluded-slug'), false);
    assert.equal(unitXml.includes('archived-excluded-slug'), false);
    assert.equal(unitXml.includes('<loc>https://livestyle360.com/category/custom-category-slug</loc>'), true);
    assert.equal(unitXml.includes('<loc>https://livestyle360.com/authors/custom-author-slug</loc>'), true);
    assert.equal(unitXml.includes('/admin'), false);
    assert.equal(unitXml.includes('/task/'), false);
    assert.equal(unitXml.includes('/receipt'), false);

    // 2. Initial GET /sitemap.xml populates cache (MISS -> HIT)
    const smInitialMiss = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(smInitialMiss.status, 200);
    assert.equal(smInitialMiss.headers.get('x-sitemap-cache'), 'MISS');

    const smInitialHit = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(smInitialHit.status, 200);
    assert.equal(smInitialHit.headers.get('x-sitemap-cache'), 'HIT');

    // 3. Publish a new article via POST /api/admin/articles -> cache invalidates immediately and new slug appears in /sitemap.xml
    const createPubRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        article: {
          id: 'art-sitemap-dynamic-1',
          title: 'Dynamic Sitemap Verification Report',
          slug: 'dynamic-sitemap-verification-report-v1',
          excerpt: 'Verifies that newly published articles appear immediately in /sitemap.xml.',
          body: '<p>Full verification body content for dynamic sitemap test.</p>',
          featuredImage: 'preset:tech-architecture',
          imageAlt: 'Sitemap architecture diagram',
          categorySlug: 'technology',
          tags: ['SEO'],
          authorSlug: 'clara-vance',
          status: 'PUBLISHED',
          isFeatured: false,
          isDemoContent: false,
          editorialNotes: '',
        },
      }),
    });
    assert.equal(createPubRes.status, 200);

    const smAfterCreate = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(smAfterCreate.headers.get('x-sitemap-cache'), 'MISS');
    const xmlAfterCreate = await smAfterCreate.text();
    assert.equal(
      xmlAfterCreate.includes(
        '<loc>https://livestyle360.com/article/dynamic-sitemap-verification-report-v1</loc>'
      ),
      true,
      'Newly published article must appear immediately in /sitemap.xml'
    );

    // 4. Update the article's slug -> old slug disappears and new slug appears in /sitemap.xml
    const updateSlugRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        article: {
          id: 'art-sitemap-dynamic-1',
          title: 'Dynamic Sitemap Verification Report Updated',
          slug: 'dynamic-sitemap-verification-report-v2',
          excerpt: 'Verifies that updated article slugs replace the old slug in /sitemap.xml.',
          body: '<p>Full verification body content for dynamic sitemap test.</p>',
          featuredImage: 'preset:tech-architecture',
          imageAlt: 'Sitemap architecture diagram',
          categorySlug: 'technology',
          tags: ['SEO'],
          authorSlug: 'clara-vance',
          status: 'PUBLISHED',
          isFeatured: false,
          isDemoContent: false,
          editorialNotes: '',
        },
      }),
    });
    assert.equal(updateSlugRes.status, 200);

    const xmlAfterSlugUpdate = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.equal(
      xmlAfterSlugUpdate.includes('dynamic-sitemap-verification-report-v1'),
      false,
      'Old slug must be removed from /sitemap.xml after slug update'
    );
    assert.equal(
      xmlAfterSlugUpdate.includes(
        '<loc>https://livestyle360.com/article/dynamic-sitemap-verification-report-v2</loc>'
      ),
      true,
      'Updated slug must appear in /sitemap.xml'
    );

    // 5. Change status to ARCHIVED -> disappears from /sitemap.xml
    const archiveRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        article: {
          id: 'art-sitemap-dynamic-1',
          title: 'Dynamic Sitemap Verification Report Updated',
          slug: 'dynamic-sitemap-verification-report-v2',
          excerpt: 'Verifies that archived articles disappear from /sitemap.xml.',
          body: '<p>Full verification body content for dynamic sitemap test.</p>',
          featuredImage: 'preset:tech-architecture',
          imageAlt: 'Sitemap architecture diagram',
          categorySlug: 'technology',
          tags: ['SEO'],
          authorSlug: 'clara-vance',
          status: 'ARCHIVED',
          isFeatured: false,
          isDemoContent: false,
          editorialNotes: '',
        },
      }),
    });
    assert.equal(archiveRes.status, 200);

    const xmlAfterArchive = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.equal(
      xmlAfterArchive.includes('dynamic-sitemap-verification-report-v2'),
      false,
      'ARCHIVED article must be excluded from /sitemap.xml'
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }

  // 6. Verify /sitemap.xml returns HTTP 503 when durable store fails and no cached durable snapshot exists
  const appUnavail = createExpressApp({
    rateLimitHmacSecret: hmacSecret,
    trustProxyHops: 0,
  });
  const srvUnavail = appUnavail.listen(0);
  const urlUnavail = `http://127.0.0.1:${(srvUnavail.address() as AddressInfo).port}`;

  try {
    const sm503 = await fetch(`${urlUnavail}/sitemap.xml`);
    assert.equal(
      sm503.status,
      503,
      'GET /sitemap.xml must return HTTP 503 when durable store fails and no cached snapshot exists'
    );
    assert.equal(sm503.headers.get('retry-after'), '120');
  } finally {
    srvUnavail.close();
  }
});

test('Phase 4 (Test 22 — Consistency Checks A & C): Cryptographic subkey separation for rate limits vs. participant cookies/locks, and server-persisted CMS media asset validation', async () => {
  const masterSecret = 'master-hmac-secret-for-subkey-derivation-check-2026';

  // 1. Consistency Check A: Subkeys derived from RATE_LIMIT_HMAC_SECRET must be cryptographically distinct
  const rlKey = deriveRateLimitSubkey(masterSecret);
  const cookieKey = deriveParticipantCookieSubkey(masterSecret);
  const lockKey = deriveParticipantLockSubkey(masterSecret);

  assert.equal(rlKey.length, 64);
  assert.equal(cookieKey.length, 64);
  assert.equal(lockKey.length, 64);
  assert.notEqual(rlKey, masterSecret);
  assert.notEqual(cookieKey, masterSecret);
  assert.notEqual(lockKey, masterSecret);
  assert.notEqual(
    rlKey,
    cookieKey,
    'Rate-limit bucket subkey and participant-cookie signing subkey must be distinct'
  );
  assert.notEqual(
    cookieKey,
    lockKey,
    'Participant-cookie signing subkey and participant-lock subkey must be distinct'
  );
  assert.notEqual(
    rlKey,
    lockKey,
    'Rate-limit bucket subkey and participant-lock subkey must be distinct'
  );

  // A cookie forged directly with raw masterSecret or with rateLimitSubkey must be rejected by verifySignedParticipantCookieValue
  const participantId = 'pid-a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const forgedWithMaster = `${participantId}.${hmacSha256Hex(masterSecret, `pid-cookie:${participantId}`)}`;
  const forgedWithRlSubkey = `${participantId}.${hmacSha256Hex(rlKey, `pid-cookie:${participantId}`)}`;
  assert.equal(verifySignedParticipantCookieValue(forgedWithMaster, masterSecret), null);
  assert.equal(verifySignedParticipantCookieValue(forgedWithRlSubkey, masterSecret), null);

  const validSigned = createSignedParticipantCookieValue(participantId, masterSecret);
  assert.equal(verifySignedParticipantCookieValue(validSigned, masterSecret), participantId);

  // 2. Consistency Check C: Verify zero firebase/storage usage and test POST /api/admin/media persistence & validation
  const rootDir = process.cwd();
  const pkgJson = fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8');
  assert.equal(pkgJson.includes('firebase/storage'), false);

  const invalidMediaNoAlt = validateMediaAssetInput(
    {
      title: 'Valid Media Title',
      altText: 'tiny', // < 5 chars
      svgPreset: 'preset:tech-architecture',
      categorySlug: 'technology',
    },
    'adshrtpro@gmail.com',
    '2026-10-29T00:00:00.000Z'
  );
  assert.equal(invalidMediaNoAlt.valid, false);

  const invalidMediaBadPreset = validateMediaAssetInput(
    {
      title: 'Valid Media Title',
      altText: 'Descriptive alt text for illustration',
      svgPreset: 'https://evil.example/payload.svg',
      categorySlug: 'technology',
    },
    'adshrtpro@gmail.com',
    '2026-10-29T00:00:00.000Z'
  );
  assert.equal(invalidMediaBadPreset.valid, false);

  const storePath = createTempStoreFilePath('phase4-media-assets');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: masterSecret,
  });
  const app = createExpressApp({
    durableStore,
    rateLimitHmacSecret: masterSecret,
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const unauthMedia = await fetch(`${baseUrl}/api/admin/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Test SVG Diagram',
        altText: 'Accessible diagram showing network layout',
        svgPreset: 'preset:tech-architecture',
      }),
    });
    assert.equal(unauthMedia.status, 401);

    const validMediaRes = await fetch(`${baseUrl}/api/admin/media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        asset: {
          id: 'media-phase4-custom-1',
          title: 'Zero-Trust VLAN Topology Illustration',
          altText: 'Vector diagram showing isolated guest, IoT, and workstation VLAN segments',
          categorySlug: 'technology',
          svgPreset: 'preset:tech-architecture',
          sizeBytes: 4800,
        },
      }),
    });
    assert.equal(validMediaRes.status, 200);
    const savedMediaBody = (await validMediaRes.json()) as {
      ok: boolean;
      asset: MediaAssetItem;
    };
    assert.equal(savedMediaBody.ok, true);
    assert.equal(savedMediaBody.asset.id, 'media-phase4-custom-1');

    const ledgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { Authorization: 'Bearer VALID_ADMIN_TOKEN' },
    });
    const ledger = (await ledgerRes.json()) as { mediaAssets: MediaAssetItem[] };
    assert.equal(
      ledger.mediaAssets.some((m) => m.id === 'media-phase4-custom-1'),
      true,
      'Saved CMS media asset must persist in durable store and appear in admin ledger state'
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 4 (Test 23 — AUD-11): Production build artifacts, client bundle secret scan, fail-closed startup when secret is missing, and compiled production server startup without tsx', async () => {
  const rootDir = process.cwd();
  const distIndexPath = path.join(rootDir, 'dist', 'index.html');
  const distServerPath = path.join(rootDir, 'dist-server', 'server.mjs');

  assert.equal(
    fs.existsSync(distIndexPath),
    true,
    'Built frontend entry dist/index.html must exist after npm run build'
  );
  assert.equal(
    fs.existsSync(distServerPath),
    true,
    'Compiled production server bundle dist-server/server.mjs must exist after npm run build'
  );

  // 1. Scan all files in dist/ to verify zero secrets or private verification answers are embedded in browser assets
  const distFiles: string[] = [];
  const walkDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(full);
      } else {
        distFiles.push(full);
      }
    }
  };
  walkDir(path.join(rootDir, 'dist'));
  assert.equal(distFiles.length >= 2, true);

  for (const file of distFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      content.includes('SAFE-2026'),
      false,
      `Private verification secret SAFE-2026 must never appear in built frontend asset ${file}`
    );
    assert.equal(
      content.includes('RATE_LIMIT_HMAC_SECRET'),
      false,
      `Server env var RATE_LIMIT_HMAC_SECRET must never appear in built frontend asset ${file}`
    );
    assert.equal(
      content.includes('CONFIDENTIAL_EMBARGO'),
      false,
      `Editorial notes must never appear in built frontend asset ${file}`
    );
    if (process.env.RATE_LIMIT_HMAC_SECRET && process.env.RATE_LIMIT_HMAC_SECRET.length >= 16) {
      assert.equal(
        content.includes(process.env.RATE_LIMIT_HMAC_SECRET),
        false,
        `Actual RATE_LIMIT_HMAC_SECRET value must never appear in built frontend asset ${file}`
      );
    }
  }

  // 2. Spawn compiled production server (`node dist-server/server.mjs`) WITHOUT `RATE_LIMIT_HMAC_SECRET` -> must fail fast with exit code 1
  const failChild = spawn(process.execPath, [distServerPath], {
    cwd: rootDir,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      PORT: '0',
      RATE_LIMIT_HMAC_SECRET: '',
      TRUSTED_PROXY_HOPS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let failStderr = '';
  failChild.stderr.on('data', (chunk: Buffer) => {
    failStderr += chunk.toString('utf8');
  });

  const failExitCode = await new Promise<number | null>((resolve) => {
    failChild.on('exit', (code) => resolve(code));
  });
  assert.equal(
    failExitCode,
    1,
    'Production server must exit with code 1 when RATE_LIMIT_HMAC_SECRET is missing'
  );
  assert.match(failStderr, /\[FATAL\] Livestyle360 production startup aborted/i);

  // 3. Spawn compiled production server (`node dist-server/server.mjs`) WITH valid operational config on an ephemeral port -> must boot without tsx and serve static assets + routes
  const probeServer = createExpressApp({
    rateLimitHmacSecret: 'probe-secret-1234567890-strong-key-2026',
  }).listen(0);
  const ephemeralPort = (probeServer.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probeServer.close(() => resolve()));

  const prodChild = spawn(process.execPath, [distServerPath], {
    cwd: rootDir,
    env: {
      ...process.env,
      LIVESTYLE360_DISABLE_AUTO_LISTEN: '0',
      NODE_ENV: 'production',
      PORT: String(ephemeralPort),
      RATE_LIMIT_HMAC_SECRET: 'production-child-test-hmac-secret-2026-valid',
      TRUSTED_PROXY_HOPS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timed out waiting for compiled production server to listen'));
      }, 8_000);

      prodChild.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString('utf8').includes('Livestyle360 Production Server running')) {
          clearTimeout(timeout);
          resolve();
        }
      });

      prodChild.on('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error(`Production server exited prematurely with code ${code}`));
      });
    });

    const prodBaseUrl = `http://127.0.0.1:${ephemeralPort}`;

    // Verify /robots.txt is served by the compiled production bundle
    const robotsRes = await fetch(`${prodBaseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robotsText = await robotsRes.text();
    assert.equal(robotsText.includes('Sitemap: https://livestyle360.com/sitemap.xml'), true);

    // Verify static SPA index is served on `/`
    const homeRes = await fetch(`${prodBaseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.equal(homeHtml.includes('<div id="root">'), true);

    // Verify /api/health responds with JSON (200 if Firestore reachable, 503 DURABLE_STORAGE_UNAVAILABLE if uncredentialed container)
    const healthRes = await fetch(`${prodBaseUrl}/api/health`);
    assert.equal([200, 503].includes(healthRes.status), true);
    const healthJson = (await healthRes.json()) as {
      databaseId: string;
      operationalConfigValid: boolean;
    };
    assert.equal(
      healthJson.databaseId,
      'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69'
    );
    assert.equal(healthJson.operationalConfigValid, true);
  } finally {
    prodChild.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      prodChild.on('exit', () => resolve());
      setTimeout(resolve, 1_000);
    });
  }
});

// ============================================================================
// PHASE 5C TESTS: P5B-01 THROUGH P5B-08 & SAFEGUARDS A–F
// ============================================================================

test('Phase 5C (Test 24 — P5B-01 & Safeguards A/B): Sponsored subsystem, demo providers, and demo opportunities are disabled by default and blocked from public eligibility', async () => {
  // 1. Verify INITIAL_SITE_SETTINGS, INITIAL_PROVIDERS, and INITIAL_OPPORTUNITIES are disabled by default
  assert.equal(
    INITIAL_SITE_SETTINGS.sponsoredSubsystemEnabled,
    false,
    'INITIAL_SITE_SETTINGS.sponsoredSubsystemEnabled must be false by default (P5B-01)'
  );
  for (const prov of INITIAL_PROVIDERS) {
    assert.equal(
      prov.status,
      'DISABLED',
      `Seeded provider ${prov.providerId} must have status DISABLED by default`
    );
    assert.equal(
      prov.incentivesPermitted,
      false,
      `Seeded provider ${prov.providerId} must have incentivesPermitted=false by default`
    );
  }
  for (const opp of INITIAL_OPPORTUNITIES) {
    assert.equal(
      opp.approvalStatus,
      'DISABLED',
      `Seeded opportunity ${opp.opportunityId} must have approvalStatus DISABLED by default`
    );
    assert.equal(
      opp.enabled,
      false,
      `Seeded opportunity ${opp.opportunityId} must have enabled=false by default`
    );
    assert.equal(
      opp.incentivesPermitted,
      false,
      `Seeded opportunity ${opp.opportunityId} must have incentivesPermitted=false by default`
    );
  }

  // 2. Verify a default FileBackedTransactionalStore (with no seedActiveTestCatalog override) blocks all public opportunities and task starts
  const storePath = createTempStoreFilePath('phase5c-default-disabled');
  const defaultStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-default-disabled-key',
  });
  const app = createExpressApp({
    durableStore: defaultStore,
    rateLimitHmacSecret: 'hmac-secret-phase5c-default-disabled-key',
    trustProxyHops: 0,
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const oppListRes = await fetch(`${baseUrl}/api/opportunities`);
    assert.equal(oppListRes.status, 200);
    const oppListData = (await oppListRes.json()) as { opportunities: SponsoredOpportunity[] };
    assert.deepEqual(
      oppListData.opportunities,
      [],
      'Default store must return zero public opportunities'
    );

    const oppDetailRes = await fetch(
      `${baseUrl}/api/opportunities/household-cloud-spending-brief-2026`
    );
    assert.equal(oppDetailRes.status, 404);

    const spHtmlRes = await fetch(
      `${baseUrl}/sponsored/household-cloud-spending-brief-2026`
    );
    assert.equal(spHtmlRes.status, 404);

    const startRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(startRes.status, 403);
    const startBody = (await startRes.json()) as { eligible: boolean; code: string };
    assert.equal(startBody.eligible, false);
    assert.equal(startBody.code, 'KILL_SWITCH_ACTIVE');
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }

  // 3. Verify that even if sponsoredSubsystemEnabled=true and provider is APPROVED, an opportunity with isDemoOpportunity=true is blocked unless allowDemoOpportunities=true
  const demoOpp: SponsoredOpportunity = {
    ...mockApprovedOpportunity,
    isDemoOpportunity: true,
  };
  assert.equal(
    isOpportunityPubliclyEligible(mockSettings, mockApprovedProvider, demoOpp, false),
    false,
    'isDemoOpportunity=true must be excluded from public eligibility when allowDemoOpportunities=false'
  );
  const demoEvalBlocked = evaluateOpportunityEligibility({
    siteSettings: mockSettings,
    provider: mockApprovedProvider,
    opportunity: demoOpp,
    trafficSource: 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
    allowDemoOpportunities: false,
  });
  assert.equal(demoEvalBlocked.eligible, false);
  assert.equal(demoEvalBlocked.code, 'DEMO_OPPORTUNITY_BLOCKED');

  const demoEvalExplicitlyAllowed = evaluateOpportunityEligibility({
    siteSettings: mockSettings,
    provider: mockApprovedProvider,
    opportunity: demoOpp,
    trafficSource: 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
    allowDemoOpportunities: true,
  });
  assert.equal(demoEvalExplicitlyAllowed.eligible, true);

  // 4. Safeguard 6: Verify ALLOW_DEMO_OPPORTUNITIES can NEVER activate demo rewards when NODE_ENV=production
  assert.equal(
    isDemoOpportunitiesAllowed(true, 'production'),
    false,
    'isDemoOpportunitiesAllowed must return false when nodeEnv is production, even with overrideFlag=true'
  );
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowDemo = process.env.ALLOW_DEMO_OPPORTUNITIES;
  try {
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(
      isDemoOpportunitiesAllowed(),
      false,
      'ALLOW_DEMO_OPPORTUNITIES=true must be ignored when NODE_ENV=production'
    );
    assert.equal(
      isDemoOpportunitiesAllowed(true),
      false,
      'overrideFlag=true must be ignored when NODE_ENV=production'
    );
    const prodDemoEval = evaluateOpportunityEligibility({
      siteSettings: mockSettings,
      provider: mockApprovedProvider,
      opportunity: demoOpp,
      trafficSource: 'DIRECT',
      activeTodayCount: 0,
      participantCompletedCount: 0,
      allowDemoOpportunities: true,
    });
    assert.equal(prodDemoEval.eligible, false);
    assert.equal(prodDemoEval.code, 'DEMO_OPPORTUNITY_BLOCKED');
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    if (prevAllowDemo === undefined) {
      delete process.env.ALLOW_DEMO_OPPORTUNITIES;
    } else {
      process.env.ALLOW_DEMO_OPPORTUNITIES = prevAllowDemo;
    }
  }
});

test('Phase 5C (Test 25 — P5B-02 & Safeguard C): Dual-header administrator authentication accepts X-Firebase-Auth behind Cloud Run proxy and falls back to Authorization Bearer', async () => {
  const storePath = createTempStoreFilePath('phase5c-dual-header-auth');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-dual-header-auth-key',
  });

  const app = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'hmac-secret-phase5c-dual-header-auth-key',
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_FIREBASE_ADMIN_ID_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      if (token === 'NON_ADMIN_FIREBASE_TOKEN') {
        return {
          uid: 'user-uid-99',
          email: 'visitor@example.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      if (token === 'UNVERIFIED_ADMIN_FIREBASE_TOKEN') {
        return {
          uid: 'admin-uid-unverified',
          email: 'adshrtpro@gmail.com',
          email_verified: false,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid or non-Firebase token');
    },
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Cloud Run proxy scenario: Authorization contains Cloud Run IAM OIDC token, X-Firebase-Auth contains Firebase Admin ID token -> HTTP 200
    const proxyRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: {
        Authorization: 'Bearer CLOUD_RUN_IAM_OIDC_PROXY_TOKEN_NOT_FIREBASE',
        'X-Firebase-Auth': 'VALID_FIREBASE_ADMIN_ID_TOKEN',
      },
    });
    assert.equal(
      proxyRes.status,
      200,
      'requireAdminAuth must prioritize X-Firebase-Auth when Authorization holds a Cloud Run IAM proxy token'
    );

    // 2. X-Firebase-Auth with optional "Bearer " prefix also works -> HTTP 200
    const prefixedCustomRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: {
        Authorization: 'Bearer CLOUD_RUN_IAM_OIDC_PROXY_TOKEN_NOT_FIREBASE',
        'X-Firebase-Auth': 'Bearer VALID_FIREBASE_ADMIN_ID_TOKEN',
      },
    });
    assert.equal(prefixedCustomRes.status, 200);

    // 3. Direct local/dev scenario: X-Firebase-Auth is absent, Authorization holds Firebase Admin ID token -> HTTP 200
    const fallbackRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: {
        Authorization: 'Bearer VALID_FIREBASE_ADMIN_ID_TOKEN',
      },
    });
    assert.equal(fallbackRes.status, 200);

    // 4. Non-admin or unverified email in X-Firebase-Auth -> HTTP 403
    for (const forbiddenToken of ['NON_ADMIN_FIREBASE_TOKEN', 'UNVERIFIED_ADMIN_FIREBASE_TOKEN']) {
      const forbiddenRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
        headers: {
          Authorization: 'Bearer CLOUD_RUN_IAM_OIDC_PROXY_TOKEN_NOT_FIREBASE',
          'X-Firebase-Auth': forbiddenToken,
        },
      });
      assert.equal(forbiddenRes.status, 403);
    }

    // 5. Invalid/expired token in X-Firebase-Auth -> HTTP 401
    const invalidRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: {
        Authorization: 'Bearer CLOUD_RUN_IAM_OIDC_PROXY_TOKEN_NOT_FIREBASE',
        'X-Firebase-Auth': 'EXPIRED_OR_INVALID_FIREBASE_TOKEN',
      },
    });
    assert.equal(invalidRes.status, 401);
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 5C (Test 26 — P5B-03, P5B-04 & Safeguard D): Server-side provider/opportunity activation validation, SERVER_CALLBACK_SIGNED lockdown, and editorial brief content safety', async () => {
  // 1. Unit-test writtenApprovalReference validator
  assert.equal(isValidProviderWrittenApproval('', false), false);
  assert.equal(isValidProviderWrittenApproval('SHORT', false), false);
  assert.equal(isValidProviderWrittenApproval('NONE — DO NOT ENABLE', false), false);
  assert.equal(isValidProviderWrittenApproval('PENDING_APPROVAL_REF', false), false);
  assert.equal(isValidProviderWrittenApproval('DEMO-APPROVAL-2026-CCR-01', false), false);
  assert.equal(isValidProviderWrittenApproval('DEMO-APPROVAL-2026-CCR-01', true), true);
  assert.equal(isValidProviderWrittenApproval('AUTH-CONTRACT-2026-PARTNER-901', false), true);

  // 2. Verify SERVER_CALLBACK_SIGNED is blocked in verifyTaskSubmission and evaluateOpportunityEligibility
  const callbackOpp: SponsoredOpportunity = {
    ...mockApprovedOpportunity,
    verificationMethod: 'SERVER_CALLBACK_SIGNED',
  };
  const callbackEligibility = evaluateOpportunityEligibility({
    siteSettings: mockSettings,
    provider: mockApprovedProvider,
    opportunity: callbackOpp,
    trafficSource: 'DIRECT',
    activeTodayCount: 0,
    participantCompletedCount: 0,
  });
  assert.equal(callbackEligibility.eligible, false);
  assert.equal(callbackEligibility.code, 'CALLBACK_WEBHOOK_NOT_IMPLEMENTED');

  const startMs = 1_700_000_000_000;
  const callbackSession: TaskSession = {
    sessionId: 'sess-callback-test',
    opportunityId: callbackOpp.opportunityId,
    opportunitySlug: callbackOpp.slug,
    opportunityTitle: callbackOpp.title,
    providerId: callbackOpp.providerId,
    participantSessionKey: 'ph-callback',
    trafficSource: 'DIRECT',
    status: 'IN_PROGRESS',
    verificationMethod: 'SERVER_CALLBACK_SIGNED',
    minimumDwellSeconds: 15,
    startedAtMs: startMs,
    expiresAtMs: startMs + 600_000,
    verifiedAt: '',
    receiptId: '',
    failureReason: '',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  };
  const callbackVerify = verifyTaskSubmission({
    session: callbackSession,
    opportunity: callbackOpp,
    expectedVerificationAnswer: 'SAFE-2026',
    nowMs: startMs + 25_000,
    submittedAnswer: 'SAFE-2026',
  });
  assert.equal(callbackVerify.verified, false);
  assert.equal(callbackVerify.nextStatus, 'UNDER_REVIEW');

  // 3. Verify editorialBriefContent in INITIAL_OPPORTUNITIES is present and contains zero verification answers
  for (const opp of INITIAL_OPPORTUNITIES) {
    if (
      opp.opportunityId === 'opp-2026-digital-budget-study' ||
      opp.opportunityId === 'opp-2026-security-checklist'
    ) {
      assert.equal(
        typeof opp.editorialBriefContent === 'string' && opp.editorialBriefContent.length > 50,
        true,
        `${opp.opportunityId} must include substantive editorialBriefContent`
      );
      assert.equal(opp.editorialBriefContent!.includes('42%'), false);
      assert.equal(opp.editorialBriefContent!.includes('SAFE-2026'), false);
      assert.equal(opp.editorialBriefContent!.includes('expectedVerificationAnswer'), false);
    }
  }

  // 4. Integration-test POST /api/admin/sync-config server-side validation rules
  const storePath = createTempStoreFilePath('phase5c-sync-config-validation');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-sync-config-validation',
  });
  const app = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'hmac-secret-phase5c-sync-config-validation',
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 4a. Reject activating a provider with a DEMO- or NONE writtenApprovalReference
    const badProvRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        providers: [
          {
            ...INITIAL_PROVIDERS[0],
            status: 'APPROVED',
            incentivesPermitted: true,
            writtenApprovalReference: 'DEMO-APPROVAL-2026-CCR-01',
          },
        ],
      }),
    });
    assert.equal(badProvRes.status, 400);
    const badProvBody = (await badProvRes.json()) as { code: string; error: string };
    assert.equal(badProvBody.code, 'INVALID_ADMIN_CONFIG_SYNC');

    // 4b. Reject activating an opportunity when its provider is still DISABLED
    const oppWithDisabledProvRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        opportunities: [
          {
            ...INITIAL_OPPORTUNITIES[0],
            approvalStatus: 'APPROVED',
            enabled: true,
            incentivesPermitted: true,
            isDemoOpportunity: false,
          },
        ],
      }),
    });
    assert.equal(oppWithDisabledProvRes.status, 400);

    // 4c. Approve a compliant non-demo provider first -> HTTP 200
    const goodProvRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        providers: [
          {
            ...INITIAL_PROVIDERS[0],
            status: 'APPROVED',
            incentivesPermitted: true,
            verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
            writtenApprovalReference: 'AUTH-CONTRACT-2026-VERIFIED-PARTNER',
          },
        ],
      }),
    });
    assert.equal(goodProvRes.status, 200);

    // 4d. Reject activating a new opportunity that has no private verification secret configured
    const oppMissingSecretRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        opportunities: [
          {
            ...INITIAL_OPPORTUNITIES[0],
            opportunityId: 'opp-brand-new-without-secret',
            slug: 'brand-new-without-secret',
            providerStatus: 'APPROVED',
            approvalStatus: 'APPROVED',
            enabled: true,
            incentivesPermitted: true,
            isDemoOpportunity: false,
          },
        ],
      }),
    });
    assert.equal(oppMissingSecretRes.status, 400);

    // 4e. Activating the opportunity WITH a valid expectedVerificationAnswer succeeds -> HTTP 200
    const goodOppRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        opportunities: [
          {
            ...INITIAL_OPPORTUNITIES[0],
            opportunityId: 'opp-brand-new-with-secret',
            slug: 'brand-new-with-secret',
            providerStatus: 'APPROVED',
            approvalStatus: 'APPROVED',
            enabled: true,
            incentivesPermitted: true,
            isDemoOpportunity: false,
            expectedVerificationAnswer: 'VERIFIED-ANSWER-2026',
          },
        ],
      }),
    });
    assert.equal(goodOppRes.status, 200);
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 5C (Test 27 — P5B-05 & Safeguards A/E): Two-stage reconciliation state machine blocks direct PENDING_PAYMENT/UNDER_REVIEW/REJECTED/EXPIRED -> PAID transitions and blocks demo receipts from APPROVED/PAID', () => {
  const baseReceipt: CompletionReceipt = {
    receiptId: 'rcpt-p5c-state-machine',
    publicLookupCode: 'LS360-AAAA-BBBB',
    tokenHash: 'b'.repeat(64),
    tokenLastFour: '1234',
    sessionId: 'sess-p5c-1',
    opportunityId: 'opp-2026-digital-budget-study',
    opportunityTitle: '2026 Household Subscription & Cloud Storage Literacy Brief',
    providerId: 'prov-civic-research',
    rewardAmount: 1.5,
    rewardCurrency: 'USD',
    status: 'PENDING_PAYMENT',
    isDemoReceipt: false,
    externalPaymentReference: '',
    reconciledBy: '',
    reconciledAt: '',
    rejectionReason: '',
    adminAuditNote: '',
    expiresAt: '2026-11-28T00:00:00.000Z',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  };

  // 1. Demo receipts (isDemoReceipt: true) can NEVER be transitioned to APPROVED or PAID
  const demoReceipt: CompletionReceipt = { ...baseReceipt, isDemoReceipt: true };
  assert.equal(
    validateReconciliationTransition({
      currentReceipt: demoReceipt,
      targetStatus: 'APPROVED',
      externalPaymentReference: '',
      rejectionReason: '',
      adminAuditNote: 'Attempting to approve demo receipt',
      adminConfirmedExternalPayment: false,
    }).valid,
    false,
    'Demo receipt must never transition to APPROVED'
  );
  assert.equal(
    validateReconciliationTransition({
      currentReceipt: demoReceipt,
      targetStatus: 'PAID',
      externalPaymentReference: 'EXT-DEMO-1',
      rejectionReason: '',
      adminAuditNote: 'Attempting to pay demo receipt',
      adminConfirmedExternalPayment: true,
    }).valid,
    false,
    'Demo receipt must never transition to PAID'
  );
  assert.equal(
    validateReconciliationTransition({
      currentReceipt: demoReceipt,
      targetStatus: 'REJECTED',
      externalPaymentReference: '',
      rejectionReason: 'Demo receipt closed without payout.',
      adminAuditNote: 'Closing demo receipt as REJECTED.',
      adminConfirmedExternalPayment: false,
    }).valid,
    true,
    'Demo receipt may transition to REJECTED'
  );

  // 2. Forbidden transitions to PAID from PENDING_PAYMENT, UNDER_REVIEW, REJECTED, EXPIRED
  for (const invalidSourceStatus of [
    'PENDING_PAYMENT',
    'UNDER_REVIEW',
    'REJECTED',
    'EXPIRED',
  ] as const) {
    const res = validateReconciliationTransition({
      currentReceipt: { ...baseReceipt, status: invalidSourceStatus },
      targetStatus: 'PAID',
      externalPaymentReference: 'EXT-SETTLE-900',
      rejectionReason: '',
      adminAuditNote: 'Attempted invalid transition to PAID',
      adminConfirmedExternalPayment: true,
    });
    assert.equal(
      res.valid,
      false,
      `Transition ${invalidSourceStatus} -> PAID must be rejected by the state machine`
    );
  }

  // 3. REJECTED and EXPIRED are terminal and cannot transition to APPROVED
  for (const terminalStatus of ['REJECTED', 'EXPIRED'] as const) {
    const res = validateReconciliationTransition({
      currentReceipt: { ...baseReceipt, status: terminalStatus },
      targetStatus: 'APPROVED',
      externalPaymentReference: '',
      rejectionReason: '',
      adminAuditNote: 'Attempted reopen of terminal receipt',
      adminConfirmedExternalPayment: false,
    });
    assert.equal(res.valid, false, `Terminal status ${terminalStatus} must not transition to APPROVED`);
  }
});

test('Phase 5C (Test 28 — P5B-06 & Safeguard F): Single authoritative server audit log per mutation and client audit-log spoofing lockdown', async () => {
  const storePath = createTempStoreFilePath('phase5c-audit-integrity');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-audit-integrity-key',
  });
  const app = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'hmac-secret-phase5c-audit-integrity-key',
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Direct client POST /api/admin/audit-logs must be rejected with HTTP 403 CLIENT_AUDIT_LOG_DISABLED
    const spoofAuditRes = await fetch(`${baseUrl}/api/admin/audit-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        action: 'FAKE_SERVER_RECONCILIATION',
        targetType: 'CompletionReceipt',
        targetId: 'rcpt-spoofed',
        summary: 'Client attempted to fabricate an administrative audit entry',
      }),
    });
    assert.equal(spoofAuditRes.status, 403);
    const spoofBody = (await spoofAuditRes.json()) as { code: string };
    assert.equal(spoofBody.code, 'CLIENT_AUDIT_LOG_DISABLED');

    // 2. Updating site settings via POST /api/admin/sync-config writes exactly ONE server-generated SITE_SETTINGS_UPDATED audit log
    const syncSettingsRes = await fetch(`${baseUrl}/api/admin/sync-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        siteSettings: {
          ...INITIAL_SITE_SETTINGS,
          sponsoredKillSwitchReason: 'Updated kill switch audit reason.',
        },
        auditNote: 'Verified single audit log entry on site settings update.',
      }),
    });
    assert.equal(syncSettingsRes.status, 200);

    const ledgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { 'X-Firebase-Auth': 'VALID_ADMIN_TOKEN' },
    });
    const ledger = (await ledgerRes.json()) as {
      auditLogs: { action: string; targetType: string; summary: string }[];
    };
    assert.equal(
      ledger.auditLogs.length,
      1,
      'Exactly one server-generated audit log entry must exist after one admin mutation'
    );
    assert.equal(ledger.auditLogs[0]!.action, 'SITE_SETTINGS_UPDATED');
    assert.equal(
      ledger.auditLogs[0]!.summary.includes(
        'Verified single audit log entry on site settings update.'
      ),
      true
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 5C (Test 29 — P5B-07, P5B-08 & Safeguards 3/4/5/9): Direct @google-cloud/firestore dependency, reproducible bun.lock Dockerfile packaging, RateLimit expiresAt field, single-field taskSessions query, and bounded editorial cache TTL', async () => {
  const rootDir = process.cwd();

  // 1. Verify @google-cloud/firestore is a direct dependency in package.json
  const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  assert.equal(
    typeof pkgJson.dependencies?.['@google-cloud/firestore'] === 'string',
    true,
    '@google-cloud/firestore must be declared as a direct dependency in package.json (P5B-07)'
  );

  // 2. Safeguard 9: Verify single reproducible package management strategy (bun.lock present, no conflicting package-lock.json, pinned oven/bun:1.4.4-slim with --frozen-lockfile)
  const bunLockPath = path.join(rootDir, 'bun.lock');
  const npmLockPath = path.join(rootDir, 'package-lock.json');
  assert.equal(fs.existsSync(bunLockPath), true, 'bun.lock must exist in repository root');
  assert.equal(
    fs.existsSync(npmLockPath),
    false,
    'package-lock.json must not exist alongside bun.lock (Safeguard 9)'
  );

  const dockerfilePath = path.join(rootDir, 'Dockerfile');
  const dockerignorePath = path.join(rootDir, '.dockerignore');
  assert.equal(fs.existsSync(dockerfilePath), true, 'Dockerfile must exist');
  assert.equal(fs.existsSync(dockerignorePath), true, '.dockerignore must exist');

  const dockerfileContent = fs.readFileSync(dockerfilePath, 'utf8');
  assert.equal(
    dockerfileContent.includes('oven/bun:1.4.4-slim'),
    true,
    'Dockerfile must use pinned oven/bun:1.4.4-slim'
  );
  assert.equal(
    dockerfileContent.includes('bun install --frozen-lockfile'),
    true,
    'Dockerfile must install dependencies with bun install --frozen-lockfile'
  );
  assert.equal(
    dockerfileContent.includes('bun install --frozen-lockfile --production'),
    true,
    'Dockerfile must install production dependencies with bun install --frozen-lockfile --production'
  );
  assert.equal(dockerfileContent.includes('USER node'), true);
  assert.equal(dockerfileContent.includes('CMD ["node", "dist-server/server.mjs"]'), true);

  const dockerignoreContent = fs.readFileSync(dockerignorePath, 'utf8');
  assert.equal(dockerignoreContent.includes('node_modules'), true);
  assert.equal(dockerignoreContent.includes('.env'), true);
  assert.equal(
    dockerignoreContent.includes('bun.lock'),
    false,
    '.dockerignore must not exclude bun.lock'
  );

  // 3. Safeguard 4: Verify exported multi-instance cache staleness constants
  assert.equal(EDITORIAL_CACHE_TTL_MS, 5_000, 'EDITORIAL_CACHE_TTL_MS must be 5,000 ms (5s)');
  assert.equal(SITEMAP_CACHE_TTL_MS, 30_000, 'SITEMAP_CACHE_TTL_MS must be 30,000 ms (30s)');

  // 4. Safeguard 5 & Phase 5C.2 Section 5: Verify TaskSession schema uses participantSessionKey (never participantKeyHash) and FirestoreDurableStore.startTaskSession uses a bounded 24-hour query on (opportunityId, startedAtMs) backed by firestore.indexes.json
  const durableStoreSrc = fs.readFileSync(
    path.join(rootDir, 'src/server/durableStore.ts'),
    'utf8'
  );
  assert.equal(
    durableStoreSrc.includes('participantKeyHash'),
    false,
    'durableStore.ts must never query a guessed participantKeyHash field on taskSessions (Safeguard 5)'
  );
  assert.equal(
    durableStoreSrc.includes(".where('opportunityId', '==', input.opportunityId)") &&
      durableStoreSrc.includes(".where('startedAtMs', '>=', oneDayAgoMs)"),
    true,
    'FirestoreDurableStore.startTaskSession must bound the taskSessions query to the rolling 24-hour window (opportunityId + startedAtMs >= oneDayAgoMs)'
  );

  // 5. Verify RateLimitRecord includes expiresAt alongside expiresAtMs (P5B-08 & Safeguard 3)
  const storePath = createTempStoreFilePath('phase5c-ratelimit-ttl');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-ratelimit-ttl-key',
  });
  try {
    await durableStore.consumeRateLimit({
      scope: 'test_ttl_scope',
      subjectKey: 'ip:127.0.0.1',
      maxRequests: 5,
      windowMs: 60_000,
      nowMs: 1_850_000_000_000,
    });
    const rawDisk = JSON.parse(fs.readFileSync(storePath, 'utf8')) as {
      rateLimits: Record<string, { expiresAtMs: number; expiresAt?: unknown }>;
    };
    const records = Object.values(rawDisk.rateLimits);
    assert.equal(records.length, 1);
    assert.equal(records[0]!.expiresAtMs, 1_850_000_060_000);
    assert.ok(records[0]!.expiresAt, 'RateLimitRecord must populate expiresAt field');
  } finally {
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 5C (Test 30 — Safeguard 10): Independent editorial availability when sponsoredSubsystemEnabled=false (homepage, articles, categories, authors, and sitemap continue working normally)', async () => {
  const storePath = createTempStoreFilePath('phase5c-editorial-independence');
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: 'hmac-secret-phase5c-editorial-independence-key',
    // Default store: sponsoredSubsystemEnabled=false, all providers/opportunities DISABLED
  });

  const app = createExpressApp({
    durableStore,
    rateLimitHmacSecret: 'hmac-secret-phase5c-editorial-independence-key',
    trustProxyHops: 0,
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Public editorial API returns 200 OK with sponsoredSubsystemEnabled=false, published articles, categories, and authors
    const editorialRes = await fetch(`${baseUrl}/api/public/editorial`);
    assert.equal(editorialRes.status, 200);
    const editorialData = (await editorialRes.json()) as {
      siteSettings: SiteSettings;
      articles: Article[];
      categories: { slug: string }[];
      authors: { slug: string }[];
    };
    assert.equal(editorialData.siteSettings.sponsoredSubsystemEnabled, false);
    assert.equal(
      editorialData.articles.length > 0,
      true,
      'Published editorial articles must be served when sponsoredSubsystemEnabled=false'
    );
    assert.equal(editorialData.categories.length > 0, true);
    assert.equal(editorialData.authors.length > 0, true);

    const firstPubArticle = editorialData.articles[0]!;
    const firstCategory = editorialData.categories[0]!;

    // 2. Public homepage (`GET /`) returns 200 OK with SPA shell
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.equal(homeHtml.includes('<div id="root">'), true);

    // 3. Published article HTML (`GET /article/:slug`) and API (`GET /api/public/articles/:slug`) return 200 OK
    const articleHtmlRes = await fetch(`${baseUrl}/article/${firstPubArticle.slug}`);
    assert.equal(articleHtmlRes.status, 200);

    const articleApiRes = await fetch(`${baseUrl}/api/public/articles/${firstPubArticle.slug}`);
    assert.equal(articleApiRes.status, 200);
    const articleApiJson = (await articleApiRes.json()) as { article: Article };
    assert.equal(articleApiJson.article.slug, firstPubArticle.slug);

    // 4. Category route (`GET /category/:slug`) returns 200 OK
    const categoryHtmlRes = await fetch(`${baseUrl}/category/${firstCategory.slug}`);
    assert.equal(categoryHtmlRes.status, 200);

    // 5. Dynamic XML sitemap (`GET /sitemap.xml`) returns 200 OK containing published articles and categories
    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    const sitemapXml = await sitemapRes.text();
    assert.equal(
      sitemapXml.includes(`<loc>https://livestyle360.com/article/${firstPubArticle.slug}</loc>`),
      true
    );
    assert.equal(
      sitemapXml.includes(`<loc>https://livestyle360.com/category/${firstCategory.slug}</loc>`),
      true
    );

    // 6. Meanwhile, sponsored catalog is empty and task initiation is blocked by the kill switch
    const oppsRes = await fetch(`${baseUrl}/api/opportunities`);
    assert.equal(oppsRes.status, 200);
    const oppsJson = (await oppsRes.json()) as { opportunities: unknown[] };
    assert.deepEqual(oppsJson.opportunities, []);
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

// ============================================================================
// PHASE 5C.2 TESTS: TARGETED SECURITY AND RELIABILITY REMEDIATION (SECTIONS 1–6)
// ============================================================================

test('Phase 5C.2 (Test 31 — Section 1): Strict environment allowlist in isDemoOpportunitiesAllowed() blocks production, staging, missing NODE_ENV, and unconfigured development/test', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowDemo = process.env.ALLOW_DEMO_OPPORTUNITIES;

  try {
    // 1. NODE_ENV=production + ALLOW_DEMO_OPPORTUNITIES=true -> always false (even with overrideFlag=true)
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(isDemoOpportunitiesAllowed(), false);
    assert.equal(isDemoOpportunitiesAllowed(true), false);
    assert.equal(isDemoOpportunitiesAllowed(true, 'production'), false);

    // 2. NODE_ENV=staging + ALLOW_DEMO_OPPORTUNITIES=true -> always false (even with overrideFlag=true)
    process.env.NODE_ENV = 'staging';
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(isDemoOpportunitiesAllowed(), false);
    assert.equal(isDemoOpportunitiesAllowed(true), false);
    assert.equal(isDemoOpportunitiesAllowed(true, 'staging'), false);

    // 3. NODE_ENV=undefined / missing / empty / unknown + ALLOW_DEMO_OPPORTUNITIES=true -> always false (even with overrideFlag=true)
    delete process.env.NODE_ENV;
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(isDemoOpportunitiesAllowed(), false);
    assert.equal(isDemoOpportunitiesAllowed(true), false);
    assert.equal(isDemoOpportunitiesAllowed(true, undefined), false);
    assert.equal(isDemoOpportunitiesAllowed(true, ''), false);
    assert.equal(isDemoOpportunitiesAllowed(true, '   '), false);
    assert.equal(isDemoOpportunitiesAllowed(true, 'qa-preview'), false);

    // 4. NODE_ENV=development + ALLOW_DEMO_OPPORTUNITIES unset/false -> false (even with overrideFlag=true)
    process.env.NODE_ENV = 'development';
    delete process.env.ALLOW_DEMO_OPPORTUNITIES;
    assert.equal(isDemoOpportunitiesAllowed(), false);
    assert.equal(
      isDemoOpportunitiesAllowed(true),
      false,
      'overrideFlag=true must not bypass ALLOW_DEMO_OPPORTUNITIES in development'
    );
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'false';
    assert.equal(isDemoOpportunitiesAllowed(true), false);

    // 5. NODE_ENV=development + ALLOW_DEMO_OPPORTUNITIES=true -> true
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(isDemoOpportunitiesAllowed(), true);
    assert.equal(isDemoOpportunitiesAllowed(false), false);

    // 6. NODE_ENV=test -> false by default; true only when explicitly enabled via overrideFlag=true or ALLOW_DEMO_OPPORTUNITIES=true
    process.env.NODE_ENV = 'test';
    delete process.env.ALLOW_DEMO_OPPORTUNITIES;
    assert.equal(
      isDemoOpportunitiesAllowed(),
      false,
      'NODE_ENV=test must default to false unless explicitly enabled for the test'
    );
    assert.equal(isDemoOpportunitiesAllowed(false), false);
    assert.equal(isDemoOpportunitiesAllowed(true), true);
    process.env.ALLOW_DEMO_OPPORTUNITIES = 'true';
    assert.equal(isDemoOpportunitiesAllowed(), true);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    if (prevAllowDemo === undefined) {
      delete process.env.ALLOW_DEMO_OPPORTUNITIES;
    } else {
      process.env.ALLOW_DEMO_OPPORTUNITIES = prevAllowDemo;
    }
  }
});

test('Phase 5C.2 (Test 32 — Section 2): Startup secret validation rejects missing, .env.example placeholder CHANGE_ME_IN_PRODUCTION, short (<32 chars), and low-entropy RATE_LIMIT_HMAC_SECRET values', () => {
  // 1. Direct unit checks on isStrongHmacSecret and validateOperationalEnvConfig
  assert.equal(isStrongHmacSecret(undefined).valid, false, 'undefined secret must be rejected');
  assert.equal(isStrongHmacSecret('').valid, false, 'empty secret must be rejected');
  assert.equal(
    isStrongHmacSecret('CHANGE_ME_IN_PRODUCTION').valid,
    false,
    '.env.example placeholder CHANGE_ME_IN_PRODUCTION must be rejected'
  );
  assert.equal(
    isStrongHmacSecret('change_me_in_production_even_when_longer_than_32_chars').valid,
    false,
    'Any secret containing CHANGE_ME_IN_PRODUCTION substring must be rejected'
  );
  assert.equal(isStrongHmacSecret('CHANGE_ME').valid, false);
  assert.equal(
    isStrongHmacSecret('REPLACE_WITH_AT_LEAST_32_RANDOM_HEX_CHARS').valid,
    false,
    'Documentation placeholder REPLACE_WITH_AT_LEAST_32_RANDOM_HEX_CHARS must be rejected'
  );
  assert.equal(isStrongHmacSecret('ls360-default-hmac-secret-override-in-prod').valid, false);
  assert.equal(
    isStrongHmacSecret('short-secret-31-chars-123456789').valid,
    false,
    '31-character secret (< 32 chars) must be rejected'
  );
  assert.equal(
    isStrongHmacSecret('a'.repeat(64)).valid,
    false,
    'Low-entropy repeated-character secret must be rejected'
  );
  assert.equal(
    isStrongHmacSecret('abababab'.repeat(8)).valid,
    false,
    'Low-entropy 2-distinct-char secret must be rejected'
  );

  // 2. Strong 32-byte (64-hex-char) secret is accepted
  const strongHexSecret = 'c4f9a1b8e2d7065319847265a3c0e9f1b2d4c6a8e0f123456789abcdef012345';
  assert.equal(isStrongHmacSecret(strongHexSecret).valid, true);

  // 3. validateOperationalEnvConfig returns valid=false with descriptive reason for placeholder/weak secrets
  for (const invalidCandidate of [
    '',
    'CHANGE_ME_IN_PRODUCTION',
    'CHANGE_ME',
    'REPLACE_WITH_AT_LEAST_32_RANDOM_HEX_CHARS',
    'too-short-secret-2026',
    'x'.repeat(48),
  ]) {
    const check = validateOperationalEnvConfig({
      rateLimitHmacSecret: invalidCandidate,
      rawTrustedProxyHops: 0,
    });
    assert.equal(
      check.valid,
      false,
      `Expected validateOperationalEnvConfig to reject "${invalidCandidate}"`
    );
    assert.equal(Boolean(check.reason?.includes('RATE_LIMIT_HMAC_SECRET')), true);
  }

  const validCheck = validateOperationalEnvConfig({
    rateLimitHmacSecret: strongHexSecret,
    rawTrustedProxyHops: 0,
  });
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.reason, undefined);

  // 4. Verify .env.example documents generating a strong 32-byte (64-hex-char) secret
  const envExampleContent = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
  assert.equal(
    envExampleContent.includes('openssl rand -hex 32') ||
      envExampleContent.includes('randomBytes(32)'),
    true,
    '.env.example must document how to generate a strong 32-byte (64-hex-char) secret'
  );
});

test('Phase 5C.2 (Test 33 — Section 3): New task completions issue PENDING_REVIEW receipts, enforce PENDING_REVIEW -> APPROVED -> PAID, and preserve legacy PENDING_PAYMENT compatibility', async () => {
  let syntheticNowMs = 1_860_000_000_000;
  const storePath = createTempStoreFilePath('phase5c2-receipt-semantics');
  const strongSecret = '7a6b5c4d3e2f109876543210fedcba9876543210abcdef1234567890abcdef12';
  const durableStore = new FileBackedTransactionalStore(storePath, {
    rateLimitHmacSecret: strongSecret,
    seedActiveTestCatalog: true,
  });

  const app = createExpressApp({
    durableStore,
    nowMs: () => syntheticNowMs,
    rateLimitHmacSecret: strongSecret,
    trustProxyHops: 0,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'VALID_ADMIN_TOKEN') {
        return {
          uid: 'admin-uid-adshrtpro',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Unauthorized');
    },
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Start and verify a task -> receipt must be issued with status PENDING_REVIEW
    const startRes = await fetch(`${baseUrl}/api/tasks/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: 'participant-p5c2-receipt-01',
        trafficSource: 'DIRECT',
      }),
    });
    assert.equal(startRes.status, 200);
    const { session } = (await startRes.json()) as { session: TaskSession };

    syntheticNowMs += 18_000;
    const verifyRes = await fetch(`${baseUrl}/api/tasks/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        submittedAnswer: '42%',
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = (await verifyRes.json()) as {
      verified: boolean;
      receipt: PublicReceiptView;
      reconciliationDisclosure: string;
    };
    assert.equal(verifyData.verified, true);
    assert.equal(
      verifyData.receipt.status,
      'PENDING_REVIEW',
      'New task completion must issue receipt with status PENDING_REVIEW'
    );
    assert.equal(verifyData.reconciliationDisclosure.includes('PENDING_REVIEW'), true);

    // 2. Fetch receiptId from admin ledger and verify direct PENDING_REVIEW -> PAID is rejected (400)
    const ledgerRes = await fetch(`${baseUrl}/api/admin/ledger-state`, {
      headers: { 'X-Firebase-Auth': 'VALID_ADMIN_TOKEN' },
    });
    const ledger = (await ledgerRes.json()) as { completionReceipts: CompletionReceipt[] };
    const issuedReceipt = ledger.completionReceipts[0]!;
    assert.equal(issuedReceipt.status, 'PENDING_REVIEW');

    const directPaidRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: issuedReceipt.receiptId,
        targetStatus: 'PAID',
        externalPaymentReference: 'EXT-DIRECT-JUMP-01',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'Attempted direct jump from PENDING_REVIEW to PAID.',
      }),
    });
    assert.equal(
      directPaidRes.status,
      400,
      'Direct PENDING_REVIEW -> PAID transition must be rejected'
    );

    // 3. Transition PENDING_REVIEW -> APPROVED -> PAID succeeds
    const approveRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: issuedReceipt.receiptId,
        targetStatus: 'APPROVED',
        adminAuditNote: 'Independently verified partner conversion batch.',
      }),
    });
    assert.equal(approveRes.status, 200);
    const approveBody = (await approveRes.json()) as { receipt: CompletionReceipt };
    assert.equal(approveBody.receipt.status, 'APPROVED');

    const paidRes = await fetch(`${baseUrl}/api/admin/reconcile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'VALID_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        receiptId: issuedReceipt.receiptId,
        targetStatus: 'PAID',
        externalPaymentReference: 'EXT-SETTLED-2026-5001',
        adminConfirmedExternalPayment: true,
        adminAuditNote: 'External payout completed and verified.',
      }),
    });
    assert.equal(paidRes.status, 200);
    const paidBody = (await paidRes.json()) as { receipt: CompletionReceipt };
    assert.equal(paidBody.receipt.status, 'PAID');

    // 4. Unit-verify legacy PENDING_PAYMENT backward compatibility and demo receipt blocking
    const legacyReceipt: CompletionReceipt = {
      ...issuedReceipt,
      receiptId: 'rcpt-legacy-pending-payment',
      status: 'PENDING_PAYMENT',
      isDemoReceipt: false,
    };
    assert.equal(
      validateReconciliationTransition({
        currentReceipt: legacyReceipt,
        targetStatus: 'PAID',
        externalPaymentReference: 'EXT-LEGACY-JUMP',
        rejectionReason: '',
        adminAuditNote: 'Attempted direct jump from legacy PENDING_PAYMENT to PAID',
        adminConfirmedExternalPayment: true,
      }).valid,
      false,
      'Legacy PENDING_PAYMENT must still be blocked from jumping directly to PAID'
    );
    assert.equal(
      validateReconciliationTransition({
        currentReceipt: legacyReceipt,
        targetStatus: 'APPROVED',
        externalPaymentReference: '',
        rejectionReason: '',
        adminAuditNote: 'Legacy PENDING_PAYMENT receipt independently verified and approved.',
        adminConfirmedExternalPayment: false,
      }).valid,
      true,
      'Legacy PENDING_PAYMENT receipt must transition cleanly to APPROVED'
    );

    const demoPendingReviewReceipt: CompletionReceipt = {
      ...issuedReceipt,
      receiptId: 'rcpt-demo-pending-review',
      status: 'PENDING_REVIEW',
      isDemoReceipt: true,
    };
    assert.equal(
      validateReconciliationTransition({
        currentReceipt: demoPendingReviewReceipt,
        targetStatus: 'APPROVED',
        externalPaymentReference: '',
        rejectionReason: '',
        adminAuditNote: 'Attempted to approve demo PENDING_REVIEW receipt',
        adminConfirmedExternalPayment: false,
      }).valid,
      false,
      'Demo PENDING_REVIEW receipt must remain permanently blocked from APPROVED'
    );
  } finally {
    server.close();
    cleanupTempStoreFile(storePath);
  }
});

test('Phase 5C.2 (Test 34 — Section 4): Production/staging empty editorial store does not silently fall back to INITIAL_ARTICLES/CATEGORIES/AUTHORS, excludes demo content from sitemap.xml, and still returns 503 when Firestore fails', async () => {
  const strongSecret = '3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c';

  // 1. Verify isEditorialSeedFallbackAllowed environment rules
  assert.equal(isEditorialSeedFallbackAllowed('production'), false);
  assert.equal(isEditorialSeedFallbackAllowed('staging'), false);
  assert.equal(isEditorialSeedFallbackAllowed(undefined), false);
  assert.equal(isEditorialSeedFallbackAllowed(''), false);
  assert.equal(isEditorialSeedFallbackAllowed('production', true), false);
  assert.equal(isEditorialSeedFallbackAllowed('staging', true), false);
  assert.equal(isEditorialSeedFallbackAllowed('development'), true);
  assert.equal(isEditorialSeedFallbackAllowed('test'), true);

  // 2. Test FirestoreDurableStore with an accessible but EMPTY Firestore database in production vs development
  const mockEmptyFirestore = {
    collection: (_collectionName: string) => ({
      doc: (_docId: string) => ({
        get: async () => ({ exists: false, data: () => undefined }),
      }),
      get: async () => ({ empty: true, docs: [] }),
    }),
  } as unknown as Firestore;

  const prodEmptyFirestoreStore = new FirestoreDurableStore(
    mockEmptyFirestore,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'production' }
  );
  const prodEmptySnapshot = await prodEmptyFirestoreStore.getPublicEditorialSnapshot();
  assert.deepEqual(
    prodEmptySnapshot.articles,
    [],
    'Accessible but empty Firestore articles collection in production must return [], not INITIAL_ARTICLES'
  );
  assert.deepEqual(
    prodEmptySnapshot.categories,
    [],
    'Accessible but empty Firestore categories collection in production must return [], not INITIAL_CATEGORIES'
  );
  assert.deepEqual(
    prodEmptySnapshot.authors,
    [],
    'Accessible but empty Firestore authors collection in production must return [], not INITIAL_AUTHORS'
  );

  // In development, an empty Firestore collection MAY fall back to non-demo editorial seeds for local preview
  const devEmptyFirestoreStore = new FirestoreDurableStore(
    mockEmptyFirestore,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'development' }
  );
  const devFallbackSnapshot = await devEmptyFirestoreStore.getPublicEditorialSnapshot();
  assert.equal(devFallbackSnapshot.articles.length > 0, true);
  assert.equal(devFallbackSnapshot.categories.length > 0, true);
  assert.equal(devFallbackSnapshot.authors.length > 0, true);

  // 3. Test Express routes in production mode with an empty durable store (`nodeEnv: 'production'`)
  const prodStorePath = createTempStoreFilePath('phase5c2-prod-empty-editorial');
  const prodEmptyFileStore = new FileBackedTransactionalStore(prodStorePath, {
    rateLimitHmacSecret: strongSecret,
    nodeEnv: 'production',
  });
  const appProdEmpty = createExpressApp({
    durableStore: prodEmptyFileStore,
    rateLimitHmacSecret: strongSecret,
    trustProxyHops: 0,
  });
  const srvProdEmpty = appProdEmpty.listen(0);
  const baseUrlProdEmpty = `http://127.0.0.1:${(srvProdEmpty.address() as AddressInfo).port}`;

  const prevNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';

    const edRes = await fetch(`${baseUrlProdEmpty}/api/public/editorial`);
    assert.equal(edRes.status, 200);
    const edBody = (await edRes.json()) as {
      articles: Article[];
      categories: unknown[];
      authors: unknown[];
    };
    assert.deepEqual(edBody.articles, []);
    assert.deepEqual(edBody.categories, []);
    assert.deepEqual(edBody.authors, []);

    // Seeded article slug returns 404 when production store has not been provisioned
    const unseededArticleRes = await fetch(
      `${baseUrlProdEmpty}/article/segment-home-network-work-smart-appliances`
    );
    assert.equal(
      unseededArticleRes.status,
      404,
      'Unprovisioned production store must return HTTP 404 for unseeded article slugs rather than serving local INITIAL_ARTICLES'
    );

    // Sitemap in production with empty store contains static pages only and zero unseeded /article/, /category/, or /authors/ URLs
    const smRes = await fetch(`${baseUrlProdEmpty}/sitemap.xml`);
    assert.equal(smRes.status, 200);
    const smXml = await smRes.text();
    assert.equal(smXml.includes('<loc>https://livestyle360.com/</loc>'), true);
    assert.equal(smXml.includes('/article/'), false);
    assert.equal(smXml.includes('/category/'), false);
    assert.equal(smXml.includes('/authors/'), false);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    srvProdEmpty.close();
    cleanupTempStoreFile(prodStorePath);
  }

  // 4. Verify buildSitemapXml excludes isDemoContent articles and isDemoProfile authors in production
  const prodSitemapXml = buildSitemapXml(
    [
      {
        slug: 'real-production-article',
        status: 'PUBLISHED',
        isDemoContent: false,
        updatedAt: '2026-10-30T00:00:00.000Z',
      },
      {
        slug: 'demo-seed-article-excluded',
        status: 'PUBLISHED',
        isDemoContent: true,
        updatedAt: '2026-10-30T00:00:00.000Z',
      },
    ],
    [{ slug: 'technology', updatedAt: '2026-10-30T00:00:00.000Z' }],
    [
      { slug: 'verified-author', isDemoProfile: false, updatedAt: '2026-10-30T00:00:00.000Z' },
      { slug: 'demo-author-excluded', isDemoProfile: true, updatedAt: '2026-10-30T00:00:00.000Z' },
    ],
    { allowDemoContent: false }
  );
  assert.equal(
    prodSitemapXml.includes('<loc>https://livestyle360.com/article/real-production-article</loc>'),
    true
  );
  assert.equal(
    prodSitemapXml.includes('demo-seed-article-excluded'),
    false,
    'Demo articles (isDemoContent=true) must be excluded from production sitemap.xml'
  );
  assert.equal(
    prodSitemapXml.includes('<loc>https://livestyle360.com/authors/verified-author</loc>'),
    true
  );
  assert.equal(
    prodSitemapXml.includes('demo-author-excluded'),
    false,
    'Demo author profiles (isDemoProfile=true) must be excluded from production sitemap.xml'
  );

  // 5. Verify Firestore failure still fails closed with HTTP 503 DURABLE_STORAGE_UNAVAILABLE
  const mockFailingFirestore = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error('UNAVAILABLE: Firestore connection refused');
        },
      }),
      get: async () => {
        throw new Error('UNAVAILABLE: Firestore connection refused');
      },
    }),
  } as unknown as Firestore;

  const failingStore = new FirestoreDurableStore(
    mockFailingFirestore,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'production' }
  );
  const appFailing = createExpressApp({
    durableStore: failingStore,
    rateLimitHmacSecret: strongSecret,
    trustProxyHops: 0,
  });
  const srvFailing = appFailing.listen(0);
  const urlFailing = `http://127.0.0.1:${(srvFailing.address() as AddressInfo).port}`;

  try {
    const resEditorial503 = await fetch(`${urlFailing}/api/public/editorial`);
    assert.equal(resEditorial503.status, 503);
    const body503 = (await resEditorial503.json()) as { code: string };
    assert.equal(body503.code, 'DURABLE_STORAGE_UNAVAILABLE');

    const resSitemap503 = await fetch(`${urlFailing}/sitemap.xml`);
    assert.equal(resSitemap503.status, 503);
  } finally {
    srvFailing.close();
  }
});

test('Phase 5C.2 (Test 35 — Section 5): Bounded 24-hour taskSessions query in FirestoreDurableStore.startTaskSession and composite index in firestore.indexes.json', async () => {
  const strongSecret = '5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f';
  const syntheticNowMs = 1_870_000_000_000;
  const expectedOneDayAgoMs = syntheticNowMs - 24 * 60 * 60 * 1000;

  // 1. Verify firestore.indexes.json declares the required composite index on taskSessions (opportunityId ASC, startedAtMs ASC)
  const indexesJson = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'firestore.indexes.json'), 'utf8')
  ) as {
    indexes: {
      collectionGroup: string;
      queryScope: string;
      fields: { fieldPath: string; order?: string }[];
    }[];
  };
  const hasTaskSessionsWindowIndex = indexesJson.indexes.some(
    (idx) =>
      idx.collectionGroup === 'taskSessions' &&
      idx.fields.length === 2 &&
      idx.fields[0]?.fieldPath === 'opportunityId' &&
      idx.fields[0]?.order === 'ASCENDING' &&
      idx.fields[1]?.fieldPath === 'startedAtMs' &&
      idx.fields[1]?.order === 'ASCENDING'
  );
  assert.equal(
    hasTaskSessionsWindowIndex,
    true,
    'firestore.indexes.json must include the composite index on taskSessions for (opportunityId ASC, startedAtMs ASC)'
  );

  // 2. Construct an instrumented mock Firestore to verify FirestoreDurableStore.startTaskSession:
  //    - executes `.where('opportunityId', '==', ...).where('startedAtMs', '>=', oneDayAgoMs)`
  //    - ignores sessions older than 24 hours (filtered out by the query)
  //    - excludes CANCELLED and FAILED sessions within the 24-hour window from dailyLimit
  //    - enforces dailyLimit when active/verified sessions in the 24-hour window reach dailyLimit
  //    - enforces per-participant concurrency and perUserLimit atomically via opportunityParticipantLocks/{lockId}
  const recordedWhereClauses: { field: string; op: string; value: unknown }[] = [];
  const locksMap = new Map<string, Record<string, unknown>>();
  const sessionsInWindow: TaskSession[] = [
    // One FAILED session and one CANCELLED session inside the 24h window -> must NOT count toward dailyLimit
    {
      sessionId: 'sess-failed-in-window',
      opportunityId: mockApprovedOpportunity.opportunityId,
      opportunitySlug: mockApprovedOpportunity.slug,
      opportunityTitle: mockApprovedOpportunity.title,
      providerId: mockApprovedOpportunity.providerId,
      participantSessionKey: 'other-user-1',
      trafficSource: 'DIRECT',
      status: 'FAILED',
      verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
      minimumDwellSeconds: 15,
      startedAtMs: syntheticNowMs - 1_000_000,
      expiresAtMs: syntheticNowMs + 800_000,
      verifiedAt: '',
      receiptId: '',
      failureReason: 'Wrong answer',
      createdAt: '2026-10-30T00:00:00.000Z',
      updatedAt: '2026-10-30T00:00:00.000Z',
    },
    {
      sessionId: 'sess-cancelled-in-window',
      opportunityId: mockApprovedOpportunity.opportunityId,
      opportunitySlug: mockApprovedOpportunity.slug,
      opportunityTitle: mockApprovedOpportunity.title,
      providerId: mockApprovedOpportunity.providerId,
      participantSessionKey: 'other-user-2',
      trafficSource: 'DIRECT',
      status: 'CANCELLED',
      verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
      minimumDwellSeconds: 15,
      startedAtMs: syntheticNowMs - 500_000,
      expiresAtMs: syntheticNowMs + 1_300_000,
      verifiedAt: '',
      receiptId: '',
      failureReason: 'Cancelled',
      createdAt: '2026-10-30T00:00:00.000Z',
      updatedAt: '2026-10-30T00:00:00.000Z',
    },
  ];
  // Historical sessions older than 24h (should be excluded by the startedAtMs >= oneDayAgoMs query filter)
  const historicalSessionsOlderThan24h: TaskSession[] = Array.from({ length: 10 }, (_, idx) => ({
    sessionId: `sess-historical-${idx}`,
    opportunityId: mockApprovedOpportunity.opportunityId,
    opportunitySlug: mockApprovedOpportunity.slug,
    opportunityTitle: mockApprovedOpportunity.title,
    providerId: mockApprovedOpportunity.providerId,
    participantSessionKey: `hist-user-${idx}`,
    trafficSource: 'DIRECT',
    status: 'VERIFIED',
    verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
    minimumDwellSeconds: 15,
    startedAtMs: syntheticNowMs - 48 * 60 * 60 * 1000, // 48 hours ago
    expiresAtMs: syntheticNowMs - 47 * 60 * 60 * 1000,
    verifiedAt: '2026-10-28T00:00:00.000Z',
    receiptId: `rcpt-hist-${idx}`,
    failureReason: '',
    createdAt: '2026-10-28T00:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  }));

  const oppWithDailyLimit2: SponsoredOpportunity = {
    ...mockApprovedOpportunity,
    dailyLimit: 2,
    perUserLimit: 1,
    isDemoOpportunity: false,
  };

  const mockFirestoreForSessions = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        __col: colName,
        __id: docId,
      }),
      where: (field: string, op: string, value: unknown) => {
        const clauses = [{ field, op, value }];
        const queryObj = {
          __col: colName,
          __clauses: clauses,
          where: (f2: string, op2: string, val2: unknown) => {
            clauses.push({ field: f2, op: op2, value: val2 });
            return queryObj;
          },
        };
        return queryObj;
      },
    }),
    runTransaction: async <T>(
      updateFunction: (tx: {
        get: (target: unknown) => Promise<unknown>;
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const tx = {
        get: async (target: unknown) => {
          const t = target as {
            __col: string;
            __id?: string;
            __clauses?: { field: string; op: string; value: unknown }[];
          };
          if (t.__clauses) {
            recordedWhereClauses.length = 0;
            recordedWhereClauses.push(...t.__clauses);
            const allDocs = [...historicalSessionsOlderThan24h, ...sessionsInWindow];
            const filtered = allDocs.filter((doc) =>
              t.__clauses!.every((c) => {
                const docVal = (doc as unknown as Record<string, unknown>)[c.field];
                if (c.op === '==') return docVal === c.value;
                if (c.op === '>=') return Number(docVal) >= Number(c.value);
                return false;
              })
            );
            return {
              docs: filtered.map((d) => ({ data: () => d })),
            };
          }
          if (t.__col === 'siteSettings') {
            return { exists: true, data: () => mockSettings };
          }
          if (t.__col === 'sponsoredOpportunities') {
            return { exists: true, data: () => oppWithDailyLimit2 };
          }
          if (t.__col === 'providerRegistry' || t.__col === 'providers') {
            return { exists: true, data: () => mockApprovedProvider };
          }
          if (t.__col === 'opportunityParticipantLocks') {
            const existingLock = locksMap.get(t.__id!);
            return {
              exists: Boolean(existingLock),
              data: () => existingLock,
            };
          }
          return { exists: false, data: () => undefined };
        },
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => {
          if (ref.__col === 'opportunityParticipantLocks') {
            locksMap.set(ref.__id, data);
          } else if (ref.__col === 'taskSessions') {
            sessionsInWindow.push(data as unknown as TaskSession);
          }
        },
      };
      return updateFunction(tx);
    },
  } as unknown as Firestore;

  const firestoreStore = new FirestoreDurableStore(
    mockFirestoreForSessions,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'production' }
  );

  // 2a. Participant 1 starts a session -> succeeds even though 10 historical (>24h) VERIFIED sessions and 2 FAILED/CANCELLED sessions exist
  const res1 = await firestoreStore.startTaskSession({
    opportunityId: oppWithDailyLimit2.opportunityId,
    participantSessionKey: 'pid-participant-alpha',
    trafficSource: 'DIRECT',
    nowMs: syntheticNowMs,
  });
  assert.equal(res1.eligible, true, 'Participant 1 must be eligible (historical >24h and FAILED/CANCELLED sessions excluded)');
  assert.deepEqual(recordedWhereClauses, [
    { field: 'opportunityId', op: '==', value: oppWithDailyLimit2.opportunityId },
    { field: 'startedAtMs', op: '>=', value: expectedOneDayAgoMs },
  ]);

  // 2b. Participant 1 attempts a second concurrent session -> blocked by opportunityParticipantLocks (USER_LIMIT_REACHED)
  const res1Duplicate = await firestoreStore.startTaskSession({
    opportunityId: oppWithDailyLimit2.opportunityId,
    participantSessionKey: 'pid-participant-alpha',
    trafficSource: 'DIRECT',
    nowMs: syntheticNowMs + 1_000,
  });
  assert.equal(res1Duplicate.eligible, false);
  assert.equal(res1Duplicate.code, 'USER_LIMIT_REACHED');

  // 2c. Participant 2 starts a session -> succeeds (activeTodayCount was 1, dailyLimit is 2)
  const res2 = await firestoreStore.startTaskSession({
    opportunityId: oppWithDailyLimit2.opportunityId,
    participantSessionKey: 'pid-participant-beta',
    trafficSource: 'DIRECT',
    nowMs: syntheticNowMs + 2_000,
  });
  assert.equal(res2.eligible, true);

  // 2d. Participant 3 attempts to start a session -> blocked by DAILY_LIMIT_REACHED (2 active sessions in rolling 24h window)
  const res3 = await firestoreStore.startTaskSession({
    opportunityId: oppWithDailyLimit2.opportunityId,
    participantSessionKey: 'pid-participant-gamma',
    trafficSource: 'DIRECT',
    nowMs: syntheticNowMs + 3_000,
  });
  assert.equal(res3.eligible, false);
  assert.equal(res3.code, 'DAILY_LIMIT_REACHED');
});

// ============================================================================
// 38. PHASE 5D.2 TASK 1, TASK 2 & TASK 8: FIREBASE.JSON MULTI-DATABASE FORMAT, .ENV.EXAMPLE & DEPLOYED ENV FAIL-CLOSED
// ============================================================================
test('Phase 5D.2 (Task 1, Task 2, Task 8): firebase.json uses multi-database array format, .env.example documents real env vars without GEMINI_API_KEY, and staging/production fail closed', () => {
  const firebaseJsonPath = path.resolve(process.cwd(), 'firebase.json');
  const rawFirebaseJson = fs.readFileSync(firebaseJsonPath, 'utf8');
  const parsedFirebaseJson = JSON.parse(rawFirebaseJson) as {
    firestore?: {
      database: string;
      rules: string;
      indexes: string;
    }[];
  };

  assert.equal(
    Array.isArray(parsedFirebaseJson.firestore),
    true,
    'firebase.json "firestore" key must be a JSON array for multi-database configuration'
  );
  assert.equal(parsedFirebaseJson.firestore!.length, 1);
  assert.deepEqual(parsedFirebaseJson.firestore![0], {
    database: 'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    rules: 'firestore.rules',
    indexes: 'firestore.indexes.json',
  });

  const envExamplePath = path.resolve(process.cwd(), '.env.example');
  const rawEnvExample = fs.readFileSync(envExamplePath, 'utf8');
  assert.equal(
    rawEnvExample.includes('GEMINI_API_KEY'),
    false,
    '.env.example must not include unused GEMINI_API_KEY'
  );
  for (const requiredVar of [
    'NODE_ENV=',
    'PORT=',
    'RATE_LIMIT_HMAC_SECRET=',
    'TRUSTED_PROXY_HOPS=',
    'ALLOW_DEMO_OPPORTUNITIES=',
  ]) {
    assert.equal(
      rawEnvExample.includes(requiredVar),
      true,
      `.env.example must document ${requiredVar}`
    );
  }

  // Task 8: Both staging and production are treated as deployed environments that fail closed on startup
  assert.equal(isDeployedServerEnv('production'), true);
  assert.equal(isDeployedServerEnv('staging'), true);
  assert.equal(isDeployedServerEnv('development'), false);
  assert.equal(isDeployedServerEnv('test'), false);
  assert.equal(isDeployedServerEnv(undefined), false);
});

// ============================================================================
// 39. PHASE 5D.2 TASK 3: BOUNDED ADMIN LEDGER SNAPSHOT, PAGINATION & SERVER COUNT AGGREGATIONS
// ============================================================================
test('Phase 5D.2 (Task 3): getAdminLedgerSnapshot bounds high-volume queries with orderBy/limit/startAfter while preserving complete ledgerCounts', async () => {
  assert.equal(resolveAdminLedgerQueryLimit(undefined), ADMIN_LEDGER_DEFAULT_LIMIT);
  assert.equal(resolveAdminLedgerQueryLimit(0), 1);
  assert.equal(resolveAdminLedgerQueryLimit(25), 25);
  assert.equal(resolveAdminLedgerQueryLimit(9999), ADMIN_LEDGER_MAX_LIMIT);

  const recordedQueries: {
    collection: string;
    orderByField?: string;
    orderByDirection?: string;
    startAfterCursor?: unknown;
    limit?: number;
  }[] = [];

  const mockFirestore = {
    collection: (colName: string) => {
      const qState: {
        collection: string;
        orderByField?: string;
        orderByDirection?: string;
        startAfterCursor?: unknown;
        limit?: number;
      } = { collection: colName };

      const makeDocs = () => {
        if (colName === 'taskSessions') {
          return [
            {
              id: 'sess-2',
              data: () => ({
                sessionId: 'sess-2',
                opportunityId: 'opp-1',
                providerId: 'prov-1',
                participantSessionKey: 'ph-2',
                startedAtMs: 2000,
                expiresAtMs: 5000,
                minimumDurationSeconds: 45,
                status: 'VERIFIED',
                trafficSource: 'DIRECT',
                createdAt: '2026-03-10T00:00:02.000Z',
                updatedAt: '2026-03-10T00:00:02.000Z',
              }),
            },
          ];
        }
        if (colName === 'completionReceipts') {
          return [
            {
              id: 'rec-2',
              data: () => ({
                receiptId: 'rec-2',
                publicLookupCode: 'LS360-AAAA-BBBB',
                tokenHash: 'hash',
                tokenLastFour: 'BBBB',
                sessionId: 'sess-2',
                opportunityId: 'opp-1',
                opportunityTitle: 'Opp 1',
                providerId: 'prov-1',
                rewardAmount: 1,
                rewardCurrency: 'USD',
                status: 'PENDING_REVIEW',
                isDemoReceipt: false,
                externalPaymentReference: '',
                reconciledBy: '',
                reconciledAt: '',
                rejectionReason: '',
                adminAuditNote: '',
                expiresAt: '2026-04-10T00:00:00.000Z',
                createdAt: '2026-03-10T00:00:02.000Z',
                updatedAt: '2026-03-10T00:00:02.000Z',
              }),
            },
          ];
        }
        return [];
      };

      const queryBuilder = {
        doc: (_id: string) => ({
          get: async () => ({ exists: true, data: () => INITIAL_SITE_SETTINGS }),
        }),
        orderBy: (field: string, direction: 'asc' | 'desc') => {
          if (!qState.orderByField) {
            qState.orderByField = field;
            qState.orderByDirection = direction;
          }
          return queryBuilder;
        },
        startAfter: (cursor: unknown) => {
          qState.startAfterCursor = cursor;
          return queryBuilder;
        },
        limit: (n: number) => {
          qState.limit = n;
          return queryBuilder;
        },
        where: (_field: string, _op: string, val: unknown) => ({
          count: () => ({
            get: async () => {
              if (colName === 'completionReceipts' && val === 'PENDING_REVIEW') {
                return { data: () => ({ count: 42 }) };
              }
              if (colName === 'completionReceipts' && val === 'PENDING_PAYMENT') {
                return { data: () => ({ count: 8 }) };
              }
              if (colName === 'completionReceipts' && val === 'PAID') {
                return { data: () => ({ count: 190 }) };
              }
              if (colName === 'completionReceipts' && val === 'REJECTED') {
                return { data: () => ({ count: 12 }) };
              }
              if (colName === 'completionReceipts' && val === 'EXPIRED') {
                return { data: () => ({ count: 3 }) };
              }
              return { data: () => ({ count: 0 }) };
            },
          }),
        }),
        count: () => ({
          get: async () => {
            const totals: Record<string, number> = {
              taskSessions: 1250,
              taskCompletions: 840,
              completionReceipts: 255,
              securityEvents: 610,
              auditLogs: 480,
            };
            return { data: () => ({ count: totals[colName] ?? 0 }) };
          },
        }),
        get: async () => {
          if (qState.orderByField) {
            recordedQueries.push({ ...qState });
          }
          const docs = makeDocs();
          return { empty: docs.length === 0, docs };
        },
      };

      return queryBuilder;
    },
  } as unknown as Firestore;

  const store = new FirestoreDurableStore(
    mockFirestore,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    {
      rateLimitHmacSecret:
        '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180',
      nodeEnv: 'production',
    }
  );

  const snapshot = await store.getAdminLedgerSnapshot({
    limit: 25,
    sessionsAfterStartedAtMs: 9999,
    receiptsAfterCreatedAt: '2026-03-11T00:00:00.000Z',
  });

  assert.equal(snapshot.queryLimit, 25);
  assert.equal(snapshot.taskSessions.length, 1);
  assert.equal(snapshot.completionReceipts.length, 1);

  // Verify complete dashboard counts come from Firestore count() aggregations rather than bounded array length
  assert.deepEqual(snapshot.ledgerCounts, {
    totalTaskSessions: 1250,
    totalTaskCompletions: 840,
    totalReceipts: 255,
    pendingReceiptsCount: 50,
    approvedReceiptsCount: 0,
    paidReceiptsCount: 190,
    rejectedOrExpiredReceiptsCount: 15,
    totalSecurityEvents: 610,
    totalAuditLogs: 480,
  });

  // Verify exact orderBy fields and limits on each high-volume operational collection
  const byCol = new Map(recordedQueries.map((q) => [q.collection, q]));
  assert.deepEqual(byCol.get('taskSessions'), {
    collection: 'taskSessions',
    orderByField: 'startedAtMs',
    orderByDirection: 'desc',
    startAfterCursor: 9999,
    limit: 25,
  });
  assert.deepEqual(byCol.get('taskCompletions'), {
    collection: 'taskCompletions',
    orderByField: 'completedAt',
    orderByDirection: 'desc',
    limit: 25,
  });
  assert.deepEqual(byCol.get('completionReceipts'), {
    collection: 'completionReceipts',
    orderByField: 'createdAt',
    orderByDirection: 'desc',
    startAfterCursor: '2026-03-11T00:00:00.000Z',
    limit: 25,
  });
  assert.deepEqual(byCol.get('securityEvents'), {
    collection: 'securityEvents',
    orderByField: 'createdAt',
    orderByDirection: 'desc',
    limit: 25,
  });
  assert.deepEqual(byCol.get('auditLogs'), {
    collection: 'auditLogs',
    orderByField: 'createdAt',
    orderByDirection: 'desc',
    limit: 25,
  });
});

// ============================================================================
// 40. PHASE 5D.2 TASK 3: POST /API/ADMIN/ARTICLES RACE-AWARE TRANSACTIONAL SLUG UNIQUENESS WITHOUT FULL LEDGER READ
// ============================================================================
test('Phase 5D.2 (Task 3): POST /api/admin/articles does not call getAdminLedgerSnapshot() and enforces race-aware slug uniqueness inside saveArticle transaction', async () => {
  const tempFile = createTempStoreFilePath('p5d2-article-slug-race');
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';

  const fileStore = new FileBackedTransactionalStore(tempFile, {
    rateLimitHmacSecret: strongSecret,
    nodeEnv: 'production',
  });

  let ledgerSnapshotCallCount = 0;
  const origGetAdminLedgerSnapshot = fileStore.getAdminLedgerSnapshot.bind(fileStore);
  fileStore.getAdminLedgerSnapshot = async (opts) => {
    ledgerSnapshotCallCount += 1;
    return origGetAdminLedgerSnapshot(opts);
  };

  const app = createExpressApp({
    durableStore: fileStore,
    rateLimitHmacSecret: strongSecret,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'valid-admin-token') {
        return {
          uid: 'admin-uid-1',
          email: 'adshrtpro@gmail.com',
          email_verified: true,
        } as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
  });

  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const articleA = {
      id: 'art-race-alpha',
      title: 'Independent Network Security Architecture',
      slug: 'independent-network-security-architecture',
      excerpt: 'Detailed engineering review of zero-trust home segmentation.',
      body: '<p>Comprehensive editorial analysis of network segmentation and firewall baselines.</p>',
      categorySlug: 'technology',
      authorSlug: 'clara-vance',
      tags: ['Security', 'Networking'],
      readingTimeMinutes: 5,
      status: 'PUBLISHED',
      isFeatured: false,
      isDemoContent: false,
      featuredImage: 'preset:tech-architecture',
      imageAlt: 'Network diagram showing zero-trust VLAN boundaries',
      seoTitle: 'Independent Network Security Architecture | Livestyle360',
      metaDescription: 'Detailed engineering review of zero-trust home segmentation.',
      canonicalUrl: 'https://livestyle360.com/article/independent-network-security-architecture',
      editorialNotes: 'Verified primary source.',
    };

    const articleBWithSameSlug = {
      ...articleA,
      id: 'art-race-beta',
      title: 'Conflicting Concurrent Article With Same Slug',
    };

    // Fire two concurrent POST /api/admin/articles requests with different IDs but identical slug
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/admin/articles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': 'valid-admin-token',
        },
        body: JSON.stringify({ article: articleA }),
      }),
      fetch(`${baseUrl}/api/admin/articles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': 'valid-admin-token',
        },
        body: JSON.stringify({ article: articleBWithSameSlug }),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(
      statuses,
      [200, 400],
      'Exactly one concurrent request must succeed (200) and the duplicate slug must be rejected (400)'
    );

    const rejectedRes = resA.status === 400 ? resA : resB;
    const rejectedBody = (await rejectedRes.json()) as { error?: string; code?: string };
    assert.equal(rejectedBody.code, 'DUPLICATE_ARTICLE_SLUG');
    assert.equal(
      ledgerSnapshotCallCount,
      0,
      'POST /api/admin/articles must NOT call durableStore.getAdminLedgerSnapshot()'
    );

    // Updating the winning article with the same ID and same slug must still succeed (200)
    const winnerArticle = resA.status === 200 ? articleA : articleBWithSameSlug;
    const updateRes = await fetch(`${baseUrl}/api/admin/articles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': 'valid-admin-token',
      },
      body: JSON.stringify({
        article: { ...winnerArticle, title: 'Updated Title On Existing Article ID' },
      }),
    });
    assert.equal(updateRes.status, 200);
    assert.equal(ledgerSnapshotCallCount, 0);
  } finally {
    server.close();
    cleanupTempStoreFile(tempFile);
  }

  // Also verify FirestoreDurableStore.saveArticle enforces transactional slug uniqueness via where('slug', '==', slug)
  const storedFirestoreArticles = new Map<string, Article>();
  const mockFirestoreForSaveArticle = {
    collection: (colName: string) => ({
      doc: (id: string) => ({ __col: colName, __id: id }),
      where: (field: string, op: string, value: unknown) => ({
        __col: colName,
        __where: { field, op, value },
      }),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: (target: unknown) => Promise<unknown>;
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const tx = {
        get: async (target: unknown) => {
          const t = target as {
            __col: string;
            __id?: string;
            __where?: { field: string; op: string; value: unknown };
          };
          if (t.__col === 'articles' && t.__where) {
            const matches = [...storedFirestoreArticles.entries()].filter(
              ([, art]) => art.slug === t.__where!.value
            );
            return {
              empty: matches.length === 0,
              docs: matches.map(([id, art]) => ({ id, data: () => art })),
            };
          }
          if (t.__col === 'articles' && t.__id) {
            const found = storedFirestoreArticles.get(t.__id);
            return { exists: Boolean(found), data: () => found };
          }
          return { exists: false, data: () => undefined };
        },
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => {
          if (ref.__col === 'articles') {
            storedFirestoreArticles.set(ref.__id, {
              ...(data as unknown as Article),
              id: ref.__id,
            });
          }
        },
      };
      return fn(tx);
    },
  } as unknown as Firestore;

  const fsStore = new FirestoreDurableStore(
    mockFirestoreForSaveArticle,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'production' }
  );

  await fsStore.saveArticle({
    article: {
      id: 'fs-art-1',
      title: 'First Article',
      slug: 'shared-firestore-slug',
      excerpt: 'Excerpt',
      body: '<p>Body</p>',
      categorySlug: 'technology',
      authorSlug: 'clara-vance',
      tags: ['Tech'],
      readingTimeMinutes: 3,
      status: 'PUBLISHED',
      isFeatured: false,
      isDemoContent: false,
      featuredImage: 'preset:tech-architecture',
      imageAlt: 'Alt text for first article',
      seoTitle: 'SEO',
      metaDescription: 'Desc',
      canonicalUrl: 'https://livestyle360.com/article/shared-firestore-slug',
      editorialNotes: '',
      publishedAt: '2026-03-10T00:00:00.000Z',
      createdAt: '2026-03-10T00:00:00.000Z',
      updatedAt: '2026-03-10T00:00:00.000Z',
    },
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1773100800000,
  });

  await assert.rejects(
    async () => {
      await fsStore.saveArticle({
        article: {
          id: 'fs-art-2',
          title: 'Second Article With Duplicate Slug',
          slug: 'shared-firestore-slug',
          excerpt: 'Excerpt',
          body: '<p>Body</p>',
          categorySlug: 'technology',
          authorSlug: 'clara-vance',
          tags: ['Tech'],
          readingTimeMinutes: 3,
          status: 'DRAFT',
          isFeatured: false,
          isDemoContent: false,
          featuredImage: 'preset:tech-architecture',
          imageAlt: 'Alt text for second article',
          seoTitle: 'SEO',
          metaDescription: 'Desc',
          canonicalUrl: 'https://livestyle360.com/article/shared-firestore-slug',
          editorialNotes: '',
          publishedAt: '2026-03-10T00:00:00.000Z',
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
        },
        adminUid: 'admin-1',
        adminEmail: 'adshrtpro@gmail.com',
        nowMs: 1773100801000,
      });
    },
    (err: Error & { code?: string }) => err.code === 'DUPLICATE_ARTICLE_SLUG'
  );
});

// ============================================================================
// 41. PHASE 5D.2 TASK 4: PUBLIC EDITORIAL SNAPSHOT DIRECT FIRESTORE STATUS == 'PUBLISHED' FILTER
// ============================================================================
test('Phase 5D.2 (Task 4): FirestoreDurableStore.getPublicEditorialSnapshot filters articles by status == PUBLISHED directly in Firestore', async () => {
  const recordedArticleWhereClauses: { field: string; op: string; value: unknown }[] = [];

  const allArticlesInDb: Article[] = [
    {
      id: 'pub-art-1',
      title: 'Published Editorial Guide',
      slug: 'published-editorial-guide',
      excerpt: 'Published excerpt',
      body: '<p>Published content</p>',
      categorySlug: 'technology',
      authorSlug: 'clara-vance',
      tags: ['Tech'],
      readingTimeMinutes: 4,
      status: 'PUBLISHED',
      isFeatured: true,
      isDemoContent: false,
      featuredImage: 'preset:tech-architecture',
      imageAlt: 'Published alt',
      seoTitle: 'Published Editorial Guide | Livestyle360',
      metaDescription: 'Published excerpt',
      canonicalUrl: 'https://livestyle360.com/article/published-editorial-guide',
      editorialNotes: 'Internal private note that must be stripped',
      publishedAt: '2026-03-10T00:00:00.000Z',
      createdAt: '2026-03-10T00:00:00.000Z',
      updatedAt: '2026-03-10T00:00:00.000Z',
    },
    {
      id: 'draft-art-2',
      title: 'Unpublished Draft Article',
      slug: 'unpublished-draft-article',
      excerpt: 'Draft excerpt',
      body: '<p>Draft content</p>',
      categorySlug: 'technology',
      authorSlug: 'clara-vance',
      tags: ['Tech'],
      readingTimeMinutes: 4,
      status: 'DRAFT',
      isFeatured: false,
      isDemoContent: false,
      featuredImage: 'preset:tech-architecture',
      imageAlt: 'Draft alt',
      seoTitle: 'Draft',
      metaDescription: 'Draft',
      canonicalUrl: 'https://livestyle360.com/article/unpublished-draft-article',
      editorialNotes: 'Draft note',
      publishedAt: '2026-03-10T00:00:00.000Z',
      createdAt: '2026-03-10T00:00:00.000Z',
      updatedAt: '2026-03-10T00:00:00.000Z',
    },
  ];

  const mockFirestoreForEditorial = {
    collection: (colName: string) => ({
      doc: (_id: string) => ({
        get: async () => ({ exists: true, data: () => INITIAL_SITE_SETTINGS }),
      }),
      where: (field: string, op: string, value: unknown) => {
        if (colName === 'articles') {
          recordedArticleWhereClauses.push({ field, op, value });
        }
        return {
          get: async () => {
            const matching = allArticlesInDb.filter(
              (a) => (a as unknown as Record<string, unknown>)[field] === value
            );
            return {
              empty: matching.length === 0,
              docs: matching.map((a) => ({ id: a.id, data: () => a })),
            };
          },
        };
      },
      get: async () => {
        if (colName === 'articles') {
          assert.fail(
            'getPublicEditorialSnapshot must use .where("status", "==", "PUBLISHED") instead of unfiltered collection("articles").get()'
          );
        }
        return { empty: true, docs: [] };
      },
    }),
  } as unknown as Firestore;

  const store = new FirestoreDurableStore(
    mockFirestoreForEditorial,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    {
      rateLimitHmacSecret:
        '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180',
      nodeEnv: 'production',
    }
  );

  const snapshot = await store.getPublicEditorialSnapshot();
  assert.deepEqual(recordedArticleWhereClauses, [
    { field: 'status', op: '==', value: 'PUBLISHED' },
  ]);
  assert.equal(snapshot.articles.length, 1);
  assert.equal(snapshot.articles[0]!.id, 'pub-art-1');
  assert.equal(
    snapshot.articles[0]!.editorialNotes,
    '',
    'Private editorialNotes must remain stripped from public editorial snapshot'
  );
});

// ============================================================================
// 42. PHASE 5D.3 TASK 3: STABLE TIE-BREAKER PAGINATION WITH IDENTICAL TIMESTAMPS
// ============================================================================
test('Phase 5D.3 (Task 3): getAdminLedgerSnapshot deterministic tie-breaker pagination never skips or duplicates documents with identical timestamps', async () => {
  const tempFile = createTempStoreFilePath('p5d3-tiebreaker-pagination');
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';

  try {
    const store = new FileBackedTransactionalStore(tempFile, {
      rateLimitHmacSecret: strongSecret,
      seedActiveTestCatalog: true,
      nodeEnv: 'development',
    });

    // Seed 5 sessions and 5 receipts that ALL share the exact same timestamp (t = 1_780_000_000_000)
    const identicalStartMs = 1_780_000_000_000;
    const identicalVerifyMs = identicalStartMs + 65_000;

    for (let i = 1; i <= 5; i += 1) {
      const started = await store.startTaskSession({
        opportunityId: 'opp-2026-digital-budget-study',
        participantSessionKey: `participant-identical-ts-${i}`,
        trafficSource: 'DIRECT',
        nowMs: identicalStartMs,
      });
      assert.equal(started.eligible, true);
      if (started.eligible) {
        const verified = await store.verifyTaskSessionAndIssueReceipt({
          sessionId: started.session.sessionId,
          submittedAnswer: '42%',
          timerCompletedOnly: false,
          nowMs: identicalVerifyMs,
        });
        assert.equal(verified.outcome, 'VERIFIED');
      }
    }

    // Paginate sessions 2 at a time using composite (startedAtMs, sessionId) cursor
    const collectedSessionIds: string[] = [];
    const collectedReceiptIds: string[] = [];

    const page1 = await store.getAdminLedgerSnapshot({ limit: 2 });
    assert.equal(page1.ledgerCounts?.totalTaskSessions, 5);
    assert.equal(page1.ledgerCounts?.totalReceipts, 5);
    assert.equal(page1.taskSessions.length, 2);
    assert.equal(page1.completionReceipts.length, 2);
    collectedSessionIds.push(...page1.taskSessions.map((s) => s.sessionId));
    collectedReceiptIds.push(...page1.completionReceipts.map((r) => r.receiptId));

    const lastSess1 = page1.taskSessions[page1.taskSessions.length - 1]!;
    const lastRec1 = page1.completionReceipts[page1.completionReceipts.length - 1]!;

    const page2 = await store.getAdminLedgerSnapshot({
      limit: 2,
      sessionsAfterStartedAtMs: lastSess1.startedAtMs,
      sessionsAfterId: lastSess1.sessionId,
      receiptsAfterCreatedAt: lastRec1.createdAt,
      receiptsAfterId: lastRec1.receiptId,
    });
    assert.equal(page2.ledgerCounts?.totalTaskSessions, 5, 'Full-database counts must remain 5 on page 2');
    assert.equal(page2.taskSessions.length, 2, 'Page 2 must return the next 2 records with identical timestamp');
    assert.equal(page2.completionReceipts.length, 2);
    collectedSessionIds.push(...page2.taskSessions.map((s) => s.sessionId));
    collectedReceiptIds.push(...page2.completionReceipts.map((r) => r.receiptId));

    const lastSess2 = page2.taskSessions[page2.taskSessions.length - 1]!;
    const lastRec2 = page2.completionReceipts[page2.completionReceipts.length - 1]!;

    const page3 = await store.getAdminLedgerSnapshot({
      limit: 2,
      sessionsAfterStartedAtMs: lastSess2.startedAtMs,
      sessionsAfterId: lastSess2.sessionId,
      receiptsAfterCreatedAt: lastRec2.createdAt,
      receiptsAfterId: lastRec2.receiptId,
    });
    assert.equal(page3.taskSessions.length, 1, 'Page 3 must return the final 5th record');
    assert.equal(page3.completionReceipts.length, 1);
    collectedSessionIds.push(...page3.taskSessions.map((s) => s.sessionId));
    collectedReceiptIds.push(...page3.completionReceipts.map((r) => r.receiptId));

    // Verify all 5 distinct session IDs and receipt IDs were returned in strict descending order with zero duplicates or omissions
    assert.equal(new Set(collectedSessionIds).size, 5, 'All 5 sessions with identical timestamp must be visited without omission or duplication');
    assert.equal(new Set(collectedReceiptIds).size, 5, 'All 5 receipts with identical timestamp must be visited without omission or duplication');

    const sortedExpectedSessions = [...collectedSessionIds].sort((a, b) => b.localeCompare(a));
    assert.deepEqual(collectedSessionIds, sortedExpectedSessions);
  } finally {
    cleanupTempStoreFile(tempFile);
  }
});

// ============================================================================
// 43. PHASE 5D.3 TASK 4: ATOMIC ARTICLE SLUG RESERVATIONS (CONCURRENCY, RENAME, IDEMPOTENCY, DELETE, RETRY)
// ============================================================================
test('Phase 5D.3 (Task 4): articleSlugReservations enforces deterministic slug uniqueness across concurrent creates, slug updates, idempotent saves, deletes, and transaction retries', async () => {
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';

  // Build an optimistic-concurrency Firestore transaction mock that enforces:
  // 1. All tx.get() calls must happen before any tx.set() or tx.delete() call (Firestore read-before-write rule)
  // 2. Document version tracking per collection/docId so concurrent transactions modifying the same doc (e.g. articleSlugReservations/{slug})
  //    abort and retry just like live Cloud Firestore transactions.
  const collections = new Map<string, Map<string, { version: number; data: Record<string, unknown> }>>();
  const getColMap = (colName: string) => {
    let map = collections.get(colName);
    if (!map) {
      map = new Map();
      collections.set(colName, map);
    }
    return map;
  };

  let simulatedTransientFailureRemaining = 0;
  let totalTransactionAttempts = 0;

  const mockOptimisticFirestore = {
    collection: (colName: string) => ({
      doc: (id: string) => ({ __col: colName, __id: id }),
      where: (field: string, op: string, value: unknown) => ({
        __col: colName,
        __where: { field, op, value },
      }),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: (target: unknown) => Promise<unknown>;
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => void;
        delete: (ref: { __col: string; __id: string }) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const maxAttempts = 5;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        totalTransactionAttempts += 1;
        let writeStarted = false;
        const readVersions = new Map<string, number>();
        const stagedWrites: {
          type: 'set' | 'delete';
          col: string;
          id: string;
          data?: Record<string, unknown>;
        }[] = [];

        const tx = {
          get: async (target: unknown) => {
            if (writeStarted) {
              throw new Error(
                'Firestore transactions require all reads to be executed before all writes.'
              );
            }
            // Yield a microtask so concurrent transactions interleave their read phases
            await new Promise((r) => setImmediate(r));
            const t = target as {
              __col: string;
              __id?: string;
              __where?: { field: string; op: string; value: unknown };
            };
            const colMap = getColMap(t.__col);
            if (t.__where) {
              const matches = [...colMap.entries()].filter(
                ([, entry]) => entry.data[t.__where!.field] === t.__where!.value
              );
              return {
                empty: matches.length === 0,
                docs: matches.map(([id, entry]) => ({ id, data: () => ({ ...entry.data }) })),
              };
            }
            const docKey = `${t.__col}/${t.__id}`;
            const existing = colMap.get(t.__id!);
            readVersions.set(docKey, existing ? existing.version : 0);
            return {
              exists: Boolean(existing),
              data: () => (existing ? { ...existing.data } : undefined),
            };
          },
          set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => {
            writeStarted = true;
            stagedWrites.push({ type: 'set', col: ref.__col, id: ref.__id, data: { ...data } });
          },
          delete: (ref: { __col: string; __id: string }) => {
            writeStarted = true;
            stagedWrites.push({ type: 'delete', col: ref.__col, id: ref.__id });
          },
        };

        const result = await fn(tx);

        if (simulatedTransientFailureRemaining > 0) {
          simulatedTransientFailureRemaining -= 1;
          continue; // Retry transaction
        }

        // Check optimistic concurrency versions for all read documents
        let versionConflict = false;
        for (const [docKey, readVer] of readVersions.entries()) {
          const [colName, docId] = docKey.split('/');
          const currentEntry = getColMap(colName!).get(docId!);
          const currentVer = currentEntry ? currentEntry.version : 0;
          if (currentVer !== readVer) {
            versionConflict = true;
            break;
          }
        }
        if (versionConflict) {
          if (attempt === maxAttempts) {
            throw new Error('Transaction aborted after maximum optimistic concurrency retries');
          }
          continue;
        }

        // Commit staged writes atomically
        for (const w of stagedWrites) {
          const colMap = getColMap(w.col);
          const prev = colMap.get(w.id);
          const nextVer = (prev ? prev.version : 0) + 1;
          if (w.type === 'set') {
            colMap.set(w.id, { version: nextVer, data: w.data! });
          } else {
            colMap.delete(w.id);
          }
        }
        return result;
      }
      throw new Error('Unreachable transaction loop exit');
    },
  } as unknown as Firestore;

  const fsStore = new FirestoreDurableStore(
    mockOptimisticFirestore,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'production' }
  );

  const makeArticle = (id: string, slug: string, title: string): Article => ({
    id,
    title,
    slug,
    excerpt: 'Editorial excerpt for slug reservation testing.',
    body: '<p>Editorial body content for slug reservation testing.</p>',
    categorySlug: 'technology',
    authorSlug: 'clara-vance',
    tags: ['Security'],
    readingTimeMinutes: 4,
    status: 'PUBLISHED',
    isFeatured: false,
    isDemoContent: false,
    featuredImage: 'preset:tech-architecture',
    imageAlt: 'Diagram of slug reservation architecture',
    seoTitle: `${title} | Livestyle360`,
    metaDescription: 'Editorial excerpt for slug reservation testing.',
    canonicalUrl: `https://livestyle360.com/article/${slug}`,
    editorialNotes: '',
    publishedAt: '2026-03-10T00:00:00.000Z',
    createdAt: '2026-03-10T00:00:00.000Z',
    updatedAt: '2026-03-10T00:00:00.000Z',
  });

  // Case 1: Two admins creating different articles with the same slug simultaneously
  const [concurrentA, concurrentB] = await Promise.allSettled([
    fsStore.saveArticle({
      article: makeArticle('art-concurrent-1', 'shared-atomic-slug', 'Admin One Article'),
      adminUid: 'admin-1',
      adminEmail: 'adshrtpro@gmail.com',
      nowMs: 1_780_000_000_000,
    }),
    fsStore.saveArticle({
      article: makeArticle('art-concurrent-2', 'shared-atomic-slug', 'Admin Two Article'),
      adminUid: 'admin-2',
      adminEmail: 'adshrtpro@gmail.com',
      nowMs: 1_780_000_000_000,
    }),
  ]);

  const fulfilled = [concurrentA, concurrentB].filter((r) => r.status === 'fulfilled');
  const rejected = [concurrentA, concurrentB].filter(
    (r): r is PromiseRejectedResult => r.status === 'rejected'
  );
  assert.equal(fulfilled.length, 1, 'Exactly one simultaneous create must succeed');
  assert.equal(rejected.length, 1, 'The conflicting simultaneous create must fail');
  assert.equal((rejected[0]!.reason as { code?: string }).code, 'DUPLICATE_ARTICLE_SLUG');

  const winnerId =
    concurrentA.status === 'fulfilled' ? 'art-concurrent-1' : 'art-concurrent-2';
  const slugReservationsMap = getColMap('articleSlugReservations');
  assert.equal(slugReservationsMap.get('shared-atomic-slug')?.data.articleId, winnerId);

  // Case 3: Saving the winning article again without changing its slug succeeds idempotently
  const savedUnchanged = await fsStore.saveArticle({
    article: makeArticle(winnerId, 'shared-atomic-slug', 'Updated Title Same Slug'),
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_005_000,
  });
  assert.equal(savedUnchanged.article.title, 'Updated Title Same Slug');
  assert.equal(slugReservationsMap.get('shared-atomic-slug')?.data.articleId, winnerId);

  // Case 2: Changing an existing article's slug releases the old slug reservation and reserves the new slug
  const renamed = await fsStore.saveArticle({
    article: makeArticle(winnerId, 'renamed-atomic-slug', 'Renamed Slug Article'),
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_010_000,
  });
  assert.equal(renamed.article.slug, 'renamed-atomic-slug');
  assert.equal(
    slugReservationsMap.has('shared-atomic-slug'),
    false,
    'Old slug reservation must be deleted when article changes slug'
  );
  assert.equal(slugReservationsMap.get('renamed-atomic-slug')?.data.articleId, winnerId);

  // Now another article can claim the released 'shared-atomic-slug'
  const loserId = winnerId === 'art-concurrent-1' ? 'art-concurrent-2' : 'art-concurrent-1';
  const claimedOldSlug = await fsStore.saveArticle({
    article: makeArticle(loserId, 'shared-atomic-slug', 'Reclaimed Released Slug'),
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_015_000,
  });
  assert.equal(claimedOldSlug.article.slug, 'shared-atomic-slug');
  assert.equal(slugReservationsMap.get('shared-atomic-slug')?.data.articleId, loserId);

  // Case 4: Deleting an article releases its slug reservation so a new article can reuse the slug
  await fsStore.deleteArticle({
    articleId: winnerId,
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_020_000,
  });
  assert.equal(
    slugReservationsMap.has('renamed-atomic-slug'),
    false,
    'Deleting an article must delete its articleSlugReservations document'
  );

  const reusedAfterDelete = await fsStore.saveArticle({
    article: makeArticle('art-reused-3', 'renamed-atomic-slug', 'Article Reusing Deleted Slug'),
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_025_000,
  });
  assert.equal(reusedAfterDelete.article.id, 'art-reused-3');
  assert.equal(slugReservationsMap.get('renamed-atomic-slug')?.data.articleId, 'art-reused-3');

  // Case 5: Failed write / transient transaction retry preserves atomic consistency
  const attemptsBeforeRetryTest = totalTransactionAttempts;
  simulatedTransientFailureRemaining = 1;
  const retriedSave = await fsStore.saveArticle({
    article: makeArticle('art-retry-4', 'retried-transaction-slug', 'Retried Transaction Article'),
    adminUid: 'admin-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_780_000_030_000,
  });
  assert.equal(retriedSave.article.slug, 'retried-transaction-slug');
  assert.equal(
    totalTransactionAttempts,
    attemptsBeforeRetryTest + 2,
    'Transaction must retry cleanly after transient commit failure'
  );
  assert.equal(slugReservationsMap.get('retried-transaction-slug')?.data.articleId, 'art-retry-4');
});

// ============================================================================
// 44. PHASE 5D.3 TASK 1 & TASK 2: COLLECTION AND COMPOSITE INDEX RECONCILIATION
// ============================================================================
test('Phase 5D.3 (Task 1 & Task 2): firestore.rules, firebase-blueprint.json, and firestore.indexes.json are reconciled with durableStore.ts', () => {
  const rootDir = process.cwd();
  const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const draftRulesSrc = fs.readFileSync(path.join(rootDir, 'DRAFT_firestore.rules'), 'utf8');
  const blueprint = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8')
  ) as { firestore: Record<string, unknown> };
  const indexesConfig = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'firestore.indexes.json'), 'utf8')
  ) as {
    indexes: {
      collectionGroup: string;
      queryScope: string;
      fields: { fieldPath: string; order: string }[];
    }[];
  };

  assert.equal(rulesSrc.includes('match /articleSlugReservations/{slug}'), true);
  assert.equal(draftRulesSrc.includes('match /articleSlugReservations/{slug}'), true);
  assert.equal( Boolean(blueprint.firestore['/articleSlugReservations/{slug}']), true);

  // Verify firestore.indexes.json has 7 composite indexes and zero single-field indexes
  assert.equal(indexesConfig.indexes.length, 7);
  for (const idx of indexesConfig.indexes) {
    assert.equal(
      idx.fields.length >= 2,
      true,
      `Every entry in firestore.indexes.json must be a multi-field composite index (found ${idx.collectionGroup} with ${idx.fields.length} field)`
    );
  }
});

// ============================================================================
// 45. PHASE 5D.5 TASK 1 (H-01) & TASK 2 (M-01): SPA SHELL & SECURE COOKIE IN STAGING & PRODUCTION
// ============================================================================
test('Phase 5D.5 (Task 1 & Task 2): serveSpaShell serves dist/index.html and setSignedParticipantCookieHeader sets Secure in both staging and production', async () => {
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';
  const prevNodeEnv = process.env.NODE_ENV;
  const distDir = path.join(process.cwd(), 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const hadDistIndex = fs.existsSync(distIndexPath);
  const originalDistIndex = hadDistIndex ? fs.readFileSync(distIndexPath, 'utf8') : null;

  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }
  const distMarker = '<!-- LS360_COMPILED_DIST_INDEX_MARKER_5D5 -->';
  fs.writeFileSync(
    distIndexPath,
    `<!doctype html><html><head><title>Livestyle360 Dist</title></head><body>${distMarker}<div id="root"></div><script type="module" src="/assets/index-built.js"></script></body></html>`,
    'utf8'
  );

  const tempFile = createTempStoreFilePath('p5d5-spa-cookie');
  try {
    const store = new FileBackedTransactionalStore(tempFile, {
      rateLimitHmacSecret: strongSecret,
      nodeEnv: 'development',
      allowEditorialSeedFallback: true,
    });

    // 1. Verify direct unit behavior of setSignedParticipantCookieHeader across environments when req.secure === false and TRUSTED_PROXY_HOPS=0
    for (const envName of ['staging', 'production'] as const) {
      process.env.NODE_ENV = envName;
      let capturedSetCookie = '';
      const fakeReq = { secure: false } as unknown as Parameters<
        typeof setSignedParticipantCookieHeader
      >[0];
      const fakeRes = {
        setHeader: (name: string, val: string) => {
          if (name.toLowerCase() === 'set-cookie') {
            capturedSetCookie = val;
          }
        },
      } as unknown as Parameters<typeof setSignedParticipantCookieHeader>[1];

      setSignedParticipantCookieHeader(fakeReq, fakeRes, 'pid-unit-check-1234', strongSecret);
      assert.equal(
        capturedSetCookie.includes('HttpOnly'),
        true,
        `Cookie in ${envName} must include HttpOnly`
      );
      assert.equal(
        capturedSetCookie.includes('SameSite=Lax'),
        true,
        `Cookie in ${envName} must include SameSite=Lax`
      );
      assert.equal(
        capturedSetCookie.includes('Secure'),
        true,
        `Cookie in ${envName} must include Secure even when req.secure is false (TRUSTED_PROXY_HOPS=0)`
      );
    }

    // In development with req.secure === false, Secure is not forced
    process.env.NODE_ENV = 'development';
    let devCookie = '';
    setSignedParticipantCookieHeader(
      { secure: false } as unknown as Parameters<typeof setSignedParticipantCookieHeader>[0],
      {
        setHeader: (_name: string, val: string) => {
          devCookie = val;
        },
      } as unknown as Parameters<typeof setSignedParticipantCookieHeader>[1],
      'pid-unit-check-dev',
      strongSecret
    );
    assert.equal(devCookie.includes('HttpOnly'), true);
    assert.equal(devCookie.includes('SameSite=Lax'), true);
    assert.equal(devCookie.includes('Secure'), false);

    // 2. Verify HTTP routes for /article/:slug, /category/:slug, and /authors/:slug in staging, production, and development
    const app = createExpressApp({
      durableStore: store,
      rateLimitHmacSecret: strongSecret,
      trustProxyHops: 0,
    });
    const server = app.listen(0);
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const publishedArticleSlug = INITIAL_ARTICLES.find((a) => a.status === 'PUBLISHED')!.slug;

      for (const deployedEnv of ['staging', 'production'] as const) {
        process.env.NODE_ENV = deployedEnv;

        // Valid published article route serves dist/index.html with HTTP 200
        const artOkRes = await fetch(`${baseUrl}/article/${publishedArticleSlug}`);
        assert.equal(artOkRes.status, 200);
        const artOkHtml = await artOkRes.text();
        assert.equal(
          artOkHtml.includes(distMarker),
          true,
          `/article/:slug in NODE_ENV=${deployedEnv} must serve dist/index.html`
        );
        assert.equal(artOkHtml.includes('/src/main.tsx'), false);

        // Non-existent article slug serves dist/index.html with HTTP 404
        const art404Res = await fetch(`${baseUrl}/article/non-existent-slug-5d5`);
        assert.equal(art404Res.status, 404);
        const art404Html = await art404Res.text();
        assert.equal(
          art404Html.includes(distMarker),
          true,
          `404 /article/:slug in NODE_ENV=${deployedEnv} must serve dist/index.html`
        );

        // /category/:slug and /authors/:slug serve dist/index.html with HTTP 200
        const catRes = await fetch(`${baseUrl}/category/technology`);
        assert.equal(catRes.status, 200);
        const catHtml = await catRes.text();
        assert.equal(
          catHtml.includes(distMarker),
          true,
          `/category/:slug in NODE_ENV=${deployedEnv} must serve dist/index.html`
        );

        const authorRes = await fetch(`${baseUrl}/authors/clara-vance`);
        assert.equal(authorRes.status, 200);
        const authorHtml = await authorRes.text();
        assert.equal(
          authorHtml.includes(distMarker),
          true,
          `/authors/:slug in NODE_ENV=${deployedEnv} must serve dist/index.html`
        );
      }

      // In development, serveSpaShell serves root index.html
      process.env.NODE_ENV = 'development';
      const devArtRes = await fetch(`${baseUrl}/article/${publishedArticleSlug}`);
      assert.equal(devArtRes.status, 200);
      const devArtHtml = await devArtRes.text();
      assert.equal(
        devArtHtml.includes(distMarker),
        false,
        '/article/:slug in NODE_ENV=development must serve root index.html'
      );
      assert.equal(devArtHtml.includes('/src/main.tsx'), true);
    } finally {
      server.close();
    }
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (hadDistIndex && originalDistIndex !== null) {
      fs.writeFileSync(distIndexPath, originalDistIndex, 'utf8');
    } else if (!hadDistIndex && fs.existsSync(distIndexPath)) {
      fs.unlinkSync(distIndexPath);
    }
    cleanupTempStoreFile(tempFile);
  }
});

// ============================================================================
// 46. PHASE 5D.5 TASK 3 (M-02): DAILY OPPORTUNITY LIMIT COUNTING & CONCURRENCY
// ============================================================================
test('Phase 5D.5 (Task 3 / M-02): Daily opportunity limit counting excludes EXPIRED, stale IN_PROGRESS, FAILED, and CANCELLED sessions across both stores and enforces dailyLimit under concurrency', async () => {
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';
  const baseNowMs = 1_785_000_000_000;
  const oneDayAgoMs = baseNowMs - 24 * 60 * 60 * 1000;

  // 1. Direct predicate unit tests for isSessionCountingTowardDailyLimit
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'EXPIRED', expiresAtMs: baseNowMs + 600_000 },
      oneDayAgoMs,
      baseNowMs
    ),
    false,
    'EXPIRED session must not consume daily limit'
  );
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'IN_PROGRESS', expiresAtMs: baseNowMs },
      oneDayAgoMs,
      baseNowMs
    ),
    false,
    'Stale IN_PROGRESS session (nowMs >= expiresAtMs) must not consume daily limit'
  );
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'IN_PROGRESS', expiresAtMs: baseNowMs + 1 },
      oneDayAgoMs,
      baseNowMs
    ),
    true,
    'Valid IN_PROGRESS session (nowMs < expiresAtMs) must consume daily limit'
  );
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'FAILED', expiresAtMs: baseNowMs + 600_000 },
      oneDayAgoMs,
      baseNowMs
    ),
    false,
    'FAILED session must not consume daily limit'
  );
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'CANCELLED', expiresAtMs: baseNowMs + 600_000 },
      oneDayAgoMs,
      baseNowMs
    ),
    false,
    'CANCELLED session must not consume daily limit'
  );
  assert.equal(
    isSessionCountingTowardDailyLimit(
      { startedAtMs: baseNowMs - 60_000, status: 'VERIFIED', expiresAtMs: baseNowMs - 10_000 },
      oneDayAgoMs,
      baseNowMs
    ),
    true,
    'VERIFIED session within 24h window must consume daily limit'
  );

  // 2. End-to-end behavioral consistency across FileBackedTransactionalStore and FirestoreDurableStore
  const oppId = 'opp-2026-digital-budget-study';
  const tempFile = createTempStoreFilePath('p5d5-daily-limit');

  try {
    const fileStore = new FileBackedTransactionalStore(tempFile, {
      rateLimitHmacSecret: strongSecret,
      seedActiveTestCatalog: true,
      nodeEnv: 'development',
    });

    // Configure opp-2026-digital-budget-study with dailyLimit = 2
    const seededSnap = await fileStore.getAdminLedgerSnapshot();
    const targetOpp = seededSnap.opportunities.find((o) => o.opportunityId === oppId)!;
    const oppWithLimit2: SponsoredOpportunity = {
      ...targetOpp,
      dailyLimit: 2,
    };
    await fileStore.syncAdminConfig({
      opportunities: [oppWithLimit2],
      auditNote: 'Set dailyLimit=2 for M-02 regression test.',
      adminUid: 'admin-1',
      adminEmail: 'adshrtpro@gmail.com',
      nowMs: baseNowMs,
    });

    // Build an optimistic-concurrency FirestoreDurableStore with the exact same siteSettings, provider, and opportunity (dailyLimit = 2)
    const fsCols = new Map<string, Map<string, { version: number; data: Record<string, unknown> }>>();
    const getFsCol = (name: string) => {
      let m = fsCols.get(name);
      if (!m) {
        m = new Map();
        fsCols.set(name, m);
      }
      return m;
    };

    getFsCol('siteSettings').set('global', {
      version: 1,
      data: { ...seededSnap.siteSettings, sponsoredSubsystemEnabled: true },
    });
    for (const p of seededSnap.providers) {
      getFsCol('providerRegistry').set(p.providerId, { version: 1, data: { ...p } });
    }
    getFsCol('sponsoredOpportunities').set(oppId, {
      version: 1,
      data: { ...oppWithLimit2 },
    });

    const mockFirestoreForDailyLimit = {
      collection: (colName: string) => ({
        doc: (id: string) => ({ __col: colName, __id: id }),
        where: (field: string, op: string, value: unknown) => ({
          __col: colName,
          __wheres: [{ field, op, value }],
          where(f2: string, op2: string, val2: unknown) {
            return {
              __col: colName,
              __wheres: [...this.__wheres, { field: f2, op: op2, value: val2 }],
            };
          },
        }),
      }),
      runTransaction: async <T>(
        fn: (tx: {
          get: (target: unknown) => Promise<unknown>;
          set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => void;
        }) => Promise<T>
      ): Promise<T> => {
        for (let attempt = 1; attempt <= 8; attempt += 1) {
          const readVersions = new Map<string, number>();
          let collectionSignalVersion = 0;
          for (const [, entry] of getFsCol('taskSessions')) {
            collectionSignalVersion += entry.version;
          }
          const stagedSets: { col: string; id: string; data: Record<string, unknown> }[] = [];

          const tx = {
            get: async (target: unknown) => {
              await new Promise((r) => setImmediate(r));
              const t = target as {
                __col: string;
                __id?: string;
                __wheres?: { field: string; op: string; value: unknown }[];
              };
              const colMap = getFsCol(t.__col);
              if (t.__wheres) {
                const matches = [...colMap.entries()].filter(([, entry]) =>
                  t.__wheres!.every((w) => {
                    const v = entry.data[w.field];
                    if (w.op === '==') return v === w.value;
                    if (w.op === '>=') return Number(v) >= Number(w.value);
                    return false;
                  })
                );
                return {
                  empty: matches.length === 0,
                  docs: matches.map(([id, entry]) => ({ id, data: () => ({ ...entry.data }) })),
                };
              }
              const key = `${t.__col}/${t.__id}`;
              const existing = colMap.get(t.__id!);
              readVersions.set(key, existing ? existing.version : 0);
              return {
                exists: Boolean(existing),
                data: () => (existing ? { ...existing.data } : undefined),
              };
            },
            set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => {
              stagedSets.push({ col: ref.__col, id: ref.__id, data: { ...data } });
            },
          };

          const res = await fn(tx);

          // Check optimistic concurrency across read docs and taskSessions query set
          let currentSessionSignal = 0;
          for (const [, entry] of getFsCol('taskSessions')) {
            currentSessionSignal += entry.version;
          }
          let conflict = currentSessionSignal !== collectionSignalVersion;
          if (!conflict) {
            for (const [docKey, ver] of readVersions.entries()) {
              const [cName, dId] = docKey.split('/');
              const cur = getFsCol(cName!).get(dId!);
              if ((cur ? cur.version : 0) !== ver) {
                conflict = true;
                break;
              }
            }
          }
          if (conflict) {
            if (attempt === 8) throw new Error('Max retries exceeded');
            continue;
          }
          for (const w of stagedSets) {
            const colMap = getFsCol(w.col);
            const prev = colMap.get(w.id);
            colMap.set(w.id, { version: (prev ? prev.version : 0) + 1, data: w.data });
          }
          return res;
        }
        throw new Error('Unreachable');
      },
    } as unknown as Firestore;

    const fsStore = new FirestoreDurableStore(
      mockFirestoreForDailyLimit,
      'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
      { rateLimitHmacSecret: strongSecret, nodeEnv: 'development' }
    );

    // Seed identical non-counting sessions into BOTH stores (EXPIRED, FAILED, CANCELLED, and stale IN_PROGRESS)
    const nowIso = new Date(baseNowMs).toISOString();
    const nonCountingSessions: TaskSession[] = [
      {
        sessionId: 'sess-expired-1',
        opportunityId: oppId,
        opportunitySlug: oppWithLimit2.slug,
        opportunityTitle: oppWithLimit2.title,
        providerId: oppWithLimit2.providerId,
        participantSessionKey: 'pid-exp-1',
        trafficSource: 'DIRECT',
        status: 'EXPIRED',
        verificationMethod: oppWithLimit2.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: baseNowMs - 120_000,
        expiresAtMs: baseNowMs - 10_000,
        verifiedAt: '',
        receiptId: '',
        failureReason: 'Session expired',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        sessionId: 'sess-stale-inprogress-2',
        opportunityId: oppId,
        opportunitySlug: oppWithLimit2.slug,
        opportunityTitle: oppWithLimit2.title,
        providerId: oppWithLimit2.providerId,
        participantSessionKey: 'pid-stale-2',
        trafficSource: 'DIRECT',
        status: 'IN_PROGRESS',
        verificationMethod: oppWithLimit2.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: baseNowMs - 2_000_000,
        expiresAtMs: baseNowMs - 1_000, // Stale: nowMs >= expiresAtMs
        verifiedAt: '',
        receiptId: '',
        failureReason: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        sessionId: 'sess-failed-3',
        opportunityId: oppId,
        opportunitySlug: oppWithLimit2.slug,
        opportunityTitle: oppWithLimit2.title,
        providerId: oppWithLimit2.providerId,
        participantSessionKey: 'pid-fail-3',
        trafficSource: 'DIRECT',
        status: 'FAILED',
        verificationMethod: oppWithLimit2.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: baseNowMs - 90_000,
        expiresAtMs: baseNowMs + 600_000,
        verifiedAt: '',
        receiptId: '',
        failureReason: 'Wrong comprehension answer',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        sessionId: 'sess-cancelled-4',
        opportunityId: oppId,
        opportunitySlug: oppWithLimit2.slug,
        opportunityTitle: oppWithLimit2.title,
        providerId: oppWithLimit2.providerId,
        participantSessionKey: 'pid-cancel-4',
        trafficSource: 'DIRECT',
        status: 'CANCELLED',
        verificationMethod: oppWithLimit2.verificationMethod,
        minimumDwellSeconds: 15,
        startedAtMs: baseNowMs - 80_000,
        expiresAtMs: baseNowMs + 600_000,
        verifiedAt: '',
        receiptId: '',
        failureReason: 'Cancelled by participant',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    // Write non-counting sessions to disk store and mock Firestore store
    const rawDisk = JSON.parse(fs.readFileSync(tempFile, 'utf8')) as {
      taskSessions: Record<string, TaskSession>;
    };
    for (const s of nonCountingSessions) {
      rawDisk.taskSessions[s.sessionId] = s;
      getFsCol('taskSessions').set(s.sessionId, { version: 1, data: { ...s } });
    }
    fs.writeFileSync(tempFile, JSON.stringify(rawDisk, null, 2), 'utf8');

    // Despite 4 recent sessions (EXPIRED, stale IN_PROGRESS, FAILED, CANCELLED), activeTodayCount is 0!
    // Firing 4 concurrent startTaskSession calls against dailyLimit = 2 must allow EXACTLY 2 valid IN_PROGRESS sessions and block 2!
    for (const [storeLabel, storeImpl] of [
      ['FileBackedTransactionalStore', fileStore],
      ['FirestoreDurableStore', fsStore],
    ] as const) {
      const concurrentResults = await Promise.all(
        [1, 2, 3, 4].map((idx) =>
          storeImpl.startTaskSession({
            opportunityId: oppId,
            participantSessionKey: `pid-concurrent-${storeLabel}-${idx}`,
            trafficSource: 'DIRECT',
            nowMs: baseNowMs,
          })
        )
      );

      const eligibleStarts = concurrentResults.filter((r) => r.eligible === true);
      const blockedStarts = concurrentResults.filter((r) => r.eligible === false);

      assert.equal(
        eligibleStarts.length,
        2,
        `${storeLabel}: Exactly 2 concurrent starts must succeed when dailyLimit=2 and prior sessions are EXPIRED/stale/FAILED/CANCELLED`
      );
      assert.equal(
        blockedStarts.length,
        2,
        `${storeLabel}: Remaining concurrent starts must be blocked once 2 valid IN_PROGRESS sessions fill dailyLimit=2`
      );
      for (const b of blockedStarts) {
        if (!b.eligible) {
          assert.match(b.error, /daily participation cap/i);
        }
      }
    }
  } finally {
    cleanupTempStoreFile(tempFile);
  }
});

// ============================================================================
// 47. PHASE 5D.5 TASK 4 (M-03): ADMIN LEDGER SEED FALLBACK DISABLED IN STAGING & PRODUCTION
// ============================================================================
test('Phase 5D.5 (Task 4 / M-03): FirestoreDurableStore.getAdminLedgerSnapshot returns empty editorial collections when Firestore is empty in staging/production and preserves development preview & provisionInitialCatalog', async () => {
  const strongSecret = '9f8e7d6c5b4a392817263544536271809f8e7d6c5b4a39281726354453627180';

  const persistedCollections = new Map<string, Map<string, Record<string, unknown>>>();
  const getCol = (name: string) => {
    let m = persistedCollections.get(name);
    if (!m) {
      m = new Map();
      persistedCollections.set(name, m);
    }
    return m;
  };

  const mockFirestoreForAdminSnapshot = {
    collection: (colName: string) => {
      const colMap = getCol(colName);
      const queryObj = {
        doc: (id: string) => ({
          __col: colName,
          __id: id,
          get: async () => {
            const found = colMap.get(id);
            return { exists: Boolean(found), data: () => (found ? { ...found } : undefined) };
          },
        }),
        orderBy: () => queryObj,
        limit: () => queryObj,
        count: () => ({
          get: async () => ({ data: () => ({ count: colMap.size }) }),
        }),
        where: () => ({
          count: () => ({
            get: async () => ({ data: () => ({ count: 0 }) }),
          }),
        }),
        get: async () => {
          const docs = [...colMap.entries()].map(([id, data]) => ({
            id,
            data: () => ({ ...data }),
          }));
          return {
            empty: docs.length === 0,
            docs,
          };
        },
      };
      return queryObj;
    },
    runTransaction: async <T>(
      fn: (tx: {
        get: (ref: { __col: string; __id: string }) => Promise<{
          exists: boolean;
          data: () => Record<string, unknown> | undefined;
        }>;
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ): Promise<T> => {
      const tx = {
        get: async (ref: { __col: string; __id: string }) => {
          const existing = getCol(ref.__col).get(ref.__id);
          return {
            exists: Boolean(existing),
            data: () => (existing ? { ...existing } : undefined),
          };
        },
        set: (ref: { __col: string; __id: string }, data: Record<string, unknown>) => {
          getCol(ref.__col).set(ref.__id, { ...data });
        },
      };
      return fn(tx);
    },
  } as unknown as Firestore;

  // 1. In staging and production, an empty Firestore database returns empty articles, categories, and authors in getAdminLedgerSnapshot()
  for (const deployedEnv of ['staging', 'production'] as const) {
    const deployedStore = new FirestoreDurableStore(
      mockFirestoreForAdminSnapshot,
      'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
      { rateLimitHmacSecret: strongSecret, nodeEnv: deployedEnv }
    );
    const emptySnapshot = await deployedStore.getAdminLedgerSnapshot();
    assert.equal(
      emptySnapshot.articles.length,
      0,
      `getAdminLedgerSnapshot in NODE_ENV=${deployedEnv} must return [] when Firestore articles collection is empty`
    );
    assert.equal(
      emptySnapshot.categories.length,
      0,
      `getAdminLedgerSnapshot in NODE_ENV=${deployedEnv} must return [] when Firestore categories collection is empty`
    );
    assert.equal(
      emptySnapshot.authors.length,
      0,
      `getAdminLedgerSnapshot in NODE_ENV=${deployedEnv} must return [] when Firestore authors collection is empty`
    );
  }

  // 2. In development, getAdminLedgerSnapshot() still previews INITIAL_ARTICLES, INITIAL_CATEGORIES, and INITIAL_AUTHORS when Firestore is empty
  const devStore = new FirestoreDurableStore(
    mockFirestoreForAdminSnapshot,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'development' }
  );
  const devSnapshot = await devStore.getAdminLedgerSnapshot();
  assert.equal(
    devSnapshot.articles.length > 0,
    true,
    'getAdminLedgerSnapshot in NODE_ENV=development should preserve seed preview when Firestore is empty'
  );
  assert.equal(devSnapshot.categories.length > 0, true);
  assert.equal(devSnapshot.authors.length > 0, true);

  // 3. Running provisionInitialCatalog() in staging writes real records into Firestore so subsequent staging/production snapshots return them
  const stagingStore = new FirestoreDurableStore(
    mockFirestoreForAdminSnapshot,
    'ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69',
    { rateLimitHmacSecret: strongSecret, nodeEnv: 'staging' }
  );
  const provisionResult = await stagingStore.provisionInitialCatalog({
    adminUid: 'admin-uid-1',
    adminEmail: 'adshrtpro@gmail.com',
    nowMs: 1_785_000_000_000,
  });
  assert.equal(provisionResult.provisionedCounts.articles > 0, true);
  assert.equal(provisionResult.provisionedCounts.categories > 0, true);
  assert.equal(provisionResult.provisionedCounts.authors > 0, true);

  const provisionedStagingSnapshot = await stagingStore.getAdminLedgerSnapshot();
  assert.equal(
    provisionedStagingSnapshot.articles.length,
    provisionResult.provisionedCounts.articles
  );
  assert.equal(
    provisionedStagingSnapshot.categories.length,
    provisionResult.provisionedCounts.categories
  );
  assert.equal(
    provisionedStagingSnapshot.authors.length,
    provisionResult.provisionedCounts.authors
  );
});

// ============================================================================
// 48. PHASE 5D.5 TASK 5 (M-04): .GITIGNORE EXCLUDES BUILD ARTIFACTS & TEMP FILES
// ============================================================================
test('Phase 5D.5 (Task 5 / M-04): .gitignore excludes dist/, dist-server/, and *.tmp', () => {
  const gitignoreContent = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf8');
  const lines = gitignoreContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  assert.equal(lines.includes('dist/'), true, '.gitignore must exclude dist/');
  assert.equal(lines.includes('dist-server/'), true, '.gitignore must exclude dist-server/');
  assert.equal(lines.includes('*.tmp'), true, '.gitignore must exclude *.tmp');
});



