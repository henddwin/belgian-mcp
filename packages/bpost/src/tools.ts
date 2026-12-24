import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BpostClient, BpostError, configFromEnv, escapeXml } from "./client.js";
import { STATUS_CODES } from "./status-codes.js";

export const SERVER_INFO = { name: "belgian-mcp-bpost", version: "0.1.0" };

export const INSTRUCTIONS =
  "bpost parcels for one bpost business account: Shipping Manager orders and labels, Track & Trace, pick-up points and " +
  "parcel lockers, and Belgian address validation. Each of the four services has its own credential; call " +
  "bpost_get_connection_status first to see which ones are configured. Read-only unless the operator set " +
  "BPOST_ALLOW_WRITE=1; write tools create real shipments on the account's bpost contract. Weights are grams, prices are euro cents, " +
  "domestic barcodes are 24 digits and must stay text.";

// One client per process: keeps the response cache warm across requests.
let shared: BpostClient | null = null;
export function sharedBpostClient(): BpostClient {
  if (!shared) shared = new BpostClient(configFromEnv());
  return shared;
}

export function createServer(bpost: BpostClient = sharedBpostClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, bpost);
  return server;
}

// ---------- helpers ----------

/** Text of a parsed XML node: plain string, or {"#text": ...} when it has attributes. */
export function txt(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object" && "#text" in (v as any)) return String((v as any)["#text"]).trim();
  return "";
}
export function attr(v: unknown, name: string): string {
  if (v && typeof v === "object" && `@_${name}` in (v as any)) return String((v as any)[`@_${name}`]);
  return "";
}
function num(v: unknown): number | null {
  const s = typeof v === "string" ? v.trim() : txt(v);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const orNull = (s: string) => (s === "" ? null : s);
const list = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

type Block =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

function ok(data: unknown, extra: Block[] = []) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }, ...extra] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  const status = e instanceof BpostError ? e.status : undefined;
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message, httpStatus: status }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const LOCAL = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

// ---------- normalizers (field names from the v5 XSDs and the manual's sample responses) ----------

function normalizeAddress(a: any) {
  if (!a) return null;
  return {
    streetName: orNull(txt(a.streetName)),
    number: orNull(txt(a.number) || txt(a.houseNumber)),
    box: orNull(txt(a.box)),
    postalCode: orNull(txt(a.postalCode)),
    locality: orNull(txt(a.locality) || txt(a.city)),
    countryCode: orNull(txt(a.countryCode)),
  };
}

function normalizeParty(p: any) {
  if (!p) return null;
  return {
    name: orNull(txt(p.name)),
    company: orNull(txt(p.company)),
    address: normalizeAddress(p.address),
    emailAddress: orNull(txt(p.emailAddress) || txt(p.contactDetail?.emailAddress)),
    phoneNumber: orNull(txt(p.phoneNumber) || txt(p.contactDetail?.phoneNumber)),
  };
}

export function normalizeOrder(info: any) {
  const boxes = list<any>(info.box).map((b) => {
    const scope = b.nationalBox ? "national" : b.internationalBox ? "international" : null;
    const wrapper = b.nationalBox ?? b.internationalBox ?? {};
    const method = Object.keys(wrapper).find((k) => !k.startsWith("@_") && k !== "#text") ?? null;
    const d = method ? wrapper[method] ?? {} : {};
    const pointId = txt(d.pugoId) || txt(d.parcelsDepotId);
    return {
      status: orNull(txt(b.status)),
      barcode: orNull(txt(b.barcode)),
      additionalBarcode: orNull(txt(b.additionalBarcode)),
      scope,
      deliveryMethod: method,
      product: orNull(txt(d.product)),
      options: d.options && typeof d.options === "object" ? Object.keys(d.options).filter((k) => !k.startsWith("@_")) : [],
      weightGrams: num(d.weight) ?? num(d.parcelWeight),
      receiver: d.receiver
        ? normalizeParty(d.receiver)
        : txt(d.receiverName)
          ? { name: txt(d.receiverName), company: orNull(txt(d.receiverCompany)), address: null, emailAddress: null, phoneNumber: null }
          : null,
      pickupPoint: pointId
        ? {
            id: pointId,
            name: orNull(txt(d.pugoName) || txt(d.parcelsDepotName)),
            address: normalizeAddress(d.pugoAddress ?? d.parcelsDepotAddress),
          }
        : null,
      requestedDeliveryDate: orNull(txt(d.requestedDeliveryDate)),
      sender: normalizeParty(b.sender),
      remark: orNull(txt(b.remark)),
      additionalCustomerReference: orNull(txt(b.additionalCustomerReference)),
    };
  });
  return {
    accountId: orNull(txt(info.accountId)),
    reference: orNull(txt(info.reference)),
    costCenter: orNull(txt(info.costCenter)),
    orderLines: list<any>(info.orderLine).map((l) => ({ text: orNull(txt(l.text)), nbOfItems: num(l.nbOfItems) })),
    boxes,
    boxCount: boxes.length,
    statuses: [...new Set(boxes.map((b) => b.status).filter(Boolean))],
  };
}

export function normalizeProductConfiguration(conf: any, filter: { country?: string; product?: string } = {}) {
  const country = filter.country?.toUpperCase();
  const needle = filter.product?.toLowerCase();
  const out: any[] = [];
  for (const dm of list<any>(conf.deliveryMethod)) {
    for (const p of list<any>(dm.product)) {
      const name = attr(p, "name");
      if (needle && !name.toLowerCase().includes(needle)) continue;
      const allPrices = list<any>(p.price);
      const prices = allPrices
        .filter((pr) => !country || attr(pr, "countryIso2Code") === country)
        .map((pr) => ({
          country: attr(pr, "countryIso2Code"),
          lessThan2kg: num(attr(pr, "priceLessThan2")),
          from2To5kg: num(attr(pr, "price2To5")),
          from5To10kg: num(attr(pr, "price5To10")),
          from10To20kg: num(attr(pr, "price10To20")),
          from20To30kg: num(attr(pr, "price20To30")),
        }));
      if (country && prices.length === 0) continue;
      out.push({
        deliveryMethod: orNull(attr(dm, "name")),
        product: name,
        countriesAvailable: allPrices.length,
        pricesEuroCents: prices,
        options: list<any>(p.option).map((o) => ({ name: attr(o, "name"), priceEuroCents: num(attr(o, "price")) })),
      });
    }
  }
  return out;
}

