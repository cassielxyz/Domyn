# Changelog

All notable changes to **Domyn** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.7.0-phase6] — 2026-11-27

### Added

- Collision-safe Subdomain Manager (`src/lib/automation/workflows/subdomain-provision.ts`) with duplicate/DNS conflict prevention, Vercel project attachment & reassignment, dynamic target resolution, and safe teardown.
- `/api/subdomains`, `/api/subdomains/[id]` (`PATCH`/`DELETE`), and `/api/subdomains/[id]/verify` API endpoints.
- Full responsive `/subdomains` UI with preset labels (`app`, `portfolio`, `api`, `blog`, `dashboard`), project reassignment dialog, DNS record inspector, and mobile card views.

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
