# Candidate verification
> The [targeted closeout evidence](../../evidence/targeted/10b2a1f/REPORT.md) records 236 application tests, 42 acceptance checks, the complete operation-specific crash matrix and the qualifying image identity. The sections below retain earlier procedures and results.

The product remains incomplete. The authoritative [ledger](SPECIFICATION_LEDGER.md) tracks 609 product clauses and ten supplemental criteria. The [Pass 2 report](../../evidence/pass2/REPORT.md) records the additional tests, exact candidate and per-row reconciliation. CI writes `requirement-evidence.json` alongside the exact ledger and handoff. It matches unique test-title prefixes and browser markers to that revision's logs. A match establishes execution of the cited test only. Unmatched entries, older line references, and titles that cover only part of a requirement require independent review.

## C-05 process recovery

The [supplemental matrix](../../evidence/pass2/effects.jsonl) adds two contending server processes and checks the recovered owner records. Twin recovery uses a separate SQLite lock file beside the application database. Keep its directory writable and shared by the recovering processes. The [publication checks](../../evidence/pass2/publication.txt) separately interrupt the two projection renames.

Run `npm ci`, `npm run models`, then `BUILD_REVISION=$(git rev-parse HEAD) bash tests/run-crash-matrix.sh /tmp/new-matrix.jsonl` on Linux with Node 24.21.0. The destination must be new. The runner creates private disposable synthetic SQLite fixtures from successful integration requests. It removes them on exit. Only the result JSONL belongs in the artifact.

The contract inventory is checked against live Express and MCP registration by the mutation contract test. The matrix uses the same 57 HTTP patterns and nine tool names. Each case forks an application server, sends the request over loopback HTTP (including MCP tools/call), signals SIGKILL before inserting the keyed receipt, immediately before commit, or immediately after commit, and opens the same file in a fresh process. Six async operations have two additional reservation commit points and a kill immediately before recording the job result. The 216 rows must identify unique operation and boundary pairs. Missing fixtures, absent injection markers, unexpected signals, unsafe retry responses and mismatched durable receipts fail verification.

A missing receipt allows retry. An unfinished async reservation requires an uncertain result on both attempts. A completed receipt must replay. Each recovery process checks invalid credentials, an unrelated account, simultaneous retries of the saved key, a second session, revocation, business-table snapshots, job references and simulation job identities. A second restart must reproduce the durable state. It uses a fixture-relative clock to retain original expiry intervals. The separate simulation and storage interruption suites cover worker effects and file publication. The matrix does not establish all possible interleavings, every session transition, or independent business correctness for every field. Async job internals, read-only variants and device failure are outside these specific injection points.

## Additional acceptance evidence

- Shopper tests exercise Hindi and mixed-script discovery corrections, dependent recovery, English follow-ups, compound exclusions and price limits. Free-form language, localization of all error messages and independent adversarial coverage remain unqualified.
- Control Room checks observed tool calls, measurement consistency, manifest membership, planning evidence, active baseline, rollback and export. Provider tests use loopback HTTP with synthetic responses for both configured adapters. They check rejection, timeout, rate limiting, malformed output and subsequent recovery with one attempt per request. They cannot establish hosted model quality, latency or billing.
- External qualification still requires reviewed production-derived cases, authorized hosting with durable storage, physical microphone and mobile checks, manual screen-reader evidence and authoritative restaurant sources. Automated browser checks cover the recorded workflows only. No production deployment or merge is part of verification.

The restart test races revision-zero edits, terminates the serving process, resumes the saved Hindi correction twice concurrently, changes the shopper profile and terminates again. The server must retain the completed task and reject recovery under changed restrictions. The MCP contract test also sends malformed arguments to each keyed tool and checks the placement approval description.

The original full-history Gitleaks scan on d3a78b3 reported seven generic-key matches. Two are empty provider settings and a synthetic idempotency label. Their exact historical fingerprints are annotated in the repository exclusion file. The five older matches are four tokenizer file SHA-256 values in the voice model installer and one source file checksum in historical build evidence. They remain visible on a full-history scan.

## Storefront review

Chromium was checked at 320×568, 390×844, 768×1024, 1265×720, 1366×768, 1440×900 and 1920×1080. The initial 320 px screen occupied 334 px. The two-line wordmark now leaves room for the profile button, and the page stays at 320 px both before and after a checkout preview. The confirmation button was fully visible and keyboard focusable at all seven sizes.

| Aspect | Desktop | Narrow screens |
| --- | --- | --- |
| Hierarchy | A single primary question precedes the composer. The illustration occupies the right side. The photo row follows the filters. | The heading wraps above the composer and stays clear of the illustration. At 320 px the filter strip scrolls independently and the first dish continues below the fold. |
| Imagery | All three photo sheets decoded. The first row shows distinct, well-lit crops of paneer, dosa, noodles and dessert. | The lead photo fills the card width. Adjacent crops signal horizontal browsing. All 32 mounted photo elements had backgrounds at each reviewed width. |
| Reduced motion | With reduced motion enabled, no body descendant reported an active animation or a nonzero transition duration at 1265 px. | The same computed-style check passed at 320 and 390 px. |

The browser artifact preserves the synthetic home screens, check names and results. The review concerns these rendered views. Images illustrate dish families and cannot verify restaurant ingredients or the appearance of an individual listing.
