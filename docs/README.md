# Twiggy Genie Documentation Index

This directory is the canonical home for Twiggy Genie's product specification, architecture, API/MCP contracts, module guides, operational runbooks, quality status, and archived historical engineering records.

## Where to Start
- [Development](development/README.md) · [Module boundaries](architecture/BOUNDARIES.md) · [Client compatibility](api/CLIENTS.md) · [Deployment](deployment/README.md)

- **New to the project?** Start with the root [README.md](../README.md) for the executive summary, feature overview, architecture diagram, and quick start.
- **Checking what is complete vs. open?** Read [Current Product Status](quality/STATUS.md) and the row-by-row [Specification Ledger](quality/SPECIFICATION_LEDGER.md).
- **Building or integrating via HTTP/MCP?** Read [Architecture](architecture/ARCHITECTURE.md) and [Commerce & MCP Contracts](api/API.md).
- **Deploying, testing, or backing up locally?** Follow [Local Verification, Release & Backup](operations/RELEASE.md) and the [Engineering Handoff](quality/ENGINEERING_HANDOFF.md).
- **Contributing or using coding agents?** Review [AGENTS.md](../AGENTS.md) at the repository root.

---

## Canonical Documentation

There is one authoritative document per subject. Always prefer these canonical files over historical archive snapshots.

### Product (`docs/product/`)
| Document | Purpose |
| --- | --- |
| [FEATURES.md](product/FEATURES.md) | Authoritative 20-section product feature specification (validated by `scripts/check_specification.py`). |
| [PROBLEM_STATEMENT.md](product/PROBLEM_STATEMENT.md) | Original problem statement and three-part platform definition. |
| [COMPLETION_CHECKLIST_RULES.md](product/COMPLETION_CHECKLIST_RULES.md) | Status vocabulary and submission/completion gating rules. |

### Architecture (`docs/architecture/`)
| Document | Purpose |
| --- | --- |
| [ARCHITECTURE.md](architecture/ARCHITECTURE.md) | Runtime topology, SQLite & PGlite/pgvector storage, trust boundaries, retrieval/policy pipeline, and checkout state machine. |

### API & MCP (`docs/api/`)
| Document | Purpose |
| --- | --- |
| [API.md](api/API.md) | Complete REST API and Streamable HTTP MCP tool/resource contracts, idempotency rules, approval protocol, and operator endpoints. |

### Modules (`docs/modules/`)
| Document | Purpose |
| --- | --- |
| [COMMERCE.md](modules/COMMERCE.md) | Delivery estimates, opening hours, retry-safe cart edits, receipts/reorders, and MCP profiles (`/mcp?extensions=...`). |
| [FOOD_KNOWLEDGE.md](modules/FOOD_KNOWLEDGE.md) | Recipe, ingredient, nutrition, and cross-contact evidence model, dual-operator review, and strict-mode boundaries. |
| [PLANNING.md](modules/PLANNING.md) | Meal plans, recurring scheduled drafts, durable reminder inbox, shared group carts, and spending analytics. |
| [RECOMMENDATIONS.md](modules/RECOMMENDATIONS.md) | Context-aware meal recommendations, hybrid retrieval projection, food graph, and OCR/photo search verification. |
| [CONTROL_ROOM.md](modules/CONTROL_ROOM.md) | Operator workflow traces, policy decision log, retrieval explorer, paired experiments, and model/prompt registry. |

### Operations (`docs/operations/`)
| Document | Purpose |
| --- | --- |
| [RELEASE.md](operations/RELEASE.md) | Clean checkout verification, Docker build/Compose setup, downloadable release packaging, security scans, encrypted backup/restore, and manual device qualification. |

### Quality & Governance (`docs/quality/`)
| Document | Purpose |
| --- | --- |
| [STATUS.md](quality/STATUS.md) | **Canonical current product status**, 20-section reconciliation counts, open acceptance work, and verification commands. |
| [SPECIFICATION_LEDGER.md](quality/SPECIFICATION_LEDGER.md) | Requirement-by-requirement acceptance ledger checked by `python3 scripts/check_specification.py`. |
| [EVALUATION.md](quality/EVALUATION.md) | Official 40-case benchmark methodology, independent SQLite receipt checker, unmet cases, and metric reconciliation. |
| [ENGINEERING_HANDOFF.md](quality/ENGINEERING_HANDOFF.md) | Codebase navigation table, recent implementation milestones, and isolated reproduction commands. |
| [DOCUMENTATION_MAP.md](quality/DOCUMENTATION_MAP.md) | Full inventory mapping every canonical, co-located, and archived Markdown file. |
| [AI_USAGE.md](quality/AI_USAGE.md) | Transparent log of AI-assisted development, verification, and corrections. |

