# Commerce and MCP contracts

JSON requests use `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Session ownership comes exclusively from that header. Unknown fields fail strict validation. Typical HTTP errors include 400 for bad input, 401 for invalid or expired sessions, 403 for unapproved browser origins, 404 for missing or foreign orders, 409 for policy conflicts and 429 for rate limits. Errors use an `error` object with `code` and `message`. The SDK can return a protocol validation error before a tool handler runs.

## Sessions and profiles

- `GET /health` returns readiness and the import fingerprint.
- `POST /api/eval/token` requires exactly `diet`, `allergens`, `city`, `budget` and returns `{"token":"..."}`. Every call creates a new profile with a 24-hour session.
- `POST /api/register` takes `email`, `password` and `profile`. `POST /api/login` takes the same email and password. Both return a token with a seven-day session. `POST /api/logout` revokes the current session.
- `GET /api/profile` reads your profile. `PUT /api/profile` replaces it, invalidates previews and chat context, and returns the profile plus any removed cart lines. An incompatible diet or city drops affected items. A lower budget below the remaining total clears the cart.
- `GET /api/memory` gives bounded preference statistics. Turn off the profile’s `memory` flag to stop using order history for ranking and usual-order lookup.

| Profile field | Accepted values |
| --- | --- |
| diet | `veg` allows only veg, `jain` requires veg and jain_friendly, `eggetarian` permits veg and egg, `nonveg` permits all three types |
| allergens | Array of `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut` |
| city | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune |
| budget | Positive rupee amount up to 1,000,000. Hard per-order cap |
| Other profile fields | Outside the eval endpoint, optional `name`, `addresses` (up to six objects with label, lat and lng), `dislikes` (up to 30 strings), `memory` (boolean) |

## Tools

All tools operate over the official SDK's stateless Streamable HTTP transport at exactly `/mcp`. Initialize normally and use `tools/list` to fetch live JSON Schemas. Results contain structured content and a text serialization. Domain errors set `isError`. The corresponding HTTP routes below are all POST and accept the same input.

| Tool | API route | Arguments and result |
| --- | --- | --- |
| `search_restaurants` | `/api/restaurants/search` | Optional filters. Returns restaurants, eligible dishes, count and exclusion explanations. |
| `get_menu` | `/api/menu` | Required `restaurant_id` such as R001 plus filters. Returns restaurant and filtered dishes. Closed menus can be inspected. |
| `add_to_cart` | `/api/cart/items` | Required `dish_id` such as D0001. `quantity` defaults to 1. `mode` is add or set. Set zero to remove. Optional `replace_dish_id`, `max_total`, and `also` array of additional dish_id/quantity lines. Atomic. |
| `view_cart` | `/api/cart` | Empty object. Returns version, items, total, ETA, destination and fees. GET also accepted. |
| `preview_order` | `/api/orders/preview` | Empty object for first preview. Returns cart, `confirmation_id`, `expires_at` (Unix ms), `requires_renewal`. |
| `place_order` | `/api/orders` | Required `confirmation_id`. Returns one order with `order_id`, receipt and status. |
| `track_order` | `/api/orders/track` | Required UUID `order_id`. Returns simulated current order. |
| `cancel_order` | `/api/orders/cancel` | Required UUID `order_id`. Only PLACED and ACCEPTED can be cancelled. |

Search accepts `query`, `city`, `cuisine`, `restaurant_id`, `diet`, `exclude_allergens`, `min_price`, `max_price`, `min_rating` (restaurant), `min_dish_rating`, `min_spice`, `max_spice`, `max_eta`, `max_prep`, `open_only`, `limit` (1–100) and `sort` (recommended, rating, price, eta or prep). Times are minutes. Searching another city is allowed. Adding requires a matching profile city. There are no additional charges. Only one restaurant can supply a cart and each dish has a maximum quantity of 100.

### Approval protocol

Show the returned item quantities, destination, total and estimated time. Ask for explicit approval. For totals above ₹2,000 first ask the user to approve the high value. Call `preview_order` again with `{"renew_confirmation_id":"<first ID>"}`. Show the renewed preview and ask again. Only the newest ID can be placed. Renewal cannot increase the profile budget. Any edit or expired ticket requires starting over. If a placement response is lost, check order history before taking another action. An external assistant is responsible for collecting the human’s consent. The service can verify the ticket exchanges, not the conversation in another app.

### Additional routes

- `GET /api/dishes/:id` returns current metadata and any dietary exclusion. `GET /api/orders` returns the last 100 orders.
- `POST /api/chat` takes `{"text":"..."}`. The response stream carries JSON intent, tool, delta, reply or error events. `GET /api/chat` reads the last 12 turns and `DELETE /api/chat` forgets dialogue state.
- `GET /api/events` streams the latest five orders, cart version and pending proposals. Use authenticated fetch. This stream stays open.
- `POST /api/invite` returns a host invitation key for the cart restaurant. `POST /api/group` takes the key. `POST /api/propose` takes key, dish_id and quantity. Only the host can send `id` and `accept` to `POST /api/decide`. Invitations and proposals expire in one hour.
- `GET /api/runs` and `GET /api/runs/:id` expose synthetic evaluation records only. Query with `baseline`, `q`, `category` and `status` (1 or 0). No customer transcripts are indexed.
