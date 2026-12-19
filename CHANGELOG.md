# Changelog

## 0.1.1 — 2026-12-19

- Flatten Mistral "content parts" responses (thinking + text arrays) into a plain
  string `content`, moving thinking into `reasoning_content`. Works for streaming
  (SSE, chunk-boundary safe) and JSON responses.
- `VELA_DEBUG=1` now also logs the first upstream content chunk.
- Log unsupported routes.
- Default config updated to the models available on a real account.

## 0.1.0 — 2026-12-19

- First version: token auth, per-model routing (exact id, `provider/model`,
  prefix routes), Mistral request sanitizer, streaming passthrough, usage logs,
  `init` / `doctor` / `smoke` CLI, 11 tests with mock upstreams.
