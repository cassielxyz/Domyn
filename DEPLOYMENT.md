# Deployment & Production Operations Guide — Domyn

This guide explains how to deploy **Domyn** safely in production across stateless web compute, PostgreSQL, background workers, and automated security scanning.

---

## 1. Environment Variables & Secrets

Generate distinct 256-bit cryptographically random secrets for every environment:

```bash
openssl rand -base64 32  # BETTER_AUTH_SECRET
openssl rand -base64 32  # DOMYN_MASTER_KEY
openssl rand -base64 32  # CRON_SECRET
```

Required production configuration:

| Variable | Purpose | Notes |
| :--- | :--- | :--- |
| `NODE_ENV` | `"production"` | Enables HSTS, `upgrade-insecure-requests`, strict Better Auth rate limiting, and secure cookies. |
| `DATABASE_URL` | PostgreSQL 15+ connection string | Use SSL (`?sslmode=require`) for managed Postgres (Neon, Supabase, RDS, Cloud SQL). |
| `DOMYN_DB_MODE` | `"postgres"` | Disables local embedded PGlite mode. |
| `DOMYN_PROVIDER_MODE` | `"live"` | Switches adapters from mock store to live provider APIs. |
| `BETTER_AUTH_URL` | Canonical HTTPS URL (e.g. `https://domyn.example.com`) | Used for CSRF Origin checks, OAuth callbacks, and `__Secure-` cookies. |
| `BETTER_AUTH_SECRET` | Session signing secret | Minimum 32 bytes; rotate safely. |
| `DOMYN_MASTER_KEY` | Vault master key | Envelope encrypts provider credentials via `HKDF-SHA256` + `AES-256-GCM` + workspace/connection AAD. Never store in git or logs. |
| `CRON_SECRET` | Bearer secret for `POST /api/internal/jobs/tick` | Checked via `crypto.timingSafeEqual`. |
| `DOMYN_EGRESS_IPV4` | Static outbound NAT IPv4 (optional) | Required for Namecheap API IP allowlist display (`Profile -> Tools -> API Access`). |

---

## 2. Database & Migration Bootstrap

Domyn applies PostgreSQL DDL idempotently on cold startup and provides Drizzle migration tooling:

```bash
pnpm install --frozen-lockfile
pnpm db:push
```

Ensure PostgreSQL runs behind private networking / TLS with automated backups before storing live provider connections.

---

## 3. Running Web & Background Workers

1. **Build & Start Next.js Control Plane:**
   ```bash
   pnpm build
   pnpm start
   ```
2. **Continuous Automation Worker (Recommended):**
   Run the dedicated PostgreSQL `FOR UPDATE SKIP LOCKED` job worker for DNS/nameserver propagation checks and drift monitoring:
   ```bash
   pnpm worker:jobs
   ```
3. **Serverless Cron Alternative:**
   Trigger `POST /api/internal/jobs/tick?drift=1` every 60 seconds with header:
   ```text
   Authorization: Bearer <CRON_SECRET>
   ```

---

## 4. Provider Minimum-Scope Checklist

- **Cloudflare:** Scoped API Token with `Account Settings:Read`, `Zone:Read`, `Zone:Edit`, `DNS:Read`, `DNS:Edit`, `Zone Settings:Edit`, `SSL and Certificates:Read`. Avoid Global API Keys.
- **Vercel:** Team-scoped token / OAuth app with Projects, Domains, and Teams access.
- **GoDaddy:** Personal Access Token (`domains.domain:read/update`, `domains.dns:read/update`).
- **Namecheap:** Whitelist your server's static outbound IPv4 (`DOMYN_EGRESS_IPV4`) in Namecheap API Access. Remember Namecheap does not expose a DNSSEC API.
- **Name.com:** Core v1 token; disable DNSSEC or approve Domyn's API removal step before migrating zones to Cloudflare.

---

## 5. Continuous Security Scanning with Strix (CI & Cloud)

Domyn includes local OWASP ASVS v5.0 unit/security verification (`tests/security/asvs-security.test.ts`). Because the local Windows development environment does not have Docker installed, run full AI white-box and DAST penetration verification with **Strix** in Docker-enabled CI/CD or Strix Cloud:

### Option A — GitHub Actions (`usestrix/strix-action`)

Add a workflow job on pull requests targeting `main`:

```yaml
- name: Run Strix Security Scan
  uses: usestrix/strix@main
  with:
    target: .
    scan-mode: standard
    fail-on-severity: high
```

### Option B — Strix Cloud CLI

```bash
strix cloud scan --target https://staging.domyn.example.com --fail-on high
```
