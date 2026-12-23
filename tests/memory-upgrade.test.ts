import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

test('upgrading an existing SQLite file and reopening after erasure preserves receipt history without relearning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-memory-'))
  const env = { ...process.env, DB_PATH: join(dir, 'existing.sqlite'), QUIET: '1' }
  function node(code: string) {
    return JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', code], {
        env,
        encoding: 'utf8',
      }),
    )
  }
  try {
    node(`import {run} from './server/db.ts';
        const p={memory:true,name:'Example',city:'Bengaluru',allergens:[],diet:'veg',budget:600,addresses:[],dislikes:[]};
        const c={items:[{name:'Example rice',restaurant:'Example kitchen',cuisine:'Example cuisine',spice_level:2,quantity:1}],total:100};
        for(const uid of [1,2]){
          run('INSERT INTO users(id,profile,created) VALUES(?,?,?)',uid,JSON.stringify({...p,memory:uid===1}),Date.now());
          run("INSERT INTO orders VALUES(?,?,?,'DELIVERED',?,?)",'old-'+uid,uid,JSON.stringify(c),Date.now(),'legacy-'+uid)
        }
        console.log('true')`)
    const before = node(
      `import {memory,clearMemory} from './server/memory.ts';const m=memory(1);console.log(JSON.stringify([m.facts.map(f=>f.orderIds),memory(2).facts]));clearMemory(1)`,
    )
    assert.ok(before[0].length > 0)
    assert.ok(before[0].every((ids: string[]) => ids.includes('old-1')))
    assert.deepEqual(before[1], [])
    const after = node(
      `import {one} from './server/db.ts';import {memory} from './server/memory.ts';console.log(JSON.stringify([memory(1).facts,one('SELECT COUNT(*) n FROM orders').n]))`,
    )
    assert.deepEqual(after, [[], 2])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
