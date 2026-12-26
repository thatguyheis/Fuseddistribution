# Fused Dashboard

The department switcher opens Promotions (`/promotions/`), Shipping (`/shipping/`), Customer Service (`/customer-service/`), Trader (`/traders/`), Streamer (`/streamers/`), Social Media (`/social/`) and Video Review (`/coin-review/`) according to the signed-in role. Data entry staff use the Data Entry Dashboard at `/shipping/`. The video desk also accepts direct production and reviewer invitations.

The authenticated Worker serves `/shipping/` on fuseddistribution.com. One SQLite Durable Object holds this shop’s orders, pick lists, tracking history, cases, stock ledger and staff invitations.

## Individual sign-in and Manage Users

1. Open [Team sign in](https://fuseddistribution.com/login/) and select **Owner setup or recovery**. Choose the private Shipping desk owner link text file or paste the full private link. Set your own email and password. This also resets an existing owner password, removes owner passkeys and ends other owner sessions. Keep the file private for recovery.
2. Use **Manage Users** in the owner or admin account, or open [Manage Users](https://fuseddistribution.com/shipping/#access) when signed in. Select **Add user** for new staff. For a person with an existing individual invitation, choose **Manage → Set up email login** instead.
3. Choose the primary role and any other jobs they perform. Stakeholder and Admin each stand alone. Only Owner can manage Admin accounts. Video review includes publishing privileges. Video production is for submitting work. Each person works under one role at a time and switches in **My account**.
4. Copy the setup instructions and send them directly to the verified person. Fused sends no email. Each code works once for 30 minutes. Staff select **First sign-in or forgot your password?** at the same address. After activation they may add a passkey from **My account**.
5. To reset access, verify the person first. A new setup code signs them out and clears passwords, passkeys and earlier codes. Personal links still work until retired, replaced, disabled or the primary role changes. Converting an old link to email access preserves the link for the original role only. **Retire personal link** ends sessions and keeps the login.
6. **Disable user** ends their individual sessions across desks and removes their individual credentials. Standalone production, reviewer and staff request links are separate shared credentials. Rotate those separately if someone leaving had access. Existing signed video handoffs expire within 12 hours. New video sessions are checked against the staff service on each request.

The login service uses a separate database table in the existing ShippingDesk object. The video worker uses its STAFF binding to that object. Deploy both services together. Passwords use individually salted scrypt. Only setup code digests are stored. Access history retains up to 1,000 sign-ins and role switches and shows the latest 40. Never put a password, raw setup code or invitation into a ticket or the repository.

## First shift

1. Sign in at `/login/`. Use a separate account for each person. Data entry handles settlements and payments, shipping handles packing and carrier events, and streamers record show activity. Traders can look up lots and open clarification requests. Customer service opens its own dashboard directly.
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

## First paid purchase campaigns

Use **Promotions** at `/promotions/` for the Coins & Auctions Since 1994 offer. The older signup-only giveaway below awards a separate prize and has no paid purchase check. Never use both for the same offer.

* Owner and Admin approve, create, pause, resume and close campaigns. They and Data Entry can share links, see entries, match records and review recorded decisions.
* A named Stakeholder sees aggregate results for **all campaigns**. There are no contact lists, order IDs, editing controls or staff logs in that response. Only invite people authorized for all of these results. A small group can still be identifiable.
* Shipping picks the item on the paid order. Shipping, Streamer, Trader, Social media and Customer service have no access to the Promotions desk. Existing operational permissions elsewhere are unchanged.
* Manage Users shows the last sign-in, roles and sign-in count for each active team member. Opening another desk with an existing session is not a new sign-in. Activity in Promotions shows this campaign's decisions from the latest 300 events, with staff name, role and time. The store also records the staff ID. Use one invitation per person.

### Before advertising

1. Get written approval of terms and promotion wording for this auction, including who qualifies, fees, deadline, regions, quantities, pickup and refunds. Verify the official auction link on a phone. The page states one item for a verified first paid purchase, with normal fees, tax and shipping. The offer excludes pickups, voids and refunds.
2. Create a General auction show using its official sale ID. Count and label the three gift items in Giveaways & inventory. Product names are public. Specify gold weight and purity, Goldback denomination and holder size. Reserve only physically available units.
3. In New campaign choose the show and one to three distinct gift SKUs. Set a quantity for each, 1–1,000 places total. Enter payment deadline in local time within 180 days. The public page displays Pacific time. The same deadline stops enrollment. Fused generates separate video QR and clickable links. Optional extra link names such as `Facebook Live, Printed flyer` create additional tracked links. Each campaign has its own Fused address, even if its public name is reused. No customer or auction-site referral code is required. Only official HTTPS auction paths without query strings or fragments are accepted.
4. Opening the campaign reserves every unit and enables intake at `/welcome/{campaign}/{placement}`. Download the SVG from Links and put the corresponding clickable link in the caption. Check the final video QR on a second device. A preview counts as a page load. Pause stops intake without canceling commitments. Terms and quantities are fixed once opened.

### After the auction and before packing

1. Map the authorized settlement to Orders using the existing CSV template. Use `auction`, the sale ID in `showId`, a stable account ID in `buyerRef` across sales, and the exact parcel reference in `ref`. Do not put names, emails, addresses, passwords or card data into this import. The paid winner list and purchase history stay with the auction team.
2. In Review search by the auction email and compare the name, account, sale, bid after signup, shipping eligibility, paid invoice time and complete purchase history. Email matching ignores case and surrounding spaces. No fuzzy matching. A successful form does not register an auction account or verify ownership of an email. A recent bidder list alone cannot prove a first purchase.
3. Use **Match winner** with the stable account ID, order reference, first payment time and a non-personal history report reference. The payment time comes from the auction record. The winner route uses staff confirmation of bid timing. Where a separate bid report is available, record the bid time and reference first, then verify payment. Leave uncertain entries pending. A second paid order for the account blocks automatic issuance even when two parcels belong to one invoice. Escalate for manual reconciliation and never change an ID to bypass the check.
4. Check paid winners before clearing parcels. The packing reminder is advisory. Use a blocking exception on a particular order while evidence is missing. Resolve it after verification and before adding the gift. The order must be paid, in Ready to pack and free of holds. Each approved choice becomes one line on the original order. Check the bin, pick every line, pack and enter tracking at dispatch.
5. A pre-dispatch change of buyer, auction or payment removes the gift and creates a blocking exception. Return any physical item, verify the stock correction and resolve the case. A change after dispatch opens a follow-up and keeps the packing history. Review those cases separately from the reported totals.
6. Resolve unmatched entries after the deadline. Leadership must close the campaign under Links to release unused inventory and clear names and emails. Decline removes those contact fields immediately. The deadline alone does not clear them. Retain order and history references only under the approved retention policy.

### Interpreting the report

Page loads can repeat. Each accepted entry keeps the first placement and choice for that email until the contact is cleared. Declined entries remain in the signup denominator. Matched bidders reflect recorded matches only. Paid winners alone miss losing bidders. First paid buyers count approved gifts excluding reversals before dispatch. Picked and shipped follow the packing line and parcel. Signup to paid is approved gifts divided by enrollments. Never describe this as measured auction registrations, unique scans, or incremental sales.

## Sign up promotion (freebies)

Owner and data entry start a promotion under Giveaways & inventory: a name, the channel where accounts sign up, a freebie SKU and how many to set aside. The units are held from stock like a show reservation. Each new account is recorded once (`signup:<account>`), and confirming the claim puts the freebie on a prize parcel for packing and takes it out of stock. Promotions are stored as shows with `kind = 'promo'` and are kept out of stream reports.

## Giveaways (streamers)

The **Fused Streamer Dashboard** (`/streamers/`, owner and Streamer roles; the Streamer role is the former Live sales role, and its new links open this dashboard directly) has Giveaways, Prizes and Estimator. Shipping reserves giveaway stock for a show; streamers record each winner (platform username, giveaway number, quantity) with `giveaway.award`, the only action this dashboard sends. Shipping sees each winner under Giveaways & inventory, confirms the claim and the prize goes on a packing list, in the winner's parcel for that show or a separate prize parcel. The tracker follows each prize: waiting for shipping, in packing, packed, shipped (with tracking), delivered or unclaimed. The Estimator is the trader spot calculator without stock or sales. Streamers see order references, status and tracking for prize parcels only, never buyer contact details. Both standalone dashboards share `dash-shell.client.js`.

**Stream reports.** After each stream, a streamer posts the show (or a stream name), date, sales total and the free giveaways used (`stream.report`). Freebies are picked from shipping's stock (`inventory_items`) and taken out at once through the stock adjustment ledger (`stream:<report>:<sku>`), all or nothing; a short count is refused. Streamers see their own reports with monthly totals; the owner sees everyone's plus a by-streamer summary, and the owner and Data entry also see them under Giveaways & inventory on shipping.
