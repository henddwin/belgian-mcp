/**
 * bpost client: four separate bpost web services behind one class.
 *
 *  1. Shipping Manager API (orders, labels, product configuration). XML over HTTPS, Basic auth with
 *     accountId:passphrase. Source: "bpack integration manual" v3.3.35 (26/05/2026), sections B.3, C.3 and F.4,
 *     plus the v5 XSDs and example requests published next to it.
 *  2. Track & Trace API (trackingInfo by barcode). XML, Basic auth with accountId:tracking password. Section E.3.4.
 *  3. GeoLocator (pick-up points and parcel lockers). XML, x-api-key header. Section B.4.1.
 *  4. Address validation (validateAddresses). JSON, x-api-key header. Source: "bpost Address Formatting and
 *     Validation API Manual" v1.7.
 *
 * All four manuals are linked from the README. Every service has its own credential; a tool that needs a missing
 * credential fails with a clear message. There are no fallbacks between services.
 *
 * Calls that change data (create order, update order status, print labels for an order) are refused unless
 * BPOST_ALLOW_WRITE=1.
 */
import { XMLParser } from "fast-xml-parser";

export const DEFAULT_SHM_BASE_URL = "https://shm-rest.bpost.cloud/services/shm";
export const DEFAULT_TRACKING_BASE_URL = "https://api.parcel.bpost.cloud/services/trackedmail";
export const DEFAULT_GEOLOCATOR_BASE_URL = "https://pudo.bpost.cloud/Locator";
export const DEFAULT_ADDRESS_BASE_URL = "https://api.mailops.bpost.cloud/roa-info/externalMailingAddressProofingRest";

/** Media types from the manual (annex F.4) and the v5 example requests. */
export const MEDIA = {
  orderCreate: "application/vnd.bpost.shm-order-v5+XML",
  orderRead: "application/vnd.bpost.shm-order-v3.3+XML",
  orderUpdate: "application/vnd.bpost.shm-orderUpdate-v3+XML",
  productConfiguration: "application/vnd.bpost.shm-productConfiguration-v3.1+XML",
  labelRequest: "application/vnd.bpost.shm-labelRequest-v5+XML",
  labelPdf: "application/vnd.bpost.shm-label-pdf-v3.4+XML",
  labelPng: "application/vnd.bpost.shm-label-image-v3.4+XML",
  labelZpl: "application/vnd.bpost.shm-label-zpl-v5+XML",
} as const;

export type LabelFormat = "pdf" | "png" | "zpl";
export type LabelSize = "A4" | "A6";
export type OrderStatus = "OPEN" | "CANCELLED" | "ON-HOLD";

