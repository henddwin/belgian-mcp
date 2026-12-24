import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CombellClient, CombellError, configFromEnv, domainValue, safeValue } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-combell", version: "0.1.0" };

export function instructions(allowWrite: boolean): string {
  return (
    "Access to one Combell (Belgian hosting provider) reseller account through the Combell API v2: accounts, domain names, DNS records, " +
    "Linux and Windows hostings, mailboxes and mail zones, MySQL databases and SSL certificates. " +
    (allowWrite
      ? "Write tools are ON: tools whose description starts with 'Writes:' change live DNS, mail or domain settings. Confirm with the user before calling them. "
      : "Read-only: nothing can be changed through this server. ") +
    "Domain names are written without scheme or www (example.be). Sizes are in MB. Dates are ISO 8601. " +
    "Combell limits the number of requests per interval, so prefer one list call over many detail calls. " +
    "Start with combell_list_domains or combell_list_accounts if you are unsure the connection works."
  );
}

// One Combell client per process: keeps the response cache warm across requests.
let shared: CombellClient | null = null;
export function sharedCombellClient(): CombellClient {
  if (!shared) shared = new CombellClient(configFromEnv());
  return shared;
}

export function createServer(combell: CombellClient = sharedCombellClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: instructions(combell.allowWrite) });
  registerTools(server, combell);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
const WRITE_IDEMPOTENT = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

function limitList<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), returned: Math.min(items.length, limit), total: items.length, truncated: items.length > limit };
}

export function daysUntil(iso: string | null | undefined, nowMs: number = Date.now()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.floor((t - nowMs) / 86_400_000);
}

function usagePct(actual: unknown, max: unknown): number | null {
  if (typeof actual !== "number" || typeof max !== "number" || max <= 0) return null;
  return Math.round((actual / max) * 1000) / 10;
}

