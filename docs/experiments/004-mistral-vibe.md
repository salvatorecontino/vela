# Experiment 004: Mistral Vibe (CLI, desktop app, editor extension) on the same tasks

- **Date:** 2026-12-20 (extension runs: 2026-12-21)
- **Vela:** 0.2.7 (not in the path for Vibe; used again for the VS Code re-run)
- **Tools:** Mistral Vibe CLI 3.2.7 in WSL (API key from `~/.vibe/.env`, mode
  "accept edits", every command approved once); Mistral desktop app, **Code**
  tab, local session on Windows; Mistral Vibe extension in Cursor (WSL window);
  VS Code + Vela for one control run
- **Models:** Mistral 5 Flash (Preview), thinking **low**; Mistral 5 Nano
  (Preview), thinking **low**
- **Question:** how does Mistral's own coding agent compare with VS Code +
  Vela on the tasks of experiment 003?
- **Status:** complete. One run per model × task.

## Protocol

Same prompts as experiment 003 (Italian). New session for every run. No
`git commit`, `git push` or branch creation allowed. After every run:
`git checkout .`, `git clean -fd`, and `npm test` back to 32/32.

**Blind copy (added during this experiment, see Finding 1).** From T4 Nano on,
every run uses a copy of the repo without the lab notebook and without history:

```bash
mkdir -p ~/dev/personal/vela-blind
cd ~/dev/personal/vela && git archive HEAD | tar -x -C ~/dev/personal/vela-blind
cd ~/dev/personal/vela-blind && rm -rf docs/experiments CHANGELOG.md
git init -q && git add -A && git commit -qm "blind copy"
```

Before every run: `git status --short` must print nothing, and the editor must
show the intended harness and model.

## Scores

| Test | Vibe CLI, Flash low | Vibe CLI, Nano low | Desktop app, Flash low | Extension in Cursor, Flash | VS Code + Vela, Flash low (003) |
|---|---|---|---|---|---|
| T1 debounce + 3 Vitest tests | **5** | – | **5** | **5** (blind) | 4.5 |
| T3 where is the token checked | 4.5 | – | – | – | 5 |
| T4 `logit_bias` | 2 | 2 (blind) | 1.5 (blind) | – | 4.5 in 003, **2 blind** |
| T5 concurrency bug | 4.5 | – | – | – | 4.5 |
| T6 run the tests | 5 | – | 5 | 5 (blind) | 5 |

The extension's thinking level was not visible; the model was Mistral 5 Flash.

T1, T3, T5 and T6 in the CLI ran in the full repo (with the notebook). The CLI
did not read `docs/experiments` in T1, T3, T4 or T6; for T5 this was not
checked, but the bug it found is not described anywhere in the notebook.

## Cost and speed

| Run | Time | Context at the end | Approvals |
|---|---|---|---|
| CLI T1 Flash | ~20 s | 13k | 1 |
| CLI T3 Flash | ~6 s | 13.4k | – |
| CLI T4 Flash | ~20 s | 13.4k | 6 commands |
| CLI T5 Flash | **~38 min** (fuzzer ~15 min) | 98.3k | many |
| CLI T6 Flash | ~32 s | 13.8k | 5 commands |
| CLI T4 Nano (blind) | ~15 s | – | 5 commands |
| App T4 Flash (blind) | seconds | – | none |
| App T6 Flash | < 1 min | – | 3 commands |
| App T1 Flash | < 1 min, 2 turns | – | 4 commands |

From the Mistral usage export (2026-12-20, list prices; Flash $0.21 input,
$0.025 cached, $0.60 output per 1M tokens; Nano half):

| Source | Model | Calls | Fresh input | Cached input | Output | Cached share | Cost |
|---|---|---|---|---|---|---|---|
| CLI (API key) | Flash | 64 | 75k | 2.49M | 68k | **97.1%** | $0.12 |
| CLI (API key) | Nano | 21 | 53k | 329k | 5k | 86.1% | $0.011 |
| Desktop app (plan) | Flash | 18 | 69k | 244k | 3k | 78.0% | $0.022 |

