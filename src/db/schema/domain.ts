import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export type WorkspaceRole = "owner" | "admin" | "operator" | "viewer";

export type ProviderType =
  | "godaddy"
  | "namecheap"
  | "namecom"
  | "cloudflare"
  | "vercel";

export type ProviderEnvironment = "production" | "sandbox";
export type ProviderAuthMethod = "pat" | "sso_key" | "api_key" | "basic" | "oauth";
export type ConnectionStatus =
  | "connected"
  | "expiring"
  | "needs_reauth"
  | "error"
  | "disconnected";

export type DomainOverallStatus =
  | "discovered"
  | "action_required"
  | "configuring"
  | "protected"
  | "connected"
  | "degraded";

export type AutomationJobState =
  | "pending"
  | "validating"
  | "awaiting_approval"
  | "configuring"
  | "propagating"
  | "verifying"
  | "completed"
  | "failed"
  | "requires_manual_action"
  | "cancelled";

export type AutomationJobType =
  | "cloudflare_protect"
  | "vercel_attach"
  | "subdomain_provision"
  | "provider_sync"
  | "bulk_protect"
  | "continue_process";

export const providerConnections = pgTable(
  "provider_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    provider: varchar("provider", { length: 32 }).$type<ProviderType>().notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    environment: varchar("environment", { length: 24 })
      .$type<ProviderEnvironment>()
      .default("production")
      .notNull(),
    authMethod: varchar("auth_method", { length: 24 })
      .$type<ProviderAuthMethod>()
      .notNull(),
    externalAccountId: varchar("external_account_id", { length: 160 }),
    externalAccountName: varchar("external_account_name", { length: 160 }),
    status: varchar("status", { length: 32 })
      .$type<ConnectionStatus>()
      .default("connected")
      .notNull(),
    scopesJson: jsonb("scopes_json").$type<string[]>().default([]).notNull(),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastErrorCode: varchar("last_error_code", { length: 64 }),
    lastErrorMessage: text("last_error_message"),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("provider_conn_ws_provider_idx").on(t.workspaceId, t.provider, t.status),
  ],
);

export const encryptedCredentials = pgTable(
  "encrypted_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => providerConnections.id, { onDelete: "cascade" }),
    keyVersion: integer("key_version").default(1).notNull(),
    saltB64: text("salt_b64").notNull(),
    ivB64: text("iv_b64").notNull(),
    authTagB64: text("auth_tag_b64").notNull(),
    ciphertextB64: text("ciphertext_b64").notNull(),
    maskedPreview: varchar("masked_preview", { length: 64 }).notNull(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("encrypted_creds_conn_uq").on(t.connectionId),
    index("encrypted_creds_ws_idx").on(t.workspaceId),
  ],
);

export const domains = pgTable(
  "domains",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    fqdn: varchar("fqdn", { length: 253 }).notNull(),
    unicodeName: varchar("unicode_name", { length: 253 }).notNull(),
    registrarProvider: varchar("registrar_provider", { length: 32 })
      .$type<ProviderType | "external_unconnected">()
      .default("external_unconnected")
      .notNull(),
    registrarConnectionId: uuid("registrar_connection_id").references(
      () => providerConnections.id,
      { onDelete: "set null" },
    ),
    externalDomainId: varchar("external_domain_id", { length: 160 }),
    registrationStatus: varchar("registration_status", { length: 48 })
      .default("active")
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    autoRenew: boolean("auto_renew"),
    transferLocked: boolean("transfer_locked"),
    privacyEnabled: boolean("privacy_enabled"),
    dnssecStatus: varchar("dnssec_status", { length: 32 })
      .$type<"unsigned" | "signed_external" | "signed_cloudflare" | "unknown">()
      .default("unknown")
      .notNull(),
    cloudflareStatus: varchar("cloudflare_status", { length: 32 })
      .$type<"unconfigured" | "pending_ns" | "active" | "error">()
      .default("unconfigured")
      .notNull(),
    dnsStatus: varchar("dns_status", { length: 32 })
      .$type<"unmanaged" | "pending" | "verified" | "error">()
      .default("unmanaged")
      .notNull(),
    sslStatus: varchar("ssl_status", { length: 32 })
      .$type<"none" | "pending" | "active" | "error">()
      .default("none")
      .notNull(),
    overallStatus: varchar("overall_status", { length: 32 })
      .$type<DomainOverallStatus>()
      .default("discovered")
      .notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("domains_ws_fqdn_uq").on(t.workspaceId, t.fqdn),
    index("domains_ws_status_idx").on(t.workspaceId, t.overallStatus),
    index("domains_ws_expires_idx").on(t.workspaceId, t.expiresAt),
  ],
);