function lastSegment(location: string | null): string | null {
  if (!location) return null;
  const parts = location.split("?")[0].split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

const DNS_TYPES = ["A", "AAAA", "CAA", "CNAME", "MX", "TXT", "SRV", "ALIAS", "TLSA"] as const;
const ASSET_TYPES = ["domain", "linux_hosting", "mysql", "dns", "mailbox", "windows_hosting"] as const;

const domainName = z.string().min(3).describe("Domain name without scheme or www, e.g. example.be");
const skip = z.number().int().min(0).optional().describe("Number of items to skip (default 0)");
const take = z.number().int().min(1).max(500).optional().describe("Number of items to return (default 100). Combell may return fewer.");
const limit = z.number().int().min(1).max(1000).optional().describe("Max items to return (default 200). Totals always cover all.");
const contains = z.string().optional().describe("Only items whose name contains this text (case-insensitive)");

/** A DNS record is the same object for reading and writing (DnsRecord in Combell's OpenAPI file). */
const dnsFields = {
  recordName: z
    .string()
    .optional()
    .describe("Host part of the record, e.g. www. Empty or @ means the domain itself. Not used for SRV records."),
  content: z
    .string()
    .optional()
    .describe(
      "A: IPv4 address. AAAA: IPv6 address. CNAME and ALIAS: canonical name. MX: mail host name. TXT: free text. " +
        'CAA: "{flag} {tag} {ca}". TLSA: "{usage} {selector} {matching_type} {data}". Not used for SRV records.',
    ),
  ttl: z.number().int().min(60).max(86400).optional().describe("Time to live in seconds, 60 to 86400. Combell's default is 3600."),
  priority: z.number().int().min(0).max(9999).optional().describe("Priority for MX and SRV records; lower is preferred"),
  service: z.string().optional().describe("SRV only: symbolic service name. Cannot be edited afterwards."),
  weight: z.number().int().min(0).optional().describe("SRV only: weight among records with the same priority"),
  target: z.string().optional().describe("SRV only: host name of the machine providing the service. Cannot be edited afterwards."),
  protocol: z.string().optional().describe("SRV only: TCP, UDP, ... Cannot be edited afterwards."),
  port: z.number().int().min(1).max(65535).optional().describe("SRV only: port. Cannot be edited afterwards."),
};

function dnsBody(a: Record<string, any>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (a.recordName !== undefined) body.record_name = a.recordName;
  for (const k of ["content", "ttl", "priority", "service", "weight", "target", "protocol", "port"]) {
    if (a[k] !== undefined) body[k] = a[k];
  }
  return body;
}

// ---------- tools ----------

/** Registers the tools and returns their names. Write tools exist only when the client allows writes. */
export function registerTools(server: McpServer, combell: CombellClient): string[] {
  const names: string[] = [];
  const read = (name: string, cfg: { title: string; description: string; inputSchema: Record<string, z.ZodTypeAny> }, fn: (a: any) => Promise<unknown>) => {
    names.push(name);
    server.registerTool(name, { ...cfg, annotations: READ_ONLY }, async (a: any) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        return fail(e);
      }
    });
  };
  const write = (
    name: string,
    cfg: { title: string; description: string; inputSchema: Record<string, z.ZodTypeAny>; annotations: Record<string, boolean> },
    fn: (a: any) => Promise<unknown>,
  ) => {
    if (!combell.allowWrite) return;
    if (!cfg.description.startsWith("Writes:")) throw new Error(`Write tool ${name} must have a description starting with "Writes:"`);
    names.push(name);
    server.registerTool(name, cfg, async (a: any) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        return fail(e);
      }
    });
  };
  const paged = async (path: string, a: { skip?: number; take?: number }, extra: Record<string, string | undefined> = {}) => {
    const res = await combell.get<any[]>(path, { skip: a.skip ?? 0, take: a.take ?? 100, ...extra });
    const items = Array.isArray(res.data) ? res.data : [];
    return { items, returned: items.length, paging: res.paging };
  };

  // ----- accounts and service packs -----

  read(
    "combell_list_accounts",
    {
      title: "Accounts",
      description:
        "Accounts (hosting packages) of the reseller: id, identifier (usually the domain name) and servicepack_id, with paging totals. " +
        "Use to find an account id, or to see which accounts contain a given asset type.",
      inputSchema: {
        skip,
        take,
        assetType: z.enum(ASSET_TYPES).optional().describe("Only accounts that contain this asset type"),
        identifier: z.string().optional().describe("Only accounts matching this identifier (a domain name)"),
      },
    },
    async (a) => paged("/accounts", a, { asset_type: a.assetType, identifier: a.identifier ? domainValue("identifier", a.identifier) : undefined }),
  );

  read(
    "combell_get_account",
    {
      title: "One account",
      description: "One account with its service pack (id and name) and the addons applied to it. Use to see which package a customer is on.",
      inputSchema: { accountId: z.number().int().positive().describe("Account id from combell_list_accounts") },
    },
    async (a) => (await combell.get(`/accounts/${safeValue("account id", a.accountId)}`)).data,
  );

  read(
    "combell_list_servicepacks",
    {
      title: "Service packs",
      description: "The service packs (package types) the reseller can use, with id and name. Use to translate a servicepack_id into a name.",
      inputSchema: {},
    },
    async () => {
      const res = await combell.get<any[]>("/servicepacks");
      const items = Array.isArray(res.data) ? res.data : [];
      return { items, returned: items.length };
    },
  );

  // ----- domains -----

  read(
    "combell_list_domains",
    {
      title: "Domain names",
      description:
        "All domain names with expiration date, days until expiry and whether they renew automatically, sorted by soonest expiry, with counts. " +
        "Use for 'which domains expire soon' and 'which domains will not renew'.",
      inputSchema: {
        expiringWithinDays: z.number().int().min(0).optional().describe("Only domains that expire within this many days (already expired ones included)"),
        willRenew: z.boolean().optional().describe("true: only domains that will renew. false: only domains that will not renew."),
        contains,
        limit,
      },
    },
    async (a) => {
      const raw = await combell.getAll<any>("/domains");
      const all = raw
        .map((d) => ({
          domain_name: d.domain_name ?? null,
          expiration_date: d.expiration_date ?? null,
          days_until_expiry: daysUntil(d.expiration_date),
          will_renew: typeof d.will_renew === "boolean" ? d.will_renew : null,
        }))
        .sort((x, y) => (x.days_until_expiry ?? Infinity) - (y.days_until_expiry ?? Infinity));
      let items = all;
      if (a.contains) items = items.filter((d) => String(d.domain_name ?? "").toLowerCase().includes(a.contains.toLowerCase()));
      if (a.willRenew !== undefined) items = items.filter((d) => d.will_renew === a.willRenew);
      if (a.expiringWithinDays !== undefined) {
        items = items.filter((d) => d.days_until_expiry !== null && d.days_until_expiry <= a.expiringWithinDays);
      }
      const within = (n: number) => all.filter((d) => d.days_until_expiry !== null && d.days_until_expiry <= n).length;
      return {
        summary: {
          domains: all.length,
          expiringWithin30Days: within(30),
          expiringWithin90Days: within(90),
          notRenewing: all.filter((d) => d.will_renew === false).length,
          renewStateUnknown: all.filter((d) => d.will_renew === null).length,
        },
        ...limitList(items, a.limit ?? 200),
        note: "will_renew null means Combell could not determine the renewal state at the moment.",
      };
    },
  );

  read(
    "combell_get_domain",
    {
      title: "One domain name",
      description:
        "One domain name: expiration date, renewal state, whether renewal can be toggled, name servers and the registrant (name, address, company, enterprise number). " +
        "Use to check who owns a domain and where its DNS is hosted.",
      inputSchema: { domainName },
    },
    async (a) => {
      const d = (await combell.get(`/domains/${domainValue("domain name", a.domainName)}`)).data ?? {};
      return { ...d, days_until_expiry: daysUntil(d.expiration_date) };
    },
  );

  // ----- DNS -----

  read(
    "combell_list_dns_records",
    {
      title: "DNS records",
      description:
        "All DNS records of a domain hosted on Combell's name servers: id, type, record_name, content, ttl and, where they apply, priority and the SRV fields. " +
        "Use to check where a site or its mail points, or to find a record id before a change. Filters are applied after reading the whole zone.",
      inputSchema: {
        domainName,
        type: z.enum(DNS_TYPES).optional().describe("Only records of this type"),
        recordName: z.string().optional().describe("Only records with exactly this record_name (use @ or an empty string for the domain itself). SRV records have no record_name and never match."),
        contains: z.string().optional().describe("Only records whose content, target or record_name contains this text"),
        limit,
      },
    },
    async (a) => {
      const all = await combell.getAll<any>(`/dns/${domainValue("domain name", a.domainName)}/records`);
      let items = all;
      if (a.type) items = items.filter((r) => String(r.type ?? "").toUpperCase() === a.type);
      if (a.recordName !== undefined) {
        const norm = (s: unknown) => {
          const v = String(s ?? "").trim().toLowerCase();
          return v === "@" ? "" : v;
        };
        // record_name does not apply to SRV records, so they never match a name filter.
        items = items.filter((r) => String(r.type ?? "").toUpperCase() !== "SRV" && norm(r.record_name) === norm(a.recordName));
      }
      if (a.contains) {
        const q = a.contains.toLowerCase();
        items = items.filter((r) => [r.content, r.target, r.record_name].some((f) => typeof f === "string" && f.toLowerCase().includes(q)));
      }
      const byType: Record<string, number> = {};
      for (const r of all) byType[String(r.type ?? "?")] = (byType[String(r.type ?? "?")] ?? 0) + 1;
      return { domain_name: a.domainName.toLowerCase(), recordsInZone: all.length, byType, ...limitList(items, a.limit ?? 200) };
    },
  );

  // ----- hostings -----

  read(
    "combell_list_linux_hostings",
    {
      title: "Linux hostings",
      description: "Linux hosting accounts: domain_name and servicepack_id, with paging totals. Use to see which sites run on Linux hosting.",
      inputSchema: { skip, take },
    },
    async (a) => paged("/linuxhostings", a),
  );

  read(
    "combell_get_linux_hosting",
    {
      title: "One Linux hosting",
      description:
        "One Linux hosting: disk space used and allowed (MB), IP address, PHP version, FTP and SSH user names, the sites with their host headers, SSL, HTTPS redirect and HTTP/2 state, " +
        "and the linked MySQL database names. Optionally also the scheduled tasks (cron). Use to diagnose a site or check disk usage.",
      inputSchema: {
        domainName,
        includeScheduledTasks: z.boolean().optional().describe("Also return the scheduled tasks (one extra API call)"),
      },
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const h = (await combell.get(`/linuxhostings/${d}`)).data ?? {};
      const out: Record<string, unknown> = { ...h, usage_pct: usagePct(h.actual_size, h.max_size) };
      if (a.includeScheduledTasks) out.scheduled_tasks = (await combell.get(`/linuxhostings/${d}/scheduledtasks`)).data ?? [];
      return out;
    },
  );

  read(
    "combell_list_windows_hostings",
    {
      title: "Windows hostings",
      description: "Windows hosting accounts: domain_name and servicepack_id, with paging totals. Use to see which sites run on Windows hosting.",
      inputSchema: { skip, take },
    },
    async (a) => paged("/windowshostings", a),
  );

  read(
    "combell_get_windows_hosting",
    {
      title: "One Windows hosting",
      description:
        "One Windows hosting: disk space used and allowed (MB), IP address, FTP user name, application pool (runtime, pipeline mode, installed .NET Core runtimes), " +
        "the sites with their bindings, and the linked MSSQL database names. Use to diagnose a .NET site or check disk usage.",
      inputSchema: { domainName },
    },
    async (a) => {
      const h = (await combell.get(`/windowshostings/${domainValue("domain name", a.domainName)}`)).data ?? {};
      return { ...h, usage_pct: usagePct(h.actual_size, h.max_size) };
    },
  );

  // ----- mail -----

  read(
    "combell_list_mailboxes",
    {
      title: "Mailboxes of a domain",
      description:
        "The mailboxes of one domain with used and maximum size in MB and the fill percentage, fullest first. " +
        "Use for 'which mailboxes are almost full'. Combell only lists mailboxes per domain.",
      inputSchema: { domainName, limit },
    },
    async (a) => {
      const res = await combell.get<any[]>("/mailboxes", { domain_name: domainValue("domain name", a.domainName) });
      const all = (Array.isArray(res.data) ? res.data : [])
        .map((m) => ({ ...m, usage_pct: usagePct(m.actual_size, m.max_size) }))
        .sort((x, y) => (y.usage_pct ?? -1) - (x.usage_pct ?? -1));
      return {
        summary: {
          mailboxes: all.length,
          totalUsedMb: all.reduce((s, m) => s + (typeof m.actual_size === "number" ? m.actual_size : 0), 0),
          over90Pct: all.filter((m) => (m.usage_pct ?? 0) >= 90).length,
        },
        ...limitList(all, a.limit ?? 200),
      };
    },
  );

  read(
    "combell_get_mailbox",
    {
      title: "One mailbox",
      description:
        "One mailbox: login, used and maximum size in MB, the auto-reply (enabled, subject, message) and the auto-forward (enabled, addresses, copy to self). " +
        "Use to check an out-of-office message or where mail is forwarded.",
      inputSchema: { mailboxName: z.string().min(3).describe("The mailbox e-mail address, e.g. info@example.be") },
    },
    async (a) => {
      const m = (await combell.get(`/mailboxes/${domainValue("mailbox name", a.mailboxName)}`)).data ?? {};
      return { ...m, usage_pct: usagePct(m.actual_size, m.max_size) };
    },
  );

  read(
    "combell_get_mail_zone",
    {
      title: "Mail zone of a domain",
      description:
        "The mail zone of a domain: whether it is enabled, the aliases with their destinations, the catch-all addresses, the anti-spam type, " +
        "extra SMTP domains, and the mail accounts with their mailbox size (account_id is needed to create a mailbox). Use to see how mail for a domain is routed.",
      inputSchema: { domainName },
    },
    async (a) => (await combell.get(`/mailzones/${domainValue("domain name", a.domainName)}`)).data,
  );

  // ----- MySQL -----

  read(
    "combell_list_mysql_databases",
    {
      title: "MySQL databases",
      description:
        "MySQL databases: name, hostname, number of users, used and maximum size in MB, fill percentage and account_id, with paging totals. " +
        "Use to find a database or see which ones are close to their size limit.",
      inputSchema: { skip, take },
    },
    async (a) => {
      const p = await paged("/mysqldatabases", a);
      return { ...p, items: p.items.map((d) => ({ ...d, usage_pct: usagePct(d.actual_size, d.max_size) })) };
    },
  );

  read(
    "combell_get_mysql_database",
    {
      title: "One MySQL database",
      description:
        "One MySQL database (hostname, sizes in MB, account_id) plus its users with their rights (read_only or read_and_write) and whether they are enabled. " +
        "Passwords are never returned. Use when a site cannot connect to its database.",
      inputSchema: { databaseName: z.string().min(1).describe("Database name as shown by combell_list_mysql_databases") },
    },
    async (a) => {
      const name = safeValue("database name", a.databaseName);
      const db = (await combell.get(`/mysqldatabases/${name}`)).data ?? {};
      const users = (await combell.get(`/mysqldatabases/${name}/users`)).data ?? [];
      return { ...db, usage_pct: usagePct(db.actual_size, db.max_size), users };
    },
  );

  // ----- SSL -----

  read(
    "combell_list_ssl_certificates",
    {
      title: "SSL certificates",
      description:
        "The SSL certificates bought through Combell: common name, type, validation level, expiry time, days until expiry and SHA-1 fingerprint, soonest expiry first. " +
        "Use for 'which certificates expire soon'. Free Let's Encrypt certificates on a hosting are not in this list; see the ssl_enabled flag on combell_get_linux_hosting.",
      inputSchema: {
        expiringWithinDays: z.number().int().min(0).optional().describe("Only certificates that expire within this many days (expired ones included)"),
        contains: z.string().optional().describe("Only certificates whose common name contains this text"),
        limit,
      },
    },
    async (a) => {
      const all = (await combell.getAll<any>("/sslcertificates"))
        .map((c) => ({ ...c, days_until_expiry: daysUntil(c.expires_after) }))
        .sort((x, y) => (x.days_until_expiry ?? Infinity) - (y.days_until_expiry ?? Infinity));
      let items = all;
      if (a.contains) items = items.filter((c) => String(c.common_name ?? "").toLowerCase().includes(a.contains.toLowerCase()));
      if (a.expiringWithinDays !== undefined) {
        items = items.filter((c) => c.days_until_expiry !== null && c.days_until_expiry <= a.expiringWithinDays);
      }
      return {
        summary: {
          certificates: all.length,
          expiringWithin30Days: all.filter((c) => c.days_until_expiry !== null && c.days_until_expiry <= 30).length,
        },
        ...limitList(items, a.limit ?? 200),
      };
    },
  );

  read(
    "combell_get_ssl_certificate",
    {
      title: "One SSL certificate",
      description:
        "One SSL certificate with all the DNS names and IP addresses it covers (subject_alt_names), its type, validation level and expiry. " +
        "Use to check whether a host name is covered. The certificate file itself is not returned.",
      inputSchema: { sha1Fingerprint: z.string().min(8).describe("SHA-1 fingerprint from combell_list_ssl_certificates") },
    },
    async (a) => {
      const c = (await combell.get(`/sslcertificates/${safeValue("SHA-1 fingerprint", a.sha1Fingerprint)}`)).data ?? {};
      return { ...c, days_until_expiry: daysUntil(c.expires_after) };
    },
  );

  // ----- provisioning -----

  read(
    "combell_get_provisioning_job",
    {
      title: "Provisioning job status",
      description:
        "Status of a provisioning job (ongoing, cancelled, failed or finished) with Combell's completion estimate, or, when it is done, the links to the created resources. " +
        "Use to follow up something that was ordered through the API or the control panel. Combell asks not to retry provisioning until the job is finished or cancelled.",
      inputSchema: { jobId: z.string().uuid().describe("Provisioning job id (a UUID) from the Location header of the request that started it") },
    },
    async (a) => {
      const res = await combell.get(`/provisioningjobs/${safeValue("job id", a.jobId)}`);
      // Documented: 200 = job info (still running or ended without resources), 201 = completed, body lists the created resources.
      return { completed: res.status === 201, ...(res.data ?? {}) };
    },
  );

  // ===================== WRITE TOOLS (COMBELL_ALLOW_WRITE=1) =====================

  write(
    "combell_create_dns_record",
    {
      title: "Create a DNS record",
      description:
        "Writes: creates a DNS record in a domain's live zone on Combell's name servers. Returns the new record id. " +
        "A wrong record can take a website or the mail of the domain offline, so confirm type, name and content with the user first.",
      inputSchema: { domainName, type: z.enum(DNS_TYPES).describe("Record type"), ...dnsFields },
      annotations: WRITE,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const body = { type: a.type, ...dnsBody(a) };
      const res = await combell.request("POST", `/dns/${d}/records`, { body });
      return { created: true, domain_name: d, record_id: lastSegment(res.location), location: res.location, record: body };
    },
  );

  write(
    "combell_update_dns_record",
    {
      title: "Change a DNS record",
      description:
        "Writes: changes one DNS record in a domain's live zone. Reads the current record first and changes only the fields you pass; the type cannot change. " +
        "Returns the record before and after. For SRV records, service, target, protocol and port cannot be edited: delete the record and create a new one.",
      inputSchema: { domainName, recordId: z.string().min(1).describe("Record id from combell_list_dns_records"), ...dnsFields },
      annotations: WRITE_IDEMPOTENT,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const path = `/dns/${d}/records/${safeValue("record id", a.recordId)}`;
      const before = (await combell.get(path)).data;
      if (!before || typeof before !== "object") throw new CombellError(`Combell returned no record for ${path}.`);
      const changes = dnsBody(a);
      if (Object.keys(changes).length === 0) throw new CombellError("Nothing to change: pass at least one field.");
      const after = { ...before, ...changes };
      await combell.request("PUT", path, { body: after });
      return { updated: true, domain_name: d, before, after };
    },
  );

  write(
    "combell_delete_dns_record",
    {
      title: "Delete a DNS record",
      description:
        "Writes: deletes one DNS record from a domain's live zone. This cannot be undone through the API; the deleted record is returned so it can be created again. " +
        "Deleting an A, CNAME or MX record can take a website or the mail of the domain offline.",
      inputSchema: { domainName, recordId: z.string().min(1).describe("Record id from combell_list_dns_records") },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const path = `/dns/${d}/records/${safeValue("record id", a.recordId)}`;
      const record = (await combell.get(path)).data;
      await combell.request("DELETE", path);
      return { deleted: true, domain_name: d, record };
    },
  );

  write(
    "combell_set_mailbox_autoreply",
    {
      title: "Set a mailbox auto-reply",
      description:
        "Writes: turns the auto-reply (out-of-office message) of a mailbox on or off and sets its subject and message. " +
        "When on, Combell sends this message to everyone who mails the mailbox, including people outside the company.",
      inputSchema: {
        mailboxName: z.string().min(3).describe("The mailbox e-mail address, e.g. info@example.be"),
        enabled: z.boolean().describe("true to turn the auto-reply on, false to turn it off"),
        subject: z.string().optional().describe("Subject of the auto-reply"),
        message: z.string().optional().describe("Text of the auto-reply"),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (a) => {
      const m = domainValue("mailbox name", a.mailboxName);
      if (a.enabled && (!a.subject || !a.message)) throw new CombellError("An enabled auto-reply needs a subject and a message.");
      const body: Record<string, unknown> = { enabled: a.enabled };
      if (a.subject !== undefined) body.subject = a.subject;
      if (a.message !== undefined) body.message = a.message;
      await combell.request("PUT", `/mailboxes/${m}/autoreply`, { body });
      return { updated: true, mailbox: m, auto_reply: body };
    },
  );

  write(
    "combell_set_mailbox_autoforward",
    {
      title: "Set a mailbox auto-forward",
      description:
        "Writes: turns automatic forwarding of a mailbox on or off and sets the addresses that receive a copy of every incoming e-mail. " +
        "This sends the mailbox's incoming mail to the given addresses, which may be outside the company, so confirm every address with the user.",
      inputSchema: {
        mailboxName: z.string().min(3).describe("The mailbox e-mail address, e.g. info@example.be"),
        enabled: z.boolean().describe("true to turn forwarding on, false to turn it off"),
        emailAddresses: z.array(z.string().email()).max(50).optional().describe("Addresses the mail is forwarded to"),
        copyToMyself: z.boolean().optional().describe("Keep a copy in the mailbox itself"),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (a) => {
      const m = domainValue("mailbox name", a.mailboxName);
      if (a.enabled && !(a.emailAddresses?.length > 0)) throw new CombellError("Enabled forwarding needs at least one address in emailAddresses.");
      const body: Record<string, unknown> = { enabled: a.enabled };
      if (a.emailAddresses !== undefined) body.email_addresses = a.emailAddresses;
      if (a.copyToMyself !== undefined) body.copy_to_myself = a.copyToMyself;
      await combell.request("PUT", `/mailboxes/${m}/autoforward`, { body });
      return { updated: true, mailbox: m, auto_forward: body };
    },
  );

  write(
    "combell_create_mail_alias",
    {
      title: "Create a mail alias",
      description:
        "Writes: creates an alias on a domain's mail zone: an address that forwards every e-mail it receives to the destination addresses. " +
        "Destinations may be outside the company, so confirm them with the user. Returns the alias.",
      inputSchema: {
        domainName,
        emailAddress: z.string().email().describe("The alias address, on this domain, e.g. sales@example.be"),
        destinations: z.array(z.string().email()).min(1).max(50).describe("Addresses that receive the mail"),
      },
      annotations: WRITE,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const body = { email_address: a.emailAddress.toLowerCase(), destinations: a.destinations };
      const res = await combell.request("POST", `/mailzones/${d}/aliases`, { body });
      return { created: true, domain_name: d, alias: body, location: res.location };
    },
  );

  write(
    "combell_delete_mail_alias",
    {
      title: "Delete a mail alias",
      description:
        "Writes: deletes an alias from a domain's mail zone. Mail to that address is no longer forwarded and may bounce. Returns the deleted address.",
      inputSchema: { domainName, emailAddress: z.string().email().describe("The alias address to delete") },
      annotations: WRITE_DESTRUCTIVE,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      const alias = domainValue("alias address", a.emailAddress);
      await combell.request("DELETE", `/mailzones/${d}/aliases/${alias}`);
      return { deleted: true, domain_name: d, email_address: alias };
    },
  );

  write(
    "combell_set_domain_renewal",
    {
      title: "Turn domain renewal on or off",
      description:
        "Writes: sets whether a domain name renews at its expiration date. Turning renewal on means Combell will invoice the renewal; turning it off means the domain " +
        "expires and can be lost. Combell allows it only when can_toggle_renew is true on combell_get_domain and the API user has the finance role. Returns the new state.",
      inputSchema: { domainName, willRenew: z.boolean().describe("true: renew the domain. false: let it expire.") },
      annotations: WRITE_IDEMPOTENT,
    },
    async (a) => {
      const d = domainValue("domain name", a.domainName);
      await combell.request("PUT", `/domains/${d}/renew`, { body: { will_renew: a.willRenew } });
      return { updated: true, domain_name: d, will_renew: a.willRenew };
    },
  );

  return names;
}

export const READ_TOOL_NAMES = [
  "combell_list_accounts",
  "combell_get_account",
  "combell_list_servicepacks",
  "combell_list_domains",
  "combell_get_domain",
  "combell_list_dns_records",
  "combell_list_linux_hostings",
  "combell_get_linux_hosting",
  "combell_list_windows_hostings",
  "combell_get_windows_hosting",
  "combell_list_mailboxes",
  "combell_get_mailbox",
  "combell_get_mail_zone",
  "combell_list_mysql_databases",
  "combell_get_mysql_database",
  "combell_list_ssl_certificates",
  "combell_get_ssl_certificate",
  "combell_get_provisioning_job",
];

export const WRITE_TOOL_NAMES = [
  "combell_create_dns_record",
  "combell_update_dns_record",
  "combell_delete_dns_record",
  "combell_set_mailbox_autoreply",
  "combell_set_mailbox_autoforward",
  "combell_create_mail_alias",
  "combell_delete_mail_alias",
  "combell_set_domain_renewal",
];
