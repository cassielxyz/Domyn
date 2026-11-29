import { Resolver } from "node:dns/promises";
import tls from "node:tls";
import { isMockProviderMode } from "@/lib/providers/registry";
import { getMockWorkspaceState } from "@/lib/providers/mock/store";
import { normalizeDomainFqdn } from "@/lib/security/validators";

export interface NameserverVerificationResult {
  matched: boolean;
  observedNameservers: string[];
  expectedNameservers: string[];
  source: "mock_authoritative" | "dns_resolver";
}

export interface DnsRecordVerificationResult {
  verified: boolean;
  observedValues: string[];
  expectedValue: string;
}

export interface TlsVerificationResult {
  active: boolean;
  issuer: string | null;
  validTo: string | null;
  error: string | null;
}

function getLiveDnsResolver(): Resolver {
  const resolver = new Resolver({ timeout: 5000, tries: 2 });
  // Query reliable public recursive resolvers to avoid stale local OS DNS caches
  resolver.setServers(["1.1.1.1", "8.8.8.8"]);
  return resolver;
}

async function queryDohNameservers(
  fqdn: string,
  expectedNameservers: string[],
): Promise<string[]> {
  const urls = [
    `https://dns.google/resolve?name=${encodeURIComponent(fqdn)}&type=NS`,
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(fqdn)}&type=NS`,
  ];

  const settled = await Promise.allSettled(
    urls.map(async (url) => {
      const res = await fetch(url, {
        headers: { Accept: "application/dns-json" },
        cache: "no-store",
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return [] as string[];
      const parsed = (await res.json()) as {
        Answer?: Array<{ type?: number; data?: string }>;
        Authority?: Array<{ type?: number; data?: string }>;
      };
      const allRecords = [
        ...(parsed.Answer ?? []),
        ...(parsed.Authority ?? []),
      ];
      return Array.from(
        new Set(
          allRecords
            .filter((a) => a.type === 2 && typeof a.data === "string")
            .map((a) => a.data!.trim().toLowerCase().replace(/\.+$/, ""))
            .filter(Boolean),
        ),
      );
    }),
  );

  const candidates = settled
    .filter((r): r is PromiseFulfilledResult<string[]> => r.status === "fulfilled")
    .map((r) => r.value)
    .filter((list) => list.length > 0);

  const exactMatch = candidates.find(
    (list) =>
      expectedNameservers.length > 0 &&
      expectedNameservers.every((exp) => list.includes(exp)),
  );
  return exactMatch ?? candidates[0] ?? [];
}

export async function verifyAuthoritativeNameservers(
  workspaceId: string,
  domain: string,
  expectedNameservers: string[],
): Promise<NameserverVerificationResult> {
  const fqdn = normalizeDomainFqdn(domain);
  const expected = expectedNameservers.map((ns) => ns.trim().toLowerCase()).filter(Boolean);

  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    const reg =
      state.godaddyDomains.find((d) => d.fqdn === fqdn) ??
      state.namecheapDomains.find((d) => d.fqdn === fqdn) ??
      state.namecomDomains.find((d) => d.fqdn === fqdn);
    const cfZone = state.cloudflareZones.get(fqdn);

    const observed =
      reg?.nameservers.map((n) => n.toLowerCase()) ??
      (cfZone?.status === "active"
        ? cfZone.nameServers.map((n) => n.toLowerCase())
        : cfZone?.originalNameServers.map((n) => n.toLowerCase()) ?? []);

    const matched =
      expected.length > 0 && expected.every((exp) => observed.includes(exp));

    return {
      matched,
      observedNameservers: observed,
      expectedNameservers: expected,
      source: "mock_authoritative",
    };
  }

  try {
    const resolver = getLiveDnsResolver();
    const [udpRes, dohObserved] = await Promise.allSettled([
      resolver.resolveNs(fqdn),
      queryDohNameservers(fqdn, expected),
    ]);

    const udpObserved =
      udpRes.status === "fulfilled"
        ? udpRes.value.map((ns) => ns.trim().toLowerCase().replace(/\.+$/, ""))
        : [];
    const dohList = dohObserved.status === "fulfilled" ? dohObserved.value : [];

    const udpMatched =
      expected.length > 0 && expected.every((exp) => udpObserved.includes(exp));
    const dohMatched =
      expected.length > 0 && expected.every((exp) => dohList.includes(exp));

    const observed = dohMatched
      ? dohList
      : udpMatched
        ? udpObserved
        : dohList.length > 0
          ? dohList
          : udpObserved;

    return {
      matched: udpMatched || dohMatched,
      observedNameservers: observed,
      expectedNameservers: expected,
      source: "dns_resolver",
    };
  } catch {
    const dohList = await queryDohNameservers(fqdn, expected);
    const matched =
      expected.length > 0 && expected.every((exp) => dohList.includes(exp));
    return {
      matched,
      observedNameservers: dohList,
      expectedNameservers: expected,
      source: "dns_resolver",
    };
  }
}

export async function verifyDnsRecordResolution(
  workspaceId: string,
  hostname: string,
  expected: {
    type: "A" | "AAAA" | "CNAME" | "TXT" | "MX";
    content: string;
  },
): Promise<DnsRecordVerificationResult> {
  const host = normalizeDomainFqdn(hostname);
  const target = expected.content.trim().toLowerCase().replace(/\.+$/, "");

  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    for (const [apex, zone] of state.cloudflareZones.entries()) {
      if (host === apex || host.endsWith(`.${apex}`)) {
        const recs = state.cloudflareRecords.get(zone.cfZoneId) ?? [];
        const matching = recs
          .filter((r) => r.type === expected.type && r.name.toLowerCase() === host)
          .map((r) => r.content.trim().toLowerCase().replace(/\.+$/, ""));
        return {
          verified: matching.includes(target),
          observedValues: matching,
          expectedValue: target,
        };
      }
    }
    const fallbackRecs = state.registrarRecords.get(host) ?? [];
    const matching = fallbackRecs
      .filter((r) => r.type === expected.type && r.name.toLowerCase() === host)
      .map((r) => r.content.trim().toLowerCase().replace(/\.+$/, ""));
    return {
      verified: matching.includes(target),
      observedValues: matching,
      expectedValue: target,
    };
  }

  try {
    const resolver = getLiveDnsResolver();
    let observedValues: string[] = [];
    switch (expected.type) {
      case "A":
        observedValues = await resolver.resolve4(host);
        break;
      case "AAAA":
        observedValues = await resolver.resolve6(host);
        break;
      case "CNAME":
        observedValues = (await resolver.resolveCname(host)).map((v) =>
          v.toLowerCase().replace(/\.+$/, ""),
        );
        break;
      case "TXT":
        observedValues = (await resolver.resolveTxt(host)).map((chunks) =>
          chunks.join(""),
        );
        break;
      case "MX":
        observedValues = (await resolver.resolveMx(host)).map((m) =>
          m.exchange.toLowerCase().replace(/\.+$/, ""),
        );
        break;
    }

    const verified = observedValues.some(
      (v) => v.toLowerCase().replace(/\.+$/, "") === target,
    );
    return { verified, observedValues, expectedValue: target };
  } catch {
    return {
      verified: false,
      observedValues: [],
      expectedValue: target,
    };
  }
}

export async function verifyTlsEndpoint(
  workspaceId: string,
  hostname: string,
): Promise<TlsVerificationResult> {
  const host = normalizeDomainFqdn(hostname);

  if (isMockProviderMode()) {
    const state = getMockWorkspaceState(workspaceId);
    for (const [apex, zone] of state.cloudflareZones.entries()) {
      if (host === apex || host.endsWith(`.${apex}`)) {
        const ssl = state.cloudflareSsl.get(zone.cfZoneId);
        if (zone.status === "active" && (!ssl || ssl.edgeCertStatus === "active")) {
          return {
            active: true,
            issuer: "Cloudflare Universal SSL (WE1)",
            validTo: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
            error: null,
          };
        }
      }
    }
    for (const attachments of state.vercelAttachments.values()) {
      const att = attachments.find((a) => a.name === host && a.verified);
      if (att) {
        return {
          active: true,
          issuer: "Let's Encrypt (Vercel Edge)",
          validTo: new Date(Date.now() + 85 * 24 * 60 * 60 * 1000).toISOString(),
          error: null,
        };
      }
    }
    return {
      active: false,
      issuer: null,
      validTo: null,
      error: "TLS edge certificate is pending active DNS resolution.",
    };
  }

  return await new Promise<TlsVerificationResult>((resolve) => {
    const socket = tls.connect(
      {
        host,
        servername: host,
        port: 443,
        rejectUnauthorized: true,
        timeout: 8000,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        const rawIssuer = cert?.issuer?.O ?? cert?.issuer?.CN ?? null;
        const issuer = Array.isArray(rawIssuer) ? (rawIssuer[0] ?? null) : rawIssuer;
        socket.end();
        resolve({
          active: authorized && Boolean(cert?.valid_to),
          issuer,
          validTo: cert?.valid_to ? new Date(cert.valid_to).toISOString() : null,
          error: authorized ? null : String(socket.authorizationError ?? "Untrusted TLS certificate"),
        });
      },
    );

    socket.on("timeout", () => {
      socket.destroy();
      resolve({
        active: false,
        issuer: null,
        validTo: null,
        error: "TLS handshake timed out.",
      });
    });

    socket.on("error", (err) => {
      resolve({
        active: false,
        issuer: null,
        validTo: null,
        error: err.message,
      });
    });
  });
}
