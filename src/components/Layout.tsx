import React, { useEffect, useState } from 'react';
import { Search, Menu, X, ShieldCheck, Lock } from 'lucide-react';
import { usePlatform } from '../context/PlatformContext';

interface SeoHeadProps {
  title: string;
  description: string;
  canonicalPath: string;
  noindex?: boolean;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
}

export const SeoHead: React.FC<SeoHeadProps> = ({
  title,
  description,
  canonicalPath,
  noindex = false,
  jsonLd,
}) => {
  useEffect(() => {
    document.title = title;
    const setMeta = (selector: string, attr: string, content: string) => {
      let el = document.querySelector(selector);
      if (!el) {
        el = document.createElement('meta');
        if (selector.includes('property=')) {
          const propMatch = selector.match(/property="([^"]+)"/);
          if (propMatch) el.setAttribute('property', propMatch[1]);
        } else {
          const nameMatch = selector.match(/name="([^"]+)"/);
          if (nameMatch) el.setAttribute('name', nameMatch[1]);
        }
        document.head.appendChild(el);
      }
      el.setAttribute(attr, content);
    };

    setMeta('meta[name="description"]', 'content', description);
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', description);
    setMeta(
      'meta[property="og:url"]',
      'content',
      `https://livestyle360.com${canonicalPath === '/' ? '/' : canonicalPath}`
    );
    setMeta('meta[name="robots"]', 'content', noindex ? 'noindex, nofollow' : 'index, follow');

    let canonicalEl = document.querySelector('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute(
      'href',
      `https://livestyle360.com${canonicalPath === '/' ? '/' : canonicalPath}`
    );
  }, [title, description, canonicalPath, noindex]);

  if (!jsonLd) return null;

  const safeJsonLd = JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: safeJsonLd }}
    />
  );
};

export const AppLink: React.FC<{
  href: string;
  className?: string;
  children: React.ReactNode;
  ariaLabel?: string;
  onClick?: () => void;
}> = ({ href, className = '', children, ariaLabel, onClick }) => {
  const { navigate } = usePlatform();
  return (
    <a
      href={href}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (onClick) onClick();
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
      className={className}
    >
      {children}
    </a>
  );
};

