import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MyparcelClient, MyparcelError, configFromEnv, joinIds } from "./client.js";

export const SERVER_INFO = { name: "belgian-mcp-myparcel", version: "0.1.0" };

export const INSTRUCTIONS =
  "Access to one shop's MyParcel account (MyParcel.nl or its Belgian platform SendMyParcel.be): shipments, their " +
  "track and trace, and the delivery options and pickup points a carrier offers for an address. Prices are in euro " +
  "cents. Shipments hold recipients' names and addresses: show only what the user needs. " +
  "Read-only unless the operator set MYPARCEL_ALLOW_WRITE=1; write tools then exist and their description starts with \"Writes:\". " +
  "Start with myparcel_check_connection if you are unsure the connection works.";

export const READ_TOOL_NAMES = [
  "myparcel_check_connection",
  "myparcel_list_shipments",
  "myparcel_get_shipments",
  "myparcel_track_shipments",
  "myparcel_get_delivery_options",
  "myparcel_find_pickup_locations",
] as const;
export const WRITE_TOOL_NAMES = ["myparcel_create_shipment", "myparcel_create_labels", "myparcel_delete_concept_shipments"] as const;
export const TOOL_NAMES = [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES] as const;

let shared: MyparcelClient | null = null;
export function sharedMyparcelClient(): MyparcelClient {
  if (!shared) shared = new MyparcelClient(configFromEnv());
  return shared;
}

export function createServer(client: MyparcelClient = sharedMyparcelClient()): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTools(server, client);
  return server;
}

// ---------- helpers ----------

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
}
function fail(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
export const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true } as const;

/** Throws when the documented array is missing, so a changed answer never looks like "no results". */
function listAt(body: any, label: string, ...paths: string[][]): any[] {
  for (const p of paths) {
    let v = body;
    for (const k of p) v = v?.[k];
    if (Array.isArray(v)) return v;
  }
  throw new MyparcelError(`MyParcel answered ${label} without the documented ${paths.map((p) => p.join(".")).join(" or ")} array.`);
}

const bool01 = (v: boolean | undefined) => (v === undefined ? undefined : v ? 1 : 0);

// https://developer.myparcel.nl/api-reference/04.data-types.html (read 24 December 2026)
const SHIPMENT_STATUSES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 30, 31, 32, 33, 34, 35, 36, 37, 38];
const CARRIER_IDS = [1, 2, 3, 4, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];

const shipmentIds = z
  .array(z.number().int().positive())
  .min(1)
  .max(25)
  .describe("MyParcel shipment ids (the numeric id, not the barcode), at most 25");
const dateOrTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/, "Use YYYY-MM-DD or YYYY-MM-DD HH:MM:SS")
  .describe("YYYY-MM-DD or YYYY-MM-DD HH:MM:SS");
const countryCode = z
  .string()
  .regex(/^[A-Za-z]{2}$/)
  .transform((s) => s.toUpperCase())
  .describe("ISO 3166-1 alpha-2 country code, e.g. BE");
const platform = z
  .enum(["myparcel", "belgie"])
  .optional()
  .describe("Platform: belgie for a SendMyParcel.be (Belgian) account, myparcel for MyParcel.nl");
const carrierName = z
  .string()
  .min(2)
  .max(40)
  .optional()
  .describe("Carrier name as the reference examples write it, e.g. bpost or postnl");

