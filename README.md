# Domyn

**One Dashboard. Every Domain. Fully Automated.**

Domyn is a production-oriented, security-first domain management platform that unifies **GoDaddy**, **Namecheap**, **Name.com**, **Cloudflare**, and **Vercel** under one minimal control plane. Connect provider accounts once, discover and deduplicate domains automatically, safely migrate authoritative DNS to Cloudflare with explicit nameserver approval, attach domains to Vercel projects using verified API targets, and manage subdomains with end-to-end DNS and SSL verification.

---

## Core Capabilities

- **Unified Domain Inventory:** Discovers domains across GoDaddy, Namecheap, Name.com, Cloudflare, and Vercel, normalizing registrar metadata, expiration dates, auto-renew flags, nameservers, and linkage status without duplicate domain records.
- **Autonomous Cloudflare Protection:** Checks domain ownership and DNSSEC state, creates or locates the Cloudflare zone, imports existing DNS records without clobbering mail (`MX`, `TXT`, `SPF/DKIM/DMARC`) or verification records, requires explicit user approval before updating registrar nameservers, monitors propagation, enforces safe proxy rules, and verifies SSL/TLS (`Full (strict)` where supported).
- **Vercel Project Mapping:** Discovers Vercel teams and projects, attaches apex/www or custom domains via `POST /v10/projects/{idOrName}/domains`, queries exact dynamic DNS recommendations (`GET /v6/domains/{domain}/config`), creates matching Cloudflare records, handles `_vercel` TXT challenges, and verifies SSL provisioning.
- **Subdomain Manager:** Guided workflow to provision subdomains (e.g., `app.example.com`, `api.example.com`), map or reassign them across Vercel teams/projects, prevent duplicate or conflicting DNS records, and verify DNS + TLS.
- **State-Driven Automation Engine:** Durable PostgreSQL-backed workflow engine (`pending` → `validating` → `awaiting_approval` → `configuring` → `propagating` → `verifying` → `completed` | `failed` | `requires_manual_action` | `cancelled`) with idempotency, rate-limit backoff, pre-mutation snapshots, and rollback guidance.
- **Security-First Architecture (OWASP ASVS v5.0 L2 Baseline):** Envelope-encrypted credential vault (`AES-256-GCM`), Better Auth sessions with `HttpOnly`/`Secure`/`SameSite`, workspace RBAC (`owner`, `admin`, `operator`, `viewer`), strict SSRF allowlists, CSP/HSTS headers, and immutable audit trails.

---

## Documentation Map

| Document | Purpose |
| :--- | :--- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System topology, normalized PostgreSQL schema, job state machine, and module boundaries |
| [DESIGN.md](./DESIGN.md) | Monochrome SaaS design system, tokens, shadcn/ui composition rules, and responsive specs |
| [SECURITY.md](./SECURITY.md) | Threat model, OWASP ASVS v5.0 mapping, encryption design, RBAC matrix, and hardening controls |
| [API_INTEGRATIONS.md](./API_INTEGRATIONS.md) | Official provider API contracts, rate limits, DNSSEC/API limitations, and manual fallbacks |
| [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) | Phase 1–8 engineering roadmap with file targets, interfaces, and test gates |
| [AGENTS.md](./AGENTS.md) | Engineering rules and verified Phase 0 Antigravity skill inventory |
| [PROGRESS.md](./PROGRESS.md) | Live checkpoint ledger of completed work, tests, and next tasks |
| [CHANGELOG.md](./CHANGELOG.md) | Milestone release log |

---

## Technology Stack

- **Frontend / Full-Stack:** Next.js (App Router), React 19, TypeScript (`strict: true`), Tailwind CSS v4, shadcn/ui, Lucide Icons
- **Database & ORM:** PostgreSQL 16+ via Drizzle ORM (`drizzle-orm/pg-core`), with `@electric-sql/pglite` supported for zero-Docker local development and isolated testing
- **Authentication & RBAC:** Better Auth with PostgreSQL Drizzle adapter + Organization workspace roles
- **Cryptography:** Node.js native `crypto` (`AES-256-GCM` with authenticated associated data + HKDF-derived per-record keys)
- **Testing & Verification:** Vitest (unit/integration/contract/security), Playwright (E2E + responsive `375px`/`768px`/`1024px`/`1440px` viewports), ESLint, TypeScript `tsc --noEmit`

---

## Current Project Status

**Current Phase:** Phase 0 (Research, Skill Verification, Architecture & Design System) — **Complete**  
**Next Phase:** Phase 1 (Application Foundation: Next.js + Drizzle PostgreSQL + Better Auth + Responsive Shell + Overview Dashboard)

See [PROGRESS.md](./PROGRESS.md) for detailed checkpoints.
