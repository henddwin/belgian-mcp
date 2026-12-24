# bpost for agents

What an AI agent should know before using the `bpost_*` tools. The server is read-only unless the operator set
`BPOST_ALLOW_WRITE=1`. Do not ask the user to turn writes on to answer a read question.

## Four services, four credentials

bpost does not have one API. This server talks to four separate services, and an operator may have configured only
some of them. Call `bpost_get_connection_status` first; it lists what is ready and which tools depend on it.

| Service | Tools | Identifier you need |
| --- | --- | --- |
| Shipping Manager | `bpost_get_order`, `bpost_get_product_configuration`, `bpost_get_box_label`, write tools | Order reference, or barcode for a reprint |
| Track & Trace | `bpost_track_parcel` | Barcode |
| GeoLocator | `bpost_find_pickup_points`, `bpost_get_pickup_point` | Postal code or point ID |
| Address validation | `bpost_validate_address` | The address |

`bpost_build_tracking_link` and `bpost_explain_status_code` need no credential and make no call to bpost.

## The data model in plain words

* **Account**: one bpost parcels contract, identified by a six-digit account ID. Everything this server sees belongs
  to that account.
* **Order**: one shipment job in the Shipping Manager, identified by the **reference** the sender chose (usually the
  webshop order number). bpost has no order list or search in this API: you must know the exact reference.
* **Box**: one parcel inside an order. An order can have several boxes. Each box has its own status, and gets its own
  **barcode** when its label is printed.
* **Box status**: before hand-over `PENDING`, `OPEN`, `ON-HOLD`, `CANCELLED`, `PRINTED`; after hand-over `ANNOUNCED`,
  `IN_TRANSIT`, `AWAITING_PICKUP`, `DELIVERED`, `BACK_TO_SENDER`. This is a coarse status. The detailed scan history
  comes from `bpost_track_parcel`.
* **Delivery method**: `atHome` (home or office), `atBpost` (post office, post point or parcel point, which bpost also
  calls "pugo"), `at24-7` (parcel locker). International boxes exist in orders you read, but this server cannot
  create them.
* **Product**: the commercial product on the contract, for example `bpack 24h Pro`, `bpack 24h business`,
  `bpack@bpost`, `bpack 24/7`, `bpack Easy Retour`. Only products enabled in the account's Shipping Manager admin
  panel can be used. `bpost_get_product_configuration` is the source of truth for names, prices and options.
* **Options**: extras on a box: messages to the receiver (`infoNextDay`, `infoDistributed`, `infoReminder`,
  `keepMeInformed`), `signed`, `insured` (basic, or additional range 1 to 3), `saturdayDelivery`,
  `automaticSecondPresentation`, `cod` (cash on delivery).
* **Tracking event**: a scan with a time, a status code (a letter and two digits) and a description such as
  `DistributedNormally - regular`. One code can have several descriptions; `bpost_explain_status_code` lists them.
* **Pick-up point**: a post office (type 1), post point (2), parcel locker (4), Click & Collect shop (8) or parcel
  point (16). Each has an ID; keep leading zeros.

## Belgian specifics

* **Barcodes**: domestic parcels have a 24-digit barcode. International parcels use the S10 format (two letters,
  nine digits, two letters). Always pass barcodes as text. With return labels, the barcode that ends in `050` is the
  return parcel.
* **Addresses**: Belgium writes the house number after the street name, and a box number as "bus" (Dutch) or "bte"
  (French). Postal codes have four digits. In the order document street, number and box are separate fields; leave
  the box out when there is none.
* **Languages**: municipalities are Dutch-, French- or German-speaking, and Brussels is bilingual, so one address can
  have two valid spellings (Rue de la Loi / Wetstraat). `bpost_validate_address` returns bpost's official spelling and
  the language it detected. GeoLocator answers in `NL` or `FR` only. Receiver messages can be `NL`, `FR`, `EN` or `DE`.
* **Saturday delivery** is an option, not the default. If the requested delivery date is a Saturday, bpost adds the
  Saturday option automatically (stated in the XSD).
