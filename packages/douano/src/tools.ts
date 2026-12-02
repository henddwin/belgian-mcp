import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { API_PREFIX, DouanoClient, Query } from "./client.js";

const V1 = "/api/public/v1";

function json(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 1) }] };
}

const page = z.number().int().min(1).optional().describe("Page number. Douano returns 50 results per page.");
const updatedSince = z.string().optional().describe("Only records updated since this date, e.g. 2026-01-01");
const createdSince = z.string().optional().describe("Only records created since this date, e.g. 2026-01-01");
const id = z.number().int().describe("Douano id");

/** Maps a sales order as returned by GET back to the POST body shape, so updates resubmit only accepted fields. */
export function orderToBody(o: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = {
    entity_version: o.entity_version,
    company: o.company?.id ? { id: o.company.id } : undefined,
    date: o.date,
    address: o.address?.id ? { id: o.address.id } : undefined,
    trade_reference: o.trade_reference,
    requested_delivery_date: o.requested_delivery_date,
    commercial_discount: o.commercial_discount,
    financial_discount: o.financial_discount,
    financial_discount_term: o.financial_discount_term,
    note: o.note,
    ordered_items: (o.ordered_items || []).map((i: any) => ({ product: { id: i.product?.id }, quantity: i.quantity })),
  };
  if (o.returned_items?.length) {
    body.returned_items = o.returned_items.map((i: any) => ({ product: { id: i.product?.id }, quantity: i.quantity }));
  }
  if (o.miscellaneous_items?.length) {
    body.miscellaneous_items = o.miscellaneous_items.map((i: any) => ({
      description: i.description,
      quantity: i.quantity,
      price: i.price,
      discount: i.discount,
      discount_type: i.discount_type,
      vat_rate: i.vat_rate?.id ? { id: i.vat_rate.id } : undefined,
    }));
  }
  const labels = o.transaction?.labels ?? o.labels;
  if (labels?.length) body.labels = labels.map((l: any) => ({ id: l.id, name: l.name }));
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
  return body;
}

const orderedItem = z.object({
  product_id: z.number().int().describe("Douano product id"),
  quantity: z.number(),
});

const orderFields = {
  company_id: z.number().int().optional().describe("Douano company id of the customer"),
  date: z.string().optional().describe("Order date YYYY-MM-DD"),
  address_id: z.number().int().optional().describe("Delivery address id"),
  trade_reference: z.string().optional().describe("Customer's own PO reference"),
  requested_delivery_date: z.string().optional().describe("YYYY-MM-DD"),
  note: z.string().optional(),
  ordered_items: z.array(orderedItem).optional(),
};

export function applyOrderFields(body: Record<string, any>, a: Record<string, any>): Record<string, any> {
  if (a.company_id) body.company = { id: a.company_id };
  if (a.date) body.date = a.date;
  if (a.address_id) body.address = { id: a.address_id };
  if (a.trade_reference !== undefined) body.trade_reference = a.trade_reference;
  if (a.requested_delivery_date) body.requested_delivery_date = a.requested_delivery_date;
  if (a.note !== undefined) body.note = a.note;
  if (a.ordered_items) {
    body.ordered_items = a.ordered_items.map((i: any) => ({ product: { id: i.product_id }, quantity: i.quantity }));
  }
  return body;
}

const contactFields = {
  name: z.string().optional().describe("Last name"),
  first_name: z.string().optional(),
  phone_number: z.string().optional(),
  mobile_number: z.string().optional(),
  job_title: z.string().optional(),
  email_address: z.string().optional(),
  note: z.string().optional(),
  is_active: z.boolean().optional(),
  allow_marketing: z.boolean().optional(),
};

const apiPath = z
  .string()
  .refine((p) => p.startsWith(API_PREFIX), `Must start with ${API_PREFIX}`)
  .describe(`API path starting with ${API_PREFIX}, e.g. /api/public/v1/trade/purchase-orders`);
const apiQuery = z
  .record(z.union([z.string(), z.number(), z.boolean()]))
  .optional()
  .describe("Query parameters, e.g. { page: 2, filter_by_updated_since: '2026-01-01' }");

const ENDPOINT_HINTS =
  "Known paths (all under /api/public/v1): purchase orders /trade/purchase-orders, shipments /trade/shipments, " +
  "receptions /trade/receptions, addresses /core/addresses, delivery orders /crm/delivery-orders, CRM companies /crm/crm-companies, " +
  "CRM actions /crm/crm-actions, price classes /core/price-classes, sales price agreements /trade/price-agreement-items/sales, " +
  "price of one product for one customer /trade/product-price/sales/{productId}?company_id=, VAT rates /core/vat-rates, " +
  "product categories /core/product-categories, stock creations /stock/creations, transactions /core/transactions, " +
  "accountancy /accountancy/bookings and /accountancy/accounts, brewery module /brewery/recipes, /brewery/brew-orders, " +
  "/brewery/bottle-orders, /brewery/processes, reports /data-collectors and /exporter/{data_collector}. " +
  "Lists are paginated (50 per page, ?page=N) and accept filter_by_created_since / filter_by_updated_since.";

