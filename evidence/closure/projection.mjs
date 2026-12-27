// Read a disposable copy of the published PostgreSQL store. Derive the
// expected rows from the *prior* SQLite fixture and the pinned text encoder.
// Neither the publication routine nor its refresh/repair path is imported.
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { description, familyName } from '../../server/retrieval-ontology.ts'
import { encodeTexts } from '../../server/retrieval-model.ts'

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const version = hash(
  JSON.parse(readFileSync('data/discovery/models.json', 'utf8')).filter((x) =>
    x.path.startsWith('text/'),
  ),
)
const source = new DatabaseSync(process.argv[2], { readOnly: true })
const names = source
  .prepare("SELECT DISTINCT json_extract(body,'$.name') AS name FROM dishes")
  .all()
const families = [...new Set(names.map((d) => familyName(d.name)))]
source.close()
assert.equal(families.length, 46)
const pg = new PGlite(process.argv[3], { extensions: { vector } })
try {
  const { rows } = await pg.query(
    'SELECT family, fingerprint, document::text, embedding::text FROM food_terms ORDER BY family',
  )
  assert.equal(rows.length, families.length)
  const indices = (
    await pg.query("SELECT indexname FROM pg_indexes WHERE tablename = 'food_terms'")
  ).rows.map((x) => x.indexname)
  for (const name of ['food_terms_pkey', 'food_words', 'food_neighbors'])
    assert.ok(indices.includes(name))
  for (let i = 0; i < families.length; i += 16) {
    const group = families.slice(i, i + 16)
    const documents = group.map((family) => family + '. ' + description(family))
    const embeddings = await encodeTexts(documents)
    for (const [j, family] of group.entries()) {
      assert.equal(embeddings[j].length, 384)
      assert.ok(embeddings[j].every(Number.isFinite))
      const matches = await pg.query(
        "SELECT 1 FROM food_terms WHERE family=$1 AND fingerprint=$2 AND document=to_tsvector('english',$3) AND embedding=$4::vector",
        [family, hash([version, documents[j]]), documents[j], JSON.stringify(embeddings[j])],
      )
      assert.equal(matches.rows.length, 1, family)
    }
  }
  console.log(JSON.stringify({ families: rows.length, dimensions: 384, digest: hash(rows) }))
} finally {
  await pg.close()
}
