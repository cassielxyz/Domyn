# AGENTS.md — Domyn Engineering & Agent Governance

**Product:** Domyn — *One Dashboard. Every Domain. Fully Automated.*  
**Phase Gate:** Build strictly phase by phase (Phase 0 → Phase 8). Never skip phases or mark incomplete work as done.

---

## 1. Non-Negotiable Engineering Rules

1. **Zero Client-Side Secrets:** Provider API tokens, OAuth secrets, and encryption keys live exclusively in server-side runtime modules. Never return plaintext credentials in API responses, RSC props, browser storage, or logs.
2. **Server-Side Authorization Everywhere:** Every Route Handler, Server Action, and job execution path must verify authenticated session, workspace membership, and RBAC permission (`owner | admin | operator | viewer`) before reading or mutating any domain/provider resource.
3. **Never Break Live Infrastructure Silently:**
   - Never delete existing DNS records blindly.
   - Preserve email records (`MX`, SPF/DKIM/DMARC `TXT`, `SRV`) and domain-verification `TXT` records during migrations.
   - Never enable Cloudflare proxy (`proxied: true`) on `MX`, `TXT`, `SRV`, `CAA`, `NS`, mail subdomains, or Vercel ACME HTTP-01 challenge records unless verified safe.
   - Never disable DNSSEC without inspecting parent DS records and guiding a safe migration/de-provisioning procedure.
   - Require explicit user approval before modifying registrar nameservers.
   - Never report `completed` until authoritative DNS/SSL verification actually succeeds.
4. **No Live Domain Mutations in Automated Tests:** All unit, integration, contract, and Playwright tests must use mocked provider adapters or isolated sandbox fixtures. Live provider changes require explicit user approval.
5. **No Auth/Anti-Bot Bypass:** Never use browser automation to bypass MFA, CAPTCHA, IP whitelisting, or provider authorization restrictions. Surface official limitations with a secure manual fallback workflow.
6. **Checkpoint Discipline:** After every completed task, update `PROGRESS.md` (and `CHANGELOG.md` at milestones), verify TypeScript, lint, tests, and browser/responsive views where applicable, and commit meaningful milestones without secrets or `.aicb/` state.

---

## 2. Verified Skill Inventory (Phase 0 Audit)

All skills below were inspected and verified readable on disk during Phase 0.

### A. Project-Local Skills (`.agents/skills/`)

| Skill Name | Source Repository | Install Status | Relevant Capabilities | When Activated |
| :--- | :--- | :--- | :--- | :--- |
| `security-guidance` | `OWASP/secure-agent-playbook` (ASVS 5.0 ref data from `eoftedal/owasp-agent-skills-project`) | **Installed & Verified** (`.agents/skills/security-guidance/SKILL.md` + 81 files in `data/asvs/`) | OWASP ASVS v5.0 Level 1–3 controls (`V1`–`V17`), inline security citations, crypto/auth/session/SSRF/secret hygiene | Before designing or editing any auth, RBAC, encryption vault, API route, input validator, or outbound HTTP client |
| `code-review-security` | `OWASP/secure-agent-playbook` | **Installed & Verified** (`.agents/skills/code-review-security/SKILL.md` + `plays/` + `templates/`) | Structured vulnerability code review mapped to OWASP Top 10, ASVS v5.0, CWE, and OpenCRE | Before merging major phases and during Phase 8 security audit |

### B. Globally Installed & Reused Skills (`~/.agents/skills/` and `~/.gemini/config/skills/`)

