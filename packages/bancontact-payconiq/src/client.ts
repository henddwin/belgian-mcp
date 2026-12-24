/**
 * Client for the Bancontact Pro merchant API (formerly "Payconiq by Bancontact").
 *
 * Every path, parameter, header and field comes from the three OpenAPI
 * documents on the Bancontact Pro Developer Portal (read December 2026):
 *   - Payment V3 API 3.6.5            https://docs.bancontactpro.com/apis/merchant-payment.openapi
 *   - Payment Refund Service API 3.0.3 https://docs.bancontactpro.com/apis/refund-public.openapi
 *   - Merchant Reconciliation API 3.0.1 https://docs.bancontactpro.com/apis/merchant-reconciliation.openapi
 *
 * Only operations listed in OPERATIONS can be called. Operations marked
 * `write` are refused unless the client was created with allowWrite
 * (BANCONTACT_PAYCONIQ_ALLOW_WRITE=1), before a request leaves the process.
 */
import crypto from "node:crypto";

export const HOSTS: Record<string, string> = {
  prod: "https://merchant.api.bancontact.net",
  preprod: "https://merchant.api.preprod.bancontact.net",
};

export type AuthKind = "apiKey" | "jwsRefund" | "jwsReconciliation";

export interface Operation {
  method: "GET" | "POST" | "DELETE";
  /** Path template; {name} segments are filled from pathParams. */
  path: string;
  write: boolean;
  auth: AuthKind;
}

/** Every call this server can make. Nothing outside this table leaves the process. */
export const OPERATIONS = {
  getPayment: { method: "GET", path: "/v3/payments/{id}", write: false, auth: "apiKey" },
  // A POST, but it only searches: the query travels in the JSON body.
  searchPayments: { method: "POST", path: "/v3/payments/search", write: false, auth: "apiKey" },
  getRefundIban: { method: "GET", path: "/v3/payments/{id}/debtor/refundIban", write: false, auth: "apiKey" },
  getRefund: { method: "GET", path: "/v3/payments/{paymentId}/refunds/{refundId}", write: false, auth: "jwsRefund" },
  listPayouts: { method: "GET", path: "/v3/reconciliation/payouts", write: false, auth: "jwsReconciliation" },
  listPayoutPayments: { method: "GET", path: "/v3/reconciliation/payments", write: false, auth: "jwsReconciliation" },
  listPayoutRefunds: { method: "GET", path: "/v3/reconciliation/refunds", write: false, auth: "jwsReconciliation" },
  createPayment: { method: "POST", path: "/v3/payments", write: true, auth: "apiKey" },
  createPosPayment: { method: "POST", path: "/v3/payments/pos", write: true, auth: "apiKey" },
  cancelPayment: { method: "DELETE", path: "/v3/payments/{id}", write: true, auth: "apiKey" },
  acknowledgePayment: { method: "POST", path: "/v3/payments/{id}/acknowledge", write: true, auth: "apiKey" },
  createRefund: { method: "POST", path: "/v3/payments/{paymentId}/refunds", write: true, auth: "jwsRefund" },
} as const satisfies Record<string, Operation>;

export type OperationName = keyof typeof OPERATIONS;

export interface BancontactConfig {
  apiKey: string;
  environment: string;
  baseUrl: string;
  allowWrite: boolean;
  /** Payment profile ID (PPID) of the product; used for QR links and as JWS subject. */
  profileId?: string;
  /** Merchant ID; the JWS issuer for the reconciliation API. */
  merchantId?: string;
  /** Key ID of the merchant's signing key, as published in the merchant's JWKS. */
  jwsKid?: string;
  /** EC P-256 private key in PEM, used for ES256 request signatures. */
  jwsPrivateKey?: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class BancontactError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly traceId?: string,
  ) {
    super(message);
  }
}

