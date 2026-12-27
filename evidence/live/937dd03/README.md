# Twiggy Genie · Hosted verification

[Open the app](https://twiggy-genie-b59e173.vercel.app) · [Public repository](https://github.com/Ashwath-Raj/Twiggy-Genie) · [Architecture](https://github.com/Ashwath-Raj/Twiggy-Genie/blob/main/ARCHITECTURE.md) · [Deployment](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/098fb5b)

**Application revision** `937dd03` ran on Render Free with the Vercel storefront. Results below come from the public backend at 2026-12-27T17:56:53.909Z. [Sanitized cases](official.json) · [Live probes](checks.txt) · [CI checks](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/52144527375)

| Measure | Live result |
| --- | --- |
| Completed tasks | 34/40 |
| Constraint violations | 0 |
| Unchecked | 0 |
| Approved checkouts | 5/5 |
| Duplicate placements | 0 |
| Premature placements | 0 |
| Mean MCP calls | 1.55 |
| Mean latency | 1808.53 ms |
| Reported hint cost | 0 USD for metered hints only |

Unmet cases were 5, 6, 15, 20, 29, 34. The score measures the complete application, including deterministic fallback. Free-tier limits and unavailable providers can change which requests use inference. The evaluation does not measure provider invoices or hidden organizer tasks.

## Independent live checks

- GPT-OSS 20B returned a validated search hint with token usage. Cohere retrieval produced hybrid search results. Gemini matched a food photo to Masala Dosa and identified two eligible menu results.
- The voice API synthesized and transcribed a chocolate brownie request. A separate short “Masala dosa please” recording came back as “Manala dosa please”. Review the transcript. No physical microphone was tested.
- All eight core MCP tools passed. A second shopper could neither use the original approval nor read its order. The original shopper placed, tracked and cancelled the order. Order history confirmed cancellation.
- CI separately passed 241 tests and all 21 MCP tools including extensions. The 512 MiB network-isolated run passed 34 of 40 with zero violations.

The demo uses ephemeral storage. No real payment, restaurant dispatch or delivery occurs. Run `node scripts/live-eval.mjs` to repeat the public evaluation using synthetic profiles.