export function registerTools(server: McpServer, client: DouanoClient): string[] {
  const names: string[] = [];
  const allowWrite = client.config.allowWrite;

  const read: typeof server.registerTool = ((name: string, def: any, cb: any) => {
    names.push(name);
    return server.registerTool(name, def, cb);
  }) as any;
  const write: typeof server.registerTool = ((name: string, def: any, cb: any) => {
    if (!def.description.startsWith("Writes:")) throw new Error(`Write tool ${name} must start with "Writes:"`);
    if (!allowWrite) return undefined as any;
    names.push(name);
    return server.registerTool(name, def, cb);
  }) as any;

  // ---- Companies and contacts ----
  read(
    "douano_search_companies",
    {
      description:
        "Search companies (customers and suppliers share one list). Returns id, name and customer/supplier flags; 50 per page. " +
        "Use this first to find the company id needed by orders and invoices.",
      inputSchema: {
        filter: z.string().optional().describe("Free-text search on name, VAT number, …"),
        is_customer: z.boolean().optional(),
        is_supplier: z.boolean().optional(),
        updated_since: updatedSince,
        created_since: createdSince,
        page,
      },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/core/companies`, {
          filter: a.filter,
          filter_by_is_customer: a.is_customer,
          filter_by_is_supplier: a.is_supplier,
          filter_by_updated_since: a.updated_since,
          filter_by_created_since: a.created_since,
          page: a.page,
        })
      )
  );

  read(
    "douano_get_company",
    {
      description: "Get one company by id, including its addresses and settings.",
      inputSchema: { id },
    },
    async (a: any) => json(await client.get(`${V1}/core/companies/${a.id}`))
  );

  read(
    "douano_list_contacts",
    {
      description: "List CRM contact persons (name, email, phone, job title, linked CRM company). 50 per page.",
      inputSchema: { filter: z.string().optional().describe("Free-text search"), updated_since: updatedSince, page },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/crm/crm-contact-persons`, {
          filter: a.filter,
          filter_by_updated_since: a.updated_since,
          page: a.page,
        })
      )
  );

  // ---- Products and stock ----
  read(
    "douano_list_products",
    {
      description:
        "List products: finished goods, raw materials and packaging all live here. Returns id, name and flags such as sellable/active. 50 per page.",
      inputSchema: {
        filter: z.string().optional().describe("Free-text search"),
        is_sellable: z.boolean().optional().describe("true = only products you sell"),
        is_active: z.boolean().optional(),
        updated_since: updatedSince,
        page,
      },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/core/products`, {
          filter: a.filter,
          filter_by_is_sellable: a.is_sellable,
          filter_by_is_active: a.is_active,
          filter_by_updated_since: a.updated_since,
          page: a.page,
        })
      )
  );

  read(
    "douano_get_product",
    { description: "Get one product by id with all its settings.", inputSchema: { id } },
    async (a: any) => json(await client.get(`${V1}/core/products/${a.id}`))
  );

  read(
    "douano_list_stock_items",
    {
      description:
        "List stock items. Each item is a lot: product, quantity, warehouse location, lot number and expiry date. " +
        "Use for 'how much do we have of X' and 'which lots expire soon'.",
      inputSchema: {
        product_id: z.number().int().optional().describe("Only this product"),
        in_stock: z.boolean().optional().describe("true = only items with quantity on hand"),
        filter: z.string().optional().describe("Free-text search, e.g. a lot number"),
        page,
      },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/stock/items`, {
          filter_by_product: a.product_id,
          filter_by_in_stock: a.in_stock,
          filter: a.filter,
          page: a.page,
        })
      )
  );

  // ---- Sales ----
  read(
    "douano_list_sales_orders",
    {
      description: "List sales orders (customer orders): number, customer, date, status, totals. 50 per page.",
      inputSchema: { company_id: z.number().int().optional(), updated_since: updatedSince, created_since: createdSince, page },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/trade/sales-orders`, {
          filter_by_company: a.company_id,
          filter_by_updated_since: a.updated_since,
          filter_by_created_since: a.created_since,
          page: a.page,
        })
      )
  );

  read(
    "douano_get_sales_order",
    { description: "Get one sales order with its lines, delivery address, status and entity_version.", inputSchema: { id } },
    async (a: any) => json(await client.get(`${V1}/trade/sales-orders/${a.id}`))
  );

  read(
    "douano_list_sales_invoices",
    {
      description: "List sales invoices: number, customer, date, due date, totals. 50 per page.",
      inputSchema: { filter: z.string().optional().describe("Free-text search"), updated_since: updatedSince, created_since: createdSince, page },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/trade/sales-invoices`, {
          filter: a.filter,
          filter_by_updated_since: a.updated_since,
          filter_by_created_since: a.created_since,
          page: a.page,
        })
      )
  );

  read(
    "douano_get_sales_invoice",
    { description: "Get one sales invoice by id with its lines and totals.", inputSchema: { id } },
    async (a: any) => json(await client.get(`${V1}/trade/sales-invoices/${a.id}`))
  );

  // ---- Purchasing ----
  read(
    "douano_list_purchase_orders",
    {
      description: "List purchase orders (what you ordered from suppliers): supplier, date, status, lines. 50 per page.",
      inputSchema: { updated_since: updatedSince, created_since: createdSince, page },
    },
    async (a: any) =>
      json(
        await client.get(`${V1}/trade/purchase-orders`, {
          filter_by_updated_since: a.updated_since,
          filter_by_created_since: a.created_since,
          page: a.page,
        })
      )
  );

  // ---- Escape hatch (read) ----
  read(
    "douano_get_endpoint",
    {
      description:
        "GET any Douano Public API endpoint not covered by the other tools. Returns the raw JSON. " + ENDPOINT_HINTS,
      inputSchema: { path: apiPath, query: apiQuery },
    },
    async (a: any) => json(await client.get(a.path, a.query as Query))
  );

  // ---- Write tools (only with DOUANO_ALLOW_WRITE=1) ----
  write(
    "douano_create_contact",
    {
      description: "Writes: creates a CRM contact person linked to a CRM company. Returns the new contact.",
      inputSchema: { crm_company_id: z.number().int().describe("CRM company id"), ...contactFields, name: z.string().describe("Last name") },
    },
    async (a: any) => {
      const { crm_company_id, ...rest } = a;
      return json(await client.post(`${V1}/crm/crm-contact-persons`, { ...rest, crm_company: { id: crm_company_id } }));
    }
  );

  write(
    "douano_update_contact",
    {
      description:
        "Writes: updates a CRM contact person. Reads the current version first and changes only the fields you pass.",
      inputSchema: { id, ...contactFields },
    },
    async (a: any) => {
      const { id: contactId, ...changes } = a;
      const current = await client.getEntity(`${V1}/crm/crm-contact-persons/${contactId}`);
      const body: Record<string, any> = {
        entity_version: current.entity_version,
        name: current.name,
        first_name: current.first_name,
        phone_number: current.phone_number,
        mobile_number: current.mobile_number,
        job_title: current.job_title,
        email_address: current.email_address,
        note: current.note,
        is_active: current.is_active,
        allow_marketing: current.allow_marketing,
        crm_company: current.crm_company?.id ? { id: current.crm_company.id } : undefined,
      };
      for (const [k, v] of Object.entries(changes)) if (v !== undefined) body[k] = v;
      for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
      return json(await client.post(`${V1}/crm/crm-contact-persons/${contactId}`, body));
    }
  );

  write(
    "douano_create_sales_order",
    {
      description:
        "Writes: creates a sales order in draft. Prices come from the customer's price agreements in Douano; pass only products and quantities.",
      inputSchema: {
        ...orderFields,
        company_id: z.number().int().describe("Douano company id of the customer"),
        date: z.string().describe("Order date YYYY-MM-DD"),
        ordered_items: z.array(orderedItem).min(1),
      },
    },
    async (a: any) => json(await client.post(`${V1}/trade/sales-orders`, applyOrderFields({}, a)))
  );

  write(
    "douano_update_sales_order",
    {
      description:
        "Writes: updates a sales order. Keeps current fields and applies only what you pass (entity_version handled for you). " +
        "Passing ordered_items REPLACES the whole line list.",
      inputSchema: { id, ...orderFields },
    },
    async (a: any) => {
      const { id: orderId, ...changes } = a;
      const current = await client.getEntity(`${V1}/trade/sales-orders/${orderId}`);
      return json(await client.post(`${V1}/trade/sales-orders/${orderId}`, applyOrderFields(orderToBody(current), changes)));
    }
  );

  write(
    "douano_confirm_sales_order",
    {
      description: "Writes: confirms a sales order (moves it out of draft so it can be picked, shipped and invoiced).",
      inputSchema: { id },
    },
    async (a: any) => {
      const current = await client.getEntity(`${V1}/trade/sales-orders/${a.id}`);
      return json(await client.post(`${V1}/trade/sales-orders/confirm/${a.id}`, orderToBody(current)));
    }
  );

  write(
    "douano_post_endpoint",
    {
      description:
        "Writes: POST to any Douano Public API endpoint (create, or update via /{id}). Updates must include the current entity_version " +
        "(GET the record first). " +
        ENDPOINT_HINTS,
      inputSchema: { path: apiPath, body: z.record(z.any()).describe("JSON body") },
    },
    async (a: any) => json(await client.post(a.path, a.body))
  );

  return names;
}
