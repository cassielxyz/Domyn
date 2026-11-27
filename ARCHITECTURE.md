# ARCHITECTURE.md — System Architecture & Database Schema

**Product:** Domyn — *One Dashboard. Every Domain. Fully Automated.*

---

## 1. High-Level Architecture

Domyn uses a modular monolith built on **Next.js (App Router)**, **TypeScript (strict)**, **PostgreSQL (Drizzle ORM)**, and **Better Auth**, organized into isolated vertical domain services so provider APIs, cryptography, and durable automation workflows remain completely server-side.

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Browser Client (Responsive Next.js RSC + Client Interactive Drawers)    │
│  • Never receives raw API keys, OAuth tokens, or unredacted provider payloads │
│  • Polls / subscribes to Automation Job state transitions               │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTPS + HttpOnly/SameSite Session Cookie
┌───────────────────────────────────▼─────────────────────────────────────┐
│ Next.js App Router API & Server Actions Layer (`src/app/**`)            │
│  • Security Headers Middleware (CSP, HSTS, nosniff, Referrer-Policy)    │
│  • Auth Guard (`requireWorkspaceRole`) + Zod Validation + Rate Limiter  │
└──────┬────────────────────────────┬─────────────────────────────┬───────┘
       │                            │                             │
┌──────▼──────────┐      ┌──────────▼────────────┐     ┌──────────▼───────┐
│ Vault Service   │      │ Automation Engine     │     │ Sync & Discovery │
│ (`src/lib/      │      │ (`src/lib/automation/`)│     │ (`src/lib/sync/`)│
│  crypto/`)      │      │  • State machine      │     │  • Registrar sync│
│  • AES-256-GCM  │      │  • Idempotency        │     │  • Canonical key │
│  • HKDF + AAD   │      │  • Snapshot/Rollback  │     │  • Deduplication │
└──────┬──────────┘      └──────────┬────────────┘     └──────────┬───────┘
       │                            │                             │
       └────────────────────┬───────┴─────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────────────────┐
│ Modular Provider Adapters (`src/lib/providers/`)                        │
│  • `godaddy/`   • `namecheap/`   • `namecom/`   • `cloudflare/` • `vercel/` │
│  • Hardcoded official HTTPS base URLs + Timeout + 429 Backoff + Redactor │
│  • `dns-verifier/` (Authoritative DoH/UDP resolver for NS/DNS/DS/SSL)   │
└───────────────────────────┬─────────────────────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────────────────┐
│ PostgreSQL 16+ (`src/db/`) — Drizzle ORM (`pg-core`)                    │
│  • Production: Managed Postgres via `DATABASE_URL` (`postgres.js`)      │
│  • Local Dev / Isolated Tests: Embedded Postgres (`@electric-sql/pglite`)│
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Source Code Directory Structure

