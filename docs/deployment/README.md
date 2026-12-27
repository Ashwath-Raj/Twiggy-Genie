# Single-instance deployment

Use the [Ubuntu self-hosted guide](SELF_HOSTED.md) for clean installation, private access, separate-volume recovery and rollback. The [release runbook](../operations/RELEASE.md) describes package provenance and backup limits. The [free public demo](../../evidence/live/b59e173/CHECKLIST.md) runs on Vercel and Render with temporary storage. Compose exposes loopback only.

## Candidate gate

1. Use a clean checkout and the pinned Dockerfile. Build with the full Git revision. Keep provider credentials out of build arguments and logs.
2. Run the Verify ordering workflow. It starts the candidate as `twiggy-ci`, runs the official benchmark on isolated storage and exports the reconciled report. [Packaging](../../scripts/ci/release.sh) requires matching checkout and image identities. [Preflight](../../scripts/ci/preflight.mjs) checks the results against the running configuration before export. Inspect verification/preflight.json and the release smoke log. An unqualified revisioned image refuses normal startup. Source Compose works only with the default local development revision.
3. Verify the package checksum, revision and image ID. Use the bundled Compose manifest with a persistent writable /data volume and a single writer. Check /health, register a disposable account, test authenticated MCP discovery and verify receipt persistence across restart. Restrict operator credentials separately from shopper access.
4. Preserve a verified encrypted backup off-volume before upgrades. Rehearse restore on disposable storage. For rollback, stop writes, save the failed state, place the latest independent erasure journal in a separate volume and restore the compatible backup there, start the previous verified image and check health and stored receipts before routing traffic. Never remove the original volume during recovery.

## Operating boundary

Use TLS termination and a private upstream for any authorized hosted target. Restrict secrets at runtime, limit request sizes, monitor health and disk capacity, and retain redacted logs. Do not expose test databases, debug traces or management tokens. A local smoke test cannot establish DNS, TLS, host isolation, managed storage durability or public uptime. See [current qualification](../quality/STATUS.md).

## Process checks

Production startup validates DB_PATH, port, evidence flags, hint mode and HTTPS provider endpoints before loading the database. Use an ordinary persistent file path. A secret manager must supply provider credentials at runtime. HTTPS syntax checks do not restrict network destinations. Enforce egress restrictions at the host. The offline runtime requires local loopback for Genie to call MCP.

GET /health returns the dataset identifier. GET /ready checks for dataset metadata and a nonempty dishes table, returning 503 on failure. The container health check and release smoke tests wait for /ready. Vector refresh can continue after readiness. Neither endpoint validates remote services. Stop with SIGTERM. The server closes connections and index handles, so interrupted writes require their original recovery key.
