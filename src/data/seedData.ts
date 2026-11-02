import type {
  Article,
  Author,
  Category,
  ProviderRegistryItem,
  SiteSettings,
  SponsoredOpportunity,
} from '../types/domain';

export const INITIAL_SITE_SETTINGS: SiteSettings = {
  siteName: 'Livestyle360',
  domain: 'https://livestyle360.com',
  sponsoredSubsystemEnabled: false,
  sponsoredKillSwitchReason:
    'Sponsored opportunities are disabled by default until written provider authorization and server-verifiable conversion callbacks are configured.',
  analyticsEnabled: true,
  editorialContactEmail: 'editorial@livestyle360.com',
  updatedBy: 'system-seed',
  updatedAt: '2026-10-28T00:00:00.000Z',
};

export const INITIAL_CATEGORIES: Category[] = [
  {
    id: 'cat-technology',
    name: 'Technology',
    slug: 'technology',
    description:
      'Practical consumer hardware evaluations, home network security, digital privacy workflows, and software longevity.',
    leadKicker: 'Digital Systems & Consumer Tech',
    displayOrder: 1,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'cat-education-careers',
    name: 'Education & Careers',
    slug: 'education-careers',
    description:
      'Evidence-based skill acquisition, remote work ergonomics, salary negotiation frameworks, and professional transitions.',
    leadKicker: 'Workforce & Lifelong Learning',
    displayOrder: 2,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'cat-money',
    name: 'Money & Personal Finance',
    slug: 'money',
    description:
      'Household cash-flow auditing, emergency reserve planning, subscription cost control, and transparent consumer finance.',
    leadKicker: 'Practical Household Economics',
    displayOrder: 3,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'cat-lifestyle',
    name: 'Lifestyle',
    slug: 'lifestyle',
    description:
      'Sustainable home organization, circadian health habits, culinary fundamentals, and intentional everyday living.',
    leadKicker: 'Domestic Craft & Wellbeing',
    displayOrder: 4,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'cat-entertainment',
    name: 'Entertainment',
    slug: 'entertainment',
    description:
      'Independent cinema analysis, long-form non-fiction book reviews, streaming economics, and cultural criticism.',
    leadKicker: 'Culture, Media & Criticism',
    displayOrder: 5,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];

export const INITIAL_AUTHORS: Author[] = [
  {
    id: 'auth-clara-vance',
    name: 'Clara Vance',
    slug: 'clara-vance',
    roleTitle: 'Senior Systems & Consumer Privacy Editor (Demo Profile)',
    bio: 'Clara covers consumer hardware longevity, local-first software, and household digital security architectures. (Initial demonstration editorial profile — customize in Admin > Authors.)',
    beats: ['Technology', 'Privacy', 'Consumer Hardware'],
    isDemoProfile: true,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'auth-marcus-sterling',
    name: 'Marcus Sterling',
    slug: 'marcus-sterling',
    roleTitle: 'Personal Finance & Career Economics Writer (Demo Profile)',
    bio: 'Marcus writes practical guides on household cash-flow auditing, contract negotiation, and career portfolio resilience. (Initial demonstration editorial profile — customize in Admin > Authors.)',
    beats: ['Money', 'Education & Careers', 'Contract Economics'],
    isDemoProfile: true,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'auth-elena-rostova',
    name: 'Elena Rostova',
    slug: 'elena-rostova',
    roleTitle: 'Culture & Domestic Design Critic (Demo Profile)',
    bio: 'Elena explores independent film restoration, physical media archives, and low-clutter residential design. (Initial demonstration editorial profile — customize in Admin > Authors.)',
    beats: ['Lifestyle', 'Entertainment', 'Design'],
    isDemoProfile: true,
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];

export const INITIAL_ARTICLES: Article[] = [
  {
    id: 'art-home-network-hardening-2026',
    title: 'How to Segment Your Home Network: Separating Work Devices, Personal Data, and Smart Appliances',
    slug: 'segment-home-network-work-smart-appliances',
    excerpt:
      'Most residential routers place laptops, network-attached storage, and inexpensive smart plugs on a single flat subnet. Here is a step-by-step architecture for isolating untrusted IoT hardware without enterprise gear.',
    body: `<p>Every connected television, smart thermostat, and robotic vacuum inside a modern apartment runs an embedded operating system. While laptops and phones receive monthly security patches, many household appliances stop receiving firmware updates within eighteen months of purchase. When all of those devices share a single local area network (LAN), a vulnerability in an inexpensive light switch can expose shared folders or work workstations on the same Wi-Fi network.</p>
<h2>1. Why Flat Home Networks Create Unnecessary Risk</h2>
<p>By default, consumer ISP gateways bridge all wireless bands and Ethernet ports into a single broadcast domain (typically <code>192.168.1.0/24</code>). Any device on that subnet can inspect local multicast traffic, probe open ports on sibling machines, and attempt lateral connections.</p>
<blockquote>Network segmentation is not about paranoia; it is about reducing the blast radius of unpatched consumer electronics so your primary work and financial devices remain isolated.</blockquote>
<h2>2. The Three-Zone Residential Architecture</h2>
<p>A practical residential network requires only three logical zones:</p>
<ul>
  <li><strong>Primary Trusted Zone (VLAN 10):</strong> Work laptops, personal smartphones, and encrypted network backup drives.</li>
  <li><strong>Isolated IoT &amp; Media Zone (VLAN 20):</strong> Smart TVs, voice assistants, thermostats, and appliances with client isolation enabled so devices can reach the internet (if required) but cannot initiate connections to VLAN 10.</li>
  <li><strong>Transient Guest Zone (VLAN 30):</strong> Visitor devices restricted strictly to outbound HTTPS/DNS traffic with bandwidth caps.</li>
</ul>
<h2>3. Auditing DNS and Outbound Telemetry</h2>
<p>Even when segmented, many connected appliances transmit diagnostic pings every few seconds. Configuring an encrypted DNS resolver with local query logging lets you see which domains your hardware contacts overnight and block unnecessary advertising telemetry at the router boundary without breaking core device functions.</p>`,
    featuredImage: 'preset:tech-architecture',
    imageAlt: 'Architectural diagram of segmented residential network zones and hardware workbench',
    categorySlug: 'technology',
    tags: ['Network Security', 'Privacy', 'Hardware Guides', 'Home Office'],
    authorSlug: 'clara-vance',
    status: 'PUBLISHED',
    isFeatured: true,
    isDemoContent: true,
    seoTitle: 'How to Segment Your Home Network for Privacy & Security | Livestyle360',
    metaDescription:
      'Step-by-step guide to isolating smart home appliances from work laptops and personal financial devices using VLANs and guest network segmentation.',
    canonicalUrl: 'https://livestyle360.com/article/segment-home-network-work-smart-appliances',
    editorialNotes: 'Initial demonstration lead story. Verified technical accuracy.',
    readingTimeMinutes: 6,
    publishedAt: '2026-10-26T10:00:00.000Z',
    createdAt: '2026-10-25T14:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'art-quarterly-subscription-audit',
    title: 'The Quarterly Recurring-Expense Audit: A Practical Ledger Method for Reclaiming Household Cash Flow',
    slug: 'quarterly-recurring-expense-audit-household-ledger',
    excerpt:
      'Automated billing friction makes small monthly charges invisible over a twelve-month horizon. Learn how to run a structured 45-minute quarterly audit to eliminate duplicate cloud tiers and dormant memberships.',
    body: `<p>Financial leakage rarely happens through a single catastrophic purchase. In most modern households, cash flow erosion accumulates through automated recurring charges spread across multiple credit cards, digital wallets, and app store billing cycles.</p>
<h2>1. Building a Consolidated Billing Inventory</h2>
<p>Before cancelling anything, export the last ninety days of statements from every checking account and payment card into a single plain-text or spreadsheet table. Sort every recurring transaction into three functional buckets:</p>
<ol>
  <li><strong>Essential Infrastructure:</strong> Utilities, connectivity, insurance, and primary cloud backups used weekly.</li>
  <li><strong>Active Discretionary Tools:</strong> Publications, learning platforms, or media services actively used within the past 30 days.</li>
  <li><strong>Dormant or Redundant Tiers:</strong> Overlapping storage plans, forgotten free-trial conversions, and annual renewals with low utilization.</li>
</ol>
<h2>2. The Annualized Cost Multiplier</h2>
<p>A $14.99 monthly charge registers mentally as pocket change, yet represents $179.88 per year after tax. Always record recurring commitments in your ledger at their <strong>12-month annualized cost</strong> so every renewal competes fairly against your long-term savings priorities.</p>
<blockquote>Never evaluate a subscription by its monthly price tag; always evaluate it by its twelve-month opportunity cost.</blockquote>
<h2>3. Virtual Cards and Renewal Calendar Reminders</h2>
<p>When testing a new software utility or seasonal service, set a calendar reminder 5 days before the billing renewal date. Reviewing your recurring ledger once per quarter takes less than an hour and routinely recovers $600 to $1,400 in annual household liquidity.</p>`,
    featuredImage: 'preset:finance-ledger',
    imageAlt: 'Editorial still life of an open financial ledger notebook, fountain pen, and calculator',
    categorySlug: 'money',
    tags: ['Personal Finance', 'Budgeting', 'Household Economics'],
    authorSlug: 'marcus-sterling',
    status: 'PUBLISHED',
    isFeatured: false,
    isDemoContent: true,
    seoTitle: 'The Quarterly Recurring-Expense Audit Guide | Livestyle360',
    metaDescription:
      'A structured 45-minute quarterly financial audit workflow to identify redundant subscriptions, calculate annualized costs, and strengthen household cash flow.',
    canonicalUrl: 'https://livestyle360.com/article/quarterly-recurring-expense-audit-household-ledger',
    editorialNotes: 'Demonstration personal finance article — no investment advice or guaranteed return claims.',
    readingTimeMinutes: 5,
    publishedAt: '2026-10-25T11:30:00.000Z',
    createdAt: '2026-10-24T16:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'art-portfolio-evidence-career-transitions',
    title: 'Replacing Generic Résumé Claims with Verifiable Work Artifacts in Mid-Career Transitions',
    slug: 'verifiable-work-artifacts-mid-career-transitions',
    excerpt:
      'Hiring committees increasingly discount keyword-stuffed résumés. Here is how to document public case studies, operational playbooks, and measurable project outcomes without violating employer confidentiality.',
    body: `<p>As automated applicant tracking systems flood recruiting pipelines with thousands of nearly identical résumés, hiring managers in technology, operations, and education have shifted toward proof-of-work evaluation. Candidates who present clean, verifiable artifacts consistently outperform those relying on generic bullet points.</p>
<h2>1. What Counts as a Work Artifact?</h2>
<p>An effective professional artifact demonstrates how you frame problems, weigh trade-offs, and measure outcomes. Examples include:</p>
<ul>
  <li><strong>Sanitized Architecture &amp; Process Diagrams:</strong> Visualizing how a workflow was simplified from twelve manual steps to four automated checks.</li>
  <li><strong>Public Technical or Operational Writing:</strong> Clear documentation explaining a domain standard, methodology, or post-mortem lesson.</li>
  <li><strong>Quantitative Before-and-After Benchmarks:</strong> Concrete operational metrics with explicit timeframes and context.</li>
</ul>
<h2>2. Protecting Confidentiality While Showing Competence</h2>
<p>Never publish proprietary source code, internal customer data, or confidential financial figures from a current or former employer. Instead, abstract the underlying problem into a clean, self-contained reference study using synthetic datasets that illustrate your exact analytical method.</p>`,
    featuredImage: 'preset:careers-studio',
    imageAlt: 'Sunlit architectural studio desk with project portfolios and structured notes',
    categorySlug: 'education-careers',
    tags: ['Career Strategy', 'Portfolios', 'Professional Development'],
    authorSlug: 'marcus-sterling',
    status: 'PUBLISHED',
    isFeatured: false,
    isDemoContent: true,
    seoTitle: 'Building Verifiable Work Artifacts for Career Transitions | Livestyle360',
    metaDescription:
      'How to document sanitized case studies, operational playbooks, and verifiable work portfolios for mid-career interviews.',
    canonicalUrl: 'https://livestyle360.com/article/verifiable-work-artifacts-mid-career-transitions',
    editorialNotes: 'Demonstration careers guide.',
    readingTimeMinutes: 5,
    publishedAt: '2026-10-24T09:15:00.000Z',
    createdAt: '2026-10-23T12:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'art-circadian-lighting-home-workspaces',
    title: 'Daylight Geometry and Color Temperature: Designing a Low-Fatigue Home Workspace',
    slug: 'daylight-geometry-color-temperature-home-workspace',
    excerpt:
      'Eye strain and late-afternoon cognitive fatigue often stem from high-glare overhead LEDs and poor monitor placement relative to natural windows. A practical lighting guide for remote professionals.',
    body: `<p>When converting a spare bedroom or corner alcove into a permanent study, most people invest heavily in an ergonomic chair while ignoring luminance ratios. Yet the human visual system is acutely sensitive to contrast glare between a bright display and a dim surrounding wall.</p>
<h2>1. Perpendicular Window Placement</h2>
<p>Position your primary desk perpendicular to natural windows rather than directly facing or backing them. Facing an unshaded window forces your pupils to constrict against outdoor daylight while reading a dimmer screen; sitting with a window behind you casts direct reflections across the display glass.</p>
<h2>2. Bias Lighting and Kelvin Transitions</h2>
<p>Placing a warm-neutral (4000K during daytime, 2700K after sunset) indirect bias light behind your monitor illuminates the wall surface and reduces ocular fatigue during extended reading sessions.</p>`,
    featuredImage: 'preset:lifestyle-interior',
    imageAlt: 'Minimalist Scandinavian workspace with natural window light and ceramic lamp',
    categorySlug: 'lifestyle',
    tags: ['Workspace Design', 'Wellbeing', 'Interior Architecture'],
    authorSlug: 'elena-rostova',
    status: 'PUBLISHED',
    isFeatured: false,
    isDemoContent: true,
    seoTitle: 'Daylight Geometry & Home Workspace Lighting Guide | Livestyle360',
    metaDescription:
      'Learn how perpendicular window orientation, bias lighting, and Kelvin color temperature adjustments reduce eye fatigue in home offices.',
    canonicalUrl: 'https://livestyle360.com/article/daylight-geometry-color-temperature-home-workspace',
    editorialNotes: 'Demonstration lifestyle article.',
    readingTimeMinutes: 4,
    publishedAt: '2026-10-23T15:00:00.000Z',
    createdAt: '2026-10-22T11:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'art-independent-cinema-restoration-archives',
    title: 'Inside the Frame-by-Frame Craft of 35mm Independent Cinema Restoration',
    slug: 'frame-by-frame-craft-35mm-cinema-restoration',
    excerpt:
      'How small archival laboratories combine ultrasonic film cleaning, wet-gate optical scanning, and photochemical color timing logs to preserve regional cinema history.',
    body: `<p>Thousands of independent documentaries and regional feature films produced between 1960 and 1995 survive on a single theatrical print or aging interpositive stored in climate-controlled vaults. When streaming catalogs rotate titles out of circulation, physical film archives remain the final custody line against cultural amnesia.</p>
<h2>1. Mechanical Repair Before Digital Scanning</h2>
<p>Before a reel ever touches a 4K or 6K pinless scanner, conservation technicians inspect every foot by hand—repairing torn perforations, replacing brittle splice tape, and removing vinegar-syndrome residue without stripping the original silver halide emulsion.</p>
<h2>2. Respecting Original Grain and Color Timing</h2>
<p>Modern restoration ethics reject aggressive automated noise reduction that erases photochemical grain and turns celluloid into waxy video. True archival preservation honors the cinematographer's original laboratory timing notes.</p>`,
    featuredImage: 'preset:entertainment-cinema',
    imageAlt: '35mm analog film reels on a warm tungsten-lit archival inspection table',
    categorySlug: 'entertainment',
    tags: ['Film Preservation', 'Cinema', 'Archives', 'Culture'],
    authorSlug: 'elena-rostova',
    status: 'PUBLISHED',
    isFeatured: false,
    isDemoContent: true,
    seoTitle: 'The Craft of 35mm Independent Cinema Restoration | Livestyle360',
    metaDescription:
      'Explore how film archivists combine mechanical conservation, wet-gate scanning, and photochemical timing notes to preserve independent cinema.',
    canonicalUrl: 'https://livestyle360.com/article/frame-by-frame-craft-35mm-cinema-restoration',
    editorialNotes: 'Demonstration entertainment & culture feature.',
    readingTimeMinutes: 5,
    publishedAt: '2026-10-22T08:45:00.000Z',
    createdAt: '2026-10-21T10:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    id: 'art-local-first-backup-strategy-draft',
    title: 'Draft Guide: The 3-2-1-1-0 Encrypted Backup Blueprint for Independent Creators',
    slug: 'encrypted-backup-blueprint-independent-creators-draft',
    excerpt:
      'Unpublished editorial draft examining immutable object storage, air-gapped NVMe drives, and automated restore verification.',
    body: `<p>This article is currently in <strong>DRAFT</strong> status and is restricted strictly to authenticated publication administrators for editorial review prior to publication.</p>`,
    featuredImage: 'preset:tech-architecture',
    imageAlt: 'Encrypted storage hardware array',
    categorySlug: 'technology',
    tags: ['Backups', 'Storage', 'Draft'],
    authorSlug: 'clara-vance',
    status: 'DRAFT',
    isFeatured: false,
    isDemoContent: true,
    seoTitle: 'Encrypted Backup Blueprint (Draft) | Livestyle360',
    metaDescription: 'Editorial draft on 3-2-1-1-0 backup verification.',
    canonicalUrl: 'https://livestyle360.com/article/encrypted-backup-blueprint-independent-creators-draft',
    editorialNotes: 'Keep in DRAFT status to verify public vs. admin access control rules.',
    readingTimeMinutes: 4,
    publishedAt: '2026-10-28T00:00:00.000Z',
    createdAt: '2026-10-27T18:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];

export const INITIAL_PROVIDERS: ProviderRegistryItem[] = [
  {
    providerId: 'prov-civic-research',
    name: 'Civic Consumer Insights Partner (Demo Disabled by Default)',
    status: 'DISABLED',
    permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK', 'ALL_PERMITTED'],
    permittedPlacements: ['SPONSORED_SECTION'],
    incentivesPermitted: false,
    socialTrafficPermitted: true,
    redirectRestrictions:
      'Zero automatic redirects permitted. Reader must remain on Livestyle360 disclosure page and voluntarily review the research brief.',
    verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
    writtenApprovalReference: 'DEMO-WRITTEN-AUTH-2026-CCR-01',
    adminNotes:
      'Demonstration research brief partner. Disabled by default in staging/production unless ALLOW_DEMO_OPPORTUNITIES=true in isolated test environments.',
    updatedBy: 'adshrtpro@gmail.com',
    createdAt: '2026-10-20T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    providerId: 'prov-fintech-literacy',
    name: 'OpenLedger Financial Literacy Lab (Demo Disabled by Default)',
    status: 'DISABLED',
    permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK', 'ALL_PERMITTED'],
    permittedPlacements: ['SPONSORED_SECTION'],
    incentivesPermitted: false,
    socialTrafficPermitted: true,
    redirectRestrictions:
      'No popups or multi-hop redirects. Requires explicit partner attestation code verification.',
    verificationMethod: 'PARTNER_CODE_ATTESTATION',
    writtenApprovalReference: 'DEMO-WRITTEN-AUTH-2026-OLFL-02',
    adminNotes:
      'Demonstration educational worksheet provider. Disabled by default in staging/production unless ALLOW_DEMO_OPPORTUNITIES=true in isolated test environments.',
    updatedBy: 'adshrtpro@gmail.com',
    createdAt: '2026-10-21T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    providerId: 'prov-unapproved-smartlink-net',
    name: 'Generic DirectLink Ad Network (Unapproved — Disabled)',
    status: 'DISABLED',
    permittedTrafficSources: ['ORGANIC_SEARCH'],
    permittedPlacements: ['STANDARD_BANNER_ONLY'],
    incentivesPermitted: false,
    socialTrafficPermitted: false,
    redirectRestrictions:
      'Network prohibits incentivized clicks, social traffic arbitrage, and timer-based reward claims.',
    verificationMethod: 'UNVERIFIED_MANUAL_ONLY',
    writtenApprovalReference: 'NONE — DO NOT ENABLE FOR REWARDS',
    adminNotes:
      'Kept permanently DISABLED in registry as a compliance safeguard example. Standard SmartLinks/DirectLinks must never be used for incentivized tasks without written authorization.',
    updatedBy: 'adshrtpro@gmail.com',
    createdAt: '2026-10-22T09:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];

export const INITIAL_OPPORTUNITIES: SponsoredOpportunity[] = [
  {
    opportunityId: 'opp-2026-digital-budget-study',
    slug: 'household-cloud-spending-brief-2026',
    providerId: 'prov-civic-research',
    providerName: 'Civic Consumer Insights Partner (Demo Disabled by Default)',
    providerStatus: 'DISABLED',
    title: '2026 Household Subscription & Cloud Storage Literacy Brief',
    description:
      'Review our 3-part consumer research brief on duplicate household cloud storage expenses and complete the comprehension verification check to generate an eligible task receipt.',
    activityType: 'RESEARCH_BRIEF_REVIEW',
    eligibilityConditions:
      'Open to Livestyle360 readers arriving from Direct, Organic Search, or Facebook links. Limit 1 verified completion per session.',
    permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK', 'ALL_PERMITTED'],
    incentivesPermitted: false,
    socialTrafficPermitted: true,
    destinationUrl: 'https://livestyle360.com/sponsored/household-cloud-spending-brief-2026',
    redirectBehavior: 'Hosted directly on Livestyle360.com — zero external popups or forced redirects.',
    completionRequirements:
      '1) Read the three findings in the Sponsored Research Brief (minimum 15-second review window). 2) Answer the factual comprehension question accurately based on Finding #2. Note: The 15-second timer is a reading pace floor only and never verifies the task on its own.',
    verificationMethod: 'EDITORIAL_COMPREHENSION_QUIZ',
    verificationPrompt:
      'According to Finding #2 in the brief below, what percentage of surveyed households paid for redundant cloud storage across multiple ecosystems?',
    editorialBriefContent: `<p><strong>Finding #1 — Multi-Ecosystem Fragmentation:</strong> Modern households routinely split photo archives, document backups, and device snapshots across separate operating-system vendors without a unified billing ledger.</p>
<p><strong>Finding #2 — Redundant Cloud Tier Overlap:</strong> Consult the official sponsor research dataset table provided during an authorized study window to verify the exact percentage of surveyed households carrying duplicate paid storage tiers.</p>
<p><strong>Finding #3 — Quarterly Consolidation Protocol:</strong> Auditing family storage allocations once per quarter eliminates overlapping subscriptions while preserving encrypted off-site recovery copies.</p>`,
    rewardAmount: 1.5,
    rewardCurrency: 'USD',
    dailyLimit: 100,
    perUserLimit: 2,
    termsAndDisclosure:
      'Sponsored Research Opportunity (Demonstration Configuration — Disabled by Default). Verified completion in test mode issues a DEMO/TEST receipt token that never creates a monetary obligation or withdrawable balance.',
    approvalStatus: 'DISABLED',
    enabled: false,
    isDemoOpportunity: true,
    adminNotes:
      'Demonstration opportunity for isolated automated testing only. Blocked from public eligibility unless ALLOW_DEMO_OPPORTUNITIES=true.',
    createdAt: '2026-10-23T10:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    opportunityId: 'opp-2026-security-checklist',
    slug: 'residential-router-security-attestation',
    providerId: 'prov-fintech-literacy',
    providerName: 'OpenLedger Financial Literacy Lab (Demo Disabled by Default)',
    providerStatus: 'DISABLED',
    title: 'Consumer Hardware & Two-Factor Recovery Checklist Review',
    description:
      'Review the sponsored hardware security checklist and submit the checklist verification code printed in Section 3.',
    activityType: 'PRODUCT_FEEDBACK_CHECKLIST',
    eligibilityConditions:
      'Requires full review of the 3-step hardware recovery checklist and submission of the attestation code.',
    permittedTrafficSources: ['DIRECT', 'ORGANIC_SEARCH', 'FACEBOOK', 'ALL_PERMITTED'],
    incentivesPermitted: false,
    socialTrafficPermitted: true,
    destinationUrl: 'https://livestyle360.com/sponsored/residential-router-security-attestation',
    redirectBehavior: 'On-page checklist review; no third-party redirects.',
    completionRequirements:
      'Complete a minimum 15-second review of the recovery checklist and enter the attestation code shown in Section 3.',
    verificationMethod: 'PARTNER_CODE_ATTESTATION',
    verificationPrompt:
      'Enter the partner checklist attestation code shown at the bottom of Section 3 in the brief below:',
    editorialBriefContent: `<p><strong>Section 1 — Router Administrative Credential Hygiene:</strong> Replace factory-default gateway credentials and disable wide-area remote management ports on residential routers.</p>
<p><strong>Section 2 — Hardware Security Key Backup:</strong> Register at least two physical FIDO2 security keys or offline recovery codes stored separately from your primary mobile device.</p>
<p><strong>Section 3 — Partner Checklist Attestation:</strong> Enter the partner attestation code issued by the authorized sponsor worksheet session to verify completion.</p>`,
    rewardAmount: 2.0,
    rewardCurrency: 'USD',
    dailyLimit: 50,
    perUserLimit: 1,
    termsAndDisclosure:
      'Sponsored Checklist Opportunity (Demonstration Configuration — Disabled by Default). Verified completion in test mode issues a DEMO/TEST receipt token that never creates a monetary obligation or withdrawable balance.',
    approvalStatus: 'DISABLED',
    enabled: false,
    isDemoOpportunity: true,
    adminNotes:
      'Secondary demonstration opportunity using PARTNER_CODE_ATTESTATION. Blocked from public eligibility unless ALLOW_DEMO_OPPORTUNITIES=true.',
    createdAt: '2026-10-24T10:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
  {
    opportunityId: 'opp-disabled-unapproved-directlink',
    slug: 'unapproved-external-ad-link-example',
    providerId: 'prov-unapproved-smartlink-net',
    providerName: 'Generic DirectLink Ad Network (Unapproved — Disabled)',
    providerStatus: 'DISABLED',
    title: 'External SmartLink Visit (Disabled — Unapproved Provider Policy)',
    description:
      'This opportunity is intentionally disabled because the provider does not authorize incentivized visits or provide server-verifiable completion callbacks.',
    activityType: 'EXTERNAL_OFFER_CALLBACK',
    eligibilityConditions: 'Disabled pending written provider authorization.',
    permittedTrafficSources: ['ORGANIC_SEARCH'],
    incentivesPermitted: false,
    socialTrafficPermitted: false,
    destinationUrl: 'https://example.com',
    redirectBehavior: 'External redirect — disabled by compliance policy.',
    completionRequirements: 'Cannot be started while provider status is DISABLED.',
    verificationMethod: 'UNVERIFIED_MANUAL_ONLY',
    verificationPrompt: 'Disabled',
    rewardAmount: 0,
    rewardCurrency: 'USD',
    dailyLimit: 1,
    perUserLimit: 1,
    termsAndDisclosure: 'Disabled compliance record.',
    approvalStatus: 'DISABLED',
    enabled: false,
    isDemoOpportunity: true,
    adminNotes: 'Compliance test case ensuring disabled providers cannot initiate task sessions.',
    createdAt: '2026-10-24T12:00:00.000Z',
    updatedAt: '2026-10-28T00:00:00.000Z',
  },
];
