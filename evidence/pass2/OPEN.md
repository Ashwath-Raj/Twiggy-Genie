# Unresolved criteria

The links lead to the exact ledger rows, implementation, test scope and limitations. The [per-row record](crosswalk.json) contains observations including partial tests.

| ID | Acceptance criterion | Status |
| --- | --- | --- |
| [0-003](../../docs/quality/SPECIFICATION_LEDGER.md#L24) | **Product vision:** An AI-native food-commerce platform where users can discover, plan, personalize, and order food through Twiggy Genie or any compatible MCP-capable assistant. | PARTIAL — IMPLEMENTATION GAP |
| [1-014](../../docs/quality/SPECIFICATION_LEDGER.md#L35) | Retrieval, memory, evaluation, simulation, and observability systems that make agent behaviour measurable and inspectable. | IMPLEMENTED — VERIFICATION GAP |
| [5-202](../../docs/quality/SPECIFICATION_LEDGER.md#L198) | Enforce limits on tool calls, retries, execution time, and model spend. | IMPLEMENTED — VERIFICATION GAP |
| [5-250](../../docs/quality/SPECIFICATION_LEDGER.md#L228) | Validate agent outputs and tool contracts. | IMPLEMENTED — VERIFICATION GAP |
| [6-339](../../docs/quality/SPECIFICATION_LEDGER.md#L301) | Safe failure and retry behaviour. | IMPLEMENTED — VERIFICATION GAP |
| [8-427](../../docs/quality/SPECIFICATION_LEDGER.md#L371) | Explicit user instructions override inferred memory. Memory must not store secrets or unnecessary sensitive information. | IMPLEMENTED — VERIFICATION GAP |
| [9-467](../../docs/quality/SPECIFICATION_LEDGER.md#L403) | Loop detection. | IMPLEMENTED — VERIFICATION GAP |
| [9-516](../../docs/quality/SPECIFICATION_LEDGER.md#L442) | Redact secrets and unnecessary personal data. | IMPLEMENTED — VERIFICATION GAP |
| [9-523](../../docs/quality/SPECIFICATION_LEDGER.md#L447) | Detect regressions in success, safety, retrieval, latency, and cost. | IMPLEMENTED — VERIFICATION GAP |
| [9-533](../../docs/quality/SPECIFICATION_LEDGER.md#L455) | Unauthorized transaction count. | IMPLEMENTED — VERIFICATION GAP |
| [9-550](../../docs/quality/SPECIFICATION_LEDGER.md#L470) | Production-derived regression cases, anonymized and reviewed. | EXTERNAL QUALIFICATION REQUIRED |
| [9-557](../../docs/quality/SPECIFICATION_LEDGER.md#L473) | After prompt changes. | IMPLEMENTED — VERIFICATION GAP |
| [9-558](../../docs/quality/SPECIFICATION_LEDGER.md#L474) | After model changes. | IMPLEMENTED — VERIFICATION GAP |
| [9-562](../../docs/quality/SPECIFICATION_LEDGER.md#L478) | Before deployment. | IMPLEMENTED — VERIFICATION GAP |
| [10-582](../../docs/quality/SPECIFICATION_LEDGER.md#L495) | Hidden allergen scenarios. | IMPLEMENTED — VERIFICATION GAP |
| [13-684](../../docs/quality/SPECIFICATION_LEDGER.md#L584) | LLM calls. | IMPLEMENTED — VERIFICATION GAP |
| [14-728](../../docs/quality/SPECIFICATION_LEDGER.md#L620) | Compare model providers on the same dataset. | IMPLEMENTED — VERIFICATION GAP |
| [14-729](../../docs/quality/SPECIFICATION_LEDGER.md#L621) | Compare prompt versions. | IMPLEMENTED — VERIFICATION GAP |
| [16-754](../../docs/quality/SPECIFICATION_LEDGER.md#L648) | Premium food-tech identity. | IMPLEMENTED — VERIFICATION GAP |
| [16-759](../../docs/quality/SPECIFICATION_LEDGER.md#L653) | Consistent loading, empty, error, and success states. | IMPLEMENTED — VERIFICATION GAP |
| [18-806](../../docs/quality/SPECIFICATION_LEDGER.md#L698) | Technology choices may change, but boundaries and contracts should remain explicit. | IMPLEMENTED — VERIFICATION GAP |
| [18-814](../../docs/quality/SPECIFICATION_LEDGER.md#L705) | Model: tool-calling LLM behind a provider abstraction. | IMPLEMENTED — VERIFICATION GAP |
| [18-820](../../docs/quality/SPECIFICATION_LEDGER.md#L711) | Deployment: Docker and managed hosting with persistent database storage. | EXTERNAL QUALIFICATION REQUIRED |
| [19-831](../../docs/quality/SPECIFICATION_LEDGER.md#L724) | Do not claim integrations are supported until tested with the actual client. | IMPLEMENTED — VERIFICATION GAP |
| [19-832](../../docs/quality/SPECIFICATION_LEDGER.md#L725) | Do not claim an evaluation passed unless it was executed and its result recorded. | IMPLEMENTED — VERIFICATION GAP |
| [20-836](../../docs/quality/SPECIFICATION_LEDGER.md#L731) | Twiggy Genie is complete when the required commerce and MCP contract works reliably, Genie uses those same tools, transactions are protected by deterministic backend policies, the user can inspect and confirm orders, the evaluation suite measures real behaviour, and the deployed product can be independently tested. | PARTIAL — IMPLEMENTATION GAP |
| [20-838](../../docs/quality/SPECIFICATION_LEDGER.md#L732) | Advanced modules should be clearly marked as implemented, partial, planned, or not implemented. A smaller coherent system is preferable to a large collection of non-functional feature labels. | IMPLEMENTED — VERIFICATION GAP |
| [C-01](../../docs/quality/SPECIFICATION_LEDGER.md#L738) | Multilingual workflow editing | IMPLEMENTED — VERIFICATION GAP |
| [C-05](../../docs/quality/SPECIFICATION_LEDGER.md#L742) | Replay every HTTP and MCP mutation | IMPLEMENTED — VERIFICATION GAP |
| [C-07](../../docs/quality/SPECIFICATION_LEDGER.md#L744) | Multiple suites per experiment promotion | IMPLEMENTED — VERIFICATION GAP |
| [C-08](../../docs/quality/SPECIFICATION_LEDGER.md#L745) | Physical microphone and mobile device qualification | EXTERNAL QUALIFICATION REQUIRED |
| [C-09](../../docs/quality/SPECIFICATION_LEDGER.md#L746) | Manual screen-reader qualification | EXTERNAL QUALIFICATION REQUIRED |
| [C-10](../../docs/quality/SPECIFICATION_LEDGER.md#L747) | Authoritative restaurant evidence | EXTERNAL QUALIFICATION REQUIRED |
