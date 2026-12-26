# Client interoperability

The tested clients are MCP Inspector CLI 2.20.0 and the official TypeScript SDK 1.32.3. The storefront uses JSON and SSE. Genie calls MCP through the SDK. No named desktop assistant, remote OAuth flow or other transport has a compatibility claim here.

Use the [contract](API.md) for bearer authentication, input and result schemas and tool effects. For a disposable instance, the exact evaluation token contract issues a test identity. Send Authorization with Bearer and the token on each call. Never publish it. The Inspector contract test runs tools/list and tools/call on the default and extended registry. Run it with BASE_URL and MCP_INSPECTOR pointing at a disposable server and the CLI executable.

Test coverage includes malformed arguments, unauthorized access, order ownership, cancellation, explicit confirmation, receipt isolation and keyed retry. An uncertain job must be investigated through its saved result. A new key is a new operation. Inspector alone does not prove a third-party assistant handles retries or approval correctly. See [validation](../quality/VALIDATION.md).
