# Recovery and first-commit matrix

f5ae47e40963f56329eaca4cf83d0e9918fff4bc

The 66 independent first commits are separate executions. The 216 fault cases use two competing processes, then a retry and restart. Each snapshot checks the owner and keyed receipt, SQLite integrity and foreign keys. Counts are inserted and removed row images relative to the prior snapshot. An update counts in both columns. The change list covers the selected tables in the audit reader. A blank change list is not proof that the operation has no secondary effects.

See [first.py](../first.py) for operation-specific assertions, [first commits](first.jsonl) and [all boundaries](effects.jsonl) for measurements. The first-run checks do not individually qualify every possible payload, asynchronous notification or job. C-05 remains open.

| Operation | Primary store | Fault cases passed | Role denials | Selected first-commit changes (+/−) | Additional linked checks |
|---|---|---:|---:|---|---|
| POST /api/bench/suites/run | runs | 6 | 12 | None observed in selection | 1 linked cases |
| POST /api/bench/replay | runs | 6 | 12 | None observed in selection | 1 linked cases |
| POST /api/control/storage/rebuild-catalogue | projection | 6 | 12 | None observed in selection | catalogue publication |
| POST /api/control/experiments | control_experiments | 6 | 12 | None observed in selection | one paired experiment |
| POST /api/discovery/menu/document | menu_drafts | 6 | 0 | None observed in selection | one saved source |
| POST /api/discovery/image/:mode | menu_drafts | 6 | 0 | None observed in selection | one saved source |
| POST /api/decide | proposals | 3 | 0 | cart +1/−1 | See first.py |
| POST /api/propose | proposals | 3 | 0 | None observed in selection | See first.py |
| DELETE /api/chat | dialogue | 3 | 0 | None observed in selection | See first.py |
| PUT /api/memory/:key | memory_facts | 3 | 0 | memory_revisions +1/−0, memory_facts +1/−1 | See first.py |
| DELETE /api/memory/:key | memory_facts | 3 | 0 | memory_revisions +1/−2, memory_facts +0/−1 | See first.py |
| DELETE /api/memory/episodes/:id | preference_episodes | 3 | 0 | None observed in selection | See first.py |
| DELETE /api/memory | memory_revisions | 3 | 0 | memory_orders +0/−1, memory_revisions +1/−6, memory_facts +0/−4 | See first.py |
| POST /api/memory | memory_facts | 3 | 0 | memory_revisions +1/−0, memory_facts +1/−0 | See first.py |
| POST /api/control/rollback | control_versions | 3 | 6 | None observed in selection | See first.py |
| POST /api/control/promote | control_versions | 3 | 6 | None observed in selection | See first.py |
| POST /api/simulation/runs/:id/replay | simulation_jobs | 3 | 6 | simulation_jobs +1/−0 | one pending job and matching receipt before worker dispatch |
| POST /api/simulation/runs | simulation_jobs | 3 | 6 | simulation_jobs +1/−0 | one pending job and matching receipt before worker dispatch |
| DELETE /api/simulation/active | simulation_jobs | 3 | 6 | simulation_jobs +1/−1, simulation_arm_journal +1/−1 | one cancelled job |
| DELETE /api/simulation/scenarios/:id | simulation_scenarios | 3 | 6 | None observed in selection | See first.py |
| POST /api/simulation/scenarios | simulation_scenarios | 3 | 6 | None observed in selection | See first.py |
| POST /api/food-knowledge/imports/:id/review | food_import_events | 3 | 6 | food_import_events +1/−0 | See first.py |
| POST /api/food-knowledge/imports | food_imports | 3 | 6 | food_import_events +1/−0 | See first.py |
| POST /api/order-policy/reset | order_policy | 3 | 0 | order_policy +0/−1 | See first.py |
| DELETE /api/recommendations/feedback/:id | recommendation_feedback | 3 | 0 | recommendation_feedback_history +0/−2 | See first.py |
| PUT /api/recommendations/feedback | recommendation_feedback | 3 | 0 | recommendation_feedback_history +1/−0 | See first.py |
| POST /api/cart/items | cart | 3 | 0 | cart +1/−0 | See first.py |
| POST /api/orders/:id/reorder | cart | 3 | 0 | cart +1/−0 | See first.py |
| POST /api/orders | orders | 3 | 0 | orders +1/−0, order_audit +1/−0, cart +0/−1, confirmations +0/−1 | one order, prior cart matched, consent consumed, cart and policy cleared, one audit entry |
| POST /api/orders/cancel | orders | 3 | 0 | orders +1/−1, order_audit +1/−0, memory_orders +0/−1, memory_revisions +5/−0, memory_facts +0/−5 | immutable receipt and one matching status transition |
| PUT /api/profile | users | 3 | 0 | None observed in selection | See first.py |
| POST /api/catalogue/versions | catalogue_versions | 3 | 6 | catalogue_version_audit +1/−0 | See first.py |
| POST /api/catalogue/versions/:id/actions | catalogue_version_audit | 3 | 6 | catalogue_version_audit +1/−0 | See first.py |
| PATCH /api/operations/:rid | restaurant_overrides | 3 | 6 | ops_events +1/−0 | See first.py |
| PUT /api/operations/:rid/schedule | restaurant_weekly_hours | 3 | 6 | confirmations +0/−1, ops_events +1/−0 | See first.py |
| POST /api/operations/:rid/menu | dishes | 3 | 6 | ops_events +1/−0 | See first.py |
| PATCH /api/operations/:rid/menu/:did | dishes | 3 | 6 | ops_events +1/−0 | See first.py |
| PUT /api/operations/:rid/menu/:did/stock | inventory | 3 | 6 | inventory +1/−0, ops_events +1/−0 | See first.py |
| PUT /api/operations/:rid/orders/:oid/delay | order_simulation | 3 | 6 | ops_events +1/−0 | See first.py |
| POST /api/operations/:rid/orders/:oid | orders | 3 | 6 | orders +1/−1, order_audit +1/−0, ops_events +1/−0 | immutable receipt and one matching status transition |
| POST /api/plans | meal_plans | 3 | 0 | meal_plans +1/−0 | See first.py |
| DELETE /api/plans/:id | meal_plans | 3 | 0 | meal_plans +0/−1 | See first.py |
| POST /api/plans/:id/reuse | meal_plans | 3 | 0 | meal_plans +1/−0 | See first.py |
| POST /api/plans/:id/substitute | meal_plans | 3 | 0 | meal_plans +1/−1 | See first.py |
| POST /api/plans/:id/prepare | cart | 3 | 0 | cart +1/−0, planned_cart_origins +1/−0 | See first.py |
| POST /api/reminders/:id/read | reminder_notices | 3 | 0 | reminder_notices +1/−1 | no spurious notification or order, exactly one inbox notice read |
| PUT /api/reminders/settings | reminder_settings | 3 | 0 | None observed in selection | no spurious notification or order |
| POST /api/reminders | draft_reminders | 3 | 0 | draft_reminders +1/−0 | no spurious notification or order |
| POST /api/reminders/:id | draft_reminders | 3 | 0 | draft_reminders +1/−1 | no spurious notification or order |
| PUT /api/spending/targets | spending_targets | 3 | 0 | None observed in selection | See first.py |
| POST /api/shared-groups | shared_groups | 3 | 0 | None observed in selection | See first.py |
| POST /api/shared-groups/join | group_members | 3 | 0 | None observed in selection | See first.py |
| POST /api/shared-groups/:id | group_lines | 3 | 0 | None observed in selection | See first.py |
| POST /api/shared-groups/:id/discard | shared_groups | 3 | 0 | cart +0/−1 | See first.py |
| DELETE /api/discovery/menu-drafts/:id | menu_drafts | 3 | 0 | menu_review_publications +0/−1 | See first.py |
| POST /api/discovery/menu-drafts/:id/publish-prices | menu_review_publications | 3 | 6 | ops_events +1/−0, menu_review_publications +1/−0 | See first.py |
| PUT /api/discovery/menu-drafts/:id | menu_drafts | 3 | 0 | None observed in selection | See first.py |
| add_to_cart | cart | 3 | 0 | cart +1/−0 | See first.py |
| place_order | orders | 3 | 0 | orders +1/−0, order_audit +1/−0, cart +0/−1, confirmations +0/−1, memory_orders +1/−0, memory_revisions +5/−0, memory_facts +5/−0 | one order, prior cart matched, consent consumed, cart and policy cleared, one audit entry |
| cancel_order | orders | 3 | 0 | orders +1/−1, order_audit +1/−0, memory_orders +0/−1, memory_revisions +5/−0, memory_facts +0/−5 | immutable receipt and one matching status transition |
| remove_from_cart | cart | 3 | 0 | cart +0/−1 | See first.py |
| update_cart_item | cart | 3 | 0 | cart +1/−0 | See first.py |
| create_group_order | shared_groups | 3 | 0 | None observed in selection | See first.py |
| join_group_order | group_members | 3 | 0 | None observed in selection | See first.py |
| update_user_preferences | users | 3 | 0 | None observed in selection | See first.py |
| generate_meal_plan | meal_plans | 3 | 0 | meal_plans +1/−0 | See first.py |
