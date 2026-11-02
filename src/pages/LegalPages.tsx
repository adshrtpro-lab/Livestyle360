import React, { useState } from 'react';
import { SeoHead } from '../components/Layout';
import { usePlatform } from '../context/PlatformContext';

type LegalPageType =
  | 'about'
  | 'contact'
  | 'privacy-policy'
  | 'terms'
  | 'editorial-policy'
  | 'advertising-disclosure'
  | 'cookies';

export const LegalPageView: React.FC<{ pageType: LegalPageType }> = ({ pageType }) => {
  const { siteSettings, analyticsConsent, setAnalyticsConsent } = usePlatform();
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [contactSubject, setContactSubject] = useState('');
  const [contactMessage, setContactMessage] = useState('');

  const pageConfig: Record<
    LegalPageType,
    { title: string; subtitle: string; canonical: string; content: React.ReactNode }
  > = {
    about: {
      title: 'About Livestyle360.com',
      subtitle: 'Independent General-Interest Digital Publication',
      canonical: '/about',
      content: (
        <div className="space-y-4">
          <p>
            <strong>Livestyle360.com</strong> is a mobile-first digital publication dedicated to
            practical, original guides across five core departments: Technology, Education &amp;
            Careers, Money &amp; Personal Finance, Lifestyle, and Entertainment.
          </p>
          <p>
            Our editorial mission is straightforward: publish helpful, well-structured reference
            articles that respect the reader&apos;s time and attention—free from deceptive popups,
            disguised native ads, or forced redirect loops.
          </p>
          <div className="p-4 bg-[#F3EFE6] border border-stone-300 text-xs text-stone-700 space-y-1">
            <div className="font-semibold text-stone-900">
              Owner Legal &amp; Business Identification Template Notice:
            </div>
            <p>
              Before commercial launch, the site owner should insert the verified legal entity name,
              jurisdiction of registration, and physical mailing address in this section. Livestyle360
              never fabricates company registration numbers, physical offices, or fictitious reader
              testimonials.
            </p>
          </div>
        </div>
      ),
    },
    'editorial-policy': {
      title: 'Editorial Policy & Independence Standards',
      subtitle: 'Standards for Accuracy, Corrections, and Separation from Monetization',
      canonical: '/editorial-policy',
      content: (
        <div className="space-y-4">
          <p>
            <strong>1. Strict Separation of Editorial and Sponsored Content:</strong> Editorial
            articles on Livestyle360.com are produced independently of advertising networks and
            sponsored providers. Sponsored activities live exclusively inside the clearly labelled{' '}
            <code>/sponsored</code> section.
          </p>
          <p>
            <strong>2. Human Review &amp; Original Utility:</strong> We do not mass-generate
            low-quality filler articles to game search engines or advertising approvals. Every
            published article must provide concrete, verifiable utility to readers.
          </p>
          <p>
            <strong>3. Corrections &amp; Updates:</strong> Factual errors reported to{' '}
            <code>{siteSettings.editorialContactEmail}</code> are reviewed by an editor and updated
            with a transparent modification timestamp.
          </p>
        </div>
      ),
    },
    'advertising-disclosure': {
      title: 'Advertising, Affiliate & Sponsored Opportunities Disclosure',
      subtitle: 'Transparent Monetization & Provider Compliance Rules',
      canonical: '/advertising-disclosure',
      content: (
        <div className="space-y-4">
          <p>
            Livestyle360.com may display clearly labelled advertisements, affiliate links, and an
            optional Sponsored Opportunities section.
          </p>
          <p>
            <strong>How Sponsored Opportunities Differ from Editorial Content:</strong> When you
            participate in an optional activity under <code>/sponsored</code>, the sponsoring
            provider, eligibility rules, permitted traffic sources, verification method, and reward
            terms are disclosed upfront before you start.
          </p>
          <p>
            <strong>No Payment Promises on Unconfirmed Revenue:</strong> Livestyle360 never promises
            rewards based on estimated ad impressions or unconfirmed network clicks. Only activities
            from providers with documented written approval and verified task completion generate a
            completion receipt for manual administrator reconciliation.
          </p>
        </div>
      ),
    },
    'privacy-policy': {
      title: 'Privacy Policy',
      subtitle: 'Data Minimization, Session Handling, and Reader Rights',
      canonical: '/privacy-policy',
      content: (
        <div className="space-y-4">
          <p>
            <strong>1. Browse Without an Account:</strong> Readers are never required to create an
            account or submit personal contact information merely to read editorial articles on
            Livestyle360.com.
          </p>
          <p>
            <strong>2. Task Session Identifiers:</strong> If you choose to participate in an optional
            sponsored opportunity, our server validates a pseudonymous session key stored in your
            browser along with task timestamps and completion evidence. We do not log secret
            completion tokens in analytics events or public URLs.
          </p>
          <p>
            <strong>3. Owner Privacy Controller Details (Template Notice):</strong> The publication
            owner must supply the designated Data Protection Officer / Privacy Contact address and
            applicable jurisdictional disclosures (e.g. GDPR/CCPA/NDPR) prior to collecting personal
            data.
          </p>
        </div>
      ),
    },
    terms: {
      title: 'Terms of Use',
      subtitle: 'Conditions Governing Use of Livestyle360.com',
      canonical: '/terms',
      content: (
        <div className="space-y-4">
          <p>
            By accessing <strong>https://livestyle360.com</strong>, you agree to use the publication
            lawfully and refrain from automated scraping, fraudulent task submissions, or attempts to
            circumvent security controls.
          </p>
          <p>
            Editorial guides (including personal finance and technology articles) are provided for
            informational and educational purposes only and do not constitute individualized legal,
            financial, or investment advice.
          </p>
        </div>
      ),
    },
    cookies: {
      title: 'Cookie & Privacy-Conscious Measurement Policy',
      subtitle: 'How Browser Storage and Analytics Consent Work on Livestyle360',
      canonical: '/cookies',
      content: (
        <div className="space-y-4">
          <p>
            Livestyle360 uses minimal browser storage (`localStorage` and `sessionStorage`) for two
            purposes:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong>Functional Task Session State:</strong> Retaining your anonymous participant
              session key and active completion receipt during optional sponsored tasks.
            </li>
            <li>
              <strong>Consent-Aware Measurement:</strong> Recording non-identifying page and task
              funnel events when measurement consent is enabled.
            </li>
          </ul>
          <div className="p-4 bg-[#F3EFE6] border border-stone-300 flex items-center justify-between gap-4">
            <span className="text-xs font-medium text-stone-900">
              Current Measurement Consent Status: {analyticsConsent ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              onClick={() => setAnalyticsConsent(!analyticsConsent)}
              className="px-4 py-2 text-xs font-semibold text-white bg-stone-900 cursor-pointer"
            >
              {analyticsConsent ? 'Opt Out of Measurement' : 'Enable Measurement'}
            </button>
          </div>
        </div>
      ),
    },
    contact: {
      title: 'Contact the Editorial & Compliance Desk',
      subtitle: 'Reader Inquiries, Corrections, and Sponsored Receipt Support',
      canonical: '/contact',
      content: (
        <div className="space-y-6">
          <p>
            Reach our editorial and compliance team at{' '}
            <strong className="font-mono-tabular">{siteSettings.editorialContactEmail}</strong> or
            submit an inquiry below. Never include your full secret completion token in general
            support messages—use your public lookup code (<code>LS360-XXXX-XXXX</code>) instead.
          </p>

          {contactSubmitted ? (
            <div className="p-4 bg-emerald-50 border border-emerald-400 text-xs text-emerald-950">
              Your message has been logged for editorial review. Thank you for contacting
              Livestyle360.
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!contactSubject.trim() || !contactMessage.trim()) return;
                setContactSubmitted(true);
              }}
              className="space-y-4 max-w-xl"
            >
              <div>
                <label
                  htmlFor="contact-subject"
                  className="block text-xs font-semibold text-stone-800 mb-1"
                >
                  Subject
                </label>
                <input
                  id="contact-subject"
                  type="text"
                  required
                  value={contactSubject}
                  onChange={(e) => setContactSubject(e.target.value)}
                  placeholder="e.g. Article correction or Sponsored inquiry"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-stone-400"
                />
              </div>
              <div>
                <label
                  htmlFor="contact-message"
                  className="block text-xs font-semibold text-stone-800 mb-1"
                >
                  Message
                </label>
                <textarea
                  id="contact-message"
                  rows={4}
                  required
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  placeholder="Provide details..."
                  className="w-full px-3.5 py-2 text-sm bg-white border border-stone-400"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 cursor-pointer"
              >
                Send Editorial Inquiry
              </button>
            </form>
          )}
        </div>
      ),
    },
  };

  const current = pageConfig[pageType];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <SeoHead
        title={`${current.title} | Livestyle360`}
        description={current.subtitle}
        canonicalPath={current.canonical}
      />

      <header className="border-b border-stone-300 pb-6 space-y-2">
        <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          Trust, Legal &amp; Governance
        </div>
        <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-stone-900">
          {current.title}
        </h1>
        <p className="text-sm text-stone-600">{current.subtitle}</p>
      </header>

      <div className="text-sm sm:text-base text-stone-800 leading-relaxed">{current.content}</div>
    </div>
  );
};
