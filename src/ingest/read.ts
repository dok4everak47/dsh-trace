/**
 * Ingest: compressed event log in, tape out.
 *
 * The log is zstd-compressed JSONL. We never load the whole file into memory —
 * the largest local session decompresses to tens of megabytes and A6 requires a
 * full-corpus run without OOM — so the file is streamed through
 * `createZstdDecompress` and split into lines with `readline`.
 *
 * Decompression uses `node:zlib` (Node >= 23.8). No native dependency, no
 * `zstd` binary at runtime: see AGENTS.md constraint 1.
 */

import { createReadStream, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'

import { createTapeBuilder, sessionFromHeader } from '../model/normalize.ts'
import type { RawEvent, TapeBuilder } from '../model/normalize.ts'
import type { Tape } from '../model/tape.ts'

export type LineResult =
  | { ok: true; line: number; event: RawEvent }
  | { ok: false; line: number; error: string }

/**
 * A session above this is refused rather than streamed: DSH writes a few MiB
 * per session, so a file this large is a corpus file, a tarball, or something
 * else the caller did not mean to pass. See TODO A6.
 */
export const MAX_SESSION_BYTES = 200 * 1024 * 1024

function describeFailure(path: string, error: unknown): Error {
  const failure = error as NodeJS.ErrnoException
  const message = failure.message ?? String(error)
  if (failure.code === 'ENOENT') return new Error(`${path}: no such file`)
  if (failure.code === 'EACCES') return new Error(`${path}: permission denied`)
  if (failure.code === 'EISDIR') return new Error(`${path}: is a directory, not a session log`)
  if (typeof failure.code === 'string' && failure.code.startsWith('ZSTD_error')) {
    return /unexpected end|srcSize/i.test(message) ?
      new Error(`${path}: truncated zstd stream`) :
      new Error(`${path}: not a readable zstd stream (${message})`)
  }
  return new Error(`${path}: ${message}`)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(0)} MiB`
}

/** Refuses a file too large to be one session, before a reader is opened. */
export function assertReasonableSize(path: string, limit: number = MAX_SESSION_BYTES): void {
  let size: number
  try {
    size = statSync(path).size
  } catch (error) {
    throw describeFailure(path, error)
  }
  if (size > limit) {
    throw new Error(`${path}: ${formatBytes(size)} is past the ${formatBytes(limit)} single-session limit`)
  }
}

export async function* readEvents(path: string): AsyncGenerator<LineResult> {
  assertReasonableSize(path)
  const raw = createReadStream(path)
  const stream = path.endsWith('.zstd') ? raw.pipe(createZstdDecompress()) : raw
  const lines = createInterface({ input: stream, crlfDelay: Infinity })

  // A missing file or a cut-off zstd stream arrives as an `error` event, not as
  // a rejection, so the try/catch around readSession never sees it and Node
  // exits with a stack trace. Racing the line iterator against that event turns
  // it into the same `path: reason` error every other failure uses.
  let rejectFatal: (error: Error) => void = () => {}
  const fatal = new Promise<never>((_, reject) => {
    rejectFatal = reject
  })
  fatal.catch(() => {
    // The race below consumes it; this only keeps an early exit quiet.
  })
  const fail = (error: unknown): void => rejectFatal(describeFailure(path, error))
  raw.on('error', fail)
  if (stream !== raw) stream.on('error', fail)

  const lineIterator = lines[Symbol.asyncIterator]()
  let line = 0
  try {
    for (;;) {
      // readline forwards a stream failure to the iterator as well as emitting
      // it, so both sides of the race can reject with the bare stream error.
      let step: IteratorResult<string>
      try {
        step = await Promise.race([lineIterator.next(), fatal])
      } catch (error) {
        const message = (error as Error).message ?? ''
        throw message.startsWith(`${path}:`) ? error : describeFailure(path, error)
      }
      if (step.done === true) return
      line += 1
      const trimmed = step.value.trim()
      if (trimmed.length === 0) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch (error) {
        yield { ok: false, line, error: (error as Error).message }
        continue
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        yield { ok: false, line, error: 'line is not a JSON object' }
        continue
      }
      yield { ok: true, line, event: parsed as RawEvent }
    }
  } finally {
    lines.close()
    raw.destroy()
    if (stream !== raw) stream.destroy()
  }
}

export interface ReadSessionOptions {
  /** Called for every unparseable line; ingest never throws on bad input. */
  onSkip?: (line: number, error: string) => void
}

export async function readSession(path: string, options: ReadSessionOptions = {}): Promise<Tape> {
  let builder: TapeBuilder | undefined
  /** Events that arrived before the header line. Usually none, occasionally one. */
  const preHeader: RawEvent[] = []
  let skipped = 0

  for await (const result of readEvents(path)) {
    if (!result.ok) {
      skipped += 1
      options.onSkip?.(result.line, result.error)
      continue
    }
    if (builder === undefined) {
      const header = sessionFromHeader(result.event)
      if (header === undefined) {
        preHeader.push(result.event)
        continue
      }
      builder = createTapeBuilder(header)
      for (const queued of preHeader) builder.push(queued)
      preHeader.length = 0
      builder.push(result.event)
      continue
    }
    builder.push(result.event)
  }

  if (builder === undefined) {
    throw new Error(`${path}: no session header line found`)
  }
  return builder.finish({ skipped })
}
