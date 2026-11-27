# Changelog

All notable changes to **Domyn** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.2.0-phase1] — 2026-11-27

### Added

- Next.js 16 App Router + React 19 + strict TypeScript + Tailwind CSS v4 + shadcn/ui foundation with security headers.
- Complete PostgreSQL Drizzle schema (Better Auth + 16 domain/DNS/Cloudflare/Vercel/job/audit tables) and dual `postgres.js` / `PGlite` engine.
- Better Auth authentication (`/login`, `/register`), workspace organization RBAC (`owner`, `admin`, `operator`, `viewer`), and `AES-256-GCM` + `HKDF-SHA256` + AAD credential vault.
- Responsive monochrome `AppShell` (`1440px`, `1024px`, `768px`, `375px`) and Overview Dashboard.
- Phase 1 unit, integration, security, and Playwright responsive E2E suites.

## [0.1.0-phase0] — 2026-11-27

### Added

- Phase 0 initialization, environment audit, and project-local OWASP ASVS v5.0 skills (`.agents/skills/security-guidance`, `.agents/skills/code-review-security`).
- Architecture, design system, security, API integration, and phased implementation specifications.
