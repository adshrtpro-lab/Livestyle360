import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  INITIAL_ARTICLES,
  INITIAL_AUTHORS,
  INITIAL_CATEGORIES,
  INITIAL_OPPORTUNITIES,
  INITIAL_PROVIDERS,
  INITIAL_SITE_SETTINGS,
} from '../data/seedData';
import { auth, signInAdminWithGoogle, signOutAdmin } from '../firebase';
import { sanitizeEditorialHtml, toPublicArticleView } from '../lib/domainRules';
import type {
  AnalyticsEventName,
  Article,
  AuditLogEntry,
  Author,
  Category,
  CompletionReceipt,
  LedgerCounts,
  MediaAssetItem,
  ProviderRegistryItem,
  PublicEditorialSnapshot,
  PublicReceiptView,
  SecurityEventEntry,
  SiteSettings,
  SponsoredOpportunity,
  TaskCompletion,
  TaskSession,
} from '../types/domain';

export interface TransientVerifiedReceiptState {
  receipt: PublicReceiptView;
  secretCompletionToken: string;
  session: TaskSession;
}

interface AnalyticsEventRecord {
  id: string;
  event: AnalyticsEventName;
  path: string;
  metadataSummary: string;
  timestamp: string;
}

interface PlatformContextValue {
  // Navigation
  currentPath: string;
  searchQuery: string;
  navigate: (to: string) => void;

  // Auth & Admin (Real Firebase Authentication required; local admin bypass removed per AUD-03)
  currentUser: User | null;
  isAdminAuthenticated: boolean;
  adminEmail: string;
  getAdminIdToken: () => Promise<string | null>;
  loginWithGoogle: () => Promise<void>;
  logoutAdmin: () => Promise<void>;

  // Core Data
  articles: Article[];
  categories: Category[];
  authors: Author[];
  siteSettings: SiteSettings;
  providers: ProviderRegistryItem[];
  opportunities: SponsoredOpportunity[];
  taskSessions: TaskSession[];
  taskCompletions: TaskCompletion[];
  receipts: CompletionReceipt[];
  auditLogs: AuditLogEntry[];
  securityEvents: SecurityEventEntry[];
  ledgerCounts: LedgerCounts;
  mediaAssets: MediaAssetItem[];
  analyticsEvents: AnalyticsEventRecord[];
  analyticsConsent: boolean;
  setAnalyticsConsent: (allowed: boolean) => void;

  // Server-issued anonymous session indicator (authoritative identity is held in a signed HttpOnly cookie)
  participantSessionKey: string;

  // In-memory-only one-time verified receipt credential holder (AUD-07: never written to sessionStorage/localStorage/URL)
  transientVerifiedReceipt: TransientVerifiedReceiptState | null;
  setTransientVerifiedReceipt: (next: TransientVerifiedReceiptState | null) => void;

  // Actions
  saveArticle: (article: Article) => Promise<{ ok: boolean; error?: string }>;
  deleteArticleById: (articleId: string) => Promise<void>;
  saveCategory: (category: Category) => Promise<void>;
  saveAuthor: (author: Author) => Promise<void>;
  saveMediaAsset: (asset: MediaAssetItem) => void;
  updateSiteSettings: (
    next: Partial<SiteSettings>,
    auditNote: string
  ) => Promise<{ ok: boolean; error?: string }>;
  saveProvider: (
    provider: ProviderRegistryItem,
    auditNote: string
  ) => Promise<{ ok: boolean; error?: string }>;
  saveOpportunity: (
    opportunity: SponsoredOpportunity,
    auditNote: string
  ) => Promise<{ ok: boolean; error?: string }>;
  refreshServerLedger: () => Promise<void>;
  recordAuditLog: (
    action: string,
    targetType: string,
    targetId: string,
    summary: string
  ) => Promise<void>;
  trackEvent: (event: AnalyticsEventName, metadataSummary?: string) => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

const ANALYTICS_CONSENT_STORAGE = 'livestyle360_analytics_consent_v1';
const AUTHORIZED_ADMIN_EMAIL = 'adshrtpro@gmail.com';

const INITIAL_MEDIA_ASSETS: MediaAssetItem[] = [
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

export const PlatformProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentPath, setCurrentPath] = useState<string>(() => window.location.pathname || '/');
  const [searchQuery, setSearchQuery] = useState<string>(() => window.location.search || '');

  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const [articles, setArticles] = useState<Article[]>(() =>
    INITIAL_ARTICLES.filter((a) => a.status === 'PUBLISHED').map((a) => toPublicArticleView(a))
  );
  const [categories, setCategories] = useState<Category[]>(INITIAL_CATEGORIES);
  const [authors, setAuthors] = useState<Author[]>(INITIAL_AUTHORS);
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(INITIAL_SITE_SETTINGS);
  const [providers, setProviders] = useState<ProviderRegistryItem[]>(INITIAL_PROVIDERS);
  const [opportunities, setOpportunities] = useState<SponsoredOpportunity[]>(INITIAL_OPPORTUNITIES);

