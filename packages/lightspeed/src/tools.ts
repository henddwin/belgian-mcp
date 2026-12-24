// Tool definitions. Every endpoint, parameter and response field used here comes from the official OpenAPI
// reference at https://api-portal.lsk.lightspeed.app/api-reference (file /openapi/public.json), read December 2026.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LightspeedError, type LightspeedClient } from "./client.js";

type Json = Record<string, any>;

export interface ToolOptions {
  allowWrite: boolean;
  /** today's date as YYYY-MM-DD, injectable for tests */
  today?: () => string;
}

export interface ToolSpec {
  name: string;
  write: boolean;
  summary: string;
}

const LOOKUP_TTL = 5 * 60_000;
/** Extra objects asked on every sales request. `consumer` (customer personal data) is only added on request. */
const SALES_INCLUDE = ["staff", "table", "payments", "revenue_center", "account_profile"];
const MAX_SUMMARY_DAYS = 62;

// ---------- small helpers ----------

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

function fail(e: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] };
}

function brusselsToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
}

function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0)) delete o[k];
  }
  return o;
}

/** Amounts arrive as decimal strings ("11.00"). Missing or empty counts as 0. */
export function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v !== "string" || v.trim() === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/** Every calendar date from `from` to `to`, both included. */
export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** "2026-11-10" -> "2026-11-10T00:00:00Z" (or 23:59:59Z); values that already carry a time pass through. */
function toInstant(d: string, endOfDay = false): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T${endOfDay ? "23:59:59" : "00:00:00"}Z` : d;
}

function lineGross(l: Json): number {
  return num(l.totalNetAmountWithTax);
}

// ---------- slim mappers (keep answers small) ----------

function slimLine(l: Json) {
  return clean({
    id: l.id,
    parent_line_id: l.parentLineId,
    name: l.nameOverride || l.name,
    sku: l.sku,
    item_id: l.itemId,
    quantity: num(l.quantity),
    amount_incl_vat: round2(lineGross(l)),
    amount_excl_vat: round2(num(l.totalNetAmountWithoutTax)),
    vat_amount: round2(num(l.taxAmount)),
    vat_rate_percentage: l.taxRatePercentage !== undefined ? num(l.taxRatePercentage) : undefined,
    vat_code: l.taxCode,
    menu_list_price: l.menuListPrice !== undefined ? num(l.menuListPrice) : undefined,
    discount_amount: num(l.totalDiscountAmount) ? round2(num(l.totalDiscountAmount)) : undefined,
    discount_name: l.discountName || l.accountDiscountName,
    service_charge: num(l.serviceCharge) ? round2(num(l.serviceCharge)) : undefined,
    accounting_group: l.accountingGroup?.name,
    statistic_group: l.statisticGroup,
    staff: l.staffName,
    // v2 sales use timeOfSale; GET saleByExternalReference documents timeofSale
    time_of_sale: l.timeOfSale ?? l.timeofSale,
    void_reason: l.voidReason,
  });
}

function slimPayment(p: Json) {
  return clean({
    method_code: p.code,
    method: p.description,
    amount: round2(num(p.netAmountWithTax)),
    tip: num(p.tip) ? round2(num(p.tip)) : undefined,
    surcharge: num(p.surcharge) ? round2(num(p.surcharge)) : undefined,
    cash_rounding: num(p.roundingAmount) ? round2(num(p.roundingAmount)) : undefined,
    currency: p.currency,
    type: p.type,
    payment_id: p.fiscId,
    paid_at: p.fiscDate,
    staff: p.staffName,
    external_reference: p.externalReference,
    consumer: p.consumer,
  });
}

function slimSale(s: Json, withLines: boolean) {
  const lines: Json[] = s.salesLines ?? [];
  return clean({
    account_id: s.accountFiscId,
    receipt_id: s.receiptId,
    type: s.type,
    cancelled: s.cancelled || undefined,
    opened_at: s.timeOfOpening ?? s.timeofOpening,
    closed_at: s.timeClosed ?? s.timeofCloseAndPaid,
    table: s.tableName ?? s.tableNumber,
    staff: s.ownerName,
    covers: s.nbCovers,
    dine_in: s.dineIn,
    order_profile: s.accountProfileCode,
    device: s.deviceName,
    total_incl_vat: round2(lines.reduce((sum, l) => sum + lineGross(l), 0)),
    total_excl_vat: round2(lines.reduce((sum, l) => sum + num(l.totalNetAmountWithoutTax), 0)),
    line_count: lines.length,
    payments: (s.payments ?? []).map(slimPayment),
    initial_account_id: s.source?.initialAccountId,
    previous_account_id: s.source?.previousAccountId,
    external_references: s.externalReferences,
    void_reason: s.voidReason,
    lines: withLines ? lines.map(slimLine) : undefined,
  });
}

function slimItem(i: Json) {
  return clean({
    id: i.id,
    name: i.name,
    docket_name: i.docketName,
    sku: i.sku,
    active: i.active,
    item_type: i.itemType,
    barcode: i.barcode,
    barcodes: i.barcodes,
    accounting_group_id: i.accountingGroup?.id,
    accounting_group: i.accountingGroup?.name,
    statistic_groups: i.statisticGroups,
    cost_price: i.costPrice,
    prices: i.prices,
    price_mode: i.priceMode,
    sharing_type: i.sharingType,
    inventory_source: i.inventorySource,
    stock_management_disabled: i.disabled,
    content: i.contentValue !== undefined ? clean({ value: i.contentValue, unit: i.contentUom, dimension: i.contentDimension }) : undefined,
  });
}

// ---------- sales summary ----------

interface Bucket {
  [key: string]: Json;
}

function bump(b: Bucket, key: string, seed: Json, add: Record<string, number>) {
  const row = (b[key] ??= { ...seed, ...Object.fromEntries(Object.keys(add).map((k) => [k, 0])) });
  for (const [k, v] of Object.entries(add)) row[k] += v;
}

function finish(b: Bucket, sortKey: string, digits: Record<string, 2 | 3> = {}): Json[] {
  return Object.values(b)
    .map((row) => {
      for (const [k, v] of Object.entries(row)) if (typeof v === "number") row[k] = digits[k] === 3 ? round3(v) : round2(v);
      return row;
    })
    .sort((x, y) => Math.abs(y[sortKey]) - Math.abs(x[sortKey]));
}

/**
 * Plain sums over the records the Financial API returns. Nothing is filtered out: records of every `type`
 * (SALE, VOID, REFUND, ...) are added with the sign the API gives them, and `by_type` shows what went in.
 */
export function summarizeSales(sales: Json[]) {
  let gross = 0;
  let net = 0;
  let vat = 0;
  let discounts = 0;
  let serviceCharge = 0;
  let covers = 0;
  let paid = 0;
  let tips = 0;
  let cashRounding = 0;
  let cancelled = 0;
  let currency: string | undefined;
  const byType: Bucket = {};
  const byVat: Bucket = {};
  const byGroup: Bucket = {};
  const byMethod: Bucket = {};

  for (const s of sales) {
    let saleGross = 0;
    if (s.cancelled) cancelled++;
    covers += num(s.nbCovers);
    for (const l of (s.salesLines ?? []) as Json[]) {
      const g = lineGross(l);
      const n = num(l.totalNetAmountWithoutTax);
      const t = num(l.taxAmount);
      currency ??= l.currency;
      saleGross += g;
      gross += g;
      net += n;
      vat += t;
      discounts += num(l.totalDiscountAmount);
      serviceCharge += num(l.serviceCharge);
      const rate = l.taxRatePercentage !== undefined && l.taxRatePercentage !== "" ? num(l.taxRatePercentage) : undefined;
      bump(byVat, `${l.taxCode ?? ""}|${rate ?? ""}`, clean({ vat_code: l.taxCode, vat_rate_percentage: rate }), {
        excl_vat: n,
        vat: t,
        incl_vat: g,
      });
      const group = l.accountingGroup ?? {};
      bump(byGroup, String(group.accountingGroupId ?? group.name ?? "none"), clean({ accounting_group_id: group.accountingGroupId, accounting_group: group.name ?? "(none)", code: group.code }), {
        quantity: num(l.quantity),
        excl_vat: n,
        incl_vat: g,
      });
    }
    bump(byType, s.type ?? "UNKNOWN", { type: s.type ?? "UNKNOWN" }, { count: 1, incl_vat: saleGross });
    for (const p of (s.payments ?? []) as Json[]) {
      const amount = num(p.netAmountWithTax);
      currency ??= p.currency;
      paid += amount;
      tips += num(p.tip);
      cashRounding += num(p.roundingAmount);
      bump(byMethod, String(p.code ?? p.description ?? "unknown"), clean({ method_code: p.code, method: p.description }), {
        count: 1,
        amount,
        tips: num(p.tip),
      });
    }
  }

  return clean({
    currency,
    record_count: sales.length,
    cancelled_count: cancelled,
    covers: round2(covers),
    total_incl_vat: round2(gross),
    total_excl_vat: round2(net),
    total_vat: round2(vat),
    total_discounts: round2(discounts),
    total_service_charge: round2(serviceCharge),
    total_paid: round2(paid),
    total_tips: round2(tips),
    total_cash_rounding: round2(cashRounding),
    by_type: finish(byType, "count"),
    vat_breakdown: finish(byVat, "incl_vat"),
    by_accounting_group: finish(byGroup, "incl_vat", { quantity: 3 }),
    by_payment_method: finish(byMethod, "amount"),
  });
}

// ---------- shared schemas ----------

const locationId = z
  .string()
  .regex(/^\d+$/, "Digits only")
  .optional()
  .describe("businessLocationId (digits). Omit to use LIGHTSPEED_BUSINESS_LOCATION_ID, or the only location the login can see. Get ids from lightspeed_list_businesses.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const instant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, "Use ISO 8601 with an offset, e.g. 2026-12-01T05:00:00+01:00");
const limit = (def: number, max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Max results to return (default ${def}, max ${max})`);

