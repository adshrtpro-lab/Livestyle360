import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  Info,
  KeyRound,
  Lock,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { AppLink, SeoHead } from '../components/Layout';
import { usePlatform } from '../context/PlatformContext';
import { isOpportunityPubliclyEligible, sanitizeEditorialHtml } from '../lib/domainRules';
import type { PublicReceiptView, TaskSession } from '../types/domain';

export const SponsoredOverviewPage: React.FC = () => {
  const { opportunities, providers, siteSettings, trackEvent } = usePlatform();

  useEffect(() => {
    trackEvent('sponsored_section_opened', 'overview_page');
  }, [trackEvent]);

  const approvedOpportunities = useMemo(() => {
    return opportunities.filter((opp) => {
      const prov = providers.find((p) => p.providerId === opp.providerId) ?? null;
      return isOpportunityPubliclyEligible(siteSettings, prov, opp);
    });
  }, [opportunities, providers, siteSettings]);

  const disabledOpportunities = useMemo(() => {
    return opportunities.filter((opp) => !approvedOpportunities.includes(opp));
  }, [opportunities, approvedOpportunities]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <SeoHead
        title="Sponsored Opportunities & Reader Research Activities | Livestyle360"
        description="Optional, clearly disclosed sponsored research briefs and verification activities on Livestyle360.com."
        canonicalPath="/sponsored"
      />

      <div className="border-b border-stone-300 pb-6 space-y-3">
        <div className="text-xs uppercase tracking-widest font-semibold text-[#78350F]">
          Sponsored Subsystem · Separate From Editorial Reporting
        </div>
        <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-stone-900">
          Sponsored Opportunities
        </h1>
        <p className="text-sm sm:text-base text-stone-700 max-w-3xl leading-relaxed">
          Livestyle360 maintains a strict wall between editorial articles and optional sponsored
          activities. Every opportunity listed below requires explicit provider approval, transparent
          eligibility disclosures, and genuine completion verification before issuing a task receipt
          for manual administrator reconciliation.
        </p>

        <div className="pt-2 flex flex-wrap items-center gap-3 text-xs">
          <AppLink
            href="/sponsored/how-it-works"
            className="px-3.5 py-2 font-semibold text-stone-900 border border-stone-400 hover:bg-stone-200/70"
          >
            How Verification &amp; Tokens Work
          </AppLink>
          <AppLink
            href="/receipt"
            className="px-3.5 py-2 font-semibold text-stone-900 border border-stone-400 hover:bg-stone-200/70"
          >
            Look Up Existing Task Receipt
          </AppLink>
          <AppLink
            href="/rewards/terms"
            className="px-3.5 py-2 font-semibold text-stone-700 underline"
          >
            Reward Terms &amp; Limitations
          </AppLink>
        </div>
      </div>

      {/* Kill Switch Banner */}
      {!siteSettings.sponsoredSubsystemEnabled ? (
        <div className="border border-amber-500 bg-amber-50 p-6 space-y-2 text-amber-950">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-800" />
            <span>Global Sponsored Subsystem Kill Switch Active</span>
          </div>
          <p className="text-xs leading-relaxed">
            {siteSettings.sponsoredKillSwitchReason ||
              'All sponsored opportunities are temporarily disabled by the publication administrator. Ordinary editorial articles remain fully operational.'}
          </p>
          <div className="pt-2">
            <AppLink
              href="/"
              className="inline-block px-4 py-2 text-xs font-semibold text-white bg-stone-900"
            >
              Return to Editorial Publication
            </AppLink>
          </div>
        </div>
      ) : (
        <section aria-labelledby="eligible-opportunities-heading" className="space-y-6">
          <div className="flex items-baseline justify-between border-b border-stone-300 pb-2">
            <h2
              id="eligible-opportunities-heading"
              className="font-editorial text-2xl font-semibold text-stone-900"
            >
              01. Approved &amp; Active Opportunities ({approvedOpportunities.length})
            </h2>
            <span className="text-xs text-stone-600">
              Verified Provider Written Authorization Required
            </span>
          </div>

          {approvedOpportunities.length === 0 ? (
            <div className="border border-stone-300 bg-[#F7F4EE] p-8 text-center text-sm text-stone-600">
              No sponsored opportunities are currently enabled.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {approvedOpportunities.map((opp) => (
                <div
                  key={opp.opportunityId}
                  className="border border-stone-300 bg-[#FBF9F5] p-6 flex flex-col justify-between space-y-5"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                      <span className="font-semibold text-[#14532D]">APPROVED PROVIDER</span>
                      <span aria-hidden="true">·</span>
                      <span>{opp.providerName}</span>
                      {opp.isDemoOpportunity && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Demo Configuration</span>
                        </>
                      )}
                    </div>

                    <h3 className="font-editorial text-xl font-semibold text-stone-900">
                      <AppLink href={`/sponsored/${opp.slug}`} className="hover:text-[#9A3412]">
                        {opp.title}
                      </AppLink>
                    </h3>

                    <p className="text-sm text-stone-700 leading-relaxed">{opp.description}</p>

                    <dl className="grid grid-cols-2 gap-3 pt-2 border-t border-stone-200 text-xs">
                      <div>
                        <dt className="text-stone-500">Eligible Reward</dt>
                        <dd className="font-mono-tabular font-semibold text-stone-900">
                          {opp.rewardAmount.toFixed(2)} {opp.rewardCurrency}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Verification Method</dt>
                        <dd className="font-medium text-stone-800">
                          {opp.verificationMethod.replace(/_/g, ' ')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Permitted Traffic</dt>
                        <dd className="text-stone-800">{opp.permittedTrafficSources.join(', ')}</dd>
                      </div>
                      <div>
                        <dt className="text-stone-500">Session Limits</dt>
                        <dd className="font-mono-tabular text-stone-800">
                          {opp.perUserLimit}/user · {opp.dailyLimit}/day
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="pt-4 border-t border-stone-200 flex items-center justify-between gap-4">
                    <AppLink
                      href={`/sponsored/${opp.slug}`}
                      className="px-4 py-2 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 whitespace-nowrap"
                    >
                      Review Requirements &amp; Participate &rarr;
                    </AppLink>
                    <span className="text-xs text-stone-500 font-mono-tabular">
                      ID: {opp.opportunityId}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Transparency Log of Disabled / Unapproved Opportunities */}
      {disabledOpportunities.length > 0 && (
        <section className="space-y-4 pt-4">
          <h2 className="font-editorial text-xl font-semibold text-stone-900 border-b border-stone-300 pb-2">
            02. Unapproved or Disabled Provider Configurations (Blocked by Policy)
          </h2>
          <p className="text-xs text-stone-600">
            In accordance with Livestyle360 monetization safeguards, providers without explicit
            written incentive authorization or verifiable completion callbacks remain disabled and
            cannot initiate tasks.
          </p>
          <div className="border border-stone-300 bg-[#F3EFE6] divide-y divide-stone-300">
            {disabledOpportunities.map((opp) => (
              <div
                key={opp.opportunityId}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="font-semibold text-stone-800">
                    {opp.title} ({opp.providerName})
                  </div>
                  <div className="text-stone-600">{opp.description}</div>
                </div>
                <div className="shrink-0 font-mono-tabular text-red-800 font-semibold">
                  STATUS: {opp.approvalStatus} (BLOCKED)
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export const SponsoredDetailPage: React.FC<{ slug: string }> = ({ slug }) => {
  const { opportunities, providers, siteSettings, navigate, trackEvent } = usePlatform();

  const opportunity = opportunities.find((o) => o.slug === slug);
  const provider = opportunity
    ? providers.find((p) => p.providerId === opportunity.providerId)
    : undefined;

  useEffect(() => {
    if (opportunity) {
      trackEvent('opportunity_details_viewed', `slug=${opportunity.slug}`);
    }
  }, [opportunity, trackEvent]);

  if (!opportunity) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <SeoHead
          title="Opportunity Not Found | Livestyle360"
          description="The requested sponsored opportunity does not exist."
          canonicalPath={`/sponsored/${slug}`}
          noindex={true}
        />
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Sponsored Opportunity Not Found
        </h1>
        <AppLink
          href="/sponsored"
          className="inline-block px-4 py-2 text-xs font-semibold text-white bg-stone-900"
        >
          Back to Sponsored Opportunities
        </AppLink>
      </div>
    );
  }

  const isEligibleToRun =
    siteSettings.sponsoredSubsystemEnabled &&
    opportunity.approvalStatus === 'APPROVED' &&
    opportunity.enabled &&
    provider?.status === 'APPROVED';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title={`${opportunity.title} — Sponsored Opportunity | Livestyle360`}
        description={opportunity.description}
        canonicalPath={`/sponsored/${opportunity.slug}`}
      />

      <nav className="text-xs text-stone-500 flex items-center gap-2">
        <AppLink href="/sponsored" className="hover:underline">
          Sponsored Opportunities
        </AppLink>
        <span>/</span>
        <span className="text-stone-900">{opportunity.title}</span>
      </nav>

      <div className="border border-stone-300 bg-[#FBF9F5] p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 uppercase tracking-wider">
          <span className="font-semibold text-[#78350F]">Sponsored Opportunity Disclosure</span>
          <span aria-hidden="true">·</span>
          <span>Provider Status: {provider?.status || opportunity.providerStatus}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">ID: {opportunity.opportunityId}</span>
        </div>

        <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-stone-900">
          {opportunity.title}
        </h1>

        <p className="text-sm sm:text-base text-stone-700 leading-relaxed">
          {opportunity.description}
        </p>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-5 bg-[#F3EFE6] border border-stone-300 text-xs">
          <div>
            <dt className="text-stone-500">Sponsoring Provider</dt>
            <dd className="font-semibold text-stone-900 mt-0.5">{opportunity.providerName}</dd>
          </div>
          <div>
            <dt className="text-stone-500">Written Approval Reference</dt>
            <dd className="font-mono-tabular text-stone-900 mt-0.5">
              {provider?.writtenApprovalReference || 'Pending Verification'}
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Reward Upon Verified Completion</dt>
            <dd className="font-mono-tabular font-semibold text-stone-900 mt-0.5">
              {opportunity.rewardAmount.toFixed(2)} {opportunity.rewardCurrency} (Subject to Manual
              Reconciliation)
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Verification Mechanism</dt>
            <dd className="font-semibold text-stone-900 mt-0.5">
              {opportunity.verificationMethod.replace(/_/g, ' ')}
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Permitted Traffic Sources</dt>
            <dd className="text-stone-900 mt-0.5">
              {opportunity.permittedTrafficSources.join(', ')}
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">Destination &amp; Redirect Policy</dt>
            <dd className="text-stone-900 mt-0.5">{opportunity.redirectBehavior}</dd>
          </div>
        </dl>

        <div className="space-y-3 text-xs text-stone-700 leading-relaxed">
          <h2 className="text-sm font-semibold text-stone-900">
            Actual Completion &amp; Verification Requirements
          </h2>
          <p>{opportunity.completionRequirements}</p>

          <h2 className="text-sm font-semibold text-stone-900 pt-2">
            Eligibility Conditions &amp; Terms
          </h2>
          <p>{opportunity.eligibilityConditions}</p>
          <p className="text-stone-600">{opportunity.termsAndDisclosure}</p>
        </div>

        <div className="pt-4 border-t border-stone-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {isEligibleToRun ? (
            <button
              type="button"
              onClick={() =>
                navigate(`/task/start?opportunityId=${encodeURIComponent(opportunity.opportunityId)}`)
              }
              className="px-6 py-3 text-xs font-semibold text-white bg-[#9A3412] hover:bg-[#7C2D12] transition-colors cursor-pointer"
            >
              Initiate Server-Validated Task Session &rarr;
            </button>
          ) : (
            <div className="p-3 bg-red-50 border border-red-300 text-xs text-red-900">
              This opportunity is currently disabled or its provider is not approved. Task
              initiation is blocked.
            </div>
          )}

          <AppLink href="/rewards/terms" className="text-xs underline text-stone-600">
            Read Full Reward &amp; Reconciliation Terms
          </AppLink>
        </div>
      </div>
    </div>
  );
};

export const SponsoredHowItWorksPage: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title="How Sponsored Opportunities & Verification Work | Livestyle360"
        description="Transparent explanation of Livestyle360 task initiation, server-validated verification, cryptographic tokens, and manual payment reconciliation."
        canonicalPath="/sponsored/how-it-works"
      />

      <div className="border-b border-stone-300 pb-6 space-y-2">
        <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          Process &amp; Compliance Documentation
        </div>
        <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-stone-900">
          How Sponsored Opportunities Work
        </h1>
        <p className="text-sm text-stone-700 leading-relaxed">
          Livestyle360 is designed so readers always know what is editorial reporting, what is an
          optional sponsored activity, and how task verification and manual reconciliation operate.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[
          {
            step: '01. Voluntary Selection & Eligibility Check',
            body: 'Readers browse editorial articles without account walls or forced redirects. If you choose to open the Sponsored Opportunities section, our server checks whether the provider is APPROVED, whether your traffic source is permitted, and whether daily/session limits are available.',
          },
          {
            step: '02. Server-Validated Session Creation',
            body: 'When you start an eligible activity, our backend creates a timestamped TaskSession (CREATED → IN_PROGRESS). Anonymous participation uses a server-signed HttpOnly cookie and an atomic per-opportunity completion lock; clearing cookies or switching devices before completion prevents session recovery.',
          },
          {
            step: '03. Genuine Completion Verification (Never Timer-Only)',
            body: 'A 15-second reading floor prevents accidental instant clicks, but a timer alone NEVER verifies a task. You must accurately answer the sponsor brief comprehension question or supply the verified partner attestation code.',
          },
          {
            step: '04. Cryptographic Receipt Token & Manual Reconciliation',
            body: 'Upon server verification, Livestyle360 generates a cryptographically random completion token (LS360-TKN-...) and stores its SHA-256 hash in PENDING_REVIEW status. Static comprehension answers do not establish external advertiser conversions; an administrator independently verifies eligible completions (APPROVED) before external settlement (PAID).',
          },
        ].map((item) => (
          <div key={item.step} className="border border-stone-300 bg-[#FBF9F5] p-6 space-y-2">
            <h2 className="font-editorial text-lg font-semibold text-stone-900">{item.step}</h2>
            <p className="text-xs text-stone-600 leading-relaxed">{item.body}</p>
          </div>
        ))}
      </div>

      <div className="border border-stone-300 bg-[#F3EFE6] p-6 space-y-3 text-xs text-stone-700 leading-relaxed">
        <h2 className="text-sm font-semibold text-stone-900">
          Important Separation Notice (No Automatic External Sync)
        </h2>
        <p>
          Livestyle360.com has zero API integration, shared database, or automatic payment-status
          synchronization with AdShrtPro or any external payment processor. A completion token is an
          eligibility receipt—it does not itself prove that funds have been disbursed until an
          authorized administrator verifies payout in the external system and records the
          reconciliation reference.
        </p>
      </div>
    </div>
  );
};

export const TaskStartPage: React.FC = () => {
  const {
    searchQuery,
    opportunities,
    participantSessionKey,
    setTransientVerifiedReceipt,
    navigate,
    refreshServerLedger,
    trackEvent,
  } = usePlatform();

  const selectedOppId = useMemo(() => {
    const params = new URLSearchParams(searchQuery);
    return params.get('opportunityId') || opportunities[0]?.opportunityId || '';
  }, [searchQuery, opportunities]);

  const opportunity = opportunities.find((o) => o.opportunityId === selectedOppId);

  const [trafficSource, setTrafficSource] = useState<string>('DIRECT');
  const [activeSession, setActiveSession] = useState<TaskSession | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string>('');
  const [startError, setStartError] = useState<string>('');
  const [starting, setStarting] = useState<boolean>(false);

  const [dwellSecondsElapsed, setDwellSecondsElapsed] = useState<number>(0);
  const [submittedAnswer, setSubmittedAnswer] = useState<string>('');
  const [verifyError, setVerifyError] = useState<string>('');
  const [verifying, setVerifying] = useState<boolean>(false);

  // Dwell countdown timer for UX pacing (never auto-verifies!)
  useEffect(() => {
    if (!activeSession || activeSession.status !== 'IN_PROGRESS') return;
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - activeSession.startedAtMs) / 1000);
      setDwellSecondsElapsed(Math.max(0, elapsed));
    }, 500);
    return () => clearInterval(interval);
  }, [activeSession]);

  const handleStartSession = async () => {
    if (!opportunity) return;
    setStarting(true);
    setStartError('');
    setVerifyError('');
    try {
      const res = await fetch('/api/tasks/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          opportunityId: opportunity.opportunityId,
          trafficSource,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.eligible) {
        setStartError(data.error || 'Task initiation was rejected by server eligibility checks.');
        return;
      }
      setActiveSession(data.session);
      setSessionNotice(data.sessionLimitationsNotice || '');
      setDwellSecondsElapsed(0);
      trackEvent('task_started', `opp=${opportunity.opportunityId}`);
      await refreshServerLedger();
    } catch {
      setStartError('Network error while contacting task session server. Please retry.');
    } finally {
      setStarting(false);
    }
  };

  const handleVerifySubmission = async (options?: { timerOnlyTest?: boolean }) => {
    if (!activeSession || !opportunity) return;
    setVerifying(true);
    setVerifyError('');
    try {
      const res = await fetch('/api/tasks/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          sessionId: activeSession.sessionId,
          submittedAnswer: options?.timerOnlyTest ? '' : submittedAnswer,
          timerCompletedOnly: Boolean(options?.timerOnlyTest),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        setVerifyError(data.error || 'Verification failed.');
        if (data.session) setActiveSession(data.session);
        await refreshServerLedger();
        return;
      }

      // Hold verified credentials in transient component memory ONLY (never browser storage or URLs)
      setTransientVerifiedReceipt({
        receipt: data.receipt,
        secretCompletionToken: data.secretCompletionToken,
        session: data.session,
      });
      trackEvent('task_verified', `opp=${opportunity.opportunityId}`);
      await refreshServerLedger();
      navigate('/task/complete');
    } catch {
      setVerifyError('Network error while verifying task completion.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title="Start Sponsored Task & Eligibility Check | Livestyle360"
        description="Server-validated task session initiation and verification workspace."
        canonicalPath="/task/start"
        noindex={true}
      />

      <div className="border-b border-stone-300 pb-5 space-y-2">
        <div className="text-xs uppercase tracking-widest text-[#78350F] font-semibold">
          Sponsored Task Session Workspace
        </div>
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Task Initiation &amp; Completion Verification
        </h1>
        <p className="text-xs text-stone-600">
          All eligibility checks, session timestamps, and completion evidence are validated
          server-side.
        </p>
      </div>

      {/* Opportunity Selector & Pre-Start Configuration */}
      <div className="border border-stone-300 bg-[#FBF9F5] p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="task-opportunity-select"
              className="block text-xs font-semibold text-stone-800 mb-1.5"
            >
              Select Sponsored Opportunity
            </label>
            <select
              id="task-opportunity-select"
              value={selectedOppId}
              onChange={(e) => {
                setActiveSession(null);
                setStartError('');
                setVerifyError('');
                navigate(`/task/start?opportunityId=${encodeURIComponent(e.target.value)}`);
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-stone-400 text-stone-900"
            >
              {opportunities.map((o) => (
                <option key={o.opportunityId} value={o.opportunityId}>
                  {o.title} ({o.approvalStatus})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="task-traffic-source"
              className="block text-xs font-semibold text-stone-800 mb-1.5"
            >
              Declared Arrival Traffic Source
            </label>
            <select
              id="task-traffic-source"
              value={trafficSource}
              onChange={(e) => setTrafficSource(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-stone-400 text-stone-900"
            >
              <option value="DIRECT">Direct Navigation (DIRECT)</option>
              <option value="FACEBOOK">Facebook Referral (FACEBOOK)</option>
              <option value="ORGANIC_SEARCH">Organic Search (ORGANIC_SEARCH)</option>
            </select>
          </div>
        </div>

        {opportunity && (
          <div className="p-4 bg-[#F3EFE6] border border-stone-300 text-xs space-y-1.5">
            <div className="font-semibold text-stone-900">
              {opportunity.title} — Reward: {opportunity.rewardAmount.toFixed(2)}{' '}
              {opportunity.rewardCurrency}
            </div>
            <div className="text-stone-700">{opportunity.completionRequirements}</div>
            <div className="text-stone-500 font-mono-tabular">
              Participant Lock Binding: {participantSessionKey}
            </div>
          </div>
        )}

        {startError && (
          <div
            role="alert"
            className="p-4 bg-red-50 border border-red-400 text-xs text-red-900 space-y-1"
          >
            <div className="font-semibold">Eligibility Check Rejected Task Start:</div>
            <div>{startError}</div>
          </div>
        )}

        {!activeSession && (
          <button
            type="button"
            disabled={starting || !opportunity}
            onClick={handleStartSession}
            className="px-6 py-2.5 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
          >
            {starting ? 'Validating Eligibility...' : 'Start Server-Validated Task Session'}
          </button>
        )}
      </div>

      {/* Active Task Session & Sponsored Research Brief */}
      {activeSession && opportunity && (
        <div className="border border-stone-400 bg-[#FBF9F5] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-300 pb-4">
            <div className="space-y-1">
              <div className="text-xs font-mono-tabular text-stone-600">
                SESSION ID: {activeSession.sessionId} · STATUS: {activeSession.status}
              </div>
              <h2 className="font-editorial text-2xl font-semibold text-stone-900">
                Sponsored Material Review &amp; Verification
              </h2>
            </div>

            <div className="flex items-center gap-2 px-3.5 py-2 bg-[#F3EFE6] border border-stone-300 text-xs font-mono-tabular">
              <Clock className="w-4 h-4 text-[#9A3412]" />
              <span>
                Reading Floor: {Math.min(dwellSecondsElapsed, activeSession.minimumDwellSeconds)}s /{' '}
                {activeSession.minimumDwellSeconds}s
              </span>
            </div>
          </div>

          {sessionNotice && (
            <div className="p-3 bg-stone-100 border border-stone-300 text-xs text-stone-600 flex items-start gap-2">
              <Info className="w-4 h-4 text-stone-700 shrink-0 mt-0.5" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {/* Sponsored Brief Instructions */}
          <div className="p-5 bg-[#F7F4EE] border border-stone-300 space-y-3 text-sm text-stone-800 leading-relaxed">
            <div className="text-xs uppercase tracking-widest font-semibold text-[#9A3412]">
              Sponsored Research Brief &amp; Verification Instructions ({opportunity.providerName})
            </div>
            <p className="text-xs sm:text-sm text-stone-700">{opportunity.description}</p>
            <p className="text-xs sm:text-sm text-stone-700">
              <strong>Completion Requirement:</strong> {opportunity.completionRequirements}
            </p>
            {opportunity.editorialBriefContent && (
              <div
                className="mt-3 pt-3 border-t border-stone-300 text-xs sm:text-sm text-stone-800 space-y-2"
                dangerouslySetInnerHTML={{
                  __html: sanitizeEditorialHtml(opportunity.editorialBriefContent),
                }}
              />
            )}
            <p className="text-xs text-stone-600">
              Review the official sponsor material ({opportunity.destinationUrl}) for at least{' '}
              {activeSession.minimumDwellSeconds} seconds, then enter your verification response
              below. Expected verification answers are stored exclusively in server-private storage (
              <code>opportunityVerificationSecrets</code>) and are never exposed in public APIs or
              client bundles.
            </p>
          </div>

          {/* Verification Prompt Input */}
          <div className="space-y-4 pt-2">
            <div>
              <label
                htmlFor="verification-answer-input"
                className="block text-xs font-semibold text-stone-900 mb-1.5"
              >
                Required Verification Prompt: {opportunity.verificationPrompt}
              </label>
              <input
                id="verification-answer-input"
                type="text"
                value={submittedAnswer}
                onChange={(e) => setSubmittedAnswer(e.target.value)}
                placeholder="Enter your verification response based on the brief above"
                className="w-full sm:max-w-md px-3.5 py-2 text-sm bg-white border border-stone-400 text-stone-900"
              />
            </div>

            {verifyError && (
              <div
                role="alert"
                className="p-4 bg-red-50 border border-red-400 text-xs text-red-900 space-y-1"
              >
                <div className="font-semibold">Server Verification Rejected Submission:</div>
                <div>{verifyError}</div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={verifying}
                onClick={() => handleVerifySubmission()}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-[#14532D] hover:bg-emerald-950 disabled:opacity-50 cursor-pointer"
              >
                {verifying
                  ? 'Verifying Evidence...'
                  : 'Submit Verification Answer & Generate Receipt'}
              </button>

              <button
                type="button"
                disabled={verifying}
                onClick={() => handleVerifySubmission({ timerOnlyTest: true })}
                className="px-4 py-2.5 text-xs font-medium text-stone-800 border border-stone-400 hover:bg-stone-200/70 cursor-pointer"
              >
                Test Timer-Only Claim (Verify Server Rejects)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const TaskCompletePage: React.FC = () => {
  const { navigate, transientVerifiedReceipt } = usePlatform();
  const [copiedToken, setCopiedToken] = useState(false);

  if (!transientVerifiedReceipt) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <SeoHead
          title="No Active Completion Receipt | Livestyle360"
          description="Task completion verification result."
          canonicalPath="/task/complete"
          noindex={true}
        />
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          No Recent Task Completion in Memory
        </h1>
        <p className="text-xs text-stone-600 max-w-md mx-auto">
          For security, one-time secret completion tokens are held in transient page memory only and
          are never stored in browser storage or URLs. Start an eligible task in the Sponsored
          section or look up an existing receipt using your saved secret completion token.
        </p>
        <div className="flex justify-center gap-3 pt-2">
          <AppLink
            href="/sponsored"
            className="px-4 py-2 text-xs font-semibold text-white bg-stone-900"
          >
            Browse Sponsored Opportunities
          </AppLink>
          <AppLink
            href="/receipt"
            className="px-4 py-2 text-xs font-semibold text-stone-900 border border-stone-400"
          >
            Look Up Existing Receipt
          </AppLink>
        </div>
      </div>
    );
  }

  const { receipt, secretCompletionToken } = transientVerifiedReceipt;

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(secretCompletionToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2500);
    } catch {
      setCopiedToken(true);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title="Task Verified — Secure Completion Receipt | Livestyle360"
        description="Your sponsored activity completion has been verified."
        canonicalPath="/task/complete"
        noindex={true}
      />

      <div className="border border-stone-400 bg-[#FBF9F5] p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#14532D]">
          <CheckCircle2 className="w-4 h-4" />
          <span>Task Completion Verified Server-Side</span>
        </div>

        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Cryptographic Task Receipt Issued
        </h1>

        <p className="text-sm text-stone-700 leading-relaxed">
          Your completion of <strong>{receipt.opportunityTitle}</strong> has been recorded.{' '}
          <strong>Copy and save your one-time secret completion token immediately.</strong> It is
          displayed once in transient page memory only and is never stored in browser storage, URLs,
          or server plaintext (our server stores only its SHA-256 hash).
        </p>

        <div className="p-5 bg-[#1C1917] text-[#FBF9F5] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs uppercase tracking-widest text-stone-400">
              One-Time Secret Completion Token (Copy Now — Not Stored in Browser)
            </span>
            <button
              type="button"
              onClick={handleCopyToken}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium bg-stone-800 hover:bg-stone-700 text-stone-100 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedToken ? 'Copied to Clipboard' : 'Copy Token'}</span>
            </button>
          </div>
          <div
            data-testid="secret-completion-token"
            className="font-mono-tabular text-base sm:text-lg font-semibold tracking-wider text-amber-300 break-all"
          >
            {secretCompletionToken}
          </div>
          <div className="text-xs text-stone-300 flex flex-wrap gap-6 pt-2 border-t border-stone-800">
            <div>
              Reference Code:{' '}
              <strong className="font-mono-tabular text-white">{receipt.publicLookupCode}</strong>
            </div>
            <div>
              Current Status:{' '}
              <strong className="font-mono-tabular text-amber-300">{receipt.status}</strong>
            </div>
          </div>
        </div>

        <div className="p-4 bg-[#F3EFE6] border border-stone-300 text-xs text-stone-700 space-y-1.5 leading-relaxed">
          <div className="font-semibold text-stone-900">
            Next Step — Independent Administrative Review &amp; Reconciliation:
          </div>
          <p>
            A completion token is an internal verification receipt issued in{' '}
            <code>PENDING_REVIEW</code> status and does not itself represent an automatic payout or
            external advertiser conversion. An administrator independently reviews eligible tokens (
            <code>PENDING_REVIEW → APPROVED</code>) and reconciles settlement against a separate
            payment system (<code>APPROVED → PAID</code>). You will need your full{' '}
            <code>LS360-TKN-...</code> secret completion token to check your receipt status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2">
          <button
            type="button"
            onClick={() => navigate('/receipt')}
            className="px-5 py-2.5 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 cursor-pointer"
          >
            Check Receipt Status on /receipt &rarr;
          </button>
          <AppLink
            href="/admin/tokens"
            className="px-4 py-2.5 text-xs font-semibold text-[#9A3412] border border-stone-400 hover:bg-stone-200/60"
          >
            Open Admin Token Reconciliation
          </AppLink>
        </div>
      </div>
    </div>
  );
};

export const ReceiptLookupPage: React.FC = () => {
  const [queryInput, setQueryInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [foundReceipt, setFoundReceipt] = useState<PublicReceiptView | null>(null);

  const performLookup = async (tokenToLookup: string) => {
    const trimmed = tokenToLookup.trim();
    if (!trimmed) return;
    setLoading(true);
    setLookupError('');
    setFoundReceipt(null);
    try {
      const res = await fetch('/api/receipts/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secretCompletionToken: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data.receipt) {
        setLookupError(data.error || 'No matching receipt found.');
        return;
      }
      setFoundReceipt(data.receipt);
    } catch {
      setLookupError('Network error while looking up receipt status.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <SeoHead
        title="Secure Task Receipt & Status Lookup | Livestyle360"
        description="Check the manual payment reconciliation status of your Livestyle360 task completion token."
        canonicalPath="/receipt"
        noindex={true}
      />

      <div className="border-b border-stone-300 pb-5 space-y-2">
        <div className="text-xs uppercase tracking-widest text-[#78350F] font-semibold">
          Rate-Limited Verification &amp; Reconciliation Lookup
        </div>
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Task Receipt Status Lookup
        </h1>
        <p className="text-xs text-stone-600 leading-relaxed">
          Enter your full secret completion token (
          <code>LS360-TKN-XXXXXXXX-XXXXXXXX-XXXXXXXX</code>) to inspect reconciliation status.
          Short reference codes or receipt IDs cannot be used alone. Lookups are rate-limited and
          never expose other participants&apos; records.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          performLookup(queryInput);
        }}
        className="flex flex-col sm:flex-row gap-3"
      >
        <label htmlFor="receipt-lookup-input" className="sr-only">
          Secret Completion Token
        </label>
        <input
          id="receipt-lookup-input"
          type="text"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
          placeholder="Enter full secret token (LS360-TKN-XXXXXXXX-XXXXXXXX-XXXXXXXX)"
          className="flex-1 px-4 py-2.5 bg-white border border-stone-400 text-sm font-mono-tabular text-stone-900"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-semibold text-white bg-stone-900 hover:bg-stone-800 cursor-pointer"
        >
          <Search className="w-4 h-4" />
          <span>{loading ? 'Checking...' : 'Look Up Receipt'}</span>
        </button>
      </form>

      {lookupError && (
        <div role="alert" className="p-4 bg-red-50 border border-red-400 text-xs text-red-900">
          {lookupError}
        </div>
      )}

      {foundReceipt && (
        <div className="border border-stone-400 bg-[#FBF9F5] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-300 pb-4">
            <div>
              <div className="text-xs text-stone-500 font-mono-tabular">
                REFERENCE CODE: {foundReceipt.publicLookupCode}
              </div>
              <h2 className="font-editorial text-xl font-semibold text-stone-900 mt-1">
                {foundReceipt.opportunityTitle}
              </h2>
            </div>

            <div className="px-3 py-1.5 bg-[#F3EFE6] border border-stone-400 text-xs font-mono-tabular font-semibold text-stone-900">
              STATUS: {foundReceipt.status}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <dt className="text-stone-500">Reference Code</dt>
              <dd className="font-mono-tabular font-medium text-stone-900 mt-0.5">
                {foundReceipt.publicLookupCode}
              </dd>
            </div>
            <div>
              <dt className="text-stone-500">Eligible Reward Amount</dt>
              <dd className="font-mono-tabular font-semibold text-stone-900 mt-0.5">
                {Number(foundReceipt.rewardAmount || 0).toFixed(2)} {foundReceipt.rewardCurrency}
              </dd>
            </div>
            <div>
              <dt className="text-stone-500">Issued Timestamp</dt>
              <dd className="font-mono-tabular text-stone-800 mt-0.5">{foundReceipt.createdAt}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Expires Timestamp</dt>
              <dd className="font-mono-tabular text-stone-800 mt-0.5">{foundReceipt.expiresAt}</dd>
            </div>
            {foundReceipt.reconciledAt && (
              <div>
                <dt className="text-stone-500">Reconciled At</dt>
                <dd className="font-mono-tabular text-stone-800 mt-0.5">
                  {foundReceipt.reconciledAt}
                </dd>
              </div>
            )}
          </dl>

          {foundReceipt.rejectionReason && (
            <div className="p-3 bg-red-50 border border-red-300 text-xs text-red-900">
              <strong>Rejection Reason:</strong> {foundReceipt.rejectionReason}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const RewardsTermsPage: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <SeoHead
        title="Reward Conditions, Eligibility & Payment Reconciliation Terms | Livestyle360"
        description="Complete terms governing optional sponsored opportunities, verification requirements, token expiry, and manual payment reconciliation on Livestyle360.com."
        canonicalPath="/rewards/terms"
      />

      <div className="border-b border-stone-300 pb-5 space-y-2">
        <div className="text-xs uppercase tracking-widest text-[#9A3412] font-semibold">
          Sponsored Subsystem Terms
        </div>
        <h1 className="font-editorial text-3xl font-semibold text-stone-900">
          Reward Conditions, Eligibility &amp; Reconciliation Terms
        </h1>
      </div>

      <div className="space-y-5 text-sm text-stone-700 leading-relaxed">
        <section className="space-y-2">
          <h2 className="font-editorial text-xl font-semibold text-stone-900">
            1. No Guaranteed Rewards for Unverified Impressions or Clicks
          </h2>
          <p>
            Livestyle360 never rewards visitors for standard advertisement impressions, accidental
            clicks, or passive page timers. Only explicitly approved opportunities in the Sponsored
            Opportunities section are eligible for completion receipts, and only after all
            provider-specific completion evidence is verified server-side.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-editorial text-xl font-semibold text-stone-900">
            2. Meaning of a Cryptographic Completion Token
          </h2>
          <p>
            A completion token (<code>LS360-TKN-...</code>) is an internal task receipt issued in{' '}
            <code>PENDING_REVIEW</code> status. Static comprehension answers do not establish
            external advertiser conversions, and a receipt does not itself constitute money or proof
            that payment has been sent. Receipts require independent administrative verification (
            <code>APPROVED</code>) before external settlement (<code>PAID</code>).
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-editorial text-xl font-semibold text-stone-900">
            3. Prohibited Conduct &amp; Anti-Abuse Rules
          </h2>
          <p>
            Automated scripts, replay attacks, multi-session farming, proxy traffic laundering, or
            attempts to bypass provider traffic restrictions result in immediate receipt rejection (
            <code>REJECTED</code>) and forfeiture of eligibility.
          </p>
        </section>
      </div>
    </div>
  );
};
