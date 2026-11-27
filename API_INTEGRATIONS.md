# API_INTEGRATIONS.md — Official Provider Integrations & Limitations

All provider integrations run **exclusively on the server** inside `src/lib/providers/<provider>/`. Browser code never communicates directly with provider APIs and never receives raw credentials. Outbound `fetch` calls enforce hardcoded official base URLs (SSRF prevention) and wrap retries, rate limits, timeouts, and structured redaction through a shared HTTP client (`src/lib/providers/http-client.ts`).

---

## 1. Provider Capability & Limitation Matrix

| Capability | GoDaddy | Namecheap | Name.com | Cloudflare | Vercel |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Auth Method** | PAT (`Bearer`) or legacy `sso-key` | `ApiUser` + `ApiKey` + `UserName` + whitelisted `ClientIp` | HTTP Basic Auth (`username:token`) | Scoped API Token (`Bearer`) | Personal/Team Token or OAuth (`Bearer`) |
| **List Domains** | `GET /v1/domains` | `namecheap.domains.getList` (XML) | `GET /core/v1/domains` (or `/v4/domains`) | `GET /client/v4/zones` | `GET /v9/projects` + project domains |
| **Domain Detail & NS** | `GET /v1/domains/{domain}` | `getInfo` + `domains.dns.getList` | `GET /core/v1/domains/{domain}` | `GET /client/v4/zones/{id}` | `GET /v6/domains/{domain}/config` |
| **Update Nameservers** | `PATCH /v1/domains/{domain}` (`nameServers`) | `namecheap.domains.dns.setCustom` | `POST /core/v1/domains/{domain}:setNameservers` | N/A (assigned by CF zone) | N/A (optional Vercel DNS) |
| **Read DNS Records** | `GET /v1/domains/{domain}/records` | `namecheap.domains.dns.getHosts` (only if `IsUsingOurDNS=true`) | `GET /core/v1/domains/{domain}/records` | `GET /client/v4/zones/{id}/dns_records` | N/A (recommended targets returned) |
| **DNSSEC Management** | **Limited / UI-primary** (DS on external NS via UI/account flows) | **Not supported in API** (manual control panel only) | `GET/POST/DELETE /v4/domains/{domain}/dnssec` | `GET/PATCH/DELETE /zones/{id}/dnssec` | N/A |
| **Account Eligibility / Quotas** | 1+ domain for DNS/domain mgmt; 50+ for bulk availability API | **20+ domains**, **\$50 balance**, or **\$50 spend in 2 yrs** + **static IPv4 allowlist (max 20 IPs)** | Token generated in account settings (prod vs `-test` dev token) | Scoped token (`Zone:Read`, `Zone:Edit`, `DNS:Edit`, `Zone Settings:Edit`, `SSL:Edit`) | `teamId` query parameter required for team-owned projects |
| **Rate Limits** | **60 req / min** per credential | Unspecified strict burst throttle; XML errors on abuse | **20 req / sec**, **3,000 req / hr** | **1,200 req / 5 min** per user/token | Standard Vercel REST rate limits (`X-RateLimit-*` + `Retry-After`) |

---

## 2. Detailed Provider Specifications

### 2.1 GoDaddy (`https://api.godaddy.com` / OTE `https://api.ote-godaddy.com`)

- **Authentication:**
  - Preferred: `Authorization: Bearer <PERSONAL_ACCESS_TOKEN>` (OAuth/PAT scopes: `domains.domain:read`, `domains.domain:update`, `domains.dns:read`, `domains.dns:update`).
  - Legacy fallback: `Authorization: sso-key <API_KEY>:<API_SECRET>` (GoDaddy is deprecating `sso-key` on newer endpoints; Domyn supports labeling auth mode as `pat` or `sso_key`).
- **Endpoints Used:**
  - `GET /v1/domains?statuses=ACTIVE,PENDING_TRANSFER&limit=100&marker=...` — Returns `domain`, `domainId`, `status`, `expires`, `renewAuto`, `locked`, `privacy`, `nameServers`.
  - `GET /v1/domains/{domain}` — Authoritative detail + current `nameServers`.
  - `GET /v1/domains/{domain}/records` — Existing zone records when using GoDaddy nameservers.
  - `PATCH /v1/domains/{domain}` — Body `{ "nameServers": ["ns1.cloudflare.com", "ns2.cloudflare.com"] }`.
