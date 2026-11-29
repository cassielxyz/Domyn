import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  automationJobs,
  cloudflareZones,
  dnsRecords,
  domainOwnershipLinks,
  domainProjectMappings,
  domains,
  providerConnections,
  vercelProjects,
  vercelTeams,
} from "@/db/schema";
import {
  appendOperationLog,
  createOrReuseJob,
  getJobDetail,
  registerJobHandler,
  transitionJobState,
  type AutomationJobDto,
} from "../engine";
import { recordAuditEvent } from "../audit";
import { startCloudflareProtectionJob } from "./cloudflare-protect";
import {
  verifyDnsRecordResolution,
  verifyTlsEndpoint,
} from "@/lib/dns/verifier";
import {
  attachVercelProjectDomain,
  fetchCloudflareRecords,
  fetchVercelDomainDnsConfig,
  fetchVercelProjectDomains,
  fetchVercelProjects,
  fetchVercelTeams,
  inspectVercelAttachment,
  loadDecryptedProviderConnection,
  removeCloudflareRecord,
  upsertCloudflareRecord,
  verifyVercelAttachment,
} from "@/lib/providers/registry";
import { deterministicUuid } from "@/lib/security/ids";
import { isCriticalDnsRecord } from "@/lib/sync/discovery";

export interface WorkspaceVercelProjectItem {
  id: string;
  externalProjectId: string;
  name: string;
  framework: string | null;
  productionUrl: string | null;
  teamId: string | null;
  externalTeamId: string | null;
  teamName: string | null;
  connectionId: string;
}