```text
src/
├── app/
│   ├── (auth)/                   # Login, Register, Forgot/Reset, 2FA verification
│   ├── (dashboard)/              # Authenticated responsive workspace shell
│   │   ├── page.tsx              # Overview Dashboard (stats, quick actions, recent activity)
│   │   ├── domains/              # Unified Domain Manager + [domainId] detail & Continue Process
│   │   ├── providers/            # GoDaddy, Namecheap, Name.com, Cloudflare, Vercel connections
│   │   ├── subdomains/           # Subdomain Manager (create, map, reassign, verify, delete)
│   │   ├── automation/           # Job queue monitor, propagation progress, recovery instructions
│   │   ├── audit/                # Security & operational audit log viewer
│   │   └── settings/             # Workspace members, RBAC roles, security & 2FA settings
│   └── api/
│       ├── auth/[...all]/        # Better Auth handler
│       ├── providers/            # Connect, verify, test, sync, disconnect
│       ├── domains/              # List, detail, protect-cloudflare, attach-vercel, dns-records
│       ├── subdomains/           # Create, reassign, delete, verify
│       ├── jobs/                 # Job list, job status, approve, cancel, retry, tick
│       └── health/               # Liveness/readiness (no secret or stack leakage)
├── components/
│   ├── ui/                       # shadcn/ui primitives
│   ├── layout/                   # Sidebar, MobileNav, TopBar, WorkspaceSwitcher
│   ├── domains/                  # DomainTable, MobileDomainCards, DomainDetailSheet, ProtectWizard
│   ├── providers/                # ProviderConnectDialog, ScopeBadges, ManualFallbackAlert
│   ├── subdomains/               # SubdomainCreateDialog, MappingTable
│   └── automation/               # JobTimeline, ApprovalGateCard, RollbackInstructions
└── lib/
    ├── auth/                     # Better Auth config, RBAC guard, session helpers
    ├── crypto/                   # AES-256-GCM + HKDF envelope vault + key rotation
    ├── security/                 # Zod domain/DNS validators, SSRF allowlist, log redactor, rate limit
    ├── providers/
    │   ├── types.ts              # Shared registrar, DNS, zone, and deployment interfaces
    │   ├── http-client.ts        # Hardcoded origin enforcement, timeouts, 429 retry/jitter
    │   ├── godaddy/
    │   ├── namecheap/
    │   ├── namecom/
    │   ├── cloudflare/
    │   ├── vercel/
    │   └── mock/                 # Deterministic mock adapters for test/dev mode
    ├── dns/                      # Authoritative DNS/NS/DS/TLS probe via DoH + Node dns/tls
    ├── sync/                     # Domain discovery, normalization & deduplication service
    └── automation/
        ├── engine.ts             # Durable PostgreSQL state-machine job runner
        ├── workflows/
        │   ├── cloudflare-protect.ts
        │   ├── vercel-attach.ts
        │   ├── subdomain-provision.ts
        │   └── bulk-sync.ts
        └── audit.ts              # Immutable audit event writer
```

---

## 3. Normalized PostgreSQL Database Schema

All application tables live in `src/db/schema/` using `drizzle-orm/pg-core` with `uuid` primary keys, `timestamptz` timestamps, strict foreign keys, and tenant (`workspace_id`) scoping.

### Entity Inventory & Relationships

1. **`users`** (Better Auth managed): `id`, `name`, `email` (unique), `email_verified`, `image`, `two_factor_enabled`, `created_at`, `updated_at`.
2. **`sessions` & `accounts` & `verifications`** (Better Auth managed): cryptographic session tokens, password hashes, MFA secrets.
3. **`workspaces`** (Better Auth Organization / Workspace): `id`, `name`, `slug` (unique), `created_by_user_id`, `created_at`.
4. **`workspace_members`**: `id`, `workspace_id` (FK → `workspaces.id` ON DELETE CASCADE), `user_id` (FK → `users.id` ON DELETE CASCADE), `role` (`owner` | `admin` | `operator` | `viewer`), `created_at`. Unique `(workspace_id, user_id)`.
5. **`provider_connections`**:
   - `id`, `workspace_id` (FK), `provider` (`godaddy` | `namecheap` | `namecom` | `cloudflare` | `vercel`), `label`, `environment` (`production` | `sandbox`), `auth_method` (`pat` | `sso_key` | `api_key` | `basic` | `oauth`), `external_account_id`, `external_account_name`, `status` (`connected` | `expiring` | `needs_reauth` | `error` | `disconnected`), `scopes_json` (JSONB), `token_expires_at`, `last_verified_at`, `last_synced_at`, `last_error_code`, `last_error_message`, `created_by_user_id` (FK), `created_at`, `updated_at`.
   - Index on `(workspace_id, provider, status)`.
6. **`encrypted_credentials`**:
   - `id`, `workspace_id` (FK), `connection_id` (unique FK → `provider_connections.id` ON DELETE CASCADE), `key_version` (int), `salt_b64`, `iv_b64`, `auth_tag_b64`, `ciphertext_b64`, `masked_preview` (e.g., `cf_••••91ab`), `rotated_at`, `created_at`.
