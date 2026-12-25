# Commerce, delivery and MCP

## Cooked-to-order estimate

Open any dish's details to see the simulated delivery range, current preparation time, travel minutes and distance. Travel time uses straight-line distance at 25 km/h. It uses the saved delivery location when available, and the city centre otherwise. A simulator operator can add preparation or travel delay. The range adds a wider allowance when the app is using the city centre. Catalogue filters continue to use the central estimate. Delivery coverage means the restaurant and delivery address are in the same active city.

## Opening hours and order acceptance

The supplied catalogue's open flag remains the default simulated availability. A restaurant operator can turn on **Enforce daily hours in India time**. Checkout then requires both the acceptance toggle and the current time inside the published window. Overnight hours such as `18:00-02:00` remain open through midnight and close at 02:00. Use `00:00-24:00` for all day. The availability API reports the published schedule, effective status, time zone, manual acceptance flag and reason for closure separately.

A changed price, menu availability or operating state revokes affected checkout previews. Restoring the previous value still requires a fresh review. Agent and store purchases revalidate the current schedule and verified catalogue in the same transaction as receipt creation.

## Retry-safe cart edits

For a relative edit over HTTP, send an `Idempotency-Key` header on `POST /api/cart/items` and repeat that key with the same body if the response is interrupted. For 24 hours, the server applies that edit once per account and reports retries with `Idempotency-Replayed: true` and the current cart. Reusing a key for different inputs returns 409. Failed edits do not spend a key. The same header works on Streamable HTTP for `add_to_cart`. MCP and direct HTTP share the same owner-scoped key records. Use a fresh key for an intentional second addition. Connections that set the header globally should use a separate transport for each distinct keyed cart edit. Other MCP operations ignore the header. The key does not authorize purchases. Absolute quantity edits can be repeated at the same quantity.

## Receipt, timeline and reorder

Open **Orders** and select **View order timeline**. SQLite records placement and each actual status change in the same transaction as the order update. Existing receipts show an imported snapshot of their last known stage. The receipt preserves its original quantities and prices. The timeline shows subsequent simulated preparation and travel delays.

Select **Prepare reorder** to copy the dish IDs and quantities from an owned receipt into an empty cart. The server applies the current prices, menu status, inventory, budget and dietary rules. If one line fails, the cart stays unchanged. Reordering a group receipt creates a personal draft. The shopper can edit the draft and explicitly approve a new preview through normal checkout.

## Authenticated MCP tools and resources

The standard Streamable HTTP endpoint stays at `/mcp` and exposes the eight required tools, each with an input and output schema. Use a bearer from the app or the evaluation-token endpoint. Tools and resources resolve the account from that bearer.

| Endpoint | Additional capability |
| --- | --- |
| `/mcp?extensions=planning` | Create and join groups, read a shared basket and generate a plan |
| `/mcp?extensions=commerce` | Remove and set cart quantities, get and update saved preferences, read order history and receipts, get recommendations, view delivery estimates and check restaurant availability |
| `/mcp?extensions=all` | Both sets, for 21 total tools |

The commerce and all profiles also expose read-only resources and reusable prompts. List resources and templates to find the current account profile, cart, receipt history, order status, eligible restaurant catalogue, menus and diet policy. Listing or reading resources never authorizes a transaction. Prompts help discover a meal, compare restaurants, plan a family meal, draft a meal plan or find a replacement. Card display, preview, renewal above ₹2,000 and explicit final approval still govern placement.

Reproduce the demo's real SDK request against your local app using `node scripts/showcase-mcp.mjs http://127.0.0.1:3000`. The output contains tool names and a live result with no account credentials.

## HTTP routes

| Method and path | Result |
| --- | --- |
| `GET /api/orders/:id/events` | Timeline and simulated stage delays for an owned order |
| `POST /api/orders/:id/reorder` | Stage an owned receipt into an empty cart using current conditions |
| `POST /api/delivery/estimate` | Estimate for `{dish_id}` or the active cart with `{}` |
| `GET /api/restaurants/:id/availability` | Restaurant status, declared hours and delivery-city coverage |

Integration tests verify authenticated MCP interoperability, session scoping, profile changes, exact historical totals, the live repriced reorder and unavailable-stock rollback.
