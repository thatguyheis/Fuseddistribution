# Fused Dashboard

The Fused Dashboard has four parts: the **Fused Shipping Dashboard** at `/shipping/`, the **Fused Customer Service Dashboard** at `/customer-service/`, the **Fused Trader Dashboard** at `/traders/` and the **Fused Streamer Dashboard** at `/streamers/`. Each has its own sign-in page, cookie and API namespace over one shared store. The owner link works on all four (`/traders/login#<owner key>`); anyone signed into shipping with access can open the others without a second link.

The authenticated Worker serves `/shipping/` on fuseddistribution.com. One SQLite Durable Object holds this shop’s orders, pick lists, tracking history, cases, stock ledger and staff invitations.

## Admin access for leadership

The owner can create a named **Admin (leadership)** invitation in Team access. An Admin gets the same operational access as the owner across Shipping, Customer Service, Trader and Streamer, including the social requests inbox, reports, customer service records, inventory and regular staff access. Their own name appears in activity history. Only the owner can create, replace or revoke Admin invitations; nobody needs to share the root owner link. Revoking a staff invitation or replacing its link invalidates its sessions on all dashboards.

## First shift

1. Open the private owner invitation. In Team access, issue a personal invitation per teammate. Data entry handles settlements and confirmed payments, shipping handles packing and carrier events, and live sales handles show activity and assigned clarifications. Traders can look up lots and open nonblocking clarification requests. Customer service invitations open the standalone customer service dashboard directly. Revoking an invitation also invalidates its sessions. **New link** replaces a lost invitation: the old link and its sessions stop working at once.

Each personal link is permanent until revoked or replaced. The first time a link is opened on a device, the sign-in page shows it once with a Copy button so the teammate can save it. Sessions last 30 days and renew whenever the desk is opened, so a saved bookmark keeps working for anyone who uses the desk at least once a month.
2. Create the show in Shows & hosts before importing orders that reference it. For a direct auction, use the auction platform’s sale ID as the show ID so lot numbers can match packing references.
3. Download the settlement template from Orders. Map an authorized export into its columns and include stable order and line references. Each order reference represents one parcel in this pilot. For split shipments, use stable parcel-specific references in the import. Use a platform buyer or invoice reference in place of contact details. Keep addresses and original shipping labels in the source system.
4. Import a closed sale and reconcile its lines, unpaid orders, pickups and cancellations. Check each line at the bench. A blocking case or ineligible settlement prevents dispatch. Record the carrier and tracking number at handoff.
5. Enter opening stock by SKU and bin, reserve prizes for a show, then link each award and claim to its packing line. For a direct-auction add-on, data entry records the permission reference, cutoff and verified external payment. Shipping confirms the added line when packing.

## Customer service handoffs

Customer service has its own entry point at `/customer-service/`, personal invitation links and API namespace. Customer service staff, data entry and the owner can log calls and other contacts, enter private notes and tracking, set follow-ups and link an order. Every customer service case gets a plain case number counting up from 1001; cases created before numbering were numbered oldest first. Staff can look a case up by number, and search covers closed cases too. **Send to shipping** creates one exception on that order. Shipping sees the handoff summary, assignment, next action and deadline. The original service ticket shows the shipping resolution. A packing hold is optional until carrier handoff.

## Social coin requests

Owner, Admin, and Data Entry can open **Social requests** at `/shipping/#social` or use the shortcut from Today (**Social requests** for Owner and Admin, **Request a coin** for Data Entry). The form takes the coin description, an optional social platform and an optional deadline. It sends the request into the existing Coin Review highlights inbox with the signed-in staff name. It does not create an order, reserve stock or need a separate invitation. On an unclear connection error, retry the same form to avoid a duplicate.

The **Incoming social requests** panel is for Owner and Admin only. It reads this same inbox, newest first, including requests sent before the panel was added. It shows the coin, sender, platform, deadline and received time. Use **Load older requests** to page through earlier entries. Data Entry can still submit, but cannot list submissions. The Shipping Worker uses the `HIGHLIGHTS` binding for the existing `HighlightRequests` class in the Coin Review Worker; this panel does not edit the original inbox.