export function resolveBaseUrl(env: NodeJS.ProcessEnv = process.env): { baseUrl: string; environment: string } {
  const explicit = env.BANCONTACT_PAYCONIQ_BASE_URL?.trim();
  if (explicit) {
    let u: URL;
    try {
      u = new URL(explicit);
    } catch {
      throw new BancontactError(`BANCONTACT_PAYCONIQ_BASE_URL is not a valid URL: ${explicit}`);
    }
    if (u.protocol !== "https:") throw new BancontactError("BANCONTACT_PAYCONIQ_BASE_URL must use https.");
    return { baseUrl: u.origin, environment: "custom" };
  }
  const environment = (env.BANCONTACT_PAYCONIQ_ENV?.trim() || "prod").toLowerCase();
  const baseUrl = HOSTS[environment];
  if (!baseUrl) {
    throw new BancontactError(
      `Unknown BANCONTACT_PAYCONIQ_ENV "${environment}". Use "prod" or "preprod", or set BANCONTACT_PAYCONIQ_BASE_URL.`,
    );
  }
  return { baseUrl, environment };
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): BancontactConfig {
  const { baseUrl, environment } = resolveBaseUrl(env);
  const pem = env.BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY?.trim();
  return {
    apiKey: env.BANCONTACT_PAYCONIQ_API_KEY?.trim() ?? "",
    environment,
    baseUrl,
    allowWrite: env.BANCONTACT_PAYCONIQ_ALLOW_WRITE === "1",
    profileId: env.BANCONTACT_PAYCONIQ_PROFILE_ID?.trim() || undefined,
    merchantId: env.BANCONTACT_PAYCONIQ_MERCHANT_ID?.trim() || undefined,
    jwsKid: env.BANCONTACT_PAYCONIQ_JWS_KID?.trim() || undefined,
    // Hosting dashboards often store a PEM on one line with literal \n.
    jwsPrivateKey: pem ? pem.replace(/\\n/g, "\n") : undefined,
    timeoutMs: 30_000,
  };
}

const b64url = (input: string | Buffer) => Buffer.from(input).toString("base64url");

const CLAIM = "https://payconiq.com/";

export interface JwsInput {
  privateKeyPem: string;
  kid: string;
  /** Payment profile ID of the merchant. */
  sub: string;
  iss: string;
  /** Request path, for example /v3/reconciliation/payouts. */
  path: string;
  /** Exact request body, or an empty string when the request has none. */
  payload: string;
  now?: Date;
  jti?: string;
}

/**
 * Detached ES256 JSON Web Signature for the `Signature` request header, built
 * as the refund and reconciliation specifications describe:
 * base64url(JOSE header) + ".." + base64url(signature over header.payload).
 */
export function signDetachedJws(input: JwsInput): string {
  const header = {
    typ: "jose+json",
    kid: input.kid,
    alg: "ES256",
    [`${CLAIM}sub`]: input.sub,
    [`${CLAIM}iss`]: input.iss,
    [`${CLAIM}iat`]: (input.now ?? new Date()).toISOString(),
    [`${CLAIM}jti`]: input.jti ?? crypto.randomUUID(),
    [`${CLAIM}path`]: input.path,
    crit: [`${CLAIM}sub`, `${CLAIM}iss`, `${CLAIM}iat`, `${CLAIM}jti`, `${CLAIM}path`],
  };
  const protectedHeader = b64url(JSON.stringify(header));
  const signingInput = `${protectedHeader}.${b64url(input.payload)}`;
  let signature: Buffer;
  try {
    signature = crypto.sign("sha256", Buffer.from(signingInput), { key: input.privateKeyPem, dsaEncoding: "ieee-p1363" });
  } catch (e) {
    throw new BancontactError(
      `BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY could not be used to sign (expected an EC P-256 private key in PEM): ${
        e instanceof Error ? e.message : e
      }`,
    );
  }
  return `${protectedHeader}..${b64url(signature)}`;
}

export type QueryValue = string | number | undefined;

export interface CallOptions {
  pathParams?: Record<string, string>;
  query?: Record<string, QueryValue>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface Recorded {
  operation: OperationName;
  method: string;
  url: string;
}

export class BancontactClient {
  /** Calls made so far (operation, method, URL). Never contains the key or a body. */
  readonly calls: Recorded[] = [];

  constructor(readonly config: BancontactConfig) {}

  get configured(): boolean {
    return Boolean(this.config.apiKey);
  }

  get jwsConfigured(): boolean {
    const c = this.config;
    return Boolean(c.jwsPrivateKey && c.jwsKid && c.profileId);
  }

