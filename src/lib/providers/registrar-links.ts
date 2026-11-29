function cleanFqdnInput(fqdn: string): string {
  return fqdn.trim().toLowerCase().replace(/\.$/, "");
}

export interface RegistrarPortalLink {
  slug: string;
  displayName: string;
  url: string;
  buttonLabel: string;
}

const KNOWN_PORTALS: Array<{
  slug: string;
  match: RegExp;
  displayName: string;
  buildUrl: (fqdn: string) => string;
}> = [
  {
    slug: "namecheap",
    match: /namecheap/i,
    displayName: "Namecheap",
    buildUrl: (fqdn) =>
      `https://ap.www.namecheap.com/domains/domaincontrolpanel/${encodeURIComponent(fqdn)}/domain`,
  },
  {
    slug: "godaddy",
    match: /godaddy/i,
    displayName: "GoDaddy",
    buildUrl: (fqdn) =>
      `https://dcc.godaddy.com/control/portfolio/${encodeURIComponent(fqdn)}/settings?tab=dns`,
  },
  {
    slug: "namecom",
    match: /name\.?com|rightside/i,
    displayName: "Name.com",
    buildUrl: (fqdn) =>
      `https://www.name.com/account/domain/details/${encodeURIComponent(fqdn)}#nameservers`,
  },
  {
    slug: "cloudflare",
    match: /cloudflare/i,
    displayName: "Cloudflare Registrar",
    buildUrl: () => "https://dash.cloudflare.com/",
  },
  {
    slug: "porkbun",
    match: /porkbun/i,
    displayName: "Porkbun",
    buildUrl: () => "https://porkbun.com/account/domains",
  },
  {
    slug: "hostinger",
    match: /hostinger/i,
    displayName: "Hostinger",
    buildUrl: () => "https://hpanel.hostinger.com/domains",
  },
  {
    slug: "spaceship",
    match: /spaceship/i,
    displayName: "Spaceship",
    buildUrl: () => "https://www.spaceship.com/application/domain-list-application/",
  },
  {
    slug: "dynadot",
    match: /dynadot/i,
    displayName: "Dynadot",
    buildUrl: () => "https://www.dynadot.com/account/domain/name/list.html",
  },
];

export const REGISTRAR_PORTAL_CHOICES: ReadonlyArray<{
  slug: string;
  displayName: string;
}> = KNOWN_PORTALS.map(({ slug, displayName }) => ({ slug, displayName }));

export function normalizeRegistrarSlug(rawNameOrSlug: string | null | undefined): {
  slug: string;
  displayName: string;
} | null {
  if (!rawNameOrSlug) return null;
  const trimmed = rawNameOrSlug.trim();
  if (!trimmed || trimmed === "external_unconnected") return null;
  for (const entry of KNOWN_PORTALS) {
    if (entry.slug === trimmed.toLowerCase() || entry.match.test(trimmed)) {
      return { slug: entry.slug, displayName: entry.displayName };
    }
  }
  return { slug: "external", displayName: trimmed };
}

export function getRegistrarNameserverDeepLink(
  registrarHint: string | null | undefined,
  fqdn: string,
): RegistrarPortalLink | null {
  const cleanFqdn = cleanFqdnInput(fqdn);
  const normalized = normalizeRegistrarSlug(registrarHint);
  if (!normalized) return null;

  const entry = KNOWN_PORTALS.find((p) => p.slug === normalized.slug);
  if (!entry) return null;

  return {
    slug: entry.slug,
    displayName: entry.displayName,
    url: entry.buildUrl(cleanFqdn),
    buttonLabel: `Open ${entry.displayName} Nameservers for ${cleanFqdn}`,
  };
}

function getRdapCandidateUrls(fqdn: string): string[] {
  const clean = cleanFqdnInput(fqdn);
  const encoded = encodeURIComponent(clean);
  const urls = [`https://rdap.org/domain/${encoded}`];
  if (clean.endsWith(".shop")) {
    urls.push(`https://rdap.gmoregistry.net/rdap/domain/${encoded}`);
  }
  return urls;
}

export async function detectRegistrarViaRdap(fqdn: string): Promise<{
  slug: string;
  displayName: string;
} | null> {
  if (process.env.DOMYN_PROVIDER_MODE !== "live") {
    return null;
  }

  for (const url of getRdapCandidateUrls(fqdn)) {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/rdap+json, application/json" },
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) continue;

      const data = (await res.json()) as {
        entities?: Array<{
          roles?: string[];
          vcardArray?: [string, Array<[string, Record<string, unknown>, string, unknown]>];
        }>;
      };

      const registrarEntity = data.entities?.find((e) =>
        Array.isArray(e.roles) && e.roles.includes("registrar"),
      );
      const vcardRows = registrarEntity?.vcardArray?.[1];
      const fnRow = Array.isArray(vcardRows)
        ? vcardRows.find((row) => Array.isArray(row) && row[0] === "fn")
        : undefined;
      const fnValue = typeof fnRow?.[3] === "string" ? fnRow[3] : null;
      const parsed = normalizeRegistrarSlug(fnValue);
      if (parsed) return parsed;
    } catch {
      // Non-fatal: fall through cleanly if RDAP times out or is unavailable
    }
  }

  return null;
}