export interface BpostConfig {
  accountId: string;
  passphrase: string;
  trackingPassword: string;
  geolocatorApiKey: string;
  addressApiKey: string;
  allowWrite: boolean;
  shmBaseUrl: string;
  trackingBaseUrl: string;
  geolocatorBaseUrl: string;
  addressBaseUrl: string;
  /** Accept header for "Retrieve Order Information". */
  orderReadMediaType: string;
  /** CallerName sent with address validation requests. */
  callerName: string;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class BpostError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

function baseUrl(value: string | undefined, fallback: string, name: string): string {
  const v = (value ?? "").trim() || fallback;
  if (!/^https:\/\//i.test(v)) throw new BpostError(`${name} must be an https:// URL.`);
  return v.replace(/\/+$/, "");
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): BpostConfig {
  const cache = Number(env.BPOST_CACHE_SECONDS ?? 300);
  return {
    accountId: env.BPOST_ACCOUNT_ID?.trim() ?? "",
    passphrase: env.BPOST_PASSPHRASE?.trim() ?? "",
    trackingPassword: env.BPOST_TRACKING_PASSWORD?.trim() ?? "",
    geolocatorApiKey: env.BPOST_GEOLOCATOR_API_KEY?.trim() ?? "",
    addressApiKey: env.BPOST_ADDRESS_API_KEY?.trim() ?? "",
    allowWrite: env.BPOST_ALLOW_WRITE?.trim() === "1",
    shmBaseUrl: baseUrl(env.BPOST_SHM_BASE_URL, DEFAULT_SHM_BASE_URL, "BPOST_SHM_BASE_URL"),
    trackingBaseUrl: baseUrl(env.BPOST_TRACKING_BASE_URL, DEFAULT_TRACKING_BASE_URL, "BPOST_TRACKING_BASE_URL"),
    geolocatorBaseUrl: baseUrl(env.BPOST_GEOLOCATOR_BASE_URL, DEFAULT_GEOLOCATOR_BASE_URL, "BPOST_GEOLOCATOR_BASE_URL"),
    addressBaseUrl: baseUrl(env.BPOST_ADDRESS_BASE_URL, DEFAULT_ADDRESS_BASE_URL, "BPOST_ADDRESS_BASE_URL"),
    orderReadMediaType: env.BPOST_ORDER_READ_MEDIA_TYPE?.trim() || MEDIA.orderRead,
    callerName: env.BPOST_CALLER_NAME?.trim() || "belgian-mcp-bpost",
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 300,
    timeoutMs: 30_000,
  };
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** "parent.child" pairs that must always parse as arrays, even with one element. */
const ARRAY_PATHS = new Set([
  "orderInfo.box",
  "orderInfo.orderLine",
  "labels.label",
  "label.barcode",
  "label.barcodeWithReference",
  "productConfiguration.deliveryMethod",
  "deliveryMethod.product",
  "product.price",
  "product.option",
  "option.characteristic",
  "invalidSelection.error",
  "unknownItems.order",
  "unknownItems.box",
  "itemTracking.stateInfo",
  "PoiList.Poi",
  "Attributes.Attribute",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  // Keep everything as strings: barcodes, postal codes and point IDs must not lose leading zeros.
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (_name, jpath) => {
    const parts = String(jpath).split(".");
    return parts.length >= 2 && ARRAY_PATHS.has(parts.slice(-2).join("."));
  },
});

export function parseXml(xml: string): any {
  return parser.parse(xml);
}

function clip(s: string, n = 600): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}...` : t;
}

/** The vendor's own message from an error body (businessException, systemException, invalidSelection, unknownItems). */
export function vendorMessage(body: string): string {
  if (!body.trim()) return "";
  let parsed: any;
  try {
    parsed = parseXml(body);
  } catch {
    return clip(body);
  }
  const ex = parsed?.businessException ?? parsed?.systemException;
  if (ex) {
    const code = typeof ex.code === "string" && ex.code ? `[${ex.code}] ` : "";
    return `${code}${clip(String(ex.message ?? ""))}`;
  }
  const invalid = parsed?.invalidSelection?.error;
  if (invalid) return clip((Array.isArray(invalid) ? invalid : [invalid]).join("; "));
  const unknown = parsed?.unknownItems;
  if (unknown) {
    const items = [...(unknown.order ?? []), ...(unknown.box ?? [])];
    return `Unknown items: ${items.join(", ")}`;
  }
  return clip(body);
}

export interface RawResponse {
  status: number;
  headers: Headers;
  text: string;
}

export class BpostClient {
  private readonly cache = new Map<string, { expires: number; value: any }>();
  /** One line per upstream call ("GET shm /orders/{ref}"), for tests and debugging. Never contains secrets. */
  readonly calls: string[] = [];

  constructor(readonly config: BpostConfig) {}

  get shippingManagerConfigured(): boolean {
    return Boolean(this.config.accountId && this.config.passphrase);
  }
  get trackingConfigured(): boolean {
    return Boolean(this.config.accountId && this.config.trackingPassword);
  }
  get geolocatorConfigured(): boolean {
    return Boolean(this.config.accountId && this.config.geolocatorApiKey);
  }
  get addressConfigured(): boolean {
    return Boolean(this.config.addressApiKey);
  }
  /** True when at least one of the four services can be called. */
  get configured(): boolean {
    return this.shippingManagerConfigured || this.trackingConfigured || this.geolocatorConfigured || this.addressConfigured;
  }

  private requireAccountId() {
    if (!this.config.accountId) {
      throw new BpostError("BPOST_ACCOUNT_ID is not set. It is the six-digit bpost account ID linked to your parcels contract.");
    }
    if (!/^\d{6}$/.test(this.config.accountId)) {
      throw new BpostError("BPOST_ACCOUNT_ID must be six digits (the bpost account ID).");
    }
  }

  private assertWrite(what: string) {
    if (!this.config.allowWrite) {
      throw new BpostError(`Refused: ${what} changes data at bpost and BPOST_ALLOW_WRITE is not 1.`);
    }
  }

  private basic(password: string): string {
    return `Basic ${Buffer.from(`${this.config.accountId}:${password}`, "utf8").toString("base64")}`;
  }

  private async send(service: string, label: string, url: string, init: RequestInit): Promise<RawResponse> {
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(`${init.method ?? "GET"} ${service} ${label}`);
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(this.config.timeoutMs) });
    } catch (e) {
      throw new BpostError(`Network error calling bpost ${service} (${label}): ${e instanceof Error ? e.message : e}`);
    }
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  private async cached<T>(key: string, run: () => Promise<T>): Promise<T> {
    const ttl = this.config.cacheSeconds * 1000;
    const hit = this.cache.get(key);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value as T;
    const value = await run();
    if (ttl > 0) this.cache.set(key, { expires: Date.now() + ttl, value });
    return value;
  }

  // ---------- 1. Shipping Manager ----------

  private async shm(
    method: "GET" | "POST",
    path: string,
    label: string,
    headers: Record<string, string>,
    body?: string,
  ): Promise<RawResponse> {
    this.requireAccountId();
    if (!this.config.passphrase) {
      throw new BpostError(
        "BPOST_PASSPHRASE is not set. It is the Shipping Manager web service passphrase from the Admin panel of the Shipping Manager back end.",
      );
    }
    const url = `${this.config.shmBaseUrl}/${this.config.accountId}${path}`;
    const res = await this.send("shm", label, url, {
      method,
      headers: { Authorization: this.basic(this.config.passphrase), ...headers },
      body,
    });
    if (res.status === 401) {
      throw new BpostError(
        "bpost Shipping Manager returned HTTP 401 Unauthorized. Check BPOST_ACCOUNT_ID and BPOST_PASSPHRASE (the web service passphrase, not the portal password).",
        401,
      );
    }
    if (res.status < 200 || res.status >= 300) {
      const msg = vendorMessage(res.text);
      throw new BpostError(`bpost Shipping Manager returned HTTP ${res.status} for ${label}${msg ? `: ${msg}` : "."}`, res.status);
    }
    return res;
  }

  private xml(res: RawResponse, label: string): any {
    try {
      return parseXml(res.text);
    } catch {
      throw new BpostError(`bpost returned HTTP ${res.status} with an unreadable XML body for ${label}.`, res.status);
    }
  }

  /** GET /{accountId}/orders/{reference} -> parsed <orderInfo>. */
  async getOrder(reference: string): Promise<any> {
    const label = "/orders/{reference}";
    const res = await this.shm("GET", `/orders/${encodeURIComponent(reference)}`, label, {
      Accept: this.config.orderReadMediaType,
    });
    const info = this.xml(res, label)?.orderInfo;
    if (!info) throw new BpostError("bpost answered without an <orderInfo> element.", res.status);
    return info;
  }

  /** GET /{accountId}/productconfig -> parsed <productConfiguration>. Cached. */
  async getProductConfiguration(): Promise<any> {
    return this.cached("productconfig", async () => {
      const label = "/productconfig";
      const res = await this.shm("GET", "/productconfig", label, { Accept: MEDIA.productConfiguration });
      const conf = this.xml(res, label)?.productConfiguration;
      if (!conf) throw new BpostError("bpost answered without a <productConfiguration> element.", res.status);
      return conf;
    });
  }

  private labelAccept(format: LabelFormat): string {
    return format === "pdf" ? MEDIA.labelPdf : format === "png" ? MEDIA.labelPng : MEDIA.labelZpl;
  }

  /** GET /{accountId}/boxes/{barcode}/labels/{size}: reprint for a box that is already PRINTED. Read-only. */
  async getBoxLabel(barcode: string, size: LabelSize, format: Exclude<LabelFormat, "zpl">): Promise<any[]> {
    const label = "/boxes/{barcode}/labels/{size}";
    const res = await this.shm("GET", `/boxes/${encodeURIComponent(barcode)}/labels/${size}`, label, {
      "Content-Type": MEDIA.labelRequest,
      Accept: this.labelAccept(format),
    });
    return this.xml(res, label)?.labels?.label ?? [];
  }

  /**
   * GET /{accountId}/orders/{reference}/labels/{size}[/withReturnLabels].
   * A GET at bpost, but it assigns barcodes and moves unprinted boxes to PRINTED, so it is write-gated here.
   */
  async createOrderLabels(reference: string, size: LabelSize, format: LabelFormat, withReturnLabels: boolean): Promise<any[]> {
    this.assertWrite("printing labels for an order");
    if (format === "zpl" && size !== "A6") throw new BpostError("ZPL labels exist only in A6.");
    const label = `/orders/{reference}/labels/{size}${withReturnLabels ? "/withReturnLabels" : ""}`;
    const path = `/orders/${encodeURIComponent(reference)}/labels/${size}${withReturnLabels ? "/withReturnLabels" : ""}`;
    const res = await this.shm("GET", path, label, {
      "Content-Type": MEDIA.labelRequest,
      Accept: this.labelAccept(format),
    });
    return this.xml(res, label)?.labels?.label ?? [];
  }

  /** POST /{accountId}/orders/ with an <order> document. Answers 201 with a Location header and no body. */
  async createOrder(orderXml: string): Promise<{ status: number; location: string | null }> {
    this.assertWrite("creating an order");
    const res = await this.shm("POST", "/orders/", "/orders/", { "Content-Type": MEDIA.orderCreate }, orderXml);
    return { status: res.status, location: res.headers.get("location") };
  }

  /** POST /{accountId}/orders/{reference} with <orderUpdate><status>. Only unprinted boxes change. */
  async updateOrderStatus(reference: string, status: OrderStatus): Promise<{ status: number }> {
    this.assertWrite("updating an order status");
    const body =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<orderUpdate xmlns="http://schema.post.be/shm/deepintegration/v3/"><status>${escapeXml(status)}</status></orderUpdate>`;
    const res = await this.shm(
      "POST",
      `/orders/${encodeURIComponent(reference)}`,
      "/orders/{reference}",
      { "Content-Type": MEDIA.orderUpdate },
      body,
    );
    return { status: res.status };
  }