export const domainOwnershipLinks = pgTable(
  "domain_ownership_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => providerConnections.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 32 })
      .$type<"registrar" | "dns_host" | "deployment_target">()
      .notNull(),
    externalRef: varchar("external_ref", { length: 160 }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("domain_links_dom_conn_role_uq").on(t.domainId, t.connectionId, t.role),
    index("domain_links_ws_idx").on(t.workspaceId),
  ],
);

export const nameserverConfigurations = pgTable(
  "nameserver_configurations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 32 })
      .$type<"registrar" | "authoritative_dns" | "cloudflare_assigned">()
      .notNull(),
    nameserversJson: jsonb("nameservers_json").$type<string[]>().default([]).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("ns_cfg_dom_source_uq").on(t.domainId, t.source),
    index("ns_cfg_ws_idx").on(t.workspaceId),
  ],
);

export const cloudflareZones = pgTable(
  "cloudflare_zones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => providerConnections.id, {
      onDelete: "set null",
    }),
    cfZoneId: varchar("cf_zone_id", { length: 64 }).notNull(),
    cfAccountId: varchar("cf_account_id", { length: 64 }).notNull(),
    planName: varchar("plan_name", { length: 64 }).default("Free").notNull(),
    zoneStatus: varchar("zone_status", { length: 32 })
      .$type<"initializing" | "pending" | "active" | "moved" | "deleted">()
      .default("pending")
      .notNull(),
    assignedNameserversJson: jsonb("assigned_nameservers_json")
      .$type<string[]>()
      .default([])
      .notNull(),
    originalNameserversJson: jsonb("original_nameservers_json")
      .$type<string[]>()
      .default([])
      .notNull(),
    sslMode: varchar("ssl_mode", { length: 24 })
      .$type<"off" | "flexible" | "full" | "strict">()
      .default("full")
      .notNull(),
    minTlsVersion: varchar("min_tls_version", { length: 16 }).default("1.2").notNull(),
    alwaysUseHttps: boolean("always_use_https").default(true).notNull(),
    edgeCertStatus: varchar("edge_cert_status", { length: 32 }).default("pending").notNull(),
    dnssecEnabled: boolean("dnssec_enabled").default(false).notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("cf_zones_dom_uq").on(t.domainId),
    uniqueIndex("cf_zones_ws_zone_uq").on(t.workspaceId, t.cfZoneId),
  ],
);

export const dnsRecords = pgTable(
  "dns_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    cloudflareZoneId: uuid("cloudflare_zone_id").references(() => cloudflareZones.id, {
      onDelete: "cascade",
    }),
    sourceProvider: varchar("source_provider", { length: 32 })
      .$type<ProviderType | "authoritative">()
      .notNull(),
    externalRecordId: varchar("external_record_id", { length: 128 }),
    recordType: varchar("record_type", { length: 16 }).notNull(),
    name: varchar("name", { length: 253 }).notNull(),
    content: text("content").notNull(),
    ttl: integer("ttl").default(3600).notNull(),
    priority: integer("priority"),
    proxied: boolean("proxied").default(false).notNull(),
    proxyEligible: boolean("proxy_eligible").default(false).notNull(),
    managedByDomyn: boolean("managed_by_domyn").default(false).notNull(),
    isCriticalEmailOrVerify: boolean("is_critical_email_or_verify")
      .default(false)
      .notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("dns_records_dom_type_name_idx").on(t.domainId, t.recordType, t.name),
    index("dns_records_ws_idx").on(t.workspaceId),
  ],
);

