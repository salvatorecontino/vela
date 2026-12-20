# Experiment 003: VS Code vs Cursor through Vela

- **Date:** 2026-12-20 →
- **Vela:** 0.2.4 (0.2.5 from T2 on)
- **Editors:** VS Code 1.151.1 + GitHub Copilot Chat (built-in), Custom
  Endpoint provider, no Copilot plan; Cursor (Ask mode) for comparison
- **Repo used for context:** `vela` itself, opened in a WSL window
- **Models:** `mistral-5-0-flash-low`, `mistral-5-0-nano-low`
- **Question:** is a VS Code extension worth building, or does VS Code already
  do what Cursor cannot (Agent mode with a custom key)?
- **Status:** setup done; Parts A and B to run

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
| T1 | 4.5 | | 5 | 5 |
| T2 | | | 5 | 5 |
| T3 | | | 5 | 5 |
| T4 | | | 3 | 4 |
| T5 | | | 5 | – |
| T6 | | | n/a | n/a |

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

## Decision rule

- VS Code Agent scores ≥ Cursor Ask on T1–T5 → Vela's pitch becomes "Mistral
  as a full agent in VS Code, no tunnel"; write the VS Code guide first.
- An extension is worth building only if the setup above stays the main
  friction (manual JSON, harness switch) or if the Local harness goes away.
- Agent mode unreliable (failed edits, loops) → keep Vela as a gateway and
  measurement tool; no extension.

## Findings

_To write after Parts A and B._
