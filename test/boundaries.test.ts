/**
 * Boundaries: the inputs a corpus scan meets on a bad day.
 *
 * Every case here is a failure a user hit or nearly hit — a typo'd path, a
 * half-copied log — so each one asserts the shape of the failure, not just that
 * it failed.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { zstdCompressSync } from 'node:zlib'

import { MAX_SESSION_BYTES, assertReasonableSize, readSession } from '../src/ingest/read.ts'

const header = JSON.stringify({
  type: 'session',
  version: 4,
  id: 'boundary-fixture',
  createdAt: 1_700_000_000_000,
  cwd: '/tmp/x',
})

async function write(name: string, bytes: Buffer | string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-trace-edge-'))
  const path = join(dir, name)
  await writeFile(path, bytes)
  return path
}

test('a path that does not exist fails as "path: no such file"', async () => {
  const path = join(tmpdir(), 'dsh-trace-does-not-exist.jsonl.zstd')
  await assert.rejects(readSession(path), (error: Error) => {
    assert.match(error.message, /no such file/)
    assert.ok(error.message.startsWith(`${path}:`), `names the path: ${error.message}`)
    return true
  })
})

test('a truncated zstd stream fails with a readable reason, not a raw zstd error', async () => {
  const whole = zstdCompressSync(Buffer.from(`${header}\n`, 'utf8'))
  const path = await write('cut.jsonl.zstd', whole.subarray(0, whole.length - 6))
  await assert.rejects(readSession(path), (error: Error) => {
    assert.ok(error.message.startsWith(`${path}:`), `names the path: ${error.message}`)
    assert.match(error.message, /zstd/)
    return true
  })
})

test('a session above the size limit is refused before a reader is opened', async () => {
  const path = await write('big.jsonl.zstd', Buffer.alloc(4096))
  assert.throws(() => assertReasonableSize(path, 1024), /4 KiB is past the 1 KiB single-session limit/)
  assert.doesNotThrow(() => assertReasonableSize(path, 4096))
  assert.equal(MAX_SESSION_BYTES, 200 * 1024 * 1024)
})

test('the CLI reports a missing file on stderr and exits non-zero, without a stack trace', () => {
  const path = join(tmpdir(), 'dsh-trace-nope.jsonl.zstd')
  const run = spawnSync(process.execPath, ['src/cli/main.ts', 'report', path], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /no such file/)
  assert.doesNotMatch(run.stderr, /Unhandled 'error' event|at .*\.ts:\d+/)
})
