# Changelog

All notable changes to **Domyn** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.5.0-phase4] — 2026-11-27

### Added

- Authoritative DNS (`NS`, `A`, `AAAA`, `CNAME`, `TXT`, `MX`) and TLS certificate verification service (`src/lib/dns/verifier.ts`).
- State-driven automation engine with PostgreSQL `FOR UPDATE SKIP LOCKED` job claiming, idempotency keys, retry backoff, and immutable redacted operation logs (`src/lib/automation/engine.ts`).
- 15-step Autonomous Cloudflare Protection workflow (`src/lib/automation/workflows/cloudflare-protect.ts`) with email/verification record preservation, DNSSEC dependency blocking & API removal support, explicit nameserver approval gate, manual registrar fallback instructions, and rollback snapshots.
- `/api/domains/[id]/protect-cloudflare` and `/api/jobs/**` (`GET`, `approve`, `cancel`, `retry`) API routes plus interactive `CloudflareProtectPanel` inside `DomainDetailSheet`.

## [0.4.0-phase3] — 2026-11-27

### Added

- Unified multi-provider domain discovery & canonical FQDN deduplication engine (`src/lib/sync/discovery.ts`).
- `/api/domains`, `/api/domains/sync`, and `/api/domains/[id]` authenticated RBAC-checked API endpoints.
- Responsive `/domains` Unified Domain Manager with URL-synced search/filter/sort, bulk selection, manual domain addition, desktop table, mobile stacked cards, and `DomainDetailSheet`.

## [0.3.0-phase2] — 2026-11-27

### Added

- Hardened outbound provider HTTP client, 5 provider adapters, stateful mock engine, `/api/providers/*`, and `/providers` UI.

## [0.2.0-phase1] — 2026-11-27

### Added

- Next.js 16 App Router + React 19 + strict TypeScript + Tailwind CSS v4 + shadcn/ui foundation, PostgreSQL Drizzle schema, Better Auth, workspace RBAC, and AES-256-GCM vault.

## [0.1.0-phase0] — 2026-11-27

### Added

- Phase 0 initialization, OWASP ASVS v5.0 skills, architecture, design system, security, and API specifications.
