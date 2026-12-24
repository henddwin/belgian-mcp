/**
 * Minimal Companyweb "à la carte" SOAP client (service version 2.0).
 *
 * Operation names, request element names and their order, SOAPAction values
 * and every response field come from the public WSDL at
 * https://connect.companyweb.be/V2.0/alacarteService.asmx?WSDL (read 15 December 2026, re-checked 24 December 2026).
 *
 * The WSDL does not say how LoginHash is computed; Companyweb's own
 * documentation at https://docs.companyweb.be sits behind a login. The
 * formula used here (SHA-1 of today's date + login + password + integrator
 * secret, lower-cased) is the one in the open-source OCA Odoo connector
 * (https://github.com/OCA/l10n-belgium, module companyweb_base). No code was
 * copied from it. Treat the formula as unverified until Companyweb confirms it.
 *
 * Read operations are always allowed. Confirming alert changes (Alerts_FetchBulk
 * with ConfirmedCompanies) is refused unless the client was created with allowWrite
 * (COMPANYWEB_ALLOW_WRITE=1). The two Alerts_Add* operations are never sent.
 */
import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";

export const DEFAULT_BASE_URL = "https://connect.companyweb.be/V2.0/alacarteService.asmx";
const NAMESPACE = "ALaCarte";
const SOAP_ACTION_PREFIX = "ALaCarte/AlacarteServiceV2_0/";

/** Operations of AlacarteServiceV2_0 that this server sends. Everything else in the WSDL is refused. */
export const READ_OPERATIONS = new Set(["SearchCompanies", "GetCompanyByVat", "GetCompanyByRegistrationNumber", "Alerts_FetchBulk"]);
/**
 * Operations in the WSDL that this server deliberately never sends. Alerts_AddCompany and
 * Alerts_AddListOfCompanies need an IdentifierType whose allowed values are not published anywhere public,
 * so a tool for them would have to guess. Add companies to the alert list in the Companyweb web app instead.
 */
export const UNSUPPORTED_OPERATIONS = new Set(["Alerts_AddCompany", "Alerts_AddListOfCompanies"]);

/** Alerts_FetchBulk with a ConfirmedCompanies list confirms alert changes: that changes state and needs allowWrite. */
export function isWriteCall(operation: string, fields: XmlNode[]): boolean {
  return operation === "Alerts_FetchBulk" && fields.some(([tag, v]) => tag === "ConfirmedCompanies" && v !== undefined);
}

export const LANGUAGES = ["NL", "FR", "EN"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Ordered XML content: the WSDL uses xsd:sequence, so element order matters. */
export type XmlValue = string | number | boolean | undefined | XmlNode[];
export type XmlNode = [tag: string, value: XmlValue];

export interface CompanywebConfig {
  login: string;
  password: string;
  serviceIntegrator: string;
  integratorSecret: string;
  language: Language;
  baseUrl: string;
  allowWrite: boolean;
  cacheSeconds: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  /** Clock override for tests (the login hash contains today's date). */
  now?: () => Date;
}

export class CompanywebError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
  }
}

