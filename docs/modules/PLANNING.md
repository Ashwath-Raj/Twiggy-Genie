# Meal planning, shared ordering and spending

Open **Workspace tools → Meal plans, schedules, shared carts and spending**. Genie can also open a relevant section when asked about plans, shared carts, reminders or spending.

## Meal plans

Choose a daily or seven-day plan, a start date, breakfast/lunch/dinner slots and a total budget in rupees. The generator divides the budget across the requested slots, retrieves eligible dishes in the delivery city and rotates cuisines and dishes. A saved meal identifies a specific dish and restaurant. Prices and eligibility refresh before a meal enters the cart. Substitutions can use money remaining after the other meals. Copying a plan shifts its dates and rechecks eligibility and total cost.

Each **Review in cart** action starts with an empty personal cart and prepares a single meal. Meals from different restaurants have separate checkouts. The shopper previews the exact cart and explicitly confirms it through the existing checkout. Plans, schedule creation and reminders never place orders.

A complete chat request such as “Create a weekly meal plan for lunch starting tomorrow under ₹3500” saves a plan. “Show my meal plans” reads the signed-in account’s plans. The planner form supports multiple daily meals and editable substitutions.

## Recurring order drafts

Schedule a meal from its plan, choose **Schedule current cart** for a whole basket, or repeat an eligible previous personal receipt in **Scheduled drafts**. The database stores the intended dish IDs, quantities and review time. A future attempt rechecks each dish and the total at current catalogue prices. If one line fails, the whole cart preparation rolls back. Group orders require fresh participant involvement and a new shared session.

A schedule can run once, daily or weekly. It becomes ready for manual review when due. Use **Review in cart**, **Remind in 1 hour**, **Skip occurrence** or **Cancel schedule**. Snoozing preserves the underlying recurring time. Preparing or skipping a missed recurrence advances it to its next upcoming occurrence. All supported cities use India Standard Time.

The live application shows due reminders for users who enable notifications. Quiet hours can cross midnight, and equal start and end hours permit reminders throughout the day. Due drafts persist until the user acts and appear on return after closing the application. Reminder delivery uses the authenticated in-app event stream.

## Shared groups

1. Choose an open restaurant in your delivery city and enter your personal contribution limit. Share the displayed invitation code. Codes expire after 24 hours and the organizer can rotate them.
2. Each participant opens Shared groups, enters the invitation and their own budget, then sets quantities on their own dish lines. Members can read contribution totals and the current shared cart. Private dietary profiles and preference histories stay private.
3. The organizer can remove a participant and their contributions, then lock the basket. Locking rechecks participant and organizer dietary, allergen, availability and budget rules. A removed participant cannot rejoin with the old code.
4. The organizer uses **Review group in cart** with an empty personal cart, opens the normal order preview and grants final approval. Guest restrictions and line quantities are checked again at preview and placement. Changes to a staged personal cart must be reconciled. The organizer can explicitly discard the staged cart and reopen the group.
5. A placed simulated order freezes the group’s item breakdown and per-person allocations with the persisted receipt. Cancellation excludes the order and its allocations from spending.

The original cart invitation flow also accepts guest dish suggestions for organizer review. Accepted suggestions keep their participant restrictions and spending allocations through checkout. Shared groups add editable member baskets, explicit per-person budgets and locking.

## Spending

Select an India-calendar week (Monday through Sunday) or month and a date within it. For that account and period, the server totals persisted, non-cancelled order receipts and compares the result with the preceding period. Breakdowns use restaurant and cuisine data at the time of purchase. Meal comparisons include order price and average price per individual item. The forecast extrapolates period-to-date spending per elapsed calendar day. Separate group allocations show a participant’s contribution even when another user organized checkout.

An explicit replacement of a prepared cart item carries its plan slot and original estimate to the replacement. The receipt assigns at most the original quantity to that slot. Additional units count as unplanned spending. Removing a line and later adding a dish independently clears the association.

## Interfaces

| Authenticated route | Purpose |
| --- | --- |
| GET, POST /api/plans | List or generate plans |
| POST /api/plans/:id/reuse, /substitute, /prepare | Copy dates, replace a meal, or stage one for checkout |
| GET /api/plans/:id/options/:index | Alternatives within the remaining budget |
| DELETE /api/plans/:id | Delete an owned plan |
| GET, POST /api/reminders | List reminder settings and drafts or schedule a draft |
| PUT /api/reminders/settings | Opt in and set quiet hours |
| POST /api/reminders/:id | Prepare, snooze, skip or cancel |
| GET, POST /api/shared-groups | List memberships or create a shared basket |
| POST /api/shared-groups/join | Join using a valid invitation |
| GET, POST /api/shared-groups/:id | Read the shared basket or perform a role-checked edit |
| POST /api/shared-groups/:id/discard | Explicitly clear a staged personal cart and reopen the group |
| GET /api/spending?period=month&date=2026-12-23 | Receipt analytics for an account and period |

For external MCP clients, use the authenticated Streamable HTTP URL **/mcp?extensions=planning** to discover **create_group_order**, **join_group_order**, **get_group_cart** and **generate_meal_plan** alongside the eight core tools. The standard **/mcp** endpoint retains the original tool list.

## Verification

Run `node --test tests/planning.test.ts` against its isolated in-memory database. The suite exercises HTTP, the MCP SDK, Genie chat, owner isolation, meal substitution, unavailable lines, recurrence, group locks, changed restrictions after preview, persisted receipt splits and cancellations.

Against an isolated running build with Playwright Chromium installed, run `BASE_URL=http://127.0.0.1:3000 python tests/planning_browser.py`. It exercises weekly planning, substitution, scheduled review, receipt analytics and a shared checkout in two independently authenticated browsers.

These modules cover shared ordering, meal planning, spending intelligence and in-app reminders in sections 12.3–12.6 of features.md. Weather-aware suggestions, occasion discovery and time-of-day recommendations are separate discovery features. This document provides no verification for those features.
