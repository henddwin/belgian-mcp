import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { daysUntil } from "../src/tools.js";
import { OPENAPI, RESPONSES, callJson, connect, makeCombell, mockFetch, pagedRoute } from "./helpers.js";

// Fixed "today" so expiry calculations are stable: 15 December 2026.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T09:00:00Z"));
});
afterAll(() => vi.useRealTimers());

async function setup(routes: Parameters<typeof mockFetch>[0], allowWrite = false) {
  const fx = mockFetch(routes);
  const client = await connect(makeCombell(fx.impl, { allowWrite }));
  return { fx, client };
}

describe("fixtures follow Combell's OpenAPI schemas", () => {
  const check = (obj: Record<string, unknown>, schema: string) => {
    for (const k of Object.keys(obj)) expect(OPENAPI.schemas[schema], `${schema}.${k}`).toContain(k);
  };
  it("every fixture field exists in the documented schema", () => {
    const lists: [string, string][] = [
      ["accounts", "Account"],
      ["servicepacks", "Servicepack"],
      ["domains", "Domain"],
      ["dnsRecords", "DnsRecord"],
      ["linuxHostings", "LinuxHosting"],
      ["scheduledTasks", "ScheduledTask"],
      ["windowsHostings", "WindowsHosting"],
      ["mailboxes", "Mailbox"],
      ["mysqlDatabases", "MySqlDatabase"],
      ["mysqlUsers", "MySqlUser"],
      ["sslCertificates", "SslCertificate"],
    ];
    for (const [key, schema] of lists) for (const item of RESPONSES[key]) check(item, schema);
    const singles: [string, string][] = [
      ["account", "AccountDetail"],
      ["domain", "DomainDetail"],
      ["linuxHosting", "LinuxHostingDetail"],
      ["windowsHosting", "WindowsHostingDetail"],
      ["mailbox", "MailboxDetail"],
      ["mailZone", "MailZone"],
      ["sslCertificate", "SslCertificateDetail"],
      ["provisioningJobOngoing", "ProvisioningJobInfo"],
      ["provisioningJobCompleted", "ProvisioningJobCompletion"],
      ["badRequest", "BadRequestResponse"],
    ];
    for (const [key, schema] of singles) check(RESPONSES[key], schema);
    check(RESPONSES.domain.registrant, "Registrant");
    check(RESPONSES.linuxHosting.sites[0], "LinuxSite");
    check(RESPONSES.windowsHosting.sites[0], "WindowsSite");
    check(RESPONSES.windowsHosting.sites[0].bindings[0], "SiteBinding");
    check(RESPONSES.mailbox.auto_reply, "AutoReply");
    check(RESPONSES.mailbox.auto_forward, "AutoForward");
    check(RESPONSES.mailZone.aliases[0], "Alias");
  });
});

