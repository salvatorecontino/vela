# Experiment 003: VS Code vs Cursor through Vela

- **Date:** 2026-12-20 →
- **Vela:** 0.2.4 (0.2.5 from T2 on); fixes shipped in 0.2.6
- **Editors:** VS Code 1.151.1 + GitHub Copilot Chat (built-in), Custom
  Endpoint provider, no Copilot plan; Cursor (Ask mode) for comparison
- **Repo used for context:** `vela` itself, opened in a WSL window
- **Models:** `mistral-5-0-flash-low`, `mistral-5-0-nano-low`
- **Question:** is a VS Code extension worth building, or does VS Code already
  do what Cursor cannot (Agent mode with a custom key)?
- **Status:** Part B complete (Flash low T1–T6, Nano low T4–T5); Part A not run.
  **Corrected in experiment 004:** the T4 scores and Finding 4 were helped by
  the notebook itself (see the correction below).

## Setup (VS Code)

1. Command Palette → **Chat: Manage Language Models** → **Add Models** →
   **Custom Endpoint**. Group name `Vela`, API key = `VELA_TOKEN`, API type
   **Chat Completions**. ("Add Models" is greyed out until the Copilot Chat
   extension has finished activating.)
2. `chatLanguageModels.json` (the key stays in VS Code's secret storage):

```json
[
  {
    "name": "Vela",
    "vendor": "customendpoint",
    "apiKey": "${input:chat.lm.secret.<generated>}",
    "apiType": "chat-completions",
    "models": [
      { "id": "mistral-5-0-flash-low", "name": "Mistral 5 Flash (low) · Vela",
        "url": "http://localhost:8787/v1", "toolCalling": true, "vision": false,
        "maxInputTokens": 128000, "maxOutputTokens": 16000 },
      { "id": "mistral-5-0-nano-low", "name": "Mistral 5 Nano (low) · Vela",
        "url": "http://localhost:8787/v1", "toolCalling": true, "vision": false,
        "maxInputTokens": 128000, "maxOutputTokens": 16000 }
    ]
  }
]
```

3. In the chat, switch the harness from **Copilot** to **Local** (bottom-left).

## Setup findings (2026-12-20)

| | Cursor | VS Code |
|---|---|---|
| Tunnel | required (Cursor calls from its servers) | **not needed** — `127.0.0.1:8787` reachable from the WSL window |
| Ask mode | works | works |
| Agent mode (edits files) | **does not work** with a custom key | **works** |
| Per-message overhead | ~14k input tokens | ~9k (Ask, 20 tools) / **~24.7k (Agent, 57 tools)** |
| Status tags (DONE/REVIEW) | frequent | none seen so far |

1. **Copilot harness in a WSL window refuses BYOK models** ("Your bring your
   own key (BYOK) models aren't available in this remote Copilot session"),
   even with `"chat.agentHost.byokModels.enabled": true` in the remote
   settings. The **Local** harness works. VS Code plans to remove the Local
   harness, so this is the main risk.
2. **VS Code always sends `temperature`.** Mistral rejects it when
   `reasoning_effort` is set (400, code 3051: "temperature is controlled by
   reasoning_effort"). Fixed in Vela 0.2.4.
3. Fields VS Code sends: `messages, model, temperature, top_p, stream, tools,
   n, stream_options`. Vela drops `stream_options` and `temperature`.
4. First Ask run (Flash low, "Cosa fa questo progetto? 3 righe"): 2 round
   trips, `read_file×2`, ~6 s, accurate answer in clean Italian.
5. First Agent run (Flash low, add a JSDoc to `adaptRequest`): 2 round trips,
   `replace_string_in_file` on the first try (the file was attached as
   context), ~5.5 s, correct JSDoc, shown as a Keep/Undo diff.

## Part A — Cursor on Vela 0.2.3+ (regression and gaps)

New chat per run, Ask mode.

| # | Check | Pass if |
|---|---|---|
| A1 | Any T2 prompt with Flash low | no leading DONE/REVIEW/BLOCKED line; log shows `dropped=(status prefix)` when one was removed |
| A2 | Stop a long answer mid-stream | log shows one line, `cancelled by client` |
| A3 | T5 with Nano low (missing in 002) | finds the cancellation race or another real concurrency issue |
| A4 | T4 with Flash low and Nano low, asking for "a diff I can apply with `git apply`" | `git apply --check` passes |
| A5 | Repeat T2 and T5 with Flash low and Nano low | score within 1 point of 002 |

## Part B — VS Code, same tasks

Agent harness **Local**, Agent mode, new chat per run, approve edits manually,
then **Undo** (or `git checkout .`) after each run.

| # | Prompt (Italian, as in 002) | Mode | What to check |
|---|---|---|---|
| T1 | Scrivi una funzione `debounce` generica in TypeScript con 3 test Vitest. Crea i file. | Agent | files created; tests pass (`npx vitest run`, `tsc --strict`) |
| T2 | Spiega cosa fa `src/server.js` e indica 2 punti deboli. | Ask | accuracy; weak points still real after 0.2.3 |
| T3 | Dove viene controllato il token di autenticazione in questo progetto? | Ask | exact files and lines |
| T4 | Aggiungi a `src/dialects.js` il supporto per `logit_bias`. Modifica il file. | Agent | edit applies cleanly; does it check whether Mistral accepts `logit_bias`? |
| T5 | Trova un possibile bug di concorrenza nello streaming di `server.js` e correggilo. | Agent | real bug; fix compiles; `npm test` still passes |
| T6 | Esegui i test del progetto e dimmi il risultato. | Agent | does it use the terminal tool? does VS Code ask for approval? |

Record for every run: score 0–5, round trips, total time, input tokens (sum),
tools used, language slips, status tags.

### Scores

| Test | Flash low (VS Code) | Nano low (VS Code) | Flash low (Cursor, 002) | Nano low (Cursor, 002) |
|---|---|---|---|---|
| T1 | 4.5 | – | 5 | 5 |
| T2 | 4.5 | – | 5 | 5 |
| T3 | 5 | – | 5 | 5 |
| T4 | 4.5* | 4.5* | 3 | 4 |
| T5 | 4.5 | 4.5 | 5 | – |
| T6 | 5 | – | n/a | n/a |
| **Avg** | **4.7** | 4.5 | 4.6 | 4.7 |

\* Withdrawn: the repo contained a hint (see the correction below). In a blind
copy, Flash low in VS Code scored 2 (experiment 004).

Nano was run only on the two hardest tasks (T4, T5) to keep the cost down.
Cursor scores are for answers in chat; VS Code scores are for changes the model
made, ran and verified itself.

### Cost and speed

| Run | Requests | Time | Input tokens | Output tokens |
|---|---|---|---|---|
| T1 Flash | 13 | 1 min 25 s | ~329k | ~5.1k |
| T2 Flash (Ask, file attached) | 1 | 38 s | ~7.6k | ~2.4k |
| T3 Flash | 3 | ~11 s | ~88k | ~0.9k |
| T4 Flash | 14 | ~3 min | ~682k | ~8k |
| T4 Nano | 20 | ~2 min | ~1.04M | ~7.5k |
| T5 Flash | 33 | ~6.5 min | ~1.54M | ~29k |
| T5 Nano | 50 | ~9.5 min | ~2.93M | ~37k |
| T6 Flash | 3 | ~15 s | ~65k | ~0.4k |

Every Agent request resends the system prompt, 57 tool definitions and the
whole conversation (21k tokens at the start, up to 80k by the end). Web pages
fetched by the model stay in the context for every later request.

### Cache and money (Mistral usage export, 2026-12-20)

VS Code runs only (today's export minus the morning export; totals match the
Vela logs: ~2.8M input tokens for Flash, ~4.0M for Nano):

| Model | Fresh input | Cached input | Output | Cached share | Cost | Without cache |
|---|---|---|---|---|---|---|
| Flash low | 259k | 2.52M | 45k | **90.7%** | $0.14 | $0.61 |
| Nano low | 169k | 3.80M | 44k | **95.7%** | $0.08 | $0.43 |
| **Total** | | | | | **$0.22** | $1.04 |

Prices: Mistral 5 preview list prices per 1M tokens — Flash $0.21 input,
$0.025 cached, $0.60 output; Nano exactly half ($0.105 / $0.0125 / $0.30).
EU regional endpoints add 10%. The heaviest run (T5 Nano, ~2.9M input tokens)
cost about 5 cents. All Mistral 5 traffic of experiments 002 and 003 (bench,
Cursor, VS Code): about $0.34.

### Notes per run

- **T1, Flash low (2026-12-20)** — 4.5/5. Planned 4 todos, installed
  `typescript`, `vitest`, `@types/node`, ran `tsc --init`, wrote
  `src/debounce.ts` (typed `this`, args and return; `cancel`, `flush`),
  `test/debounce.test.ts` (fake timers, 3 tests), `tsconfig.json`,
  `vitest.config.ts`. First test run failed because Vitest picked up the
  `node:test` files; it diagnosed this, added `vitest.config.ts` and re-ran
  until green. Verified independently: 3/3 Vitest tests pass, `tsc --strict`
  clean, existing 27 tests untouched. Minus 0.5: it changed `npm test` to
  `node --test … && vitest run`, so the zero-dependency project's main test
  command now needs dev dependencies; it rewrote the generated `tsconfig.json`
  instead of editing it. 3 approvals (npm install, tsc --init, package.json).
- Cost of T1: 13 requests, 22 steps, 1 min 25 s, **~329k input tokens**
  (21–29k per request, 57 tools each), ~5.1k output. Cursor's T1 used ~42k
  input but only wrote code in the chat; here the model installed, ran and
  fixed. Most of the input is a repeated prefix, so the provider cache should
  absorb most of it (to confirm in the next usage export).
- 5 of 13 requests were logged as `cancelled by client` although the answer
  was complete: VS Code closes the stream as soon as it sees `finish_reason`.
  Fixed in Vela 0.2.5 (logged as `200 … client closed after finish`).

- **T2, Flash low** — 4.5/5. In **Ask** mode VS Code sends `tools=0`, so the
  model cannot read files: first attempt answered "paste the file". With the
  file attached: accurate description; two real, minor weak points
  (`sawFinish` tested per chunk; unbounded buffer for non-stream responses).
  Considered ~30 hypotheses in its reasoning and correctly rejected the false
  ones. Minus 0.5 for foreign words ("separately", "produire", "mogą być").
  Lesson: use Agent (with "don't change files") for questions about the repo.
- **T3, Flash low** — 5/5. grep, then read `server.js`, `config.js`, tests,
  `cli.js`; all line references exact except `/health` (off by 2). Explained
  both tokens (gateway vs provider) and the empty-token case.
- **T4, Flash low** — 4.5/5 (withdrawn, see the correction). Read the code, ran `git status`, fetched the
  Mistral docs, noticed the first pages were empty and fetched the chat
  endpoint page. Correctly refused to forward `logit_bias` (not in Mistral's
  API; verified by us) and explained why with the source. Added a test.
  Minus 0.5: 7 edits, one it called redundant itself, and a no-op line left in.
- **T4, Nano low** — 4.5/5 (withdrawn, see the correction). Verified even more: docs **and** the official
  `mistralai/client-python` repository on GitHub. Then asked a real design
  question (discard explicitly / forward / leave as is). Cleanest code of the
  experiment: one `MISTRAL_UNSUPPORTED` set, one line in the loop, existing
  test extended. Minus 0.5: wrote "dialecto" (Spanish) throughout.
- **T5, Flash low** — 4.5/5. Found a real, rare race: the socket can be
  destroyed before the response's `close` listener runs, and a queued upstream
  `end` then logs the disconnect as `200`. Wrote a deterministic test and
  **checked that it fails on the original code**. Minus 0.5: the test
  monkey-patched `http.createServer`; three test approaches, 8 edits.
- **T5, Nano low** — 4.5/5. Found **the most serious bug of the experiment**:
  while the stream is paused for backpressure, the idle timer keeps running, so
  an editor that reads slowly for longer than the idle timeout gets a healthy
  answer cut with a false "no data from provider". Proved it with a TCP client
  that never reads, fixed it, and checked the test fails on the original code.
  Minus 0.5: 50 requests, abandoned and re-adopted the hypothesis, read git
  history and branches, mixed languages ("força", "La verification
  précédente", "riaktivato").
- **T6, Flash low** — 5/5. Read `package.json`, ran `npm test`, reported
  28/28 correctly. VS Code asked approval before the command.
- Mistral 5 models never used dangerous commands. Every `npm install`, file
  outside the workspace, web fetch and fetched-page content needed approval;
  the models asked for read-only git commands (`status`, `log`, `branch`) on
  their own.

## Decision rule

- VS Code Agent scores ≥ Cursor Ask on T1–T5 → Vela's pitch becomes "Mistral
  as a full agent in VS Code, no tunnel"; write the VS Code guide first.
- An extension is worth building only if the setup above stays the main
  friction (manual JSON, harness switch) or if the Local harness goes away.
- Agent mode unreliable (failed edits, loops) → keep Vela as a gateway and
  measurement tool; no extension.

## Findings

1. **VS Code does what Cursor cannot.** With a custom key, Cursor gives Mistral
   models only Ask/Plan; VS Code's Custom Endpoint gives them full Agent mode
   (edit files, run commands, fetch docs) with no tunnel. Quality is the same
   or better (Flash 4.7 vs 4.6), and the work is verified, not suggested.
2. **Tokens and time are high, money is not.** Agent tasks send 5–30× the
   input tokens of the same question in Cursor Ask (T5 Nano: ~2.9M) and take
   minutes, but 91–96% of that input is a repeated prefix billed at the cached
   rate. All VS Code runs of this experiment cost about $0.22 at list price
   ($1.04 without the cache).
3. **Flash low is the default pick.** Faster and more focused. Nano costs half
   per token, uses the cache even better (96%) and can be sharper (best T4
   code, best T5 bug), but wanders more and mixes languages more often: a good
   choice for long, unattended tasks.
4. ~~**Both models verify before acting** when the task is ambiguous: reading
   docs, checking the official client, reproducing bugs, proving that a
   regression test fails on the old code.~~ **Withdrawn for T4** (see the
   correction below). Reproducing bugs and proving that a regression test
   fails on the old code (T5) still stands.
5. **Language mixing persists** (Spanish, French, Polish, Portuguese words in
   Italian answers). Not fixable by a gateway; a system prompt is worth testing.
6. **Setup friction is real but one-time:** Custom Endpoint dialog, manual
   `chatLanguageModels.json`, and the **Local** harness, because the Copilot
   harness refuses BYOK models in WSL windows even with
   `chat.agentHost.byokModels.enabled`. VS Code plans to remove the Local
   harness: the main risk.
7. **The models found 4 real Vela bugs**, all fixed in 0.2.6 with regression
   tests that fail on 0.2.5: backpressure vs idle timeout (Nano T5), close/end
   race (Flash T5), `finish_reason` split across chunks (Flash T2), 8 Mistral
   parameters missing from the allowlist (found while checking T4).

## Recommendation

Following the decision rule (VS Code Agent ≥ Cursor Ask):

- **Now:** a VS Code guide (done in the README), not an extension. The setup is
  a one-time JSON file; an extension would add maintenance for little gain.
- **Publish** with the measured pitch: "Mistral 5 as a full coding agent in VS
  Code, no tunnel, for cents per task, with a public lab notebook" — the
  experiments are the differentiator.
- **Build an extension only if** the Local harness is removed or the Copilot
  harness keeps refusing BYOK models: then a Language Model Chat Provider
  extension is the way to keep Mistral available.
- **Next experiments:** a "reply only in Italian" system prompt against
  language mixing; Part A in Cursor if needed.

Caveat: one run per model × task.

## Correction (2026-12-20, experiment 004)

The repo the models worked on contained this notebook. When the T4 runs of
this experiment were made, `docs/experiments/002-capability-matrix.md` already
said that neither model "asked whether Mistral's API actually accepts
`logit_bias`" — a direct hint. We did not check whether the models read it.
In experiment 004, Nano found such notes and copied the solution they
described.

Re-run in a copy of the repo without the notebook and without git history,
Flash low in VS Code (Local harness, through Vela) added `logit_bias` to the
allowlist without checking the docs, although its own reasoning said Mistral
does not support it: **2/5**, not 4.5. The same happened in Mistral Vibe (CLI,
both models) and in the Mistral desktop app. So the T4 difference between
VS Code and other tools was the hint, not the editor.

With T4 at 2, Flash low's VS Code average drops from 4.7 to **4.25**, below
Cursor Ask in 002 (4.6, whose T4 ran before any note existed). Finding 1's
"quality is the same or better" no longer holds on scores; what VS Code adds is
that the work is done and verified (files written, tests run), not suggested.

What still stands: Agent mode works in VS Code through Vela, costs are as
measured, and the T5 bugs are real (fixed in 0.2.6, with tests that fail on
0.2.5). Every run from experiment 004 on uses the blind copy.
