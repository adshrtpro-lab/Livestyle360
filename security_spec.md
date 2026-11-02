# Livestyle360.com — Phase 0 Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Default-Deny Baseline**: Every path not explicitly matched is rejected (`allow read, write: if false;`).
2. **Draft & Unpublished Article Isolation**: Unauthenticated visitors and non-admin users may only `get` or `list` `/articles/{articleId}` when `resource.data.status == 'PUBLISHED'`. `DRAFT`, `SCHEDULED`, and `ARCHIVED` articles are strictly restricted to verified administrators (`isAdmin()`).
3. **Verified Admin Identity**: `isAdmin()` requires `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped owner email (`request.auth.token.email == 'adshrtpro@gmail.com'`) or an existing document in `/adminUsers/$(request.auth.uid)`. Unverified email tokens are rejected even if the email string matches.
4. **No Self-Assigned Admin Roles**: Ordinary signed-in users cannot create or update `/adminUsers/{uid}` to grant themselves privileges.
5. **Sponsored Opportunity Compliance Gate**: Public visitors may only read `/sponsoredOpportunities/{opportunityId}` if `resource.data.approvalStatus == 'APPROVED' && resource.data.enabled == true`.
6. **Immutable Append-Only Audit & Security Logs**: `/auditLogs/{logId}` and `/securityEvents/{eventId}` allow `create` and `read` only by `isAdmin()`, and strictly forbid `update` and `delete` (`allow update, delete: if false;`).
7. **Terminal Receipt State Locking**: Once a `/completionReceipts/{receiptId}` document reaches `status == 'PAID'`, it cannot be casually reset to `PENDING_PAYMENT` unless an explicit admin correction with a mandatory `adminAuditNote` is performed by a verified administrator. Clients cannot directly mark their own tasks verified or receipts paid.
8. **Strict Key & Size Validation**: Every write operation enforces `hasAll` and `hasOnly` key allowlists, string `.size()` bounds, and path ID regex validation (`isValidId()`).

---

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Article Create**: Injecting `"isVerified": true` or `"secretAdminFlag": 1` into `/articles/art-1`. Rejected by `data.keys().hasOnly(...)`.
2. **Spoofed Unverified Admin Email**: Authenticated request with `email: "adshrtpro@gmail.com"` and `email_verified: false` attempting to create an article or read `/providerRegistry`. Rejected by `request.auth.token.email_verified == true`.
3. **Draft Article Scraping via List Query**: Unauthenticated client executing `list` on `/articles` without filtering `status == 'PUBLISHED'`. Rejected by `allow list: if existing().status == 'PUBLISHED' || isAdmin()`.
4. **Self-Privilege Escalation**: Authenticated non-admin user writing `/adminUsers/{theirUid}` with `role: "SUPER_ADMIN"`. Rejected because only `isBootstrappedSuperAdmin()` can write to `/adminUsers`.
5. **Client Self-Verifying Task Session**: Anonymous or standard client updating `/taskSessions/{sessionId}` to set `status: "VERIFIED"`. Rejected because client updates to `VERIFIED` are blocked in Firestore rules (`isAdmin()` required for privileged transitions).
6. **Client Forging Paid Receipt**: Client attempting to create or update `/completionReceipts/{receiptId}` with `status: "PAID"`. Rejected (`isAdmin()` required).
7. **Terminal State Rollback Without Audit Note**: Attempt to update a `PAID` receipt back to `PENDING_PAYMENT` without an explicit admin override note. Rejected by terminal state guard.
8. **Audit Log Tampering / Deletion**: Admin or attacker attempting `update` or `delete` on `/auditLogs/log-1`. Rejected by `allow update, delete: if false;`.
9. **ID Poisoning Attack**: Attempting to create a document with a 500-character or special-character document ID. Rejected by `isValidId(id)`.
10. **Denial-of-Wallet Oversized Payload**: Attempting to write a 200,000-character string into `article.body` or `excerpt`. Rejected by `.size() <= 50000` and `.size() <= 500` bounds.
11. **Unapproved Opportunity Scraping**: Public visitor attempting to read a `DISABLED` or `PENDING_REVIEW` opportunity in `/sponsoredOpportunities`. Rejected by `existing().approvalStatus == 'APPROVED' && existing().enabled == true`.
12. **Provider Registry Leak**: Public visitor attempting `get` or `list` on `/providerRegistry` to view internal network approval references. Rejected by `allow read: if isAdmin()`.

---

## 3. Verification & Test Suite
- `src/lib/domainRules.test.ts` and `firestore.rules` static + ESLint verification ensure all 12 adversarial vectors are blocked and all state machine invariants hold.
