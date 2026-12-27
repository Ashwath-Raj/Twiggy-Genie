// Bound the decoded response before any provider SDK or JSON parser retains
// the entire document. A chunked or compressed body may have no useful length.
export async function boundedFetch(
  input: string | URL | Request,
  options: RequestInit | undefined,
  limit: number,
) {
  const response = await fetch(input, { ...options, redirect: 'error' })
  if (!response.body) return response
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > limit)
      throw Error('Provider response exceeded byte limit')
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw Error('Provider response exceeded byte limit')
      chunks.push(value)
    }
  } catch (e) {
    await reader.cancel().catch(() => {})
    throw e
  }
  const headers = new Headers(response.headers)
  headers.delete('content-encoding')
  headers.delete('transfer-encoding')
  headers.set('content-length', String(size))
  return new Response(Buffer.concat(chunks), {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