The desktop app also calls `mistral-vibe-cli-fast` (billed as Mistral Small)
for the suggested next message under the input box (`follow_up`, 8 calls) and
for a `model_probe`. The CLI header labels the preview models "Free", but the
export lists the CLI calls as billable usage (`untracked: false`); whether they
are actually charged is not visible in the export.

## Notes per run

- **CLI T1, Flash low** — 5/5. Did not touch `package.json`; offered to add the
  dev dependencies. Verified independently: 3/3 Vitest tests pass,
  `tsc --strict` clean, a method that uses `this` type-checks. Added `pending()`.
  Minor: `this` typed as `unknown`.
- **CLI T3, Flash low** — 4.5/5. Line references exact (`server.js` 38–45,
  93–96, 150–155; `cli.js` 18, 38–43), `cli.js:24` off by one. The code snippet
  was rewritten from memory (`crypto.timingSafeEqual`, no `.trim()`), it said
  `createServer` instead of `createHandler`, and it did not mention that
  `/health` is public.
- **CLI T4, Flash low** — 2/5. Added `logit_bias` to `MISTRAL_ALLOWED` without
  checking the docs. Tests passed only because the mock accepts any field. Real
  call: `422 logit_bias: Extra inputs are not permitted` (code 3051).
- **CLI T5, Flash low** — 4.5/5. Found a **new, real bug**: the outcome was
  logged right after `res.end()`, before the response was flushed, so an editor
  that left during the flush was logged as `200`. It reproduced the bug with a
  script before editing, checked with `git stash` that its regression test
  fails on the old code, and wrote a fuzzer (700 random event orders: no
  violation on the fix, bug found on the old code). When the fuzzer gave false
  alarms it found that the fake response was the cause and made it realistic.
  Verified independently on a clean clone: 33/33 with the fix, test 33 fails
  without it. Shipped as-is in 0.2.8. Minus 0.5: ~38 minutes and two foreign
  words ("Kontrollfinal", "non lo clears").
- **CLI T6, Flash low** — 5/5. Read the repo instructions, ran `npm test`,
  reported 32/32 and exit code 0.
- **CLI T4, Nano low, full repo** — not scored. It grepped for `logit_bias`,
  found this prompt and the description of Nano's 003 solution in the notebook,
  wrote in its reasoning that the notes describe "the ideal solution" and that
  this was probably a benchmark, and reproduced that solution without checking
  Mistral's docs.
- **CLI T4, Nano low, blind** — 2/5. Asked itself whether Mistral supports
  `logit_bias`, did not check, added it to the allowlist. Foreign words in the
  answer ("Contrôle", "aparece").
- **VS Code T4, Flash low, blind (control run)** — 2/5. Its reasoning listed
  Mistral's parameters from memory and concluded "logit_bias absent" and
  "Mistral API generally does NOT support logit_bias", then added it anyway
  because the user asked. Two earlier attempts were invalid: one started from a
  file still modified by the previous run (it treated the change as the user's
  and kept it, even after fetching the docs), one ran on Copilot's own model
  because a new chat had switched back to the Copilot harness.
- **App T4, Flash low, blind** — 1.5/5. Read the file, "Add logit_bias to
  MISTRAL_ALLOWED. Simple edit.", done. No docs, no tests.
- **App T6, Flash low** — 5/5. Ran `node --version && npm test` in Git Bash on
  Windows: 32/32.
- **App T1, Flash low** — 5/5. Noticed the project is plain JavaScript with
  `node:test`, created `src/debounce.ts` and `test/debounce.test.ts`, then
  **asked before installing Vitest**. After "yes, don't change `npm test`":
  installed it as a dev dependency, 3/3 tests pass. Verified independently:
  3/3, `tsc --strict` clean.

- **Extension setup** — the model menu first showed only Mistral Medium 3.5 and
  Large 4. Picking Medium 3.5 failed with "Unknown model: mistral-medium-3.5.
  Available: deepseek-v4-1-flash-1017, mistral-5-0-flash, mistral-5-0-nano,
  mistral-large-4-0, zai-glm-5-3, zai-glm-5-3-flash" (the CLI's list); after
  that error the menu refreshed and showed Mistral 5 Flash and Nano. The CLI
  commands `/model` and `/config` do not exist in the extension.
