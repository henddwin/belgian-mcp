import { describe, expect, it } from "vitest";
import { orderToBody } from "../src/tools.js";
import { callJson, connect, fixture, makeClient, mockFetch } from "./helpers.js";

describe("read tools", () => {
  it("douano_list_stock_items maps arguments to Douano filters", async () => {
    const f = mockFetch({ "GET /api/public/v1/stock/items": fixture("stock-items") });
    const client = await connect(makeClient(f.impl));
    const { isError, data } = await callJson(client, "douano_list_stock_items", { product_id: 7, in_stock: true });
    expect(isError).toBe(false);
    expect(data.result.data[0].lot_number).toBe("LOT-2026-0001");
    const q = f.requests[0].url.searchParams;
    expect(q.get("filter_by_product")).toBe("7");
    expect(q.get("filter_by_in_stock")).toBe("true");
  });

  it("douano_search_companies passes filters and page", async () => {
    const f = mockFetch({ "GET /api/public/v1/core/companies": { result: { data: [] } } });
    const client = await connect(makeClient(f.impl));
    await callJson(client, "douano_search_companies", { filter: "bar", is_customer: true, updated_since: "2026-01-01", page: 3 });
    const q = f.requests[0].url.searchParams;
    expect(q.get("filter")).toBe("bar");
    expect(q.get("filter_by_is_customer")).toBe("true");
    expect(q.get("filter_by_updated_since")).toBe("2026-01-01");
    expect(q.get("page")).toBe("3");
  });

  it("douano_get_endpoint rejects paths outside the Public API", async () => {
    const client = await connect(makeClient(mockFetch({}).impl));
    const { isError } = await callJson(client, "douano_get_endpoint", { path: "/oauth/token" });
    expect(isError).toBe(true);
  });

  it("write tools are not callable without DOUANO_ALLOW_WRITE=1", async () => {
    const client = await connect(makeClient(mockFetch({}).impl));
    const { isError } = await callJson(client, "douano_create_sales_order", { company_id: 1, date: "2026-12-01", ordered_items: [{ product_id: 7, quantity: 1 }] });
    expect(isError).toBe(true);
    const list = await client.listTools();
    expect(list.tools.every((t) => !t.description?.startsWith("Writes:"))).toBe(true);
  });
});

describe("write tools (DOUANO_ALLOW_WRITE=1)", () => {
  it("every write tool description starts with 'Writes:'", async () => {
    const client = await connect(makeClient(mockFetch({}).impl, { allowWrite: true }));
    const { tools } = await client.listTools();
    const writes = tools.filter((t) => /^douano_(create|update|confirm|post)_/.test(t.name));
    expect(writes.length).toBe(6);
    for (const t of writes) expect(t.description).toMatch(/^Writes:/);
  });

  it("douano_update_sales_order resubmits the current order with entity_version and only changes what is passed", async () => {
    const f = mockFetch({
      "GET /api/public/v1/trade/sales-orders/501": fixture("sales-order"),
      "POST /api/public/v1/trade/sales-orders/501": (r) => ({ result: { id: 501, ...r.body } }),
    });
    const client = await connect(makeClient(f.impl, { allowWrite: true }));
    const { isError } = await callJson(client, "douano_update_sales_order", { id: 501, note: "Changed" });
    expect(isError).toBe(false);
    const body = f.requests[1].body;
    expect(body.entity_version).toBe(4);
    expect(body.note).toBe("Changed");
    expect(body.company).toEqual({ id: 12 });
    expect(body.ordered_items).toEqual([{ product: { id: 7 }, quantity: 24 }]);
    expect(body.labels).toEqual([{ id: 2, name: "Horeca" }]);
  });

  it("douano_confirm_sales_order posts to the confirm endpoint", async () => {
    const f = mockFetch({
      "GET /api/public/v1/trade/sales-orders/501": fixture("sales-order"),
      "POST /api/public/v1/trade/sales-orders/confirm/501": { result: { id: 501 } },
    });
    const client = await connect(makeClient(f.impl, { allowWrite: true }));
    const { isError } = await callJson(client, "douano_confirm_sales_order", { id: 501 });
    expect(isError).toBe(false);
    expect(f.requests[1].url.pathname).toBe("/api/public/v1/trade/sales-orders/confirm/501");
  });

  it("orderToBody drops read-only fields", () => {
    const body = orderToBody((fixture("sales-order") as any).result);
    expect(body).not.toHaveProperty("id");
    expect(body.address).toEqual({ id: 33 });
  });
});
