import test from 'node:test'
import assert from 'node:assert/strict'

test('C9 · upgrade carries active legacy limits forward and revokes old unbound approvals', async () => {
  process.env.DB_PATH = ':memory:'
  process.env.QUIET = '1'
  const { db, run, one } = await import('../server/db.ts')
  try {
    const saved = {
      diet: 'veg',
      allergens: ['dairy'],
      budget: 500,
      city: 'Delhi',
      addresses: [],
      dislikes: [],
      memory: false,
      name: 'Test',
    }
    run('INSERT INTO users(id,profile,created) VALUES(?,?,?)', 1, JSON.stringify(saved), Date.now())
    const state = {
      filters: { diet: 'jain', max_price: 300, exclude_allergens: ['peanut'] },
      choices: [],
      turns: [],
      approval: { id: 'legacy', renew: false },
    }
    run('INSERT INTO dialogue VALUES(?,?)', 1, JSON.stringify(state))
    run(
      'INSERT INTO confirmations VALUES(?,?,?,?,?,?)',
      'legacy',
      1,
      0,
      'old',
      Date.now() + 50000,
      0,
    )
    const { effective } = await import('../server/policy.ts')
    const p = effective(1)
    assert.equal(p.diet, 'jain')
    assert.deepEqual(p.allergens, ['dairy', 'peanut'])
    assert.equal(p.budget, 300)
    assert.equal(one('SELECT * FROM confirmations'), undefined)
    assert.equal(one<{ n: number }>('SELECT version n FROM users WHERE id=1')?.n, 1)
    assert.equal(
      one<{ v: string }>('SELECT state v FROM dialogue WHERE uid=1')?.v.includes('legacy'),
      false,
    )
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
})