/**
 * Derived from the documented stateDescription texts (manual E.6.2): delivered to the receiver or collected in a shop.
 * "DistributedAfterBTS" (S00-S05) is not a delivery to the receiver: the manual's scan sequences (E.6.3.1) describe
 * S00 as "Parcel is delivered to sender", so it counts as returned, not delivered.
 */
export function isDelivered(description: string): boolean {
  return /^(Distributed(Normally|Checked)|DeliveredToReceiverInShop)\b/.test(description.trim());
}

/** True when the description says the parcel was delivered back to the sender (S00-S05, "DistributedAfterBTS"). */
export function isReturnedToSender(description: string): boolean {
  return /^DistributedAfterBTS\b/.test(description.trim());
}

export function trackingLink(itemCode: string, postalCode?: string | null, lang: "EN" | "NL" | "FR" = "NL"): string {
  // Format from the manual, section E.2.2.1 "Deeplink URL".
  const qs = [`itemCode=${encodeURIComponent(itemCode)}`];
  if (postalCode) qs.push(`postalCode=${encodeURIComponent(postalCode)}`);
  qs.push(`lang=${lang}`);
  return `https://track.bpost.cloud/btr/web/#/search?${qs.join("&")}`;
}

export function normalizeTracking(item: any) {
  const events = list<any>(item.stateInfo)
    .map((s) => ({
      time: orNull(txt(s.time)),
      code: orNull(txt(s.stateCode)),
      description: orNull(txt(s.stateDescription)),
    }))
    .sort((a, b) => (Date.parse(a.time ?? "") || 0) - (Date.parse(b.time ?? "") || 0));
  const latest = events.length ? events[events.length - 1] : null;
  const addressee = normalizeParty(item.addressee);
  const itemCode = txt(item.itemCode);
  const pp = item.pickupPoint;
  return {
    itemCode,
    latest,
    delivered: latest ? isDelivered(latest.description ?? "") : false,
    returnedToSender: latest ? isReturnedToSender(latest.description ?? "") : false,
    deliveryTime: orNull(txt(item.deliveryTime)),
    events,
    sender: normalizeParty(item.sender),
    addressee,
    cityOrCountryOfDeparture: orNull(txt(item.cityOrCountryOfdeparture)),
    cityOrCountryOfDestination: orNull(txt(item.cityOrCountryOfDestination)),
    nameOfDestination: orNull(txt(item.nameOfDestination)),
    customerReference: orNull(txt(item.customerReference)),
    weightGrams: num(item.itemDetail?.weightInGrams),
    itemType: orNull(txt(item.itemDetail?.type)),
    trackingId: orNull(txt(item.trackingId)),
    pickupPoint: pp
      ? {
          id: orNull(txt(pp.id)),
          name: orNull(txt(pp.name)),
          streetName: orNull(txt(pp.streetName) || txt(pp.street)),
          houseNumber: orNull(txt(pp.houseNumber)),
          postalCode: orNull(txt(pp.postalCode)),
          city: orNull(txt(pp.city)),
        }
      : null,
    publicTrackingUrl: itemCode ? trackingLink(itemCode, addressee?.address?.postalCode) : null,
  };
}

/** Point types of the GeoLocator (manual B.4.1.1). The Type parameter is the sum of the wanted types. */
export const POINT_TYPES = {
  post_office: 1,
  post_point: 2,
  parcel_locker: 4,
  click_collect: 8,
  parcel_point: 16,
} as const;
export type PointTypeName = keyof typeof POINT_TYPES;
const TYPE_NAMES: Record<string, PointTypeName> = Object.fromEntries(
  Object.entries(POINT_TYPES).map(([k, v]) => [String(v), k as PointTypeName]),
);

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
function normalizeHours(h: any) {
  if (!h || typeof h !== "object") return null;
  const out: Record<string, string | null> = {};
  for (const d of DAYS) {
    const day = h[d];
    const slots = [
      [txt(day?.AMOpen), txt(day?.AMClose)],
      [txt(day?.PMOpen), txt(day?.PMClose)],
    ]
      .filter(([a, b]) => a && b)
      .map(([a, b]) => `${a}-${b}`);
    out[d.toLowerCase()] = slots.length ? slots.join(", ") : null;
  }
  return out;
}

/** Works for both the search record (Name/Street/Number/Zip/City) and the info record (OFFICE/STREET/NR/ZIP/CITY). */
export function normalizePoint(record: any) {
  const type = txt(record.Type);
  const attributes: Record<string, string> = {};
  for (const a of list<any>(record.Attributes?.Attribute)) {
    const code = txt(a.AttributeCode);
    if (code) attributes[code] = txt(a.TextValue);
  }
  return {
    id: txt(record.Id) || txt(record.ID),
    type: TYPE_NAMES[type] ?? null,
    typeCode: num(type),
    name: orNull(txt(record.Name) || txt(record.OFFICE)),
    street: orNull(txt(record.Street) || txt(record.STREET)),
    number: orNull(txt(record.Number) || txt(record.NR)),
    box: orNull(txt(record.BoxNumber) || txt(record.BOXNR)),
    postalCode: orNull(txt(record.Zip) || txt(record.ZIP)),
    city: orNull(txt(record.City) || txt(record.CITY)),
    country: orNull(txt(record.Country)),
    latitude: num(record.Latitude),
    longitude: num(record.Longitude),
    closedFrom: orNull(txt(record.ClosedFrom)),
    closedTo: orNull(txt(record.ClosedTo)),
    note: orNull(txt(record.Note) || txt(record.NOTE)),
    attributes: Object.keys(attributes).length ? attributes : null,
    openingHours: normalizeHours(record.Hours),
  };
}

