# Independent SkyDive review of the local candidate

**Verdict — approved for the tested local scope.** On 24 December 2026 IST, SkyDive independently ran ten selected integration tests and two additional checks against source commit `7255f87be06489d3abfb6d67bc6fee0a0ad95d7c`. All passed. No unresolved defect was observed in the workflows below.

The reviewer extracted the committed source, tests and assets into a temporary directory and used the installed dependencies and local models. Each test used its own synthetic accounts and database. Services listened on loopback. The test files ran sequentially with hosted inference credentials unset.

| Workflow | Observed result |
| --- | --- |
| Mixed-intent ordering | Spending, discovery and selection staged a vegetarian meal and returned a preview. The order list was empty until separate confirmation. A dish conflicting with vegetarian policy skipped the dependent add. Combining an add and final confirmation did not place an order. |
| Shopper checkout and receipt access | A customer recovered their persisted receipt after a simulated lost response. Another account received HTTP 404. Resubmitting the consumed confirmation returned HTTP 409. The independent HTTP-to-MCP cart retry preserved the preview and version, kept accepted-event counts at 1 → 1 → 1, and produced one ₹124 SQL receipt containing one unit. The cart cleared and the order audit contained one PLACED event. |
| Group and meal-plan retries | HTTP and MCP used the same key to recover a single saved meal plan. Concurrent group creation recovered the same group, and the first invitation still worked. The independent HTTP/SQL check found one group, one host membership, one request record, zero orders and zero foreign-key violations after retries and a changed-payload conflict. No invitation was reissued on replay. Group checkout also persisted the members’ splits and enforced their restrictions. |
| OCR price publication | Actual English menu pixels were read locally. The customer’s private review preserved the source text and left the catalogue price unchanged. Publishing required the draft owner's permission for its restaurant, explicit approval, the current revision and matching dish. The authorized publication updated the selected catalogue price. Stale publication and repeat publication were rejected. |
| Encrypted backup and restore | The live SQLite WAL snapshot restored a registered customer's receipt, profile, memory and menu price through a freshly started application. The restored file had mode 0600. Session and recovery records were absent. Existing destinations were protected. A wrong key, damaged archive and incompatible schema produced no restored destination. |

## Reproduction

From the candidate root, with `DISCOVERY_MODELS` pointing to the installed local model directory:

```sh
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY node --test --test-concurrency=1 \
  --test-name-pattern='a mixed turn|unsafe mixed requests|a live WAL|wrong keys|group creation retries|HTTP and MCP keyed meal|repeated additive MCP|a lost checkout response|OCR menu rows|shared cart locks' \
  tests/agent-supervisor.test.ts tests/backup.test.ts tests/commerce-extensions.test.ts \
  tests/local-product.test.ts tests/planning.test.ts
```

The receipt check used the committed [independent receipt probe](../release-checkpoint/independent-receipt.mjs), copied to the archive root for its relative imports. The separate group probe submitted one ordinary group creation, retried the same input twice concurrently, checked a changed-budget conflict and queried the resulting rows and SQLite foreign keys.

This approval covers the functions above on the identified source commit. A packaged image, all feature combinations, public hosting, real restaurant evidence, source-history and media secret scanning were outside this review. The restore check covered a registered customer with a password. Guest-session continuity after restore was not tested.