export async function listWorkspaceVercelProjects(
  workspaceId: string,
  options: { refresh?: boolean } = {},
): Promise<{
  connected: boolean;
  projects: WorkspaceVercelProjectItem[];
}> {
  const db = await getDb();
  const vcConns = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.workspaceId, workspaceId),
        eq(providerConnections.provider, "vercel"),
        inArray(providerConnections.status, ["connected", "expiring"]),
      ),
    );

  if (vcConns.length === 0) {
    return { connected: false, projects: [] };
  }

  let rows = await db
    .select({
      project: vercelProjects,
      teamExternalId: vercelTeams.vercelTeamId,
      teamName: vercelTeams.name,
    })
    .from(vercelProjects)
    .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
    .where(eq(vercelProjects.workspaceId, workspaceId))
    .orderBy(asc(vercelProjects.name));

  if (rows.length === 0 || options.refresh) {
    for (const conn of vcConns) {
      const { credentials } = await loadDecryptedProviderConnection(
        workspaceId,
        conn.id,
      );
      if (credentials.provider !== "vercel") continue;

      const teams = await fetchVercelTeams(workspaceId, credentials);
      const teamRowMap = new Map<string, string>();
      for (const team of teams) {
        const [teamRow] = await db
          .insert(vercelTeams)
          .values({
            id: deterministicUuid("vercel_team", conn.id, team.vercelTeamId),
            workspaceId,
            connectionId: conn.id,
            vercelTeamId: team.vercelTeamId,
            slug: team.slug,
            name: team.name,
          })
          .onConflictDoUpdate({
            target: [vercelTeams.connectionId, vercelTeams.vercelTeamId],
            set: { name: team.name, slug: team.slug, updatedAt: new Date() },
          })
          .returning();
        if (teamRow) teamRowMap.set(team.vercelTeamId, teamRow.id);
      }

      const personalProjects = await fetchVercelProjects(
        workspaceId,
        credentials,
        null,
      );
      const teamProjectsNested = await Promise.all(
        teams.map((t) =>
          fetchVercelProjects(workspaceId, credentials, t.vercelTeamId),
        ),
      );

      for (const proj of [...personalProjects, ...teamProjectsNested.flat()]) {
        const teamDbId = proj.vercelTeamId
          ? (teamRowMap.get(proj.vercelTeamId) ?? null)
          : null;
        await db
          .insert(vercelProjects)
          .values({
            id: deterministicUuid("vercel_project", conn.id, proj.externalProjectId),
            workspaceId,
            connectionId: conn.id,
            vercelTeamId: teamDbId,
            externalProjectId: proj.externalProjectId,
            name: proj.name,
            framework: proj.framework,
            productionUrl: proj.productionUrl,
            lastSyncedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [
              vercelProjects.connectionId,
              vercelProjects.externalProjectId,
            ],
            set: {
              vercelTeamId: teamDbId,
              name: proj.name,
              framework: proj.framework,
              productionUrl: proj.productionUrl,
              lastSyncedAt: new Date(),
              updatedAt: new Date(),
            },
          });
      }
    }

    rows = await db
      .select({
        project: vercelProjects,
        teamExternalId: vercelTeams.vercelTeamId,
        teamName: vercelTeams.name,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(eq(vercelProjects.workspaceId, workspaceId))
      .orderBy(asc(vercelProjects.name));
  }

  return {
    connected: true,
    projects: rows.map((r) => ({
      id: r.project.id,
      externalProjectId: r.project.externalProjectId,
      name: r.project.name,
      framework: r.project.framework,
      productionUrl: r.project.productionUrl,
      teamId: r.project.vercelTeamId,
      externalTeamId: r.teamExternalId,
      teamName: r.teamName,
      connectionId: r.project.connectionId,
    })),
  };
}

export async function resolveWorkspaceVercelProject(
  workspaceId: string,
  vercelProjectId: string,
  fallbackProjectName?: string | null,
): Promise<{
  project: typeof vercelProjects.$inferSelect;
  externalTeamId: string | null;
  teamName: string | null;
}> {
  const db = await getDb();
  const findById = async () => {
    const [row] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
        teamName: vercelTeams.name,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(
        and(
          eq(vercelProjects.id, vercelProjectId),
          eq(vercelProjects.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    return row ?? null;
  };

  let found = await findById();
  if (found) return found;

  // Cold serverless Lambda or stale project ID: refresh live Vercel projects and match cleanly
  await listWorkspaceVercelProjects(workspaceId, { refresh: true }).catch(
    () => undefined,
  );
  found = await findById();
  if (found) return found;

  if (fallbackProjectName) {
    const [byName] = await db
      .select({
        project: vercelProjects,
        externalTeamId: vercelTeams.vercelTeamId,
        teamName: vercelTeams.name,
      })
      .from(vercelProjects)
      .leftJoin(vercelTeams, eq(vercelProjects.vercelTeamId, vercelTeams.id))
      .where(
        and(
          eq(vercelProjects.workspaceId, workspaceId),
          eq(vercelProjects.name, fallbackProjectName),
        ),
      )
      .limit(1);
    if (byName) return byName;
  }

  throw new Error("Selected Vercel project not found.");
}

export async function attachDomainToVercelWorkflow(input: {
  workspaceId: string;
  domainId: string;
  vercelProjectId: string;
  includeWwwRedirect?: boolean;
  apexAsCanonical?: boolean;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<AutomationJobDto> {
  const db = await getDb();
  const [dom] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, input.domainId),
        eq(domains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!dom) throw new Error("Domain not found in workspace.");

  const projRow = await resolveWorkspaceVercelProject(
    input.workspaceId,
    input.vercelProjectId,
  );

  const includeWww = input.includeWwwRedirect !== false;
  const apexCanonical = input.apexAsCanonical !== false;

  const { job } = await createOrReuseJob({
    workspaceId: input.workspaceId,
    domainId: dom.id,
    jobType: "vercel_attach",
    idempotencyKey: `vercel_attach:${dom.id}:${projRow.project.id}:${Date.now()}`,
    totalSteps: 10,
    payload: {
      domainId: dom.id,
      domainFqdn: dom.fqdn,
      vercelProjectId: projRow.project.id,
      externalProjectId: projRow.project.externalProjectId,
      externalTeamId: projRow.externalTeamId,
      connectionId: projRow.project.connectionId,
      includeWwwRedirect: includeWww,
      apexAsCanonical: apexCanonical,
    },
    initiatedByUserId: input.actorUserId,
  });

  await recordAuditEvent({
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    action: "automation.vercel_attach_started",
    resourceType: "domain",
    resourceId: dom.fqdn,
    outcome: "success",
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    metadata: {
      jobId: job.id,
      projectName: projRow.project.name,
      includeWwwRedirect: includeWww,
    },
  });

  await executeVercelAttachJob(job);
  return (await getJobDetail(input.workspaceId, job.id))!;
}

async function executeVercelAttachJob(
  job: typeof automationJobs.$inferSelect,
): Promise<void> {
  const db = await getDb();
  const payload = job.payloadJson as {
    domainId: string;
    domainFqdn: string;
    vercelProjectId: string;
    externalProjectId: string;
    externalTeamId: string | null;
    connectionId: string;
    includeWwwRedirect?: boolean;
    apexAsCanonical?: boolean;
  };

  const [dom] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, payload.domainId),
        eq(domains.workspaceId, job.workspaceId),
      ),
    )
    .limit(1);
  if (!dom) throw new Error("Domain no longer exists.");

  await transitionJobState(job.workspaceId, job.id, {
    state: "configuring",
    currentStep: "attach_vercel_domain",
    startedAt: job.startedAt ?? new Date(),
  });

  const { credentials: vcCreds } = await loadDecryptedProviderConnection(
    job.workspaceId,
    payload.connectionId,
  );
  if (vcCreds.provider !== "vercel") {
    throw new Error("Vercel connection credential mismatch.");
  }

  const [cfZone] = await db
    .select()
    .from(cloudflareZones)
    .where(eq(cloudflareZones.domainId, dom.id))
    .limit(1);

  const [cfConn] = cfZone?.connectionId
    ? await db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, cfZone.connectionId))
        .limit(1)
    : await db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.workspaceId, job.workspaceId),
            eq(providerConnections.provider, "cloudflare"),
            inArray(providerConnections.status, ["connected", "expiring"]),
          ),
        )
        .limit(1);

  const cfLoaded =
    cfConn && cfZone
      ? await loadDecryptedProviderConnection(job.workspaceId, cfConn.id)
      : null;
  const cfCreds =
    cfLoaded?.credentials.provider === "cloudflare" ? cfLoaded.credentials : null;

  const targetHostnames = payload.includeWwwRedirect
    ? [dom.fqdn, `www.${dom.fqdn}`]
    : [dom.fqdn];

  // Step 1: Check existing attachments on Vercel project
  const existingOnProject = await fetchVercelProjectDomains(
    job.workspaceId,
    vcCreds,
    payload.externalProjectId,
    payload.externalTeamId,
  ).catch(() => []);

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 1,
    stepName: "Inspect existing Vercel project attachments",
    provider: "vercel",
    status: "succeeded",
    message: `Checked ${existingOnProject.length} existing domain attachment(s) on target Vercel project.`,
  });

  // Step 2: Attach domain (+ www redirect) via POST /v10/projects/{id}/domains
  const attachments = [];
  for (const host of targetHostnames) {
    const isWww = host === `www.${dom.fqdn}`;
    const redirect =
      payload.includeWwwRedirect && isWww && payload.apexAsCanonical !== false
        ? dom.fqdn
        : payload.includeWwwRedirect &&
            !isWww &&
            payload.apexAsCanonical === false
          ? `www.${dom.fqdn}`
          : null;

    const existing = existingOnProject.find((a) => a.name === host);
    const attached =
      existing ??
      (await attachVercelProjectDomain(job.workspaceId, vcCreds, {
        projectId: payload.externalProjectId,
        domain: host,
        teamId: payload.externalTeamId,
        redirect,
        redirectStatusCode: redirect ? 308 : null,
      }));
    attachments.push(attached);
  }

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 2,
    stepName: "Attach domain to Vercel project",
    provider: "vercel",
    status: "succeeded",
    message: `Attached ${targetHostnames.join(" and ")} to Vercel project.`,
  });

  // Step 3: Resolve any TXT ownership challenges
  for (const att of attachments) {
    if (!att.verified && att.verification.length > 0) {
      const txtChallenge = att.verification.find(
        (v) => v.type.toUpperCase() === "TXT",
      );
      if (txtChallenge) {
        if (!cfCreds || !cfZone) {
          const manual = {
            reason: `Vercel ownership verification TXT challenge required for ${att.name}.`,
            txtRecord: txtChallenge,
            steps: [
              `Add TXT record for host "${txtChallenge.domain}" with value "${txtChallenge.value}" at your DNS provider.`,
              "Click 'Re-verify Propagation' in Domyn once propagated.",
            ],
          };
          await transitionJobState(job.workspaceId, job.id, {
            state: "requires_manual_action",
            currentStep: "vercel_txt_verification_required",
            manualInstructionsJson: manual,
          });
          await appendOperationLog({
            workspaceId: job.workspaceId,
            jobId: job.id,
            stepIndex: 3,
            stepName: "Resolve Vercel TXT verification challenge",
            provider: "vercel",
            status: "waiting",
            message: manual.reason,
          });
          return;
        }

        await upsertCloudflareRecord(job.workspaceId, cfCreds, cfZone.cfZoneId, {
          type: "TXT",
          name: txtChallenge.domain,
          content: txtChallenge.value,
          ttl: 1,
          proxied: false, // NEVER proxy verification TXT
        });

        await db.insert(dnsRecords).values({
          workspaceId: job.workspaceId,
          domainId: dom.id,
          cloudflareZoneId: cfZone.id,
          sourceProvider: "cloudflare",
          recordType: "TXT",
          name: txtChallenge.domain.toLowerCase(),
          content: txtChallenge.value,
          ttl: 1,
          proxied: false,
          proxyEligible: false,
          managedByDomyn: true,
          isCriticalEmailOrVerify: true,
        });

        await verifyVercelAttachment(
          job.workspaceId,
          vcCreds,
          payload.externalProjectId,
          att.name,
          payload.externalTeamId,
        );
      }
    }
  }

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 3,
    stepName: "Verify Vercel domain ownership",
    provider: "vercel",
    status: "succeeded",
    message: "Vercel domain ownership challenge checks complete.",
  });

  // Step 4-6: Query dynamic DNS config from GET /v6/domains/{domain}/config and reconcile Cloudflare safely
  const configs = new Map<
    string,
    Awaited<ReturnType<typeof fetchVercelDomainDnsConfig>>
  >();

  for (const host of targetHostnames) {
    const cfg = await fetchVercelDomainDnsConfig(
      job.workspaceId,
      vcCreds,
      host,
      payload.externalTeamId,
    );
    configs.set(host, cfg);
  }

  const apexCfg = configs.get(dom.fqdn)!;
  const recommendedIp =
    [...apexCfg.recommendedIPv4].sort((a, b) => a.rank - b.rank)[0]?.value[0] ??
    null;
  const wwwCfg = configs.get(`www.${dom.fqdn}`);
  const recommendedCname =
    (wwwCfg
      ? [...wwwCfg.recommendedCNAME].sort((a, b) => a.rank - b.rank)[0]?.value
      : [...apexCfg.recommendedCNAME].sort((a, b) => a.rank - b.rank)[0]?.value) ??
    null;

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 4,
    stepName: "Fetch dynamic Vercel DNS configuration",
    provider: "vercel",
    status: "succeeded",
    message: `Vercel recommended A=${recommendedIp ?? "n/a"}, CNAME=${recommendedCname ?? "n/a"} (never hardcoded).`,
    details: {
      recommendedIp,
      recommendedCname,
    },
  });

  if (cfCreds && cfZone) {
    const existingCf = await fetchCloudflareRecords(
      job.workspaceId,
      cfCreds,
      cfZone.cfZoneId,
    );

    // Reconcile apex A record without deleting MX/TXT/CAA/SRV or unrelated subdomains
    if (recommendedIp) {
      for (const oldRec of existingCf) {
        if (
          !isCriticalDnsRecord(oldRec) &&
          oldRec.name.toLowerCase() === dom.fqdn &&
          (oldRec.type === "A" || oldRec.type === "CNAME") &&
          oldRec.content !== recommendedIp &&
          oldRec.externalRecordId
        ) {
          await removeCloudflareRecord(
            job.workspaceId,
            cfCreds,
            cfZone.cfZoneId,
            oldRec.externalRecordId,
          );
          await db
            .delete(dnsRecords)
            .where(
              and(
                eq(dnsRecords.domainId, dom.id),
                eq(dnsRecords.externalRecordId, oldRec.externalRecordId),
              ),
            );
        }
      }

      const upsertedA = await upsertCloudflareRecord(
        job.workspaceId,
        cfCreds,
        cfZone.cfZoneId,
        {
          type: "A",
          name: dom.fqdn,
          content: recommendedIp,
          ttl: 1,
          // Keep proxied=false so Vercel SSL provisioning & HTTP-01 verify without proxy loops
          proxied: false,
        },
      );

      await db
        .delete(dnsRecords)
        .where(
          and(
            eq(dnsRecords.domainId, dom.id),
            eq(dnsRecords.sourceProvider, "cloudflare"),
            eq(dnsRecords.recordType, "A"),
            eq(dnsRecords.name, dom.fqdn),
          ),
        );
      await db.insert(dnsRecords).values({
        workspaceId: job.workspaceId,
        domainId: dom.id,
        cloudflareZoneId: cfZone.id,
        sourceProvider: "cloudflare",
        externalRecordId: upsertedA.externalRecordId,
        recordType: "A",
        name: dom.fqdn,
        content: recommendedIp,
        ttl: 1,
        proxied: upsertedA.proxied,
        proxyEligible: true,
        managedByDomyn: true,
        isCriticalEmailOrVerify: false,
      });
    }

    // Reconcile www CNAME when requested
    if (payload.includeWwwRedirect && recommendedCname) {
      const wwwHost = `www.${dom.fqdn}`;
      for (const oldRec of existingCf) {
        if (
          !isCriticalDnsRecord(oldRec) &&
          oldRec.name.toLowerCase() === wwwHost &&
          (oldRec.type === "CNAME" || oldRec.type === "A") &&
          oldRec.content.toLowerCase() !== recommendedCname.toLowerCase() &&
          oldRec.externalRecordId
        ) {
          await removeCloudflareRecord(
            job.workspaceId,
            cfCreds,
            cfZone.cfZoneId,
            oldRec.externalRecordId,
          );
          await db
            .delete(dnsRecords)
            .where(
              and(
                eq(dnsRecords.domainId, dom.id),
                eq(dnsRecords.externalRecordId, oldRec.externalRecordId),
              ),
            );
        }
      }

      const upsertedCname = await upsertCloudflareRecord(
        job.workspaceId,
        cfCreds,
        cfZone.cfZoneId,
        {
          type: "CNAME",
          name: wwwHost,
          content: recommendedCname,
          ttl: 1,
          proxied: false,
        },
      );

      await db
        .delete(dnsRecords)
        .where(
          and(
            eq(dnsRecords.domainId, dom.id),
            eq(dnsRecords.sourceProvider, "cloudflare"),
            eq(dnsRecords.recordType, "CNAME"),
            eq(dnsRecords.name, wwwHost),
          ),
        );
      await db.insert(dnsRecords).values({
        workspaceId: job.workspaceId,
        domainId: dom.id,
        cloudflareZoneId: cfZone.id,
        sourceProvider: "cloudflare",
        externalRecordId: upsertedCname.externalRecordId,
        recordType: "CNAME",
        name: wwwHost,
        content: recommendedCname,
        ttl: 1,
        proxied: upsertedCname.proxied,
        proxyEligible: true,
        managedByDomyn: true,
        isCriticalEmailOrVerify: false,
      });
    }

    await appendOperationLog({
      workspaceId: job.workspaceId,
      jobId: job.id,
      stepIndex: 6,
      stepName: "Reconcile Cloudflare DNS records for Vercel",
      provider: "cloudflare",
      status: "succeeded",
      message: `Synchronized Vercel routing records on Cloudflare zone ${cfZone.cfZoneId}; existing MX/TXT records left untouched.`,
    });
  } else {
    // No Cloudflare zone available yet — check if current DNS already matches or pause cleanly
    if (apexCfg.misconfigured) {
      const manual = {
        reason: `Domain ${dom.fqdn} is not active on Cloudflare yet; configure these dynamic Vercel DNS records or run Protect with Cloudflare first.`,
        recommendedIp,
        recommendedCname,
        steps: [
          recommendedIp
            ? `Point apex "${dom.fqdn}" A record to ${recommendedIp}.`
            : `Configure Vercel recommended DNS records for ${dom.fqdn}.`,
          payload.includeWwwRedirect && recommendedCname
            ? `Point "www.${dom.fqdn}" CNAME record to ${recommendedCname}.`
            : "Verify DNS resolution inside Domyn.",
        ],
      };
      await transitionJobState(job.workspaceId, job.id, {
        state: "requires_manual_action",
        currentStep: "vercel_dns_configuration_required",
        manualInstructionsJson: manual,
      });
      await appendOperationLog({
        workspaceId: job.workspaceId,
        jobId: job.id,
        stepIndex: 6,
        stepName: "Apply Vercel DNS configuration",
        provider: "vercel",
        status: "waiting",
        message: manual.reason,
      });
      return;
    }
  }

  // Step 7-9: Verify DNS resolution, Vercel config, and SSL certificate
  if (recommendedIp) {
    await verifyDnsRecordResolution(job.workspaceId, dom.fqdn, {
      type: "A",
      content: recommendedIp,
    });
  }

  let allReady = true;
  for (const host of targetHostnames) {
    const [latestAtt, latestCfg, tlsCheck] = await Promise.all([
      inspectVercelAttachment(
        job.workspaceId,
        vcCreds,
        payload.externalProjectId,
        host,
        payload.externalTeamId,
      ),
      fetchVercelDomainDnsConfig(
        job.workspaceId,
        vcCreds,
        host,
        payload.externalTeamId,
      ),
      verifyTlsEndpoint(job.workspaceId, host),
    ]);

    const dnsOk = !latestCfg.misconfigured;
    const sslOk = tlsCheck.active;
    if (!latestAtt.verified || !dnsOk || !sslOk) {
      allReady = false;
    }

    await db
      .insert(domainProjectMappings)
      .values({
        workspaceId: job.workspaceId,
        domainId: dom.id,
        vercelProjectId: payload.vercelProjectId,
        attachedHostname: host,
        redirectToHostname: latestAtt.redirect ?? null,
        redirectStatusCode: latestAtt.redirectStatusCode ?? null,
        vercelVerified: latestAtt.verified,
        verificationChallengesJson: latestAtt.verification,
        recommendedDnsJson: {
          recommendedIPv4: latestCfg.recommendedIPv4,
          recommendedCNAME: latestCfg.recommendedCNAME,
          configuredBy: latestCfg.configuredBy,
        },
        dnsConfigured: dnsOk,
        misconfigured: latestCfg.misconfigured,
        sslStatus: sslOk ? "active" : "pending",
        lastVerifiedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          domainProjectMappings.workspaceId,
          domainProjectMappings.attachedHostname,
        ],
        set: {
          vercelProjectId: payload.vercelProjectId,
          redirectToHostname: latestAtt.redirect ?? null,
          redirectStatusCode: latestAtt.redirectStatusCode ?? null,
          vercelVerified: latestAtt.verified,
          verificationChallengesJson: latestAtt.verification,
          recommendedDnsJson: {
            recommendedIPv4: latestCfg.recommendedIPv4,
            recommendedCNAME: latestCfg.recommendedCNAME,
            configuredBy: latestCfg.configuredBy,
          },
          dnsConfigured: dnsOk,
          misconfigured: latestCfg.misconfigured,
          sslStatus: sslOk ? "active" : "pending",
          lastVerifiedAt: new Date(),
          updatedAt: new Date(),
        },
      });
  }

  await db
    .insert(domainOwnershipLinks)
    .values({
      workspaceId: job.workspaceId,
      domainId: dom.id,
      connectionId: payload.connectionId,
      role: "deployment_target",
      externalRef: payload.externalProjectId,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        domainOwnershipLinks.domainId,
        domainOwnershipLinks.connectionId,
        domainOwnershipLinks.role,
      ],
      set: {
        externalRef: payload.externalProjectId,
        lastSeenAt: new Date(),
      },
    });

  if (!allReady) {
    await transitionJobState(job.workspaceId, job.id, {
      state: "verifying",
      currentStep: "verify_vercel_ssl_and_dns",
      nextRunAt: new Date(Date.now() + 20_000),
    });
    await appendOperationLog({
      workspaceId: job.workspaceId,
      jobId: job.id,
      stepIndex: 9,
      stepName: "Verify Vercel domain & SSL provisioning",
      provider: "vercel",
      status: "waiting",
      message: "Waiting for Vercel DNS propagation or TLS certificate issuance.",
    });
    return;
  }

  await db
    .update(domains)
    .set({
      dnsStatus: "verified",
      sslStatus: "active",
      overallStatus:
        dom.cloudflareStatus === "active" ? "connected" : "action_required",
      lastSyncedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(domains.id, dom.id));

  await appendOperationLog({
    workspaceId: job.workspaceId,
    jobId: job.id,
    stepIndex: 10,
    stepName: "Verify Vercel deployment routing & SSL",
    provider: "vercel",
    status: "succeeded",
    message: `${targetHostnames.join(" & ")} verified active on Vercel with SSL provisioned.`,
  });

  await transitionJobState(job.workspaceId, job.id, {
    state: "completed",
    currentStep: "completed",
    completedAt: new Date(),
    errorCode: null,
    errorMessage: null,
  });

  await recordAuditEvent({
    workspaceId: job.workspaceId,
    actorUserId: job.initiatedByUserId,
    action: "automation.vercel_attached",
    resourceType: "domain",
    resourceId: dom.fqdn,
    outcome: "success",
    metadata: {
      jobId: job.id,
      hostnames: targetHostnames,
      externalProjectId: payload.externalProjectId,
    },
  });
}