export function normalizeValidatedAddress(result: any) {
  const issues = list<any>(result.Error).map((e) => ({
    field: orNull(String(e.ComponentRef ?? "")),
    code: String(e.ErrorCode ?? ""),
    severity: String(e.ErrorSeverity ?? ""),
  }));
  const hasError = issues.some((i) => i.severity === "error");
  const addresses = list<any>(result.ValidatedAddressList?.ValidatedAddress).map((v) => {
    const pa = v.PostalAddress ?? {};
    const dp = pa.StructuredDeliveryPointLocation ?? {};
    const pm = pa.StructuredPostalCodeMunicipality ?? {};
    const geo = v.ServicePointDetail?.GeographicalLocationInfo?.GeographicalLocation;
    return {
      streetName: dp.StreetName ?? null,
      streetNumber: dp.StreetNumber ?? null,
      boxNumber: dp.BoxNumber ?? null,
      postalCode: pm.PostalCode ?? null,
      municipality: pm.MunicipalityName ?? null,
      country: pa.CountryName ?? null,
      language: v.AddressLanguage ?? null,
      latitude: geo?.Latitude?.Value !== undefined ? Number(geo.Latitude.Value) : null,
      longitude: geo?.Longitude?.Value !== undefined ? Number(geo.Longitude.Value) : null,
      labelLines: list<string>(v.Label?.Line),
      numberOfBoxes: v.NumberOfBoxes !== undefined ? Number(v.NumberOfBoxes) : null,
    };
  });
  return {
    id: String(result["@id"] ?? ""),
    verdict: hasError ? "not_valid" : issues.length ? "valid_with_warnings" : "valid",
    issues,
    addresses,
    transactionId: result.TransactionID ?? null,
  };
}

// ---------- order XML (element order follows shm-deep-integration-v5.xsd, national-v5.xsd, common-v5.xsd) ----------

const NS =
  'xmlns="http://schema.post.be/shm/deepintegration/v5/national" ' +
  'xmlns:common="http://schema.post.be/shm/deepintegration/v5/common" ' +
  'xmlns:tns="http://schema.post.be/shm/deepintegration/v5/" ' +
  'xmlns:international="http://schema.post.be/shm/deepintegration/v5/international"';

const el = (name: string, value: string | number | undefined | null) =>
  value === undefined || value === null || value === "" ? "" : `<${name}>${escapeXml(String(value))}</${name}>`;

const addressSchema = z.object({
  streetName: z.string().trim().min(1).max(40),
  number: z.string().trim().min(1).max(8).optional().describe("House number"),
  box: z.string().trim().min(1).max(8).optional().describe("Box (bus/boîte) number; leave out when there is none"),
  postalCode: z.string().trim().min(1).max(8),
  locality: z.string().trim().min(1).max(40),
  countryCode: z.string().regex(/^[A-Z]{2}$/).default("BE"),
});
type Address = z.infer<typeof addressSchema>;

const partySchema = z.object({
  name: z.string().trim().min(1).max(40),
  company: z.string().trim().max(40).optional(),
  address: addressSchema,
  emailAddress: z.string().trim().max(50).optional(),
  phoneNumber: z.string().trim().min(1).max(20).optional(),
});
type Party = z.infer<typeof partySchema>;

const notificationSchema = z
  .object({
    language: z.enum(["EN", "NL", "FR", "DE"]),
    emailAddress: z.string().trim().max(50).optional(),
    mobilePhone: z.string().trim().max(20).optional(),
  })
  .describe("Exactly one of emailAddress or mobilePhone");
type Notification = z.infer<typeof notificationSchema>;

const optionsSchema = z.object({
  infoDistributed: notificationSchema.optional().describe("Message when the parcel is delivered"),
  infoNextDay: notificationSchema.optional().describe("Message the day before delivery"),
  infoReminder: notificationSchema.optional().describe("Reminder when the parcel waits in a pick-up point"),
  keepMeInformed: notificationSchema.optional().describe("Tracking messages for pick-up point deliveries"),
  automaticSecondPresentation: z.boolean().optional(),
  signed: z.boolean().optional().describe("Delivery against signature"),
  saturdayDelivery: z.boolean().optional(),
  insured: z
    .union([z.literal("basic"), z.literal(1), z.literal(2), z.literal(3)])
    .optional()
    .describe('Warranty: "basic", or additional insurance range 1, 2 or 3 (see the bpost manual for the amounts)'),
  cod: z
    .object({
      amountEuroCents: z.number().int().min(0),
      iban: z.string().trim().min(1).max(40),
      bic: z.string().regex(/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/),
    })
    .optional()
    .describe("Cash on delivery: bpost collects this amount from the receiver and pays it to the IBAN"),
});
type Options = z.infer<typeof optionsSchema>;

const boxSchema = z.object({
  deliveryMethod: z
    .enum(["atHome", "atBpost", "at24-7"])
    .describe("atHome = home or office; atBpost = post office, post point or parcel point; at24-7 = parcel locker"),
  product: z
    .string()
    .trim()
    .min(1)
    .describe('Product name exactly as in bpost_get_product_configuration, e.g. "bpack 24h Pro" or "bpack@bpost"'),
  weightGrams: z.number().int().min(0).optional(),
  receiver: partySchema.optional().describe("Required for atHome"),
  pickupPoint: z
    .object({
      id: z.string().regex(/^[0-9A-Z_]{1,20}$/).describe("Point ID from bpost_find_pickup_points"),
      name: z.string().trim().min(1).max(40),
      address: addressSchema,
    })
    .optional()
    .describe("Required for atBpost and at24-7"),
  receiverName: z.string().trim().min(1).max(40).optional().describe("Required for atBpost and at24-7"),
  receiverCompany: z.string().trim().max(40).optional(),
  lockerRecipient: z
    .object({
      language: z.enum(["EN", "NL", "FR"]),
      emailAddress: z.string().trim().max(40),
      mobilePhone: z.string().trim().max(20).optional(),
      reducedMobilityZone: z.boolean().optional().describe("Use a low locker door"),
    })
    .optional()
    .describe("Required for at24-7: how bpost tells the receiver the parcel is in the locker"),
  requestedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, a normal bpost delivery day"),
  options: optionsSchema.optional(),
  remark: z.string().max(50).optional().describe("Printed under the address on the label"),
  additionalCustomerReference: z.string().max(50).optional(),
});
type Box = z.infer<typeof boxSchema>;

