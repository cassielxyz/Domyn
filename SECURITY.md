# SECURITY.md — Security Architecture, Threat Model & OWASP ASVS v5.0 Controls

Domyn controls domain registration nameservers, authoritative DNS zones, TLS settings, and production deployment routing. Compromise of Domyn equals takeover of customer domain infrastructure. Security is therefore engineered at **OWASP ASVS v5.0 Level 2** baseline, escalating to **Level 3** controls for credential storage, cryptographic isolation, and cross-tenant authorization.

---

## 1. Trust Boundaries & Threat Model (STRIDE)

| Boundary | Assets at Risk | Primary Threats | Mitigations |
| :--- | :--- | :--- | :--- |
| **B1: Browser ↔ Next.js App** | User sessions, workspace state, destructive approvals | XSS, CSRF, session hijacking, clickjacking, UI redressing | Strict CSP (`object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`), `HttpOnly`/`Secure`/`SameSite=Lax` cookies (`__Host-`/`__Secure-`), Better Auth origin & Fetch-Metadata CSRF checks, React auto-escaping (no `dangerouslySetInnerHTML`) |
| **B2: API / Server Actions ↔ PostgreSQL** | Multi-tenant domain inventory, job queue, audit trail | SQL injection, IDOR/BOLA, mass assignment (BOPLA), horizontal/vertical privilege escalation | Drizzle parameterized queries only; centralized `requireWorkspaceRole()` guard on every route/action; Zod strict allowlist schemas; tenant-scoped `WHERE workspace_id = ?` on every DB query |
| **B3: Server Services ↔ Encrypted Vault** | Registrar API keys/secrets, Cloudflare tokens, Vercel OAuth tokens | DB dump exposure, key reuse, plaintext secret leakage in logs/errors | Envelope encryption (`AES-256-GCM`), per-credential HKDF-derived key with `AAD = workspaceId:connectionId:provider`, zero secret fields returned to client DTOs, automatic log redactor |
| **B4: Automation Engine ↔ Provider APIs** | Live DNS zones, registrar nameservers, Vercel routing | SSRF, DNS takeover, blind record deletion, MX/email outage, DNSSEC breakage | Hardcoded HTTPS provider origin allowlist (no dynamic URLs), DNS validation (RFC 1035/1123), pre-mutation snapshots, explicit human approval gate before NS cutover, DNSSEC lock check |
| **B5: Unauthenticated / Public Endpoints** | Login, signup, password reset, webhooks/cron tick | Brute force, credential stuffing, account enumeration, job tick replay | DB-backed per-IP & per-account rate limiting, timing-parity generic auth errors, `CRON_SECRET` timing-safe bearer verification |

---

## 2. OWASP ASVS v5.0 Control Mapping

| ASVS v5.0 Requirement | Level | Domyn Control Implementation |
| :--- | :---: | :--- |
| **V1.2 / V12.1** Injection & Input Validation | L2 | Strict Zod schemas on all API & Server Action inputs; domain FQDN validator using `node:url` `domainToASCII` + RFC 1123 regex (`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$`); DNS record type/target validators; parameterized Drizzle queries |
| **V1.5** Safe Deserialization | L2 | Strict JSON parsing; Namecheap XML parsed with `fast-xml-parser` (`processEntities: false`, external DTD/XXE disabled) |
| **V2.3** Business Logic Integrity | L2 | State-machine transitions enforced server-side (`awaiting_approval` cannot jump to `configuring` without an authenticated approval record + `operator`/`admin`/`owner` role) |
| **V2.4** Anti-Automation | L2 | Better Auth DB-backed rate limiter (`/api/auth/sign-in/email`: 5/min; `/api/auth/sign-up/email`: 3/min) + per-workspace mutation rate limiter on provider/DNS/job endpoints |
| **V3.3** Cookie Setup | L2 | `HttpOnly`, `Secure` (production), `SameSite=Lax`, `__Secure-` / `__Host-` prefix, <4096 bytes |
| **V3.4** Browser Security Headers | L2 | `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy` with `frame-ancestors 'none'; object-src 'none'; base-uri 'none'`, `Permissions-Policy` |
| **V3.5** Origin Separation & CSRF | L2 | Better Auth Origin + `Sec-Fetch-Site` verification; mutation endpoints reject `GET`/`HEAD` and validate Origin against `trustedOrigins` |
| **V6.2 / V6.3** Authentication & Passwords | L2 | Password min length 12 chars (ASVS 6.2.1 recommends 15; min 12 enforced), breached-password check, scrypt/Argon2id memory-hard hashing, generic error responses (account-enumeration parity), optional TOTP MFA (`twoFactor` plugin) |
| **V7.2 / V7.3 / V7.4** Session Lifecycle | L2 | CSPRNG session tokens, idle + 7-day absolute expiry, immediate DB session invalidation on logout & password change |
| **V8.2 / V8.4** Authorization & Multi-Tenancy | L2/L3 | Centralized RBAC (`owner`, `admin`, `operator`, `viewer`); every entity (`provider_connections`, `domains`, `automation_jobs`, `audit_events`) bound to `workspace_id` and verified server-side per request |
| **V11.3 / V11.4 / V11.5** Stored Cryptography | L2/L3 | `AES-256-GCM` authenticated encryption (`V11.3.2`), CSPRNG 96-bit nonces (`crypto.randomBytes(12)` — never reused, `V11.3.4`), HKDF-SHA256 per-credential key derivation (`V11.4`), key versioning (`key_version`) supporting zero-downtime key rotation |
| **V13.2** Outbound Service Communication | L2 | Hardcoded provider host allowlist (`api.godaddy.com`, `api.ote-godaddy.com`, `api.namecheap.com`, `api.sandbox.namecheap.com`, `api.name.com`, `api.dev.name.com`, `api.cloudflare.com`, `api.vercel.com`); explicit connect/response timeouts (15s); TLS certificate validation always enabled (`rejectUnauthorized: true`) |
| **V13.3** Secret Management | L2 | `DOMYN_MASTER_KEY` (32-byte base64) and `BETTER_AUTH_SECRET` loaded exclusively from server env/secret manager; never committed; masked previews (`cf_live_••••9a2f`) only in UI |
| **V16.2 / V16.3 / V16.4 / V16.5** Audit Logging & Errors | L2 | Immutable `audit_events` table recording `actor_user_id`, `workspace_id`, `action`, `resource_type`, `resource_id`, `outcome`, `ip_hash`/`ip_address`, `correlation_id`, `metadata` (scrubbed); generic sanitized error messages returned to HTTP clients |

