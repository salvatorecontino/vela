# Changelog

## 0.2.9 — 2026-12-21

Documentation only.

- Experiment 004: Mistral Vibe extension in Cursor (T1 5/5, best of the lab;
  T6 5/5), model-menu glitch, and a fairer note on `AGENTS.md` lookups (exact
  parent paths are the convention; `find ..` is the problem).
- README: when to use Mistral's Vibe extension instead of Vela.

## 0.2.8 — 2026-12-20

- An editor that leaves while the last bytes are still being flushed is logged
  as `cancelled by client`, not `200`: the outcome is now logged on the
  response's `finish` (flushed) or `close` (gone first) instead of right after
  `res.end()`. Found, reproduced and fixed by Mistral Vibe CLI with Mistral 5
  Flash in experiment 004; regression test fails on 0.2.7.
- Experiment 004: Mistral Vibe (CLI and desktop app) on the 003 tasks, costs
  from the usage export, and a blind-copy protocol after finding that the lab
  notebook leaked answers into the tests.
- Experiment 003 corrected: the T4 scores and "both models verify before
  acting" are withdrawn (the repo contained a hint); a blind re-run scored 2/5.

## 0.2.7 — 2026-12-20

Documentation only.

- Experiment 003: cache share and cost from the Mistral usage export
  (VS Code runs: 91–96% cached input, about $0.22 at list price).
- README: cost note in the VS Code setup.

## 0.2.6 — 2026-12-20

Four bugs found by Mistral models in experiment 003, each with a regression
test that fails on 0.2.5.

- A slow editor no longer gets a healthy answer cut with a false
  "no data from provider": the idle timer stops while the stream is paused for
  backpressure and restarts on `drain` (found by Nano in T5).
- A provider `end` that races a socket already destroyed is logged as
  `cancelled by client`, not `200` (found by Flash in T5).
- `finish_reason` split across two chunks is still detected, so VS Code
  closing after the answer is not logged as a cancel (found by Flash in T2).
- Mistral parameters from the current API docs now pass through: `min_tokens`,
  `repetition_penalty`, `service_tier`, `top_k`, `top_logprobs`,
  `prompt_logprobs`, `top_prompt_logprobs`, `watermarking`.
- New `createHandler(config, opts)` export (the handler behind `createServer`).
- README: VS Code setup (Agent mode, no tunnel). Experiment 003 results.

## 0.2.5 — 2026-12-20

- VS Code closes the stream as soon as it receives `finish_reason`, before
  Mistral's trailing chunks. Vela logged those complete answers as
  `cancelled by client`; they are now logged as a normal `200` with
  `client closed after finish`.

## 0.2.4 — 2026-12-20

- VS Code (Copilot Chat, Custom Endpoint) works through Vela: the Mistral
  dialect drops `temperature` when `reasoning_effort` is set, because Mistral
  rejects it ("temperature is controlled by reasoning_effort") and VS Code
  always sends one.

## 0.2.3 — 2026-12-20

Fixes for the bugs Mistral models found in Vela during experiment 002.

- Non-object JSON bodies (`null`, arrays, numbers) and non-array `messages`
  get a 400 instead of crashing the process; any unexpected error in a
  request now returns a 500 and leaves the gateway running.
- Upstream timeouts: 504 when the provider sends nothing for
  `VELA_UPSTREAM_TIMEOUT_MS` (default 120 s); streams that go silent for
  `VELA_STREAM_IDLE_TIMEOUT_MS` (default 120 s) are closed with an error event.
- Mid-stream upstream failures are reported to the editor as an SSE error
  event followed by `[DONE]`, instead of a silently truncated response.
- Client disconnects: a `cancelled` flag guards every write; queued upstream
  events are dropped; the request is logged exactly once as `cancelled by
  client`, never as a success. A response `error` listener prevents
  unhandled errors.
- Backpressure: the upstream stream pauses when the editor's socket is full
  and resumes on `drain`.
- Logs count tool calls (`tool_calls=Read×3,Glob`) and tool results.
- New provider option `stripStatusPrefix`: removes agent-style status lines
  ("DONE", "REVIEW: …", "BLOCKED: …") at the start of answers, in streams
  (even split across chunks) and JSON. Enabled for Mistral in the default config.
- Experiment 002 Phase 2 results.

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