---

## Co-Located Data, Fixture & Evidence Documentation

These documents remain co-located with the datasets, test fixtures, and immutable evidence artifacts they describe:

- **Dataset provenance:** [data/twiggy_genie_v1/README.md](../data/twiggy_genie_v1/README.md)
- **Feature showcase videos:** [evidence/feature-showcase/README.md](../evidence/feature-showcase/README.md)
- **Discovery & recommendation fixture labels:** [tests/fixtures/discovery/README.md](../tests/fixtures/discovery/README.md) · [tests/fixtures/recommendations/LABELS.md](../tests/fixtures/recommendations/LABELS.md) · [tests/fixtures/recommendations/EXTENDED_LABELS.md](../tests/fixtures/recommendations/EXTENDED_LABELS.md)
- **Independent SkyDive review records:**
  - [evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md](../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md)
  - [evidence/astra-local/INDEPENDENT_REVIEW.md](../evidence/astra-local/INDEPENDENT_REVIEW.md)
  - [evidence/food-knowledge/INDEPENDENT_REVIEW.md](../evidence/food-knowledge/INDEPENDENT_REVIEW.md) · [evidence/food-knowledge/README.md](../evidence/food-knowledge/README.md)
  - [evidence/final-execution/SKYDIVE-5b454c9.md](../evidence/final-execution/SKYDIVE-5b454c9.md)
  - [evidence/release-checkpoint/SKYDIVE-8b9e595.md](../evidence/release-checkpoint/SKYDIVE-8b9e595.md) · [evidence/release-checkpoint/SKYDIVE-f85cd49.md](../evidence/release-checkpoint/SKYDIVE-f85cd49.md)

---

## Historical Archive

> **Archive policy:** Documents under `docs/archive/` are preserved verbatim (with updated relative links) as historical engineering evidence. Their dates, commit SHAs, metrics, failed checks, and reviewer decisions belong strictly to the revisions named inside them. Never cite an archived review as approval of a later `main` commit.

### Audits (`docs/archive/audits/`)
- [ASTRA_COMPLETION_REPORT.md](archive/audits/ASTRA_COMPLETION_REPORT.md)
- [BENCH_AUDIT.md](archive/audits/BENCH_AUDIT.md)
- [FEATURE_COVERAGE.md](archive/audits/FEATURE_COVERAGE.md)
- [FINAL_EXECUTION_VERIFICATION.md](archive/audits/FINAL_EXECUTION_VERIFICATION.md)
- [IMPLEMENTATION_LEDGER.md](archive/audits/IMPLEMENTATION_LEDGER.md)
- [SPECIFICATION_CLOSURE.md](archive/audits/SPECIFICATION_CLOSURE.md)

### Historical Status (`docs/archive/historical-status/`)
- [LOCAL_PRODUCT.md](archive/historical-status/LOCAL_PRODUCT.md)
- [LOCAL_PRODUCT_MATRIX.md](archive/historical-status/LOCAL_PRODUCT_MATRIX.md)
- [PRODUCT_VERIFICATION.md](archive/historical-status/PRODUCT_VERIFICATION.md)

### Remediation (`docs/archive/remediation/`)
- [CHANGELOG_REMEDIATION.md](archive/remediation/CHANGELOG_REMEDIATION.md)
- [REMEDIATION_REPORT.md](archive/remediation/REMEDIATION_REPORT.md)
- [SAFETY_REGRESSION_REPORT.md](archive/remediation/SAFETY_REGRESSION_REPORT.md)
- [SECURITY_REMEDIATION.md](archive/remediation/SECURITY_REMEDIATION.md)
- [SPRINT_REMEDIATION.md](archive/remediation/SPRINT_REMEDIATION.md)

### Release Checkpoints (`docs/archive/release-checkpoints/`)
- [FINAL_RELEASE_GATES.md](archive/release-checkpoints/FINAL_RELEASE_GATES.md)
- [RELEASE_CANDIDATE_REPORT.md](archive/release-checkpoints/RELEASE_CANDIDATE_REPORT.md)
- [SAFETY_RELEASE.md](archive/release-checkpoints/SAFETY_RELEASE.md)
- [SUBMISSION_ARTIFACT_CHECKS.md](archive/release-checkpoints/SUBMISSION_ARTIFACT_CHECKS.md)
