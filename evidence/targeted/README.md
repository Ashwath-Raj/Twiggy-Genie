# Targeted acceptance checks

[Source, package, independent review and exact evidence for 10b2a1f](10b2a1f/REPORT.md) record the completed regression checks and the release verifier repair. The [Ubuntu guide](../../docs/deployment/SELF_HOSTED.md) explains verification, installation, private access and recovery from the released package. Use the run and archive associated with the exact release SHA.

The [opening review](opening.md) used e19066f, whose last application change was f5ae47e. The [ledger](../../docs/quality/SPECIFICATION_LEDGER.md) remains conservative. The [prior report](../closure/README.md) and its observed counts describe earlier commits.

## Reproduction

Run npm run build and npm test from the candidate source. Set BUILD_REVISION to the complete tested Git revision. Run node tests/recheck.mjs for two isolated offline drift evaluations. Run node tests/interruptions.mjs to exercise cancellation. Use tests/acceptance.test.ts for the owner-only discovery candidate to Twin connection, failed linking from another owner, mixed language reads, loop detection, cancelled experiments, redaction and release checks. The Twin uses a separate synthetic profile and records its initiating workflow and selected dish. It never copies a live approval or cart.

For domain-side crash checks, use a private temporary MATRIX_TMP directory with disposable accounts. Follow the fixture capture command in tests/run-crash-matrix.sh before its cleanup. Run python3 evidence/closure/first.py and python3 evidence/closure/effects.py against that directory. Preserve only redacted JSON lines. The latter applies values.py to committed crash, race, retry and restart observations. It checks the original receipt against reordered lines, plan slot and provenance against prepared lines, reminder cadence and the staged group discard transition. Pending Twin jobs and uncertain reservations have separate expectations. Selected checks still do not certify all downstream effects.

The packaged workflow inspects the Docker ID and rejects an image mismatch before normal smoke tests. Follow the [release instructions](../../docs/operations/RELEASE.md). Deployment qualification does not grant public hosting approval.