7. **`domains`**:
   - `id`, `workspace_id` (FK), `fqdn` (ASCII normalized apex domain), `unicode_name`, `registrar_provider` (`godaddy` | `namecheap` | `namecom` | `external_unconnected`), `registrar_connection_id` (nullable FK → `provider_connections.id` ON DELETE SET NULL), `external_domain_id`, `registration_status`, `expires_at`, `auto_renew` (nullable boolean), `transfer_locked` (nullable boolean), `privacy_enabled` (nullable boolean), `dnssec_status` (`unsigned` | `signed_external` | `signed_cloudflare` | `unknown`), `cloudflare_status` (`unconfigured` | `pending_ns` | `active` | `error`), `dns_status` (`unmanaged` | `pending` | `verified` | `error`), `ssl_status` (`none` | `pending` | `active` | `error`), `overall_status` (`discovered` | `action_required` | `configuring` | `protected` | `connected` | `degraded`), `last_synced_at`, `created_at`, `updated_at`.
   - **Deduplication Constraint:** `UNIQUE (workspace_id, fqdn)`.
   - Indexes on `(workspace_id, overall_status)`, `(workspace_id, expires_at)`.
8. **`domain_ownership_links`** (tracks every provider connection observing this canonical domain so duplicates never spawn):
   - `id`, `workspace_id` (FK), `domain_id` (FK → `domains.id` ON DELETE CASCADE), `connection_id` (FK → `provider_connections.id` ON DELETE CASCADE), `role` (`registrar` | `dns_host` | `deployment_target`), `external_ref`, `last_seen_at`.
   - `UNIQUE (domain_id, connection_id, role)`.
9. **`nameserver_configurations`**:
   - `id`, `workspace_id` (FK), `domain_id` (FK → `domains.id` ON DELETE CASCADE), `source` (`registrar` | `authoritative_dns` | `cloudflare_assigned`), `nameservers_json` (JSONB array of lowercased NS hostnames), `verified_at`, `created_at`.
10. **`cloudflare_zones`**:
    - `id`, `workspace_id` (FK), `domain_id` (unique FK → `domains.id` ON DELETE CASCADE), `connection_id` (FK → `provider_connections.id` ON DELETE SET NULL), `cf_zone_id` (varchar), `cf_account_id`, `plan_name`, `zone_status` (`initializing` | `pending` | `active` | `moved` | `deleted`), `assigned_nameservers_json` (JSONB), `original_nameservers_json` (JSONB), `ssl_mode` (`off` | `flexible` | `full` | `strict`), `min_tls_version`, `always_use_https` (boolean), `edge_cert_status`, `dnssec_enabled` (boolean), `last_checked_at`, `created_at`, `updated_at`.
    - `UNIQUE (workspace_id, cf_zone_id)`.
11. **`dns_records`**:
    - `id`, `workspace_id` (FK), `domain_id` (FK → `domains.id` ON DELETE CASCADE), `cloudflare_zone_id` (nullable FK → `cloudflare_zones.id` ON DELETE CASCADE), `source_provider` (`godaddy` | `namecheap` | `namecom` | `cloudflare`), `external_record_id`, `record_type` (`A` | `AAAA` | `CNAME` | `MX` | `TXT` | `CAA` | `SRV` | `NS`), `name` (FQDN or `@`), `content`, `ttl`, `priority` (nullable int), `proxied` (boolean), `proxy_eligible` (boolean), `managed_by_domyn` (boolean), `is_critical_email_or_verify` (boolean), `last_synced_at`, `created_at`, `updated_at`.
    - Index on `(domain_id, record_type, name)`.
12. **`vercel_teams`**:
    - `id`, `workspace_id` (FK), `connection_id` (FK → `provider_connections.id` ON DELETE CASCADE), `vercel_team_id`, `slug`, `name`, `created_at`, `updated_at`.
    - `UNIQUE (connection_id, vercel_team_id)`.