function addressXml(tag: string, a: Address): string {
  return (
    `<${tag}>` +
    el("common:streetName", a.streetName) +
    el("common:number", a.number) +
    el("common:box", a.box) +
    el("common:postalCode", a.postalCode) +
    el("common:locality", a.locality) +
    el("common:countryCode", a.countryCode ?? "BE") +
    `</${tag}>`
  );
}

function partyXml(tag: string, p: Party): string {
  return (
    `<${tag}>` +
    el("common:name", p.name) +
    el("common:company", p.company) +
    addressXml("common:address", p.address) +
    el("common:emailAddress", p.emailAddress) +
    el("common:phoneNumber", p.phoneNumber) +
    `</${tag}>`
  );
}

function notificationXml(name: string, n: Notification | undefined): string {
  if (!n) return "";
  if (Boolean(n.emailAddress) === Boolean(n.mobilePhone)) {
    throw new BpostError(`Option ${name} needs exactly one of emailAddress or mobilePhone.`);
  }
  return (
    `<common:${name} language="${n.language}">` +
    el("common:emailAddress", n.emailAddress) +
    el("common:mobilePhone", n.mobilePhone) +
    `</common:${name}>`
  );
}

function optionsXml(o: Options | undefined): string {
  if (!o) return "";
  const inner =
    notificationXml("infoDistributed", o.infoDistributed) +
    notificationXml("infoNextDay", o.infoNextDay) +
    notificationXml("infoReminder", o.infoReminder) +
    notificationXml("keepMeInformed", o.keepMeInformed) +
    (o.automaticSecondPresentation ? "<common:automaticSecondPresentation/>" : "") +
    (o.insured === undefined
      ? ""
      : o.insured === "basic"
        ? "<common:insured><common:basicInsurance/></common:insured>"
        : `<common:insured><common:additionalInsurance value="${o.insured}"/></common:insured>`) +
    (o.signed ? "<common:signed/>" : "") +
    (o.saturdayDelivery ? "<common:saturdayDelivery/>" : "") +
    (o.cod
      ? `<common:cod>${el("common:codAmount", o.cod.amountEuroCents)}${el("common:iban", o.cod.iban)}${el("common:bic", o.cod.bic)}</common:cod>`
      : "");
  return inner ? `<options>${inner}</options>` : "";
}

function boxXml(b: Box, sender: Party | undefined, n: number): string {
  const head = el("product", b.product) + optionsXml(b.options) + el("weight", b.weightGrams);
  let method: string;
  if (b.deliveryMethod === "atHome") {
    if (!b.receiver) throw new BpostError(`Box ${n}: atHome needs receiver (name and address).`);
    method = `<atHome>${head}${partyXml("receiver", b.receiver)}${el("requestedDeliveryDate", b.requestedDeliveryDate)}</atHome>`;
  } else {
    if (!b.pickupPoint) throw new BpostError(`Box ${n}: ${b.deliveryMethod} needs pickupPoint (id, name, address).`);
    if (!b.receiverName) throw new BpostError(`Box ${n}: ${b.deliveryMethod} needs receiverName.`);
    if (b.deliveryMethod === "atBpost") {
      method =
        `<atBpost>${head}` +
        el("pugoId", b.pickupPoint.id) +
        el("pugoName", b.pickupPoint.name) +
        addressXml("pugoAddress", b.pickupPoint.address) +
        el("receiverName", b.receiverName) +
        el("receiverCompany", b.receiverCompany) +
        el("requestedDeliveryDate", b.requestedDeliveryDate) +
        `</atBpost>`;
    } else {
      const r = b.lockerRecipient;
      if (!r) throw new BpostError(`Box ${n}: at24-7 needs lockerRecipient (language and emailAddress).`);
      method =
        `<at24-7>${head}` +
        el("parcelsDepotId", b.pickupPoint.id) +
        el("parcelsDepotName", b.pickupPoint.name) +
        addressXml("parcelsDepotAddress", b.pickupPoint.address) +
        `<unregistered>${el("language", r.language)}${el("mobilePhone", r.mobilePhone)}${el("emailAddress", r.emailAddress)}` +
        `${r.reducedMobilityZone ? "<reducedMobilityZone/>" : ""}</unregistered>` +
        el("receiverName", b.receiverName) +
        el("receiverCompany", b.receiverCompany) +
        el("requestedDeliveryDate", b.requestedDeliveryDate) +
        `</at24-7>`;
    }
  }
  return (
    `<tns:box>` +
    (sender ? partyXml("tns:sender", sender) : "") +
    `<tns:nationalBox>${method}</tns:nationalBox>` +
    el("tns:remark", b.remark) +
    el("tns:additionalCustomerReference", b.additionalCustomerReference) +
    `</tns:box>`
  );
}

export interface OrderInput {
  reference: string;
  costCenter?: string;
  orderLines?: Array<{ text: string; nbOfItems?: number }>;
  sender?: Party;
  boxes: Box[];
}

