import { describe, expect, it } from "vitest";
import { Op, WinbooksClient, MemoryTokenStore, buildCriteria, cond, convertDates, parseWinbooksDate, typeName } from "../src/client.js";
import { FOLDER, HOST, NOW, criteriaRoute, getRoute, makeClient, reply, tokenResponse } from "./fake.js";

describe("dates", () => {
  it("converts Microsoft JSON dates", () => {
    // sample values from the "accounting transactions" examples page
    expect(parseWinbooksDate("/Date(1489536000000)/")).toBe("2017-03-15");
    expect(parseWinbooksDate("/Date(1520982000000+0100)/")).toBe("2018-03-14");
    expect(parseWinbooksDate("/Date(1521028391000)/")).toBe("2018-03-14T11:53:11Z");
    expect(parseWinbooksDate("2018-01-01")).toBeUndefined();
    expect(convertDates({ a: [{ BookDate: "/Date(1489536000000)/", n: 1, x: null }] })).toEqual({ a: [{ BookDate: "2017-03-15", n: 1, x: null }] });
  });
});

describe("criteria", () => {
  it("builds the documented ExecuteCriteria body", () => {
    const body = buildCriteria({
      entityType: typeName("Accounting", "GLTrans"),
      joins: [
        { alias: "header", type: typeName("Accounting", "GLTransHeader"), foreignKey: "GLTransHeader_Id" },
        { alias: "jnl", type: typeName("Accounting", "Journal"), foreignKey: "Journal_Id", owner: "header" },
        { alias: "sup", type: typeName("", "Supplier"), foreignKey: "Supplier_Id", left: true },
      ],
      conditions: [cond(Op.Ge, "header.BookDate", "2018-01-01T00:00:00")],
      select: ["Amount"],
      orderBy: [{ property: "header.BookDate" }],
      maxResult: 5,
    });
    expect(body).toEqual({
      EntityType: "Winbooks.TORM.OM.Accounting.GLTrans, Winbooks.TORM.OM",
      Alias: "this",
      Association: {
        header: { AliasName: "header", Type: "Winbooks.TORM.OM.Accounting.GLTransHeader, Winbooks.TORM.OM", JoinType: 1, LeftProperty: "Id", RightProperty: "GLTransHeader_Id" },
        jnl: { OwnerAlias: "header", AliasName: "jnl", Type: "Winbooks.TORM.OM.Accounting.Journal, Winbooks.TORM.OM", JoinType: 1, LeftProperty: "Id", RightProperty: "Journal_Id" },
        sup: { AliasName: "sup", Type: "Winbooks.TORM.OM.Supplier, Winbooks.TORM.OM", JoinType: 2, LeftProperty: "Id", RightProperty: "Supplier_Id" },
      },
      Conditions: [{ Operator: 3, PropertyName: "header.BookDate", OtherPropertyName: "", Values: ["2018-01-01T00:00:00"] }],
      ProjectionsList: [{ PropertyName: "Amount", Operator: 22 }],
      Orders: [{ PropertyName: "header.BookDate", Alias: null, Projections: null, Ascending: true }],
      Params: {},
      FirstResult: -1,
      MaxResult: 5,
      ResultState: 0,
    });
  });
});

describe("tokens", () => {
  it("trades the exchange token the documented way and sends the bearer token", async () => {
    const { client, calls, store } = makeClient(
      {
        "POST /OAuth20/Token": () => tokenResponse(1),
        [getRoute("Customer", "SARA")]: () => ({ Code: "SARA", Created: "/Date(1489536000000)/" }),
      },
      null,
    );
    const c = await client.getOne("Customer", "SARA", { maxLevel: 3 });
    expect(c).toEqual({ Code: "SARA", Created: "2017-03-15" });
    const [token, get] = calls;
    expect(token.url).toBe(`${HOST}/OAuth20/Token`);
    expect(token.headers.Authorization).toBe(`Basic ${Buffer.from("integration@example.test").toString("base64")}`);
    expect(token.headers.Accept).toBe("application/json");
    expect(token.body).toEqual({ grant_type: "exchange_token", code: "exchange-token-synthetic" });
    expect(get.url).toBe(`${HOST}/app/Customer/SARA/Folder/${FOLDER}?maxLevel=3`);
    expect(get.headers.Authorization).toBe("Bearer access-1");
    // "900" seconds, renewed one minute early
    expect(store.tokens).toEqual({ access_token: "access-1", refresh_token: "refresh-1", expires_at: NOW + 840_000 });
  });

  it("renews with the refresh token when the access token expired", async () => {
    const { client, calls } = makeClient(
      { "POST /OAuth20/Token": () => tokenResponse(2), [getRoute("GLAccount", "400000")]: () => ({ Code: "400000" }) },
      { access_token: "old", refresh_token: "refresh-1", expires_at: NOW - 1 },
    );
    await client.getOne("GLAccount", "400000");
    expect(calls[0].body).toEqual({ grant_type: "refresh_token", code: "refresh-1" });
    expect(calls[1].headers.Authorization).toBe("Bearer access-2");
  });

  it("logs in again with the exchange token when the refresh token is rejected", async () => {
    const { client, calls } = makeClient(
      {
        "POST /OAuth20/Token": [() => reply(400, { error: "invalid_grant" }), () => tokenResponse(3)],
        [getRoute("GLAccount", "400000")]: () => ({ Code: "400000" }),
      },
      { access_token: "old", refresh_token: "stale", expires_at: NOW - 1 },
    );
    await client.getOne("GLAccount", "400000");
    expect(calls.map((c) => c.body.grant_type)).toEqual(["refresh_token", "exchange_token", undefined]);
  });

  it("renews once after a 401 and repeats the request", async () => {
    const { client, calls } = makeClient({
      "POST /OAuth20/Token": () => tokenResponse(2),
      [getRoute("GLAccount", "400000")]: [() => reply(401, "expired"), () => ({ Code: "400000" })],
    });
    expect(await client.getOne("GLAccount", "400000")).toEqual({ Code: "400000" });
    expect(calls.map((c) => c.headers.Authorization?.split(" ")[0])).toEqual(["Bearer", "Basic", "Bearer"]);
    expect(calls[2].headers.Authorization).toBe("Bearer access-2");
  });

  it("reports a failed login with status and the vendor's message", async () => {
    const { client } = makeClient({ "POST /OAuth20/Token": () => reply(401, { error: "invalid exchange token" }) }, null);
    await expect(client.getOne("Customer", "X")).rejects.toThrow(/exchange_token.*401.*invalid exchange token/);
  });

  it("names the missing settings", async () => {
    const client = new WinbooksClient({ host: "", email: "", exchangeToken: "", store: new MemoryTokenStore() });
    await expect(client.accessToken()).rejects.toThrow(/WINBOOKS_API_HOST, WINBOOKS_EMAIL, WINBOOKS_EXCHANGE_TOKEN/);
  });
});

