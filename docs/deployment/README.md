# Single-instance deployment

Use the [release runbook](../operations/RELEASE.md) for exact build, image loading, backup and restore commands. Public hosting is deferred. Compose exposes loopback only.

## Candidate gate

1. Use a clean checkout and the pinned Dockerfile. Build with the full Git revision. Keep provider credentials out of build arguments and logs.
2. Run the Verify ordering workflow. It starts the candidate as `twiggy-ci`, runs the official benchmark on isolated storage and exports the reconciled report. [Packaging](../../scripts/ci/release.sh) requires matching checkout and image identities. [Preflight](../../scripts/ci/preflight.mjs) checks the results against the running configuration before export. Inspect verification/preflight.json and the release smoke log. A raw Docker build alone skips this gate.
3. Verify the package checksum, revision and image ID. Use the bundled Compose manifest with a persistent writable /data volume and a single writer. Check /health, register a disposable account, test authenticated MCP discovery and verify receipt persistence across restart. Restrict operator credentials separately from shopper access.
4. Preserve a verified encrypted backup off-volume before upgrades. Rehearse restore on disposable storage. For rollback, stop writes, save the failed state, restore the compatible backup into a separate volume, start the previous verified image and check health and stored receipts before routing traffic. Never remove the original volume during recovery.

## Operating boundary

Use TLS termination and a private upstream for any authorized hosted target. Restrict secrets at runtime, limit request sizes, monitor health and disk capacity, and retain redacted logs. Do not expose test databases, debug traces or management tokens. A local smoke test cannot establish DNS, TLS, host isolation, managed storage durability or public uptime. See [current qualification](../quality/STATUS.md).
