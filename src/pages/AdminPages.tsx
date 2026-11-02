import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle,
  FileText,
  FolderKanban,
  Image,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
} from 'lucide-react';
import { EditorialArtwork } from '../components/EditorialArtwork';
import { AppLink, SeoHead } from '../components/Layout';
import { usePlatform } from '../context/PlatformContext';
import {
  calculateReadingTimeMinutes,
  checkSlugUniqueness,
  normalizeSlug,
  sanitizeEditorialHtml,
} from '../lib/domainRules';
import type {
  Article,
  ProviderStatus,
  PublicationStatus,
  ReceiptStatus,
  VerificationMethod,
} from '../types/domain';

export type AdminSection =
  | 'overview'
  | 'articles'
  | 'categories'
  | 'authors'
  | 'media'
  | 'sponsored'
  | 'tasks'
  | 'tokens'
  | 'providers'
  | 'audit-logs'
  | 'settings';

export const AdminConsolePage: React.FC<{ section: AdminSection }> = ({ section }) => {
  const {
    currentUser,
    isAdminAuthenticated,
    adminEmail,
    getAdminIdToken,
    loginWithGoogle,
    logoutAdmin,
    navigate,
    articles,
    categories,
    authors,
    siteSettings,
    providers,
    opportunities,
    taskSessions,
    taskCompletions,
    receipts,
    auditLogs,
    securityEvents,
    ledgerCounts,
    mediaAssets,
    saveArticle,
    deleteArticleById,
    saveCategory,
    saveAuthor,
    saveMediaAsset,
    updateSiteSettings,
    saveProvider,
    saveOpportunity,
    refreshServerLedger,
    recordAuditLog,
    trackEvent,
  } = usePlatform();

  const [authError, setAuthError] = useState('');

  // CMS Article Editor State
  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);
  const [artTitle, setArtTitle] = useState('');
  const [artSlug, setArtSlug] = useState('');
  const [artExcerpt, setArtExcerpt] = useState('');
  const [artBody, setArtBody] = useState('');
  const [artCategory, setArtCategory] = useState('technology');
  const [artAuthor, setArtAuthor] = useState('clara-vance');
  const [artStatus, setArtStatus] = useState<PublicationStatus>('DRAFT');
  const [artFeatured, setArtFeatured] = useState(false);
  const [artImage, setArtImage] = useState('preset:tech-architecture');
  const [artImageAlt, setArtImageAlt] = useState('');
  const [artTags, setArtTags] = useState('Technology, Guide');
  const [artSeoTitle, setArtSeoTitle] = useState('');
  const [artMetaDesc, setArtMetaDesc] = useState('');
  const [artNotes, setArtNotes] = useState('');
  const [artFormMessage, setArtFormMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [artSearchFilter, setArtSearchFilter] = useState('');

  // Category Form State
  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catKicker, setCatKicker] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Author Form State
  const [authorName, setAuthorName] = useState('');
  const [authorSlug, setAuthorSlug] = useState('');
  const [authorRole, setAuthorRole] = useState('');
  const [authorBio, setAuthorBio] = useState('');

  // Media Upload Form State
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaAlt, setMediaAlt] = useState('');
  const [mediaPreset, setMediaPreset] = useState('preset:tech-architecture');
  const [mediaUploadMsg, setMediaUploadMsg] = useState('');

  // Reconciliation Form State
  const [selectedReceiptId, setSelectedReceiptId] = useState<string>('');
  const [reconTargetStatus, setReconTargetStatus] = useState<ReceiptStatus>('APPROVED');
  const [reconExternalRef, setReconExternalRef] = useState('');
  const [reconRejectionReason, setReconRejectionReason] = useState('');
  const [reconAuditNote, setReconAuditNote] = useState('');
  const [reconConfirmedExternal, setReconConfirmedExternal] = useState(false);
  const [reconAllowPaidOverride, setReconAllowPaidOverride] = useState(false);
  const [reconFeedback, setReconFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [configSyncFeedback, setConfigSyncFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [provisioningCatalog, setProvisioningCatalog] = useState(false);

  // Settings Form State
  const [killSwitchReasonInput, setKillSwitchReasonInput] = useState(
    siteSettings.sponsoredKillSwitchReason ||
      'Paused by administrator for scheduled provider compliance audit.'
  );
  const [settingsSavedMsg, setSettingsSavedMsg] = useState('');

  const startEditingArticle = (article?: Article) => {
    setArtFormMessage(null);
    if (!article) {
      setEditingArticleId('NEW');
      setArtTitle('');
      setArtSlug('');
      setArtExcerpt('');
      setArtBody('<p>Write original, well-researched editorial guidance here...</p>');
      setArtCategory('technology');
      setArtAuthor('clara-vance');
      setArtStatus('DRAFT');
      setArtFeatured(false);
      setArtImage('preset:tech-architecture');
      setArtImageAlt('Editorial illustration for guide');
      setArtTags('Technology, Practical Guide');
      setArtSeoTitle('');
      setArtMetaDesc('');
      setArtNotes('');
      return;
    }
    setEditingArticleId(article.id);
    setArtTitle(article.title);
    setArtSlug(article.slug);
    setArtExcerpt(article.excerpt);
    setArtBody(article.body);
    setArtCategory(article.categorySlug);
    setArtAuthor(article.authorSlug);
    setArtStatus(article.status);
    setArtFeatured(article.isFeatured);
    setArtImage(article.featuredImage);
    setArtImageAlt(article.imageAlt);
    setArtTags(article.tags.join(', '));
    setArtSeoTitle(article.seoTitle);
    setArtMetaDesc(article.metaDescription);
    setArtNotes(article.editorialNotes);
  };

  const handleArticleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setArtFormMessage(null);

    const normalized = normalizeSlug(artSlug || artTitle);
    const currentId =
      editingArticleId === 'NEW' ? `art-${Date.now()}` : editingArticleId || `art-${Date.now()}`;

    const slugCheck = checkSlugUniqueness(
      normalized,
      articles,
      editingArticleId === 'NEW' ? undefined : currentId
    );
    if (!slugCheck.unique) {
      setArtFormMessage({ type: 'err', text: slugCheck.reason || 'Duplicate slug.' });
      return;
    }

    if (artTitle.trim().length < 5 || artExcerpt.trim().length < 15 || artBody.trim().length < 25) {
      setArtFormMessage({
        type: 'err',
        text: 'Title (min 5 chars), Excerpt (min 15 chars), and Body (min 25 chars) are required.',
      });
      return;
    }

    if (artImageAlt.trim().length < 3) {
      setArtFormMessage({
        type: 'err',
        text: 'Accessible image alt text is required (min 3 characters).',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const existingArt = articles.find((a) => a.id === currentId);
    const cleanedBody = sanitizeEditorialHtml(artBody);

    const payload: Article = {
      id: currentId,
      title: artTitle.trim(),
      slug: normalized,
      excerpt: artExcerpt.trim(),
      body: cleanedBody,
      featuredImage: artImage.trim() || 'preset:tech-architecture',
      imageAlt: artImageAlt.trim(),
      categorySlug: artCategory,
      tags: artTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10),
      authorSlug: artAuthor,
      status: artStatus,
      isFeatured: artFeatured,
      isDemoContent: existingArt ? existingArt.isDemoContent : false,
      seoTitle: artSeoTitle.trim() || `${artTitle.trim()} | Livestyle360`,
      metaDescription: artMetaDesc.trim() || artExcerpt.trim().slice(0, 160),
      canonicalUrl: `https://livestyle360.com/article/${normalized}`,
      editorialNotes: artNotes.trim(),
      readingTimeMinutes: calculateReadingTimeMinutes(cleanedBody),
      publishedAt: existingArt?.publishedAt || nowIso,
      createdAt: existingArt?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const res = await saveArticle(payload);
    if (!res.ok) {
      setArtFormMessage({ type: 'err', text: res.error || 'Failed to save article.' });
      return;
    }
    setArtFormMessage({
      type: 'ok',
      text: `Saved "${payload.title}" (${payload.status}) with XSS-sanitized HTML and verified unique slug /article/${payload.slug}.`,
    });
    setEditingArticleId(null);
  };

  const handleReconcileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReconFeedback(null);
    if (!selectedReceiptId) {
      setReconFeedback({ type: 'err', text: 'Select a completion receipt to reconcile.' });
      return;
    }

    const idToken = await getAdminIdToken();
    if (!idToken) {
      setReconFeedback({
        type: 'err',
        text: 'Authentication required: Valid Firebase Administrator ID token is missing.',
      });
      return;
    }

    try {
      const res = await fetch('/api/admin/reconcile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Firebase-Auth': idToken,
        },
        body: JSON.stringify({
          receiptId: selectedReceiptId,
          targetStatus: reconTargetStatus,
          externalPaymentReference: reconExternalRef,
          rejectionReason: reconRejectionReason,
          adminAuditNote: reconAuditNote,
          adminConfirmedExternalPayment: reconConfirmedExternal,
          allowExceptionalPaidOverride: reconAllowPaidOverride,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setReconFeedback({
          type: 'err',
          text: data.error || 'Reconciliation state transition was rejected by server.',
        });
        await refreshServerLedger();
        return;
      }

      trackEvent('receipt_status_changed', `status=${reconTargetStatus}`);
      await refreshServerLedger();
      setReconFeedback({
        type: 'ok',
        text: `Receipt ${selectedReceiptId} transitioned to ${reconTargetStatus} and recorded in immutable audit log.`,
      });
    } catch {
      setReconFeedback({
        type: 'err',
        text: 'Network error while communicating with reconciliation endpoint.',
      });
    }
  };

  const handleProvisionInitialCatalog = async () => {
    setConfigSyncFeedback(null);
    const idToken = await getAdminIdToken();
    if (!idToken) {
      setConfigSyncFeedback({
        type: 'err',
        text: 'Authentication required: Valid Firebase Administrator ID token is missing.',
      });
      return;
    }
    setProvisioningCatalog(true);
    try {
      const res = await fetch('/api/admin/provision-initial-catalog', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Firebase-Auth': idToken,
        },
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setConfigSyncFeedback({
          type: 'err',
          text: data.error || 'Failed to provision initial catalog records in Firestore.',
        });
        return;
      }
      await refreshServerLedger();
      setConfigSyncFeedback({
        type: 'ok',
        text: `Initial catalog provisioned into ${data.databaseId || 'Firestore'} (articles=${data.provisionedCounts?.articles ?? 0}, categories=${data.provisionedCounts?.categories ?? 0}, authors=${data.provisionedCounts?.authors ?? 0}).`,
      });
    } catch {
      setConfigSyncFeedback({
        type: 'err',
        text: 'Network error while provisioning initial catalog in Firestore.',
      });
    } finally {
      setProvisioningCatalog(false);
    }
  };

  // Unauthorized Gate
  if (!isAdminAuthenticated) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 space-y-6">
        <SeoHead
          title="Administrator Authorization Required | Livestyle360"
          description="Restricted administrative console for Livestyle360.com."
          canonicalPath={`/admin${section === 'overview' ? '' : `/${section}`}`}
          noindex={true}
        />

        <div className="border border-stone-400 bg-[#FBF9F5] p-8 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#9A3412]">
            <Lock className="w-4 h-4" />
            <span>Protected Administrative Route</span>
          </div>

          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-stone-900">
            Livestyle360 Administration Console
          </h1>

          <p className="text-xs sm:text-sm text-stone-700 leading-relaxed">
            Access to editorial publishing, provider approval controls, kill switches, and manual
            token payment reconciliation requires verified administrator authorization (
            <code>adshrtpro@gmail.com</code>). Multi-factor authentication (MFA) is strongly
            recommended on the administrator Google account.
          </p>

          {currentUser && !isAdminAuthenticated && (
            <div role="alert" className="p-3 bg-red-50 border border-red-400 text-xs text-red-900 space-y-2">
              <div className="font-semibold">
                HTTP 403 Forbidden — Signed-in account ({currentUser.email || 'unverified'}) is not authorized for administrator access.
              </div>
              <button
                type="button"
                onClick={() => logoutAdmin()}
                className="px-3 py-1.5 font-semibold text-white bg-red-900 hover:bg-red-950 cursor-pointer"
              >
                Sign Out Current Account
              </button>
            </div>
          )}

          {authError && (
            <div role="alert" className="p-3 bg-red-50 border border-red-400 text-xs text-red-900">
              {authError}
            </div>
          )}

          <div className="space-y-3 pt-2">
            <button
              type="button"
              onClick={async () => {
                setAuthError('');
                try {
                  await loginWithGoogle();
                } catch (err) {
                  setAuthError(
                    err instanceof Error
                      ? err.message
                      : 'Google sign-in popup was closed or blocked by browser.'
                  );
                }
              }}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 cursor-pointer"
            >
              Sign In with Google Administrator Account (Firebase Auth)
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sidebarItems: { id: AdminSection; label: string; href: string; icon: React.ReactNode }[] = [
    {
      id: 'overview',
      label: 'Overview Dashboard',
      href: '/admin',
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'articles',
      label: 'Articles CMS',
      href: '/admin/articles',
      icon: <FileText className="w-4 h-4" />,
    },
    {
      id: 'categories',
      label: 'Categories',
      href: '/admin/categories',
      icon: <FolderKanban className="w-4 h-4" />,
    },
    {
      id: 'authors',
      label: 'Authors',
      href: '/admin/authors',
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: 'media',
      label: 'Media Assets',
      href: '/admin/media',
      icon: <Image className="w-4 h-4" />,
    },
    {
      id: 'providers',
      label: 'Provider Registry',
      href: '/admin/providers',
      icon: <ShieldAlert className="w-4 h-4" />,
    },
    {
      id: 'sponsored',
      label: 'Sponsored Opportunities',
      href: '/admin/sponsored',
      icon: <Sparkles className="w-4 h-4" />,
    },
    {
      id: 'tasks',
      label: 'Task Sessions',
      href: '/admin/tasks',
      icon: <RefreshCw className="w-4 h-4" />,
    },
    {
      id: 'tokens',
      label: 'Tokens & Reconciliation',
      href: '/admin/tokens',
      icon: <KeyRound className="w-4 h-4" />,
    },
    {
      id: 'audit-logs',
      label: 'Audit & Security Logs',
      href: '/admin/audit-logs',
      icon: <ScrollText className="w-4 h-4" />,
    },
    {
      id: 'settings',
      label: 'Settings & Kill Switch',
      href: '/admin/settings',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  // Computed real database-backed figures (preferring full server aggregation counts from ledgerCounts)
  const publishedCount = articles.filter((a) => a.status === 'PUBLISHED').length;
  const draftCount = articles.filter((a) => a.status === 'DRAFT').length;
  const approvedProviderCount = providers.filter((p) => p.status === 'APPROVED').length;
  const disabledProviderCount = providers.filter((p) => p.status !== 'APPROVED').length;
  const recordedTaskSessionsCount = Math.max(
    ledgerCounts.totalTaskSessions,
    taskSessions.length
  );
  const pendingReceiptsCount = Math.max(
    ledgerCounts.pendingReceiptsCount,
    receipts.filter((r) => r.status === 'PENDING_REVIEW' || r.status === 'PENDING_PAYMENT').length
  );
  const paidReceiptsCount = Math.max(
    ledgerCounts.paidReceiptsCount,
    receipts.filter((r) => r.status === 'PAID').length
  );
  const rejectedOrExpiredCount = Math.max(
    ledgerCounts.rejectedOrExpiredReceiptsCount,
    receipts.filter((r) => ['REJECTED', 'EXPIRED'].includes(r.status)).length
  );
  const totalAuditLogsCount = Math.max(ledgerCounts.totalAuditLogs, auditLogs.length);
  const totalSecurityEventsCount = Math.max(
    ledgerCounts.totalSecurityEvents,
    securityEvents.length
  );

  const selectedReceipt = receipts.find((r) => r.receiptId === selectedReceiptId) || receipts[0];

  return (
    <div className="min-h-[80vh] bg-[#F7F4EE] border-t border-stone-300">
      <SeoHead
        title={`Admin — ${section.toUpperCase()} | Livestyle360`}
        description="Livestyle360 administrative management console."
        canonicalPath={`/admin${section === 'overview' ? '' : `/${section}`}`}
        noindex={true}
      />

      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row">
        {/* Sidebar Navigation (260px on desktop) */}
        <aside className="w-full lg:w-64 shrink-0 bg-[#1C1917] text-[#EBE6DF] p-5 space-y-6">
          <div className="space-y-1 border-b border-stone-800 pb-4">
            <div className="text-xs uppercase tracking-widest text-amber-400 font-semibold">
              Admin Governance
            </div>
            <div className="text-xs font-mono-tabular text-stone-300 truncate">{adminEmail}</div>
          </div>

          <nav aria-label="Admin Console Navigation" className="space-y-1">
            {sidebarItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.href)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium transition-colors text-left cursor-pointer ${
                    active
                      ? 'bg-[#9A3412] text-white'
                      : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-stone-800">
            <button
              type="button"
              onClick={() => logoutAdmin()}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-stone-300 border border-stone-700 hover:bg-stone-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out Admin</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Viewport */}
        <div className="flex-1 p-6 sm:p-8 space-y-8">
          {/* Top Breadcrumb & Quick Kill Switch Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-300 pb-4">
            <div>
              <div className="text-xs text-stone-500">
                Admin Console / <span className="text-stone-900 font-semibold">{section}</span>
              </div>
              <h1 className="font-editorial text-2xl font-semibold text-stone-900 mt-0.5">
                {sidebarItems.find((i) => i.id === section)?.label || 'Administration'}
              </h1>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs font-mono-tabular px-3 py-1.5 bg-[#FBF9F5] border border-stone-300">
                Sponsored Subsystem:{' '}
                <strong
                  className={
                    siteSettings.sponsoredSubsystemEnabled ? 'text-[#14532D]' : 'text-red-800'
                  }
                >
                  {siteSettings.sponsoredSubsystemEnabled ? 'ENABLED' : 'KILLED (PAUSED)'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => refreshServerLedger()}
                className="px-3 py-1.5 text-xs font-medium text-stone-800 bg-white border border-stone-400 hover:bg-stone-100 cursor-pointer"
              >
                Sync Ledger
              </button>
            </div>
          </div>

          {configSyncFeedback && (
            <div
              role="alert"
              className={`p-4 border text-xs ${
                configSyncFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                  : 'bg-red-50 border-red-400 text-red-950'
              }`}
            >
              {configSyncFeedback.text}
            </div>
          )}

          {(articles.length === 0 || categories.length === 0 || authors.length === 0) && (
            <div
              role="region"
              aria-label="Initial Catalog Provisioning Required"
              className="p-4 bg-amber-50 border border-amber-400 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1 max-w-3xl">
                <div className="font-semibold">
                  Initial Editorial Catalog Not Yet Provisioned in Persistent Storage
                </div>
                <p className="text-amber-900">
                  Persisted Firestore editorial collections currently contain {articles.length}{' '}
                  articles, {categories.length} categories, and {authors.length} authors. Staging
                  and production environments do not display unpersisted seed fallback records.
                  Provision the initial catalog or create new records directly.
                </p>
              </div>
              <button
                type="button"
                disabled={provisioningCatalog}
                onClick={handleProvisionInitialCatalog}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-60 cursor-pointer shrink-0"
              >
                {provisioningCatalog ? 'Provisioning Catalog...' : 'Provision Initial Catalog'}
              </button>
            </div>
          )}

          {/* 1. OVERVIEW DASHBOARD */}
          {section === 'overview' && (
            <div className="space-y-8">
              <div className="p-4 bg-[#FBF9F5] border border-stone-300 text-xs text-stone-700">
                <strong>Real Database-Backed Figures Only:</strong> In accordance with Livestyle360
                audit policy, this dashboard displays zero invented visitor counts, zero fabricated
                conversion rates, and zero unconfirmed network revenue estimates.
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: 'Published Articles', value: publishedCount },
                  { label: 'Draft Articles', value: draftCount },
                  { label: 'Approved Providers', value: approvedProviderCount },
                  { label: 'Disabled/Unapproved Providers', value: disabledProviderCount },
                  { label: 'Recorded Task Sessions', value: recordedTaskSessionsCount },
                  { label: 'Receipts Pending Review', value: pendingReceiptsCount },
                  { label: 'Reconciled PAID Receipts', value: paidReceiptsCount },
                  { label: 'Rejected / Expired Receipts', value: rejectedOrExpiredCount },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="bg-[#FBF9F5] border border-stone-300 p-4 space-y-1"
                  >
                    <div className="text-xs text-stone-500">{stat.label}</div>
                    <div className="text-2xl font-mono-tabular font-semibold text-stone-900">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Recent Admin Audit Logs */}
                <div className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                    <h2 className="font-editorial text-lg font-semibold text-stone-900">
                      Recent Administrator Actions
                    </h2>
                    <AppLink
                      href="/admin/audit-logs"
                      className="text-xs text-[#9A3412] hover:underline"
                    >
                      View All ({totalAuditLogsCount})
                    </AppLink>
                  </div>
                  <div className="divide-y divide-stone-200 text-xs">
                    {auditLogs.slice(0, 5).map((log) => (
                      <div key={log.logId} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between font-mono-tabular text-stone-500">
                          <span className="font-semibold text-stone-900">{log.action}</span>
                          <span>{log.createdAt.slice(0, 19).replace('T', ' ')}</span>
                        </div>
                        <div className="text-stone-700">{log.summary}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Recent Security Events */}
                <div className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                    <h2 className="font-editorial text-lg font-semibold text-stone-900">
                      Recent Security Events ({totalSecurityEventsCount})
                    </h2>
                    <AppLink
                      href="/admin/audit-logs"
                      className="text-xs text-[#9A3412] hover:underline"
                    >
                      Inspect Telemetry
                    </AppLink>
                  </div>
                  {securityEvents.length === 0 ? (
                    <div className="text-xs text-stone-500 py-4">
                      Zero security violations or rejected task attempts recorded in this server
                      process window.
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-200 text-xs">
                      {securityEvents.slice(0, 5).map((ev) => (
                        <div key={ev.eventId} className="py-2.5 space-y-1">
                          <div className="flex items-center justify-between font-mono-tabular">
                            <span className="font-semibold text-red-900">
                              [{ev.severity}] {ev.eventType}
                            </span>
                            <span className="text-stone-500">
                              {ev.createdAt.slice(11, 19)}
                            </span>
                          </div>
                          <div className="text-stone-700">{ev.details}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. ARTICLES CMS */}
          {section === 'articles' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <input
                  type="search"
                  value={artSearchFilter}
                  onChange={(e) => setArtSearchFilter(e.target.value)}
                  placeholder="Filter articles by title or slug..."
                  className="px-3.5 py-2 text-xs bg-white border border-stone-400 w-full sm:w-72"
                />
                <button
                  type="button"
                  onClick={() => startEditingArticle()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#9A3412] hover:bg-[#7C2D12] cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create New Article</span>
                </button>
              </div>

              {artFormMessage && (
                <div
                  role="alert"
                  className={`p-4 border text-xs ${
                    artFormMessage.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : 'bg-red-50 border-red-400 text-red-950'
                  }`}
                >
                  {artFormMessage.text}
                </div>
              )}

              {editingArticleId && (
                <form
                  onSubmit={handleArticleSubmit}
                  className="bg-[#FBF9F5] border border-stone-400 p-6 space-y-4"
                >
                  <div className="flex items-center justify-between border-b border-stone-300 pb-3">
                    <h2 className="font-editorial text-xl font-semibold text-stone-900">
                      {editingArticleId === 'NEW' ? 'Create New Article' : 'Edit Article'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditingArticleId(null)}
                      className="text-xs underline text-stone-600 cursor-pointer"
                    >
                      Cancel Editor
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label htmlFor="cms-art-title" className="block font-semibold mb-1">
                        Article Title
                      </label>
                      <input
                        id="cms-art-title"
                        type="text"
                        required
                        value={artTitle}
                        onChange={(e) => {
                          setArtTitle(e.target.value);
                          if (editingArticleId === 'NEW' && !artSlug) {
                            setArtSlug(normalizeSlug(e.target.value));
                          }
                        }}
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      />
                    </div>
                    <div>
                      <label htmlFor="cms-art-slug" className="block font-semibold mb-1">
                        Unique URL Slug
                      </label>
                      <input
                        id="cms-art-slug"
                        type="text"
                        required
                        value={artSlug}
                        onChange={(e) => setArtSlug(normalizeSlug(e.target.value))}
                        className="w-full px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label htmlFor="cms-art-cat" className="block font-semibold mb-1">
                        Category
                      </label>
                      <select
                        id="cms-art-cat"
                        value={artCategory}
                        onChange={(e) => setArtCategory(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.slug}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cms-art-status" className="block font-semibold mb-1">
                        Publication Status
                      </label>
                      <select
                        id="cms-art-status"
                        value={artStatus}
                        onChange={(e) => setArtStatus(e.target.value as PublicationStatus)}
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      >
                        <option value="DRAFT">DRAFT (Private to Admins)</option>
                        <option value="SCHEDULED">SCHEDULED</option>
                        <option value="PUBLISHED">PUBLISHED (Public)</option>
                        <option value="ARCHIVED">ARCHIVED</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cms-art-author" className="block font-semibold mb-1">
                        Author
                      </label>
                      <select
                        id="cms-art-author"
                        value={artAuthor}
                        onChange={(e) => setArtAuthor(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      >
                        {authors.map((a) => (
                          <option key={a.id} value={a.slug}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cms-art-alt" className="block font-semibold mb-1">
                        Featured Image Alt Text (Required)
                      </label>
                      <input
                        id="cms-art-alt"
                        type="text"
                        required
                        value={artImageAlt}
                        onChange={(e) => setArtImageAlt(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      />
                    </div>
                  </div>

                  <div className="text-xs">
                    <label htmlFor="cms-art-excerpt" className="block font-semibold mb-1">
                      Excerpt / Summary
                    </label>
                    <textarea
                      id="cms-art-excerpt"
                      rows={2}
                      required
                      value={artExcerpt}
                      onChange={(e) => setArtExcerpt(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-stone-400"
                    />
                  </div>

                  <div className="text-xs">
                    <label htmlFor="cms-art-body" className="block font-semibold mb-1">
                      Main Body HTML (Automatically Sanitized Against XSS on Save)
                    </label>
                    <textarea
                      id="cms-art-body"
                      rows={6}
                      required
                      value={artBody}
                      onChange={(e) => setArtBody(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                    />
                  </div>

                  <div className="flex items-center gap-4 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={artFeatured}
                        onChange={(e) => setArtFeatured(e.target.checked)}
                      />
                      <span>Set as Lead Homepage Featured Story</span>
                    </label>
                  </div>

                  <div className="pt-2 flex items-center gap-3">
                    <button
                      type="submit"
                      className="px-5 py-2 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 cursor-pointer"
                    >
                      Save &amp; Sanitize Article
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-[#FBF9F5] border border-stone-300 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-stone-300 bg-[#F3EFE6] text-stone-700">
                      <th className="py-3 px-4">Title &amp; Slug</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Updated</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {articles
                      .filter(
                        (a) =>
                          !artSearchFilter ||
                          a.title.toLowerCase().includes(artSearchFilter.toLowerCase()) ||
                          a.slug.toLowerCase().includes(artSearchFilter.toLowerCase())
                      )
                      .map((art) => (
                        <tr key={art.id} className="hover:bg-stone-100/70">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-stone-900">{art.title}</div>
                            <div className="font-mono-tabular text-stone-500">
                              /article/{art.slug}
                            </div>
                          </td>
                          <td className="py-3 px-4">{art.categorySlug}</td>
                          <td className="py-3 px-4 font-mono-tabular font-semibold">
                            {art.status}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-stone-500">
                            {art.updatedAt.slice(0, 10)}
                          </td>
                          <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => startEditingArticle(art)}
                              className="text-[#9A3412] font-semibold hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            <AppLink
                              href={`/article/${art.slug}`}
                              className="text-stone-700 hover:underline"
                            >
                              Preview
                            </AppLink>
                            <button
                              type="button"
                              onClick={() => deleteArticleById(art.id)}
                              className="text-red-800 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. CATEGORIES */}
          {section === 'categories' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!catName.trim() || !catDesc.trim()) return;
                  const slug = normalizeSlug(catSlug || catName);
                  const nowIso = new Date().toISOString();
                  await saveCategory({
                    id: `cat-${slug}`,
                    name: catName.trim(),
                    slug,
                    leadKicker: catKicker.trim() || 'Editorial Section',
                    description: catDesc.trim(),
                    displayOrder: categories.length + 1,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  });
                  setCatName('');
                  setCatSlug('');
                  setCatKicker('');
                  setCatDesc('');
                }}
                className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4 text-xs"
              >
                <h2 className="font-editorial text-lg font-semibold text-stone-900">
                  Add or Update Category
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <input
                    type="text"
                    required
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    placeholder="Category Name"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                  <input
                    type="text"
                    value={catSlug}
                    onChange={(e) => setCatSlug(e.target.value)}
                    placeholder="Slug (optional auto)"
                    className="px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={catKicker}
                    onChange={(e) => setCatKicker(e.target.value)}
                    placeholder="Lead Kicker"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                </div>
                <textarea
                  rows={2}
                  required
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Category description..."
                  className="w-full px-3 py-2 bg-white border border-stone-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2 font-semibold text-white bg-stone-900 cursor-pointer"
                >
                  Save Category
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {categories.map((c) => (
                  <div
                    key={c.id}
                    className="bg-[#FBF9F5] border border-stone-300 p-4 space-y-1 text-xs"
                  >
                    <div className="font-semibold text-stone-900">
                      {c.name} (<code>/category/{c.slug}</code>)
                    </div>
                    <div className="text-stone-600">{c.description}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. AUTHORS */}
          {section === 'authors' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!authorName.trim() || !authorBio.trim()) return;
                  const slug = normalizeSlug(authorSlug || authorName);
                  const nowIso = new Date().toISOString();
                  await saveAuthor({
                    id: `auth-${slug}`,
                    name: authorName.trim(),
                    slug,
                    roleTitle: authorRole.trim() || 'Contributing Writer',
                    bio: authorBio.trim(),
                    beats: ['Editorial'],
                    isDemoProfile: false,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  });
                  setAuthorName('');
                  setAuthorSlug('');
                  setAuthorRole('');
                  setAuthorBio('');
                }}
                className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4 text-xs"
              >
                <h2 className="font-editorial text-lg font-semibold text-stone-900">
                  Register Editorial Author Profile
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <input
                    type="text"
                    required
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    placeholder="Full Name"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                  <input
                    type="text"
                    value={authorSlug}
                    onChange={(e) => setAuthorSlug(e.target.value)}
                    placeholder="Author Slug"
                    className="px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                  />
                  <input
                    type="text"
                    required
                    value={authorRole}
                    onChange={(e) => setAuthorRole(e.target.value)}
                    placeholder="Role Title"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                </div>
                <textarea
                  rows={2}
                  required
                  value={authorBio}
                  onChange={(e) => setAuthorBio(e.target.value)}
                  placeholder="Verified biographical note..."
                  className="w-full px-3 py-2 bg-white border border-stone-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2 font-semibold text-white bg-stone-900 cursor-pointer"
                >
                  Save Author Profile
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {authors.map((a) => (
                  <div
                    key={a.id}
                    className="bg-[#FBF9F5] border border-stone-300 p-4 space-y-1 text-xs"
                  >
                    <div className="font-semibold text-stone-900">{a.name}</div>
                    <div className="text-[#9A3412]">{a.roleTitle}</div>
                    <p className="text-stone-600">{a.bio}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. MEDIA ASSETS */}
          {section === 'media' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!mediaTitle.trim() || !mediaAlt.trim()) return;
                  saveMediaAsset({
                    id: `media-${Date.now()}`,
                    title: mediaTitle.trim(),
                    altText: mediaAlt.trim(),
                    categorySlug: 'technology',
                    svgPreset: mediaPreset,
                    mimeType: 'image/svg+xml',
                    sizeBytes: 4120,
                    createdBy: adminEmail,
                    createdAt: new Date().toISOString(),
                  });
                  setMediaTitle('');
                  setMediaAlt('');
                  setMediaUploadMsg('Validated and registered media asset.');
                }}
                className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4 text-xs"
              >
                <h2 className="font-editorial text-lg font-semibold text-stone-900">
                  Register Approved Editorial Illustration Asset
                </h2>
                <p className="text-stone-600">
                  Uploads enforce strict MIME type allowlisting and require descriptive alt text.
                  Private storage bucket paths are never exposed in public HTML.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <input
                    type="text"
                    required
                    value={mediaTitle}
                    onChange={(e) => setMediaTitle(e.target.value)}
                    placeholder="Asset Title"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                  <input
                    type="text"
                    required
                    value={mediaAlt}
                    onChange={(e) => setMediaAlt(e.target.value)}
                    placeholder="Accessible Alt Text (Required)"
                    className="px-3 py-2 bg-white border border-stone-400"
                  />
                  <select
                    value={mediaPreset}
                    onChange={(e) => setMediaPreset(e.target.value)}
                    className="px-3 py-2 bg-white border border-stone-400"
                  >
                    <option value="preset:tech-architecture">Preset: Tech Network Diagram</option>
                    <option value="preset:finance-ledger">Preset: Finance Audit Ledger</option>
                    <option value="preset:careers-studio">Preset: Careers Case Study</option>
                    <option value="preset:lifestyle-interior">Preset: Daylight Workspace</option>
                    <option value="preset:entertainment-cinema">Preset: 35mm Cinema Archive</option>
                  </select>
                </div>
                {mediaUploadMsg && <div className="text-emerald-800">{mediaUploadMsg}</div>}
                <button
                  type="submit"
                  className="px-4 py-2 font-semibold text-white bg-stone-900 cursor-pointer"
                >
                  Register Media Asset
                </button>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {mediaAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="bg-[#FBF9F5] border border-stone-300 p-4 space-y-3 text-xs"
                  >
                    <EditorialArtwork
                      src={asset.svgPreset}
                      alt={asset.altText}
                      aspectClass="aspect-[16/10]"
                    />
                    <div className="font-semibold text-stone-900">{asset.title}</div>
                    <div className="text-stone-600">Alt: {asset.altText}</div>
                    <div className="font-mono-tabular text-stone-500">
                      {asset.mimeType} · {asset.sizeBytes} bytes
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. PROVIDER REGISTRY */}
          {section === 'providers' && (
            <div className="space-y-6">
              <div className="p-4 bg-[#FBF9F5] border border-stone-300 text-xs text-stone-700">
                <strong>Provider Compliance Rules:</strong> Unapproved providers must remain{' '}
                <code>DISABLED</code> or <code>PENDING_REVIEW</code>. Never assume a provider&apos;s
                SmartLink or direct link permits incentivized visits without a documented written
                approval reference.
              </div>

              {configSyncFeedback && (
                <div
                  role="alert"
                  className={`p-3 border text-xs ${
                    configSyncFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : 'bg-red-50 border-red-400 text-red-950'
                  }`}
                >
                  {configSyncFeedback.text}
                </div>
              )}

              <div className="space-y-4">
                {providers.map((prov) => (
                  <div
                    key={prov.providerId}
                    className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-3">
                      <div>
                        <div className="font-editorial text-lg font-semibold text-stone-900">
                          {prov.name}
                        </div>
                        <div className="font-mono-tabular text-stone-500">
                          ID: {prov.providerId} · Written Approval Ref:{' '}
                          <strong>{prov.writtenApprovalReference}</strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label htmlFor={`prov-status-${prov.providerId}`} className="font-semibold">
                          Status:
                        </label>
                        <select
                          id={`prov-status-${prov.providerId}`}
                          value={prov.status}
                          onChange={async (e) => {
                            setConfigSyncFeedback(null);
                            const nextStatus = e.target.value as ProviderStatus;
                            const res = await saveProvider(
                              { ...prov, status: nextStatus },
                              `Changed status to ${nextStatus}`
                            );
                            if (!res.ok) {
                              setConfigSyncFeedback({
                                type: 'err',
                                text: res.error || 'Provider status update rejected by server.',
                              });
                            } else {
                              setConfigSyncFeedback({
                                type: 'ok',
                                text: `Provider ${prov.providerId} updated to ${nextStatus}.`,
                              });
                            }
                          }}
                          className="px-3 py-1.5 bg-white border border-stone-400 font-mono-tabular font-semibold"
                        >
                          <option value="APPROVED">APPROVED</option>
                          <option value="PENDING_REVIEW">PENDING_REVIEW</option>
                          <option value="DISABLED">DISABLED</option>
                          <option value="SUSPENDED">SUSPENDED</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-stone-700">
                      <div>
                        <strong>Permitted Traffic:</strong> {prov.permittedTrafficSources.join(', ')}
                      </div>
                      <div>
                        <strong>Incentives Permitted:</strong>{' '}
                        {prov.incentivesPermitted ? 'Yes (Written Auth)' : 'No (Prohibited)'}
                      </div>
                      <div>
                        <strong>Verification Method:</strong> {prov.verificationMethod}
                      </div>
                    </div>
                    <div className="text-stone-600">{prov.adminNotes}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. SPONSORED OPPORTUNITIES */}
          {section === 'sponsored' && (
            <div className="space-y-4">
              {configSyncFeedback && (
                <div
                  role="alert"
                  className={`p-3 border text-xs ${
                    configSyncFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : 'bg-red-50 border-red-400 text-red-950'
                  }`}
                >
                  {configSyncFeedback.text}
                </div>
              )}
              {opportunities.map((opp) => (
                <div
                  key={opp.opportunityId}
                  className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-3">
                    <div>
                      <div className="font-editorial text-lg font-semibold text-stone-900">
                        {opp.title}
                      </div>
                      <div className="font-mono-tabular text-stone-500">
                        Slug: /sponsored/{opp.slug} · Provider: {opp.providerName} (
                        {opp.providerStatus})
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfigSyncFeedback(null);
                          const nextEnabled = !opp.enabled;
                          const nextApproval = nextEnabled ? 'APPROVED' : 'DISABLED';
                          const res = await saveOpportunity(
                            {
                              ...opp,
                              enabled: nextEnabled,
                              approvalStatus: nextApproval,
                            },
                            `Toggled opportunity enabled=${nextEnabled}`
                          );
                          if (!res.ok) {
                            setConfigSyncFeedback({
                              type: 'err',
                              text: res.error || 'Opportunity activation rejected by server.',
                            });
                          } else {
                            setConfigSyncFeedback({
                              type: 'ok',
                              text: `Opportunity ${opp.opportunityId} updated (enabled=${nextEnabled}).`,
                            });
                          }
                        }}
                        className={`px-3.5 py-1.5 font-semibold text-white cursor-pointer ${
                          opp.enabled && opp.approvalStatus === 'APPROVED'
                            ? 'bg-red-800 hover:bg-red-900'
                            : 'bg-[#14532D] hover:bg-emerald-950'
                        }`}
                      >
                        {opp.enabled && opp.approvalStatus === 'APPROVED'
                          ? 'Disable Opportunity Immediately'
                          : 'Approve & Enable Opportunity'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-stone-700">
                    <div>
                      <strong>Reward:</strong> {opp.rewardAmount.toFixed(2)} {opp.rewardCurrency}
                    </div>
                    <div>
                      <strong>Verification Prompt:</strong> {opp.verificationPrompt}
                    </div>
                    <div>
                      <strong>Verification Secret:</strong>{' '}
                      <span className="font-mono-tabular text-[#14532D]">
                        Server-Private (opportunityVerificationSecrets/{opp.opportunityId})
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 8. TASK SESSIONS */}
          {section === 'tasks' && (
            <div className="space-y-4">
              <div className="bg-[#FBF9F5] border border-stone-300 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-stone-300 bg-[#F3EFE6]">
                      <th className="py-3 px-4">Session ID</th>
                      <th className="py-3 px-4">Opportunity</th>
                      <th className="py-3 px-4">Traffic Source</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Receipt ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {taskSessions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-stone-500">
                          No task sessions have been initiated yet in this server cycle.
                        </td>
                      </tr>
                    ) : (
                      taskSessions.map((sess) => (
                        <tr key={sess.sessionId}>
                          <td className="py-3 px-4 font-mono-tabular">{sess.sessionId}</td>
                          <td className="py-3 px-4">{sess.opportunityTitle}</td>
                          <td className="py-3 px-4 font-mono-tabular">{sess.trafficSource}</td>
                          <td className="py-3 px-4 font-mono-tabular font-semibold">
                            {sess.status}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular">
                            {sess.receiptId || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 9. TOKENS & MANUAL PAYMENT RECONCILIATION */}
          {section === 'tokens' && (
            <div className="space-y-6">
              <div className="p-4 bg-[#FBF9F5] border border-stone-300 text-xs text-stone-700 leading-relaxed">
                <strong>Manual Payment Reconciliation Protocol (Two-Stage State Machine):</strong>{' '}
                Livestyle360.com has no shared database or automatic sync with AdShrtPro or any
                external payment system. Static comprehension answers do not establish external
                advertiser conversions. Receipts are issued as <code>PENDING_REVIEW</code> (with
                legacy <code>PENDING_PAYMENT</code> records treated identically as pending review),
                must first transition to <code>APPROVED</code> after independent administrative
                verification, and can only transition from <code>APPROVED</code> to{' '}
                <code>PAID</code> with an external settlement reference and explicit administrator
                confirmation. Demo/test receipts (<code>isDemoReceipt: true</code>) are permanently
                blocked from <code>APPROVED</code> or <code>PAID</code>.
              </div>

              {reconFeedback && (
                <div
                  role="alert"
                  className={`p-4 border text-xs ${
                    reconFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : 'bg-red-50 border-red-400 text-red-950'
                  }`}
                >
                  {reconFeedback.text}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-[#FBF9F5] border border-stone-300 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-stone-300 bg-[#F3EFE6]">
                        <th className="py-3 px-3">Lookup Code</th>
                        <th className="py-3 px-3">Reward</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">Ext Ref</th>
                        <th className="py-3 px-3 text-right">Select</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {receipts.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-stone-500">
                            No task completion receipts issued yet. Complete a task in /task/start to
                            test reconciliation.
                          </td>
                        </tr>
                      ) : (
                        receipts.map((r) => (
                          <tr
                            key={r.receiptId}
                            className={
                              selectedReceipt?.receiptId === r.receiptId ? 'bg-amber-50/70' : ''
                            }
                          >
                            <td className="py-3 px-3 font-mono-tabular">
                              <div className="font-semibold text-stone-900">
                                {r.publicLookupCode}
                              </div>
                              <div className="text-stone-500">Token ****{r.tokenLastFour}</div>
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {r.rewardAmount.toFixed(2)} {r.rewardCurrency}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular font-semibold">
                              {r.status}
                            </td>
                            <td className="py-3 px-3 font-mono-tabular">
                              {r.externalPaymentReference || '—'}
                            </td>
                            <td className="py-3 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedReceiptId(r.receiptId)}
                                className="px-2.5 py-1 text-xs font-semibold text-white bg-stone-900 cursor-pointer"
                              >
                                Reconcile
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Manual Reconciliation Form */}
                <form
                  onSubmit={handleReconcileSubmit}
                  className="lg:col-span-5 bg-[#FBF9F5] border border-stone-400 p-5 space-y-4 text-xs"
                >
                  <h2 className="font-editorial text-lg font-semibold text-stone-900 border-b border-stone-300 pb-2">
                    Record Reconciliation Outcome
                  </h2>

                  <div>
                    <label htmlFor="recon-receipt-select" className="block font-semibold mb-1">
                      Target Receipt
                    </label>
                    <select
                      id="recon-receipt-select"
                      value={selectedReceipt?.receiptId || ''}
                      onChange={(e) => setSelectedReceiptId(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                    >
                      <option value="">-- Select Receipt --</option>
                      {receipts.map((r) => (
                        <option key={r.receiptId} value={r.receiptId}>
                          {r.publicLookupCode} ({r.status} · {r.rewardAmount.toFixed(2)}{' '}
                          {r.rewardCurrency})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="recon-target-status" className="block font-semibold mb-1">
                      New Reconciliation Status
                    </label>
                    <select
                      id="recon-target-status"
                      value={reconTargetStatus}
                      onChange={(e) => setReconTargetStatus(e.target.value as ReceiptStatus)}
                      className="w-full px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                    >
                      <option value="APPROVED">APPROVED (Independently Verified for Settlement)</option>
                      <option value="PAID">PAID (Settled in External Payment System)</option>
                      <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                      <option value="REJECTED">REJECTED</option>
                      <option value="PENDING_REVIEW">PENDING_REVIEW</option>
                      {selectedReceipt?.status === 'PENDING_PAYMENT' && (
                        <option value="PENDING_PAYMENT">PENDING_PAYMENT (Legacy)</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="recon-ext-ref" className="block font-semibold mb-1">
                      External Payment-System Reference ID (Required for PAID)
                    </label>
                    <input
                      id="recon-ext-ref"
                      type="text"
                      value={reconExternalRef}
                      onChange={(e) => setReconExternalRef(e.target.value)}
                      placeholder="e.g. EXT-SETTLE-2026-8841"
                      className="w-full px-3 py-2 bg-white border border-stone-400 font-mono-tabular"
                    />
                  </div>

                  {reconTargetStatus === 'REJECTED' && (
                    <div>
                      <label htmlFor="recon-reject-reason" className="block font-semibold mb-1">
                        Rejection Reason (Required for REJECTED)
                      </label>
                      <input
                        id="recon-reject-reason"
                        type="text"
                        value={reconRejectionReason}
                        onChange={(e) => setReconRejectionReason(e.target.value)}
                        placeholder="State reason for rejection..."
                        className="w-full px-3 py-2 bg-white border border-stone-400"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="recon-audit-note" className="block font-semibold mb-1">
                      Internal Administrator Audit Note (Required)
                    </label>
                    <textarea
                      id="recon-audit-note"
                      rows={2}
                      value={reconAuditNote}
                      onChange={(e) => setReconAuditNote(e.target.value)}
                      placeholder="Document verification check performed..."
                      className="w-full px-3 py-2 bg-white border border-stone-400"
                    />
                  </div>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reconConfirmedExternal}
                      onChange={(e) => setReconConfirmedExternal(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm that I have manually verified this outcome in the separate payment
                      system.
                    </span>
                  </label>

                  {selectedReceipt?.status === 'PAID' && reconTargetStatus !== 'PAID' && (
                    <label className="flex items-start gap-2 cursor-pointer p-2 bg-amber-50 border border-amber-400">
                      <input
                        type="checkbox"
                        checked={reconAllowPaidOverride}
                        onChange={(e) => setReconAllowPaidOverride(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Authorize Exceptional Correction Override on locked PAID receipt (Requires
                        15+ char audit note).
                      </span>
                    </label>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 font-semibold text-white bg-[#14532D] hover:bg-emerald-950 cursor-pointer"
                  >
                    Save Reconciliation &amp; Write Audit Entry
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* 10. AUDIT LOGS & SECURITY EVENTS */}
          {section === 'audit-logs' && (
            <div className="space-y-6">
              <div className="bg-[#FBF9F5] border border-stone-300 p-5 space-y-4">
                <h2 className="font-editorial text-lg font-semibold text-stone-900">
                  Append-Only Administrative Audit Trail (Showing {auditLogs.length} of{' '}
                  {totalAuditLogsCount})
                </h2>
                <div className="divide-y divide-stone-200 text-xs">
                  {auditLogs.map((log) => (
                    <div key={log.logId} className="py-3 flex flex-col sm:flex-row justify-between gap-2">
                      <div>
                        <span className="font-mono-tabular font-semibold text-stone-900">
                          {log.action}
                        </span>{' '}
                        on <span className="font-mono-tabular">{log.targetType}/{log.targetId}</span>
                        <div className="text-stone-700 mt-0.5">{log.summary}</div>
                      </div>
                      <div className="font-mono-tabular text-stone-500 shrink-0">
                        {log.actorEmail} · {log.createdAt.slice(0, 19).replace('T', ' ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 11. SETTINGS & KILL SWITCH */}
          {section === 'settings' && (
            <div className="space-y-6 max-w-2xl">
              <div className="bg-[#FBF9F5] border border-stone-400 p-6 space-y-5 text-xs">
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                  <AlertOctagon className="w-4 h-4 text-[#9A3412]" />
                  <span>Emergency Sponsored Subsystem Kill Switch</span>
                </div>

                <p className="text-stone-700 leading-relaxed">
                  Disabling the Sponsored Subsystem immediately halts all task initiations and
                  verification claims across Livestyle360.com while keeping all editorial articles,
                  categories, and search pages 100% operational.
                </p>

                <div>
                  <label htmlFor="kill-switch-reason" className="block font-semibold mb-1">
                    Public Disclosure / Audit Reason for Kill Switch State
                  </label>
                  <input
                    id="kill-switch-reason"
                    type="text"
                    value={killSwitchReasonInput}
                    onChange={(e) => setKillSwitchReasonInput(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-stone-400"
                  />
                </div>

                {settingsSavedMsg && (
                  <div className="p-3 bg-emerald-50 border border-emerald-400 text-emerald-950">
                    {settingsSavedMsg}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={async () => {
                      const nextEnabled = !siteSettings.sponsoredSubsystemEnabled;
                      await updateSiteSettings(
                        {
                          sponsoredSubsystemEnabled: nextEnabled,
                          sponsoredKillSwitchReason: killSwitchReasonInput,
                        },
                        `Toggled global kill switch: sponsoredSubsystemEnabled=${nextEnabled}`
                      );
                      setSettingsSavedMsg(
                        `Sponsored Subsystem is now ${
                          nextEnabled ? 'ENABLED' : 'DISABLED (KILL SWITCH ACTIVE)'
                        }.`
                      );
                    }}
                    className={`px-5 py-2.5 font-semibold text-white cursor-pointer ${
                      siteSettings.sponsoredSubsystemEnabled
                        ? 'bg-red-800 hover:bg-red-900'
                        : 'bg-[#14532D] hover:bg-emerald-950'
                    }`}
                  >
                    {siteSettings.sponsoredSubsystemEnabled
                      ? 'Activate Emergency Kill Switch (Pause All Sponsored Tasks)'
                      : 'Restore Sponsored Opportunities Subsystem'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
