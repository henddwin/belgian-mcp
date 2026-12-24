import { describe, expect, it } from "vitest";
import { collection, halItems, normalizeInterestSubscriptions, stripLinks } from "../src/tools.js";
import { INTEREST_ID, OTHER_UUID, callJson, connect, fixture, hal, makeFlexmail, mockFetch, problem } from "./helpers.js";

const created = (id: unknown, location: string) => ({ status: 201, body: { id }, headers: { Location: location, "Content-Type": "application/json" } });
const noContent = { status: 204 };

describe("HAL helpers", () => {
  it("strips _links at every level and unwraps _embedded.item", () => {
    const items = halItems(fixture("contacts"));
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain("_links");
    expect(stripLinks({ a: 1, _links: {}, b: [{ _links: {}, c: 2 }] })).toEqual({ a: 1, b: [{ c: 2 }] });
    expect(halItems({})).toEqual([]);
  });

  it("builds one flat collection shape and only reports what Flexmail sent", () => {
    expect(collection(fixture("contacts"))).toMatchObject({ total: 2, limit: 10, offset: 0, returned: 2, hasMore: false });
    const segments: any = collection(fixture("segments"));
    expect(segments.returned).toBe(2);
    expect("total" in segments).toBe(false);
    expect("hasMore" in segments).toBe(false);
    expect(collection({ total: 120, limit: 2, offset: 0, _embedded: { item: [{}, {}] } })).toMatchObject({ hasMore: true });
  });

  it("flattens interest subscriptions", () => {
    expect(normalizeInterestSubscriptions(fixture("contact-interest-subscriptions"))).toEqual([
      { interest_id: INTEREST_ID, name: "Programming", visibility: "public" },
    ]);
  });
});

