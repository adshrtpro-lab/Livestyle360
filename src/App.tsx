/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppLink, PublicLayout, SeoHead } from './components/Layout';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { AdminConsolePage, type AdminSection } from './pages/AdminPages';
import {
  ArticleDetailPage,
  AuthorProfilePage,
  CategoryPage,
  HomePage,
  SearchPage,
} from './pages/EditorialPages';
import { LegalPageView } from './pages/LegalPages';
import {
  ReceiptLookupPage,
  RewardsTermsPage,
  SponsoredDetailPage,
  SponsoredHowItWorksPage,
  SponsoredOverviewPage,
  TaskCompletePage,
  TaskStartPage,
} from './pages/SponsoredPages';

const RouteDispatcher: React.FC = () => {
  const { currentPath } = usePlatform();
  const cleanPath = currentPath.replace(/\/+$/, '') || '/';

  // 1. Editorial Routes
  if (cleanPath === '/') {
    return <HomePage />;
  }
  if (cleanPath.startsWith('/category/')) {
    const slug = decodeURIComponent(cleanPath.slice('/category/'.length));
    return <CategoryPage slug={slug} />;
  }
  if (cleanPath.startsWith('/article/')) {
    const slug = decodeURIComponent(cleanPath.slice('/article/'.length));
    return <ArticleDetailPage slug={slug} />;
  }
  if (cleanPath === '/search') {
    return <SearchPage />;
  }
  if (cleanPath.startsWith('/authors/')) {
    const slug = decodeURIComponent(cleanPath.slice('/authors/'.length));
    return <AuthorProfilePage slug={slug} />;
  }

  // 2. Sponsored Opportunities & Task Workflow Routes
  if (cleanPath === '/sponsored') {
    return <SponsoredOverviewPage />;
  }
  if (cleanPath === '/sponsored/how-it-works') {
    return <SponsoredHowItWorksPage />;
  }
  if (cleanPath.startsWith('/sponsored/')) {
    const slug = decodeURIComponent(cleanPath.slice('/sponsored/'.length));
    return <SponsoredDetailPage slug={slug} />;
  }
  if (cleanPath === '/task/start') {
    return <TaskStartPage />;
  }
  if (cleanPath === '/task/complete') {
    return <TaskCompletePage />;
  }
  if (cleanPath === '/receipt') {
    return <ReceiptLookupPage />;
  }
  if (cleanPath === '/rewards/terms') {
    return <RewardsTermsPage />;
  }

  // 3. Trust & Legal Pages
  if (
    cleanPath === '/about' ||
    cleanPath === '/contact' ||
    cleanPath === '/privacy-policy' ||
    cleanPath === '/terms' ||
    cleanPath === '/editorial-policy' ||
    cleanPath === '/advertising-disclosure' ||
    cleanPath === '/cookies'
  ) {
    const pageType = cleanPath.slice(1) as
      | 'about'
      | 'contact'
      | 'privacy-policy'
      | 'terms'
      | 'editorial-policy'
      | 'advertising-disclosure'
      | 'cookies';
    return <LegalPageView pageType={pageType} />;
  }

  // 4. Administrative Routes
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    const sub = cleanPath === '/admin' ? 'overview' : cleanPath.slice('/admin/'.length);
    const validSections: AdminSection[] = [
      'overview',
      'articles',
      'categories',
      'authors',
      'media',
      'sponsored',
      'tasks',
      'tokens',
      'providers',
      'audit-logs',
      'settings',
    ];
    const section: AdminSection = validSections.includes(sub as AdminSection)
      ? (sub as AdminSection)
      : 'overview';
    return <AdminConsolePage section={section} />;
  }

  // 5. Fallback 404 Page
  return (
    <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
      <SeoHead
        title="Page Not Found (404) | Livestyle360"
        description="The requested page could not be found on Livestyle360.com."
        canonicalPath={cleanPath}
        noindex={true}
      />
      <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
        HTTP 404 · Page Not Found
      </div>
      <h1 className="font-editorial text-3xl font-semibold text-stone-900">
        We Could Not Find That Page
      </h1>
      <p className="text-sm text-stone-600 max-w-md mx-auto">
        The URL <code>{cleanPath}</code> does not match any published page on Livestyle360.com.
      </p>
      <div className="pt-2">
        <AppLink
          href="/"
          className="inline-block px-5 py-2.5 text-xs font-semibold text-white bg-stone-900"
        >
          Return to Livestyle360 Homepage
        </AppLink>
      </div>
    </div>
  );
};

export default function App() {
  return (
    <PlatformProvider>
      <PublicLayout>
        <RouteDispatcher />
      </PublicLayout>
    </PlatformProvider>
  );
}