13. **`vercel_projects`**:
    - `id`, `workspace_id` (FK), `connection_id` (FK → `provider_connections.id` ON DELETE CASCADE), `vercel_team_id` (nullable FK → `vercel_teams.id` ON DELETE CASCADE), `external_project_id`, `name`, `framework`, `production_url`, `last_synced_at`, `created_at`, `updated_at`.
    - `UNIQUE (connection_id, external_project_id)`.
14. **`domain_project_mappings`** (apex / `www` bindings to Vercel projects):
    - `id`, `workspace_id` (FK), `domain_id` (FK → `domains.id` ON DELETE CASCADE), `vercel_project_id` (FK → `vercel_projects.id` ON DELETE CASCADE), `attached_hostname` (e.g. `example.com` or `www.example.com`), `redirect_to_hostname` (nullable), `redirect_status_code` (nullable int), `vercel_verified` (boolean), `verification_challenges_json` (JSONB), `recommended_dns_json` (JSONB), `dns_configured` (boolean), `misconfigured` (boolean), `ssl_status` (`pending` | `active` | `error`), `last_verified_at`, `created_at`, `updated_at`.
    - `UNIQUE (workspace_id, attached_hostname)`.
15. **`subdomains`**:
    - `id`, `workspace_id` (FK), `domain_id` (FK → `domains.id` ON DELETE CASCADE), `label` (e.g., `app`, `api`, `blog`), `fqdn` (e.g., `app.example.com`), `vercel_project_id` (nullable FK → `vercel_projects.id` ON DELETE SET NULL), `dns_record_id` (nullable FK → `dns_records.id` ON DELETE SET NULL), `target_type` (`CNAME` | `A` | `AAAA`), `target_value`, `proxied` (boolean), `vercel_verified` (boolean), `dns_verified` (boolean), `ssl_status` (`pending` | `active` | `error`), `status` (`configuring` | `verifying` | `active` | `degraded` | `manual_required`), `created_by_user_id` (FK), `created_at`, `updated_at`.
    - `UNIQUE (workspace_id, fqdn)`.
16. **`automation_jobs`, `operation_logs`, & `audit_events`**:
    - `automation_jobs`: `id`, `workspace_id` (FK), `domain_id` (nullable FK), `job_type` (`cloudflare_protect` | `vercel_attach` | `subdomain_provision` | `provider_sync` | `bulk_protect` | `continue_process`), `state` (`pending` | `validating` | `awaiting_approval` | `configuring` | `propagating` | `verifying` | `completed` | `failed` | `requires_manual_action` | `cancelled`), `idempotency_key` (unique per workspace), `current_step`, `total_steps`, `payload_json` (JSONB), `proposed_plan_json` (JSONB), `rollback_snapshot_json` (JSONB), `manual_instructions_json` (JSONB), `approval_required` (boolean), `approved_by_user_id` (nullable FK), `approved_at`, `attempts`, `max_attempts`, `next_run_at`, `locked_at`, `locked_by`, `initiated_by_user_id` (FK), `started_at`, `completed_at`, `error_code`, `error_message`, `created_at`, `updated_at`.
    - `operation_logs`: `id`, `workspace_id` (FK), `job_id` (FK → `automation_jobs.id` ON DELETE CASCADE), `step_index`, `step_name`, `provider` (nullable), `status` (`running` | `succeeded` | `failed` | `waiting` | `skipped`), `message`, `details_json` (redacted JSONB), `duration_ms`, `created_at`.
    - `audit_events`: `id`, `workspace_id` (FK), `actor_user_id` (nullable FK), `action`, `resource_type`, `resource_id`, `outcome` (`success` | `denied` | `failure`), `correlation_id`, `ip_address`, `user_agent`, `metadata_json` (redacted JSONB), `created_at`.