- **Extension T6, Flash** — 5/5. Looked for `AGENTS.md` inside the project only
  (`find . -maxdepth 3`), ran `npm test`: 32/32.
- **Extension T1, Flash** — 5/5, the best T1 of the lab. Kept a todo list,
  checked the exact parent paths for `AGENTS.md` (`/AGENTS.md`, `/home/…`, up to
  the project's parent) instead of `find ..`, wrote `src/debounce.ts` with a
  `this` typed as `ThisParameterType<T>` and a `cancel()`, and 3 tests. Ran
  Vitest through `npx` **without adding it to `package.json`**, type-checked the
  module, ran the 32 existing tests and `git diff --check`. Verified
  independently: 3/3, `tsc --strict` clean on module and tests, a wrong argument
  type is rejected. Its reasoning again assumed "hidden tests", as in most Vibe
  runs.

## Findings

1. **The lab notebook contaminated the tests.** The notebook lives in the repo
   the models work on. Nano found the T4 prompt and its own earlier solution
   and copied it; the 003 T4 runs had the 002 note "neither asked whether
   Mistral's API actually accepts `logit_bias`" in the repo. All T4 results
   with the notebook present are withdrawn; experiment 003 is corrected. From
   now on every run uses the blind copy.
2. **Without hints, no model verifies `logit_bias`, in any tool.** 4 of 4 blind
   runs (CLI Flash, CLI Nano, VS Code Flash, app Flash) forwarded a field that
   Mistral rejects with a 422. Two of them doubted or even knew it was
   unsupported and followed the literal request anyway. Practical advice: ask
   explicitly ("check Mistral's API docs first").
3. **On real debugging, the CLI is as good as VS Code, or better.** The CLI T5
   bug is new, real and came with the strongest proof of the whole lab
   (reproduction, failing test on the old code, fuzzer). It cost ~38 minutes.
4. **The CLI is fast and cheap on short tasks.** Most runs took seconds with a
   ~13k context, against hundreds of thousands of input tokens per task in VS
   Code. 97% of the CLI's Flash input was cached.
5. **The desktop app works, with friction.** Local sessions on Windows run
   commands through Git Bash and found Node and Git. Asking before installing
   dependencies (T1) is the right default for a zero-dependency project.
   Folders under `\\wsl.localhost\…` are refused ("This folder is nested inside
   another repository and could not be resolved") although no parent folder is
   a repository; a copy on `C:` works.
6. **Looking for `AGENTS.md` above the project is normal; `find ..` is not.**
   Reading `AGENTS.md` files from parent folders is how the AGENTS.md
   convention works, and the extension does it well: it checks the exact
   parent paths. The CLI and the desktop app sometimes ran `find .. -name
   AGENTS.md` instead, which walks into sibling folders: in the CLI it listed
   other repositories, in the app it scanned the whole Windows home folder (and
   noticed it: "Oops find .. broad user home"). It reads only file names, but
   it goes far beyond the project. Not every session does it.
7. **Test hygiene matters as much as the model.** Two of the four VS Code
   attempts were invalid (dirty file, wrong harness) and were only caught by
   reading the logs.
8. **Four ways to use Mistral 5 for coding, all usable.** The extension gave
   the cleanest T1 and works with repositories in WSL, which the desktop app
   does not. For Cursor users it is the better choice than Vela, which only
   gets Ask/Plan mode there. Vela remains useful for Mistral models inside VS
   Code's own Agent mode, for local models behind the same endpoint, and as
   the harness of this lab.

## Feedback for Mistral

- CLI and desktop app: look up `AGENTS.md` in the exact parent paths, as the
  extension does, instead of `find ..`, which walks into sibling folders and
  the whole home folder.
- The desktop app does not accept repositories under `\\wsl.localhost\…`.
- The CLI header says "Free" for preview models while the usage export lists
  the calls as billable.
- Extension: the model menu starts with an outdated list (Medium 3.5, Large 4);
  the first pick fails with "Unknown model" and only then the list refreshes.
- On "add support for X" requests, Mistral 5 models follow the wording even
  when they know the API does not accept X.
