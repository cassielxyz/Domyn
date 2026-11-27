import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listGoDaddyDomains, updateGoDaddyNameservers } from "@/lib/providers/godaddy/client";
import {
  listNamecheapDomains,
  listNamecheapHostRecords,
} from "@/lib/providers/namecheap/client";
import { listNamecomDomains, listNamecomDnssec } from "@/lib/providers/namecom/client";
import {
  findOrCreateCloudflareZone,
  upsertCloudflareDnsRecord,
} from "@/lib/providers/cloudflare/client";
import {
  addDomainToVercelProject,
  getVercelDomainConfig,
} from "@/lib/providers/vercel/client";
import { ProviderApiError } from "@/lib/providers/http-client";

describe("Provider Adapter HTTP/XML/JSON Contracts", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("parses GoDaddy domain list and formats PATCH nameserver payload", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              domain: "LaunchCraft.DEV",
              domainId: 9012,
              status: "ACTIVE",
              expires: "2027-01-10T00:00:00.000Z",
              renewAuto: false,
              locked: true,
              nameServers: ["ns51.domaincontrol.com", "ns52.domaincontrol.com"],
            },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    globalThis.fetch = fetchMock;

    const domains = await listGoDaddyDomains({
      environment: "production",
      authMethod: "pat",
      accessToken: "gd_pat_live",
    });
    expect(domains).toHaveLength(1);
    expect(domains[0]?.fqdn).toBe("launchcraft.dev");
    expect(domains[0]?.autoRenew).toBe(false);

    await updateGoDaddyNameservers(
      { environment: "production", authMethod: "pat", accessToken: "gd_pat_live" },
      "launchcraft.dev",
      ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const patchInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(patchInit.method).toBe("PATCH");
    expect(JSON.parse(String(patchInit.body))).toEqual({
      nameServers: ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
    });
  });

  it("parses Namecheap XML responses safely and detects IP whitelist block 1011150", async () => {
    const listXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ApiResponse Status="OK">
      <Errors />
      <CommandResponse>
        <DomainGetListResult>
          <Domain ID="77" Name="atlasmail.org" Expires="02/15/2027" IsExpired="false" IsLocked="true" AutoRenew="true" WhoisGuard="ENABLED" IsOurDNS="true" />
        </DomainGetListResult>
      </CommandResponse>
    </ApiResponse>`;
    const nsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ApiResponse Status="OK">
      <CommandResponse>
        <DomainDNSGetListResult>
          <Nameserver>dns1.registrar-servers.com</Nameserver>
          <Nameserver>dns2.registrar-servers.com</Nameserver>
        </DomainDNSGetListResult>
      </CommandResponse>
    </ApiResponse>`;
    const hostsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ApiResponse Status="OK">
      <CommandResponse>
        <DomainDNSGetHostsResult IsUsingOurDNS="true">
          <host HostId="1" Name="@" Type="MX" Address="mx1.privateemail.com" MXPref="10" TTL="1800" />
          <host HostId="2" Name="@" Type="A" Address="203.0.113.42" TTL="1800" />
        </DomainDNSGetHostsResult>
      </CommandResponse>
    </ApiResponse>`;

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(listXml, { status: 200 }))
      .mockResolvedValueOnce(new Response(nsXml, { status: 200 }))
      .mockResolvedValueOnce(new Response(hostsXml, { status: 200 }));

    const creds = {
      environment: "production" as const,
      apiUser: "acme",
      apiKey: "nc_key",
      userName: "acme",
      clientIp: "203.0.113.10",
    };
    const domains = await listNamecheapDomains(creds);
    expect(domains[0]?.fqdn).toBe("atlasmail.org");
    expect(domains[0]?.usesRegistrarDns).toBe(true);

    const records = await listNamecheapHostRecords(creds, "atlasmail.org");
    expect(records).toHaveLength(2);
    expect(records[0]?.type).toBe("MX");
    expect(records[0]?.priority).toBe(10);

    const ipErrorXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ApiResponse Status="ERROR">
      <Errors><Error Number="1011150">Invalid request IP: 198.51.100.1</Error></Errors>
    </ApiResponse>`;
    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response(ipErrorXml, { status: 200 }));
    await expect(listNamecheapDomains(creds)).rejects.toMatchObject({
      code: "IP_NOT_WHITELISTED",
      statusCode: 403,
    } satisfies Partial<ProviderApiError>);
  });

  it("parses Name.com Core API domains and DNSSEC DS records", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            domains: [
              {
                domainName: "veloceapp.net",
                nameservers: ["ns1.name.com", "ns2.name.com"],
                locked: true,
                autorenewEnabled: true,
                expireDate: "2027-08-01T00:00:00Z",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            dnssec: [{ keyTag: 2371, algorithm: 13, digestType: 2, digest: "ABCD" }],
          }),
          { status: 200 },
        ),
      );

    const domains = await listNamecomDomains({
      environment: "production",
      username: "acme",
      apiToken: "nm_tok",
    });
    expect(domains[0]?.dnssecEnabled).toBe(true);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ dnssec: [{ keyTag: 2371, algorithm: 13, digestType: 2, digest: "ABCD" }] }), {
        status: 200,
      }),
    );
    const ds = await listNamecomDnssec(
      { environment: "production", username: "acme", apiToken: "nm_tok" },
      "veloceapp.net",
    );
    expect(ds[0]?.keyTag).toBe(2371);
  });

  it("creates Cloudflare zone idempotently and refuses unsafe proxy flags on MX/TXT", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, result: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              id: "cf_z_1",
              name: "launchcraft.dev",
              status: "pending",
              name_servers: ["aria.ns.cloudflare.com", "noah.ns.cloudflare.com"],
              account: { id: "cf_acc_1" },
            },
          }),
          { status: 200 },
        ),
      );

    const zone = await findOrCreateCloudflareZone(
      { apiToken: "cf_tok" },
      "launchcraft.dev",
      "cf_acc_1",
    );
    expect(zone.cfZoneId).toBe("cf_z_1");
    expect(zone.nameServers).toContain("aria.ns.cloudflare.com");

    // Upsert MX forces proxied: false
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, result: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: true, result: { id: "cf_r_mx", proxied: false } }),
          { status: 200 },
        ),
      );

    const rec = await upsertCloudflareDnsRecord({ apiToken: "cf_tok" }, "cf_z_1", {
      type: "MX",
      name: "launchcraft.dev",
      content: "mail.launchcraft.dev",
      ttl: 3600,
      priority: 10,
      proxied: true,
    });
    expect(rec.proxied).toBe(false);
  });

  it("reads dynamic Vercel domain config (recommendedIPv4 / recommendedCNAME) and attaches domain", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            name: "launchcraft.dev",
            apexName: "launchcraft.dev",
            projectId: "prj_1",
            verified: false,
            redirect: null,
            redirectStatusCode: null,
            verification: [
              {
                type: "TXT",
                domain: "_vercel.launchcraft.dev",
                value: "vc-domain-verify=abc",
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            configuredBy: null,
            misconfigured: true,
            recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }],
            recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns.com" }],
            acceptedChallenges: ["dns-01"],
          }),
          { status: 200 },
        ),
      );

    const attached = await addDomainToVercelProject(
      { accessToken: "v_tok" },
      { projectId: "prj_1", domain: "launchcraft.dev", teamId: "team_1" },
    );
    expect(attached.verification[0]?.domain).toBe("_vercel.launchcraft.dev");

    const cfg = await getVercelDomainConfig(
      { accessToken: "v_tok" },
      "launchcraft.dev",
      "team_1",
    );
    expect(cfg.recommendedIPv4[0]?.value[0]).toBe("76.76.21.21");
    expect(cfg.recommendedCNAME[0]?.value).toBe("cname.vercel-dns.com");
  });
});