export function buildOrderXml(accountId: string, o: OrderInput): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<tns:order ${NS}>` +
    el("tns:accountId", accountId) +
    el("tns:reference", o.reference) +
    el("tns:costCenter", o.costCenter) +
    (o.orderLines ?? []).map((l) => `<tns:orderLine>${el("tns:text", l.text)}${el("tns:nbOfItems", l.nbOfItems)}</tns:orderLine>`).join("") +
    o.boxes.map((b, i) => boxXml(b, o.sender, i + 1)).join("") +
    `</tns:order>`
  );
}

// ---------- labels ----------

function normalizeLabels(labels: any[]) {
  const meta: any[] = [];
  const blocks: Block[] = [];
  labels.forEach((l, i) => {
    const withRef = list<any>(l.barcodeWithReference);
    const barcodes = withRef.length ? withRef.map((b) => txt(b.barcode)) : list<any>(l.barcode).map((b) => txt(b));
    const mimeType = txt(l.mimeType);
    const bytes = txt(l.bytes);
    const zpl = txt(l.zplCode);
    meta.push({
      barcodes,
      returnBarcode: barcodes.find((b) => b.endsWith("050") && barcodes.length > 1) ?? null,
      reference: orNull(txt(withRef[0]?.reference)),
      mimeType,
      attachment: bytes ? `content block ${blocks.length + 2}` : zpl ? "zplCode" : null,
      zplCode: zpl || undefined,
    });
    if (bytes) {
      if (mimeType === "image/png") blocks.push({ type: "image", data: bytes, mimeType });
      else {
        const pdf = /pdf/i.test(mimeType);
        blocks.push({
          type: "resource",
          resource: {
            uri: `bpost://label/${encodeURIComponent(barcodes[0] ?? String(i + 1))}.${pdf ? "pdf" : "bin"}`,
            mimeType: pdf ? "application/pdf" : mimeType || "application/octet-stream",
            blob: bytes,
          },
        });
      }
    }
  });
  return { meta, blocks };
}

function isoToLocatorDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y}`;
}

// ---------- tools ----------

export function registerTools(server: McpServer, bpost: BpostClient): string[] {
  const names: string[] = [];
  const read = (name: string, def: any, cb: any) => {
    names.push(name);
    server.registerTool(name, def, cb);
  };
  const write = (name: string, def: any, cb: any) => {
    if (!String(def.description).startsWith("Writes:")) throw new Error(`Write tool ${name} must start with "Writes:"`);
    if (!bpost.config.allowWrite) return;
    names.push(name);
    server.registerTool(name, def, cb);
  };

  read(
    "bpost_get_connection_status",
    {
      title: "bpost connection status",
      description:
        "Which of the four bpost services this server can reach with its configuration (Shipping Manager, Track & Trace, " +
        "GeoLocator, address validation), which tools depend on each, and whether write tools are on. Makes no call to bpost. " +
        "Use it first, or when another tool says a credential is missing.",
      inputSchema: {},
      annotations: LOCAL,
    },
    async () =>
      ok({
        accountId: bpost.config.accountId || null,
        writeEnabled: bpost.config.allowWrite,
        services: {
          shippingManager: {
            configured: bpost.shippingManagerConfigured,
            needs: ["BPOST_ACCOUNT_ID", "BPOST_PASSPHRASE"],
            host: bpost.config.shmBaseUrl,
            tools: [
              "bpost_get_order",
              "bpost_get_product_configuration",
              "bpost_get_box_label",
              "bpost_create_order",
              "bpost_create_order_labels",
              "bpost_update_order_status",
            ],
          },
          trackAndTrace: {
            configured: bpost.trackingConfigured,
            needs: ["BPOST_ACCOUNT_ID", "BPOST_TRACKING_PASSWORD"],
            host: bpost.config.trackingBaseUrl,
            tools: ["bpost_track_parcel"],
          },
          geoLocator: {
            configured: bpost.geolocatorConfigured,
            needs: ["BPOST_ACCOUNT_ID", "BPOST_GEOLOCATOR_API_KEY"],
            host: bpost.config.geolocatorBaseUrl,
            tools: ["bpost_find_pickup_points", "bpost_get_pickup_point"],
          },
          addressValidation: {
            configured: bpost.addressConfigured,
            needs: ["BPOST_ADDRESS_API_KEY"],
            host: bpost.config.addressBaseUrl,
            tools: ["bpost_validate_address"],
          },
        },
        alwaysAvailable: ["bpost_build_tracking_link", "bpost_explain_status_code"],
      }),
  );

  read(
    "bpost_get_order",
    {
      title: "Shipping Manager order",
      description:
        "One Shipping Manager order by its order reference: every box with its status (PENDING, OPEN, CANCELLED, ON-HOLD, " +
        "PRINTED, ANNOUNCED, IN_TRANSIT, AWAITING_PICKUP, DELIVERED, BACK_TO_SENDER), barcode once a label was printed, " +
        "product, delivery method, receiver or pick-up point, weight, plus order lines and cost centre. Use it to answer " +
        "\"where is order X\" and to get the barcode for bpost_track_parcel. Needs the exact reference; bpost has no order search.",
      inputSchema: {
        reference: z.string().trim().min(1).max(100).describe("Order reference as used when the order was created (your webshop order number)"),
      },
      annotations: READ_ONLY,
    },
    async ({ reference }: { reference: string }) => {
      try {
        return ok(normalizeOrder(await bpost.getOrder(reference)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  read(
    "bpost_get_product_configuration",
    {
      title: "Products, prices and options on the account",
      description:
        "The bpost products this account may ship with, per delivery method (home or office, pick-up point, parcel locker), " +
        "with the configured price per weight band in euro cents per destination country, and the options enabled per product. " +
        "Returns Belgium by default; pass country for another destination or \"*\" for every country (large). Use it to pick " +
        "a valid product name before creating an order, or to quote a shipping price.",
      inputSchema: {
        country: z
          .string()
          .regex(/^([A-Za-z]{2}|\*)$/)
          .default("BE")
          .describe('Destination country ISO code, or "*" for all (default BE)'),
        product: z.string().trim().optional().describe("Only products whose name contains this text"),
      },
      annotations: READ_ONLY,
    },
    async ({ country, product }: { country?: string; product?: string }) => {
      try {
        const c = country ?? "BE";
        const products = normalizeProductConfiguration(await bpost.getProductConfiguration(), {
          country: c === "*" ? undefined : c,
          product,
        });
        return ok({ country: c, products, count: products.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  read(
    "bpost_get_box_label",
    {
      title: "Reprint a label",
      description:
        "The existing shipping label of one box, by barcode, as PDF or PNG in A4 or A6. Works only for boxes that already " +
        "have status PRINTED and returns the same label again; it creates nothing and changes no status. Returns the barcode " +
        "and the file as an attached content block. Use it when a label was lost or the printer failed.",
      inputSchema: {
        barcode: z.string().regex(/^[0-9A-Za-z]{8,40}$/).describe("Barcode of the box (24 digits for domestic parcels)"),
        size: z.enum(["A4", "A6"]).default("A6"),
        format: z.enum(["pdf", "png"]).default("pdf"),
      },
      annotations: READ_ONLY,
    },
    async ({ barcode, size, format }: { barcode: string; size?: "A4" | "A6"; format?: "pdf" | "png" }) => {
      try {
        const { meta, blocks } = normalizeLabels(await bpost.getBoxLabel(barcode, size ?? "A6", format ?? "pdf"));
        return ok({ barcode, size: size ?? "A6", labels: meta, count: meta.length }, blocks);
      } catch (e) {
        return fail(e);
      }
    },
  );

  read(
    "bpost_track_parcel",
    {
      title: "Track a parcel",
      description:
        "Track & Trace for one parcel by barcode: the scan history (time, status code, description), the latest status, " +
        "whether it was delivered (or returned to the sender) and when, sender and addressee, weight, the pick-up point when the parcel waits in one, " +
        "and the public tracking link to send to a customer. Use it for \"where is this parcel\" and \"was it delivered\". " +
        "Only parcels of this bpost account are visible.",
      inputSchema: {
        barcode: z.string().regex(/^[0-9A-Za-z]{8,40}$/).describe("Item barcode: 24 digits for domestic parcels, S10 format (e.g. CD123456789BE) for international"),
      },
      annotations: READ_ONLY,
    },
    async ({ barcode }: { barcode: string }) => {
      try {
        return ok(normalizeTracking(await bpost.getTrackingInfo(barcode)));
      } catch (e) {
        return fail(e);
      }
    },
  );

  read(
    "bpost_build_tracking_link",
    {
      title: "Public tracking link",
      description:
        "The public bpost Track & Trace web link for a barcode (or an announced customer reference) plus the receiver's " +
        "postal code. Makes no call to bpost and needs no credential. Use it to give a customer a link they can open themselves.",
      inputSchema: {
        itemCode: z.string().trim().min(1).max(100).describe("Barcode, or the customer/order reference that was announced to bpost"),
        postalCode: z.string().trim().min(1).max(8).optional().describe("Postal code of the receiver; bpost shows full details only with it"),
        language: z.enum(["EN", "NL", "FR"]).default("NL"),
      },
      annotations: LOCAL,
    },
    async ({ itemCode, postalCode, language }: { itemCode: string; postalCode?: string; language?: "EN" | "NL" | "FR" }) =>
      ok({ url: trackingLink(itemCode, postalCode, language ?? "NL") }),
  );

  read(
    "bpost_explain_status_code",
    {
      title: "Explain a Track & Trace status code",
      description:
        "What a bpost Track & Trace status code means (for example L00, U01, N07), from the status list in the bpost " +
        "integration manual. One code can have several descriptions. Without a code it returns the whole list. Makes no call to bpost.",
      inputSchema: {
        code: z.string().regex(/^[A-Za-z]\d{2}$/).optional().describe("Status code, a letter and two digits"),
      },
      annotations: LOCAL,
    },
    async ({ code }: { code?: string }) => {
      if (!code) return ok({ codes: STATUS_CODES, count: Object.keys(STATUS_CODES).length });
      const c = code.toUpperCase();
      const descriptions = STATUS_CODES[c];
      if (!descriptions) {
        return fail(new BpostError(`Status code ${c} is not in the status list of the bpost integration manual v3.3.35.`));
      }
      return ok({ code: c, descriptions, delivered: descriptions.some(isDelivered), returnedToSender: descriptions.some(isReturnedToSender) });
    },
  );

  read(
    "bpost_find_pickup_points",
    {
      title: "Find pick-up points and parcel lockers",
      description:
        "The bpost points nearest to a postal code or address: post offices, post points, parcel points and parcel lockers, " +
        "with ID, name, address, coordinates, distance in metres, opening hours and locker attributes. At most 20 results. " +
        "Use it to choose a point for an atBpost or at24-7 order (the ID goes into bpost_create_order), or to tell a customer " +
        "where to collect or drop a parcel. Belgium by default; France and the Netherlands are also possible.",
      inputSchema: {
        zone: z.string().trim().min(1).max(40).describe("Postal code and/or city, e.g. \"9000\" or \"9000 Gent\""),
        street: z.string().trim().max(40).optional(),
        number: z.string().trim().max(8).optional(),
        country: z.enum(["BE", "FR", "NL"]).default("BE"),
        language: z.enum(["NL", "FR"]).default("NL"),
        types: z
          .array(z.enum(["post_office", "post_point", "parcel_locker", "parcel_point", "click_collect"]))
          .min(1)
          .default(["post_office", "post_point", "parcel_locker", "parcel_point"])
          .describe("Which kinds of point to return"),
        limit: z.number().int().min(1).max(20).default(10),
        deliveryDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("Expected delivery date YYYY-MM-DD (default today); points closed that day are left out"),
        includeHours: z.boolean().default(true).describe("Include opening hours"),
      },
      annotations: READ_ONLY,
    },
    async (a: {
      zone: string;
      street?: string;
      number?: string;
      country?: string;
      language?: string;
      types?: PointTypeName[];
      limit?: number;
      deliveryDate?: string;
      includeHours?: boolean;
    }) => {
      try {
        const types = a.types ?? ["post_office", "post_point", "parcel_locker", "parcel_point"];
        const typeSum = [...new Set(types)].reduce((s, t) => s + POINT_TYPES[t], 0);
        const params: Array<[string, string]> = [
          ["Language", a.language ?? "NL"],
          ["Street", a.street ?? ""],
          ["Number", a.number ?? ""],
          ["Zone", a.zone],
          ["Country", a.country ?? "BE"],
          ["Type", String(typeSum)],
          ["Limit", String(a.limit ?? 10)],
          ["DD", a.deliveryDate ? isoToLocatorDate(a.deliveryDate) : ""],
          ["CheckDate", "1"],
          ["CheckList", "1"],
          ["CheckOpen", "1"],
          ["IncludeBoxNumber", "1"],
          ["IncludeAttributes", "1"],
        ];
        if (a.includeHours ?? true) params.push(["Info", "1"]);
        const root = await bpost.locator("search", params);
        const points = list<any>(root.PoiList?.Poi).map((p) => ({
          ...normalizePoint(p.Record ?? {}),
          distanceMetres: num(p.Distance),
        }));
        return ok({
          query: { zone: a.zone, country: a.country ?? "BE", types, typeCode: typeSum, deliveryDate: orNull(txt(root.Query?.DeliveryDate)) },
          matchedLocation: orNull(txt(root.Reference?.Name)),
          points,
          count: points.length,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  read(
    "bpost_get_pickup_point",
    {
      title: "Pick-up point details",
      description:
        "Details of one bpost point by ID and type: name, address, coordinates, opening hours per day, holiday closure and " +
        "locker attributes. Use it to check opening hours of a known point, or to get the exact name and address an order needs.",
      inputSchema: {
        id: z.string().regex(/^[0-9A-Za-z_]{1,20}$/).describe("Point ID from bpost_find_pickup_points (keep leading zeros)"),
        type: z.enum(["post_office", "post_point", "parcel_locker", "parcel_point", "click_collect"]).describe("Type of the point, as returned by the search"),
        country: z.enum(["BE", "FR", "NL"]).default("BE"),
        language: z.enum(["NL", "FR"]).default("NL"),
      },
      annotations: READ_ONLY,
    },
    async (a: { id: string; type: PointTypeName; country?: string; language?: string }) => {
      try {
        const root = await bpost.locator("info", [
          ["Id", a.id],
          ["Language", a.language ?? "NL"],
          ["Country", a.country ?? "BE"],
          ["Type", String(POINT_TYPES[a.type])],
          ["IncludeBoxNumber", "1"],
          ["IncludeAttributes", "1"],
        ]);
        const record = root.Poi?.Record;
        if (!record) throw new BpostError(`bpost GeoLocator returned no point for ID ${a.id} with type ${a.type}.`);
        return ok(normalizePoint(record));
      } catch (e) {
        return fail(e);
      }
    },
  );

  const addressInput = z.object({
    id: z.string().trim().min(1).max(20).optional().describe("Your own key for this address; defaults to its position (1, 2, ...)"),
    streetName: z.string().trim().optional(),
    streetNumber: z.string().trim().optional(),
    boxNumber: z.string().trim().optional(),
    postalCode: z.string().trim().optional(),
    municipality: z.string().trim().optional(),
    streetLine: z.string().trim().optional().describe('Free-text street line when the parts are not split, e.g. "Wetstraat 16 bus 2"'),
    postalCodeAndMunicipality: z.string().trim().optional().describe('Free-text second line, e.g. "1000 Brussel"'),
    countryIso: z.string().regex(/^[A-Z]{2}$/).default("BE").describe("Delivering country; bpost validates Belgian addresses"),
  });

  read(
    "bpost_validate_address",
    {
      title: "Validate Belgian addresses",
      description:
        "Checks up to 100 Belgian postal addresses against bpost's delivery-point database. Per address it returns a verdict " +
        "(valid, valid_with_warnings, not_valid), the issues per field, bpost's corrected version (street, number, box, postal " +
        "code, municipality, language), formatted label lines and optionally coordinates. Give each address either as split " +
        "fields or as free-text lines. Use it before creating shipments or invoices, and to clean a customer list.",
      inputSchema: {
        addresses: z.array(addressInput).min(1).max(100),
        includeSuggestions: z.boolean().default(true).describe("Let bpost return alternatives when the address is not recognised"),
        includeGeoLocation: z.boolean().default(false).describe("Add latitude and longitude"),
        language: z.enum(["nl", "fr", "de"]).optional().describe("Preferred language of the returned address in multilingual municipalities"),
      },
      annotations: READ_ONLY,
    },
    async (a: { addresses: z.infer<typeof addressInput>[]; includeSuggestions?: boolean; includeGeoLocation?: boolean; language?: string }) => {
      try {
        const toValidate = a.addresses.map((x, i) => {
          const structuredStreet = x.streetName || x.streetNumber || x.boxNumber;
          const structuredTown = x.postalCode || x.municipality;
          if (!structuredStreet && !x.streetLine) throw new BpostError(`Address ${i + 1}: give streetName (and streetNumber) or streetLine.`);
          if (!structuredTown && !x.postalCodeAndMunicipality) {
            throw new BpostError(`Address ${i + 1}: give postalCode and municipality, or postalCodeAndMunicipality.`);
          }
          const street: Record<string, string> = {};
          if (x.streetName) street.StreetName = x.streetName;
          if (x.streetNumber) street.StreetNumber = x.streetNumber;
          if (x.boxNumber) street.BoxNumber = x.boxNumber;
          const town: Record<string, string> = {};
          if (x.postalCode) town.PostalCode = x.postalCode;
          if (x.municipality) town.MunicipalityName = x.municipality;
          return {
            "@id": x.id ?? String(i + 1),
            PostalAddress: {
              DeliveryPointLocation: structuredStreet
                ? { StructuredDeliveryPointLocation: street }
                : { UnstructuredDeliveryPointLocation: x.streetLine },
              PostalCodeMunicipality: structuredTown
                ? { StructuredPostalCodeMunicipality: town }
                : { UnstructuredPostalCodeMunicipality: x.postalCodeAndMunicipality },
            },
            DispatchingCountryISOCode: "BE",
            DeliveringCountryISOCode: x.countryIso ?? "BE",
          };
        });
        const options: Record<string, string> = {
          IncludeFormatting: "true",
          IncludeSuggestions: String(a.includeSuggestions ?? true),
          IncludeSubmittedAddress: "false",
          IncludeDefaultGeoLocation: String(a.includeGeoLocation ?? false),
        };
        if (a.language) options.DesiredAddressLanguage = a.language;
        const res = await bpost.validateAddresses({
          AddressToValidateList: { AddressToValidate: toValidate },
          ValidateAddressOptions: options,
          CallerIdentification: { CallerName: bpost.config.callerName },
        });
        const results = list<any>(res.ValidatedAddressResultList?.ValidatedAddressResult).map(normalizeValidatedAddress);
        return ok({
          results,
          summary: {
            total: results.length,
            valid: results.filter((r) => r.verdict === "valid").length,
            validWithWarnings: results.filter((r) => r.verdict === "valid_with_warnings").length,
            notValid: results.filter((r) => r.verdict === "not_valid").length,
          },
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------- write tools (only with BPOST_ALLOW_WRITE=1) ----------

  write(
    "bpost_create_order",
    {
      title: "Create a Shipping Manager order",
      description:
        "Writes: creates a domestic (Belgium to Belgium) order with one or more boxes in the bpost Shipping Manager. Each box " +
        "is a real shipment on the account's bpost contract, and the options can make bpost send e-mail or SMS to the " +
        "receiver and collect cash on delivery. If the reference already exists, bpost adds the boxes to that order instead " +
        "of replacing it. Returns the reference and the order location. No label exists yet: print it with " +
        "bpost_create_order_labels. International orders are not supported by this tool. Confirm receiver, product and " +
        "options with the user before calling.",
      inputSchema: {
        reference: z.string().trim().min(1).max(100).describe("Your unique order reference (webshop order number)"),
        costCenter: z.string().max(50).optional().describe("Groups parcels on the bpost invoice; must not be unique per parcel"),
        orderLines: z
          .array(z.object({ text: z.string().trim().min(1).max(255), nbOfItems: z.number().int().optional() }))
          .optional()
          .describe("What is in the order; shown in the Shipping Manager back end"),
        sender: partySchema.optional().describe("Sender on the label; without it bpost uses the sender address from the Shipping Manager Admin panel"),
        boxes: z.array(boxSchema).min(1).max(50),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (a: OrderInput) => {
      try {
        const xml = buildOrderXml(bpost.config.accountId, a);
        const res = await bpost.createOrder(xml);
        return ok({
          created: true,
          httpStatus: res.status,
          reference: a.reference,
          location: res.location,
          boxes: a.boxes.length,
          next: "Call bpost_create_order_labels to get barcodes and labels; bpost_get_order shows the stored order.",
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  write(
    "bpost_create_order_labels",
    {
      title: "Print labels for an order",
      description:
        "Writes: generates the shipping labels for every unprinted box of an order. bpost assigns the barcodes and moves those " +
        "boxes to status PRINTED, after which the order can no longer be changed or cancelled through this API. Returns the " +
        "barcode per label and the label file (PDF, PNG, or ZPL for A6) as attached content. Boxes that were already printed " +
        "are not returned again: use bpost_get_box_label for a reprint. With withReturnLabels each box also gets a return " +
        "label, whose barcode ends in 050.",
      inputSchema: {
        reference: z.string().trim().min(1).max(100).describe("Order reference"),
        size: z.enum(["A4", "A6"]).default("A6"),
        format: z.enum(["pdf", "png", "zpl"]).default("pdf").describe("zpl only with A6 (203 dpi printers)"),
        withReturnLabels: z.boolean().default(false),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (a: { reference: string; size?: "A4" | "A6"; format?: "pdf" | "png" | "zpl"; withReturnLabels?: boolean }) => {
      try {
        const labels = await bpost.createOrderLabels(a.reference, a.size ?? "A6", a.format ?? "pdf", a.withReturnLabels ?? false);
        const { meta, blocks } = normalizeLabels(labels);
        return ok({ reference: a.reference, size: a.size ?? "A6", labels: meta, count: meta.length }, blocks);
      } catch (e) {
        return fail(e);
      }
    },
  );

  write(
    "bpost_update_order_status",
    {
      title: "Open, hold or cancel an order",
      description:
        "Writes: sets the status of all unprinted boxes of an order to OPEN, ON-HOLD or CANCELLED. Printed boxes stay as they " +
        "are. A cancelled order cannot be modified any more. Returns the HTTP status from bpost. Confirm with the user before cancelling.",
      inputSchema: {
        reference: z.string().trim().min(1).max(100).describe("Order reference"),
        status: z.enum(["OPEN", "ON-HOLD", "CANCELLED"]),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async (a: { reference: string; status: "OPEN" | "ON-HOLD" | "CANCELLED" }) => {
      try {
        const res = await bpost.updateOrderStatus(a.reference, a.status);
        return ok({ updated: true, httpStatus: res.status, reference: a.reference, status: a.status });
      } catch (e) {
        return fail(e);
      }
    },
  );

  return names;
}

export const READ_TOOL_NAMES = [
  "bpost_get_connection_status",
  "bpost_get_order",
  "bpost_get_product_configuration",
  "bpost_get_box_label",
  "bpost_track_parcel",
  "bpost_build_tracking_link",
  "bpost_explain_status_code",
  "bpost_find_pickup_points",
  "bpost_get_pickup_point",
  "bpost_validate_address",
] as const;

export const WRITE_TOOL_NAMES = ["bpost_create_order", "bpost_create_order_labels", "bpost_update_order_status"] as const;
