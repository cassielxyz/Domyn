# IMPLEMENTATION_PLAN.md — Phase 1–8 Build Roadmap

> **Execution Protocol:** Build sequentially phase by phase. After each phase, run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and Playwright viewport verification (for UI phases), update `PROGRESS.md` & `CHANGELOG.md`, and create a clean milestone commit.

**Goal:** Deliver a production-oriented, security-hardened, responsive domain automation platform unifying GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel.

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript (`strict: true`), Tailwind CSS v4, shadcn/ui, Drizzle ORM (`pg-core`), PostgreSQL (`postgres.js` + `@electric-sql/pglite` local mode), Better Auth, Vitest, Playwright.

**Reference Specs:** [ARCHITECTURE.md](./ARCHITECTURE.md) | [DESIGN.md](./DESIGN.md) | [SECURITY.md](./SECURITY.md) | [API_INTEGRATIONS.md](./API_INTEGRATIONS.md)

---

## Global Constraints

- Zero plaintext secrets in client responses, RSC props, browser storage, or logs.
- Every API route and Server Action verifies Better Auth session + workspace RBAC membership.
- Automated test suites strictly use mocked provider adapters (zero live registrar/DNS changes).
- Every UI milestone passes Playwright responsive checks (`375×812`, `768×1024`, `1024×768`, `1440×900`) with zero console errors or horizontal overflow.

---

## Phase 1 — Application Foundation