export const PublicLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    currentPath,
    navigate,
    siteSettings,
    isAdminAuthenticated,
    analyticsConsent,
    setAnalyticsConsent,
  } = usePlatform();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    { label: 'Technology', href: '/category/technology' },
    { label: 'Education & Careers', href: '/category/education-careers' },
    { label: 'Money', href: '/category/money' },
    { label: 'Lifestyle', href: '/category/lifestyle' },
    { label: 'Entertainment', href: '/category/entertainment' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#FBF9F5]/95 backdrop-blur border-b border-stone-300">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-8 px-4 sm:px-6 lg:px-8 py-3.5">
          {/* Zone 1: Brand Wordmark (single text element) */}
          <AppLink
            href="/"
            className="font-editorial text-xl sm:text-2xl font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0"
          >
            Livestyle360
          </AppLink>

          {/* Zone 2: 5 concise single-line category navigation links */}
          <nav
            aria-label="Primary Editorial Categories"
            className="hidden lg:flex items-center gap-7 text-sm font-medium text-stone-700"
          >
            {navItems.map((item) => {
              const isActive = currentPath === item.href;
              return (
                <AppLink
                  key={item.href}
                  href={item.href}
                  className={`whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive
                      ? 'text-[#9A3412] underline underline-offset-8 decoration-2'
                      : 'hover:text-stone-950 hover:underline underline-offset-8'
                  }`}
                >
                  {item.label}
                </AppLink>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action on desktop + Mobile menu toggle on small screens */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/search')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Search Articles</span>
            </button>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 text-stone-800 hover:bg-stone-200/70 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-[#F7F4EE] border-b border-stone-300 px-4 py-4 space-y-3">
          <div className="text-xs uppercase tracking-widest text-stone-500 font-medium">
            Editorial Sections
          </div>
          <div className="grid grid-cols-1 gap-2">
            {navItems.map((item) => (
              <button
                key={item.href}
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigate(item.href);
                }}
                className="text-left py-2 px-3 text-sm font-medium text-stone-900 hover:bg-stone-200/60"
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="pt-2 border-t border-stone-300 flex flex-wrap gap-4 text-xs text-stone-700">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                navigate('/sponsored');
              }}
              className="font-medium text-[#9A3412]"
            >
              Sponsored Opportunities
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                navigate('/receipt');
              }}
              className="font-medium text-stone-800"
            >
              Receipt Status Lookup
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                navigate('/admin');
              }}
              className="font-medium text-stone-800"
            >
              Admin Console
            </button>
          </div>
        </div>
      )}

      {/* Non-sticky Secondary Operational Utility Ribbon (Separates Sponsored Opportunities & Admin from Editorial Nav) */}
      <div className="bg-[#F3EFE6] border-b border-stone-300/80 text-xs text-stone-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-stone-600">
            <span className="font-medium text-stone-900">livestyle360.com</span>
            <span aria-hidden="true">·</span>
            <span>Independent General-Interest Publication</span>
            <span aria-hidden="true">·</span>
            <AppLink href="/editorial-policy" className="underline hover:text-stone-900">
              Editorial Standards
            </AppLink>
            <span aria-hidden="true">·</span>
            <AppLink href="/advertising-disclosure" className="underline hover:text-stone-900">
              Advertising Disclosure
            </AppLink>
          </div>

          <div className="flex items-center gap-4">
            <AppLink
              href="/sponsored"
              className="font-medium text-[#9A3412] hover:underline whitespace-nowrap"
            >
              Sponsored Opportunities {siteSettings.sponsoredSubsystemEnabled ? '' : '(Paused)'}
            </AppLink>
            <span aria-hidden="true" className="text-stone-400">
              /
            </span>
            <AppLink
              href="/receipt"
              className="font-medium text-stone-700 hover:text-stone-950 hover:underline whitespace-nowrap"
            >
              Task Receipt Lookup
            </AppLink>
            <span aria-hidden="true" className="text-stone-400">
              /
            </span>
            <AppLink
              href="/admin"
              className="inline-flex items-center gap-1 font-medium text-stone-800 hover:text-stone-950 hover:underline whitespace-nowrap"
            >
              <Lock className="w-3 h-3" />
              <span>{isAdminAuthenticated ? 'Admin Console (Active)' : 'Admin'}</span>
            </AppLink>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Editorial, Legal & Disclosure Footer */}
      <footer className="bg-[#1C1917] text-[#EBE6DF] border-t border-stone-800 mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-10 pb-12 border-b border-stone-800">
            <div className="lg:col-span-2 space-y-4">
              <div className="font-editorial text-2xl font-bold text-[#FBF9F5]">
                Livestyle360.com
              </div>
              <p className="text-sm text-stone-300 leading-relaxed max-w-md">
                Livestyle360 is a mobile-first digital publication featuring original guides across
                technology, education &amp; careers, personal finance, lifestyle, and cultural
                criticism. Editorial reporting is strictly independent from our optional Sponsored
                Opportunities subsystem.
              </p>
              <div className="text-xs text-stone-400 space-y-1">
                <div>Domain: https://livestyle360.com</div>
                <div>Editorial Desk: {siteSettings.editorialContactEmail}</div>
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="text-xs uppercase tracking-widest text-stone-400 font-sans font-semibold">
                Editorial Desks
              </h2>
              <ul className="space-y-2 text-sm text-stone-300">
                {navItems.map((item) => (
                  <li key={item.href}>
                    <AppLink href={item.href} className="hover:text-white hover:underline">
                      {item.label}
                    </AppLink>
                  </li>
                ))}
                <li>
                  <AppLink href="/search" className="hover:text-white hover:underline">
                    Article Archive &amp; Search
                  </AppLink>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h2 className="text-xs uppercase tracking-widest text-stone-400 font-sans font-semibold">
                Sponsored Subsystem
              </h2>
              <ul className="space-y-2 text-sm text-stone-300">
                <li>
                  <AppLink href="/sponsored" className="hover:text-white hover:underline">
                    Sponsored Opportunities Hub
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/sponsored/how-it-works" className="hover:text-white hover:underline">
                    How Verification Works
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/receipt" className="hover:text-white hover:underline">
                    Task Receipt &amp; Token Lookup
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/rewards/terms" className="hover:text-white hover:underline">
                    Reward Terms &amp; Eligibility
                  </AppLink>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h2 className="text-xs uppercase tracking-widest text-stone-400 font-sans font-semibold">
                Trust, Legal &amp; Policy
              </h2>
              <ul className="space-y-2 text-sm text-stone-300">
                <li>
                  <AppLink href="/about" className="hover:text-white hover:underline">
                    About Livestyle360
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/editorial-policy" className="hover:text-white hover:underline">
                    Editorial Policy
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/advertising-disclosure" className="hover:text-white hover:underline">
                    Advertising Disclosure
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/privacy-policy" className="hover:text-white hover:underline">
                    Privacy Policy
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/terms" className="hover:text-white hover:underline">
                    Terms of Use
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/cookies" className="hover:text-white hover:underline">
                    Cookie &amp; Measurement Policy
                  </AppLink>
                </li>
                <li>
                  <AppLink href="/contact" className="hover:text-white hover:underline">
                    Contact &amp; Corrections
                  </AppLink>
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-stone-400">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-stone-300" />
              <span>
                © {new Date().getFullYear()} Livestyle360.com. Separate from AdShrtPro and external
                settlement systems.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 cursor-pointer text-stone-300">
                <input
                  type="checkbox"
                  checked={analyticsConsent}
                  onChange={(e) => setAnalyticsConsent(e.target.checked)}
                  className="accent-[#9A3412]"
                />
                <span>Allow privacy-conscious page measurement</span>
              </label>
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-white"
              >
                XML Sitemap
              </a>
              <a
                href="/robots.txt"
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-white"
              >
                robots.txt
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
