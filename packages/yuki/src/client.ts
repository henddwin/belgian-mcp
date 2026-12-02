/**
 * Minimal, read-only Yuki SOAP client.
 *
 * Region handling and the SOAP envelope approach follow CodeMill Solutions'
 * yuki-mcp (MIT, https://github.com/CodeMill-Solutions/yuki-mcp). Method and
 * parameter names were checked against the live Belgian WSDLs at
 * https://api.yukiworks.be/ws/*.asmx?WSDL (Nov 2026).
 *
 * Only methods on READ_ONLY_METHODS can be called. Anything that writes to
 * Yuki (ProcessJournal, UpdateContact, Upload*, ProcessSalesInvoices, ...) is
 * refused before a request leaves the process.
 */
import { XMLParser } from "fast-xml-parser";

export const REGION_HOSTS: Record<string, string> = {
  be: "https://api.yukiworks.be/ws/",
  nl: "https://api.yukiworks.nl/ws/",
};

const NAMESPACE = "http://www.theyukicompany.com/";

/** Every SOAP method this server is allowed to call. Read-only by design. */
export const READ_ONLY_METHODS = new Set([
  "Accounting.asmx/Authenticate",
  "Accounting.asmx/Administrations",
  "Accounting.asmx/GetCurrentDomain",
  "Accounting.asmx/OutstandingDebtorItems",
  "Accounting.asmx/OutstandingDebtorItemsByDateOutstanding",
  "Accounting.asmx/OutstandingCreditorItems",
  "Accounting.asmx/OutstandingCreditorItemsByDateOutstanding",
  "Accounting.asmx/CheckOutstandingItemAdmin",
  "Accounting.asmx/GLAccountBalance",
  "Accounting.asmx/GLAccountBalanceFiscal",
  "Accounting.asmx/GLAccountTransactions",
  "Accounting.asmx/NetRevenue",
  "AccountingInfo.asmx/GetGLAccountScheme",
  "AccountingInfo.asmx/GetTransactions",
  "Contact.asmx/SearchContacts",
  "Archive.asmx/DocumentFolders",
  "Archive.asmx/SearchDocuments",
  "Archive.asmx/FindDocument",
  "Archive.asmx/DocumentDownloadUrl",
  "Backoffice.asmx/GetOutstandingQuestions",
]);

/**
 * "parent.child" pairs that must always parse as arrays, even with one element.
 * Matched on parent too: "Contact" is a list item in SearchContacts but a
 * plain text field inside open items and GL transactions.
 */
const ARRAY_PATHS = new Set([
  "Administrations.Administration",
  "Domains.Domain",
  "OutstandingDebtorItems.Item",
  "OutstandingCreditorItems.Item",
  "OutstandingItems.Item",
  "GLAccountBalance.GLAccount",
  "GLAccountTransactions.GLAccountTransaction",
  "GetGLAccountSchemeResult.GlAccount",
  "GetTransactionsResult.Transaction",
  "Contacts.Contact",
  "Documents.Document",
  "DocumentFolders.DocumentFolder",
  "OutstandingQuestions.Question",
]);

function isArrayPath(jpath: string): boolean {
  const parts = jpath.split(".");
  return parts.length >= 2 && ARRAY_PATHS.has(parts.slice(-2).join("."));
}

export type ParamValue = string | number | boolean | undefined;
export type Params = Record<string, ParamValue>;

export interface YukiConfig {
  accessKey: string;
  administrationId: string;
  baseUrl: string;
  /** Optional override; otherwise read from Administrations. */
  domainId?: string;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class YukiError extends Error {}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.YUKI_BASE_URL?.trim();
  if (explicit) return explicit.endsWith("/") ? explicit : `${explicit}/`;
  const region = (env.YUKI_REGION?.trim() || "be").toLowerCase();
  const host = REGION_HOSTS[region];
  if (!host) throw new YukiError(`Unknown YUKI_REGION "${region}". Use "be" or "nl", or set YUKI_BASE_URL.`);
  return host;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): YukiConfig {
  const cache = Number(env.YUKI_CACHE_SECONDS ?? 300);
  return {
    accessKey: env.YUKI_ACCESS_KEY?.trim() ?? "",
    administrationId: env.YUKI_ADMINISTRATION_ID?.trim() ?? "",
    domainId: env.YUKI_DOMAIN_ID?.trim() || undefined,
    baseUrl: resolveBaseUrl(env),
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

export function buildEnvelope(method: string, params: Params): string {
  const body = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `<${k}>${escapeXml(String(v))}</${k}>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">` +
    `<soap:Body><${method} xmlns="${NAMESPACE}">${body}</${method}></soap:Body></soap:Envelope>`
  );
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  // Keep everything as strings: invoice references, VAT numbers and GL codes
  // must not lose leading zeros. Numbers are converted where we know they are amounts.
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (_name, jpath) => isArrayPath(String(jpath)),
});

export function parseXml(xml: string): any {
  return parser.parse(xml);
}

function faultText(parsed: any): string | null {
  const fault = parsed?.Envelope?.Body?.Fault;
  if (!fault) return null;
  if (typeof fault.faultstring === "string") return fault.faultstring;
  const reason = fault.Reason?.Text;
  if (typeof reason === "string") return reason;
  if (reason?.["#text"]) return String(reason["#text"]);
  return JSON.stringify(fault);
}

