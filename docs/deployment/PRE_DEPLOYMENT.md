# Pre-deployment checklist

This checklist applies to the single-instance Twiggy Genie simulator. The [free public demo](../../evidence/live/b59e173/CHECKLIST.md) uses temporary storage. This checklist covers durable deployment. The application simulates orders, payments and delivery.

## Release and repository

- [ ] Confirm outstanding pull requests are merged and the checkout is clean and synced with `origin/main`.
- [ ] Find the successful verification run for the exact `main` SHA. Record the archive SHA-256, Docker image ID and source revision. Use the package and SBOM for that same SHA. If the push workflow did not publish a package, run the release-enabled workflow from the exact revision before deploying.
- [ ] Verify the README test-token example against the release and review the official evaluation and its limitations. The 40 supplied intents and local MCP verification have their own evidence. Record judge-run results separately if available.
- [ ] If entering the competition, confirm repository eligibility against the official unlock timestamp and complete the required submission and walkthrough.

## Owner decisions

- [ ] Authorize the host or cloud project, deployment access and any permitted spend.
- [ ] Choose the access scope. For public deployment, authorize the domain or subdomain and DNS changes. Keep operator routes and management access private.
- [ ] Name the operator responsible for monitoring, storage, backups and the recovery key. Provide access via the chosen host's secure credential mechanism.

## Host qualification before opening access

- [ ] Check host prerequisites, load the exact image, run the bundled verifier, and start with a persistent volume. Verify `/health` and `/ready`. [Ubuntu operator guide](SELF_HOSTED.md)
- [ ] Verify restart and replacement preserve data. Rehearse encrypted restore into a separate volume with the latest independent erasure journal. Keep the original volume until receipts and erasures are verified.
- [ ] For public deployment, verify TLS, private operator access, rate limits and secure secret handling. Test a fresh incognito browser session, the checkout and receipt, and authenticated MCP from outside the deployment network.
- [ ] Record the verified URL, uptime ownership, monitoring, rollback image and recovery procedure before announcing the deployment.

Physical device and human screen-reader tests, reviewed production data, supplier provenance and a distinct provider comparison require separate qualification before making those claims. [Acceptance ledger](../quality/SPECIFICATION_LEDGER.md)