export function parseLanguage(value: string | undefined, fallback: Language = "EN"): Language {
  const v = (value ?? "").trim().toUpperCase();
  if (!v) return fallback;
  if ((LANGUAGES as readonly string[]).includes(v)) return v as Language;
  throw new CompanywebError(`Unknown language "${value}". Use NL, FR or EN.`);
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CompanywebConfig {
  const cache = Number(env.COMPANYWEB_CACHE_SECONDS ?? 900);
  return {
    login: env.COMPANYWEB_LOGIN?.trim() ?? "",
    password: env.COMPANYWEB_PASSWORD ?? "",
    serviceIntegrator: env.COMPANYWEB_SERVICE_INTEGRATOR?.trim() ?? "",
    integratorSecret: env.COMPANYWEB_INTEGRATOR_SECRET?.trim() ?? "",
    language: parseLanguage(env.COMPANYWEB_LANGUAGE),
    baseUrl: env.COMPANYWEB_BASE_URL?.trim() || DEFAULT_BASE_URL,
    allowWrite: env.COMPANYWEB_ALLOW_WRITE === "1",
    cacheSeconds: Number.isFinite(cache) && cache >= 0 ? cache : 900,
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

function renderNodes(nodes: XmlNode[]): string {
  return nodes
    .filter(([, v]) => v !== undefined)
    .map(([tag, v]) => `<${tag}>${Array.isArray(v) ? renderNodes(v) : escapeXml(String(v))}</${tag}>`)
    .join("");
}

export function buildEnvelope(operation: string, request: XmlNode[]): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soap:Body><${operation} xmlns="${NAMESPACE}"><request>${renderNodes(request)}</request></${operation}></soap:Body></soap:Envelope>`
  );
}

/** Today's date in Belgium as YYYYMMDD (Companyweb is a Belgian service; the hash changes at midnight). */
export function brusselsDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now)
    .replace(/-/g, "");
}

/** LoginHash: sha1(lowercase(YYYYMMDD + login + password + secret)) as hex. Unverified, see the file header. */
export function loginHash(login: string, password: string, secret: string, now: Date = new Date()): string {
  const text = (brusselsDate(now) + login + password + secret).toLowerCase();
  return crypto.createHash("sha1").update(text, "utf8").digest("hex");
}

// Elements that repeat inside an ArrayOf... wrapper in the WSDL. They must parse as arrays even with one item.
const ARRAY_ITEMS = new Set([
  "SearchResponseItem",
  "AlertCompany",
  "InvalidAlertCompany",
  "ConfirmedCompany",
  "CompanyResponseV2_0",
  "string",
  "Activity",
  "Establishment",
  "JointCommitee",
  "Participation",
  "RszPublication",
  "JudicialAgreement",
  "Curator",
  "Publication",
  "Balance",
  "DeclarationOfLiabilityParty",
  "KycLinkedCompany",
  "KycLinkedPerson",
  "PeppolBusinessCard",
  "LeiRecord",
  "CustomValue",
  "RadarCategory",
  "PeppolDocumentType",
  "KycLink",
]);
// These item names equal the name of their wrapper element (ManagementList.Management holds Management items,
// Balance.BalanceData holds BalanceData items), so only the inner one is the array.
const SAME_NAME_ITEMS = new Set(["Management", "BalanceData"]);

function isArrayPath(name: string, jpath: string): boolean {
  if (ARRAY_ITEMS.has(name)) return true;
  if (SAME_NAME_ITEMS.has(name)) {
    const parts = jpath.split(".");
    return parts.length >= 2 && parts[parts.length - 2] === name;
  }
  return false;
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  // Keep everything as text: registration and VAT numbers must not lose leading zeros.
  parseTagValue: false,
  trimValues: true,
  isArray: (name, jpath) => isArrayPath(name, String(jpath)),
});

export function parseXml(xml: string): any {
  return parser.parse(xml);
}

function faultText(parsed: any): string | null {
  const fault = parsed?.Envelope?.Body?.Fault;
  if (!fault) return null;
  if (typeof fault.faultstring === "string") return fault.faultstring;
  return JSON.stringify(fault);
}

/** First 300 characters of a non-SOAP error body as plain text, so an HTTP error carries the vendor's message. */
export function bodyExcerpt(text: string): string {
  return text
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export class CompanywebClient {
  private readonly cache = new Map<string, { expires: number; value: any }>();
  /** Operations sent to Companyweb, in order (cache hits are not listed). */
  readonly calls: string[] = [];

  constructor(readonly config: CompanywebConfig) {}

  get configured(): boolean {
    const c = this.config;
    return Boolean(c.login && c.password && c.serviceIntegrator && c.integratorSecret);
  }

  get allowWrite(): boolean {
    return this.config.allowWrite;
  }

  private assertConfigured() {
    const c = this.config;
    const missing = [
      !c.login && "COMPANYWEB_LOGIN",
      !c.password && "COMPANYWEB_PASSWORD",
      !c.serviceIntegrator && "COMPANYWEB_SERVICE_INTEGRATOR",
      !c.integratorSecret && "COMPANYWEB_INTEGRATOR_SECRET",
    ].filter(Boolean);
    if (missing.length) {
      throw new CompanywebError(
        `Companyweb is not connected yet: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. ` +
          "You need a Companyweb login and password plus the integrator name and secret that Companyweb issues for API access.",
      );
    }
  }

  /** The five trailing request elements every operation shares, in WSDL order. */
  private credentials(language?: Language): XmlNode[] {
    const c = this.config;
    const now = c.now ? c.now() : new Date();
    return [
      ["Login", c.login],
      ["Password", c.password],
      ["ServiceIntegrator", c.serviceIntegrator],
      ["LoginHash", loginHash(c.login, c.password, c.integratorSecret, now)],
      ["Language", language ?? c.language],
    ];
  }

  /**
   * One SOAP call. `fields` are the operation's own request elements in WSDL
   * order; the credentials and language are appended. Returns the parsed
   * <OperationResult> after checking StatusCode (0 means success).
   */
  async call(operation: string, fields: XmlNode[], opts: { language?: Language; cache?: boolean } = {}): Promise<any> {
    if (UNSUPPORTED_OPERATIONS.has(operation)) {
      throw new CompanywebError(`Refused: ${operation} is not supported by this server. Add companies to the alert list in the Companyweb web app.`);
    }
    if (!READ_OPERATIONS.has(operation)) {
      throw new CompanywebError(`Refused: ${operation} is not an operation this server knows.`);
    }
    const isWrite = isWriteCall(operation, fields);
    if (isWrite && !this.config.allowWrite) {
      throw new CompanywebError(`Refused: confirming alert changes (${operation} with ConfirmedCompanies) changes state. Set COMPANYWEB_ALLOW_WRITE=1 to allow it.`);
    }
    this.assertConfigured();

    const language = opts.language ?? this.config.language;
    const ttl = opts.cache && !isWrite ? this.config.cacheSeconds * 1000 : 0;
    const key = `${operation}:${language}:${JSON.stringify(fields)}`;
    const hit = this.cache.get(key);
    if (ttl > 0 && hit && hit.expires > Date.now()) return hit.value;

    const doFetch = this.config.fetchImpl ?? fetch;
    this.calls.push(operation);
    let res: Response;
    try {
      res = await doFetch(this.config.baseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: `"${SOAP_ACTION_PREFIX}${operation}"`,
        },
        body: buildEnvelope(operation, [...fields, ...this.credentials(language)]),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new CompanywebError(`Network error calling Companyweb (${operation}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let parsed: any;
    try {
      parsed = parseXml(text);
    } catch {
      throw new CompanywebError(`Companyweb returned HTTP ${res.status} with an unreadable body for ${operation}.`);
    }
    const fault = faultText(parsed);
    if (fault) throw new CompanywebError(`Companyweb returned HTTP ${res.status} for ${operation}: ${fault}`);
    if (!res.ok) {
      const excerpt = bodyExcerpt(text);
      throw new CompanywebError(`Companyweb returned HTTP ${res.status} for ${operation}${excerpt ? `: ${excerpt}` : "."}`);
    }
    const result = parsed?.Envelope?.Body?.[`${operation}Response`]?.[`${operation}Result`];
    if (result === undefined || result === null || typeof result !== "object") {
      throw new CompanywebError(`Companyweb returned HTTP ${res.status} for ${operation} without a ${operation}Result.`);
    }
    const code = Number(result.StatusCode);
    if (code !== 0) {
      const message = typeof result.StatusMessage === "string" && result.StatusMessage ? result.StatusMessage : "(no message)";
      throw new CompanywebError(`Companyweb status ${result.StatusCode} in ${operation}: ${message}`, Number.isFinite(code) ? code : undefined);
    }
    if (ttl > 0) this.cache.set(key, { expires: Date.now() + ttl, value: result });
    return result;
  }
}