export function registerTools(server: McpServer, client: MyparcelClient) {
  // ===================== READ TOOLS =====================

  server.registerTool(
    "myparcel_check_connection",
    {
      title: "Check the MyParcel connection",
      description:
        "Reads the first page of the account's shipments with the API key and returns only whether it worked, the total number of shipments, " +
        "the API host and whether write tools are on. Use first to test the setup, or when another tool reports an authentication problem.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const res = await client.request("GET", "/shipments", { query: { page: 1, size: 30 } });
        const results = res.body?.data?.search_results?.results;
        return ok({
          connected: true,
          shipments_in_account: typeof results === "number" ? results : null,
          apiUrl: client.config.apiUrl,
          writesEnabled: client.config.allowWrite,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "myparcel_list_shipments",
    {
      title: "Search shipments",
      description:
        "Searches the account's shipments and returns them with id, barcode, carrier, status number, recipient, options, price in euro cents and created date, " +
        "plus page, size and the total in results. Filter by free text (q searches every field), your own reference, status numbers or creation dates. " +
        "Use it for \"which parcels are still in concept\" (status 1) or \"what did we ship to this customer\".",
      inputSchema: {
        q: z.string().min(1).max(255).optional().describe("Free text searched in every field of the shipment, e.g. a name, postal code or barcode"),
        reference_identifier: z.string().min(1).max(255).optional().describe("Your own reference, e.g. the webshop order number"),
        status: z
          .array(z.number().int().refine((n) => SHIPMENT_STATUSES.includes(n), "Not a documented shipment status"))
          .min(1)
          .optional()
          .describe("Shipment status numbers: 1 concept, 2 registered, 3-6 en route, 7-11 and 19 delivered, 16 expired, 17 cancelled"),
        dropoff_today: z.boolean().optional().describe("Only shipments that must be dropped at a PostNL location today"),
        from: dateOrTimestamp.optional().describe("Created on or after (YYYY-MM-DD or YYYY-MM-DD HH:MM:SS)"),
        to: dateOrTimestamp.optional().describe("Created on or before (YYYY-MM-DD or YYYY-MM-DD HH:MM:SS)"),
        page: z.number().int().min(1).max(1000).optional().describe("Page number, 1 to 1000. Default 1."),
        size: z.number().int().min(30).max(200).optional().describe("Shipments per page, 30 to 200 (documented range). Default 30."),
        sort: z.string().min(1).max(60).optional().describe("Shipment field to sort on, e.g. created"),
        order: z.enum(["ASC", "DESC"]).optional().describe("Sort order. Default ASC."),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/shipments", {
          query: {
            q: a.q,
            reference_identifier: a.reference_identifier,
            status: a.status?.join(";"),
            dropoff_today: bool01(a.dropoff_today),
            from: a.from,
            to: a.to,
            page: a.page,
            size: a.size,
            sort: a.sort,
            order: a.order,
          },
        });
        const sr = res.body?.data?.search_results;
        const shipments = listAt(res.body, "GET /shipments", ["data", "search_results", "shipments"]);
        return ok({ shipments, returned: shipments.length, page: sr?.page ?? null, size: sr?.size ?? null, results: sr?.results ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "myparcel_get_shipments",
    {
      title: "Get shipments by id",
      description:
        "Returns up to 25 shipments by their MyParcel id, each with barcode, carrier, status number, recipient, sender, options, pickup point and price in euro cents. " +
        "Use it after a search or a webhook gave you ids and you need the full shipment.",
      inputSchema: { ids: shipmentIds },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/shipments/${joinIds(a.ids)}`);
        const shipments = listAt(res.body, "GET /shipments/{ids}", ["data", "shipments"], ["data", "search_results", "shipments"]);
        return ok({ shipments, returned: shipments.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "myparcel_track_shipments",
    {
      title: "Track shipments",
      description:
        "Returns the track and trace of up to 25 shipments: current status (number, main category such as sorting or delivered, and whether it is final), " +
        "the carrier's event code and description, the history, the carrier and consumer tracking links and, on request, the expected delivery window. " +
        "Use it for \"where is the parcel for order X\". Pass several ids in one call; the endpoint is rate limited.",
      inputSchema: {
        ids: shipmentIds,
        delivery_moment: z.boolean().optional().describe("Also return the expected or estimated delivery window (slower, so off by default)"),
        language: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/).optional().describe("Accept-Language for the descriptions, e.g. en_GB as in the reference example"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", `/tracktraces/${joinIds(a.ids)}`, {
          query: { extra_info: a.delivery_moment ? "delivery_moment" : undefined },
          acceptLanguage: a.language,
        });
        const tracktraces = listAt(res.body, "GET /tracktraces/{ids}", ["data", "tracktraces"]);
        return ok({ tracktraces, returned: tracktraces.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  const addressQuery = {
    cc: countryCode.describe("Country of the delivery address, e.g. BE"),
    postal_code: z.string().min(2).max(12).describe("Postal code of the delivery address, e.g. 1000"),
    number: z.string().min(1).max(20).describe("House number of the delivery address"),
    city: z.string().min(1).max(100).optional().describe("City; narrows results outside the Netherlands (bpost and DPD)"),
    street: z.string().min(1).max(200).optional().describe("Street; narrows results outside the Netherlands"),
    platform,
    carrier: carrierName,
  };

  server.registerTool(
    "myparcel_get_delivery_options",
    {
      title: "Delivery options for an address",
      description:
        "Returns the delivery days a carrier offers for an address, each with time windows, delivery type (1 morning, 2 standard, 3 evening) and price in euro cents. " +
        "Use it to answer \"when can bpost deliver to this Belgian address\". Public endpoint: the API key is not sent. Rate limit 60 calls a minute.",
      inputSchema: {
        ...addressQuery,
        delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Wanted delivery date, YYYY-MM-DD"),
        cutoff_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional().describe("Latest order time for same-day drop-off, e.g. 15:30:00 (default 15:30)"),
        dropoff_days: z.array(z.number().int().min(0).max(6)).min(1).optional().describe("Days the shop hands in parcels, 0 = Sunday to 6 = Saturday"),
        dropoff_delay: z.number().int().min(0).max(14).optional().describe("Days needed to pick and pack, 0 to 14"),
        deliverydays_window: z.number().int().min(1).max(14).optional().describe("How many days ahead to show, 1 to 14"),
        exclude_delivery_type: z.array(z.number().int().min(1).max(4)).min(1).optional().describe("Delivery types to leave out (1 morning, 3 evening, 4 pickup); standard cannot be excluded"),
        monday_delivery: z.boolean().optional().describe("Offer Monday delivery (needs Saturday in dropoff_days)"),
        saturday_delivery: z.boolean().optional().describe("Offer Saturday delivery for bpost (parcel handed in before 15:00 on Friday)"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        // Without ";version=2.0" the API answers in the documented data.delivery shape with prices. With it, a live
        // call on 24 December 2026 returned an undocumented data.deliveries shape without prices.
        const res = await client.request("GET", "/delivery_options", {
          public: true,
          accept: "application/json;charset=utf-8",
          query: {
            platform: a.platform,
            carrier: a.carrier,
            cc: a.cc,
            postal_code: a.postal_code,
            number: a.number,
            city: a.city,
            street: a.street,
            delivery_date: a.delivery_date,
            cutoff_time: a.cutoff_time,
            dropoff_days: a.dropoff_days?.join(","),
            dropoff_delay: a.dropoff_delay,
            deliverydays_window: a.deliverydays_window,
            exclude_delivery_type: a.exclude_delivery_type?.join(","),
            monday_delivery: bool01(a.monday_delivery),
            saturday_delivery: bool01(a.saturday_delivery),
          },
        });
        const delivery = listAt(res.body, "GET /delivery_options", ["data", "delivery"]);
        const pickup = Array.isArray(res.body?.data?.pickup) ? res.body.data.pickup : undefined;
        return ok({ delivery, ...(pickup ? { pickup } : {}), message: res.body?.data?.message ?? undefined });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "myparcel_find_pickup_locations",
    {
      title: "Pickup points near an address",
      description:
        "Returns the carrier's pickup points near an address, each with address, location name, location_code, retail_network_id, distance in metres, " +
        "coordinates, opening hours and pickup possibilities. Use it to find the bpost or DPD point a parcel can go to, then pass its fields as pickup to " +
        "myparcel_create_shipment. Public endpoint: the API key is not sent. Rate limit 60 calls a minute.",
      inputSchema: {
        ...addressQuery,
        latitude: z.number().min(-90).max(90).optional().describe("Search around this latitude instead (use with longitude)"),
        longitude: z.number().min(-180).max(180).optional().describe("Search around this longitude instead (use with latitude)"),
        exclude_parcel_lockers: z.boolean().optional().describe("Leave out parcel lockers"),
      },
      annotations: READ_ONLY,
    },
    async (a) => {
      try {
        const res = await client.request("GET", "/pickup_locations", {
          public: true,
          accept: "application/json;charset=utf-8;version=2.0",
          query: {
            platform: a.platform,
            carrier: a.carrier,
            cc: a.cc,
            postal_code: a.postal_code,
            number: a.number,
            city: a.city,
            street: a.street,
            latitude: a.latitude,
            longitude: a.longitude,
            exclude_parcel_lockers: bool01(a.exclude_parcel_lockers),
          },
        });
        const pickup_locations = listAt(res.body, "GET /pickup_locations", ["data", "pickup_locations"]);
        return ok({ pickup_locations, returned: pickup_locations.length });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ===================== WRITE TOOLS =====================
  // Registered only with MYPARCEL_ALLOW_WRITE=1.

  if (client.config.allowWrite) {
    const address = z.object({
      cc: countryCode,
      postal_code: z.string().min(2).max(12).optional().describe("Postal code; required for NL and EU destinations except IE"),
      city: z.string().min(1).max(255),
      street: z.string().min(1).max(255),
      number: z.string().min(1).max(20).optional().describe("House number; required for domestic NL and BE shipments"),
      number_suffix: z.string().max(20).optional(),
      box_number: z.string().max(8).optional().describe("Belgian addresses only: bus or box number, up to 8 characters"),
      person: z.string().min(1).max(40).describe("Recipient name, up to 40 characters"),
      company: z.string().max(255).optional(),
      email: z.string().email().optional(),
      phone: z.string().max(40).optional(),
    });

    server.registerTool(
      "myparcel_create_shipment",
      {
        title: "Create a concept shipment",
        description:
          "Writes: creates one concept shipment (status 1) in the MyParcel account for a recipient inside the EU and returns its id. " +
          "Nothing is sent to the carrier and nothing is invoiced until a label is made and the parcel is shipped, and a concept can be deleted. " +
          "Only call this after the user confirmed the carrier, the address and the options. Non-EU shipments (customs) are not supported here.",
        inputSchema: {
          carrier: z
            .number()
            .int()
            .refine((n) => CARRIER_IDS.includes(n), "Not a documented carrier id")
            .describe("Carrier id: 1 PostNL, 2 bpost (SendMyParcel.be only), 4 DPD, 9 DHL For You, 10 DHL Parcel Connect, 11 DHL Europlus"),
          reference_identifier: z.string().min(1).max(255).optional().describe("Your own reference, e.g. the webshop order number"),
          recipient: address,
          package_type: z.number().int().min(1).max(7).describe("1 package, 2 mailbox package, 3 letter, 4 digital stamp, 5 pallet, 6 small package, 7 envelope. SendMyParcel allows 1 and 2."),
          delivery_type: z.number().int().min(1).max(4).optional().describe("1 morning, 2 standard, 3 evening, 4 pickup (then pickup is needed)"),
          delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional().describe("YYYY-MM-DD HH:MM:SS; required when delivery_type is set to a specific day"),
          signature: z.boolean().optional(),
          only_recipient: z.boolean().optional(),
          return_if_not_home: z.boolean().optional().describe("Return the package if the recipient is not home (the API's return option)"),
          age_check: z.boolean().optional().describe("Recipient must sign and be at least 18"),
          saturday_delivery: z.boolean().optional(),
          insurance_cents: z.number().int().positive().optional().describe("Insured amount in euro cents, e.g. 50000 for EUR 500"),
          label_description: z.string().max(255).optional().describe("Text printed on the label"),
          pickup: z
            .object({
              location_code: z.string().min(1).max(60),
              location_name: z.string().min(1).max(255),
              street: z.string().min(1).max(255),
              number: z.string().min(1).max(20),
              postal_code: z.string().min(2).max(12),
              city: z.string().min(1).max(255),
              cc: countryCode.optional(),
              retail_network_id: z.string().max(60).optional(),
            })
            .optional()
            .describe("Pickup point from myparcel_find_pickup_locations, for delivery_type 4"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          if (a.delivery_type === 4 && !a.pickup) throw new MyparcelError("delivery_type 4 (pickup) needs a pickup point; find one with myparcel_find_pickup_locations.");
          const options: Record<string, unknown> = {
            package_type: a.package_type,
            delivery_type: a.delivery_type,
            delivery_date: a.delivery_date,
            signature: bool01(a.signature),
            only_recipient: bool01(a.only_recipient),
            return: bool01(a.return_if_not_home),
            age_check: bool01(a.age_check),
            saturday_delivery: bool01(a.saturday_delivery),
            insurance: a.insurance_cents ? { amount: a.insurance_cents, currency: "EUR" } : undefined,
            label_description: a.label_description,
          };
          for (const k of Object.keys(options)) if (options[k] === undefined) delete options[k];
          const shipment: Record<string, unknown> = { carrier: a.carrier, recipient: a.recipient, options };
          if (a.reference_identifier) shipment.reference_identifier = a.reference_identifier;
          if (a.pickup) shipment.pickup = a.pickup;
          const res = await client.request("POST", "/shipments", {
            contentType: "application/vnd.shipment+json;version=1.1;charset=utf-8",
            json: { data: { shipments: [shipment] } },
          });
          const ids = listAt(res.body, "POST /shipments", ["data", "ids"]);
          return ok({ created: ids, status: "concept" });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "myparcel_create_labels",
      {
        title: "Create shipping labels",
        description:
          "Writes: makes the labels for up to 25 shipments and returns a link to the PDF. A concept shipment becomes registered with the carrier, " +
          "and the shipment is invoiced once the parcel is shipped; an account that pays in advance gets HTTP 402 with payment instructions instead. " +
          "Only call this when the user wants to ship these parcels now.",
        inputSchema: {
          ids: shipmentIds,
          format: z.enum(["A4", "A6"]).optional().describe("Paper size. A4 allows label positions; a shipment with a customs form needs A4."),
          positions: z.array(z.number().int().min(1).max(4)).min(1).max(4).optional().describe("A4 only: positions on the first sheet, 1 top-left to 4 bottom-right"),
        },
        annotations: WRITE,
      },
      async (a) => {
        try {
          if (a.positions && a.format !== "A4") throw new MyparcelError("positions only work with format A4.");
          const res = await client.request("GET", `/shipment_labels/${joinIds(a.ids)}`, {
            write: true,
            accept: "application/json;charset=utf-8",
            query: { format: a.format, positions: a.positions?.join(",") },
          });
          const url = res.body?.data?.pdfs?.url;
          if (typeof url !== "string") throw new MyparcelError("MyParcel answered GET /shipment_labels without the documented data.pdfs.url.");
          return ok({ pdf_url: url, shipment_ids: a.ids });
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "myparcel_delete_concept_shipments",
      {
        title: "Delete concept shipments",
        description:
          "Writes: permanently deletes up to 25 shipments that are still concepts (status 1, no label yet). This cannot be undone. " +
          "MyParcel refuses shipments that already have a label (HTTP 422). Only call this after the user confirmed which shipments to remove.",
        inputSchema: { ids: shipmentIds },
        annotations: WRITE_DESTRUCTIVE,
      },
      async (a) => {
        try {
          const res = await client.request("DELETE", `/shipments/${joinIds(a.ids)}`);
          return ok({ deleted: a.ids, http_status: res.status });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
