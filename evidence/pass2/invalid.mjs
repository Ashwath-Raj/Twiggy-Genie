import { readFileSync, existsSync } from 'node:fs'
// Isolated test process only. Feed malformed successful outputs to the real SDK validator.
// No business handler is called by this second server. Use the same disposable DB as tools.py.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import assert from 'node:assert/strict'
assert.ok(
  process.env.DB_PATH && process.env.HOST === '127.0.0.1' && process.env.FAULT_TEST === 'yes',
)
const register = McpServer.prototype.registerTool
McpServer.prototype.registerTool = function (name, descriptor) {
  return register.call(this, name, descriptor, async () => {
    const file = process.env.FAULT_FIXTURE
    const value =
      file && existsSync(file)
        ? JSON.parse(readFileSync(file, 'utf8'))
        : { invalidTestResult: true }
    return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] }
  })
}
const { makeApp } = await import('../../server/app.ts')
makeApp().listen(Number(process.env.PORT), '127.0.0.1')
