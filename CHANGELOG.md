# Changelog

All notable changes to **Domyn** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.8.0] — 2026-11-30

### Fixed & Improved

- Added `syncWorkspaceIfLiveStale` and `force-no-store` SSR directives across `/domains` and `/settings` so live refreshes never display stale or inconsistent cross-Lambda snapshots, and standardized deterministic NS priority (`authoritative_dns > registrar > cloudflare_assigned`).
- Added Cloudflare's `PUT /zones/:id/activation_check` API call, dual DoH (`dns.google` + `cloudflare-dns.com` `Answer`/`Authority`) NS lookup, live pending-job re-checks, and consecutive waiting-log deduplication.
- Added automatic live polling every 8s inside `CloudflareProtectPanel` and every 12s inside `DomainsClient` while NS/Cloudflare/SSL propagation is pending.

## [1.7.0] — 2026-11-30

### Fixed & Improved

- Fixed `"Selected Vercel project not found."` when creating/updating subdomains across serverless instances by deterministic-ID aligning `vercelProjects` / `vercelTeams`, hydrating both `domains` and `vercelProjects` in `ensureWorkspaceDomainsHydrated`, and adding `resolveWorkspaceVercelProject` refresh + project-name fallback.
- Filtered out unpurchased/cancelled/expired domains in GoDaddy (`ACTIVE`/`LOCKED`/`PENDING_TRANSFER`/`TRANSFERRED_IN` only), Namecheap (`IsExpired === false`), Cloudflare (`deleted`/`moved` excluded), and Vercel project bindings (only binding to owned registrar/Cloudflare/manually-added apexes and auto-pruning legacy unpurchased rows).

## [1.6.0] — 2026-11-30

### Fixed & Improved

- Excluded shared platform suffixes (`vercel.app`, `now.sh`, `pages.dev`, etc.) and unverified/unpurchased external Vercel project test domains from owned domain discovery, and added `DELETE /api/domains/[id]` workspace removal.
- Replaced random domain, Cloudflare zone, and Vercel project UUIDs with deterministic RFC-4122 UUIDs (`src/lib/security/ids.ts`) and added `ensureWorkspaceDomainsHydrated` plus `domainId` fallback recovery on `/api/jobs/[id]/retry` and `/approve`, eliminating cross-Lambda `404 Job not found.` and disappearing domains on serverless hosts.
- Added DoH NS lookup fallback (`cloudflare-dns.com`, `dns.google`) in `src/lib/dns/verifier.ts` and Cloudflare zone/Edge SSL active confirmation in `src/lib/automation/workflows/cloudflare-protect.ts`.

## [1.5.0] — 2026-11-30

### Fixed & Added

- Fixed `0 domains` after Vercel serverless cold starts and multi-instance `/api/domains/sync` splits by returning `{ domains }` directly from `POST /api/domains/sync` and auto-syncing on SSR (`DomainsPage`, `SettingsPage`, `GET /api/domains`) and first session mount in `DomainsClient`.
- Expanded live domain discovery to include Vercel account domains (`/v5/domains`), Cloudflare Registrar domains (`/accounts/:id/registrar/domains`), and unfiltered GoDaddy domains (`includes=nameServers`) using bounded parallel requests (`timeoutMs: 6000`) to prevent serverless timeouts.
- Added explicit per-provider sync warning banners inside `DomainsClient` with links to `/providers`.

## [1.4.0] — 2026-11-30

### Added & Improved

- Added **1-Click Auto-Protect (CF + NS)** (`autoApprove` workflow mode) so domains on connected API registrars complete Cloudflare zone creation, DNS record preservation, and nameserver cutover automatically in one click.
- Added automatic connected-registrar probing in `addManualDomainToWorkspace` and `findDomainRegistrarConnection` so manually added domains owned by connected GoDaddy/Name.com/Namecheap accounts auto-link cleanly.
- Added direct registrar portal deep-links (`src/lib/providers/registrar-links.ts`), live RDAP registrar detection, optional registrar hints inside **Add Domain Manually**, Anycast `*.ns.cloudflare.com` verification badges, and 1-click nameserver copy buttons.

## [1.3.0] — 2026-11-30

### Changed & Added

