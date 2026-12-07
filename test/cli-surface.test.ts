/**
 * What the CLI promises at its edges: a version you can ask for, and honesty
 * about a schema the build has no fixture for.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readSession } from '../src/ingest/read.ts'
import { KNOWN_SCHEMA_VERSIONS, isKnownSchemaVersion } from '../src/model/normalize.ts'

const header = (version: number): string =>
  JSON.stringify({ type: 'session', version, id: `schema-v${version}`, createdAt: 1_700_000_000_000, cwd: '/tmp/x' })

test('an unknown schema version parses but is not claimed as verified', async () => {
  assert.deepEqual([...KNOWN_SCHEMA_VERSIONS], [0, 3, 4])
  assert.equal(isKnownSchemaVersion(4), true)
  assert.equal(isKnownSchemaVersion(5), false)

  const dir = await mkdtemp(join(tmpdir(), 'dsh-trace-schema-'))
  const path = join(dir, 'v5.jsonl')
  await writeFile(path, `${header(5)}\n`)
  const tape = await readSession(path)
  assert.equal(tape.session.schemaVersion, 5)
  assert.equal(tape.turns.length, 0)
})

test('report says on stderr when the schema is unknown, and still prints a report', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-trace-warn-'))
  const path = join(dir, 'v9.jsonl')
  await writeFile(path, `${header(9)}\n`)
  const run = spawnSync(process.execPath, ['src/cli/main.ts', 'report', path], { encoding: 'utf8' })
  assert.equal(run.status, 0)
  assert.match(run.stderr, /schema v9 is unknown/)
  assert.match(run.stdout, /schema=v9/)
})

test('--version prints the version npm will serve', () => {
  const run = spawnSync(process.execPath, ['src/cli/main.ts', '--version'], { encoding: 'utf8' })
  assert.equal(run.status, 0)
  assert.match(run.stdout, /^dsh-trace \d+\.\d+\.\d+/)
})