---

## 3. Credential Encryption Specification

```
DOMYN_MASTER_KEY (256-bit secret in env / KMS)
   │
   ▼ HKDF-SHA256(ikm = masterKey, salt = connectionSalt (16B CSPRNG), info = "domyn:cred:v1:" + workspaceId)
Per-Connection Derived 256-bit Key
   │
   ▼ AES-256-GCM(key, iv = 12B CSPRNG, plaintext = JSON(credentials), aad = workspaceId + ":" + connectionId + ":" + provider)
Stored in `encrypted_credentials`:
   { key_version: 1, iv, auth_tag, salt, ciphertext }
```

- **Why AAD Binding?** Even if an attacker could manipulate foreign keys in a compromised database row, decrypting a credential under a different `workspaceId`, `connectionId`, or `provider` immediately fails GCM authentication (`BAD_DECRYPT`).
- **Rotation:** Incrementing `DOMYN_CURRENT_KEY_VERSION` + adding `DOMYN_MASTER_KEY_V2` allows re-encrypting stored rows online via a server CLI/job without invalidating user provider connections.
- **Secret Redaction Guard:** `src/lib/security/redact.ts` strips `Authorization`, `ApiKey`, `sso-key`, `Bearer ...`, `Basic ...`, and known credential JSON keys from all application logs, `operation_logs`, and error reports before persistence.

---

## 4. Workspace RBAC Permissions Matrix

| Action | `viewer` | `operator` | `admin` | `owner` |
| :--- | :---: | :---: | :---: | :---: |
| View domains, DNS, jobs, audit log | Yes | Yes | Yes | Yes |
| Run read-only sync / DNS & SSL verification | Yes | Yes | Yes | Yes |
| Connect / rotate / disconnect providers | No | No | Yes | Yes |
| Start Cloudflare Protect / Vercel Attach / Subdomain jobs | No | Yes | Yes | Yes |
| Approve registrar nameserver mutation | No | Yes | Yes | Yes |
| Edit / delete DNS records or subdomains | No | Yes | Yes | Yes |
| Manage workspace members & roles | No | No | Yes | Yes |
| Delete workspace / transfer ownership | No | No | No | Yes |

---

## 5. DNS & Infrastructure Safety Controls

1. **Email Preservation Guard:** Before Cloudflare cutover, Domyn snapshots all existing `MX`, `TXT` (`v=spf1`, `_dmarc`, `*._domainkey`), `SRV`, and `CAA` records and ensures they are present in Cloudflare before prompting nameserver approval.
2. **Proxy Safety Classifier:**
   - `A` / `AAAA` / `CNAME` web records → eligible for Cloudflare proxy (`proxied: true` optional, disabled during initial Vercel DCV verification if required).
   - `MX`, `TXT`, `SRV`, `CAA`, `NS`, `_vercel`, `_acme-challenge`, `mail`, `smtp`, `imap`, `pop`, `autodiscover` → **hard-blocked from `proxied: true`** at validation layer.
3. **DNSSEC Safety Gate:** Before changing registrar nameservers to Cloudflare, Domyn checks authoritative `DS` records. If DNSSEC is active at the old host, Domyn **blocks automated NS replacement** until either DNSSEC is safely disabled/migrated via supported API (Name.com) or the user completes documented manual DS removal and confirms verification.
4. **Destructive Confirmation:** Removing a Vercel mapping, deleting a subdomain/DNS record, disconnecting a provider, or replacing nameservers requires an explicit `AlertDialog` confirmation showing exact blast radius and target hostnames.

---

## 6. Security Verification Strategy

- **Static & Unit Security Tests:** Verify encryption AAD binding, redactor scrubbing, SSRF URL validator rejecting `http://`, RFC1918/169.254.169.254 metadata IPs, DNS input validator rejecting CRLF/wildcards where disallowed, and RBAC matrix denial (`403`) across tenants.
- **Dependency Auditing:** `pnpm audit --prod` in CI and before Phase 8 sign-off.
- **Strix Compatibility Note:** The `usestrix/strix` skills are installed globally, while local `strix` CLI and Docker are absent on this Windows development host. Phase 8 runs comprehensive OWASP ASVS + API security + Playwright automated test verification locally and provides ready-to-run Strix OSS/CI (`docker`) and Strix Cloud instructions for CI/staging pentesting.