describe("read tools", () => {
  it("daysUntil", () => {
    expect(daysUntil("2026-12-25T09:00:00Z")).toBe(10);
    expect(daysUntil("2026-12-14T09:00:00Z")).toBe(-1);
    expect(daysUntil(undefined)).toBeNull();
    expect(daysUntil("not a date")).toBeNull();
  });

  it("combell_list_accounts passes paging and filters", async () => {
    const { fx, client } = await setup({ "GET /v2/accounts": pagedRoute(RESPONSES.accounts) });
    const { data } = await callJson(client, "combell_list_accounts", { assetType: "linux_hosting", identifier: "Example.be", take: 10 });
    expect(fx.requests[0].query).toEqual({ skip: "0", take: "10", asset_type: "linux_hosting", identifier: "example.be" });
    expect(data.returned).toBe(2);
    expect(data.paging).toEqual({ skipped: 0, take: 2, totalResults: 2 });
  });

  it("combell_get_account and combell_list_servicepacks", async () => {
    const { client } = await setup({
      "GET /v2/accounts/1001": { body: RESPONSES.account },
      "GET /v2/servicepacks": { body: RESPONSES.servicepacks },
    });
    expect((await callJson(client, "combell_get_account", { accountId: 1001 })).data.servicepack.name).toBe("Synthetic Linux Pack");
    expect((await callJson(client, "combell_list_servicepacks")).data.returned).toBe(2);
  });

  it("combell_list_domains sorts by expiry and filters locally", async () => {
    const { client } = await setup({ "GET /v2/domains": pagedRoute(RESPONSES.domains) });
    const all = (await callJson(client, "combell_list_domains")).data;
    expect(all.summary).toEqual({ domains: 3, expiringWithin30Days: 1, expiringWithin90Days: 1, notRenewing: 1, renewStateUnknown: 1 });
    expect(all.items.map((d: any) => d.domain_name)).toEqual(["example.be", "voorbeeld.be", "exemple.eu"]);
    expect(all.items[0].days_until_expiry).toBe(19);
    expect(all.items[2].will_renew).toBeNull();

    const soon = (await callJson(client, "combell_list_domains", { expiringWithinDays: 30 })).data;
    expect(soon.items.map((d: any) => d.domain_name)).toEqual(["example.be"]);
    const notRenewing = (await callJson(client, "combell_list_domains", { willRenew: false })).data;
    expect(notRenewing.items.map((d: any) => d.domain_name)).toEqual(["voorbeeld.be"]);
    expect(notRenewing.summary.domains).toBe(3);
  });

  it("combell_get_domain lowercases the name and adds days_until_expiry", async () => {
    const { fx, client } = await setup({ "GET /v2/domains/example.be": { body: RESPONSES.domain } });
    const { data } = await callJson(client, "combell_get_domain", { domainName: "Example.BE" });
    expect(fx.requests[0].path).toBe("/v2/domains/example.be");
    expect(data.registrant.enterprise_number).toBe("BE0123456789");
    expect(data.name_servers).toHaveLength(2);
    expect(data.days_until_expiry).toBe(19);
  });

  it("combell_list_dns_records reads the whole zone and filters locally", async () => {
    const { fx, client } = await setup({ "GET /v2/dns/example.be/records": pagedRoute(RESPONSES.dnsRecords) });
    const all = (await callJson(client, "combell_list_dns_records", { domainName: "example.be" })).data;
    expect(all.recordsInZone).toBe(5);
    expect(all.byType).toEqual({ A: 2, MX: 1, TXT: 1, SRV: 1 });
    expect(fx.requests[0].query).toEqual({ skip: "0", take: "100" });

    const mx = (await callJson(client, "combell_list_dns_records", { domainName: "example.be", type: "MX" })).data;
    expect(mx.items).toEqual([RESPONSES.dnsRecords[2]]);
    const apex = (await callJson(client, "combell_list_dns_records", { domainName: "example.be", recordName: "" })).data;
    expect(apex.items.map((r: any) => r.id)).toEqual(["5001", "5003", "5004"]);
    const spf = (await callJson(client, "combell_list_dns_records", { domainName: "example.be", contains: "SPF1" })).data;
    expect(spf.items.map((r: any) => r.id)).toEqual(["5004"]);
    const srv = (await callJson(client, "combell_list_dns_records", { domainName: "example.be", contains: "sip.example" })).data;
    expect(srv.items.map((r: any) => r.id)).toEqual(["5005"]);
  });

  it("combell_list_linux_hostings and combell_get_linux_hosting (with scheduled tasks)", async () => {
    const { fx, client } = await setup({
      "GET /v2/linuxhostings": pagedRoute(RESPONSES.linuxHostings),
      "GET /v2/linuxhostings/example.be": { body: RESPONSES.linuxHosting },
      "GET /v2/linuxhostings/example.be/scheduledtasks": { body: RESPONSES.scheduledTasks },
    });
    expect((await callJson(client, "combell_list_linux_hostings")).data.items).toEqual(RESPONSES.linuxHostings);
    const plain = (await callJson(client, "combell_get_linux_hosting", { domainName: "example.be" })).data;
    expect(plain.usage_pct).toBe(25);
    expect(plain.scheduled_tasks).toBeUndefined();
    const withTasks = (await callJson(client, "combell_get_linux_hosting", { domainName: "example.be", includeScheduledTasks: true })).data;
    expect(withTasks.scheduled_tasks[0].cron_expression).toBe("*/15 * * * *");
    expect(fx.requests.map((r) => r.operation)).toContain("GET /v2/linuxhostings/{domainName}/scheduledtasks");
  });

  it("combell_list_windows_hostings and combell_get_windows_hosting", async () => {
    const { client } = await setup({
      "GET /v2/windowshostings": pagedRoute(RESPONSES.windowsHostings),
      "GET /v2/windowshostings/voorbeeld.be": { body: RESPONSES.windowsHosting },
    });
    expect((await callJson(client, "combell_list_windows_hostings")).data.returned).toBe(1);
    const h = (await callJson(client, "combell_get_windows_hosting", { domainName: "voorbeeld.be" })).data;
    expect(h.usage_pct).toBe(95);
    expect(h.application_pool.pipeline_mode).toBe("Integrated");
  });

  it("combell_list_mailboxes needs a domain and sorts fullest first", async () => {
    const { fx, client } = await setup({ "GET /v2/mailboxes": { body: RESPONSES.mailboxes } });
    const { data } = await callJson(client, "combell_list_mailboxes", { domainName: "example.be" });
    expect(fx.requests[0].query).toEqual({ domain_name: "example.be" });
    expect(data.items.map((m: any) => [m.name, m.usage_pct])).toEqual([
      ["jan@example.be", 95],
      ["info@example.be", 12],
    ]);
    expect(data.summary).toEqual({ mailboxes: 2, totalUsedMb: 1070, over90Pct: 1 });
  });

  it("combell_get_mailbox and combell_get_mail_zone", async () => {
    const { fx, client } = await setup({
      "GET /v2/mailboxes/jan@example.be": { body: RESPONSES.mailbox },
      "GET /v2/mailzones/example.be": { body: RESPONSES.mailZone },
    });
    const m = (await callJson(client, "combell_get_mailbox", { mailboxName: "Jan@Example.be" })).data;
    expect(fx.requests[0].url).toBe("https://api.combell.com/v2/mailboxes/jan%40example.be");
    expect(m.auto_forward.email_addresses).toEqual(["archief@example.be"]);
    const z = (await callJson(client, "combell_get_mail_zone", { domainName: "example.be" })).data;
    expect(z.aliases[0].destinations).toEqual(["info@example.be"]);
  });

  it("combell_list_mysql_databases and combell_get_mysql_database (with users)", async () => {
    const { fx, client } = await setup({
      "GET /v2/mysqldatabases": pagedRoute(RESPONSES.mysqlDatabases),
      "GET /v2/mysqldatabases/ID100001_example": { body: RESPONSES.mysqlDatabases[0] },
      "GET /v2/mysqldatabases/ID100001_example/users": { body: RESPONSES.mysqlUsers },
    });
    expect((await callJson(client, "combell_list_mysql_databases")).data.items[0].usage_pct).toBe(25);
    const db = (await callJson(client, "combell_get_mysql_database", { databaseName: "ID100001_example" })).data;
    expect(db.users).toEqual(RESPONSES.mysqlUsers);
    // The URL keeps the case; only the signed string is lowercased.
    expect(fx.requests[1].url).toBe("https://api.combell.com/v2/mysqldatabases/ID100001_example");
  });

  it("combell_list_ssl_certificates and combell_get_ssl_certificate", async () => {
    const fp = RESPONSES.sslCertificate.sha1_fingerprint;
    const { client } = await setup({
      "GET /v2/sslcertificates": pagedRoute(RESPONSES.sslCertificates),
      [`GET /v2/sslcertificates/${fp}`]: { body: RESPONSES.sslCertificate },
    });
    const list = (await callJson(client, "combell_list_ssl_certificates", { expiringWithinDays: 60 })).data;
    expect(list.summary).toEqual({ certificates: 2, expiringWithin30Days: 1 });
    expect(list.items.map((c: any) => [c.common_name, c.days_until_expiry])).toEqual([["example.be", 26]]);
    const one = (await callJson(client, "combell_get_ssl_certificate", { sha1Fingerprint: fp })).data;
    expect(one.subject_alt_names.map((s: any) => s.value)).toEqual(["example.be", "www.example.be"]);
  });

  it("combell_get_provisioning_job tells ongoing (200) from completed (201)", async () => {
    const id = RESPONSES.provisioningJobOngoing.id;
    const { client } = await setup({
      [`GET /v2/provisioningjobs/${id}`]: (_req, n) =>
        n === 1 ? { status: 200, body: RESPONSES.provisioningJobOngoing } : { status: 201, body: RESPONSES.provisioningJobCompleted },
    });
    const first = (await callJson(client, "combell_get_provisioning_job", { jobId: id })).data;
    expect(first).toMatchObject({ completed: false, status: "ongoing" });
    const second = (await callJson(client, "combell_get_provisioning_job", { jobId: id })).data;
    expect(second).toMatchObject({ completed: true, resource_links: ["/v2/accounts/1003"] });
  });
});