describe("read tools", () => {
  it("flexmail_get_account combines the API root and the contact languages", async () => {
    const fx = mockFetch({ "GET /": hal("root"), "GET /account-contact-languages": hal("account-contact-languages") });
    const client = await connect(makeFlexmail(fx.impl));
    const { isError, data } = await callJson(client, "flexmail_get_account");
    expect(isError).toBe(false);
    expect(data).toEqual({
      apiHost: "https://api.flexmail.eu",
      writeEnabled: false,
      user: { first_name: "John", name: "Doe", company: "Flexmail", email: "john@flexmail.be" },
      contactLanguages: ["nl", "en", "fr"],
      defaultLanguage: "en",
    });
  });

  it("flexmail_list_contacts sends interest, limit and offset as documented", async () => {
    const fx = mockFetch({ "GET /contacts": hal("contacts") });
    const client = await connect(makeFlexmail(fx.impl));
    const { data } = await callJson(client, "flexmail_list_contacts", { interest_id: INTEREST_ID, limit: 10, offset: 20 });
    expect(Object.fromEntries(fx.requests[0].url.searchParams)).toEqual({ interest: INTEREST_ID, limit: "10", offset: "20" });
    expect(data.total).toBe(2);
    expect(data.items[0]).toEqual({
      id: 42,
      email: "john@flexmail.be",
      first_name: "John",
      name: "Doe",
      language: "nl",
      custom_fields: { organisation: "Flexmail", myOtherCustomField: "42" },
      open_tracking_consent: "yes",
    });
  });

  it("flexmail_list_contacts sends no query parameters when none are given", async () => {
    const fx = mockFetch({ "GET /contacts": hal("contacts") });
    const client = await connect(makeFlexmail(fx.impl));
    await callJson(client, "flexmail_list_contacts");
    expect(fx.requests[0].url.search).toBe("");
  });

  it("flexmail_get_contact by email looks the contact up, then fetches interests and sources", async () => {
    const fx = mockFetch({
      "GET /contacts": (r) => {
        const page: any = fixture("contacts");
        const match = page._embedded.item.filter((c: any) => c.email === r.url.searchParams.get("email"));
        return { status: 200, body: { ...page, total: match.length, _embedded: { item: match } } };
      },
      "GET /contacts/42/interest-subscriptions": hal("contact-interest-subscriptions"),
      "GET /contacts/42/sources": hal("contact-sources"),
    });
    const client = await connect(makeFlexmail(fx.impl));
    const { isError, data } = await callJson(client, "flexmail_get_contact", { email: "john@flexmail.be" });
    expect(isError).toBe(false);
    expect(data.found).toBe(true);
    expect(data.contact.id).toBe(42);
    expect(data.interests).toEqual([{ interest_id: INTEREST_ID, name: "Programming", visibility: "public" }]);
    expect(data.sources).toEqual([{ id: 7, name: "newsletter signup form" }]);
    expect(fx.requests[0].url.searchParams.get("email")).toBe("john@flexmail.be");

    const missing = await callJson(client, "flexmail_get_contact", { email: "nobody@example.org" });
    expect(missing.isError).toBe(false);
    expect(missing.data).toEqual({ found: false, email: "nobody@example.org" });
  });

  it("flexmail_get_contact by id honours include and reports upstream errors instead of hiding them", async () => {
    const fx = mockFetch({ "GET /contacts/42": hal("contact"), "GET /contacts/42/sources": hal("contact-sources") });
    const client = await connect(makeFlexmail(fx.impl));
    const onlySources = await callJson(client, "flexmail_get_contact", { id: 42, include: ["sources"] });
    expect(onlySources.isError).toBe(false);
    expect("interests" in onlySources.data).toBe(false);
    expect(fx.requests.map((r) => r.url.pathname)).toEqual(["/contacts/42", "/contacts/42/sources"]);

    const withInterests = await callJson(client, "flexmail_get_contact", { id: 42 }); // interest route answers 404
    expect(withInterests.isError).toBe(true);
    expect(withInterests.data.error).toMatch(/HTTP 404: Not Found/);

    const both = await callJson(client, "flexmail_get_contact", { id: 42, email: "john@flexmail.be" });
    expect(both.data.error).toMatch(/exactly one of id or email/);
    const none = await callJson(client, "flexmail_get_contact", {});
    expect(none.data.error).toMatch(/exactly one of id or email/);
  });

  it("flexmail_list_interests maps filters and sort to the documented parameter names", async () => {
    const fx = mockFetch({ "GET /interests": hal("interests") });
    const client = await connect(makeFlexmail(fx.impl));
    const { data } = await callJson(client, "flexmail_list_interests", { name: "Prog", visibility: "public", order_direction: "desc" });
    expect(Object.fromEntries(fx.requests[0].url.searchParams)).toEqual({
      name: "Prog",
      visibility: "public",
      order_by: "name",
      order_direction: "desc",
    });
    expect(data.items.map((i: any) => i.name)).toEqual(["Programming", "Web Development"]);
  });

  it("flexmail_get_interest_translations passes Flexmail's single-language 404 on", async () => {
    const fx = mockFetch({
      [`GET /interests/${INTEREST_ID}/translations`]: hal("interest-translations"),
      [`GET /interests/${OTHER_UUID}/translations`]: problem(
        404,
        "Not Found",
        "Translations are not available because the account has only one configured contact language",
      ),
    });
    const client = await connect(makeFlexmail(fx.impl));
    const good = await callJson(client, "flexmail_get_interest_translations", { id: INTEREST_ID });
    expect(good.data.label_translations).toEqual({ nl: "Programmeren", en: "Programming" });
    const single = await callJson(client, "flexmail_get_interest_translations", { id: OTHER_UUID });
    expect(single.isError).toBe(true);
    expect(single.data.error).toMatch(/HTTP 404: Not Found\. Translations are not available/);
  });

  it("flexmail_list_segments returns size, parent and last campaign date", async () => {
    const fx = mockFetch({ "GET /segments": hal("segments") });
    const client = await connect(makeFlexmail(fx.impl));
    const { data } = await callJson(client, "flexmail_list_segments");
    expect(data.returned).toBe(2);
    expect(data.items[0]).toMatchObject({ name: "Customers Flanders", number_of_contacts: 1280, last_campaign_date: "2026-11-20T09:00:00+00:00" });
    expect(data.items[1].parent_id).toBe(data.items[0].id);
  });

  it("flexmail_list_custom_fields sends type and language and keeps options", async () => {
    const fx = mockFetch({ "GET /custom-fields": hal("custom-fields") });
    const client = await connect(makeFlexmail(fx.impl));
    const { data } = await callJson(client, "flexmail_list_custom_fields", { type: "multiple_choice", language: "nl" });
    expect(Object.fromEntries(fx.requests[0].url.searchParams)).toEqual({ type: "multiple_choice", language: "nl" });
    expect(data.total).toBe(2);
    expect(data.items[1].options).toHaveLength(3);
  });

  it("opt-in forms, sources, preferences, webhook events and imports read the documented paths", async () => {
    const fx = mockFetch({
      "GET /opt-in-forms": hal("opt-in-forms"),
      "GET /opt-in-forms/42": hal("opt-in-form"),
      "GET /sources": hal("sources"),
      "GET /preferences": hal("preferences"),
      "GET /webhook-events": hal("webhook-events"),
      [`GET /contacts/imports/${OTHER_UUID}`]: hal("contact-import"),
    });
    const client = await connect(makeFlexmail(fx.impl));
    expect((await callJson(client, "flexmail_list_opt_in_forms")).data.items).toEqual([
      { id: 42, name: "blog", language: "nl", created_at: "2023-07-06T20:20:39+00:00" },
    ]);
    const form = (await callJson(client, "flexmail_get_opt_in_form", { id: 42 })).data;
    expect(form.email_config.from_email).toBe("foo@bar.com");
    expect(form.interests).toEqual([INTEREST_ID]);
    expect((await callJson(client, "flexmail_list_sources", { limit: 500 })).data.items[0]).toEqual({ id: 7, name: "newsletter signup form" });
    expect((await callJson(client, "flexmail_list_preferences")).data.items[0].title).toBe("Monthly newsletter");
    expect((await callJson(client, "flexmail_list_webhook_events")).data).toEqual({ events: ["contact.created", "contact.updated"] });
    expect((await callJson(client, "flexmail_get_contact_import", { id: OTHER_UUID })).data).toEqual({
      id: OTHER_UUID,
      status: "completed",
      report: {
        total_added: 3,
        total_updated: 1,
        total_ignored: 0,
        open_tracking_consent: { new_not_set: 2, set_to_yes: 1, set_to_no: 0, kept_no: 0 },
      },
    });
  });

  it("flexmail_list_webhooks leaves the verification token out", async () => {
    const fx = mockFetch({ "GET /webhooks": hal("webhooks") });
    const client = await connect(makeFlexmail(fx.impl));
    const res: any = await client.callTool({ name: "flexmail_list_webhooks", arguments: {} });
    expect(JSON.stringify(res)).not.toContain("4b57fg1ck4i2");
    expect(JSON.parse(res.content[0].text).items[0]).toEqual({
      id: OTHER_UUID,
      event_name: "contact.created",
      target_url: "https://example.org/webhook-receiver",
      enabled: true,
    });
  });

  it("rejects out-of-range input before calling Flexmail", async () => {
    const fx = mockFetch({ "GET /contacts": hal("contacts") });
    const client = await connect(makeFlexmail(fx.impl));
    const tooMany = await callJson(client, "flexmail_list_contacts", { limit: 501 });
    expect(tooMany.isError).toBe(true);
    const badId = await callJson(client, "flexmail_get_interest", { id: "not-a-uuid" });
    expect(badId.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("write tools", () => {
  it("are not callable without FLEXMAIL_ALLOW_WRITE=1", async () => {
    const fx = mockFetch();
    const client = await connect(makeFlexmail(fx.impl));
    const res = await callJson(client, "flexmail_create_contact", { email: "jane@example.org", language: "nl", source_id: 7 });
    expect(res.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
  });

  it("flexmail_create_contact posts the documented body (source, not source_id) and returns the new id", async () => {
    const fx = mockFetch({ "POST /contacts": created(44, "/contacts/44") });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "flexmail_create_contact", {
      email: "jane@example.org",
      language: "nl",
      source_id: 7,
      first_name: "Jane",
      custom_fields: { organisation: "Example", region: ["flanders"], score: 3, old_field: null },
    });
    expect(isError).toBe(false);
    expect(data).toEqual({ created: true, id: 44, location: "/contacts/44" });
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/json");
    expect(fx.requests[0].body).toEqual({
      email: "jane@example.org",
      language: "nl",
      source: 7,
      first_name: "Jane",
      custom_fields: { organisation: "Example", region: ["flanders"], score: 3, old_field: null },
    });
  });

  it("flexmail_create_contact reports the documented 409 and blacklist 400", async () => {
    let n = 0;
    const fx = mockFetch({
      "POST /contacts": () =>
        ++n === 1
          ? problem(409, "Conflict", "A contact with this email address already exists")
          : problem(
              400,
              "Bad request",
              "The email address is blacklisted and can not be used to create a new contact. Instead, you should subscribe the contact via our double opt-in process (POST /opt-ins).",
            ),
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const args = { email: "john@flexmail.be", language: "nl", source_id: 7 };
    expect((await callJson(client, "flexmail_create_contact", args)).data.error).toMatch(/HTTP 409: Conflict\. A contact with this email address already exists\./);
    expect((await callJson(client, "flexmail_create_contact", args)).data.error).toMatch(/HTTP 400: Bad request\. The email address is blacklisted/);
  });

  it("flexmail_update_contact PATCHes only the given fields", async () => {
    const fx = mockFetch({ "PATCH /contacts/42": noContent });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const { data } = await callJson(client, "flexmail_update_contact", { id: 42, language: "fr" });
    expect(data).toEqual({ updated: true, id: 42, changed: ["language"] });
    expect(fx.requests[0].body).toEqual({ language: "fr" });
    const empty = await callJson(client, "flexmail_update_contact", { id: 42 });
    expect(empty.data.error).toMatch(/at least one field/);
    expect(fx.requests).toHaveLength(1);
  });

  it("flexmail_unsubscribe_contact posts to /contacts/{id}/unsubscribe without a body", async () => {
    const fx = mockFetch({ "POST /contacts/42/unsubscribe": noContent });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    expect((await callJson(client, "flexmail_unsubscribe_contact", { id: 42 })).data).toEqual({ unsubscribed: true, id: 42 });
    expect(fx.requests[0].body).toBeUndefined();
    expect(fx.requests[0].headers["Content-Type"]).toBeUndefined();
  });

  it("adds and removes an interest subscription", async () => {
    const fx = mockFetch({
      "POST /contacts/42/interest-subscriptions": { status: 201, headers: { Location: `/contacts/42/interest-subscriptions/${INTEREST_ID}` } },
      [`DELETE /contacts/42/interest-subscriptions/${INTEREST_ID}`]: noContent,
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const add = await callJson(client, "flexmail_add_contact_interest", { contact_id: 42, interest_id: INTEREST_ID });
    expect(add.data).toMatchObject({ subscribed: true, contact_id: 42, interest_id: INTEREST_ID });
    expect(fx.requests[0].body).toEqual({ interest_id: INTEREST_ID });
    const remove = await callJson(client, "flexmail_remove_contact_interest", { contact_id: 42, interest_id: INTEREST_ID });
    expect(remove.data).toEqual({ removed: true, contact_id: 42, interest_id: INTEREST_ID });
    expect(fx.requests[1].method).toBe("DELETE");
  });

  it("flexmail_submit_opt_in posts email and opt_in_form_id", async () => {
    const fx = mockFetch({ "POST /opt-ins": noContent });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const { data } = await callJson(client, "flexmail_submit_opt_in", { email: "jane@example.org", opt_in_form_id: 42, first_name: "Jane" });
    expect(data.submitted).toBe(true);
    expect(fx.requests[0].body).toEqual({ email: "jane@example.org", opt_in_form_id: 42, first_name: "Jane" });
  });

  it("flexmail_import_contacts creates the import, adds the records and starts it", async () => {
    const fx = mockFetch({
      "POST /contacts/imports": created(OTHER_UUID, `/contacts/imports/${OTHER_UUID}`),
      [`POST /contacts/imports/${OTHER_UUID}/records`]: noContent,
      [`POST /contacts/imports/${OTHER_UUID}/start`]: {
        status: 202,
        body: { status: "queued", _links: { self: { href: `/contacts/imports/${OTHER_UUID}` } } },
        headers: { Location: `/contacts/imports/${OTHER_UUID}` },
      },
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "flexmail_import_contacts", {
      records: [
        { email: "jane@example.org", language: "nl", source_ids: [7], first_name: "Jane", interest_ids: [INTEREST_ID] },
        { email: "jean@example.org", language: "fr", source_ids: [7] },
      ],
    });
    expect(isError).toBe(false);
    expect(data).toEqual({ import_id: OTHER_UUID, status: "queued", records: 2, location: `/contacts/imports/${OTHER_UUID}` });
    expect(fx.requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
      "POST /contacts/imports",
      `POST /contacts/imports/${OTHER_UUID}/records`,
      `POST /contacts/imports/${OTHER_UUID}/start`,
    ]);
    expect(fx.requests[0].body).toEqual({});
    expect(fx.requests[1].body).toEqual([
      { email: "jane@example.org", language: "nl", sources: [7], first_name: "Jane", interests: [INTEREST_ID] },
      { email: "jean@example.org", language: "fr", sources: [7] },
    ]);
  });

  it("passes open_tracking_consent through on create, opt-in and import records, and rejects other values", async () => {
    const fx = mockFetch({
      "POST /contacts": created(44, "/contacts/44"),
      "POST /opt-ins": noContent,
      "POST /contacts/imports": created(OTHER_UUID, `/contacts/imports/${OTHER_UUID}`),
      [`POST /contacts/imports/${OTHER_UUID}/records`]: noContent,
      [`POST /contacts/imports/${OTHER_UUID}/start`]: { status: 202, body: { status: "queued" } },
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    await callJson(client, "flexmail_create_contact", { email: "jane@example.org", language: "nl", source_id: 7, open_tracking_consent: "no" });
    await callJson(client, "flexmail_submit_opt_in", { email: "jean@example.org", opt_in_form_id: 42, open_tracking_consent: "yes" });
    await callJson(client, "flexmail_import_contacts", {
      records: [{ email: "jan@example.org", language: "nl", source_ids: [7], open_tracking_consent: "yes" }],
    });
    expect(fx.requests[0].body.open_tracking_consent).toBe("no");
    expect(fx.requests[1].body.open_tracking_consent).toBe("yes");
    expect(fx.requests[3].body[0].open_tracking_consent).toBe("yes");
    const before = fx.requests.length;
    const bad = await callJson(client, "flexmail_create_contact", { email: "x@example.org", language: "nl", source_id: 7, open_tracking_consent: "not_set" });
    expect(bad.isError).toBe(true);
    expect(fx.requests).toHaveLength(before);
  });

  it("flexmail_import_contacts says which import was left unstarted when a later step fails", async () => {
    const fx = mockFetch({
      "POST /contacts/imports": created(OTHER_UUID, `/contacts/imports/${OTHER_UUID}`),
      [`POST /contacts/imports/${OTHER_UUID}/records`]: noContent,
      [`POST /contacts/imports/${OTHER_UUID}/start`]: problem(409, "Conflict"),
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "flexmail_import_contacts", {
      records: [{ email: "jane@example.org", language: "nl", source_ids: [7] }],
    });
    expect(isError).toBe(true);
    expect(data.error).toContain(`Import ${OTHER_UUID} was created but not started.`);
    expect(data.error).toMatch(/HTTP 409: Conflict/);
  });

  it("creates and updates an interest", async () => {
    const fx = mockFetch({
      "POST /interests": created(INTEREST_ID, `/interests/${INTEREST_ID}`),
      [`PATCH /interests/${INTEREST_ID}`]: noContent,
    });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const made = await callJson(client, "flexmail_create_interest", { name: "Programming", visibility: "public", label: "Programming" });
    expect(made.data).toEqual({ created: true, id: INTEREST_ID, location: `/interests/${INTEREST_ID}` });
    expect(fx.requests[0].body).toEqual({ name: "Programming", visibility: "public", label: "Programming" });
    const comma = await callJson(client, "flexmail_create_interest", { name: "Web, Development", visibility: "public" });
    expect(comma.isError).toBe(true);
    const upd = await callJson(client, "flexmail_update_interest", { id: INTEREST_ID, name: "Web Development" });
    expect(upd.data).toEqual({ updated: true, id: INTEREST_ID, changed: ["name"] });
    expect(fx.requests).toHaveLength(2);
  });

  it("creates and deletes a webhook; only https targets pass", async () => {
    const fx = mockFetch({ "POST /webhooks": created(OTHER_UUID, `/webhooks/${OTHER_UUID}`), [`DELETE /webhooks/${OTHER_UUID}`]: noContent });
    const client = await connect(makeFlexmail(fx.impl, { allowWrite: true }));
    const http = await callJson(client, "flexmail_create_webhook", { event_name: "contact.created", target_url: "http://example.org/hook" });
    expect(http.isError).toBe(true);
    expect(fx.requests).toHaveLength(0);
    const made = await callJson(client, "flexmail_create_webhook", { event_name: "contact.created", target_url: "https://example.org/webhook-receiver" });
    expect(made.data).toEqual({ created: true, id: OTHER_UUID, location: `/webhooks/${OTHER_UUID}` });
    expect(fx.requests[0].body).toEqual({ event_name: "contact.created", target_url: "https://example.org/webhook-receiver" });
    expect((await callJson(client, "flexmail_delete_webhook", { id: OTHER_UUID })).data).toEqual({ deleted: true, id: OTHER_UUID });
  });
});
