# Candidate verification

The product remains incomplete. The authoritative [ledger](SPECIFICATION_LEDGER.md) tracks 609 product clauses and ten supplemental criteria. Its classifications are retained pending direct acceptance evidence. CI writes `requirement-evidence.json` alongside the exact ledger and handoff. It matches unique test-title prefixes and browser markers to that revision's logs. A match establishes execution of the cited test only. Unmatched entries, older line references, and titles that cover only part of a requirement require independent review.

## C-05 process recovery

Run `npm ci`, `npm run models`, then `BUILD_REVISION=$(git rev-parse HEAD) bash tests/run-crash-matrix.sh /tmp/new-matrix.jsonl` on Linux with Node 24.21.0. The destination must be new. The runner creates private disposable synthetic SQLite fixtures from successful integration requests. It removes them on exit. Only the result JSONL belongs in the artifact.

The contract inventory is checked against live Express and MCP registration by the mutation contract test. The matrix uses the same 57 HTTP patterns and nine tool names. Each case forks an application server, sends the request over loopback HTTP (including MCP tools/call), signals SIGKILL before inserting the keyed receipt, immediately before commit, or immediately after commit, and opens the same file in a fresh process. Six async operations have two additional reservation commit points. The 210 rows must identify unique operation and boundary pairs. Missing fixtures, absent injection markers, unexpected signals, unsafe retry responses and mismatched durable receipts fail verification.

A missing receipt allows retry. An unfinished async reservation requires an uncertain result on both attempts. A completed receipt must replay. The worker checks invalid credentials, an unrelated account, repeated business-table snapshots and simulation job identities. It uses a fixture-relative clock to retain original expiry intervals. The separate simulation and storage interruption suites cover worker effects and file publication. The matrix does not establish all possible interleavings, every session transition, or independent business correctness for every field. Async job internals, read-only variants and device failure are outside these specific injection points.

## Additional acceptance evidence

- Shopper tests exercise Hindi and mixed-script discovery corrections, dependent recovery, English follow-ups, compound exclusions and price limits. Free-form language, localization of all error messages and independent adversarial coverage remain unqualified.
- Control Room checks observed tool calls, measurement consistency, manifest membership, planning evidence, active baseline, rollback and export. Provider tests use loopback HTTP with synthetic responses for both configured adapters. They check rejection, timeout, rate limiting, malformed output and subsequent recovery with one attempt per request. They cannot establish hosted model quality, latency or billing.
- External qualification still requires reviewed production-derived cases, authorized hosting with durable storage, physical microphone and mobile checks, manual screen-reader evidence and authoritative restaurant sources. Automated browser checks cover the recorded workflows only. No production deployment or merge is part of verification.
