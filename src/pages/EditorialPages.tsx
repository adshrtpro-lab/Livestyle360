import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpen, ExternalLink, Search, ShieldAlert } from 'lucide-react';
import { EditorialArtwork } from '../components/EditorialArtwork';
import { AppLink, SeoHead } from '../components/Layout';
import { usePlatform } from '../context/PlatformContext';
import {
  buildArticleJsonLd,
  isOpportunityPubliclyEligible,
  sanitizeEditorialHtml,
} from '../lib/domainRules';

export const HomePage: React.FC = () => {
  const {
    articles,
    categories,
    authors,
    opportunities,
    providers,
    siteSettings,
    navigate,
    trackEvent,
  } = usePlatform();

  const publishedArticles = useMemo(
    () =>
      articles
        .filter((a) => a.status === 'PUBLISHED')
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    [articles]
  );

  const featuredArticle = useMemo(
    () => publishedArticles.find((a) => a.isFeatured) || publishedArticles[0],
    [publishedArticles]
  );

  const secondaryArticles = useMemo(
    () => publishedArticles.filter((a) => a.id !== featuredArticle?.id),
    [publishedArticles, featuredArticle]
  );

  const approvedOpportunities = useMemo(() => {
    if (!siteSettings.sponsoredSubsystemEnabled) return [];
    return opportunities.filter((opp) => {
      const prov = providers.find((p) => p.providerId === opp.providerId) ?? null;
      return isOpportunityPubliclyEligible(siteSettings, prov, opp);
    });
  }, [opportunities, providers, siteSettings]);

  const getAuthorName = (slug: string) =>
    authors.find((a) => a.slug === slug)?.name || 'Editorial Desk';

  const getCategoryName = (slug: string) =>
    categories.find((c) => c.slug === slug)?.name || slug;

  const hasDemoContent = publishedArticles.some((a) => a.isDemoContent);

  return (
    <>
      <SeoHead
        title="Livestyle360 — Independent Digital Publication & Practical Guides"
        description="Original reporting and practical guides across technology, careers, personal finance, lifestyle, and entertainment on Livestyle360.com."
        canonicalPath="/"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'Livestyle360',
          url: 'https://livestyle360.com',
          potentialAction: {
            '@type': 'SearchAction',
            target: 'https://livestyle360.com/search?q={search_term_string}',
            'query-input': 'required name=search_term_string',
          },
        }}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-16">
        {/* Transparent Seed Demonstration Notice (Required by Section 6: Never pretend seed content is live editorial work) */}
        {hasDemoContent && (
          <div className="bg-[#F3EFE6] border border-stone-300 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-stone-700">
            <div>
              <strong className="font-semibold text-stone-900">
                Editorial Demonstration Seed Active:
              </strong>{' '}
              Articles marked <em>Demonstration Content</em> are initial reference guides seeded so
              you can evaluate layout, search, and access controls. Manage or replace them in{' '}
              <AppLink href="/admin/articles" className="underline font-medium text-[#9A3412]">
                Admin &rarr; Articles
              </AppLink>
              .
            </div>
            <AppLink
              href="/editorial-policy"
              className="underline text-stone-900 font-medium whitespace-nowrap shrink-0"
            >
              Read Editorial Policy
            </AppLink>
          </div>
        )}

        {/* Tier 1 Salience: Lead Editorial Feature */}
        {featuredArticle ? (
          <section aria-labelledby="lead-story-heading">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start pb-12 border-b border-stone-300">
              <div className="lg:col-span-7 min-w-0 overflow-hidden">
                <AppLink href={`/article/${featuredArticle.slug}`} className="block w-full">
                  <EditorialArtwork
                    src={featuredArticle.featuredImage}
                    alt={featuredArticle.imageAlt}
                    categorySlug={featuredArticle.categorySlug}
                    aspectClass="aspect-[16/10]"
                  />
                </AppLink>
              </div>

              <div className="lg:col-span-5 min-w-0 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  {/* Zero-Pill Metadata Discipline: Clean unboxed text with · separators */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 uppercase tracking-widest">
                    <span className="font-semibold text-[#9A3412]">
                      Lead Story / {getCategoryName(featuredArticle.categorySlug)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {featuredArticle.readingTimeMinutes} min read
                    </span>
                    {featuredArticle.isDemoContent && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Demonstration Content</span>
                      </>
                    )}
                  </div>

                  <h1
                    id="lead-story-heading"
                    className="font-editorial text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold text-stone-900 leading-[1.15]"
                  >
                    <AppLink
                      href={`/article/${featuredArticle.slug}`}
                      className="hover:text-[#9A3412] transition-colors"
                    >
                      {featuredArticle.title}
                    </AppLink>
                  </h1>

                  <p className="text-base text-stone-700 leading-relaxed">
                    {featuredArticle.excerpt}
                  </p>
                </div>

                <div className="pt-4 border-t border-stone-200 flex items-center justify-between gap-4">
                  <div className="text-xs text-stone-600">
                    By{' '}
                    <AppLink
                      href={`/authors/${featuredArticle.authorSlug}`}
                      className="font-semibold text-stone-900 hover:underline"
                    >
                      {getAuthorName(featuredArticle.authorSlug)}
                    </AppLink>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <time dateTime={featuredArticle.publishedAt} className="font-mono-tabular">
                      {featuredArticle.publishedAt.slice(0, 10)}
                    </time>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate(`/article/${featuredArticle.slug}`)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#9A3412] hover:bg-[#7C2D12] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Read Full Guide</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="border border-stone-300 bg-[#F7F4EE] p-10 text-center space-y-3">
            <h1 className="font-editorial text-2xl font-semibold text-stone-900">
              No Published Articles Available Yet
            </h1>
            <p className="text-sm text-stone-600 max-w-lg mx-auto">
              The publication archive currently has zero published stories. Administrators can
              publish articles via the Editorial CMS.
            </p>
          </section>
        )}

        {/* Tier 2 Salience: Latest Dispatches & Practical Guides */}
        {secondaryArticles.length > 0 && (
          <section aria-labelledby="latest-dispatches-heading" className="space-y-8">
            <div className="flex items-baseline justify-between border-b border-stone-300 pb-3">
              <h2
                id="latest-dispatches-heading"
                className="font-editorial text-2xl sm:text-3xl font-semibold text-stone-900"
              >
                01. Latest Editorial Guides
              </h2>
              <AppLink
                href="/search"
                className="text-xs font-semibold text-[#9A3412] hover:underline whitespace-nowrap"
              >
                Browse Full Archive &rarr;
              </AppLink>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              {secondaryArticles.map((article) => (
                <article
                  key={article.id}
                  className="flex flex-col justify-between border-b sm:border-b-0 pb-6 sm:pb-0 border-stone-200 space-y-4"
                >
                  <div className="space-y-3">
                    <AppLink href={`/article/${article.slug}`} className="block">
                      <EditorialArtwork
                        src={article.featuredImage}
                        alt={article.imageAlt}
                        categorySlug={article.categorySlug}
                        aspectClass="aspect-[4/3]"
                      />
                    </AppLink>

                    <div className="flex items-center gap-1.5 text-xs text-stone-600">
                      <AppLink
                        href={`/category/${article.categorySlug}`}
                        className="font-semibold text-[#9A3412] hover:underline"
                      >
                        {getCategoryName(article.categorySlug)}
                      </AppLink>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{article.readingTimeMinutes} min</span>
                      {article.isDemoContent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Demo</span>
                        </>
                      )}
                    </div>

                    <h3 className="font-editorial text-lg font-semibold text-stone-900 leading-snug">
                      <AppLink
                        href={`/article/${article.slug}`}
                        className="hover:text-[#9A3412] transition-colors"
                      >
                        {article.title}
                      </AppLink>
                    </h3>

                    <p className="text-sm text-stone-600 line-clamp-3 leading-relaxed">
                      {article.excerpt}
                    </p>
                  </div>

                  <div className="pt-2 text-xs text-stone-500">
                    By{' '}
                    <AppLink
                      href={`/authors/${article.authorSlug}`}
                      className="text-stone-800 font-medium hover:underline"
                    >
                      {getAuthorName(article.authorSlug)}
                    </AppLink>{' '}
                    · <span className="font-mono-tabular">{article.publishedAt.slice(0, 10)}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Tier 3 Salience: Editorial Departments & Category Directory */}
        <section aria-labelledby="departments-heading" className="space-y-8 pt-4">
          <div className="flex items-baseline justify-between border-b border-stone-300 pb-3">
            <h2
              id="departments-heading"
              className="font-editorial text-2xl sm:text-3xl font-semibold text-stone-900"
            >
              02. Coverage Desks &amp; Topic Directories
            </h2>
            <span className="text-xs text-stone-500">
              {categories.length} Editorial {categories.length === 1 ? 'Desk' : 'Desks'}
            </span>
          </div>

          {categories.length === 0 ? (
            <div className="border border-stone-300 bg-[#F7F4EE] p-8 text-center space-y-2">
              <div className="font-editorial text-xl font-semibold text-stone-900">
                Editorial Desks Preparing for Publication
              </div>
              <p className="text-xs text-stone-600 max-w-lg mx-auto">
                Live coverage desks and topic directories will appear here once editorial sections
                are published in the authoritative store.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
              {categories
                .slice()
                .sort((a, b) => a.displayOrder - b.displayOrder)
                .map((cat) => {
                  const count = publishedArticles.filter((a) => a.categorySlug === cat.slug).length;
                  return (
                    <div
                      key={cat.id}
                      className="border border-stone-300 bg-[#F7F4EE] p-5 flex flex-col justify-between space-y-4"
                    >
                      <div className="space-y-2">
                        <div className="text-xs text-stone-500 uppercase tracking-wider">
                          {cat.leadKicker}
                        </div>
                        <h3 className="font-editorial text-xl font-semibold text-stone-900">
                          <AppLink href={`/category/${cat.slug}`} className="hover:text-[#9A3412]">
                            {cat.name}
                          </AppLink>
                        </h3>
                        <p className="text-xs text-stone-600 leading-relaxed">{cat.description}</p>
                      </div>

                      <div className="pt-3 border-t border-stone-200/80 flex items-center justify-between text-xs">
                        <span className="font-mono-tabular text-stone-600">
                          {count} published {count === 1 ? 'guide' : 'guides'}
                        </span>
                        <AppLink
                          href={`/category/${cat.slug}`}
                          className="font-semibold text-[#9A3412] hover:underline"
                        >
                          Explore &rarr;
                        </AppLink>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        {/* Editorial Masthead & Contributors Strip */}
        <section aria-labelledby="contributors-heading" className="space-y-6">
          <div className="flex items-baseline justify-between border-b border-stone-300 pb-3">
            <h2
              id="contributors-heading"
              className="font-editorial text-2xl font-semibold text-stone-900"
            >
              03. Editorial Desk &amp; Contributors
            </h2>
            <AppLink href="/about" className="text-xs font-semibold text-stone-700 hover:underline">
              About Our Masthead &rarr;
            </AppLink>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {authors.map((author) => (
              <div
                key={author.id}
                className="border border-stone-300 bg-[#FBF9F5] p-5 space-y-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-editorial text-lg font-semibold text-stone-900">
                    <AppLink href={`/authors/${author.slug}`} className="hover:text-[#9A3412]">
                      {author.name}
                    </AppLink>
                  </h3>
                  <span className="text-xs text-stone-500">
                    {author.isDemoProfile ? 'Demo Profile' : 'Editor'}
                  </span>
                </div>
                <div className="text-xs font-medium text-[#9A3412]">{author.roleTitle}</div>
                <p className="text-xs text-stone-600 leading-relaxed">{author.bio}</p>
                <div className="pt-2 text-xs text-stone-500">
                  Beats: {author.beats.join(' · ')}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Distinct, Explicitly Labelled Sponsored Opportunities Section (Separate from Editorial) */}
        <section
          aria-labelledby="sponsored-panel-heading"
          className="border border-stone-400 bg-[#F3EFE6] p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-stone-300 pb-4">
            <div className="space-y-1">
              <div className="text-xs uppercase tracking-widest font-semibold text-[#78350F]">
                Sponsored Opportunities Subsystem · Separate From Editorial Content
              </div>
              <h2
                id="sponsored-panel-heading"
                className="font-editorial text-2xl font-semibold text-stone-900"
              >
                Optional Reader Research &amp; Sponsored Verification Activities
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <AppLink
                href="/sponsored/how-it-works"
                className="px-3.5 py-2 text-xs font-medium text-stone-800 border border-stone-400 hover:bg-stone-200/70 whitespace-nowrap"
              >
                How Verification Works
              </AppLink>
              <AppLink
                href="/sponsored"
                onClick={() => trackEvent('sponsored_section_opened', 'homepage_panel')}
                className="px-4 py-2 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 whitespace-nowrap"
              >
                View Sponsored Section
              </AppLink>
            </div>
          </div>

          {!siteSettings.sponsoredSubsystemEnabled ? (
            <div className="p-4 bg-[#FBF9F5] border border-stone-300 text-xs text-stone-700 space-y-1">
              <div className="font-semibold text-stone-900">
                Sponsored Opportunities Currently Paused
              </div>
              <p>
                {siteSettings.sponsoredKillSwitchReason ||
                  'All sponsored activities are currently disabled via the administrator kill switch. Editorial guides and archives remain 100% available.'}
              </p>
            </div>
          ) : approvedOpportunities.length === 0 ? (
            <div className="p-4 bg-[#FBF9F5] border border-stone-300 text-xs text-stone-700">
              No approved sponsored activities are currently active. You can continue browsing all
              editorial guides without interruption.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {approvedOpportunities.map((opp) => (
                <div
                  key={opp.opportunityId}
                  className="bg-[#FBF9F5] border border-stone-300 p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                      <span className="font-semibold text-[#78350F]">Sponsored Activity</span>
                      <span aria-hidden="true">·</span>
                      <span>Provider: {opp.providerName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular font-semibold text-stone-900">
                        Reward: {opp.rewardAmount.toFixed(2)} {opp.rewardCurrency}
                      </span>
                    </div>

                    <h3 className="font-editorial text-lg font-semibold text-stone-900">
                      {opp.title}
                    </h3>

                    <p className="text-xs text-stone-600 leading-relaxed">{opp.description}</p>
                  </div>

                  <div className="pt-3 border-t border-stone-200 flex items-center justify-between gap-4 text-xs">
                    <span className="text-stone-500">
                      Verification: {opp.verificationMethod.replace(/_/g, ' ')}
                    </span>
                    <AppLink
                      href={`/sponsored/${opp.slug}`}
                      className="font-semibold text-[#9A3412] hover:underline whitespace-nowrap"
                    >
                      Review Terms &amp; Eligibility &rarr;
                    </AppLink>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-xs text-stone-600 leading-relaxed">
            <strong>Compliance &amp; Disclosure Notice:</strong> Participation in sponsored
            opportunities is completely optional. Completion issues a cryptographic receipt token
            for manual administrator reconciliation in a separate payment system; rewards are
            governed strictly by verified completion evidence and{' '}
            <AppLink href="/rewards/terms" className="underline text-stone-900">
              Reward Terms
            </AppLink>
            .
          </p>
        </section>
      </div>
    </>
  );
};

export const CategoryPage: React.FC<{ slug: string }> = ({ slug }) => {
  const { articles, categories, authors, trackEvent } = usePlatform();

  const category = categories.find((c) => c.slug === slug);
  const categoryArticles = useMemo(
    () =>
      articles
        .filter((a) => a.status === 'PUBLISHED' && a.categorySlug === slug)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    [articles, slug]
  );

  useEffect(() => {
    trackEvent('category_view', `category=${slug}`);
  }, [slug, trackEvent]);

  const getAuthorName = (authorSlug: string) =>
    authors.find((a) => a.slug === authorSlug)?.name || 'Editorial Desk';

  if (!category) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-4">
        <SeoHead
          title="Category Not Found | Livestyle360"
          description="The requested editorial category could not be found."
          canonicalPath={`/category/${slug}`}
          noindex={true}
        />
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Editorial Category Not Found
        </h1>
        <p className="text-sm text-stone-600">
          The category <code>/category/{slug}</code> does not exist on Livestyle360.com.
        </p>
        <div className="pt-2">
          <AppLink
            href="/"
            className="inline-block px-4 py-2 text-xs font-semibold text-white bg-stone-900"
          >
            Return to Homepage
          </AppLink>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <SeoHead
        title={`${category.name} Guides & Reporting | Livestyle360`}
        description={category.description}
        canonicalPath={`/category/${category.slug}`}
      />

      <div className="border-b border-stone-300 pb-8 space-y-3">
        <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          Editorial Desk · {category.leadKicker}
        </div>
        <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-stone-900">
          {category.name}
        </h1>
        <p className="text-base text-stone-700 max-w-3xl leading-relaxed">
          {category.description}
        </p>
      </div>

      {categoryArticles.length === 0 ? (
        <div className="border border-stone-300 bg-[#F7F4EE] p-10 text-center space-y-3">
          <h2 className="font-editorial text-xl font-semibold text-stone-900">
            No Published Guides in {category.name} Yet
          </h2>
          <p className="text-sm text-stone-600">
            Check back soon or browse our other editorial desks below.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {categoryArticles.map((article) => (
            <article
              key={article.id}
              className="border border-stone-300 bg-[#FBF9F5] flex flex-col justify-between"
            >
              <div>
                <AppLink href={`/article/${article.slug}`} className="block">
                  <EditorialArtwork
                    src={article.featuredImage}
                    alt={article.imageAlt}
                    categorySlug={article.categorySlug}
                    aspectClass="aspect-[16/10]"
                  />
                </AppLink>
                <div className="p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-stone-500">
                    <span>{category.name}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{article.readingTimeMinutes} min read</span>
                    {article.isDemoContent && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Demonstration Content</span>
                      </>
                    )}
                  </div>
                  <h2 className="font-editorial text-xl font-semibold text-stone-900 leading-snug">
                    <AppLink href={`/article/${article.slug}`} className="hover:text-[#9A3412]">
                      {article.title}
                    </AppLink>
                  </h2>
                  <p className="text-sm text-stone-600 leading-relaxed">{article.excerpt}</p>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-stone-200 flex items-center justify-between text-xs text-stone-600">
                <span>
                  By{' '}
                  <AppLink
                    href={`/authors/${article.authorSlug}`}
                    className="font-medium text-stone-900 hover:underline"
                  >
                    {getAuthorName(article.authorSlug)}
                  </AppLink>
                </span>
                <time dateTime={article.publishedAt} className="font-mono-tabular">
                  {article.publishedAt.slice(0, 10)}
                </time>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};

export const ArticleDetailPage: React.FC<{ slug: string }> = ({ slug }) => {
  const { articles, categories, authors, isAdminAuthenticated, trackEvent } = usePlatform();
  const [acknowledgedHelpful, setAcknowledgedHelpful] = useState(false);

  const article = articles.find((a) => a.slug === slug);
  const isAccessible =
    article && (article.status === 'PUBLISHED' || isAdminAuthenticated);

  useEffect(() => {
    if (article && article.status === 'PUBLISHED') {
      trackEvent('article_view', `slug=${article.slug}`);
    }
  }, [article, trackEvent]);

  if (!article || !isAccessible) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-5">
        <SeoHead
          title="Article Not Found or Unpublished | Livestyle360"
          description="The requested article does not exist or is not currently published."
          canonicalPath={`/article/${slug}`}
          noindex={true}
        />
        <div className="inline-flex items-center gap-2 text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          <ShieldAlert className="w-4 h-4" />
          <span>HTTP 404 / Unpublished Resource</span>
        </div>
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Article Unavailable
        </h1>
        <p className="text-sm text-stone-600 max-w-lg mx-auto leading-relaxed">
          The article at <code>/article/{slug}</code> either does not exist or is currently saved as
          an unpublished editorial draft restricted to authorized administrators.
        </p>
        <div className="flex items-center justify-center gap-4 pt-2">
          <AppLink
            href="/"
            className="px-4 py-2 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800"
          >
            Back to Homepage
          </AppLink>
          <AppLink
            href="/search"
            className="px-4 py-2 text-xs font-semibold text-stone-900 border border-stone-400 hover:bg-stone-200/60"
          >
            Search Published Guides
          </AppLink>
        </div>
      </div>
    );
  }

  const author = authors.find((a) => a.slug === article.authorSlug);
  const category = categories.find((c) => c.slug === article.categorySlug);
  const relatedArticles = articles
    .filter((a) => a.status === 'PUBLISHED' && a.id !== article.id)
    .slice(0, 3);

  const safeBodyHtml = sanitizeEditorialHtml(article.body);
  const jsonLd = buildArticleJsonLd(article, author?.name || 'Livestyle360 Editorial Desk');

  return (
    <article className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <SeoHead
        title={article.seoTitle || `${article.title} | Livestyle360`}
        description={article.metaDescription || article.excerpt}
        canonicalPath={`/article/${article.slug}`}
        noindex={article.status !== 'PUBLISHED'}
        jsonLd={jsonLd}
      />

      {article.status !== 'PUBLISHED' && (
        <div className="mb-8 p-4 bg-amber-50 border border-amber-400 text-xs text-amber-950 flex items-center justify-between">
          <div>
            <strong>Administrator Preview Mode:</strong> This article has status{' '}
            <code>{article.status}</code> and is hidden from public visitors and XML sitemaps.
          </div>
          <AppLink href="/admin/articles" className="underline font-semibold">
            Edit in CMS &rarr;
          </AppLink>
        </div>
      )}

      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="text-xs text-stone-500 mb-6 flex items-center gap-2">
        <AppLink href="/" className="hover:text-stone-900 hover:underline">
          Home
        </AppLink>
        <span aria-hidden="true">/</span>
        {category && (
          <>
            <AppLink
              href={`/category/${category.slug}`}
              className="hover:text-stone-900 hover:underline"
            >
              {category.name}
            </AppLink>
            <span aria-hidden="true">/</span>
          </>
        )}
        <span className="text-stone-800 truncate max-w-xs">{article.title}</span>
      </nav>

      {/* Article Header */}
      <header className="max-w-3xl space-y-5 pb-8 border-b border-stone-300">
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 uppercase tracking-widest">
          <span className="font-semibold text-[#9A3412]">
            {category?.name || article.categorySlug}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">{article.readingTimeMinutes} min read</span>
          <span aria-hidden="true">·</span>
          <time dateTime={article.publishedAt} className="font-mono-tabular">
            Published {article.publishedAt.slice(0, 10)}
          </time>
          {article.isDemoContent && (
            <>
              <span aria-hidden="true">·</span>
              <span>Demonstration Editorial Guide</span>
            </>
          )}
        </div>

        <h1 className="font-editorial text-3xl sm:text-4xl lg:text-5xl font-semibold text-stone-900 leading-[1.15]">
          {article.title}
        </h1>

        <p className="text-lg text-stone-700 leading-relaxed">{article.excerpt}</p>

        <div className="pt-2 flex flex-wrap items-center justify-between gap-4 text-xs text-stone-600">
          <div>
            By{' '}
            <AppLink
              href={`/authors/${article.authorSlug}`}
              className="font-semibold text-stone-900 hover:underline"
            >
              {author?.name || article.authorSlug}
            </AppLink>
            {author?.roleTitle ? ` — ${author.roleTitle}` : ''}
          </div>
          <div>
            Topics: {article.tags.join(' · ')}
          </div>
        </div>
      </header>

      {/* Asymmetric 2-Column Editorial Canvas (70% Main Column / 30% Margin Context Rail) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 pt-8">
        <div className="lg:col-span-8 space-y-8">
          <figure className="space-y-2">
            <EditorialArtwork
              src={article.featuredImage}
              alt={article.imageAlt}
              categorySlug={article.categorySlug}
              aspectClass="aspect-[16/9]"
            />
            <figcaption className="text-xs font-serif italic text-stone-500">
              Fig. 1 — {article.imageAlt}
            </figcaption>
          </figure>

          <div
            className="editorial-prose editorial-dropcap max-w-2xl"
            dangerouslySetInnerHTML={{ __html: safeBodyHtml }}
          />

          {/* Reader Engagement & Feedback Control */}
          <div className="max-w-2xl border-t border-b border-stone-300 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-stone-700">
              <strong>Editorial Quality Check:</strong> Did this guide answer your question clearly
              without intrusive popups or misleading claims?
            </div>
            <button
              type="button"
              disabled={acknowledgedHelpful}
              onClick={() => {
                setAcknowledgedHelpful(true);
                trackEvent('article_engagement', `helpful_ack:${article.slug}`);
              }}
              className={`px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                acknowledgedHelpful
                  ? 'bg-stone-200 text-stone-700'
                  : 'bg-stone-900 text-white hover:bg-stone-800'
              }`}
            >
              {acknowledgedHelpful
                ? 'Feedback Recorded — Thank You'
                : 'Mark Guide as Useful'}
            </button>
          </div>

          {/* Author Biography Box */}
          {author && (
            <div className="max-w-2xl bg-[#F3EFE6] border border-stone-300 p-6 space-y-2">
              <div className="text-xs uppercase tracking-widest text-stone-500">
                About the Author
              </div>
              <h2 className="font-editorial text-xl font-semibold text-stone-900">
                <AppLink href={`/authors/${author.slug}`} className="hover:text-[#9A3412]">
                  {author.name}
                </AppLink>
              </h2>
              <div className="text-xs font-medium text-[#9A3412]">{author.roleTitle}</div>
              <p className="text-sm text-stone-700 leading-relaxed">{author.bio}</p>
            </div>
          )}
        </div>

        {/* Margin Rail: Editorial Independence & Related Stories */}
        <aside className="lg:col-span-4 space-y-8">
          <div className="border border-stone-300 bg-[#F7F4EE] p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-900">
              <BookOpen className="w-4 h-4 text-[#9A3412]" />
              <span>Editorial Independence</span>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed">
              Livestyle360 articles are written for reader utility. We never disguise paid
              advertisements as editorial reporting or force readers through unrelated redirects.
            </p>
            <div className="pt-2 border-t border-stone-200 flex items-center gap-3 text-xs">
              <AppLink href="/editorial-policy" className="underline text-stone-900 font-medium">
                Editorial Policy
              </AppLink>
              <span aria-hidden="true">·</span>
              <AppLink href="/sponsored" className="underline text-[#9A3412] font-medium">
                Optional Sponsored Hub
              </AppLink>
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="font-editorial text-xl font-semibold text-stone-900 border-b border-stone-300 pb-2">
              Related Published Guides
            </h2>
            <div className="space-y-4">
              {relatedArticles.map((rel) => (
                <div key={rel.id} className="border-b border-stone-200 pb-4 space-y-1.5">
                  <div className="text-xs text-[#9A3412] font-medium">
                    {rel.categorySlug} · {rel.readingTimeMinutes} min read
                  </div>
                  <h3 className="font-editorial text-base font-semibold text-stone-900 leading-snug">
                    <AppLink href={`/article/${rel.slug}`} className="hover:text-[#9A3412]">
                      {rel.title}
                    </AppLink>
                  </h3>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </article>
  );
};

export const SearchPage: React.FC = () => {
  const { articles, categories, searchQuery, navigate, trackEvent } = usePlatform();

  const initialQuery = useMemo(() => {
    const params = new URLSearchParams(searchQuery);
    return params.get('q') || '';
  }, [searchQuery]);

  const [inputVal, setInputVal] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  useEffect(() => {
    setInputVal(initialQuery);
  }, [initialQuery]);

  const results = useMemo(() => {
    const q = inputVal.trim().toLowerCase();
    return articles.filter((a) => {
      if (a.status !== 'PUBLISHED') return false;
      if (selectedCategory !== 'ALL' && a.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.excerpt.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q)) ||
        a.categorySlug.toLowerCase().includes(q)
      );
    });
  }, [articles, inputVal, selectedCategory]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputVal.trim();
    trackEvent('search_performed', `q=${trimmed}`);
    navigate(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title="Search Articles & Practical Guides | Livestyle360"
        description="Search published articles and practical guides across technology, careers, money, lifestyle, and entertainment on Livestyle360.com."
        canonicalPath="/search"
      />

      <div className="space-y-3 border-b border-stone-300 pb-6">
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Search Published Articles
        </h1>
        <p className="text-sm text-stone-600">
          Search across all published Livestyle360 guides by keyword, topic, or editorial desk.
        </p>

        <form onSubmit={handleSubmit} className="pt-2 flex flex-col sm:flex-row gap-3">
          <label htmlFor="article-search-input" className="sr-only">
            Search articles by keyword
          </label>
          <input
            id="article-search-input"
            type="search"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder="Search e.g. network, budget, lighting, cinema, portfolio..."
            className="flex-1 px-4 py-2.5 bg-white border border-stone-400 text-sm text-stone-900 focus:outline-none focus:border-stone-900"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 whitespace-nowrap cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Search Archive</span>
          </button>
        </form>

        {/* Interactive Category Filter Control */}
        <div className="pt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              selectedCategory === 'ALL'
                ? 'bg-stone-900 text-white'
                : 'bg-[#EBE6DF] text-stone-700 hover:text-stone-950'
            }`}
          >
            All Categories
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.slug)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                selectedCategory === cat.slug
                  ? 'bg-stone-900 text-white'
                  : 'bg-[#EBE6DF] text-stone-700 hover:text-stone-950'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        <div className="text-xs text-stone-600 font-mono-tabular">
          Showing {results.length} published {results.length === 1 ? 'article' : 'articles'}
        </div>

        {results.length === 0 ? (
          <div className="border border-stone-300 bg-[#F7F4EE] p-8 text-center space-y-2">
            <h2 className="font-editorial text-lg font-semibold text-stone-900">
              No Matching Published Articles Found
            </h2>
            <p className="text-xs text-stone-600">
              Try clearing the search filter or searching for another topic.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-stone-300 border-t border-b border-stone-300">
            {results.map((art) => (
              <article key={art.id} className="py-6 flex flex-col sm:flex-row gap-6 justify-between">
                <div className="space-y-2 max-w-2xl">
                  <div className="flex items-center gap-2 text-xs text-stone-500">
                    <span className="font-semibold text-[#9A3412] uppercase">
                      {art.categorySlug}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{art.readingTimeMinutes} min read</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{art.publishedAt.slice(0, 10)}</span>
                  </div>
                  <h2 className="font-editorial text-xl font-semibold text-stone-900">
                    <AppLink href={`/article/${art.slug}`} className="hover:text-[#9A3412]">
                      {art.title}
                    </AppLink>
                  </h2>
                  <p className="text-sm text-stone-600 leading-relaxed">{art.excerpt}</p>
                </div>
                <div className="shrink-0 flex items-center">
                  <AppLink
                    href={`/article/${art.slug}`}
                    className="px-4 py-2 text-xs font-semibold text-stone-900 border border-stone-400 hover:bg-stone-200/70 whitespace-nowrap"
                  >
                    Read Article &rarr;
                  </AppLink>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const AuthorProfilePage: React.FC<{ slug: string }> = ({ slug }) => {
  const { authors, articles } = usePlatform();
  const author = authors.find((a) => a.slug === slug);

  const publishedByAuthor = useMemo(
    () =>
      articles.filter((a) => a.status === 'PUBLISHED' && a.authorSlug === slug),
    [articles, slug]
  );

  if (!author) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <SeoHead
          title="Author Not Found | Livestyle360"
          description="The requested author profile could not be found."
          canonicalPath={`/authors/${slug}`}
          noindex={true}
        />
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Author Profile Not Found
        </h1>
        <AppLink
          href="/"
          className="inline-block px-4 py-2 text-xs font-semibold text-white bg-stone-900"
        >
          Return to Homepage
        </AppLink>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <SeoHead
        title={`${author.name} — Editorial Profile | Livestyle360`}
        description={author.bio}
        canonicalPath={`/authors/${author.slug}`}
      />

      <div className="border border-stone-300 bg-[#F3EFE6] p-6 sm:p-8 space-y-4">
        <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          Livestyle360 Editorial Contributor {author.isDemoProfile ? '· Demonstration Profile' : ''}
        </div>
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">{author.name}</h1>
        <div className="text-sm font-medium text-stone-800">{author.roleTitle}</div>
        <p className="text-sm text-stone-700 leading-relaxed max-w-3xl">{author.bio}</p>
        <div className="text-xs text-stone-600">
          Coverage Beats: <span className="font-medium">{author.beats.join(' · ')}</span>
        </div>
      </div>

      <div className="space-y-4">
        <h2 className="font-editorial text-2xl font-semibold text-stone-900 border-b border-stone-300 pb-3">
          Published Guides by {author.name} ({publishedByAuthor.length})
        </h2>

        <div className="divide-y divide-stone-300">
          {publishedByAuthor.map((art) => (
            <article key={art.id} className="py-5 space-y-2">
              <div className="text-xs text-stone-500">
                <span className="font-semibold text-[#9A3412] uppercase">{art.categorySlug}</span> ·{' '}
                <span className="font-mono-tabular">{art.publishedAt.slice(0, 10)}</span> ·{' '}
                <span className="font-mono-tabular">{art.readingTimeMinutes} min read</span>
              </div>
              <h3 className="font-editorial text-xl font-semibold text-stone-900">
                <AppLink href={`/article/${art.slug}`} className="hover:text-[#9A3412]">
                  {art.title}
                </AppLink>
              </h3>
              <p className="text-sm text-stone-600">{art.excerpt}</p>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
};
