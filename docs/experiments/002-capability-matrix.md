# Experiment 002: Mistral models in Cursor — capability matrix

- **Date:** 2026-12-
- **Vela:** 0.2.1 (Phase 0–1), 0.2.2 (Phase 2); fixes shipped in 0.2.3
- **Editor:** Cursor (Ask mode, custom OpenAI key + base URL through Vela)
- **Repo used for context:** `vela` itself
- **Status:** complete (Phases 0–2)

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

Run on 2026-12-20 inside the `vela` repo, Ask mode, one new chat per run.
Every claim in the answers was checked against the code; T1 tests were
actually executed (Vitest + `tsc --strict`); T4 diffs were checked with
`git apply --check`.

| # | Measures | Prompt |
|---|---|---|
| T1 | Pure code | Scrivi una funzione `debounce` generica in TypeScript con 3 test Vitest. |
| T2 | Reading a file (tools) | Spiega cosa fa `src/server.js` e indica 2 punti deboli. |
| T3 | Project search (tools) | Dove viene controllato il token di autenticazione in questo progetto? |
| T4 | Edit proposal | Aggiungi a `src/dialects.js` il supporto per `logit_bias`, mostrami il diff. |
| T5 | Reasoning | Trova un possibile bug di concorrenza nello streaming di `server.js` e proponi un fix. |

### Scores

| Test | Flash low | Nano low | Large 4 low | Flash (full) | Mistral Code latest |
|---|---|---|---|---|---|
| T1 | **5** (3/3 tests pass) | **5** (3/3 tests pass, typed mocks) | – | – | 2 (1/3 tests fails) |
| T2 | **5** | **5** | 4 | – | – |
| T3 | **5** | **5** | – | – | – |
| T4 | 3 | 4 | – | – | 1 |
| T5 | **5** | – | 3.5 | 5 | – |

### Cost and speed (from Vela logs)

| Run | Round trips | Total time | Input tokens (sum) | Tools |
|---|---|---|---|---|
| T2 Flash low | 4 | ~14 s | ~73k | Read×8, Glob |
| T2 Nano low | 5 | ~19 s | ~93k | Read×11, Glob×2, Grep |
| T2 Large 4 low | 2 | ~10 s | ~30k | Read |
| T3 Flash low | 5 | ~22 s | ~95k | Glob×3, Grep×2, Read×5 |
| T3 Nano low | 5 | ~9 s | ~107k | Read×7, Glob, Grep×2 |
| T1 Flash low | 3 | ~14 s | ~42k | Read×2, Glob |
| T1 Nano low | 4 | ~13 s | ~56k | Read×2, Glob×4 |
| T1 Mistral Code | 1 | ~4 s | ~15k | none |
| T4 Flash low | 3 | ~14 s | ~43k | Read×3, Grep, Glob×2 |
| T4 Nano low | 4 | ~11 s | ~64k | Read×5, Grep, Glob×2 |
| T4 Mistral Code | 4 | ~5 s | ~61k | **Shell×2**, Read, **AskQuestion** — no answer |
| T5 Flash low | 6 | ~31 s | ~110k | Read×6, Glob×4 |
| T5 Flash (full) | 9 | ~80 s | ~217k | Read, Glob, Grep, **Shell×4** |
| T5 Large 4 low | 3 | ~12 s | ~44k | Glob×2, Read |

### Notes per run

- **T1** — Flash/Nano low noticed the repo is JavaScript + `node:test` and
  asked before adding TypeScript/Vitest. Mistral Code ignored the repo, used
  `NodeJS.Timeout` (fails without `@types/node`), `any`, and wrote a test
  claiming `debounce(fn, 0)` calls synchronously (it does not: test fails).
- **T2** — all descriptions accurate. Weak points found were **real Vela bugs**:
  no upstream timeout and no backpressure (Flash), optional auth and a
  **process crash on a JSON `null` body** (Nano, reproduced), silent mid-stream
  failures (Large 4).
- **T3** — Flash and Nano cited exact, correct line numbers across
  `server.js`, `cli.js` and the tests.
- **T4** — Flash's diff had wrong hunk counts (`git apply`: corrupt patch);
  Nano's hunk header matched git's own output exactly, context indentation
  off by one space (possibly lost in copy/paste). Neither asked whether
  Mistral's API actually accepts `logit_bias`. Mistral Code ran `Shell`
  twice, then used Cursor's `AskQuestion` tool to quiz the user about the
  code, and gave up after Skip.
- **T5** — Flash low and full found the same cancellation race (queued
  `data`/`end` events after client disconnect; `finish()` guard protects only
  the log) and proposed equivalent fixes. Full reasoning tried to reproduce
  with `Shell` (Node not on Cursor's shell PATH) and cost ~2.5× time, ~2×
  input, ~3× output for no quality gain. Large 4 low found the race but its
  fix still logged cancellations as success, its secondary `readBody` claim
  was wrong, and line numbers were off.

### Findings

1. **Flash low and Nano low are the picks** for Cursor (avg ≈ 4.6/5). Nano is
   faster and explores more; Flash is sharper on reasoning.
2. **Full reasoning is not worth it**, even on the reasoning task.
3. **`mistral-code-latest` is Codestral 25.08.** Mistral's billing export
   bills it as `codestral-2508` — the model deprecated on 2026-11-30 and
   retiring 2026-12-31. It scored 2, 1 and 3 across phases. Avoid.
4. **Mistral 5 models use Cursor's tools well** (Read/Glob/Grep in sensible
   order). Mistral Code misuses them (Shell, AskQuestion).
5. **Status tags leak** from Cursor's agent prompt: "DONE", "REVIEW:",
   "BLOCKED:", "Nessun file modificato", plus advice to switch to Agent mode
   (which does not work with a custom key). Vela 0.2.3 can strip the tags.
6. **Foreign words in Italian answers**, across all Mistral 5 runs: French
   ("gérer"), Spanish ("mecanismo"), Indonesian ("tambahan"), Russian
   ("преобразования"), Turkish ("potansiyel"), Czech ("však"), Portuguese
   ("continuam"), English fragments. Not fixable by a gateway.
7. **Exploration is token-hungry but cached.** Repo questions sent 40k–217k
   input tokens; Mistral's prompt cache served **64%** of all input tokens
   over the two test days (Flash 69%, Nano 71%), so the real cost is much
   lower than the raw volume suggests.
8. **The models found 6 real bugs in Vela**; all fixed in 0.2.3.

Caveat: one run per model × task. Strong indications, not verdicts.

### Mistral usage export (2026-12-19 → 2026-12-20, API key traffic)

| Model (billed as) | Calls | Input | Cached input | Output | Cached share |
|---|---|---|---|---|---|
| mistral-5-0-flash | 52 | 259,220 | 564,224 | 35,885 | 69% |
| mistral-5-0-nano | 37 | 156,384 | 380,160 | 19,841 | 71% |
| mistral-large-4 | 11 | 58,644 | 41,472 | 3,992 | 41% |
| mistral-code-latest (**codestral-2508**) | 9 | 68,698 | 21,120 | 2,604 | 24% |
| mistral-medium-3-5 | 5 | 29,979 | 0 | 2,130 | 0% |
| **Total** | **114** | **572,925** | **1,006,976** | **64,452** | **64%** |

"Calls" counts requests with input; it includes bench and smoke runs.

## Budget

About 14k input tokens per Cursor message (Cursor context + 10 tool
definitions). The full plan is ~25 requests, ~350k input tokens.