* **Units**: weights are grams. Prices in the product configuration are euro cents, per weight band (under 2 kg,
  2 to 5, 5 to 10, 10 to 20, 20 to 30 kg). They are the prices stored in the account's Shipping Manager
  configuration; whether they equal the invoiced contract price is **unverified**, so present them as configured prices.
* **Cost centre**: groups parcels on the bpost invoice. bpost does not allow a unique value per parcel.

## Rate limits

The bpost manuals state no rate limit for any of the four services (**unverified** whether one applies). Be
conservative anyway:

* Product configuration and GeoLocator answers are cached for `BPOST_CACHE_SECONDS` (default 300). Orders and tracking
  are never cached.
* `bpost_validate_address` takes up to 100 addresses in one call. Batch them; do not call once per address.
* `bpost_find_pickup_points` returns at most 20 points. Do not loop over postal codes to build a full list.
* Do not poll `bpost_track_parcel` in a loop. A parcel gets only a handful of scans between sorting and delivery.

## Gotchas

* **No order search.** If the user does not know the reference, ask for it or for the barcode. Do not guess references.
* **A reference that already exists is not an error.** Creating an order with an existing reference adds the new
  boxes to that order. Check with `bpost_get_order` first if you are not sure the reference is new.
* **Printing a label changes the order.** `bpost_create_order_labels` assigns barcodes and moves boxes to `PRINTED`.
  After that, `bpost_update_order_status` no longer changes those boxes. For a second copy use `bpost_get_box_label`,
  which works only on boxes that are already `PRINTED`.
* **A barcode exists only after printing.** A `PENDING` or `OPEN` box has no barcode, so it cannot be tracked yet.
* **Tracking has its own password.** A working Shipping Manager passphrase does not mean `bpost_track_parcel` works.
  The error message names the missing variable.
* **Only the account's own parcels** are visible in Track & Trace. For a parcel someone else sent, give the user the
  public link from `bpost_build_tracking_link`.
* **`delivered` is derived** from the latest scan description (`DistributedNormally`, `DistributedChecked` or
  `DeliveredToReceiverInShop`). A parcel in a pick-up point (`AwaitingPickupByClient`) is not delivered yet.
  `DistributedAfterBTS` (codes S00 to S05) means the parcel went back and was delivered to the sender; the tools
  report it as `returnedToSender`, not as delivered. Read the event list when it matters.
* **Point type matters for details.** `bpost_get_pickup_point` needs the same type the search returned.
* **Parcel locker orders need an e-mail address** for the receiver (`lockerRecipient`); the XSD makes it mandatory
  for receivers without a bpost member ID. bpost uses it, and the optional mobile number, to message the receiver.
* **Address verdicts**: `valid_with_warnings` means bpost recognised the address but corrected or missed a field
  (for example a missing box number in a building with several boxes). `not_valid` means bpost could not match it;
  show the issues and any suggested addresses, and do not ship to it without asking.
* **Messages to third parties.** Options such as `infoNextDay` and `keepMeInformed` make bpost e-mail or text the
  receiver. `cod` makes bpost collect money from the receiver. Confirm these with the user before creating an order.
* Fields marked unverified in the [README](README.md#unverified) may differ on a live account.

## Good first questions

1. "Is bpost connected, and what can you do?" → `bpost_get_connection_status`
2. "Where is order WEB-1001?" → `bpost_get_order`, then `bpost_track_parcel` with the barcode of each box
3. "Was parcel 3232... delivered, and when?" → `bpost_track_parcel`
4. "What does status N07 mean?" → `bpost_explain_status_code`
5. "Give me a tracking link for this customer." → `bpost_build_tracking_link`
6. "Which parcel lockers are near 9000 Gent and open on Saturday?" → `bpost_find_pickup_points` with `types: ["parcel_locker"]`
7. "Is Wetstraat 16, 1000 Brussel a correct delivery address?" → `bpost_validate_address`
8. "What does it cost us to send 3 kg to the Netherlands?" → `bpost_get_product_configuration` with `country: "NL"`
9. "I lost the label for this box, can I print it again?" → `bpost_get_box_label`
10. With writes on: "Ship order WEB-1002 to this address with signature." → `bpost_validate_address`,
    `bpost_get_product_configuration`, confirm with the user, `bpost_create_order`, `bpost_create_order_labels`