---

## 4. State-Driven Automation Workflows

### A. Autonomous Cloudflare Protection (`cloudflare_protect`)

```
pending ─▶ validating ─▶ awaiting_approval ─▶ configuring ─▶ propagating ─▶ verifying ─▶ completed
   │            │                │                  │              │            │
   └────────────┴────────────────┴──────────────────┴──────────────┴────────────┴─▶ failed / requires_manual_action / cancelled
```

1. **Validating:** Verify registrar ownership (if connected), check live DNS (`NS`, `DS`/DNSSEC, `MX`, `TXT`, `CAA`, `A`, `AAAA`, `CNAME`), check if zone exists in Cloudflare (`GET /zones?name=...`), import/scan records, compute safe proxy map and DNSSEC risk analysis.
2. **Awaiting Approval:** Persist `proposed_plan_json` (records to import, records marked `proxied: false` for safety, current NS → Cloudflare NS diff, DNSSEC warning if active) + `rollback_snapshot_json` (original NS + full pre-cutover DNS export). Block until authenticated `operator`/`admin`/`owner` explicitly approves.
3. **Configuring:** Idempotently create Cloudflare zone (if absent), create/reconcile DNS records (never deleting existing records; checking duplicate `(type, name, content)`), then update registrar nameservers via API — OR transition to `requires_manual_action` if registrar is unconnected, Namecheap IP allowlist blocks API, or DNSSEC DS removal requires manual dashboard action.
4. **Propagating:** Poll authoritative DNS / parent TLD resolvers and Cloudflare `GET /zones/{id}` until nameservers resolve to Cloudflare NS and zone status becomes `active`. Uses exponential backoff (10s → 30s → 60s → 120s).
5. **Verifying:** Apply recommended SSL/TLS settings (`Full` or `Full (strict)` only after verifying origin TLS responds cleanly, `min_tls_version: 1.2`, `always_use_https: on`), inspect `/ssl/certificate_packs` until Universal SSL is active, and verify DNS resolution for apex + preserved `MX`/`TXT` records before marking `completed`.

### B. Vercel Attachment & Subdomain Provisioning

- **`vercel_attach`:** Check existing project domains → attach via `POST /v10/projects/{id}/domains` (handling apex + optional `www` redirect) → inspect `verification` TXT challenges → query `GET /v6/domains/{domain}/config` for dynamic `recommendedIPv4` / `recommendedCNAME` → reconcile Cloudflare DNS records (with `proxied: false` on `_vercel` TXT and initial DCV verification) → call `POST /v9/projects/{id}/domains/{domain}/verify` → poll `/v6/domains/{domain}/config` until `misconfigured === false` and TLS handshake passes.
- **`subdomain_provision`:** Validate label (`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`), check collision in `dns_records` and `subdomains` → attach subdomain to Vercel project → fetch `GET /v6/domains/{fqdn}/config` → create Cloudflare DNS record (`CNAME` or `A` from Vercel response) → verify DNS resolution + Vercel verification + HTTPS certificate → mark `active`.

---

## 5. Background Job Execution Model

- **Serverless & Node Dual Compatibility:**
  - Trigger immediate execution inside Next.js `after()` when a job starts or receives approval, running safe synchronous steps (`validating`, `configuring`) immediately.
  - Long-running `propagating` / `verifying` polling transitions store `next_run_at` in PostgreSQL and release the request immediately.
  - Claimed atomically via `FOR UPDATE SKIP LOCKED` by:
    1. Dedicated worker loop (`pnpm worker:jobs`) for VPS/Docker/local Node deployments, AND
    2. `POST /api/internal/jobs/tick` (protected by `Authorization: Bearer <CRON_SECRET>`) for Vercel Cron / Cloudflare Cron Triggers, AND
    3. Bounded status re-evaluation when active UI clients poll `GET /api/jobs/[id]` while `next_run_at <= now()`.
