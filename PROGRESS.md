# PROGRESS.md — Domyn Checkpoint Ledger

**Current Phase:** Phase 7 — Advanced Automation, Bulk Ops, Monitoring, Audit & Settings (**In Progress**)  
**Completed Phases:** Phase 0, Phase 1, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6

---

## Checkpoint 6.1 — Phase 6: Subdomain Manager

**Completed At:** 2026-11-27  
**Status:** Complete & Verified

### Completed Tasks

1. **Subdomain Automation & Conflict Guard (`src/lib/automation/workflows/subdomain-provision.ts`):**
   - Built creation, Vercel attachment, dynamic target lookup (`/v6/domains/{domain}/config`), Cloudflare DNS provisioning (`proxied: false` for Vercel routing), authoritative DNS/TLS verification, project reassignment (`PATCH`), and safe teardown (`DELETE`, deleting only Domyn-managed subdomain records and leaving `MX`/SPF/`TXT` untouched).
   - Enforced duplicate subdomain and existing DNS record collision checks (`A`, `AAAA`, `CNAME`, `MX`, `SRV`, `NS`) plus reserved verification label protection.
2. **APIs & UI (`src/app/api/subdomains/**`, `src/app/(dashboard)/subdomains/page.tsx`):**
   - Implemented `GET/POST /api/subdomains`, `PATCH/DELETE /api/subdomains/[id]`, and `POST /api/subdomains/[id]/verify`.
   - Built responsive `/subdomains` UI with preset buttons (`app`, `portfolio`, `api`, `blog`, `dashboard`), Vercel project selector, custom DNS fallback, DNS record inspector, Reassign modal, Verify, Delete confirmation dialog, and 375px mobile cards.

### Verification & Test Results

- `pnpm typecheck`: **PASS**
- `pnpm lint`: **PASS**
- `pnpm test`: **PASS** (9 files, 26 tests including `subdomain-provision.test.ts`)
- `pnpm test:e2e`: **PASS** (6 E2E specs against production `next build && next start`)

### Next Implementation Task

- **Phase 7 — Advanced Automation, Bulk Ops & Audit:** Bulk Cloudflare Protection orchestration with per-domain fault isolation, periodic expiration/drift checks, `POST /api/internal/jobs/tick` cron worker + `src/workers/job-runner.ts`, full `/automation` & `/audit` pages (sanitized JSON/CSV export), and workspace RBAC/TOTP 2FA `/settings`.
