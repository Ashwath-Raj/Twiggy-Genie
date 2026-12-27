// Keep this module synchronous and independent of database imports. A stale
// package must not open or reseed a persistent user database before its build,
// image, scan, compiled client and installed models have been checked.
import { existsSync, readFileSync } from 'node:fs'
import type { preflight } from '../../bench/qualification.ts'
import { contentIdentity, verifyImage, type releaseContract } from './release-contract.ts'

type RecordOnDisk = ReturnType<typeof preflight> &
  Parameters<typeof verifyImage>[0] & {
    contract: ReturnType<typeof releaseContract>
  }
function verifyBeforeOpen() {
  const evaluating = process.env.NODE_ENV === 'test' && process.argv[2] === '--local-evaluation'
  if (process.env.NODE_ENV !== 'production') {
    if (existsSync('/app/source-revision') && !evaluating)
      throw Error('Release production configuration required')
    return null
  }
  const record: RecordOnDisk = JSON.parse(readFileSync('/app/preflight.json', 'utf8'))
  verifyImage(record, readFileSync('/app/build-instance', 'utf8'), process.env.TWIGGY_RELEASE_IMAGE)
  const source = readFileSync('/app/source-revision', 'utf8')
  if (source !== process.env.BUILD_REVISION) throw Error('Release source revision required')
  if (record.revision !== source || record.eligible !== true)
    throw Error('Release evaluation required for this revision and configuration')
  const content = contentIdentity()
  if (record.contract?.content !== content) throw Error('Release content qualification required')
  return { record, content }
}
export const qualification = verifyBeforeOpen()