/** Friendlier hints for the faults people actually hit. */
function explainFault(fault: string, url: string): string {
  if (/no active database/i.test(fault)) {
    return `${fault} (called ${url}. This usually means the wrong region: Belgian administrations live on YUKI_REGION=be, Dutch ones on YUKI_REGION=nl.)`;
  }
  if (/access key|accesskey|not authori[sz]ed|invalid key/i.test(fault)) {
    return `${fault} (check YUKI_ACCESS_KEY and that the needed webservices are ticked for this key in Yuki.)`;
  }
  if (/limit|maximum number of calls|quota/i.test(fault)) {
    return `${fault} (Yuki allows about 1000 webservice calls per day per domain by default.)`;
  }
  return fault;
}

export class YukiClient {
  private session: string | null = null;
  private domainId: string | undefined;
  private readonly cache = new Map<string, { expires: number; value: any }>();
  readonly calls: string[] = [];

  constructor(readonly config: YukiConfig) {
    this.domainId = config.domainId;
  }

  get configured(): boolean {
    return Boolean(this.config.accessKey && this.config.administrationId);
  }

  get administrationId(): string {
    return this.config.administrationId;
  }

  private assertConfigured() {
    if (!this.config.accessKey) {
      throw new YukiError(
        "Yuki is not connected yet: YUKI_ACCESS_KEY is not set. Create a webservice access key in Yuki and set it in the server's environment.",
      );
    }
    if (!this.config.administrationId) {
      throw new YukiError("YUKI_ADMINISTRATION_ID is not set. Use the administration ID shown next to the access key in Yuki.");
    }
  }

  /** Low-level SOAP call. Returns the parsed content of <MethodResult>. */
  async soap(service: string, method: string, params: Params): Promise<any> {
    const id = `${service}/${method}`;
    if (!READ_ONLY_METHODS.has(id)) {
      throw new YukiError(`Refused: ${id} is not on the read-only allowlist.`);
    }
    const url = `${this.config.baseUrl}${service}`;
    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(id);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: `"${NAMESPACE}${method}"`,
        },
        body: buildEnvelope(method, params),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new YukiError(`Network error calling Yuki (${method}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let parsed: any;
    try {
      parsed = parseXml(text);
    } catch {
      throw new YukiError(`Yuki returned HTTP ${res.status} with an unreadable body for ${method}.`);
    }
    const fault = faultText(parsed);
    if (fault) throw new YukiError(`Yuki error in ${method}: ${explainFault(fault, url)}`);
    if (!res.ok) throw new YukiError(`Yuki returned HTTP ${res.status} for ${method}.`);
    const body = parsed?.Envelope?.Body;
    if (!body) throw new YukiError(`Invalid SOAP response from Yuki for ${method}.`);
    const response = body[`${method}Response`];
    if (response === undefined) throw new YukiError(`Missing ${method}Response in Yuki answer.`);
    if (response === "" || response === null) return null;
    return `${method}Result` in response ? response[`${method}Result`] : response;
  }

  async getSession(force = false): Promise<string> {
    this.assertConfigured();
    if (this.session && !force) return this.session;
    const result = await this.soap("Accounting.asmx", "Authenticate", { accessKey: this.config.accessKey });
    const sid = typeof result === "string" ? result.trim() : String(result?.["#text"] ?? "").trim();
    if (!sid) throw new YukiError("Yuki Authenticate returned no session. Check the access key.");
    this.session = sid;
    return sid;
  }

  /**
   * Authenticated, cached call. `params` must NOT include sessionID; it is
   * prepended. Retries once with a fresh session when the session expired.
   */
  async call(service: string, method: string, params: Params = {}): Promise<any> {
    if (!READ_ONLY_METHODS.has(`${service}/${method}`)) {
      throw new YukiError(`Refused: ${service}/${method} is not on the read-only allowlist.`);
    }
    this.assertConfigured();
    const key = `${service}/${method}:${JSON.stringify(params)}`;
    const ttl = this.config.cacheSeconds * 1000;
    const hit = this.cache.get(key);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value;

    const run = async (sid: string) => this.soap(service, method, { sessionID: sid, ...params });
    let value: any;
    try {
      value = await run(await this.getSession());
    } catch (e) {
      if (e instanceof YukiError && /session/i.test(e.message)) {
        value = await run(await this.getSession(true));
      } else {
        throw e;
      }
    }
    if (ttl > 0) this.cache.set(key, { expires: Date.now() + ttl, value });
    return value;
  }

  /** The domain ID used by Contact.asmx; read from Administrations if not configured. */
  async getDomainId(): Promise<string> {
    if (this.domainId) return this.domainId;
    const admins = await this.call("Accounting.asmx", "Administrations");
    const list: any[] = admins?.Administrations?.Administration ?? [];
    const mine = list.find((a) => String(a["@_ID"]).toLowerCase() === this.administrationId.toLowerCase());
    const id = mine?.DomainID ? String(mine.DomainID) : "";
    if (!id) {
      throw new YukiError(
        "Could not find the domain ID for this administration. Set YUKI_DOMAIN_ID.",
      );
    }
    this.domainId = id;
    return id;
  }
}
