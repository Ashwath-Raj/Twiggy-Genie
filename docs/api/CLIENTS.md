# Client interoperability

The tested clients are MCP Inspector CLI 2.20.0 and the official TypeScript SDK 1.32.3. The storefront uses JSON and SSE. Genie calls MCP through the SDK. An independent local Gemma client was exercised against the HTTP service. No commercial desktop assistant or remote OAuth flow has been qualified.

Use the [contract](API.md) for bearer authentication, input and result schemas and tool effects. For a disposable instance, the exact evaluation token contract issues a test identity. Send Authorization with Bearer and the token on each call. Never publish it. The Inspector contract test runs tools/list and tools/call on the default and extended registry. Run it with BASE_URL and MCP_INSPECTOR pointing at a disposable server and the CLI executable.

Test coverage includes malformed arguments, unauthorized access, order ownership, cancellation, explicit confirmation, receipt isolation and keyed retry. An uncertain job must be investigated through its saved result. A new key is a new operation. Inspector alone does not prove a third-party assistant handles retries or approval correctly. See [validation](../quality/VALIDATION.md).

## Local stdio client

Start the local HTTP application first. From the source checkout, configure the client command as `node server/mcp-stdio.ts`. Pass a live account token in the child environment as `TWIGGY_SESSION_TOKEN`, never in command arguments or a committed client configuration. The bridge contacts only 127.0.0.1. The optional `TWIGGY_PORT` defaults to 3000. Set `TWIGGY_MCP_EXTENSIONS` to `core` (default), `planning`, `commerce` or `all`.

For keyed writes, reuse `params._meta["twiggy/idempotencyKey"]` across retries of the same request. Use 8–128 ASCII letters, numbers, periods, underscores or hyphens. The bridge forwards the key as the HTTP idempotency header, limits outstanding requests to 16 and aborts upstream requests on cancellation or disconnect. Cancellation does not imply that a write rolled back. Inspect the receipt or saved task before retrying. The server enforces the same ownership, price and consent checks on both transports. See the [transport tests](../../tests/mcp-transport.test.ts).
