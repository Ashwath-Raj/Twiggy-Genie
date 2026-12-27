/**
 * Stateless local MCP bridge for desktop clients. HTTP remains authoritative
 * for authentication, limits, policy, idempotency, consent and transactions.
 * Never place the session token on the command line or log application data.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  isJSONRPCRequest,
  isJSONRPCNotification,
  isJSONRPCResultResponse,
  isJSONRPCErrorResponse,
  JSONRPCMessageSchema,
  type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js'

const token = process.env.TWIGGY_SESSION_TOKEN
delete process.env.TWIGGY_SESSION_TOKEN
const port = process.env.TWIGGY_PORT ?? '3000'
const extensions = process.env.TWIGGY_MCP_EXTENSIONS ?? 'core'
if (
  !token ||
  !/^[\w-]{43}$/.test(token) ||
  !/^[1-9]\d{0,4}$/.test(port) ||
  Number(port) > 65535 ||
  !['core', 'all', 'commerce', 'planning'].includes(extensions)
) {
  console.error('A valid Twiggy session, local port and supported tool inventory are required.')
  process.exit(2)
}
const url =
  'http://127.0.0.1:' + port + '/mcp' + (extensions === 'core' ? '' : '?extensions=' + extensions)
const io = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 256 * 1024 })
const pending = new Map<string | number, AbortController>()
const stop = () => {
  for (const request of pending.values()) request.abort()
  pending.clear()
}
io.onclose = stop
process.stdin.once('end', stop)
const failure = (id: string | number, message: string, code = -32000) =>
  io.send({ jsonrpc: '2.0', id, error: { code, message } })
async function forward(message: JSONRPCMessage) {
  if (isJSONRPCNotification(message)) {
    if (message.method === 'notifications/cancelled') {
      const id = message.params?.requestId
      if (typeof id === 'number' || typeof id === 'string') pending.get(id)?.abort()
    }
    // The upstream is a fresh, stateless HTTP transport for each message.
    // Client progress and initialization notifications create no upstream state.
    return
  }
  if (!isJSONRPCRequest(message)) return
  const { id } = message
  if (pending.has(id)) return failure(id, 'A request with this ID is still pending.', -32600)
  if (pending.size >= 16) return failure(id, 'Too many local requests.')
  const key = message.params?._meta?.['twiggy/idempotencyKey']
  if (key !== undefined && (typeof key !== 'string' || !/^[a-zA-Z0-9._-]{8,128}$/.test(key))) {
    return failure(id, 'Invalid idempotency key.', -32602)
  }
  const controller = new AbortController()
  pending.set(id, controller)
  try {
    const result = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer ' + token,
        ...(typeof key === 'string' ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(message),
    })
    if (!result.ok) {
      await result.body?.cancel()
      return await failure(
        id,
        result.status === 401 || result.status === 403
          ? 'Session unavailable. Sign in again.'
          : 'The local service declined this request.',
      )
    }
    const reply = JSONRPCMessageSchema.parse(await result.json())
    if ((!isJSONRPCResultResponse(reply) && !isJSONRPCErrorResponse(reply)) || reply.id !== id)
      throw Error('Unexpected response')
    if (!controller.signal.aborted) await io.send(reply)
  } catch {
    if (!controller.signal.aborted)
      await failure(id, 'No verified response. Check current state before retrying a write.')
  } finally {
    pending.delete(id)
  }
}
io.onmessage = (message) => {
  void forward(message).catch(stop)
}
io.onerror = () => console.error('Malformed local MCP input or closed stream.')
await io.start()