## Connections

The settlement import accepts the desk template. Native platform exports need column mapping. Shipping events can be entered manually for any carrier. FedEx can supply an on-demand status for an existing FedEx parcel when the shipping account has authorized its Basic Integrated Visibility API. Set `FEDEX_CLIENT_ID` and `FEDEX_CLIENT_SECRET` as Worker secrets. Use `FEDEX_ENV=sandbox` with sandbox credentials during onboarding. The lookup is read-only. The desk does not buy labels, send buyer messages, charge buyers or connect to Stamps.com in this release.

## Access and deployment

Set `SHIPPING_OWNER_HASH` to the lowercase SHA-256 hex digest of a cryptographically random 32-byte base64url invitation token. Deliver the original token only through the private owner link at `/shipping/login#<token>`. Keep raw invitations out of logs and Git. Rotation of this secret invalidates the previous owner link and its open sessions. Staff invitation hashes are stored separately and can be revoked individually.

Run the tests with `node --test services/shipping/*.test.mjs services/customer-service/*.test.mjs` from the Fused repository root. For local development use a dedicated test owner hash in an ignored `.dev.vars` file and run `wrangler dev --config services/shipping/wrangler.jsonc`. Use the repository’s approved push and deploy procedure for this Worker. The desk starts empty.

## Spot & add-ons (traders)

The **Fused Trader Dashboard** (`/traders/`, owner and Trader roles; trader links open it directly) has Quotes, Call list, Inventory and Sales. It reads the site's daily silver and gold spot from `/api/spot` (one snapshot per day; anyone can type their own price), and quotes common coins by fine metal weight. Each person sets their own % over spot (default 10%), saved on their device; any coin can have its own %. The call list shows paid live auction buyers whose parcel has not shipped, plus past buyers for later catalogue emails. Buyer references are IDs only; contact details stay on the auction platform.

Trader inventory (`trader_stock`) is separate from giveaway inventory. **Sell as add-on** records a sale on an open parcel and holds the units. Shipping sees it on the order as awaiting payment. The owner or Data entry confirms payment under Buyer add-ons, which adds the coin to the packing list and deducts trader stock.

## Sign up promotion (freebies)

Owner and data entry start a promotion under Giveaways & inventory: a name, the channel where accounts sign up, a freebie SKU and how many to set aside. The units are held from stock like a show reservation. Each new account is recorded once (`signup:<account>`), and confirming the claim puts the freebie on a prize parcel for packing and takes it out of stock. Promotions are stored as shows with `kind = 'promo'` and are kept out of stream reports.

## Giveaways (streamers)

The **Fused Streamer Dashboard** (`/streamers/`, owner and Streamer roles; the Streamer role is the former Live sales role, and its new links open this dashboard directly) has Giveaways, Prizes and Estimator. Shipping reserves giveaway stock for a show; streamers record each winner (platform username, giveaway number, quantity) with `giveaway.award`, the only action this dashboard sends. Shipping sees each winner under Giveaways & inventory, confirms the claim and the prize goes on a packing list, in the winner's parcel for that show or a separate prize parcel. The tracker follows each prize: waiting for shipping, in packing, packed, shipped (with tracking), delivered or unclaimed. The Estimator is the trader spot calculator without stock or sales. Streamers see order references, status and tracking for prize parcels only, never buyer contact details. Both standalone dashboards share `dash-shell.client.js`.

**Stream reports.** After each stream, a streamer posts the show (or a stream name), date, sales total and the free giveaways used (`stream.report`). Freebies are picked from shipping's stock (`inventory_items`) and taken out at once through the stock adjustment ledger (`stream:<report>:<sku>`), all or nothing; a short count is refused. Streamers see their own reports with monthly totals; the owner sees everyone's plus a by-streamer summary, and the owner and Data entry also see them under Giveaways & inventory on shipping.