  // ---------- 2. Track & Trace ----------

  /** GET {trackingBase}/item/{barcode}/trackingInfo -> parsed <itemTracking>. Never cached. */
  async getTrackingInfo(barcode: string): Promise<any> {
    this.requireAccountId();
    if (!this.config.trackingPassword) {
      throw new BpostError(
        "BPOST_TRACKING_PASSWORD is not set. The Track & Trace API has its own password, which bpost sends on request (esolutions@bpost.be). It is not the Shipping Manager passphrase.",
      );
    }
    const label = "/item/{barcode}/trackingInfo";
    const url = `${this.config.trackingBaseUrl}/item/${encodeURIComponent(barcode)}/trackingInfo`;
    const res = await this.send("tracking", label, url, {
      method: "GET",
      headers: { Authorization: this.basic(this.config.trackingPassword) },
    });
    if (res.status === 401) {
      throw new BpostError("bpost Track & Trace returned HTTP 401 Unauthorized. Check BPOST_ACCOUNT_ID and BPOST_TRACKING_PASSWORD.", 401);
    }
    if (res.status < 200 || res.status >= 300) {
      const msg = vendorMessage(res.text);
      throw new BpostError(`bpost Track & Trace returned HTTP ${res.status} for barcode ${barcode}${msg ? `: ${msg}` : "."}`, res.status);
    }
    const item = this.xml(res, label)?.itemTracking;
    if (!item) throw new BpostError(`bpost Track & Trace answered without an <itemTracking> element: ${clip(res.text, 300)}`, res.status);
    return item;
  }