| Skill Name | Source Repository | Install Status | Relevant Capabilities | When Activated |
| :--- | :--- | :--- | :--- | :--- |
| `ui-ux-pro-max` | `nextlevelbuilder/ui-ux-pro-max-skill` | **Installed & Verified** (`~/.gemini/config/skills/ui-ux-pro-max/SKILL.md`) | Design-system generation (`search.py`), Swiss minimalist layout, accessibility, Next.js/shadcn stack rules | During Phase 0 design system creation and whenever adding new dashboard pages/flows |
| `shadcn` / `shadcn-ui` | `shadcn-ui/ui` / `google-labs-code/stitch-skills` | **Installed & Verified** (`~/.gemini/config/skills/shadcn/SKILL.md`) | shadcn CLI v4 workflows, `FieldGroup`/`Field`, `Sheet`, `Table`, `AlertDialog`, semantic CSS tokens, `cn()` rules | Whenever installing, composing, or styling UI primitives |
| `frontend-design` | `anthropics/skills` | **Installed & Verified** (`~/.gemini/config/skills/frontend-design/SKILL.md`) | Anti-template intentional visual hierarchy, concise active copywriting, restraint | During layout design, empty states, error copy, and UI critique |
| `web-design-guidelines` | `vercel-labs/agent-skills` | **Installed & Verified** (`~/.gemini/config/skills/web-design-guidelines/SKILL.md`) | Web Interface Guidelines audit (`file:line`), WCAG focus/labels/forms/typography (`tabular-nums`, `…`), URL state sync | Before completing every frontend page or component milestone |
| `vercel-react-best-practices` | `vercel-labs/agent-skills` | **Installed & Verified** (`~/.gemini/config/skills/vercel-react-best-practices/SKILL.md`) | Eliminating RSC waterfalls, bundle trimming, Server Actions auth, `after()` background triggers | When writing Next.js App Router pages, Server Actions, and data hooks |
| `vercel-composition-patterns` | `vercel-labs/agent-skills` | **Installed & Verified** (`~/.gemini/config/skills/vercel-composition-patterns/SKILL.md`) | Compound components, avoiding boolean prop sprawl, React 19 patterns | When building reusable domain tables, drawers, and wizard steppers |
| `emil-design-eng` (+ `animate`, `remove-animations`, `animation-performance`) | `emilkowalski/skills` | **Installed & Verified** (`~/.gemini/config/skills/emil-design-eng/SKILL.md`) | Crisp `125-250ms` `ease-out` micro-interactions, `:active` `scale(0.97)`, `prefers-reduced-motion`, zero keyboard-action animation | When implementing dialogs, drawers, toasts, and progress timelines |
| `cloudflare` (+ `workers-best-practices`, `wrangler`) | `cloudflare/skills` | **Installed & Verified** (`~/.agents/skills/cloudflare/SKILL.md`) | Authoritative Cloudflare DNS, Zone, SSL/TLS, and REST API v4 guidance | During Phase 4 (Cloudflare Automation) and Phase 6 (Subdomain DNS) |
| `playwright-cli` / `webapp-testing` | `microsoft/playwright` / `anthropics/skills` | **Installed & Verified** (`~/.agents/skills/playwright-cli/SKILL.md`, `playwright-cli` v0.1.19) | Headless Chromium verification, desktop/tablet/mobile viewport testing, console & network checks | At the end of Phase 1–8 UI milestones for responsive & E2E verification |
| `better-auth-best-practices`, `better-auth-security-best-practices`, `organization-best-practices`, `two-factor-authentication-best-practices` | `better-auth/skills` | **Installed & Verified** (`~/.agents/skills/better-auth-*/SKILL.md`) | Better Auth setup, PostgreSQL Drizzle adapter, secure cookies, CSRF, DB rate limiting, multi-tenant org RBAC, optional TOTP 2FA | During Phase 1 (Auth & Workspaces) and Phase 8 security verification |
| `supabase-postgres-best-practices` | `supabase/agent-skills` | **Installed & Verified** (`~/.agents/skills/supabase-postgres-best-practices/SKILL.md`) | PostgreSQL indexing, query plans, locking (`SKIP LOCKED`), connection pooling, RLS/tenant scoping | During Phase 1 schema/migration design and Phase 7 job worker scaling |
| `brainstorming`, `writing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `using-superpowers` | `obra/superpowers` | **Installed & Verified** (`~/.agents/skills/*/SKILL.md`) | Structured planning, TDD red-green-refactor, root-cause debugging, evidence-based completion gates | Across every phase before editing, debugging, or claiming completion |
| Strix suite (`find-security-vulnerabilities-in-code`, `owasp-top-10-testing`, `api-security-testing`, `web-app-penetration-testing`, `penetration-testing-with-strix`) | `usestrix/strix` | **Skills Installed; Runtime Compatibility Note** | AI-driven white-box & black-box exploit verification mapped to OWASP Top 10:2025 and API Top 10:2023 | **Compatibility note:** Local `strix` CLI and Docker are not installed on this Windows host (`docker` unavailable locally). Use OWASP ASVS + automated security/contract tests locally, and run `strix` in Docker-enabled CI or via authenticated `strix cloud` in Phase 8 if available. |

---

## 3. Coding & Architecture Standards

- **Framework:** Next.js (App Router), TypeScript `strict: true`, Tailwind CSS v4, shadcn/ui.
- **Database:** PostgreSQL schema via Drizzle ORM (`drizzle-orm/pg-core`). Supports external PostgreSQL (`DATABASE_URL`) and zero-config local embedded PostgreSQL (`PGlite`) for offline/Windows development and isolated tests.
- **UI Standards:** Light mode default, crisp monochrome palette with minimal `#2563EB` blue accent, semantic tokens only (never raw color values inside components), `gap-*` instead of `space-y-*`, `FieldGroup`/`Field` for forms, visible `:focus-visible` rings, `tabular-nums` for DNS/dates/IPs, and explicit `prefers-reduced-motion` support.
- **Verification Gate:** Before marking any phase or task complete, run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and (for UI changes) Playwright viewport checks (`375px`, `768px`, `1024px`, `1440px`) with zero console errors.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
