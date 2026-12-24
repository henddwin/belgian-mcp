# Fixtures

All fixtures are the sample responses that bpost documents, with no customer data.

| File | Source |
| --- | --- |
| `order-info.xml` | "SHM API v5 examples" zip, Retrieve Order Information. `{accountID}` replaced by the synthetic `123456`; the second box was given the manual's sample barcode and status PRINTED. |
| `product-configuration.xml` | Same zip, Get Product configuration. Trimmed to BE, NL, FR and DE prices; an unescaped quote in the vendor sample was fixed. |
| `labels-pdf.xml`, `labels-png.xml` | bpack integration manual v3.3.35, section C.3.3.1. The base64 payloads are tiny synthetic files. |
| `business-exception.xml` | Manual, section B.3.1.6 (functional exception example). |
| `tracking-info.xml` | Manual, section E.3.4.2 (trackingInfo example). |
| `locator-search.xml`, `locator-info.xml` | Manual, sections B.4.1.1 and B.4.1.2 (GeoLocator examples; repeated opening-hour rows compacted). |
| `address-*-response.json` | bpost Address Formatting and Validation API Manual v1.7, folder `External`. |