- Prioritized `GoDaddy`, `Cloudflare`, and `Vercel` as mandatory onboarding steps and made `Namecheap` and `Name.com` cleanly optional/skippable (with explicit guidance for Namecheap's `$50+ / 20+ domains` API eligibility gate and manual domain fallback).
- Added real OAuth 2.0 + PKCE start and callback routes (`/api/providers/oauth/[provider]/start` and `/callback`) for Vercel and Cloudflare when server OAuth client credentials are configured.
- Redesigned `<DomynLogo />` (`src/components/shared/domyn-logo.tsx`) and `src/app/icon.svg` with an adaptive architectural `d`-prism + orbital routing emblem, changed the wordmark to `dymn`, and simplified `<title>` strictly to `dymn`.

## [1.2.0] — 2026-11-29

### Changed & Added

- Locked initial entry onto a standalone, chrome-free 5-step sequential provider wizard (`GoDaddy -> Namecheap -> Name.com -> Cloudflare -> Vercel`) with no skip bypass, `Step X of 5` progress bar, official direct sign-in / Google SSO launch links, and step-by-step API credential guides (`POST /api/onboarding/complete`).
- Added encrypted `HttpOnly` `domyn_vault` (`AES-256-GCM`) server-side credential persistence (`src/lib/auth/vault-cookie.ts`) so sessions survive serverless cold starts without repeated re-logins.
- Moved infrastructure overview cards, connected accounts summary, expiring domains, and recent activities into `/settings` (`Account, Infrastructure Overview & Settings`), removed `Overview` from primary navigation, and redirected `/` to `/domains` once onboarded.
- Added adaptive monochrome/blue `<DomynLogo />`, adaptive light/dark SVG favicon (`src/app/icon.svg`), updated document title (`Domyn — Autonomous Domain Control Plane`), and standardized default organization naming (`Primary Workspace`).

## [1.1.0] — 2026-11-29

### Changed

- Removed the Domyn email/password login & registration wall (`/login` and `/register` now redirect directly to `/`).
- Added automatic HMAC-SHA256 signed `HttpOnly` workspace session provisioning (`src/proxy.ts`, `src/lib/auth/workspace-cookie.ts`) preserving strict API authorization (`401` on unauthenticated `/api/*`, RBAC, CSRF Origin checks, and multi-tenant isolation).
- Built the sequential 5-step `ProviderOnboardingWizard` (GoDaddy -> Namecheap -> Name.com -> Cloudflare -> Vercel) as the initial first-run entry experience on `/` with instant post-setup domain discovery.

## [1.0.0-phase8] — 2026-11-27

### Added & Hardened

- Cross-origin CSRF protection in `requireWorkspaceRole` (`src/lib/auth/session.ts`) with `authz.cross_origin_denied` audit events.
- Strengthened secret redaction in `src/lib/security/redact.ts` covering camelCase/snakeCase API tokens, TOTP setup URIs, backup codes, and envelope fields.
- Full OWASP ASVS v5.0 security verification suite (`tests/security/asvs-security.test.ts`), production responsive/accessibility/header Playwright sweep (`tests/e2e/phase8-production.spec.ts`), and `DEPLOYMENT.md` (with PostgreSQL, worker/cron, and Strix CI/Cloud instructions).

## [0.8.0-phase7] — 2026-11-27

### Added

- Bulk Cloudflare Protection (`POST /api/domains/bulk-protect`), expiration/drift monitoring, rollback runbooks, standalone worker (`src/workers/job-runner.ts`), `POST /api/internal/jobs/tick`, and `/automation`, `/audit`, and `/settings` UIs.

## [0.7.0-phase6] — 2026-11-27

### Added

- Collision-safe Subdomain Manager (`src/lib/automation/workflows/subdomain-provision.ts`), `/api/subdomains/*`, and `/subdomains` UI.

## [0.6.0-phase5] — 2026-11-27

### Added

- Vercel project attachment & dynamic DNS reconciliation (`src/lib/automation/workflows/vercel-attach.ts`), `/api/vercel/projects`, `/api/domains/[id]/attach-vercel`, `/api/domains/[id]/continue`, and `VercelAttachPanel`.

## [0.5.0-phase4] — 2026-11-27

### Added

- Authoritative DNS/TLS verifier, `FOR UPDATE SKIP LOCKED` automation engine, 15-step Cloudflare Protection workflow, and approval/timeline UI.

## [0.4.0-phase3] — 2026-11-27

### Added

- Unified multi-provider domain discovery & canonical FQDN deduplication engine and `/domains` UI.

## [0.3.0-phase2] — 2026-11-27

### Added

- Hardened outbound provider HTTP client, 5 provider adapters, mock engine, `/api/providers/*`, and `/providers` UI.

## [0.2.0-phase1] — 2026-11-27

### Added

- Next.js 16 App Router + React 19 foundation, PostgreSQL Drizzle schema, Better Auth, workspace RBAC, and AES-256-GCM vault.

## [0.1.0-phase0] — 2026-11-27

### Added

- Phase 0 initialization, OWASP ASVS v5.0 skills, architecture, design system, security, and API specifications.
