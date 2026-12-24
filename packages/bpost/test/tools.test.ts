import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import { MEDIA } from "../src/client.js";
import { buildOrderXml } from "../src/tools.js";
import { ACCOUNT_ID, basic, callJson, connect, makeBpost, mockFetch } from "./helpers.js";

const SHM = "https://shm-rest.bpost.cloud/services/shm/123456";

describe("connection status", () => {
  it("reports per service what is configured, without any network call or secret", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl, { trackingPassword: "", addressApiKey: "" }));
    const { data } = await callJson(client, "bpost_get_connection_status");
    expect(data.services.shippingManager.configured).toBe(true);
    expect(data.services.trackAndTrace.configured).toBe(false);
    expect(data.services.geoLocator.configured).toBe(true);
    expect(data.services.addressValidation.configured).toBe(false);
    expect(data.writeEnabled).toBe(false);
    expect(JSON.stringify(data)).not.toContain("test-passphrase");
    expect(JSON.stringify(data)).not.toContain("test-geo-key");
    expect(fx.requests).toHaveLength(0);
  });
});

describe("Shipping Manager (read)", () => {
  it("gets an order with boxes, statuses and barcode", async () => {
    const fx = mockFetch([{ match: /^GET .*\/orders\//, fixture: "order-info.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_get_order", { reference: "Order 2026/15" });
    expect(isError).toBe(false);
    expect(fx.requests[0].url).toBe(`${SHM}/orders/Order%202026%2F15`);
    expect(fx.requests[0].headers.Accept).toBe("application/vnd.bpost.shm-order-v3.3+XML");
    expect(fx.requests[0].headers.Authorization).toBe(basic(ACCOUNT_ID, "test-passphrase"));
    expect(data.accountId).toBe("123456");
    expect(data.boxCount).toBe(2);
    expect(data.statuses).toEqual(["PENDING", "PRINTED"]);
    expect(data.orderLines[0]).toEqual({ text: "Product 1", nbOfItems: 5 });
    const [first, second] = data.boxes;
    expect(first).toMatchObject({
      status: "PENDING",
      barcode: null,
      scope: "national",
      deliveryMethod: "atHome",
      product: "bpack 24h business",
      weightGrams: 2000,
    });
    expect(first.receiver.address).toEqual({
      streetName: "GROTE MARKT",
      number: "10",
      box: "A",
      postalCode: "2000",
      locality: "Antwerpen",
      countryCode: "BE",
    });
    expect(first.options).toContain("signed");
    expect(second.barcode).toBe("323212345659900357662030"); // stays text, 24 digits
    expect(second.options).toContain("saturdayDelivery");
    expect(second.requestedDeliveryDate).toBe("2015-04-18+02:00");
  });

  it("returns the HTTP status and bpost's own message on a functional error", async () => {
    const fx = mockFetch([{ match: /orders/, status: 409, fixture: "business-exception.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_get_order", { reference: "X1" });
    expect(isError).toBe(true);
    expect(data.httpStatus).toBe(409);
    expect(data.error).toContain("HTTP 409");
    expect(data.error).toContain("The order is in CANCELLED state and cannot be modified anymore.");
  });

  it("explains a 401 without leaking the passphrase", async () => {
    const fx = mockFetch([{ match: /orders/, status: 401, body: "" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_get_order", { reference: "X1" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/401 Unauthorized.*BPOST_PASSPHRASE/);
    expect(JSON.stringify(data)).not.toContain("test-passphrase");
  });

  it("lists product configuration for Belgium by default, prices in euro cents", async () => {
    const fx = mockFetch([{ match: /productconfig$/, fixture: "product-configuration.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { data } = await callJson(client, "bpost_get_product_configuration");
    expect(fx.requests[0].url).toBe(`${SHM}/productconfig`);
    expect(fx.requests[0].headers.Accept).toBe(MEDIA.productConfiguration);
    const pro = data.products.find((p: any) => p.product === "bpack 24h Pro");
    expect(pro.deliveryMethod).toBe("home or office");
    expect(pro.pricesEuroCents).toEqual([
      { country: "BE", lessThan2kg: 50, from2To5kg: 550, from5To10kg: 550, from10To20kg: 550, from20To30kg: 550 },
    ]);
    expect(pro.options).toEqual([
      { name: 'Info "Next Day"', priceEuroCents: 800 },
      { name: "Saturday", priceEuroCents: 100 },
    ]);
    expect(data.products.map((p: any) => p.product)).toContain("bpack@bpost");
    expect(data.products.map((p: any) => p.product)).not.toContain("bpack Europe Business"); // no BE price

    const nl = await callJson(client, "bpost_get_product_configuration", { country: "nl", product: "europe" });
    expect(nl.data.products).toHaveLength(1);
    expect(nl.data.products[0].pricesEuroCents[0].country).toBe("NL");
  });

  it("reprints a box label and attaches the PNG as an image block", async () => {
    const fx = mockFetch([{ match: /boxes/, fixture: "labels-png.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { data, content } = await callJson(client, "bpost_get_box_label", {
      barcode: "323212345659900357662030",
      size: "A4",
      format: "png",
    });
    expect(fx.requests[0].url).toBe(`${SHM}/boxes/323212345659900357662030/labels/A4`);
    expect(fx.requests[0].headers.Accept).toBe("application/vnd.bpost.shm-label-image-v3.4+XML");
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/vnd.bpost.shm-labelRequest-v5+XML");
    expect(data.labels[0].barcodes).toEqual(["323212345659900357662030"]);
    expect(content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
  });
});

describe("Track & Trace", () => {
  it("tracks a parcel with the tracking password", async () => {
    const fx = mockFetch([{ match: /trackingInfo$/, fixture: "tracking-info.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_track_parcel", { barcode: "323212345659900040669030" });
    expect(isError).toBe(false);
    expect(fx.requests[0].url).toBe(
      "https://api.parcel.bpost.cloud/services/trackedmail/item/323212345659900040669030/trackingInfo",
    );
    expect(fx.requests[0].headers.Authorization).toBe(basic(ACCOUNT_ID, "test-tracking-password"));
    expect(data.itemCode).toBe("323212345659900040669030");
    expect(data.events.map((e: any) => e.code)).toEqual(["T00", "L00", "U01"]);
    expect(data.latest).toEqual({
      time: "2012-11-23T09:31:07.427+01:00",
      code: "U01",
      description: "DistributedNormally - regular",
    });
    expect(data.delivered).toBe(true);
    expect(data.returnedToSender).toBe(false);
    expect(data.weightGrams).toBe(380);
    expect(data.addressee.address.postalCode).toBe("1000");
    expect(data.addressee.emailAddress).toBe("BARCODESPARCELS@POST.BE");
    expect(data.pickupPoint).toMatchObject({ id: "805140", name: "LIBRAIRIE WILSON", postalCode: "1050" });
    expect(data.publicTrackingUrl).toBe(
      "https://track.bpost.cloud/btr/web/#/search?itemCode=323212345659900040669030&postalCode=1000&lang=NL",
    );
  });

  it("says which credential is missing instead of calling bpost", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl, { trackingPassword: "" }));
    const { isError, data } = await callJson(client, "bpost_track_parcel", { barcode: "323212345659900040669030" });
    expect(isError).toBe(true);
    expect(data.error).toContain("BPOST_TRACKING_PASSWORD");
    expect(fx.requests).toHaveLength(0);
  });

  it("returns upstream errors with their status", async () => {
    const fx = mockFetch([{ match: /trackingInfo/, status: 404, body: "Item not found" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_track_parcel", { barcode: "323200000000000000000000" });
    expect(isError).toBe(true);
    expect(data.httpStatus).toBe(404);
    expect(data.error).toContain("Item not found");
  });

  it("builds the public link and explains status codes offline", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl));
    const link = await callJson(client, "bpost_build_tracking_link", { itemCode: "323299901000000000001030", postalCode: "1000", language: "EN" });
    expect(link.data.url).toBe("https://track.bpost.cloud/btr/web/#/search?itemCode=323299901000000000001030&postalCode=1000&lang=EN");
    const code = await callJson(client, "bpost_explain_status_code", { code: "u01" });
    expect(code.data.code).toBe("U01");
    expect(code.data.descriptions).toContain("DistributedNormally - regular");
    expect(code.data.delivered).toBe(true);
    const l00 = await callJson(client, "bpost_explain_status_code", { code: "L00" });
    expect(l00.data.delivered).toBe(false);
    // S00 "DistributedAfterBTS" = delivered back to the sender (manual E.6.3.1), not delivered to the receiver.
    const s00 = await callJson(client, "bpost_explain_status_code", { code: "S00" });
    expect(s00.data.delivered).toBe(false);
    expect(s00.data.returnedToSender).toBe(true);
    const unknown = await callJson(client, "bpost_explain_status_code", { code: "Q99" });
    expect(unknown.isError).toBe(true);
    const all = await callJson(client, "bpost_explain_status_code");
    expect(all.data.count).toBeGreaterThan(60);
    expect(fx.requests).toHaveLength(0);
  });
});

describe("GeoLocator", () => {
  it("searches points with the documented parameters and x-api-key header", async () => {
    const fx = mockFetch([{ match: /Locator/, fixture: "locator-search.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_find_pickup_points", {
      zone: "1020",
      street: "araucaria",
      language: "FR",
      types: ["parcel_locker"],
      deliveryDate: "2026-02-19",
    });
    expect(isError).toBe(false);
    const url = new URL(fx.requests[0].url);
    expect(url.origin + url.pathname).toBe("https://pudo.bpost.cloud/Locator/");
    const q = Object.fromEntries(url.searchParams);
    expect(q).toMatchObject({
      Function: "search",
      Partner: "123456",
      Language: "FR",
      Street: "araucaria",
      Zone: "1020",
      Country: "BE",
      Type: "4",
      Limit: "10",
      DD: "19-02-2026",
      CheckDate: "1",
      CheckOpen: "1",
      Info: "1",
      IncludeBoxNumber: "1",
      IncludeAttributes: "1",
    });
    expect(fx.requests[0].headers["x-api-key"]).toBe("test-geo-key");
    expect(fx.requests[0].headers["Accept-Encoding"]).toBe("gzip");
    expect(data.count).toBe(1);
    expect(data.points[0]).toMatchObject({
      id: "42599",
      type: "parcel_locker",
      name: "DISTRIBUTEUR LAKEN DE WAND BPOST",
      street: "AVENUE DE LA BRISE",
      number: "13-15",
      postalCode: "1020",
      city: "BRUXELLES",
      latitude: 50.89749,
      longitude: 4.35852,
      distanceMetres: 547.81,
      attributes: { LOCKERTYPE: "CLASSIC", NIGHTDELIVERY: "FALSE" },
    });
    expect(data.points[0].openingHours.monday).toBe("00:01-23:59");
    expect(JSON.stringify(data)).not.toContain("test-geo-key");
  });

  it("sums point types (default 1+2+4+16 = 23)", async () => {
    const fx = mockFetch([{ match: /Locator/, fixture: "locator-search.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    await callJson(client, "bpost_find_pickup_points", { zone: "9000 Gent" });
    await callJson(client, "bpost_find_pickup_points", { zone: "9000 Gent", types: ["post_office", "post_point", "parcel_point"] });
    expect(new URL(fx.requests[0].url).searchParams.get("Type")).toBe("23");
    expect(new URL(fx.requests[1].url).searchParams.get("Type")).toBe("19");
  });

  it("gets one point with opening hours", async () => {
    const fx = mockFetch([{ match: /Function=info/, fixture: "locator-info.xml" }]);
    const client = await connect(makeBpost(fx.impl));
    const { data } = await callJson(client, "bpost_get_pickup_point", { id: "643168", type: "post_point" });
    const q = Object.fromEntries(new URL(fx.requests[0].url).searchParams);
    expect(q).toMatchObject({ Function: "info", Partner: "123456", Id: "643168", Type: "2", Country: "BE", Language: "NL" });
    expect(data).toMatchObject({
      id: "643168",
      type: "post_point",
      name: "LIBRAIRIE MEUDON",
      street: "RIDDER KONINGLAAN",
      number: "57",
      postalCode: "1200",
      city: "SINT-LAMBRECHTS-WOLUWE",
    });
    expect(data.openingHours.sunday).toBe("09:00-19:00");
  });

  it("caches identical GeoLocator queries when caching is on", async () => {
    const fx = mockFetch([{ match: /Locator/, fixture: "locator-search.xml" }]);
    const client = await connect(makeBpost(fx.impl, { cacheSeconds: 60 }));
    await callJson(client, "bpost_find_pickup_points", { zone: "1020" });
    await callJson(client, "bpost_find_pickup_points", { zone: "1020" });
    expect(fx.requests).toHaveLength(1);
  });
});

describe("address validation", () => {
  it("sends the documented request shape and normalizes verdicts", async () => {
    const fx = mockFetch([{ match: /validateAddresses$/, fixture: "address-structuredAddress-response.json" }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_validate_address", {
      addresses: [
        { streetName: "Rue Edouard dekoster", streetNumber: "64", boxNumber: "84", postalCode: "1140", municipality: "Bruxelles" },
        { streetLine: "Kernstraat 20", postalCodeAndMunicipality: "1000 Brussel" },
      ],
      includeGeoLocation: true,
      language: "nl",
    });
    expect(isError).toBe(false);
    expect(fx.requests[0].url).toBe(
      "https://api.mailops.bpost.cloud/roa-info/externalMailingAddressProofingRest/validateAddresses",
    );
    expect(fx.requests[0].method).toBe("POST");
    expect(fx.requests[0].headers["x-api-key"]).toBe("test-address-key");
    const sent = JSON.parse(fx.requests[0].body!).ValidateAddressesRequest;
    expect(sent.AddressToValidateList.AddressToValidate[0]).toEqual({
      "@id": "1",
      PostalAddress: {
        DeliveryPointLocation: { StructuredDeliveryPointLocation: { StreetName: "Rue Edouard dekoster", StreetNumber: "64", BoxNumber: "84" } },
        PostalCodeMunicipality: { StructuredPostalCodeMunicipality: { PostalCode: "1140", MunicipalityName: "Bruxelles" } },
      },
      DispatchingCountryISOCode: "BE",
      DeliveringCountryISOCode: "BE",
    });
    expect(sent.AddressToValidateList.AddressToValidate[1].PostalAddress).toEqual({
      DeliveryPointLocation: { UnstructuredDeliveryPointLocation: "Kernstraat 20" },
      PostalCodeMunicipality: { UnstructuredPostalCodeMunicipality: "1000 Brussel" },
    });
    expect(sent.ValidateAddressOptions).toEqual({
      IncludeFormatting: "true",
      IncludeSuggestions: "true",
      IncludeSubmittedAddress: "false",
      IncludeDefaultGeoLocation: "true",
      DesiredAddressLanguage: "nl",
    });
    expect(sent.CallerIdentification).toEqual({ CallerName: "belgian-mcp-bpost" });

    expect(data.summary).toEqual({ total: 4, valid: 2, validWithWarnings: 0, notValid: 2 });
    expect(data.results[0]).toMatchObject({ id: "1", verdict: "valid", issues: [] });
    expect(data.results[0].addresses[0]).toMatchObject({
      streetName: "EDWARD DEKOSTERSTRAAT",
      streetNumber: "64",
      boxNumber: "84",
      postalCode: "1140",
      municipality: "EVERE",
      language: "nl",
      latitude: 50.878444,
      longitude: 4.403494,
    });
    expect(data.results[2].verdict).toBe("not_valid");
    expect(data.results[2].issues).toContainEqual({ field: null, code: "address_not_recognized", severity: "error" });
    expect(data.results[2].issues).toContainEqual({ field: "StreetNumber", code: "missing_field", severity: "warning" });
  });

  it("marks anomalies as warnings and returns label lines", async () => {
    const fx = mockFetch([{ match: /validateAddresses$/, fixture: "address-unstructuredAddress-response.json" }]);
    const client = await connect(makeBpost(fx.impl));
    const { data } = await callJson(client, "bpost_validate_address", {
      addresses: [{ streetLine: "rue du progress 29 10", postalCodeAndMunicipality: "1210 saint joose ten noode" }],
    });
    expect(data.results[0].verdict).toBe("valid_with_warnings");
    expect(data.results[0].addresses[0].labelLines).toContain("RUE DU PROGRÈS 29 bte 10");
    expect(data.results[1].addresses[0].numberOfBoxes).toBe(3);
  });

  it("rejects an address without a street or a town before calling bpost", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_validate_address", { addresses: [{ postalCode: "1000" }] });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/Address 1/);
    expect(fx.requests).toHaveLength(0);
  });

  it("returns upstream errors with status and body", async () => {
    const fx = mockFetch([{ match: /validateAddresses/, status: 403, body: '{"message":"Forbidden"}' }]);
    const client = await connect(makeBpost(fx.impl));
    const { isError, data } = await callJson(client, "bpost_validate_address", {
      addresses: [{ streetLine: "Wetstraat 16", postalCodeAndMunicipality: "1000 Brussel" }],
    });
    expect(isError).toBe(true);
    expect(data.httpStatus).toBe(403);
    expect(data.error).toContain("Forbidden");
    expect(data.error).toContain("BPOST_ADDRESS_API_KEY");
  });
});

describe("write tools (BPOST_ALLOW_WRITE=1)", () => {
  const sender = {
    name: "SENDER NAME",
    company: "SENDER COMPANY",
    address: { streetName: "MUNT", number: "1", box: "1", postalCode: "1000", locality: "Brussel", countryCode: "BE" },
    emailAddress: "sender@mail.be",
    phoneNumber: "022011111",
  };
  const xmlParser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, preserveOrder: false });

  it("does not exist by default", async () => {
    const client = await connect(makeBpost(mockFetch([]).impl));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("bpost_create_order");
    expect(names).not.toContain("bpost_create_order_labels");
    expect(names).not.toContain("bpost_update_order_status");
  });

  it("the client itself refuses writes without the flag", async () => {
    const fx = mockFetch([]);
    const bpost = makeBpost(fx.impl);
    await expect(bpost.createOrder("<x/>")).rejects.toThrow(/BPOST_ALLOW_WRITE/);
    await expect(bpost.updateOrderStatus("A", "CANCELLED")).rejects.toThrow(/BPOST_ALLOW_WRITE/);
    await expect(bpost.createOrderLabels("A", "A6", "pdf", false)).rejects.toThrow(/BPOST_ALLOW_WRITE/);
    expect(fx.requests).toHaveLength(0);
  });

  it("builds the atHome order in the element order of the v5 XSD and the vendor example", () => {
    const xml = buildOrderXml("123456", {
      reference: "WEB-1001 <A&B>",
      costCenter: "Cost Center",
      orderLines: [{ text: "Product 1", nbOfItems: 1 }],
      sender,
      boxes: [
        {
          deliveryMethod: "atHome",
          product: "bpack 24h Pro",
          weightGrams: 500,
          receiver: {
            name: "RECEIVER NAME",
            address: { streetName: "GROTE MARKT", number: "10", postalCode: "2000", locality: "Antwerpen", countryCode: "BE" },
            emailAddress: "receiver@mail.be",
          },
          requestedDeliveryDate: "2026-12-20",
          options: {
            infoNextDay: { language: "NL", emailAddress: "receiver@mail.be" },
            signed: true,
            insured: 2,
            saturdayDelivery: true,
          },
          remark: "Fragile",
        },
      ],
    });
    expect(xml).toContain('xmlns:tns="http://schema.post.be/shm/deepintegration/v5/"');
    expect(xml).toContain('xmlns="http://schema.post.be/shm/deepintegration/v5/national"');
    expect(xml).toContain("<tns:reference>WEB-1001 &lt;A&amp;B&gt;</tns:reference>");
    const doc = xmlParser.parse(xml);
    const order = doc["tns:order"];
    expect(Object.keys(order).filter((k) => !k.startsWith("@_"))).toEqual([
      "tns:accountId",
      "tns:reference",
      "tns:costCenter",
      "tns:orderLine",
      "tns:box",
    ]);
    const box = order["tns:box"];
    expect(Object.keys(box)).toEqual(["tns:sender", "tns:nationalBox", "tns:remark"]);
    expect(Object.keys(box["tns:sender"])).toEqual(["common:name", "common:company", "common:address", "common:emailAddress", "common:phoneNumber"]);
    expect(Object.keys(box["tns:sender"]["common:address"])).toEqual([
      "common:streetName",
      "common:number",
      "common:box",
      "common:postalCode",
      "common:locality",
      "common:countryCode",
    ]);
    const atHome = box["tns:nationalBox"].atHome;
    expect(Object.keys(atHome)).toEqual(["product", "options", "weight", "receiver", "requestedDeliveryDate"]);
    expect(atHome.options["common:infoNextDay"]).toEqual({ "common:emailAddress": "receiver@mail.be", "@_language": "NL" });
    expect(atHome.options["common:insured"]["common:additionalInsurance"]["@_value"]).toBe("2");
    expect(atHome.receiver["common:address"]["common:box"]).toBeUndefined(); // empty box tag must be left out
  });

  it("builds atBpost and at24-7 boxes", () => {
    const point = {
      id: "014472",
      name: "WIJNEGEM",
      address: { streetName: "Turnhoutsebaan", number: "468", postalCode: "2110", locality: "Wijnegem", countryCode: "BE" },
    };
    const xml = buildOrderXml("123456", {
      reference: "WEB-1002",
      boxes: [
        {
          deliveryMethod: "atBpost",
          product: "bpack@bpost",
          weightGrams: 2000,
          pickupPoint: point,
          receiverName: "RECEIVER NAME",
          options: { keepMeInformed: { language: "EN", emailAddress: "receiver@mail.be" } },
        },
        {
          deliveryMethod: "at24-7",
          product: "bpack 24h Pro",
          pickupPoint: point,
          receiverName: "Receiver Name",
          lockerRecipient: { language: "FR", emailAddress: "receiver@mail.com", mobilePhone: "0475123456", reducedMobilityZone: true },
        },
      ],
    });
    const boxes = xmlParser.parse(xml)["tns:order"]["tns:box"];
    expect(Object.keys(boxes[0]["tns:nationalBox"].atBpost)).toEqual(["product", "options", "weight", "pugoId", "pugoName", "pugoAddress", "receiverName"]);
    expect(boxes[0]["tns:nationalBox"].atBpost.pugoId).toBe("014472");
    const locker = boxes[1]["tns:nationalBox"]["at24-7"];
    expect(Object.keys(locker)).toEqual(["product", "parcelsDepotId", "parcelsDepotName", "parcelsDepotAddress", "unregistered", "receiverName"]);
    expect(Object.keys(locker.unregistered)).toEqual(["language", "mobilePhone", "emailAddress", "reducedMobilityZone"]);
  });

  it("creates an order: POST with the v5 media type, returns the Location", async () => {
    const fx = mockFetch([
      { match: /^POST .*\/orders\/$/, status: 201, headers: { Location: `${SHM}/orders/WEB-1001` } },
    ]);
    const client = await connect(makeBpost(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "bpost_create_order", {
      reference: "WEB-1001",
      boxes: [
        {
          deliveryMethod: "atHome",
          product: "bpack 24h Pro",
          weightGrams: 500,
          receiver: { name: "RECEIVER NAME", address: { streetName: "GROTE MARKT", number: "10", postalCode: "2000", locality: "Antwerpen" } },
        },
      ],
    });
    expect(isError).toBe(false);
    expect(fx.requests[0].url).toBe(`${SHM}/orders/`);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/vnd.bpost.shm-order-v5+XML");
    expect(fx.requests[0].body).toContain("<tns:accountId>123456</tns:accountId>");
    expect(fx.requests[0].body).toContain("<common:countryCode>BE</common:countryCode>");
    expect(data).toMatchObject({ created: true, httpStatus: 201, reference: "WEB-1001", location: `${SHM}/orders/WEB-1001` });
  });

  it("validates the box before calling bpost", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl, { allowWrite: true }));
    const noReceiver = await callJson(client, "bpost_create_order", {
      reference: "WEB-1003",
      boxes: [{ deliveryMethod: "atHome", product: "bpack 24h Pro" }],
    });
    expect(noReceiver.isError).toBe(true);
    expect(noReceiver.data.error).toMatch(/Box 1: atHome needs receiver/);
    const noPoint = await callJson(client, "bpost_create_order", {
      reference: "WEB-1003",
      boxes: [{ deliveryMethod: "atBpost", product: "bpack@bpost", receiverName: "X" }],
    });
    expect(noPoint.data.error).toMatch(/needs pickupPoint/);
    expect(fx.requests).toHaveLength(0);
  });

  it("prints order labels with return labels and attaches the PDF", async () => {
    const fx = mockFetch([{ match: /labels/, fixture: "labels-pdf.xml" }]);
    const client = await connect(makeBpost(fx.impl, { allowWrite: true }));
    const { data, content } = await callJson(client, "bpost_create_order_labels", {
      reference: "test_barcode_with_reference",
      withReturnLabels: true,
    });
    expect(fx.requests[0].method).toBe("GET");
    expect(fx.requests[0].url).toBe(`${SHM}/orders/test_barcode_with_reference/labels/A6/withReturnLabels`);
    expect(fx.requests[0].headers.Accept).toBe("application/vnd.bpost.shm-label-pdf-v3.4+XML");
    expect(data.labels[0]).toMatchObject({
      barcodes: ["323299901059912015292030", "323299901059912015293050"],
      returnBarcode: "323299901059912015293050",
      reference: "test_barcode_with_reference",
      mimeType: "application/pdf",
    });
    expect(content[1].type).toBe("resource");
    expect(content[1].resource).toMatchObject({ mimeType: "application/pdf", uri: "bpost://label/323299901059912015292030.pdf" });
  });

  it("refuses ZPL in A4", async () => {
    const fx = mockFetch([]);
    const client = await connect(makeBpost(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "bpost_create_order_labels", { reference: "A", size: "A4", format: "zpl" });
    expect(isError).toBe(true);
    expect(data.error).toMatch(/only in A6/);
    expect(fx.requests).toHaveLength(0);
  });

  it("updates the order status with the documented body", async () => {
    const fx = mockFetch([{ match: /^POST .*\/orders\/WEB-1001$/, status: 200, body: "" }]);
    const client = await connect(makeBpost(fx.impl, { allowWrite: true }));
    const { isError, data } = await callJson(client, "bpost_update_order_status", { reference: "WEB-1001", status: "ON-HOLD" });
    expect(isError).toBe(false);
    expect(fx.requests[0].headers["Content-Type"]).toBe("application/vnd.bpost.shm-orderUpdate-v3+XML");
    expect(fx.requests[0].body).toContain('<orderUpdate xmlns="http://schema.post.be/shm/deepintegration/v3/"><status>ON-HOLD</status></orderUpdate>');
    expect(data).toMatchObject({ updated: true, httpStatus: 200, status: "ON-HOLD" });
  });
});