- **Known Limitations & Manual Fallback:**
  1. Accounts with **0 domains** or restricted reseller accounts cannot use production APIs; bulk domain availability endpoints require **50+ domains** (not used by Domyn's core flow).
  2. `sso-key` credentials are being phased out in favor of Personal Access Tokens; if GoDaddy returns `403` / `UNABLE_TO_AUTHENTICATE` on a `sso-key` or missing scope, Domyn marks the connection `needs_reauth` with step-by-step PAT regeneration instructions.
  3. **DNSSEC Limitation:** GoDaddy does not provide a uniform public `v1` DS-record removal endpoint across all account tiers. Before modifying nameservers, Domyn inspects live DNS (`DS` query) and warns if DNSSEC is active, transitioning to `requires_manual_action` with instructions to disable DNSSEC in GoDaddy Portfolio DNS settings before nameserver cutover.

---

### 2.2 Namecheap (`https://api.namecheap.com/xml.response` / Sandbox `https://api.sandbox.namecheap.com/xml.response`)

- **Authentication & IP Allowlisting:**
  - Query/POST form parameters: `ApiUser`, `ApiKey`, `UserName`, `ClientIp`, `Command`.
  - **Hard Platform Limitation:** Namecheap enforces a strict **public IPv4 allowlist (max 20 IPs)** on the account. Requests from un-whitelisted or dynamic serverless egress IPs fail with Error `1011150` / `1017105`.
  - **Domyn Mitigation:**
    - Connection wizard explicitly displays Domyn's outbound egress IPv4 address (configured via `DOMYN_EGRESS_IPV4` or probed safely on server startup) so the user can whitelist it in Namecheap *Profile → Tools → Namecheap API Access*.
    - If deployed in dynamic serverless without a static NAT gateway, Domyn surfaces a clear API limitation banner and switches NS/DNS actions cleanly to `requires_manual_action` with copyable instructions.
  - **Production Eligibility Gate:** Account requires **20+ domains**, **\$50 account balance**, or **\$50 spent in the last 2 years** (or support exception). Sandbox mode (`api.sandbox.namecheap.com`) is supported for non-prod testing.
- **Commands Used:**
  - `namecheap.domains.getList` (`ListType=ALL`, `Page`, `PageSize=100`) → parses `<Domain Name=... Expires=... IsExpired=... IsLocked=... AutoRenew=... IsOurDNS=... />`.
  - `namecheap.domains.getInfo` (`DomainName`) → detailed status + `<DnsDetails ProviderType=...><Nameserver>...</Nameserver></DnsDetails>`.
  - `namecheap.domains.dns.getList` (`SLD`, `TLD`) → current authoritative nameservers.
  - `namecheap.domains.dns.getHosts` (`SLD`, `TLD`) → only valid when `IsUsingOurDNS="true"`.
  - `namecheap.domains.dns.setCustom` (`SLD`, `TLD`, `Nameservers=ns1,ns2`) → sets custom nameservers (used during Cloudflare migration after explicit approval).
- **Critical Overwrite & DNSSEC Warnings:**
  - **NEVER call `namecheap.domains.dns.setHosts` without first calling `getHosts` and merging ALL records**, because `setHosts` completely wipes and replaces the entire zone! Domyn primarily uses Cloudflare for DNS once protected, and if registrar-level DNS editing is ever invoked, it enforces a read-merge-write transaction with pre-mutation snapshot.
  - **DNSSEC Not Supported via API:** Namecheap exposes NO public API command to view, add, or remove DS records. Domyn checks public authoritative DNS for `DS` records; if present, Domyn pauses in `requires_manual_action` and provides exact instructions to disable DNSSEC in Namecheap Dashboard → *Domain List → Manage → Advanced DNS* before switching nameservers.
  - **XML Parsing Security (ASVS V1.5 / V12.1):** Use a non-executing strict XML parser (`fast-xml-parser` with entity expansion disabled — no external entity/XXE resolution).

---

### 2.3 Name.com (`https://api.name.com` / Sandbox `https://api.dev.name.com`)

- **Authentication:**
  - HTTP Basic Auth: `Authorization: Basic base64("<username>:<apiToken>")`.
  - `Content-Type: application/json` is mandatory on `POST`/`PUT` requests (omitting it yields `403 Forbidden`).
  - Sandbox accounts append `-test` to username with dev API token.
- **Endpoints Used (Core API `/core/v1` with `/v4` compatibility fallback):**
  - `GET /core/v1/domains?perPage=1000&page=1` — Domain list (`domainName`, `nameservers`, `locked`, `autorenewEnabled`, `expireDate`).
  - `GET /core/v1/domains/{domainName}` — Domain metadata & nameservers.
  - `POST /core/v1/domains/{domainName}:setNameservers` — Body `{ "nameservers": ["ns1.cloudflare.com", "ns2.cloudflare.com"] }`.
  - `GET /core/v1/domains/{domainName}/records` — Paginated DNS record listing (`id`, `host`, `fqdn`, `type`, `answer`, `ttl`, `priority`).
  - `GET /core/v1/domains/{domainName}/dnssec` and `DELETE /core/v1/domains/{domainName}/dnssec/{keyTag}` — Name.com **does** support API-driven DNSSEC DS inspection and safe deletion during controlled Cloudflare migration (only after explicit user confirmation and DS migration planning).
- **Rate Limits:** 20 req/s, 3,000 req/hr; honor HTTP `429` + `Retry-After`.

---

### 2.4 Cloudflare (`https://api.cloudflare.com/client/v4`)

- **Authentication & Least-Privilege Scopes:**
  - Preferred: **Scoped API Token** (`Authorization: Bearer <API_TOKEN>`), validated on connect via `GET /client/v4/user/tokens/verify` and `GET /client/v4/accounts`.
  - Required Token Permissions:
    - `Account:Account Settings:Read`
    - `Zone:Zone:Read`, `Zone:Zone:Edit` (for zone creation)
    - `Zone:DNS:Read`, `Zone:DNS:Edit`
    - `Zone:Zone Settings:Read`, `Zone:Zone Settings:Edit` (SSL mode, Min TLS, Always Use HTTPS)
    - `Zone:SSL and Certificates:Read` (Universal SSL pack verification)
  - Never request `Global API Key` unless user explicitly falls back to legacy mode (discouraged in UI; token permissions are inspected and shown in Connection Details).
- **Endpoints Used:**
  - `GET /client/v4/zones?name={domain}` & `GET /client/v4/zones?per_page=50&page={n}` — Check if zone already exists & discover all zones in account.
  - `POST /client/v4/zones` — Body `{ "name": domain, "account": { "id": accountId }, "type": "full" }` → returns `id`, `status` (`pending` | `active`), `name_servers` (assigned CF NS pair).
  - `POST /client/v4/zones/{zone_id}/dns_records/scan/trigger` + `GET /client/v4/zones/{zone_id}/dns_records/scan/review` (replaces deprecated `POST /dns_records/scan`), PLUS explicit import from the registrar's authoritative DNS API / public DNS lookup so no critical `MX`, `TXT`, `SPF`, `DKIM`, `DMARC`, `CAA`, `SRV`, `A`, `AAAA`, or `CNAME` record is missed.
  - `GET /client/v4/zones/{zone_id}/dns_records?per_page=100&page={n}` — Idempotent diffing before create/update.
  - `POST /client/v4/zones/{zone_id}/dns_records` & `PUT /client/v4/zones/{zone_id}/dns_records/{record_id}` — Explicit proxy safety rules enforced by Domyn before sending:
    - **NEVER proxy (`proxied: false` forced):** `MX`, `TXT`, `NS`, `SRV`, `CAA`, `PTR`, `SOA`, `_vercel.*`, `_acme-challenge.*`, `mail.*`, `smtp.*`, `imap.*`, `pop.*`, `autoconfig.*`, `autodiscover.*`, or CNAMEs used solely for email/DKIM verification.
    - **Vercel DNS + Cloudflare Proxy Rule:** When setting up Vercel domains on Cloudflare, respect Vercel's verification needs (`_vercel` TXT always `proxied: false`; during initial SSL provisioning/verification, keep Vercel target `A`/`CNAME` `proxied: false` or follow verified Vercel Cloudflare guidance so ACME/DCV checks never fail).
  - `GET /client/v4/zones/{zone_id}/dnssec` — Check Cloudflare DNSSEC status before/after cutover.
  - `PATCH /client/v4/zones/{zone_id}/settings/ssl` (`{"value": "full"}` or `"strict"` only after verifying origin TLS!), `min_tls_version` (`"1.2"`), `always_use_https` (`"on"`).
  - `GET /client/v4/zones/{zone_id}/ssl/certificate_packs` & `GET /client/v4/zones/{zone_id}/ssl/verification` — Verify Universal SSL edge certificate is `active`.
- **Rate Limits:** 1,200 requests / 5 minutes cumulative across token/account; adaptive queue throttling at 80% budget + exponential backoff on `429`.

---

### 2.5 Vercel (`https://api.vercel.com`)

- **Authentication:**
  - Supports **Vercel Access Token** (`Authorization: Bearer <TOKEN>`) and **Sign in with Vercel / Vercel OAuth 2.0** (when configured via `VERCEL_CLIENT_ID` / `VERCEL_CLIENT_SECRET`).
  - All team-scoped endpoints attach `?teamId={teamId}` when a team (rather than personal scope) owns the project.
- **Endpoints Used:**
  - `GET /v2/user` — Account verification (`id`, `username`, `email`).
  - `GET /v2/teams` — List accessible teams (`id`, `slug`, `name`).
  - `GET /v9/projects?limit=100` (with `teamId`) — List projects (`id`, `name`, `framework`, `latestDeployments`).
  - `GET /v9/projects/{idOrName}/domains` — List existing project domains.
  - `POST /v10/projects/{idOrName}/domains` — Attach domain `{ "name": domain, "redirect": ..., "redirectStatusCode": ... }`.
  - `GET /v9/projects/{idOrName}/domains/{domain}` — Check `verified` flag and `verification` challenges (e.g., `TXT` `_vercel` challenge if domain was on another Vercel account).
  - `POST /v9/projects/{idOrName}/domains/{domain}/verify` — Trigger ownership verification once TXT record is created.
  - `GET /v6/domains/{domain}/config` — **Critical dynamic configuration source**:
    - Never hardcode `76.76.21.21` or `cname.vercel-dns.com`! Always inspect `recommendedIPv4` (pick `rank === 1`), `recommendedCNAME` (pick `rank === 1`), `configuredBy`, `misconfigured`, and `acceptedChallenges`.
    - For apex domains (`example.com`), use `recommendedIPv4` (`A` record) — or Cloudflare CNAME flattening ONLY if `recommendedCNAME` is explicitly returned and appropriate; for subdomains (`www`, `app`, `api`), use `recommendedCNAME` (`CNAME` record).
  - `DELETE /v9/projects/{idOrName}/domains/{domain}` — Remove mapping when user explicitly deletes/detaches a domain or subdomain mapping (with confirmation dialog).

---

## 3. Unified Normalization & Deduplication Model

A single domain (e.g., `example.com`) may appear simultaneously in GoDaddy (registrar), Cloudflare (DNS zone), and Vercel (project domain).

- **Canonical Key:** Lowercased, trimmed, ASCII punycode-normalized (`node:url` `domainToASCII`) apex domain (`example.com`) per `workspace_id`.
- **Merge Precedence:**
  1. **Registrar Ownership** comes from GoDaddy / Namecheap / Name.com (sets `registrar_provider`, `registrar_connection_id`, `expires_at`, `auto_renew`, `locked`, `registrar_nameservers`).
  2. **Cloudflare Zone** links to the same canonical `domains` row via `cloudflare_zones.domain_id` (sets `cloudflare_status`, `cloudflare_zone_id`, assigned CF nameservers, SSL/TLS mode).
  3. **Vercel Mappings** link via `domain_project_mappings` (for apex/www) and `subdomains` (for subdomains like `api.example.com`).
  4. **Unregistered / External Registrar Fallback:** If a domain exists in Cloudflare or Vercel but its registrar is NOT connected (or is another registrar like Porkbun/Route53), Domyn still creates ONE `domains` record with `registrar_provider = 'external_unconnected'` and surfaces manual nameserver instructions cleanly.
