# PROGRESS.md — Domyn Checkpoint Ledger

**Current Phase:** Phase 3 — Domain Discovery & Unified Domain Manager (**In Progress**)  
**Completed Phases:** Phase 0, Phase 1, Phase 2

---

## Checkpoint 2.1 — Phase 2: Provider Connections

**Completed At:** 2026-11-27  
**Status:** Complete & Verified

### Completed Tasks

1. **Hardened Provider HTTP Client & Metadata Catalog:**
   - Implemented `src/lib/providers/http-client.ts` enforcing hardcoded official HTTPS origin allowlists, 15s timeouts, `redirect: "error"`, HTTP 429 `Retry-After` exponential backoff, and secret-redacted errors.
   - Documented per-provider scopes and API limitations in `src/lib/providers/metadata.ts`.
2. **Modular Server-Side Provider Adapters & Deterministic Mock Engine:**
   - Built `godaddy/client.ts`, `namecheap/client.ts` (XXE-disabled `fast-xml-parser`, `ClientIp` allowlist handling), `namecom/client.ts` (`/core/v1` + DNSSEC API), `cloudflare/client.ts` (scoped token verification, zone CRUD, async scan trigger/review, proxy safety enforcement, SSL/TLS), and `vercel/client.ts` (teams, projects, `v10` domain attachment, `v9` verification, dynamic `v6` domain config).
   - Built stateful mock provider store (`src/lib/providers/mock/store.ts`) and unified gateway (`src/lib/providers/registry.ts`).
3. **Encrypted Connection Lifecycle & `/providers` UI:**
   - Built `/api/providers`, `/api/providers/connect`, `/api/providers/[id]/verify`, `/api/providers/[id]/reconnect`, and `/api/providers/[id]` (`DELETE`) with RBAC and audit logging.
   - Built `/providers` responsive UI with status indicators, masked previews, permission badges, limitation notes, reconnect modal, and AlertDialog disconnect confirmation.

### Verification & Test Results

- `pnpm typecheck`: **PASS**
- `pnpm lint`: **PASS**
- `pnpm test`: **PASS** (5 files, 17 tests including `provider-adapters.test.ts` and `provider-connections.test.ts`)
- `pnpm test:e2e`: **PASS** (2 E2E specs: `phase1-foundation.spec.ts` + `phase2-providers.spec.ts`, verified desktop & 375px mobile with 0 horizontal overflow and 0 console errors)

### Next Implementation Task

- **Phase 3 — Domain Discovery & Unified Domain Manager:** Multi-provider domain discovery, canonical FQDN deduplication, DNS record snapshots, `/api/domains/*`, and `/domains` table/mobile-card UI with Domain Detail Sheet.
