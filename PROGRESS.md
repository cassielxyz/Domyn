# PROGRESS.md — Domyn Checkpoint Ledger

**Current Phase:** Phase 6 — Subdomain Manager (**In Progress**)  
**Completed Phases:** Phase 0, Phase 1, Phase 2, Phase 3, Phase 4, Phase 5

---

## Checkpoint 5.1 — Phase 5: Vercel Automation

**Completed At:** 2026-11-27  
**Status:** Complete & Verified

### Completed Tasks

1. **Dynamic Vercel Attachment & DNS Reconciliation (`src/lib/automation/workflows/vercel-attach.ts`):**
   - Built Vercel teams/projects sync, `/v10/projects/{id}/domains` attachment (apex + optional 308 `www` redirect), automated `_vercel` TXT verification challenge resolution inside Cloudflare (`proxied: false`), and dynamic target extraction from `GET /v6/domains/{domain}/config` (`recommendedIPv4` / `recommendedCNAME`, never hardcoded).
   - Non-destructively reconciles Cloudflare apex/www records while keeping `MX`, SPF/DKIM/DMARC `TXT`, `SRV`, and `CAA` untouched.
   - Added `continueDomainProcess` orchestrating Cloudflare Protect -> Vercel Attach transitions.
2. **APIs & UI (`src/app/api/vercel/projects`, `src/app/api/domains/[id]/attach-vercel`, `continue`, `VercelAttachPanel`):**
   - Integrated `VercelAttachPanel` inside `DomainDetailSheet`, displaying Vercel teams/projects selector, `www` redirect option, live workflow steps, and manual DNS fallback instructions.

### Verification & Test Results

- `pnpm typecheck`: **PASS**
- `pnpm lint`: **PASS**
- `pnpm test`: **PASS** (8 files, 25 tests including `vercel-attach.test.ts` testing custom dynamic targets and `_vercel` TXT challenges)
- `pnpm test:e2e`: **PASS** (5 E2E specs against production `next build && next start` server)

### Next Implementation Task

- **Phase 6 — Subdomain Manager:** Automated `app/portfolio/api/blog/dashboard` subdomain provisioning, DNS/record conflict prevention, Vercel project attachment & reassignment, safe deletion, `/api/subdomains/*`, and `/subdomains` UI.