// ---------- registration ----------

export const TOOL_SPECS: ToolSpec[] = [];

export function registerTools(server: McpServer, client: LightspeedClient, opts: ToolOptions): string[] {
  const today = opts.today ?? brusselsToday;
  const registered: string[] = [];

  function tool<S extends z.ZodRawShape>(
    name: string,
    write: boolean | "destructive",
    summary: string,
    description: string,
    shape: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    const isWrite = write !== false;
    if (!TOOL_SPECS.some((t) => t.name === name)) TOOL_SPECS.push({ name, write: isWrite, summary });
    if (isWrite && !opts.allowWrite) return;
    const desc = isWrite ? `Writes: ${description}` : description;
    server.registerTool(
      name,
      {
        description: desc,
        inputSchema: shape as any,
        annotations: isWrite
          ? { readOnlyHint: false, destructiveHint: write === "destructive", openWorldHint: true }
          : { readOnlyHint: true, openWorldHint: true },
      },
      (async (args: any) => {
        try {
          return ok(await handler(args));
        } catch (e) {
          return fail(e);
        }
      }) as any,
    );
    registered.push(name);
  }

  // ----- lookups -----

  const businesses = () =>
    client.cached("businesses", LOOKUP_TTL, async () => {
      const res = await client.get("/f/data/businesses");
      return ((res?._embedded?.businessList ?? []) as Json[]).map((b) => ({
        business_id: b.businessId,
        name: b.businessName,
        currency: b.currencyCode,
        locations: ((b.businessLocations ?? []) as Json[]).map((l) =>
          clean({ business_location_id: String(l.blID), name: l.blName, country: l.country, timezone: l.timezone }),
        ),
      }));
    });

  /** The location to query: the argument, else the configured default, else the single location of the login. */
  async function resolveLocation(given?: string): Promise<string> {
    if (given) return given;
    if (client.defaultBusinessLocationId) return client.defaultBusinessLocationId;
    const all = (await businesses()).flatMap((b) => b.locations.map((l) => ({ ...l, business: b.name })));
    if (all.length === 1) return all[0].business_location_id;
    if (all.length === 0) throw new LightspeedError("This Lightspeed login has access to no business location.");
    throw new LightspeedError(
      `This login can see ${all.length} business locations. Pass business_location_id, one of: ` +
        all.map((l) => `${l.business_location_id} (${l.name})`).join(", "),
    );
  }

  function include(withConsumer?: boolean): string {
    return (withConsumer ? [...SALES_INCLUDE, "consumer"] : SALES_INCLUDE).join(",");
  }

  async function salesOfDay(loc: string, date: string, withConsumer = false) {
    const res = await client.get(`/f/v2/business-location/${loc}/sales-daily`, { date, include: include(withConsumer) });
    return {
      sales: (res?.sales ?? []) as Json[],
      dataComplete: res?.dataComplete as boolean | undefined,
      nextStartOfDay: res?.nextStartOfDayAsIso8601 as string | undefined,
    };
  }

  function checkRange(from: string, to: string): string[] {
    if (from > to) throw new LightspeedError(`from (${from}) is after to (${to}).`);
    const days = eachDate(from, to);
    if (days.length > MAX_SUMMARY_DAYS) {
      throw new LightspeedError(
        `The period ${from} to ${to} is ${days.length} days. This tool reads one business day per request and takes at most ${MAX_SUMMARY_DAYS} days per call. Split the period into smaller parts.`,
      );
    }
    return days;
  }

  // ===================== READ TOOLS =====================

  tool(
    "lightspeed_list_businesses",
    false,
    "Businesses and business locations (restaurants) the login can see. Use first to check the connection.",
    "Returns every business the Lightspeed login can see, with its currency and its business locations (id, name, country, time zone), plus the environment (production or trial) and the scopes of the stored token. Use it first to check the connection and to find the business_location_id that every other tool needs.",
    {},
    async () => ({
      environment: client.environment,
      granted_scopes: await client.grantedScopes(),
      default_business_location_id: client.defaultBusinessLocationId,
      businesses: await businesses(),
    }),
  );

  tool(
    "lightspeed_get_day_summary",
    false,
    "One business day: turnover incl./excl. VAT, VAT per rate, per accounting group, per payment method, tips, covers.",
    "Returns the totals of one business day for one location: turnover including and excluding VAT, VAT per rate, turnover per accounting group, payments per method with tips and cash rounding, discounts, covers and the number of records per transaction type. `data_complete` is false while the day is still open or not fully synced. A business day runs from the location's start-of-day hour to the next, so late-night sales belong to the day the shift started. Totals are plain sums of what the Financial API returns; they are not the certified fiscal (GKS/FDM) day report. Use this for 'what did we sell today/yesterday' and for the daily booking of takings.",
    {
      business_location_id: locationId,
      date: day.optional().describe("Business day, YYYY-MM-DD. Default: today (Europe/Brussels)."),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const date = a.date ?? today();
      const d = await salesOfDay(loc, date);
      return {
        business_location_id: loc,
        date,
        data_complete: d.dataComplete,
        next_start_of_day: d.nextStartOfDay,
        ...summarizeSales(d.sales),
      };
    },
  );

  tool(
    "lightspeed_get_sales_summary",
    false,
    "A period (up to 62 days): totals per day plus VAT, accounting group and payment method breakdown for the whole period.",
    `Returns the same totals as lightspeed_get_day_summary for a period of up to ${MAX_SUMMARY_DAYS} business days: one line per day (turnover incl./excl. VAT, VAT, paid, tips, covers, records) and the period breakdown of VAT per rate, turnover per accounting group and payments per method. It makes one request per day, so a month takes about 30 requests. Use it for weekly or monthly turnover, for the quarterly VAT return figures per rate, and to compare days. Days listed in \`incomplete_days\` were not complete when read.`,
    {
      business_location_id: locationId,
      from: day.describe("First business day, YYYY-MM-DD"),
      to: day.describe("Last business day (included), YYYY-MM-DD"),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const all: Json[] = [];
      const perDay: Json[] = [];
      const incomplete: string[] = [];
      for (const date of checkRange(a.from, a.to)) {
        const d = await salesOfDay(loc, date);
        all.push(...d.sales);
        if (d.dataComplete === false) incomplete.push(date);
        const s = summarizeSales(d.sales);
        perDay.push({
          date,
          records: s.record_count,
          covers: s.covers,
          total_incl_vat: s.total_incl_vat,
          total_excl_vat: s.total_excl_vat,
          total_vat: s.total_vat,
          total_paid: s.total_paid,
          total_tips: s.total_tips,
        });
      }
      return { business_location_id: loc, from: a.from, to: a.to, incomplete_days: incomplete, ...summarizeSales(all), per_day: perDay };
    },
  );

  tool(
    "lightspeed_list_top_items",
    false,
    "Best sellers of a day or period: quantity and turnover per item.",
    `Returns the items sold in a period of up to ${MAX_SUMMARY_DAYS} business days, with quantity, turnover including and excluding VAT, and the accounting group, sorted by turnover or by quantity. Items are grouped by SKU (by name when a line has no SKU). Use it for 'what sells best', menu engineering and checking how a new dish performs.`,
    {
      business_location_id: locationId,
      from: day.describe("First business day, YYYY-MM-DD"),
      to: day.optional().describe("Last business day (included). Default: same as from."),
      sort_by: z.enum(["revenue", "quantity"]).optional().describe("Default: revenue"),
      accounting_group: z.string().optional().describe("Only items of this accounting group name, e.g. Food"),
      limit: limit(25, 500),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const to = a.to ?? a.from;
      const items: Bucket = {};
      const wanted = a.accounting_group?.toLowerCase();
      for (const date of checkRange(a.from, to)) {
        for (const s of (await salesOfDay(loc, date)).sales) {
          for (const l of (s.salesLines ?? []) as Json[]) {
            if (wanted && (l.accountingGroup?.name ?? "").toLowerCase() !== wanted) continue;
            bump(items, String(l.sku || l.name || "unknown"), clean({ sku: l.sku, name: l.name, accounting_group: l.accountingGroup?.name }), {
              quantity: num(l.quantity),
              incl_vat: lineGross(l),
              excl_vat: num(l.totalNetAmountWithoutTax),
            });
          }
        }
      }
      const rows = finish(items, a.sort_by === "quantity" ? "quantity" : "incl_vat", { quantity: 3 });
      const max = a.limit ?? 25;
      return { business_location_id: loc, from: a.from, to, item_count: rows.length, truncated: rows.length > max, items: rows.slice(0, max) };
    },
  );

  tool(
    "lightspeed_list_sales",
    false,
    "Receipts (accounts) of one business day or a time range, with totals and payments; optionally the lines.",
    "Returns individual sales records (accounts and their receipts) with type, times, table, staff, covers, totals and payments. Give `date` for one business day, or `from` (and optionally `to`) as ISO date-times to page through a time range by closing time (at most 365 days). Set `include_lines` to get the items on each receipt. `next_page_token` is returned in range mode when more records exist. Use it to look into a specific service, to find refunds and voids (filter on `type`), or to export receipts.",
    {
      business_location_id: locationId,
      date: day.optional().describe("One business day, YYYY-MM-DD. Use this or from/to. Default when both are missing: today."),
      from: instant.optional().describe("Range start (closing time), ISO 8601 with offset"),
      to: instant.optional().describe("Range end (closing time), ISO 8601 with offset. Default: now."),
      type: z
        .enum(["SALE", "VOID", "RECALL", "REFUND", "SPLIT", "UPDATE", "TRANSFER", "FLOAT", "TRANSITORY", "CROSS_BL", "CANCEL"])
        .optional()
        .describe("Only records of this transaction type"),
      include_lines: z.boolean().optional().describe("Include the sale lines (items). Default false."),
      include_consumer: z.boolean().optional().describe("Include customer details on payments (personal data). Default false."),
      page_token: z.string().optional().describe("Range mode: next_page_token of the previous call"),
      limit: limit(50, 500),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const max = a.limit ?? 50;
      const match = (s: Json) => !a.type || s.type === a.type;
      if (a.from) {
        if (a.date) throw new LightspeedError("Give either date or from/to, not both.");
        const out: Json[] = [];
        let token = a.page_token;
        let more = false;
        for (;;) {
          const res = await client.get(`/f/v2/business-location/${loc}/sales`, {
            from: a.from,
            to: a.to,
            include: include(a.include_consumer),
            pageSize: 100,
            nextPageToken: token,
          });
          const page = (res?.sales ?? []) as Json[];
          out.push(...page.filter(match));
          token = res?.nextPageToken || undefined;
          if (!token || page.length === 0) break;
          if (out.length >= max) {
            more = true;
            break;
          }
        }
        return clean({
          business_location_id: loc,
          from: a.from,
          to: a.to,
          count: out.length,
          // whole pages are returned, so nothing between this answer and the next page is skipped
          next_page_token: more ? token : undefined,
          sales: out.map((s) => slimSale(s, a.include_lines ?? false)),
        });
      }
      if (a.to || a.page_token) throw new LightspeedError("to and page_token only apply together with from.");
      const date = a.date ?? today();
      const d = await salesOfDay(loc, date, a.include_consumer);
      const rows = d.sales.filter(match);
      return {
        business_location_id: loc,
        date,
        data_complete: d.dataComplete,
        count: Math.min(rows.length, max),
        truncated: rows.length > max,
        sales: rows.slice(0, max).map((s) => slimSale(s, a.include_lines ?? false)),
      };
    },
  );

  tool(
    "lightspeed_get_sale",
    false,
    "One receipt with all lines, VAT and payments, by receipt or account id on a business day, or by external reference.",
    "Returns one sales record in full: every line with quantity, price, VAT rate and amount, discounts, accounting group, plus payments. Find it either by `receipt_id` or `account_id` (e.g. R65315.13 or A65315.17) together with the business `date`, or by `external_reference` (the reference an online-ordering or other integration attached to the order). Use it when someone asks about one specific ticket.",
    {
      business_location_id: locationId,
      date: day.optional().describe("Business day of the receipt, YYYY-MM-DD. Needed with receipt_id or account_id. Default: today."),
      receipt_id: z.string().optional().describe("Receipt id, e.g. R65315.13"),
      account_id: z.string().optional().describe("Account id (accountFiscId), e.g. A65315.17"),
      external_reference: z.string().optional().describe("External reference of the order"),
      include_consumer: z.boolean().optional().describe("Include customer details on payments (personal data). Default false."),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      if (a.external_reference) {
        const s = await client.get(`/f/finance/${loc}/saleByExternalReference`, { externalReferenceId: a.external_reference });
        return slimSale(s, true);
      }
      if (!a.receipt_id && !a.account_id) throw new LightspeedError("Give receipt_id, account_id or external_reference.");
      const date = a.date ?? today();
      const { sales } = await salesOfDay(loc, date, a.include_consumer);
      const hits = sales.filter((s) => (a.receipt_id && s.receiptId === a.receipt_id) || (a.account_id && s.accountFiscId === a.account_id));
      if (hits.length === 0) {
        throw new LightspeedError(`No record with ${a.receipt_id ? `receipt ${a.receipt_id}` : `account ${a.account_id}`} on business day ${date} (${sales.length} records that day).`);
      }
      return hits.length === 1 ? slimSale(hits[0], true) : { count: hits.length, sales: hits.map((s) => slimSale(s, true)) };
    },
  );

  tool(
    "lightspeed_get_aggregated_sales",
    false,
    "Lightspeed's own aggregation of sales by staff, device, tag, accounting group or statistic group.",
    "Returns sales aggregated by Lightspeed itself, grouped and nested in the order given in `group_by` (staff, device, deviceId, tag, accountingGroup, statisticGroup): total amount, service charge, discounts, tax and number of sale lines per group. Give `date` for one day, or `from` and `to` as ISO date-times (at most 365 days); with neither it covers the current business day. Use it for turnover per waiter or per device, or for long periods where the per-day summary would take too many requests.",
    {
      business_location_id: locationId,
      group_by: z
        .array(z.enum(["staff", "device", "deviceId", "tag", "accountingGroup", "statisticGroup"]))
        .min(1)
        .describe("One or more groupings, nested in this order"),
      date: day.optional().describe("Single day, YYYY-MM-DD. Not together with from/to."),
      from: instant.optional().describe("Range start, ISO 8601 with offset. Needs to."),
      to: instant.optional().describe("Range end, ISO 8601 with offset. Needs from."),
    },
    async (a) => {
      if (a.date && (a.from || a.to)) throw new LightspeedError("Give either date, or from and to, not both.");
      if (Boolean(a.from) !== Boolean(a.to)) throw new LightspeedError("from and to must be given together.");
      const loc = await resolveLocation(a.business_location_id);
      const res = await client.get(`/f/finance/${loc}/aggregatedSales`, { groupBy: a.group_by.join(","), date: a.date, from: a.from, to: a.to });
      return { business_location_id: loc, aggregated: res };
    },
  );

  tool(
    "lightspeed_list_tax_rates",
    false,
    "VAT rates configured at a location: code, name, multiplier, included or not, accounting reference.",
    "Returns the tax (VAT) rates configured for a location: system code, description, rate as a multiplier (1.21 means 21%), whether prices include the tax, and the accounting reference if one is set. Use it to map Lightspeed VAT codes to the Belgian rates (6, 12, 21%) and to ledger accounts.",
    { business_location_id: locationId },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const res = await client.get(`/f/finance/${loc}/tax-rates`);
      const rows = ((res?._embedded?.taxRateList ?? []) as Json[]).map((t) =>
        clean({
          code: t.code,
          description: t.description,
          rate_multiplier: t.rate,
          rate_percentage: typeof t.rate === "number" ? round2((t.rate - 1) * 100) : undefined,
          tax_included: t.taxIncluded,
          accounting_reference: t.accountingReference,
        }),
      );
      return { business_location_id: loc, count: rows.length, tax_rates: rows };
    },
  );

  tool(
    "lightspeed_list_payment_methods",
    false,
    "Payment methods of a location (cash, Bancontact, cards, vouchers) with code and accounting reference.",
    "Returns the payment methods configured for a location: name, system code, id and accounting reference if one is set. Use it to explain the codes in payment breakdowns and to map methods to ledger or bank accounts.",
    { business_location_id: locationId },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const res = await client.get(`/f/finance/${loc}/paymentMethods`);
      const rows = ((res?._embedded?.paymentMethodList ?? []) as Json[]).map((p) =>
        clean({ payment_method_id: p.pmId, code: p.code, name: p.name, accounting_reference: p.accountingReference }),
      );
      return { business_location_id: loc, count: rows.length, payment_methods: rows };
    },
  );

  tool(
    "lightspeed_list_accounting_groups",
    false,
    "Accounting groups of a location (Food, Drinks, ...) with id, code and statistic group.",
    "Returns the accounting groups of a location: id, name, code and statistic group. Every item belongs to one accounting group, and turnover breakdowns use them. Use it to map turnover to ledger accounts and to get the accounting_group_id needed to search, create or update items.",
    { business_location_id: locationId },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const res = await client.get(`/f/finance/${loc}/accountingGroups`);
      const rows = ((res?._embedded?.accountingGroupList ?? []) as Json[]).map((g) =>
        clean({ accounting_group_id: g.accountingGroupId, name: g.name, code: g.code, statistic_group: g.statisticGroup }),
      );
      return { business_location_id: loc, count: rows.length, accounting_groups: rows };
    },
  );

  tool(
    "lightspeed_list_payment_fees",
    false,
    "Lightspeed Payments transactions with processing, interchange and scheme fees and surcharges.",
    "Returns Lightspeed Payments card transactions for a period (at most 365 days) with status (CAPTURED, DISPUTED, PARTIALLY_REFUNDED, REFUNDED), dates, account id, and the fees: total fees, interchange fees, scheme fees and surcharge, plus fee totals per currency. Only for merchants who use Lightspeed Payments; standalone terminal payments are not included. Use it to book card processing costs and to reconcile payouts.",
    {
      business_location_id: locationId,
      from: z.string().describe("Start: YYYY-MM-DD or ISO 8601 date-time with offset"),
      to: z.string().optional().describe("End: YYYY-MM-DD or ISO 8601 date-time with offset"),
      date_type: z.enum(["CREATED", "MODIFIED"]).optional().describe("Which date the period filters on. Lightspeed's default is MODIFIED."),
      status: z.array(z.enum(["CAPTURED", "DISPUTED", "PARTIALLY_REFUNDED", "REFUNDED"])).optional().describe("Only these statuses"),
      limit: limit(200, 2000),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const max = a.limit ?? 200;
      const rows: Json[] = [];
      let offset: number | undefined = 0;
      let truncated = false;
      while (offset !== undefined) {
        const res: Json = await client.get(`/f/v2/business-location/${loc}/lightspeed-payments`, {
          from: toInstant(a.from),
          to: a.to ? toInstant(a.to, true) : undefined,
          dateType: a.date_type,
          status: a.status,
          pageSize: 100,
          offset,
        });
        const page = (res?.payments ?? []) as Json[];
        rows.push(...page);
        const next: unknown = res?.nextOffset;
        offset = typeof next === "number" && page.length > 0 && next > offset ? next : undefined;
        if (rows.length >= max && offset !== undefined) {
          truncated = true;
          break;
        }
      }
      const totals: Record<string, Record<string, number>> = {};
      const add = (kind: string, m?: Json) => {
        if (!m || m.value === undefined) return;
        const c = m.currency || "EUR";
        (totals[c] ??= {})[kind] = round2((totals[c][kind] ?? 0) + num(m.value));
      };
      const shown = rows.slice(0, max);
      for (const p of shown) {
        add("fees", p.fees);
        add("interchange_fees", p.interchangeFees);
        add("scheme_fees", p.schemeFees);
        add("surcharge", p.surcharge);
      }
      return {
        business_location_id: loc,
        count: shown.length,
        truncated: truncated || rows.length > max,
        totals_per_currency: totals,
        payments: shown.map((p) =>
          clean({
            lightspeed_payment_id: p.lightspeedPaymentId,
            account_id: p.accountFiscId,
            reference: p.reference,
            status: p.status,
            created: p.createdDate,
            captured: p.captureDate,
            modified: p.modificationDate,
            fees: p.fees,
            interchange_fees: p.interchangeFees,
            scheme_fees: p.schemeFees,
            surcharge: p.surcharge,
          }),
        ),
      };
    },
  );

  tool(
    "lightspeed_list_aborted_orders",
    false,
    "Orders where all items were removed before sending, on one business day (beta endpoint).",
    "Returns the aborted orders of one business day: orders where items were added and then all removed without being committed, with the staff member, time, total value and the removed items. This is a beta endpoint of the Financial API and may change. Use it for loss prevention and staff control questions.",
    {
      business_location_id: locationId,
      date: day.optional().describe("Business day, YYYY-MM-DD. Default: today."),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const date = a.date ?? today();
      const res = await client.get(`/f/v2/beta/business-location/${loc}/aborted-orders`, { date });
      const rows = (Array.isArray(res) ? res : []) as Json[];
      return {
        business_location_id: loc,
        date,
        count: rows.length,
        total_amount_aborted: round2(rows.reduce((s, r) => s + num(r.totalAmountAborted), 0)),
        aborted_orders: rows.map((r) =>
          clean({
            staff: r.staffName,
            time: r.timeOfAbortedOrder,
            total_amount: num(r.totalAmountAborted),
            items: ((r.abortedLineItems ?? []) as Json[]).map((i) =>
              clean({ name: i.itemName, sku: i.itemSku, quantity: num(i.itemQuantity), unit_price: num(i.itemPrice), amount: num(i.itemAmount) }),
            ),
          }),
        ),
      };
    },
  );

  tool(
    "lightspeed_search_items",
    false,
    "Items (products) of a location by name, SKU, accounting group or ids, with prices and cost price.",
    "Returns items of a location with id, name, SKU, barcodes, accounting group, prices, cost price, item type and whether the item is active. Filter by `name`, `sku`, `accounting_group_id` or a list of `item_ids`; without a filter it pages through the whole catalogue. Needs the `items` scope. Use it to check prices and cost prices, to find an item id, or to review the catalogue.",
    {
      business_location_id: locationId,
      name: z.string().min(1).max(180).optional().describe("Item name to search"),
      sku: z.string().min(1).max(32).optional().describe("Exact SKU"),
      accounting_group_id: z.string().regex(/^\d+$/).optional().describe("Only items of this accounting group"),
      item_ids: z.array(z.string().regex(/^\d+$/)).max(200).optional().describe("Specific item ids (max 200); paging is ignored"),
      active_only: z.boolean().optional().describe("Drop archived items from the answer. Default false."),
      limit: limit(100, 2000),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const max = a.limit ?? 100;
      const rows: Json[] = [];
      let truncated = false;
      const pageSize = Math.min(1000, Math.max(max, 100));
      for (let offset = 0; ; offset += pageSize) {
        const res = await client.get("/items/v1/items", {
          businessLocationId: loc,
          name: a.name,
          sku: a.sku,
          accountingGroupId: a.accounting_group_id,
          itemIds: a.item_ids,
          offset: a.item_ids ? undefined : offset,
          amount: a.item_ids ? undefined : pageSize,
        });
        // the reference declares a single item schema here; the endpoint lists items, so accept both shapes
        const page = (Array.isArray(res) ? res : res ? [res] : []) as Json[];
        rows.push(...page);
        if (a.item_ids || page.length < pageSize) break;
        if (rows.length >= max) {
          truncated = true;
          break;
        }
      }
      const kept = a.active_only ? rows.filter((i) => i.active !== false) : rows;
      return {
        business_location_id: loc,
        count: Math.min(kept.length, max),
        truncated: truncated || kept.length > max,
        items: kept.slice(0, max).map(slimItem),
      };
    },
  );

  tool(
    "lightspeed_get_item",
    false,
    "One item with prices, cost price, barcodes, accounting group and stock unit.",
    "Returns one item by id: name, docket name, SKU, barcodes, accounting group, statistic groups, all prices, cost price, price mode, item type, sharing type and stock-management unit. Needs the `items` scope. Use it before updating an item, or to answer a question about one product.",
    {
      business_location_id: locationId,
      item_id: z.string().regex(/^\d+$/).describe("Item id (digits)"),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      return slimItem(await client.get(`/items/v1/items/${a.item_id}`, { businessLocationId: loc }));
    },
  );

  tool(
    "lightspeed_list_shifts",
    false,
    "Staff shifts with clock-in and clock-out times, hours worked and declared cash tips.",
    "Returns staff shifts of a location with their clock-in and clock-out events, the hours between them, and declared cash tips, plus total hours per staff id. The period filters on the time of a shift's latest clock-in or clock-out, not on its start; without a period Lightspeed returns the last 30 days. Needs the `staff-api` scope, which Lightspeed does not list among the scopes for a merchant's own (custom) integration, so this tool may answer 403. Use it for hours worked per person and to prepare payroll input.",
    {
      business_location_id: locationId,
      from: z.string().optional().describe("Start: YYYY-MM-DD (taken as 00:00 UTC) or ISO 8601 date-time with offset"),
      to: z.string().optional().describe("End: YYYY-MM-DD (taken as 23:59:59 UTC) or ISO 8601 date-time with offset"),
      staff_id: z.string().regex(/^\d+$/).optional().describe("Only shifts of this staff id"),
      limit: limit(200, 2000),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const max = a.limit ?? 200;
      const rows: Json[] = [];
      let truncated = false;
      for (let page = 1; ; page++) {
        const res = await client.get(`/staff/v1/businessLocations/${loc}/shift`, {
          page,
          size: 200,
          startTime: a.from ? toInstant(a.from) : undefined,
          endTime: a.to ? toInstant(a.to, true) : undefined,
          staffId: a.staff_id,
        });
        const shifts = (res?.data?.shifts ?? []) as Json[];
        rows.push(...shifts);
        const totalPages = res?.page?.totalPages ?? page;
        if (shifts.length === 0 || page >= totalPages) break;
        if (rows.length >= max) {
          truncated = true;
          break;
        }
      }
      const hoursPerStaff: Record<string, number> = {};
      const shown = rows.slice(0, max).map((s) => {
        const events = ((s.events ?? []) as Json[]).slice().sort((x, y) => Date.parse(x.timestamp) - Date.parse(y.timestamp));
        let ms = 0;
        let openedAt: number | undefined;
        for (const e of events) {
          const t = Date.parse(e.timestamp);
          if (e.eventType === "CLOCK_IN") openedAt = t;
          else if (e.eventType === "CLOCK_OUT" && openedAt !== undefined) {
            ms += t - openedAt;
            openedAt = undefined;
          }
        }
        const hours = round2(ms / 3_600_000);
        hoursPerStaff[String(s.staffId)] = round2((hoursPerStaff[String(s.staffId)] ?? 0) + hours);
        return clean({
          shift_id: s.uuid,
          staff_id: s.staffId,
          clock_in: events.find((e) => e.eventType === "CLOCK_IN")?.timestamp,
          clock_out: events.filter((e) => e.eventType === "CLOCK_OUT").pop()?.timestamp,
          hours,
          still_clocked_in: openedAt !== undefined || undefined,
          declared_cash_tips: num(s.declaredCashTips) ? num(s.declaredCashTips) : undefined,
          events: events.length > 2 ? events.map((e) => ({ type: e.eventType, at: e.timestamp })) : undefined,
        });
      });
      return {
        business_location_id: loc,
        count: shown.length,
        truncated: truncated || rows.length > max,
        hours_per_staff_id: hoursPerStaff,
        shifts: shown,
      };
    },
  );

  tool(
    "lightspeed_list_staff",
    false,
    "POS users (staff) of a location: id, name, active, groups.",
    "Returns the POS users of a location with staff id, username, first and last name, whether they are active, and their user groups. Needs the `staff-api` scope, which Lightspeed does not list among the scopes for a merchant's own (custom) integration, so this tool may answer 403. Use it to turn the staff ids in shifts into names.",
    {
      business_location_id: locationId,
      active_only: z.boolean().optional().describe("Only active users. Default false."),
      limit: limit(200, 1000),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      const max = a.limit ?? 200;
      const rows: Json[] = [];
      let truncated = false;
      for (let page = 1; ; page++) {
        const res = await client.get(`/staff/v1/businessLocations/${loc}/userTypes/POS`, {
          page,
          size: 200,
          isActive: a.active_only ? true : undefined,
        });
        const staff = (res?.data?.staff ?? []) as Json[];
        rows.push(...staff);
        const totalPages = res?.page?.totalPages ?? page;
        if (staff.length === 0 || page >= totalPages) break;
        if (rows.length >= max) {
          truncated = true;
          break;
        }
      }
      return {
        business_location_id: loc,
        count: Math.min(rows.length, max),
        truncated: truncated || rows.length > max,
        staff: rows.slice(0, max).map((s) =>
          clean({
            staff_id: s.staffId,
            username: s.username,
            first_name: s.firstName,
            last_name: s.lastName,
            active: s.active,
            groups: ((s.groups ?? []) as Json[]).map((g) => g.name),
            created_on: s.createdOn,
            modified_on: s.modifiedOn,
          }),
        ),
      };
    },
  );

  // ===================== WRITE TOOLS (only with LIGHTSPEED_ALLOW_WRITE=1) =====================

  const itemBody = {
    name: z.string().min(1).describe("Item name"),
    accounting_group_id: z.string().regex(/^\d+$/).describe("Existing accounting group id (see lightspeed_list_accounting_groups)"),
    default_price: z.number().describe("Default selling price, in the location's currency"),
    docket_name: z.string().optional().describe("Name printed on the kitchen docket"),
    active: z.boolean().optional().describe("false archives the item from the menu"),
    barcode: z.string().optional(),
    barcodes: z.array(z.string()).optional(),
    cost_price: z.number().optional().describe("Cost price"),
    price_mode: z.enum(["AMOUNT", "PERCENT", "POSITIVE_OPEN_PRICE", "NEGATIVE_OPEN_PRICE"]).optional(),
  };

  const toItemBody = (loc: string, a: Json) =>
    clean({
      name: a.name,
      businessLocationId: Number(loc),
      docketName: a.docket_name,
      sku: a.sku,
      active: a.active,
      barcode: a.barcode,
      barcodes: a.barcodes,
      accountingGroupId: Number(a.accounting_group_id),
      costPrice: a.cost_price,
      defaultPrice: a.default_price,
      priceMode: a.price_mode,
    });

  tool(
    "lightspeed_create_item",
    true,
    "Create an item (product) at a location.",
    "creates a new item in the live catalogue of a business location and returns it with its new id. The item needs a name, an existing accounting group and a default price. Needs the `items` scope. It does not put the item on a POS screen or menu.",
    { business_location_id: locationId, ...itemBody, sku: z.string().optional().describe("Stock keeping unit") },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      return slimItem(await client.request("POST", "/items/v1/items", { body: toItemBody(loc, a) }));
    },
  );

  tool(
    "lightspeed_update_item",
    "destructive",
    "Update an item: name, price, cost price, accounting group, SKU, active.",
    "replaces the values of an existing item (name, SKU, accounting group, default price, and the optional fields you pass) and returns the updated item. Lightspeed requires name, SKU, accounting group and default price on every update, so read the item with lightspeed_get_item first and pass its current values for what should stay the same. A changed price applies on the POS at once. Needs the `items` scope.",
    {
      business_location_id: locationId,
      item_id: z.string().regex(/^\d+$/).describe("Item id (digits)"),
      ...itemBody,
      sku: z.string().min(1).describe("Stock keeping unit (required by Lightspeed on update)"),
    },
    async (a) => {
      const loc = await resolveLocation(a.business_location_id);
      return slimItem(await client.request("PUT", `/items/v1/items/${a.item_id}`, { body: toItemBody(loc, a) }));
    },
  );

  return registered;
}

/** Static list of every tool (read and write), for docs and mcp.json. */
export function allToolSpecs(client: LightspeedClient): ToolSpec[] {
  const fake = { registerTool: () => undefined } as unknown as McpServer;
  registerTools(fake, client, { allowWrite: true });
  return [...TOOL_SPECS];
}

export const SERVER_NAME = "belgian-mcp-lightspeed";
export const SERVER_VERSION = "0.1.0";

/** One MCP server instance with all tools registered (write tools only when allowWrite). */
export function createServer(client: LightspeedClient, opts: ToolOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Lightspeed Restaurant K-Series (restaurant POS). Everything is per business location: call lightspeed_list_businesses first for the business_location_id. " +
        "Sales are grouped per business day, which can end after midnight. Amounts are in the location's currency; Belgian prices include VAT. " +
        "Use lightspeed_get_day_summary or lightspeed_get_sales_summary for totals, lightspeed_list_sales for receipts. " +
        (opts.allowWrite ? "Write tools are enabled: confirm with the user before creating or changing an item." : "Read-only mode."),
    },
  );
  registerTools(server, client, opts);
  return server;
}
