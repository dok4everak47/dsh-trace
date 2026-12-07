# Changelog

## 0.1.1 — pending publish

Bad input stops being a stack trace. Everything below is covered by
`test/boundaries.test.ts` (41 → 47 tests).

- **A path that does not exist, or a log cut off mid-stream, now fails as
  `path: reason` with exit code 1.** Before this, the stream's `error` event was
  unhandled: `dsh-trace report nope.zstd` printed `Unhandled 'error' event` and a
  Node stack trace. Truncated zstd logs now say so in words instead of leaking
  `ZSTD_error_prefix_unknown`.
- **A session whose schema version has no fixture is announced, not trusted.**
  A `v5` header still parses, but the CLI writes a warning on stderr and `scan`
  counts those sessions (`totals.unknownSchema`) and adds a finding. A log the
  tool does not understand no longer reads as a confident `0` tokens.
- **One file above 200 MiB is refused before a reader is opened** (TODO A6).
  DSH writes a few MiB per session; anything larger was passed by mistake.
- `--version` prints the version `package.json` will publish.
- CI: typecheck, test and build on every push, plus a smoke run of `dist/`.

## 0.1.0 — 2026-11-11

- `ingest` / `report` / `diff` / `html` / `scan` / `compare` for DSH session logs.
- v0 and v4 schemas, streaming zstd decode through `node:zlib`, zero runtime
  dependencies, no native modules.
- Token attribution per turn and per tool; cost concentration across a corpus.
