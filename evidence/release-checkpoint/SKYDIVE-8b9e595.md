# Independent SkyDive checkpoint retest

Reviewed 24 December 2026 IST. Source commit `8b9e5954232b1cf23225cf50cbb8fff91b8799b4`. The reviewer used a fresh Git archive of this exact commit, the checkout's installed dependencies and local retrieval model, isolated in-memory databases and loopback services. No source modifications, hosted provider calls or deployments were needed. This is a scoped source-runtime retest.

## Results

Sixteen selected regressions passed. They covered account and restaurant scope, extension contracts, order and policy audit, scheduled/group checkout constraints, allergen and dietary persistence, budget-only turns, high-value approval, stale previews, five concurrent additive MCP retries and one HTTP replay. The application tests verified all five MCP retries returned the same cart, an HTTP retry recognized the replay, same-key reuse with changed quantity was rejected and a new unkeyed customer edit could still change quantity. The audit and scope tests verified the owner could read the order's PLACED and ACCEPTED events and a separate synthetic account could not read that order's events or receipt.

The reviewer independently tested an initial HTTP add, same-key HTTP retry, preview, same-key MCP retry and explicit placement. The MCP response preserved the cart version. The approved preview produced one persistent SQL order, one receipt line, one unit and a ₹124 total. The stored line was vegetarian and contained no declared peanut allergen. The cart cleared and one PLACED placement audit event was recorded.

## Open finding

The operator policy log treats identical keyed retries differently across transports. The accepted add-event count was one after the initial HTTP request and remained one after an HTTP replay. It rose to two after the identical MCP replay. All three requests together added just one unit. The HTTP path suppresses replay events in `server/commerce-http.ts`, while the MCP wrapper records success for replayed and new changes alike in `server/mcp.ts`. This affects interpretation of operational counts. The receipt and per-order audit were correct in the observed workflow.

## Commands

From the isolated Git archive, with `DISCOVERY_MODELS` pointing to the installed local model directory:

```sh
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY node --test --test-concurrency=1 --test-name-pattern='repeated additive MCP|request-key replay|delivery ranges|standard MCP retains|reversing a catalogue|positive operating|shared cart locks|MCP extensions use|legacy suggestions|scoped operator|Compound declarations protect|Diet change reconciles|spending ceiling preserves|Removing a dish and tightening|B1 B2|D6 · threshold' tests/commerce-extensions.test.ts tests/governance.test.ts tests/planning.test.ts tests/safety.test.ts
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH=:memory: QUIET=1 node independent-receipt.mjs
```

The [focused tests](reviewer-tests-8b9e595.txt), [receipt result](independent-receipt-8b9e595.json), and [reviewer-authored receipt probe](independent-receipt.mjs) accompany this report. Browser, packaged-image, hosting and media secret checks were outside the scope of this checkpoint retest.