describe("requests", () => {
  it("returns upstream errors with status and body, without retrying a 4xx", async () => {
    const { client, calls } = makeClient({ [getRoute("Customer", "NOPE")]: () => reply(404, "Customer NOPE not found") });
    await expect(client.getOne("Customer", "NOPE")).rejects.toThrow("WinBooks GET /app/Customer/NOPE/Folder/DEMO_FOLDER failed (404): Customer NOPE not found");
    expect(calls).toHaveLength(1);
  });

  it("retries reads on 5xx but never writes", async () => {
    const read = makeClient({ [criteriaRoute("Customers")]: [() => reply(500, "boom"), () => []] });
    expect(await read.client.query("Customer", { entityType: typeName("", "Customer") })).toEqual([]);
    expect(read.sleeps).toEqual([1000]);

    const write = makeClient({ [`POST /app/Customer/NEW/Folder/${FOLDER}`]: () => reply(500, "boom") });
    await expect(write.client.request("POST", "Customer/NEW", { body: {}, write: true })).rejects.toThrow(/\(500\): boom/);
    expect(write.calls).toHaveLength(1);
  });

  it("follows the ContinuePath header until the result is complete", async () => {
    const route = `GET /app/Customers/Folder/${FOLDER}`;
    const { client, calls } = makeClient({
      [route]: [
        () => reply(200, [{ Id: "a", Code: "A", Lines: [{ Id: "l1" }] }], { ContinuePath: "6|ListC[1]" }),
        () => reply(200, [{ Id: "a", Lines: [{ Id: "l2" }] }, { Id: "b", Code: "B" }], { ContinuePath: "7|ListC[2]" }),
        () => reply(200, [{ Id: "c", Code: "C" }]),
      ],
    });
    const all = await client.request("GET", "Customers", { maxLevel: 2 });
    expect(all).toEqual([{ Id: "a", Code: "A", Lines: [{ Id: "l1" }, { Id: "l2" }] }, { Id: "b", Code: "B" }, { Id: "c", Code: "C" }]);
    expect(calls.map((c) => c.headers.ContinuePath)).toEqual([undefined, "6|ListC[1]", "7|ListC[2]"]);
  });

  it("merges chunks on the upper-case ID key used in the documented chunking example", async () => {
    const route = `GET /app/Customers/Folder/${FOLDER}`;
    const { client } = makeClient({
      [route]: [
        () => reply(200, [{ type: "A", ID: "A6", ListC: [{ type: "C", ID: "C0" }, { type: "C", ID: "C1" }] }], { ContinuePath: "6|ListC[1]" }),
        () => reply(200, [{ type: "A", ID: "A6", ListC: [{ type: "C", ID: "C2" }] }]),
      ],
    });
    const all = await client.request("GET", "Customers", { maxLevel: 2 });
    expect(all).toEqual([{ type: "A", ID: "A6", ListC: [{ type: "C", ID: "C0" }, { type: "C", ID: "C1" }, { type: "C", ID: "C2" }] }]);
  });

  it("treats an empty criteria answer as no results and needs a folder", async () => {
    const { client } = makeClient({ [criteriaRoute("Customers")]: () => undefined });
    expect(await client.query("Customer", { entityType: typeName("", "Customer") })).toEqual([]);
    const noFolder = new WinbooksClient({ host: HOST, email: "a@example.test", exchangeToken: "x", store: new MemoryTokenStore() });
    expect(() => noFolder.folder()).toThrow(/WINBOOKS_FOLDER/);
    expect(noFolder.folder("OTHER")).toBe("OTHER");
  });
});
