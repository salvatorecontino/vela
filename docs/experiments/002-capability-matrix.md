# Experiment 002: Mistral models in Cursor — capability matrix

- **Date:** 2026-12-
- **Vela:** 0.2.0
- **Editor:** Cursor (Ask mode, custom OpenAI key + base URL through Vela)
- **Repo used for context:** `vela` itself
- **Status:** planned

## Phase 0 — gateway only (no Cursor)

Run with Vela started:

```bash
npm run bench
```

Results are saved automatically in `docs/experiments/results/bench-<date>.md`.
Link the file here and note anything surprising.

- Results: [`results/bench-2026-12-19T11-39.md`](results/bench-2026-12-19T11-39.md) (800 max output tokens)

| Model | Visible text | Output tokens | Reasoning chars | Verdict |
|---|---|---|---|---|
| `mistral-5-0-flash` | **no** | 800/800 | 3091 | budget spent reasoning |
| `mistral-5-0-nano` | truncated (121 chars) | 800/800 | 2791 | budget spent reasoning |
| `mistral-medium-3-5` | yes (460 chars) | 164 | 0 | answers directly, fast (TTFT 258 ms) |
| `mistral-large-4` | **no** | 800/800 | 2822 | budget spent reasoning, 11 s |
| `mistral-code-latest` | yes (1221 chars) | 375 | 0 | answers directly, most complete |

Findings:

- Mistral 5 Flash/Nano and Large 4 reason by default, even for a trivial
  function (~2.8–3.1k reasoning characters before any visible text).
- Medium 3.5 and Mistral Code answer without reasoning by default.
- Same prompt costs 52 input tokens here vs ~14k from Cursor: the difference is
  Cursor's context and tool definitions.
- Next: test lower `reasoning_effort` per model (Vela 0.2.1 `params`) and rerun
  with a larger budget (`npm run bench -- --max-tokens=4000`).

### Early run (2026-12-19, `npm run smoke`, 0.1.1)

| Model | Visible text |
|---|---|
| `mistral-5-0-flash` | yes |
| `mistral-5-0-nano` | yes |
| `mistral-medium-3-5` | yes |
| `mistral-large-4` | **no** (empty output; smoke wrongly reported "passed", fixed in 0.2.0) |
| `mistral-code-latest` | yes |

Hypothesis for Large 4: reasoning consumed the 200-token budget of the old smoke
test. `bench` uses 800 tokens and reports reasoning characters separately.

## Phase 1 — Cursor compatibility

Same prompt for every model, Ask mode:

> Scrivi una funzione TypeScript `slugify(text: string)` che gestisca accenti italiani, con 3 esempi d'uso.

| Model | Reaches Vela (log line) | HTTP | Visible in Cursor | Streams progressively | Cursor error (if any) |
|---|---|---|---|---|---|
| `mistral-5-0-flash` | | | | | |
| `mistral-5-0-nano` | | | | | |
| `mistral-medium-3-5` | | | | | |
| `mistral-large-4` | | | | | |
| `mistral-code-latest` | | | | | |

## Phase 2 — real tasks

Only models that pass Phase 1. Run inside the `vela` repo, Ask mode.

| # | Measures | Prompt |
|---|---|---|
| T1 | Pure code | Scrivi una funzione `debounce` generica in TypeScript con 3 test Vitest. |
| T2 | Reading a file (tools) | Spiega cosa fa `src/server.js` e indica 2 punti deboli. |
| T3 | Project search (tools) | Dove viene controllato il token di autenticazione in questo progetto? |
| T4 | Edit proposal | Aggiungi a `src/dialects.js` il supporto per `logit_bias`, mostrami il diff. |
| T5 | Reasoning | Trova un possibile bug di concorrenza nello streaming di `server.js` e proponi un fix. |

Plan: Flash, Nano, Medium 3.5 run T1–T5. Large 4 runs T2 and T5 only (cost).
Mistral Code runs T1, T4, T5.

Fill one row per run. Time and tokens come from the `[vela]` log line.
"Used tools" = the answer shows the model actually read/searched the project
(quotes real code, correct file names), not a guess.

| Model | Test | Time | Tokens in/out | Used tools | Quality 1–5 | Notes |
|---|---|---|---|---|---|---|
| `mistral-5-0-flash` | T1 | | | n/a | | |
| `mistral-5-0-flash` | T2 | | | | | |
| `mistral-5-0-flash` | T3 | | | | | |
| `mistral-5-0-flash` | T4 | | | | | |
| `mistral-5-0-flash` | T5 | | | | | |
| `mistral-5-0-nano` | T1 | | | n/a | | |
| `mistral-5-0-nano` | T2 | | | | | |
| `mistral-5-0-nano` | T3 | | | | | |
| `mistral-5-0-nano` | T4 | | | | | |
| `mistral-5-0-nano` | T5 | | | | | |
| `mistral-medium-3-5` | T1 | | | n/a | | |
| `mistral-medium-3-5` | T2 | | | | | |
| `mistral-medium-3-5` | T3 | | | | | |
| `mistral-medium-3-5` | T4 | | | | | |
| `mistral-medium-3-5` | T5 | | | | | |
| `mistral-large-4` | T2 | | | | | |
| `mistral-large-4` | T5 | | | | | |
| `mistral-code-latest` | T1 | | | n/a | | |
| `mistral-code-latest` | T4 | | | | | |
| `mistral-code-latest` | T5 | | | | | |

### Quality scale

1. Wrong or unusable
2. Partly right, needs heavy fixing
3. Works with small fixes
4. Correct and clean
5. Correct, clean, and better than I would have written

## Budget

About 14k input tokens per Cursor message (Cursor context + 10 tool
definitions). The full plan is ~25 requests, ~350k input tokens.

## Findings

_To write after the runs: best model per task, speed vs quality, whether tool
use works, what Vela still needs to fix._