  // ---------- 3. GeoLocator ----------

  /** GET {geolocatorBase}/?Function=...&Partner={accountId}&... -> parsed <TaxipostLocator>. Cached. */
  async locator(fn: "search" | "info", params: Array<[string, string]>): Promise<any> {
    this.requireAccountId();
    if (!this.config.geolocatorApiKey) {
      throw new BpostError(
        "BPOST_GEOLOCATOR_API_KEY is not set. bpost issues the GeoLocator x-api-key per account on request (esolutions@bpost.be, with your account ID and account name).",
      );
    }
    const qs = new URLSearchParams([["Function", fn], ["Partner", this.config.accountId], ...params]);
    const key = `locator:${qs.toString()}`;
    return this.cached(key, async () => {
      const label = `Function=${fn}`;
      const res = await this.send("geolocator", label, `${this.config.geolocatorBaseUrl}/?${qs.toString()}`, {
        method: "GET",
        headers: { "x-api-key": this.config.geolocatorApiKey, "Accept-Encoding": "gzip" },
      });
      if (res.status < 200 || res.status >= 300) {
        throw new BpostError(
          `bpost GeoLocator returned HTTP ${res.status} for ${label}${res.text.trim() ? `: ${clip(res.text)}` : "."}` +
            (res.status === 401 || res.status === 403 ? " Check BPOST_GEOLOCATOR_API_KEY and that the account is activated for GeoLocator." : ""),
          res.status,
        );
      }
      const root = this.xml(res, label)?.TaxipostLocator;
      if (!root) throw new BpostError(`bpost GeoLocator answered without a <TaxipostLocator> element: ${clip(res.text, 300)}`, res.status);
      return root;
    });
  }