  private signature(auth: AuthKind, path: string, payload: string): string {
    const c = this.config;
    const missing = [
      ["BANCONTACT_PAYCONIQ_JWS_PRIVATE_KEY", c.jwsPrivateKey],
      ["BANCONTACT_PAYCONIQ_JWS_KID", c.jwsKid],
      ["BANCONTACT_PAYCONIQ_PROFILE_ID", c.profileId],
      ...(auth === "jwsReconciliation" ? [["BANCONTACT_PAYCONIQ_MERCHANT_ID", c.merchantId] as const] : []),
    ]
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (missing.length) {
      throw new BancontactError(
        `This call needs a signed request (JWS), which is not set up: ${missing.join(", ")} missing. ` +
          "The refund and reconciliation APIs do not accept the API key. Bancontact Pro support has to activate them " +
          "for your product and register the address of your public key (JWKS); see the README.",
      );
    }
    return signDetachedJws({
      privateKeyPem: c.jwsPrivateKey!,
      kid: c.jwsKid!,
      sub: c.profileId!,
      // The refund specification fixes the issuer to "Payconiq"; the reconciliation specification asks for the merchant ID.
      iss: auth === "jwsReconciliation" ? c.merchantId! : "Payconiq",
      path,
      payload,
    });
  }

  /** Runs one operation from OPERATIONS. Returns the parsed JSON body, or null when the API answers without one. */
  async call(name: OperationName, opts: CallOptions = {}): Promise<any> {
    const op: Operation | undefined = (OPERATIONS as Record<string, Operation>)[name];
    if (!op) throw new BancontactError(`Refused: "${name}" is not an operation this server knows.`);
    if (op.write && !this.config.allowWrite) {
      throw new BancontactError(`Refused: ${name} changes data and BANCONTACT_PAYCONIQ_ALLOW_WRITE is not 1.`);
    }
    let path: string = op.path;
    for (const [k, v] of Object.entries(opts.pathParams ?? {})) path = path.replace(`{${k}}`, encodeURIComponent(v));
    if (path.includes("{")) throw new BancontactError(`Missing path parameter for ${name}: ${path}`);

    const url = new URL(path, this.config.baseUrl);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const payload = opts.body === undefined ? "" : JSON.stringify(opts.body);
    const headers: Record<string, string> = { Accept: "application/json", ...(opts.headers ?? {}) };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (op.auth === "apiKey") {
      if (!this.config.apiKey) {
        throw new BancontactError(
          "Bancontact Pro is not connected yet: BANCONTACT_PAYCONIQ_API_KEY is not set. Copy the API key of your product " +
            "from the Bancontact Pro portal and set it in the server's environment.",
        );
      }
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    } else {
      headers.Signature = this.signature(op.auth, path, payload);
    }

    this.calls.push({ operation: name, method: op.method, url: url.toString() });
    const doFetch = this.config.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(url.toString(), {
        method: op.method,
        headers,
        body: opts.body === undefined ? undefined : payload,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (e) {
      throw new BancontactError(`Network error calling Bancontact Pro (${name}): ${e instanceof Error ? e.message : e}`);
    }
    const text = await res.text();
    let parsed: any = null;
    if (text.trim()) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (res.ok) throw new BancontactError(`Bancontact Pro returned HTTP ${res.status} with a body that is not JSON for ${name}.`, res.status);
      }
    }
    if (!res.ok) throw toError(name, res, parsed, text, op.auth);
    return parsed;
  }
}

function toError(name: string, res: Response, parsed: any, text: string, auth: AuthKind): BancontactError {
  const code = typeof parsed?.code === "string" ? parsed.code : undefined;
  const vendorMessage = typeof parsed?.message === "string" ? parsed.message : text.trim().slice(0, 300);
  const traceId = typeof parsed?.traceId === "string" ? parsed.traceId : undefined;
  let msg = `Bancontact Pro returned HTTP ${res.status}${code ? ` ${code}` : ""} for ${name}`;
  msg += vendorMessage ? `: ${vendorMessage}` : ".";
  if (traceId) msg += ` (traceId ${traceId}; quote it to devsupport@bancontact.com)`;
  if ((res.status === 401 || res.status === 403) && auth === "apiKey") {
    msg += " Check that the key belongs to this environment (prod or preprod) and to the product that owns the payment; each product has its own key.";
  } else if (res.status === 401 || res.status === 403) {
    msg +=
      " This call is signed (JWS): check that Bancontact Pro support activated this API for your product, that they have the address of " +
      "your JWKS, and that BANCONTACT_PAYCONIQ_JWS_KID matches the key published there.";
  }
  if (res.status === 429) {
    const retry = res.headers.get("Retry-After");
    msg += retry ? ` Rate limit reached; retry after ${retry} seconds.` : " Rate limit reached; wait before retrying.";
  }
  return new BancontactError(msg, res.status, code, traceId);
}