export const vercelTeams = pgTable(
  "vercel_teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => providerConnections.id, { onDelete: "cascade" }),
    vercelTeamId: varchar("vercel_team_id", { length: 128 }).notNull(),
    slug: varchar("slug", { length: 128 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("vercel_teams_conn_team_uq").on(t.connectionId, t.vercelTeamId),
    index("vercel_teams_ws_idx").on(t.workspaceId),
  ],
);

export const vercelProjects = pgTable(
  "vercel_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => providerConnections.id, { onDelete: "cascade" }),
    vercelTeamId: uuid("vercel_team_id").references(() => vercelTeams.id, {
      onDelete: "cascade",
    }),
    externalProjectId: varchar("external_project_id", { length: 128 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    framework: varchar("framework", { length: 64 }),
    productionUrl: varchar("production_url", { length: 253 }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("vercel_proj_conn_proj_uq").on(t.connectionId, t.externalProjectId),
    index("vercel_proj_ws_idx").on(t.workspaceId),
  ],
);

export const domainProjectMappings = pgTable(
  "domain_project_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    vercelProjectId: uuid("vercel_project_id")
      .notNull()
      .references(() => vercelProjects.id, { onDelete: "cascade" }),
    attachedHostname: varchar("attached_hostname", { length: 253 }).notNull(),
    redirectToHostname: varchar("redirect_to_hostname", { length: 253 }),
    redirectStatusCode: integer("redirect_status_code"),
    vercelVerified: boolean("vercel_verified").default(false).notNull(),
    verificationChallengesJson: jsonb("verification_challenges_json")
      .$type<Array<{ type: string; domain: string; value: string; reason?: string }>>()
      .default([])
      .notNull(),
    recommendedDnsJson: jsonb("recommended_dns_json")
      .$type<{
        recommendedIPv4?: Array<{ rank: number; value: string[] }>;
        recommendedCNAME?: Array<{ rank: number; value: string }>;
        configuredBy?: string | null;
      }>()
      .default({})
      .notNull(),
    dnsConfigured: boolean("dns_configured").default(false).notNull(),
    misconfigured: boolean("misconfigured").default(true).notNull(),
    sslStatus: varchar("ssl_status", { length: 24 })
      .$type<"pending" | "active" | "error">()
      .default("pending")
      .notNull(),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("dom_proj_map_ws_host_uq").on(t.workspaceId, t.attachedHostname),
    index("dom_proj_map_dom_idx").on(t.domainId),
  ],
);

export const subdomains = pgTable(
  "subdomains",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 63 }).notNull(),
    fqdn: varchar("fqdn", { length: 253 }).notNull(),
    vercelProjectId: uuid("vercel_project_id").references(() => vercelProjects.id, {
      onDelete: "set null",
    }),
    dnsRecordId: uuid("dns_record_id").references(() => dnsRecords.id, {
      onDelete: "set null",
    }),
    targetType: varchar("target_type", { length: 16 })
      .$type<"CNAME" | "A" | "AAAA">()
      .default("CNAME")
      .notNull(),
    targetValue: varchar("target_value", { length: 253 }).notNull(),
    proxied: boolean("proxied").default(false).notNull(),
    vercelVerified: boolean("vercel_verified").default(false).notNull(),
    dnsVerified: boolean("dns_verified").default(false).notNull(),
    sslStatus: varchar("ssl_status", { length: 24 })
      .$type<"pending" | "active" | "error">()
      .default("pending")
      .notNull(),
    status: varchar("status", { length: 32 })
      .$type<"configuring" | "verifying" | "active" | "degraded" | "manual_required">()
      .default("configuring")
      .notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("subdomains_ws_fqdn_uq").on(t.workspaceId, t.fqdn),
    index("subdomains_dom_idx").on(t.domainId),
  ],
);

export const automationJobs = pgTable(
  "automation_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    domainId: uuid("domain_id").references(() => domains.id, { onDelete: "set null" }),
    jobType: varchar("job_type", { length: 48 })
      .$type<AutomationJobType>()
      .notNull(),
    state: varchar("state", { length: 32 })
      .$type<AutomationJobState>()
      .default("pending")
      .notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
    currentStep: varchar("current_step", { length: 80 }).default("queued").notNull(),
    totalSteps: integer("total_steps").default(1).notNull(),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().default({}).notNull(),
    proposedPlanJson: jsonb("proposed_plan_json").$type<Record<string, unknown> | null>(),
    rollbackSnapshotJson: jsonb("rollback_snapshot_json").$type<Record<string, unknown> | null>(),
    manualInstructionsJson: jsonb("manual_instructions_json").$type<Record<string, unknown> | null>(),
    approvalRequired: boolean("approval_required").default(false).notNull(),
    approvedByUserId: text("approved_by_user_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(6).notNull(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: varchar("locked_by", { length: 128 }),
    initiatedByUserId: text("initiated_by_user_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    errorCode: varchar("error_code", { length: 64 }),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("jobs_ws_idem_uq").on(t.workspaceId, t.idempotencyKey),
    index("jobs_state_next_run_idx").on(t.state, t.nextRunAt),
    index("jobs_ws_domain_idx").on(t.workspaceId, t.domainId),
  ],
);

export const operationLogs = pgTable(
  "operation_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => automationJobs.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    stepName: varchar("step_name", { length: 120 }).notNull(),
    provider: varchar("provider", { length: 32 }),
    status: varchar("status", { length: 24 })
      .$type<"running" | "succeeded" | "failed" | "waiting" | "skipped">()
      .notNull(),
    message: text("message").notNull(),
    detailsJson: jsonb("details_json").$type<Record<string, unknown>>().default({}).notNull(),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("op_logs_job_idx").on(t.jobId, t.stepIndex),
    index("op_logs_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    actorUserId: text("actor_user_id"),
    action: varchar("action", { length: 96 }).notNull(),
    resourceType: varchar("resource_type", { length: 48 }).notNull(),
    resourceId: varchar("resource_id", { length: 160 }),
    outcome: varchar("outcome", { length: 24 })
      .$type<"success" | "denied" | "failure">()
      .notNull(),
    correlationId: varchar("correlation_id", { length: 96 }),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: varchar("user_agent", { length: 256 }),
    metadataJson: jsonb("metadata_json").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("audit_ws_created_idx").on(t.workspaceId, t.createdAt),
    index("audit_ws_action_idx").on(t.workspaceId, t.action),
  ],
);