  // ---------- 4. Address validation ----------

  /** POST {addressBase}/validateAddresses with a ValidateAddressesRequest (JSON). */
  async validateAddresses(request: unknown): Promise<any> {
    if (!this.config.addressApiKey) {
      throw new BpostError(
        "BPOST_ADDRESS_API_KEY is not set. bpost issues the address validation x-api-key on request (addressvalidation@bpost.be).",
      );
    }
    const label = "/validateAddresses";
    const res = await this.send("address", label, `${this.config.addressBaseUrl}/validateAddresses`, {
      method: "POST",
      headers: { "x-api-key": this.config.addressApiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ValidateAddressesRequest: request }),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new BpostError(
        `bpost address validation returned HTTP ${res.status}${res.text.trim() ? `: ${clip(res.text)}` : "."}` +
          (res.status === 401 || res.status === 403 ? " Check BPOST_ADDRESS_API_KEY." : ""),
        res.status,
      );
    }
    let json: any;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new BpostError(`bpost address validation returned HTTP ${res.status} with a body that is not JSON.`, res.status);
    }
    const out = json?.ValidateAddressesResponse;
    if (!out) throw new BpostError(`bpost address validation answered without ValidateAddressesResponse: ${clip(res.text, 300)}`, res.status);
    return out;
  }
}
