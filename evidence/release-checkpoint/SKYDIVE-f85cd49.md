# Independent SkyDive follow-up on cart retry auditing

**The audit discrepancy observed on 8b9e595 is resolved in the tested workflow on f85cd490b8fe01813f860a1f7690d1e7a91ca5a6.** This review used a fresh archive of that exact commit, local dependencies, synthetic accounts, in-memory databases and loopback HTTP/MCP. The application checkout remained clean.

The original independent receipt probe ran unchanged. After the original keyed HTTP add, identical HTTP replay and identical MCP replay, the accepted add-event counts were **1 → 1 → 1**. The previous candidate produced **1 → 1 → 2**. The cart version and checkout preview remained valid. Explicit placement produced one persisted order, one receipt line, one unit and a ₹124 total. The cart cleared, with one PLACED placement-audit event. The reviewer separately asserted all three observed event counts equalled one.

Five focused regression tests passed, covering scoped MCP tools/resources, receipt and audit scope, order staging, account isolation for shared keys, five concurrent additive MCP calls followed by an HTTP retry, conflicts on changed payload and invalidation of stale previews.

## Reproduction

The reviewer used the receipt probe previously recorded for 8b9e595. From the archive root:

```sh
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH=:memory: QUIET=1 node independent-receipt.mjs
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY node --test --test-concurrency=1 --test-name-pattern='request-key replay|repeated additive MCP|standard MCP retains|reversing a catalogue|delivery ranges' tests/commerce-extensions.test.ts
```

See the [receipt result](independent-receipt-f85cd49.json) and the [focused tests](focused-tests-f85cd49.txt). SkyDive approves closure of this retry-audit finding for this source commit. Packaged-image, full release and submission-artifact verification remain separate.
