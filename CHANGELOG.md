# Changelog

All notable changes to **Domyn** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.4.0-phase3] — 2026-11-27

### Added

- Unified multi-provider domain discovery & canonical FQDN deduplication engine (`src/lib/sync/discovery.ts`).
- `/api/domains`, `/api/domains/sync`, and `/api/domains/[id]` authenticated RBAC-checked API endpoints.
- Responsive `/domains` Unified Domain Manager with URL-synced search/filter/sort, bulk selection, manual domain addition, desktop table, mobile stacked cards, and `DomainDetailSheet`.
- Integration and Playwright E2E tests covering deduplication, DNS preservation tagging, and responsive inspection.

## [0.3.0-phase2] — 2026-11-27

### Added

- Hardened outbound provider HTTP client with official HTTPS origin allowlists, 15s timeouts, and 429 exponential backoff.
- Modular server-side provider adapters for GoDaddy, Namecheap (XXE-safe XML + IP allowlist errors), Name.com (`/core/v1` + DNSSEC), Cloudflare (scoped tokens, zones, DNS, SSL), and Vercel (teams, projects, dynamic `/v6/domains/{domain}/config`).
- Stateful mock provider adapter engine for safe offline/CI testing.
- `/api/providers/*` endpoints and responsive `/providers` management interface with connect, verify, reconnect, and disconnect confirmation flows.

## [0.2.0-phase1] — 2026-11-27

### Added

- Next.js 16 App Router + React 19 + strict TypeScript + Tailwind CSS v4 + shadcn/ui foundation with security headers.
- Complete PostgreSQL Drizzle schema and dual `postgres.js` / `PGlite` engine.
- Better Auth authentication (`/login`, `/register`), workspace organization RBAC, and `AES-256-GCM` + `HKDF-SHA256` + AAD credential vault.
- Responsive monochrome `AppShell` and Overview Dashboard.

## [0.1.0-phase0] — 2026-11-27

### Added

- Phase 0 initialization, OWASP ASVS v5.0 skills, architecture, design system, security, and API specifications.
