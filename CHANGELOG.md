# Changelog

## 0.2.2 — 2026-12-19

- Log rejected requests (401) with the reason (`no token` / `wrong token`).
- Log client cancellations as `cancelled by client` instead of a misleading 502.
- Log tool calls by name (`tool_calls=read_file,grep_search`) on responses, and
  the tool results an editor sends back (`tool_results=…`, debug mode).
- Config ships the low-reasoning variants for Flash, Nano and Large 4.
- Experiment 002: Phase 1 results and findings.

## 0.2.1 — 2026-12-19

- Per-model `params` in `vela.config.json`, merged into the upstream request
  (editor values win). Lets you expose variants such as a low-reasoning Flash.
- `bench` records `finish_reason`, prints output tokens and reasoning size, and
  accepts `--max-tokens=N`.
- Experiment 002: Phase 0 results and findings (Mistral 5 and Large 4 spend
  the whole 800-token budget reasoning).

## 0.2.0 — 2026-12-19

- New `npm run bench`: sends a Cursor-shaped request (developer role, `user`,
  `stream_options`, `max_completion_tokens`, streaming) to every configured
  model and saves a Markdown + JSON report in `docs/experiments/results/`.
  Reports HTTP status, visible text, time to first token, total time, tokens,
  reasoning characters, and whether array content leaked through.
- `npm run smoke` now uses the same request shape and fails when no visible
  text comes back (it used to report "passed" on empty output).
- Experiment 002 template: Cursor capability matrix.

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