export async function continueDomainProcess(input: {
  workspaceId: string;
  domainId: string;
  vercelProjectId?: string;
  actorUserId: string;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<{
  stage: "cloudflare_protect" | "vercel_attach" | "already_complete";
  job: AutomationJobDto | null;
  message: string;
}> {
  const db = await getDb();
  const [dom] = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.id, input.domainId),
        eq(domains.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!dom) throw new Error("Domain not found in workspace.");

  if (dom.cloudflareStatus !== "active") {
    const job = await startCloudflareProtectionJob({
      workspaceId: input.workspaceId,
      domainId: dom.id,
      actorUserId: input.actorUserId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    return {
      stage: "cloudflare_protect",
      job,
      message: "Initiated Autonomous Cloudflare Protection workflow.",
    };
  }

  const mappings = await db
    .select()
    .from(domainProjectMappings)
    .where(eq(domainProjectMappings.domainId, dom.id))
    .orderBy(desc(domainProjectMappings.updatedAt));

  const projectId =
    input.vercelProjectId ?? mappings[0]?.vercelProjectId ?? undefined;

  if (!projectId) {
    throw new Error(
      "Cloudflare protection is active. Select a Vercel project to attach next.",
    );
  }

  const hasHealthyMapping =
    mappings.length > 0 &&
    mappings.every((m) => m.vercelVerified && !m.misconfigured && m.sslStatus === "active") &&
    !input.vercelProjectId;

  if (hasHealthyMapping) {
    return {
      stage: "already_complete",
      job: null,
      message: `${dom.fqdn} is already Cloudflare-protected and Vercel-connected.`,
    };
  }

  const job = await attachDomainToVercelWorkflow({
    workspaceId: input.workspaceId,
    domainId: dom.id,
    vercelProjectId: projectId,
    includeWwwRedirect: true,
    actorUserId: input.actorUserId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return {
    stage: "vercel_attach",
    job,
    message: "Executed Vercel project attachment and DNS reconciliation.",
  };
}

registerJobHandler("vercel_attach", async (job) => {
  await executeVercelAttachJob(job);
});