describe("write tools", () => {
  it("do not exist without COMBELL_ALLOW_WRITE=1", async () => {
    const { fx, client } = await setup({});
    const res: any = await client.callTool({ name: "combell_delete_dns_record", arguments: { domainName: "example.be", recordId: "5001" } });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res)).toMatch(/not found/i);
    expect(fx.requests).toHaveLength(0);
  });

  it("combell_create_dns_record posts a DnsRecord and returns the id from Location", async () => {
    const { fx, client } = await setup(
      { "POST /v2/dns/example.be/records": { status: 201, headers: { Location: "/v2/dns/example.be/records/5010" } } },
      true,
    );
    const { isError, data } = await callJson(client, "combell_create_dns_record", {
      domainName: "example.be",
      type: "TXT",
      recordName: "_dmarc",
      content: "v=DMARC1; p=none",
      ttl: 3600,
    });
    expect(isError).toBe(false);
    expect(fx.requests[0].body).toEqual({ type: "TXT", record_name: "_dmarc", content: "v=DMARC1; p=none", ttl: 3600 });
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(data).toMatchObject({ created: true, record_id: "5010" });
  });

  it("combell_create_dns_record refuses a ttl outside 60..86400 before any request", async () => {
    const { fx, client } = await setup({}, true);
    const res: any = await client.callTool({
      name: "combell_create_dns_record",
      arguments: { domainName: "example.be", type: "A", recordName: "www", content: "192.0.2.1", ttl: 30 },
    });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("combell_update_dns_record reads the record, merges the change and puts the full record", async () => {
    const { fx, client } = await setup(
      {
        "GET /v2/dns/example.be/records/5002": { body: RESPONSES.dnsRecords[1] },
        "PUT /v2/dns/example.be/records/5002": { status: 200 },
      },
      true,
    );
    const { data } = await callJson(client, "combell_update_dns_record", { domainName: "example.be", recordId: "5002", content: "192.0.2.99" });
    expect(fx.requests.map((r) => r.method)).toEqual(["GET", "PUT"]);
    expect(fx.requests[1].body).toEqual({ id: "5002", type: "A", record_name: "www", ttl: 3600, content: "192.0.2.99" });
    expect(data.before.content).toBe("192.0.2.10");
    expect(data.after.content).toBe("192.0.2.99");

    const none = await callJson(client, "combell_update_dns_record", { domainName: "example.be", recordId: "5002" });
    expect(none.isError).toBe(true);
    expect(none.data.error).toMatch(/Nothing to change/);
  });

  it("combell_delete_dns_record returns the deleted record", async () => {
    const { fx, client } = await setup(
      {
        "GET /v2/dns/example.be/records/5004": { body: RESPONSES.dnsRecords[3] },
        "DELETE /v2/dns/example.be/records/5004": { status: 204 },
      },
      true,
    );
    const { data } = await callJson(client, "combell_delete_dns_record", { domainName: "example.be", recordId: "5004" });
    expect(fx.requests.map((r) => r.method)).toEqual(["GET", "DELETE"]);
    expect(data).toEqual({ deleted: true, domain_name: "example.be", record: RESPONSES.dnsRecords[3] });
  });

  it("a failed write returns Combell's error and status", async () => {
    const { client } = await setup({ "POST /v2/dns/example.be/records": { status: 400, body: RESPONSES.badRequest } }, true);
    const { isError, data } = await callJson(client, "combell_create_dns_record", { domainName: "example.be", type: "A", recordName: "www", content: "192.0.2.1" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/HTTP 400 for POST \/v2\/dns\/example\.be\/records: dns_invalid_ttl/);
  });

  it("combell_set_mailbox_autoreply and combell_set_mailbox_autoforward", async () => {
    const { fx, client } = await setup(
      {
        "PUT /v2/mailboxes/jan@example.be/autoreply": { status: 204 },
        "PUT /v2/mailboxes/jan@example.be/autoforward": { status: 204 },
      },
      true,
    );
    await callJson(client, "combell_set_mailbox_autoreply", { mailboxName: "jan@example.be", enabled: true, subject: "Afwezig", message: "Ik ben terug op 4 januari." });
    expect(fx.requests[0].body).toEqual({ enabled: true, subject: "Afwezig", message: "Ik ben terug op 4 januari." });
    const missing = await callJson(client, "combell_set_mailbox_autoreply", { mailboxName: "jan@example.be", enabled: true });
    expect(missing.data.error).toMatch(/needs a subject and a message/);

    await callJson(client, "combell_set_mailbox_autoforward", { mailboxName: "jan@example.be", enabled: true, emailAddresses: ["archief@example.be"], copyToMyself: true });
    expect(fx.requests[1].body).toEqual({ enabled: true, email_addresses: ["archief@example.be"], copy_to_myself: true });
    const noAddress = await callJson(client, "combell_set_mailbox_autoforward", { mailboxName: "jan@example.be", enabled: true });
    expect(noAddress.data.error).toMatch(/at least one address/);
    expect(fx.requests).toHaveLength(2);
  });

  it("combell_create_mail_alias and combell_delete_mail_alias", async () => {
    const { fx, client } = await setup(
      {
        "POST /v2/mailzones/example.be/aliases": { status: 201, headers: { Location: "/v2/mailzones/example.be" } },
        "DELETE /v2/mailzones/example.be/aliases/sales@example.be": { status: 204 },
      },
      true,
    );
    const made = (await callJson(client, "combell_create_mail_alias", { domainName: "example.be", emailAddress: "Sales@example.be", destinations: ["info@example.be"] })).data;
    expect(fx.requests[0].body).toEqual({ email_address: "sales@example.be", destinations: ["info@example.be"] });
    expect(made.created).toBe(true);
    const gone = (await callJson(client, "combell_delete_mail_alias", { domainName: "example.be", emailAddress: "sales@example.be" })).data;
    expect(gone).toEqual({ deleted: true, domain_name: "example.be", email_address: "sales@example.be" });
  });

  it("combell_set_domain_renewal puts will_renew", async () => {
    const { fx, client } = await setup({ "PUT /v2/domains/voorbeeld.be/renew": { status: 204 } }, true);
    const { data } = await callJson(client, "combell_set_domain_renewal", { domainName: "voorbeeld.be", willRenew: true });
    expect(fx.requests[0].body).toEqual({ will_renew: true });
    expect(data).toEqual({ updated: true, domain_name: "voorbeeld.be", will_renew: true });
  });

  it("a write clears the read cache", async () => {
    const fx = mockFetch({
      "GET /v2/dns/example.be/records": pagedRoute(RESPONSES.dnsRecords),
      "POST /v2/dns/example.be/records": { status: 201, headers: { Location: "/v2/dns/example.be/records/5010" } },
    });
    const client = await connect(makeCombell(fx.impl, { allowWrite: true, cacheSeconds: 60 }));
    await callJson(client, "combell_list_dns_records", { domainName: "example.be" });
    await callJson(client, "combell_create_dns_record", { domainName: "example.be", type: "A", recordName: "shop", content: "192.0.2.11" });
    await callJson(client, "combell_list_dns_records", { domainName: "example.be" });
    expect(fx.requests.map((r) => r.method)).toEqual(["GET", "POST", "GET"]);
  });
});