  const [taskSessions, setTaskSessions] = useState<TaskSession[]>([]);
  const [taskCompletions, setTaskCompletions] = useState<TaskCompletion[]>([]);
  const [receipts, setReceipts] = useState<CompletionReceipt[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventEntry[]>([]);
  const [ledgerCounts, setLedgerCounts] = useState<LedgerCounts>({
    totalTaskSessions: 0,
    totalTaskCompletions: 0,
    totalReceipts: 0,
    pendingReceiptsCount: 0,
    approvedReceiptsCount: 0,
    paidReceiptsCount: 0,
    rejectedOrExpiredReceiptsCount: 0,
    totalSecurityEvents: 0,
    totalAuditLogs: 0,
  });
  const [mediaAssets, setMediaAssets] = useState<MediaAssetItem[]>(INITIAL_MEDIA_ASSETS);
  const [analyticsEvents, setAnalyticsEvents] = useState<AnalyticsEventRecord[]>([]);

  const [analyticsConsent, setAnalyticsConsentState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ANALYTICS_CONSENT_STORAGE) !== 'declined';
    } catch {
      return true;
    }
  });

  // Authoritative anonymous participant identity is issued and verified server-side via HttpOnly cookie `ls360_pid`
  const [participantSessionKey] = useState<string>('server-signed-httponly-cookie');
  const [transientVerifiedReceipt, setTransientVerifiedReceipt] =
    useState<TransientVerifiedReceiptState | null>(null);

  // Sync browser history navigation
  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname || '/');
      setSearchQuery(window.location.search || '');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string) => {
    const url = new URL(to, window.location.origin);
    window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setCurrentPath(url.pathname);
    setSearchQuery(url.search);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Listen to Firebase Auth state for Google administrator sign-in
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsub();
  }, []);

  const isAdminAuthenticated = Boolean(
    currentUser &&
      currentUser.emailVerified &&
      currentUser.email?.toLowerCase() === AUTHORIZED_ADMIN_EMAIL
  );

  const adminEmail = isAdminAuthenticated ? currentUser?.email || AUTHORIZED_ADMIN_EMAIL : '';

  const getAdminIdToken = useCallback(async (): Promise<string | null> => {
    if (!currentUser || !isAdminAuthenticated) return null;
    try {
      return await currentUser.getIdToken();
    } catch {
      return null;
    }
  }, [currentUser, isAdminAuthenticated]);

  const fetchPublicEditorial = useCallback(async () => {
    try {
      const res = await fetch('/api/public/editorial', {
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data = (await res.json()) as PublicEditorialSnapshot;
        if (data.siteSettings) {
          setSiteSettings(data.siteSettings);
        }
        if (Array.isArray(data.articles)) {
          setArticles(
            data.articles
              .filter((a) => a.status === 'PUBLISHED')
              .map((a) => toPublicArticleView(a))
          );
        }
        if (Array.isArray(data.categories)) {
          setCategories(
            [...data.categories].sort((a, b) => a.displayOrder - b.displayOrder)
          );
        }
        if (Array.isArray(data.authors)) {
          setAuthors(data.authors);
        }
      }
    } catch {
      // Retain sanitized seed fallback if offline
    }
  }, []);

  const refreshServerLedger = useCallback(async () => {
    try {
      const pubRes = await fetch('/api/opportunities', {
        credentials: 'same-origin',
      });
      if (pubRes.ok) {
        const pubData = await pubRes.json();
        if (Array.isArray(pubData.opportunities) && !isAdminAuthenticated) {
          setOpportunities(pubData.opportunities);
        }
      }
    } catch {
      // Ignore network error during public opportunity refresh
    }

    if (!isAdminAuthenticated || !currentUser) {
      await fetchPublicEditorial();
      return;
    }

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/admin/ledger-state', {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Firebase-Auth': token,
        },
        credentials: 'same-origin',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.siteSettings) setSiteSettings(data.siteSettings);
      if (Array.isArray(data.articles)) {
        setArticles(
          data.articles.map((a: Article) => ({
            ...a,
            body: sanitizeEditorialHtml(a.body),
          }))
        );
      }
      if (Array.isArray(data.categories)) setCategories(data.categories);
      if (Array.isArray(data.authors)) setAuthors(data.authors);
      if (Array.isArray(data.mediaAssets)) setMediaAssets(data.mediaAssets);
      if (Array.isArray(data.providers)) setProviders(data.providers);
      if (Array.isArray(data.opportunities)) setOpportunities(data.opportunities);
      if (Array.isArray(data.taskSessions)) setTaskSessions(data.taskSessions);
      if (Array.isArray(data.taskCompletions)) setTaskCompletions(data.taskCompletions);
      if (Array.isArray(data.completionReceipts)) setReceipts(data.completionReceipts);
      if (Array.isArray(data.securityEvents)) setSecurityEvents(data.securityEvents);
      if (Array.isArray(data.auditLogs)) setAuditLogs(data.auditLogs);
      if (data.ledgerCounts && typeof data.ledgerCounts === 'object') {
        setLedgerCounts(data.ledgerCounts as LedgerCounts);
      }
    } catch {
      // Ignore transient network error during poll
    }
  }, [currentUser, isAdminAuthenticated, fetchPublicEditorial]);

  // Initial load & refresh when auth changes
  useEffect(() => {
    refreshServerLedger();
  }, [refreshServerLedger]);

  // P5B-06: Administrative audit logs are generated exclusively inside server-side mutation transactions.
  const recordAuditLog = useCallback(
    async (_action: string, _targetType: string, _targetId: string, _summary: string) => {
      // No-op: duplicate client-initiated audit-log calls are disabled per P5B-06 & Safeguard F.
    },
    []
  );

  const trackEvent = useCallback(
    (event: AnalyticsEventName, metadataSummary = '') => {
      if (!siteSettings.analyticsEnabled || !analyticsConsent) return;
      const record: AnalyticsEventRecord = {
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        event,
        path: currentPath,
        metadataSummary,
        timestamp: new Date().toISOString(),
      };
      setAnalyticsEvents((prev) => [record, ...prev.slice(0, 99)]);
    },
    [siteSettings.analyticsEnabled, analyticsConsent, currentPath]
  );

  const setAnalyticsConsent = useCallback((allowed: boolean) => {
    setAnalyticsConsentState(allowed);
    try {
      localStorage.setItem(ANALYTICS_CONSENT_STORAGE, allowed ? 'accepted' : 'declined');
    } catch {
      // Ignore storage error
    }
  }, []);

  const saveArticle = useCallback(
    async (article: Article): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdminAuthenticated || !currentUser) {
        return { ok: false, error: 'Administrator authentication required.' };
      }
      const sanitizedArticle: Article = {
        ...article,
        body: sanitizeEditorialHtml(article.body),
        updatedAt: new Date().toISOString(),
      };

      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/articles', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ article: sanitizedArticle }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'Failed to save article on server.' };
        }
        const savedArticle = data.article as Article;
        setArticles((prev) => {
          const exists = prev.some((a) => a.id === savedArticle.id);
          return exists
            ? prev.map((a) => (a.id === savedArticle.id ? savedArticle : a))
            : [savedArticle, ...prev];
        });
        if (data.auditLog) {
          setAuditLogs((prev) => [data.auditLog, ...prev]);
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error communicating with editorial server.' };
      }
    },
    [currentUser, isAdminAuthenticated]
  );

  const deleteArticleById = useCallback(
    async (articleId: string) => {
      if (!isAdminAuthenticated || !currentUser) return;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch(`/api/admin/articles/${encodeURIComponent(articleId)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
        });
        if (res.ok) {
          const data = await res.json();
          setArticles((prev) => prev.filter((a) => a.id !== articleId));
          if (data.auditLog) {
            setAuditLogs((prev) => [data.auditLog, ...prev]);
          }
        }
      } catch {
        // Ignore network error
      }
    },
    [currentUser, isAdminAuthenticated]
  );

  const saveCategory = useCallback(
    async (category: Category) => {
      if (!isAdminAuthenticated || !currentUser) return;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/categories', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ category }),
        });
        if (res.ok) {
          const data = await res.json();
          const saved = data.category as Category;
          setCategories((prev) => {
            const exists = prev.some((c) => c.id === saved.id);
            const next = exists
              ? prev.map((c) => (c.id === saved.id ? saved : c))
              : [...prev, saved];
            return next.sort((a, b) => a.displayOrder - b.displayOrder);
          });
          if (data.auditLog) {
            setAuditLogs((prev) => [data.auditLog, ...prev]);
          }
        }
      } catch {
        // Ignore network error
      }
    },
    [currentUser, isAdminAuthenticated]
  );

  const saveAuthor = useCallback(
    async (author: Author) => {
      if (!isAdminAuthenticated || !currentUser) return;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/authors', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ author }),
        });
        if (res.ok) {
          const data = await res.json();
          const saved = data.author as Author;
          setAuthors((prev) => {
            const exists = prev.some((a) => a.id === saved.id);
            return exists ? prev.map((a) => (a.id === saved.id ? saved : a)) : [...prev, saved];
          });
          if (data.auditLog) {
            setAuditLogs((prev) => [data.auditLog, ...prev]);
          }
        }
      } catch {
        // Ignore network error
      }
    },
    [currentUser, isAdminAuthenticated]
  );

  const saveMediaAsset = useCallback(
    (asset: MediaAssetItem) => {
      if (!isAdminAuthenticated || !currentUser) return;
      void (async () => {
        try {
          const token = await currentUser.getIdToken();
          const res = await fetch('/api/admin/media', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
              'X-Firebase-Auth': token,
            },
            credentials: 'same-origin',
            body: JSON.stringify({ asset }),
          });
          if (res.ok) {
            const data = await res.json();
            const saved = data.asset as MediaAssetItem;
            setMediaAssets((prev) => {
              const exists = prev.some((m) => m.id === saved.id);
              return exists ? prev.map((m) => (m.id === saved.id ? saved : m)) : [saved, ...prev];
            });
            if (data.auditLog) {
              setAuditLogs((prev) => [data.auditLog, ...prev]);
            }
          }
        } catch {
          // Ignore network error
        }
      })();
    },
    [currentUser, isAdminAuthenticated]
  );

  const updateSiteSettings = useCallback(
    async (
      next: Partial<SiteSettings>,
      auditNote: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdminAuthenticated || !currentUser) {
        return { ok: false, error: 'Administrator authentication required.' };
      }
      const updated: SiteSettings = {
        ...siteSettings,
        ...next,
        updatedBy: adminEmail || 'admin',
        updatedAt: new Date().toISOString(),
      };

      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/sync-config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ siteSettings: updated, auditNote }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'Failed to update site settings.' };
        }
        setSiteSettings(updated);
        if (data.auditLog) {
          setAuditLogs((prev) => [data.auditLog, ...prev]);
        }
        await refreshServerLedger();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error communicating with server.' };
      }
    },
    [siteSettings, adminEmail, isAdminAuthenticated, currentUser, refreshServerLedger]
  );

  const saveProvider = useCallback(
    async (
      provider: ProviderRegistryItem,
      auditNote: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdminAuthenticated || !currentUser) {
        return { ok: false, error: 'Administrator authentication required.' };
      }
      const nextList = providers.some((p) => p.providerId === provider.providerId)
        ? providers.map((p) => (p.providerId === provider.providerId ? provider : p))
        : [...providers, provider];

      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/sync-config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ providers: [provider], auditNote }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: data.error || 'Server rejected provider configuration.',
          };
        }
        setProviders(nextList);
        if (data.auditLog) {
          setAuditLogs((prev) => [data.auditLog, ...prev]);
        }
        await refreshServerLedger();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error communicating with server.' };
      }
    },
    [providers, isAdminAuthenticated, currentUser, refreshServerLedger]
  );

  const saveOpportunity = useCallback(
    async (
      opportunity: SponsoredOpportunity,
      auditNote: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdminAuthenticated || !currentUser) {
        return { ok: false, error: 'Administrator authentication required.' };
      }
      const nextList = opportunities.some((o) => o.opportunityId === opportunity.opportunityId)
        ? opportunities.map((o) =>
            o.opportunityId === opportunity.opportunityId ? opportunity : o
          )
        : [...opportunities, opportunity];

      try {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/sync-config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Firebase-Auth': token,
          },
          credentials: 'same-origin',
          body: JSON.stringify({ opportunities: [opportunity], auditNote }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: data.error || 'Server rejected opportunity configuration.',
          };
        }
        setOpportunities(nextList);
        if (data.auditLog) {
          setAuditLogs((prev) => [data.auditLog, ...prev]);
        }
        await refreshServerLedger();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error communicating with server.' };
      }
    },
    [opportunities, isAdminAuthenticated, currentUser, refreshServerLedger]
  );

  const loginWithGoogle = useCallback(async () => {
    await signInAdminWithGoogle();
  }, []);

  const logoutAdmin = useCallback(async () => {
    try {
      await signOutAdmin();
    } catch {
      // Ignore signout error if not signed into Firebase
    }
  }, []);

  return (
    <PlatformContext.Provider
      value={{
        currentPath,
        searchQuery,
        navigate,
        currentUser,
        isAdminAuthenticated,
        adminEmail,
        getAdminIdToken,
        loginWithGoogle,
        logoutAdmin,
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
        analyticsEvents,
        analyticsConsent,
        setAnalyticsConsent,
        participantSessionKey,
        transientVerifiedReceipt,
        setTransientVerifiedReceipt,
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
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
};

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('usePlatform must be used within a PlatformProvider');
  return ctx;
}
