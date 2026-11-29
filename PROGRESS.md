# PROGRESS.md — Domyn Checkpoint Ledger

**Current Phase:** Production Ready — All Phases Complete (**Phase 0 → Phase 8 Done**)  
**Completed Phases:** Phase 0, Phase 1, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6, Phase 7, Phase 8

---

## Checkpoint 16 — Live Truth Sync, Cloudflare Activation Check, Deterministic Ordering & UI Auto-Polling

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Consistent Live Data Across Refreshes:** Added `syncWorkspaceIfLiveStale` (`src/lib/sync/discovery.ts`) and `force-no-store` (`revalidate = 0`) across `DomainsPage` and `SettingsPage` so live Vercel refreshes always pull consistent real provider truth (`GoDaddy`, `Cloudflare`, `Vercel`) instead of returning inconsistent warm/cold `/tmp` container snapshots; applied deterministic priority ranking (`authoritative_dns > registrar > cloudflare_assigned`) and sorting for domain rows, NS badges, and project labels.
- **Authoritative Live Verification & Zero Duplicate Logs:** Added Cloudflare's official `PUT /zones/:id/activation_check` trigger (`triggerCloudflareActivationCheck`), concurrent Google + Cloudflare DoH (`Answer` + `Authority`) + UDP NS lookups (`src/lib/dns/verifier.ts`), live `authoritative_dns` record updates, fresh live checks when re-opening pending protection jobs, and waiting-log deduplication (`appendOperationLog`).
- **Real-Time UI Auto-Polling:** Added live 8s background polling inside `CloudflareProtectPanel` during `propagating`/`verifying` states and 12s background polling inside `DomainsClient` whenever any domain has pending NS/Cloudflare/SSL propagation.
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` warning), `pnpm test` (14 files, 36 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 15 — Serverless Vercel Project Recovery & Strict Owned-Domain Filtering

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Fixed `"Selected Vercel project not found."` in Subdomain & Vercel Attach Flows:** Added `resolveWorkspaceVercelProject` (`src/lib/automation/workflows/vercel-attach.ts`) with deterministic `vercelProjects` & `vercelTeams` UUIDs, automatic refresh + `vercelProjectName` fallback lookup across cold Lambdas, `ensureWorkspaceDomainsHydrated` checking both `domains` and `vercelProjects`, and hydration wiring across `SubdomainsPage`, `/api/subdomains`, `/api/subdomains/[id]`, `/api/subdomains/[id]/verify`, and `/api/vercel/projects`.
- **Strict Owned-Domain Discovery & Pruning:** Filtered GoDaddy domains strictly to active/owned statuses (`ACTIVE`, `LOCKED`, `PENDING_TRANSFER`, `TRANSFERRED_IN`), excluded expired Namecheap domains and `deleted`/`moved` Cloudflare zones, ensured Vercel project attachments only bind onto owned registrar/Cloudflare/manually-added apex domains (`knownOwnedApexes.has(apex)`), and automatically pruned legacy orphaned unpurchased rows (`cassielae.me`, `jesowin.live`, `qd.je`, `vercel.app`).
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` warning), `pnpm test` (14 files, 36 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 14 — Deterministic Serverless IDs, Unpurchased Domain Filtering, & Cross-Lambda Job Recovery

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Excluded Shared-Platform & Unpurchased Domains:** Filtered `vercel.app`, `now.sh`, `vercel.dev`, and similar shared suffixes (`isSharedPlatformDomain`) out of discovery and deleted legacy `vercel.app` rows automatically during sync; skipped unverified stale Vercel project attachments (`!att.verified`) and unpurchased Vercel account domains unless already owned by a registrar or Cloudflare zone; added `DELETE /api/domains/[id]` + workspace removal button in `DomainDetailSheet`.
- **Deterministic IDs & Cross-Lambda Hydration:** Added `deterministicUuid` (`src/lib/security/ids.ts`) for `domains`, `cloudflareZones`, and `vercelProjects`, plus `ensureWorkspaceDomainsHydrated` across `/api/domains/[id]`, `/protect-cloudflare`, `/attach-vercel`, `/api/jobs/[id]/retry`, and `/api/jobs/[id]/approve` so domains and jobs never disappear or fail with `404 Job not found.` across stateless serverless instances.
- **Resilient Live NS & Edge SSL Verification:** Added DNS-over-HTTPS (`cloudflare-dns.com` / `dns.google`) NS resolution fallback (`src/lib/dns/verifier.ts`), honored live Cloudflare zone activation (`zone.status === "active"`) in Step 11–12, and allowed active Cloudflare Universal SSL (`edgeCertStatus === "active"`) completion prior to origin A/CNAME attachment.
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` warning), `pnpm test` (14 files, 36 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 13 — Auto-Sync on Website Open, Serverless Cold-Start Recovery & Expanded Live Discovery

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Automatic Sync on Open & Cold Starts:** Added automatic SSR provider discovery when `DomainsPage`, `SettingsPage`, or `GET /api/domains` encounters `0` local domains on an active workspace (such as Vercel serverless cold starts with `domyn_vault`), plus an automatic non-blocking background `/api/domains/sync` refresh on initial session load inside `DomainsClient`.
- **Serverless Multi-Instance Consistency & Sync Diagnostics:** `POST /api/domains/sync` now returns the full `domains` array directly so the UI never reads stale data from a different serverless instance, adds a `12s` timeout guard so syncing never hangs indefinitely, and renders explicit per-provider sync warnings cleanly.
- **Expanded & Faster Live Discovery:** Parallelized Vercel project/config lookups and Cloudflare zone-record lookups via bounded concurrency (`mapWithConcurrency`), added Vercel account domains (`/v5/domains`) and Cloudflare Registrar domains (`/accounts/:id/registrar/domains`), and removed restrictive GoDaddy `statuses` query filters while adding `includes=nameServers`.
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` warning), `pnpm test` (13 files, 34 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 12 — 1-Click Auto-Protect, Auto-Linked Registrars, NS Copy & Registrar Direct Portal Links

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Automatic Connected-Registrar Linking:** `addManualDomainToWorkspace` (`src/lib/sync/discovery.ts`) and `findDomainRegistrarConnection` (`src/lib/automation/workflows/cloudflare-protect.ts`) now automatically probe connected GoDaddy/Name.com/Namecheap accounts so owned domains auto-link instead of falling back to `external_unconnected`.
- **1-Click Auto-Protect (CF + NS):** Added `autoApprove?: boolean` to `POST /api/domains/[id]/protect-cloudflare` and a **1-Click Auto-Protect (CF + NS)** button in `CloudflareProtectPanel` (`src/components/automation/cloudflare-protect-panel.tsx`), completing Cloudflare zone setup, critical DNS preservation, and registrar NS updates in a single click (while preserving DNSSEC safety stops and the explicit 2-step review option).
- **Direct Registrar Links, RDAP Hint & NS Verification:** Added `src/lib/providers/registrar-links.ts` with deep-link builders for Namecheap, GoDaddy, Name.com, Cloudflare, Porkbun, Hostinger, and Spaceship, RDAP auto-detection, optional registrar hint selection in `Add Domain Manually`, verified `*.ns.cloudflare.com` Anycast badge, and 1-click copy buttons.
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` warning), `pnpm test` (13 files, 34 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 11 — Required vs. Optional Onboarding Gate, OAuth Support, `dymn` Brand & Redesigned Logo

**Completed At:** 2026-11-30  
**Status:** Complete & Verified

- **Required vs. Optional Providers:** Updated `PROVIDER_ORDER` (`src/lib/providers/metadata.ts`), `(dashboard)/layout.tsx`, and `POST /api/onboarding/complete` so **GoDaddy**, **Cloudflare**, and **Vercel** are required (`REQUIRED_PROVIDERS`) while **Namecheap** and **Name.com** are optional (`OPTIONAL_PROVIDERS`), unblocking Namecheap accounts that do not yet meet Namecheap's `$50+ balance / 20+ domains / $50+ 2-year spend` API Access threshold.
- **Zero-Key OAuth 2.0 + PKCE Endpoints:** Added `/api/providers/oauth/[provider]/start` and `/callback` (`src/lib/providers/oauth.ts`) supporting direct one-click OAuth for Vercel and Cloudflare when `VERCEL_OAUTH_CLIENT_ID`/`SECRET` or `CLOUDFLARE_OAUTH_CLIENT_ID`/`SECRET` are configured, plus explicit transparency notices where GoDaddy/Namecheap/Name.com do not provide public 3rd-party OAuth APIs.
- **Redesigned `dymn` Logo, Adaptive Favicon & Title:** Updated `src/app/layout.tsx` metadata title strictly to `"dymn"`, redesigned `<DomynLogo />` (`src/components/shared/domyn-logo.tsx`) with an architectural `d`-prism & orbital routing emblem + `"dymn"` wordmark, and synced the dark/light adaptive SVG favicon (`src/app/icon.svg`).
- **Verification:** `pnpm typecheck` (`0` errors), `pnpm lint` (`0` errors, `1` `@next/next/no-location-assign-relative-destination` warning), `pnpm test` (12 files, 32 tests), and `pnpm test:e2e` (8 specs).

---

## Checkpoint 10 — Mandatory Sequential Login Gate, Vault Recovery Cookie, Account Overview in Settings & Adaptive Brand Identity

**Completed At:** 2026-11-29  
**Status:** Complete & Verified

- **Standalone First-Run Login Gate:** `(dashboard)/layout.tsx` hides navigation chrome while onboarding is incomplete and locks entry onto the full-screen 5-step sequential wizard (`GoDaddy -> Namecheap -> Name.com -> Cloudflare -> Vercel`, zero skip bypass), enforcing `POST /api/onboarding/complete` (`domyn_onboarded`) before unlocking `/domains`.
- **Two Auth Options Per Platform:** Each step provides explicit step progress (`Step X of 5`, `% complete`), Option 1 (official direct platform login / Google SSO in a new tab), and Option 2 (step-by-step API key / token guide with direct credential URLs and inline verification).
- **Encrypted Serverless Vault Persistence:** Added `domyn_vault` (`HttpOnly`, `SameSite=Lax`, `AES-256-GCM`) in `src/lib/auth/vault-cookie.ts` to hydrate workspace provider connections seamlessly across serverless cold starts without exposing client secrets.
- **Account & Overview Relocation + Adaptive Brand:** Removed `Overview` from the sidebar (`/` redirects to `/domains`), moved infrastructure overview cards, expiring domains, connected platforms, and recent activity feed into `/settings` (`Account, Infrastructure Overview & Settings`), renamed default organization to `Primary Workspace`, added `DomynLogo` (`src/components/shared/domyn-logo.tsx`), adaptive dark/light SVG favicon (`src/app/icon.svg`), and updated metadata title (`Domyn — Autonomous Domain Control Plane`).
- **Verification:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (11 files, 30 tests), and `pnpm test:e2e` (8 specs) all passed cleanly.

---

## Checkpoint 9 — Direct Workspace Entry & Sequential Provider Onboarding

**Completed At:** 2026-11-29  
**Status:** Complete & Verified

- Replaced `/login` and `/register` authentication walls with automatic signed `HttpOnly` workspace session provisioning (`src/proxy.ts`, `src/lib/auth/workspace-cookie.ts`).
- Built `ProviderOnboardingWizard` (`src/components/onboarding/provider-onboarding-wizard.tsx`) guiding initial setup sequentially across GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel before syncing domains.
- Verified with `pnpm typecheck`, `pnpm lint`, `pnpm test` (11 files, 30 tests), and `pnpm test:e2e` (8 specs against production `next build && next start`).

---

## Checkpoint 8.1 — Phase 8: Security Audit & Production Readiness

**Completed At:** 2026-11-27  
**Status:** Complete & Verified

### Completed Tasks

1. **OWASP ASVS v5.0 Security Verification & Hardening:**
   - Added strict `Origin` header CSRF enforcement in `src/lib/auth/session.ts` logging `authz.cross_origin_denied`.
   - Strengthened secret redaction patterns in `src/lib/security/redact.ts` covering `apiToken`, `oauthToken`, `totpURI`, `backupCodes`, and vault envelope keys.
   - Created `tests/security/asvs-security.test.ts` validating V3.5 CSRF checks, V8.4 RBAC & cross-tenant IDOR blocking across Route Handlers, V12/V13 SSRF & private IP validation, V16 timing-safe `CRON_SECRET` Bearer verification, CWE-1236 CSV formula sanitization, and static zero-client-secret import invariants.
2. **Production Accessibility, Headers & Responsive Verification:**
   - Created `tests/e2e/phase8-production.spec.ts` verifying strict HTTP security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Content-Security-Policy`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`), unauthenticated API `401` enforcement, keyboard skip-link navigation, `prefers-reduced-motion: reduce`, and zero horizontal overflow across `1440px`, `1024px`, `768px`, and `375px` viewports on all 7 dashboard pages.
3. **Production Deployment & Strix Runbook (`DEPLOYMENT.md`):**
   - Documented environment secret generation, PostgreSQL setup, continuous worker & `/api/internal/jobs/tick` cron deployment, provider scope minimums, `esbuild` dev-only advisory note, and Strix CI/Cloud pentest workflows.

### Final Verification Results

- `pnpm typecheck`: **PASS** (0 errors)
- `pnpm lint`: **PASS** (0 errors, 0 warnings)
- `pnpm test`: **PASS** (11 files, 30 tests passing across unit, integration, and security suites)
- `pnpm test:e2e`: **PASS** (8 E2E specs passing against production `next build && next start` server)
- `pnpm audit --audit-level=moderate`: 1 transitive dev/CLI-only advisory (`esbuild <=0.24.2` inside `drizzle-kit` / `@esbuild-kit/core-utils`, `GHSA-67mh-4wv8-2f99`), zero production Next.js runtime issues.