**Deliverables:**
1. Initialize Next.js App Router + TypeScript strict + Tailwind v4 + ESLint + Vitest + Playwright config (`package.json`, `tsconfig.json`, `next.config.ts`).
2. Configure HTTP security headers in `next.config.ts` (`CSP`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'`).
3. Create Drizzle PostgreSQL schema (`src/db/schema/*.ts`) covering all 16 entities + Better Auth tables, dual driver factory (`src/db/index.ts` supporting `DATABASE_URL` Postgres and local `PGlite`), and SQL migrations.
4. Configure Better Auth (`src/lib/auth/auth.ts`) with PostgreSQL Drizzle adapter, `organization` workspace plugin, DB-backed rate limiting, `HttpOnly`/`Secure`/`SameSite=Lax` cookies, and `requireWorkspaceRole()` RBAC helper.
5. Implement `src/lib/crypto/vault.ts` (`AES-256-GCM` + HKDF + AAD binding) and `src/lib/security/redact.ts` + `src/lib/security/validators.ts` (FQDN/DNS/SSRF validation).
6. Apply `DESIGN.md` tokens in `src/app/globals.css`, install core shadcn/ui components (`button`, `card`, `table`, `sheet`, `dialog`, `alert-dialog`, `badge`, `field`, `input`, `select`, `tabs`, `skeleton`, `empty`, `alert`, `sonner`, `tooltip`, `checkbox`, `separator`), and build responsive `AppShell` (desktop expandable sidebar + mobile bottom bar + top bar).
7. Build Auth pages (`/login`, `/register`) and Overview Dashboard (`/`) displaying all 7 summary metrics, quick actions, and recent audit/activity feed.

**Phase 1 Verification Gate:** Unit tests for vault encryption/AAD tampering, FQDN/SSRF validators, RBAC checks; Playwright E2E test for sign-up, login, workspace creation, logout, and responsive dashboard rendering across 4 viewports.

---

## Phase 2 — Provider Connections

**Deliverables:**
1. Build shared `src/lib/providers/http-client.ts` (strict provider host allowlist, 15s timeout, `429` exponential backoff honoring `Retry-After`, secret-safe error mapping) and `src/lib/providers/types.ts`.
2. Implement server-side adapters + deterministic mock adapters (`src/lib/providers/mock/`):
   - `godaddy/` (PAT `Bearer` + legacy `sso-key`, token validation, domain list/detail/records, NS patch)
   - `namecheap/` (`fast-xml-parser` with entities disabled, `ClientIp` handling, `getList`/`getInfo`/`dns.getList`/`dns.getHosts`/`dns.setCustom`, `setHosts` overwrite guard + IP allowlist limitation notice)
   - `namecom/` (Basic Auth, `/core/v1` domains, NS, records, DNSSEC endpoints)
   - `cloudflare/` (Scoped token verify `/user/tokens/verify`, account discovery, zone CRUD, scan trigger/review, DNS CRUD, SSL/DNSSEC endpoints)
   - `vercel/` (Token / OAuth support, `/v2/user`, `/v2/teams`, `/v9/projects`, project domains, `/v6/domains/{domain}/config`)
3. Build `/api/providers` routes (`GET`, `POST /connect`, `POST /[id]/verify`, `POST /[id]/reconnect`, `DELETE /[id]`) enforcing `admin`/`owner` RBAC and audit logging.
4. Build `/providers` UI with individual connection cards/dialogs for all 5 providers, scope/permission visibility, token expiry warnings, Namecheap egress IP helper, reconnection flow, and destructive disconnect confirmation.

**Phase 2 Verification Gate:** API contract tests against realistic mocked GoDaddy, Namecheap XML, Name.com, Cloudflare, and Vercel fixtures; credential masking tests verifying no raw tokens leave server; Playwright provider connection/disconnect E2E tests.

---

## Phase 3 — Domain Discovery & Unified Domain Manager

**Deliverables:**
1. Build `src/lib/sync/discovery.ts` to pull domains across all connected registrars, Cloudflare zones, and Vercel projects, normalize FQDNs via `domainToASCII`, and deduplicate into canonical `domains` + `domain_ownership_links` rows.
2. Persist normalized `dns_records` and `nameserver_configurations` snapshots per domain.
3. Build `/api/domains` (`GET` filterable/sortable list, `POST /sync`, `GET /[id]` full detail + DNS + mappings + jobs).
4. Build `/domains` UI (`DomainTable` on desktop/laptop, stacked `DomainCard`s on mobile, URL-synced search/filter-by-registrar/filter-by-status/sort, bulk multi-select bar, and right-side `DomainDetailSheet` with the unified status card and **Continue Process** CTA).

**Phase 3 Verification Gate:** Deduplication unit tests (same domain present in GoDaddy + Cloudflare + Vercel merges into 1 canonical row without duplicates); Playwright tests for search, filters, sorting, bulk selection, and mobile card view.

---

## Phase 4 — Autonomous Cloudflare Protection

**Deliverables:**
1. Build `src/lib/dns/verifier.ts` (live/mockable DNS resolver for `NS`, `A`, `AAAA`, `CNAME`, `MX`, `TXT`, `CAA`, `DS`) and SSL/TLS verifier.
2. Build `src/lib/automation/engine.ts` (PostgreSQL `automation_jobs` state machine with `FOR UPDATE SKIP LOCKED`, idempotency keys, retries, cancellation, and `operation_logs`).
3. Implement `src/lib/automation/workflows/cloudflare-protect.ts` covering all 15 required steps:
   - Ownership & registrar check → CF zone existence/create → import & classify DNS (`MX`/`TXT`/`CAA`/`A`/`AAAA`/`CNAME`) → DNSSEC check → generate proposed plan & rollback snapshot → pause at `awaiting_approval` → registrar NS update (or `requires_manual_action` with exact NS pair & DNSSEC instructions) → NS propagation polling → CF zone `active` check → DNS resolution check → safe SSL/TLS (`Full`/`Strict` after origin probe, TLS ≥ 1.2) → Universal SSL certificate verification.
4. Build `/api/domains/[id]/protect-cloudflare` and `/api/jobs/[id]/approve|cancel|retry` endpoints.
5. Build interactive **Protect with Cloudflare** review & progress timeline UI inside Domain Detail & `/automation` (showing proposed DNS diff, proxy safety flags, DNSSEC safety status, approval dialog, and step-by-step live timeline).

**Phase 4 Verification Gate:** State-machine tests covering approval gate bypass rejection, email `MX`/`TXT` preservation, proxy-block on `MX`/`TXT`/`_vercel`, DNSSEC safe migration block, manual fallback path (`external_unconnected` or Namecheap IP block), and rollback snapshot integrity; Playwright E2E flow.

---

## Phase 5 — Vercel Automation

**Deliverables:**
1. Sync Vercel teams (`vercel_teams`) and projects (`vercel_projects`) on connection & sync.
2. Implement `src/lib/automation/workflows/vercel-attach.ts`:
   - Check existing assignment → `POST /v10/projects/{id}/domains` (apex + optional `www` redirect) → inspect `_vercel` TXT ownership challenge → fetch `GET /v6/domains/{domain}/config` for dynamic `recommendedIPv4` / `recommendedCNAME` → reconcile Cloudflare DNS records (keeping `_vercel` TXT & initial DCV `proxied: false`) → `POST /v9/projects/{id}/domains/{domain}/verify` → verify DNS + Vercel `misconfigured: false` + SSL certificate active.
3. Build `/api/domains/[id]/attach-vercel` and `/api/vercel/projects` routes.
4. Build **Connect to Vercel** UI inside Domain Detail & **Continue Process** orchestrator (seamlessly chaining Cloudflare Protect → Vercel Attach when domain needs both).

**Phase 5 Verification Gate:** Contract & workflow tests verifying dynamic `recommendedIPv4`/`recommendedCNAME` usage (non-hardcoded targets), `_vercel` TXT verification flow, `www` redirect configuration, and error recovery; Playwright E2E test.

---

## Phase 6 — Subdomain Manager

**Deliverables:**
1. Implement `src/lib/automation/workflows/subdomain-provision.ts` handling create, target lookup via Vercel `/v6/domains/{fqdn}/config`, Cloudflare record creation, DNS/Vercel/SSL verification, project reassignment, and safe teardown (`DELETE`).
2. Enforce strict duplicate & DNS collision prevention (block creating `api.example.com` if conflicting `CNAME`/`A` or existing subdomain mapping exists).
3. Build `/api/subdomains` (`GET`, `POST`, `PATCH /[id]`, `DELETE /[id]`, `POST /[id]/verify`).
4. Build `/subdomains` management page + inline quick-create dialog from Overview and Domain Detail.

**Phase 6 Verification Gate:** Collision/duplicate prevention unit tests, reassignment/delete contract tests, and Playwright E2E subdomain lifecycle test (`app.example.com`, `api.example.com`).

---

## Phase 7 — Advanced Automation, Monitoring & Audit

**Deliverables:**
1. Implement bulk Cloudflare Protect & bulk Sync workflows (`src/lib/automation/workflows/bulk-sync.ts`) with per-domain isolation so one failure never aborts healthy domains.
2. Implement expiration alerts (domains expiring within 30 / 14 / 7 days, auto-renew disabled warnings) and scheduled health/SSL/NS drift monitoring via `POST /api/internal/jobs/tick` + standalone worker script (`pnpm worker:jobs`).
3. Implement `/automation` job monitor with rollback/recovery runbooks and `/audit` filterable security & activity timeline with correlation IDs and CSV/JSON sanitized export.

**Phase 7 Verification Gate:** Bulk isolation tests, drift alert tests, worker `SKIP LOCKED` concurrency tests, and Playwright tests for `/automation` and `/audit`.

---

## Phase 8 — Security Audit & Production Readiness

**Deliverables:**
1. Full OWASP ASVS v5.0 Level 2 code review using `.agents/skills/security-guidance` and `.agents/skills/code-review-security`.
2. Automated security test suite (cross-tenant IDOR/BOLA rejection, RBAC viewer mutation denial, CSRF Origin validation, SSRF target rejection, secret redaction sweep, rate-limit enforcement).
3. Vercel Web Design Guidelines & Accessibility audit across all routes + full Playwright E2E and responsive visual check (`375px`, `768px`, `1024px`, `1440px`) + `prefers-reduced-motion` verification.
4. Dependency vulnerability check (`pnpm audit`), production build (`pnpm build`), and `DEPLOYMENT.md` / `SECURITY.md` sign-off (including Strix CI/Cloud pentest runbook).

**Phase 8 Verification Gate:** 100% passing `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, Playwright responsive/E2E suite, and zero critical/high findings.
