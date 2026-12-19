# Experiment 002: Mistral models in Cursor — capability matrix

- **Date:** 2026-12-
- **Vela:** 0.2.1 (Phase 0–1), 0.2.2 (Phase 2)
- **Editor:** Cursor (Ask mode, custom OpenAI key + base URL through Vela)
- **Repo used for context:** `vela` itself
- **Status:** Phase 0 and Phase 1 done; Phase 2 next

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

Same prompt for every model, Ask mode, **one new chat per model**:

> Scrivi una funzione TypeScript `slugify(text: string)` che gestisca accenti italiani, con 3 esempi d'uso.

Low-reasoning variants are defined in `vela.config.json` with
`params: { reasoning_effort: "low" }` (Mistral 5 Flash accepts `low`, `high`,
`max`; there is no "off").

| Model | Time in Cursor | Requests | Tokens in/out | Tools used | Quality | Notes |
|---|---|---|---|---|---|---|
| `mistral-5-0-flash-low` | 4.8 s | 1 | 13,873 / 569 | no | **5/5** | NFD; apostrophes become `-`; well-chosen examples |
| `mistral-5-0-flash` | ~22 s | 2 | 13,866 / 564 → 13,984 / 1,058 | yes, 2 | 5/5 | same quality as low, ~4–5× slower; prefixed "DONE", ended with "Nessun file modificato" |
| `mistral-5-0-nano-low` | ~3.9 s | 2 | 13,868 / 191 → 13,934 / 634 | yes, 2 | 4.5/5 | fastest; correct code, examples don't exercise apostrophes |
| `mistral-large-4-low` | 7.1 s | 1 | 14,287 / 448 | no | 4/5 | NFD, but apostrophes removed (`dell'arte` → `dellarte`); French word "gérer" in Italian text |
| `mistral-code-latest` | 5.1 s | 1 | 14,630 / 753 | no | 3/5 | manual 26-entry accent map; apostrophes removed (`un'app` → `unapp`); examples honest |
| `mistral-medium-3-5` | 7.1 s | 1 | 14,648 / 632 | no | **2/5** | manual accent replacement; **2 of 3 example outputs are false** (claims `l-estate`, code gives `lestate`) |

All example outputs were checked by hand against the code.

### What Cursor shows while waiting

Cursor shows its own label, "Planning next moves", once per round trip. It does
not display the model's reasoning. Full-reasoning Flash showed it twice (tool
round + answer).

### Findings

1. **Low reasoning is the sweet spot for everyday questions.** Flash low matched
   full Flash on quality at roughly a fifth of the wait.
2. **Tool calling works through Vela.** Mistral 5 models called Cursor's tools
   (two per turn) even in Ask mode, and Cursor executed them and sent the
   results back. Tool names were not logged in 0.2.1; 0.2.2 logs them.
3. **Mistral 5 sometimes leaks agent-style status text** ("DONE",
   "Nessun file modificato") — seen three times, always after a tool round.
   Likely the model following Cursor's agent-oriented system prompt.
4. **Medium 3.5 stated example outputs its own code does not produce.** The
   most dangerous failure mode seen so far: plausible, confident, wrong.
5. **One shared chat contaminates results.** A first run in a single chat let
   later models see (and copy) earlier answers; those runs were discarded.
   Check the `roles=` field in the debug log: a fresh chat starts with
   `system,user,user` (sometimes a third `user`).
6. **Hidden costs:** every Cursor message carries ~14k input tokens; automatic
   features (e.g. "next steps" after reacting to a message) send extra requests.

Caveat: one prompt, one run per model. These are indications, not verdicts.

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
