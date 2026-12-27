# Browser observations for 10b2a1f4dd1cfb43a4322f857e04653e9b93d519

The checked source declares 20 panels, 4 planner tabs and 9 Control Room views. The browser recorded 102 observations across 53 layout states including the home page. Each passed the document and dialog width checks and axe at 320, 390 and 1280 pixels. No uncaught page errors occurred.

The browser recovered all 36 useRead calls plus three manual reads by keyboard. A disposable service account without privileges returned the three 403 responses. The other failures used controlled 503 responses. Every retry reached the real server. Six submissions were separately retried after an injected failure. A dropped response after a successful plan write was retried across reload.

Each line below states what was actually asserted. A listed layout received all three viewport checks. Error notifications and transient states received the named behavioural assertions only. A successful axe run covers tagged automated rules. Human assistive technology and physical mobile devices remain unqualified.

Raw log SHA-256 `fd6dd32dc0d3add971f9ff012bd24470171fa61c497ad9d2c1091d924827be52`.

| Panel or read source | Screen | Observations | Layout and axe |
|---|---|---|---|
| planning | Saved meal plan | committed response dropped, reloaded, identical retry key, one plan | Three widths · Tab |
| web/Planning.tsx#L118 | meal options | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| planning | Meal substitution | current options, no automatic change | Three widths · Tab |
| planning | Schedule editor | single meal, unsaved draft | Three widths · Tab |
| saved | Saved dish after reload | one selection persists | Three widths · Tab |
| web/main.tsx#L227 | group invitation | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| group | Group invitation | host review required, guest menu loaded | Three widths · Tab |
| cart | Cart and proposals | one retained item, invitation, host declined | Three widths · Tab |
| home | Chat and checkout | preview, zero purchases before consent | Three widths · page |
| web/CommerceDetails.tsx#L48 | order timeline | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| orders | Receipt and order timeline | approved, cancelled, receipt persisted after reload | Three widths · Tab |
| web/main.tsx | your account | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/main.tsx#L337 | restaurants and dishes | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| home | Storefront | menu success, empty message disabled | Three widths · page |
| tools | Shopper tools | operator actions hidden | Three widths · Tab |
| login | Account sign in | email validation | Three widths · Tab |
| login | Account recovery | code required, minimum password length | Three widths · Tab |
| login | Account registration | invalid email, corrected email | Three widths · Tab |
| cart | Cart | empty | Three widths · Tab |
| saved | Saved dishes | empty | Three widths · Tab |
| web/main.tsx#L347 | order history | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| orders | Order history | empty | Three widths · Tab |
| filters | Filters | price validation | Three widths · Tab |
| all | Explore dishes | empty after filtering | Three widths · Tab |
| restaurants | Restaurants | available restaurants | Three widths · Tab |
| detail | Dish details | catalogue selection | Three widths · Tab |
| web/main.tsx#L235 | restaurant menu | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| menu | Restaurant menu | success | Three widths · Tab |
| web/panels.tsx#L197 | recent preferences | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| profile | Preferences | validation, profile loaded | Three widths · Tab |
| Action | Save preferences | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| profile | Preferences | persisted after reload | Behaviour only |
| web/Memory.tsx#L8 | preference memory | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| memory | Preference memory | empty | Three widths · Tab |
| Action | Find dishes | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| discover | Food discovery | validated search, matches | Three widths · Tab |
| web/Recommendations.tsx#L59 | recommendation groups | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| Action | Find recommendations | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| recommendations | Meal recommendations | success | Three widths · Tab |
| web/Planning.tsx#L106 | meal plans | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| planning | Meal plans | empty, budget validation | Three widths · Tab |
| web/Planning.tsx#L474 | scheduled drafts | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/Planning.tsx#L480 | current cart | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/Planning.tsx#L481 | previous orders | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| planning | Scheduled drafts | empty, cart and order sources restored | Three widths · Tab |
| web/Planning.tsx#L660 | shared groups | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/Planning.tsx#L676 | group restaurants | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| planning | Shared groups | empty, contribution validation | Three widths · Tab |
| web/Planning.tsx#L670 | shared cart | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/Planning.tsx#L679 | group menu | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| planning | Group editor | invitation, no contribution until selection, recovered menu | Three widths · Tab |
| web/Planning.tsx#L955 | spending | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| planning | Spending | date validation | Three widths · Tab |
| web/panels.tsx#L575 | evaluation runs | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| bench | Genie Bench | empty filtered cases, shopper read access | Three widths · Tab |
| home | Interrupted selection | mixed script, dependent tasks, reloaded review, no implicit write | Three widths · page |
| home | Interrupted selection | explicit cart consent, persisted once after reload, zero orders | Behaviour only |
| web/Control.tsx#L100 | operator records | loading, actual 403, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/Control.tsx#L109 | session investigation | loading, 503, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/Control.tsx#L115 | workflow steps | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| control | Workflows | empty filter, actual foreign investigation 404, identity hidden, owner request joined | Three widths · Tab |
| web/CatalogueVersions.tsx#L29 | catalogue versions | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| control | Catalogue intake | malformed submission rejected | Three widths · Tab |
| web/CatalogueVersions.tsx#L34 | catalogue details | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| control | Catalogue version detail | stored draft, source and history, no publication | Three widths · Tab |
| control | Policy decisions | successful navigation | Three widths · Tab |
| Action | Run comparison | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| control | Experiments | paired comparison, report expanded | Three widths · Tab |
| control | Model registry | active configuration | Three widths · Tab |
| Action | Inspect candidates | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| control | Retrieval explorer | validation, ranked candidates | Three widths · Tab |
| Action | Search graph | pending disabled, 503, error, manual resubmit, success | Behaviour only |
| control | Knowledge graph | validation, relationships | Three widths · Tab |
| control | Operator memory | empty | Three widths · Tab |
| web/BenchSuite.tsx#L223 | official fixtures | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/BenchSuite.tsx#L229 | evaluation context | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/BenchSuite.tsx#L233 | run evidence | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/panels.tsx#L587 | evaluation archive | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/panels.tsx#L583 | evaluation cases | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| control | Operator Bench | empty suite selection disabled | Three widths · Tab |
| web/panels.tsx#L592 | run comparison | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| control | Bench comparison | second real run selected, comparison retry | Three widths · Tab |
| control | Storage and recovery | index status | Three widths · Tab |
| control | Experiments | persisted after reload | Behaviour only |
| web/Operations.tsx#L27 | restaurant operations | loading, actual 403, alert, keyboard retry, HTTP 200, success | Behaviour only |
| operations | Restaurant operations | validation, authorized menu | Three widths · Tab |
| operations | Restaurant hours and activity | editable schedule, audit history expanded | Three widths · Tab |
| web/Simulation.tsx#L43 | scenario reports | loading, actual 403, alert, keyboard retry, HTTP 200, success | Behaviour only |
| web/Simulation.tsx#L32 | scenario jobs | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/Simulation.tsx#L52 | saved scenarios | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| simulation | Digital twin | validation, role restored | Three widths · Tab |
| simulation | Scenario editor | empty timeline disabled, two events reordered | Three widths · Tab |
| simulation | Saved scenarios | save, remove an event, reload restores event | Three widths · Tab |
| web/MenuDrafts.tsx | saved scan list | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/MenuDrafts.tsx | saved scan detail | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| discover | Menu scan review | stored transcription, required name, no publication | Three widths · Tab |
| web/MenuPricePublish.tsx#L19 | price update permissions | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| web/MenuPricePublish.tsx#L22 | restaurant prices | 503, error, keyboard retry, same request, loading, HTTP 200, success | Behaviour only |
| discover | Reviewed price mapping | no implicit update, consent validation, operator scope | Three widths · Tab |
| discover | Menu scan review | persisted after reload, mapping cleared | Behaviour only |
| cart | Cart price limits | two portions, unit and total caps, retained after reload | Three widths · Tab |
| cart | Blocked cart | zero budget, original lines retained, approval disabled | Three widths · Tab |
