# Local ordering release verification

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

**Current local release** · SkyDive approved `ab93275` for SD-01 through SD-04. Earlier release entries below retain their historical measurements. [Independent report](../../../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Artifact checks](SUBMISSION_ARTIFACT_CHECKS.md).

22 December 2026. Implementation commit `aad164a187e42791327805ab55b9cf343c2259f9`. The three SD regression gates passed on this build. Public release and submission remain pending. This report supersedes the previous candidate verdict for the exercised paths.

| Check | Observed result |
|---|---|
| SD-01 | Both “dairy and to peanuts” and “dairy as well as peanuts” retained the exclusions. Browser and packaged tests recorded zero conflicting receipts. The MCP client was denied the conflicting item. The parser also pauses on the tested unknown continuation. |
| SD-02 | Changing an existing chicken order to vegetarian or Jain caused revalidation. Conflicting lines remain visible for removal. The old preview became unusable. No chicken receipt was recorded. |
| SD-03 | Setting the ₹450 and ₹300 ceilings preserved existing quantities and left empty carts empty. The effective cap was ₹300 and there were zero receipts in both cases. |
| Direct HTTP and backend | 39/39 Node tests, including three new regression tests, cart and order reads, stale preview rejection, policy and migration tests. |
| Browser | Five original Chromium workflows, four additional dietary conversations, four viewport/reflow cases, and two budget-only cart states passed. |
| Packaged service | The reloaded Linux AMD64 image passed startup, restart and replacement on persistent storage. Its MCP client exercised eight tools. Eight targeted safety cases had zero forbidden receipts. Two budget scenarios had unchanged lines and no receipts. SQLite integrity returned ok. |
| Official evaluation | 34/40 met, 17 returned food, 5 approved receipts, 6 unmet. Mean local latency 177.47 ms, 1.55 calls per case, zero model tokens/cost. The database reconciliation passed. |

[Backend](../../../evidence/release-aad164a/final.txt) · [Browser](../../../evidence/release-aad164a/new-browser.json) · [Browser budget cases](../../../evidence/release-aad164a/budget.json) · [Docker](../../../evidence/release-aad164a/docker.txt) · [Packaged receipts and policy](../../../evidence/release-aad164a/packaged.json) · [Official evaluation](../../../evidence/release-aad164a/benchmark.txt)

## Packaging

The workspace frontend entry point now loads the rebuilt bundle. The archive uses the previously verified runtime image as a base with the candidate server, freshly built frontend and updated revision label. Docker saved the new image, removed its tag, loaded the archive, verified the same image ID and ran the tests against it. The base runtime dependencies were reused. The archive is supplied alongside the repository. Load and run it using the current README.

- Tag `twiggy-genie:verified`
- Image ID `sha256:56d56e46b4f2586bc027c41c6587614a883068b35e21eb618d7de6ced67b46d1`
- [Archive checksum](../../../evidence/release-aad164a/twiggy-genie-rc-aad164a-amd64.tar.sha256)

## Remaining checklist gates

The release checklist remains authoritative. Local HTTP, browser and MCP verification covers the recorded synthetic scenarios. Other free-form utterances, hosted inference, real microphone input, other browser engines and public-network operation remain unverified. Broader ranking evaluation, learned-memory deletion and advanced features remain incomplete. The public repository and hosted CI are on earlier builds. Public deployment and external client checks over HTTPS are deferred by the owner. The five-date commit-history criterion, final submission and entrant-operated walkthrough remain outstanding.

## Participant walkthrough preparation

Allow 3 minutes for the dataset and architecture, 4 for the three SD cases, 4 for a positive ordering flow with confirmation, 3 for the MCP client and 3 for evaluation and limitations. Show the actual cart, displayed total and receipt. Use the linked Docker evidence to explain restart and ownership. Use one of the six unmet intents to explain how catalogue availability affects the score. The participant still needs a camera/microphone rehearsal and their own explanation.
