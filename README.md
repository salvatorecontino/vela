# Vela

A tiny, zero-dependency gateway that lets **VS Code**, **Cursor** and other
editors with an OpenAI-compatible endpoint setting use **Mistral** models and
**local models** (Ollama, vLLM) through a single endpoint.

Why it exists:

- Mistral's API rejects unknown request fields. Editors send OpenAI-style bodies
  (`stream_options`, `store`, `user`, `max_completion_tokens`, `developer` role…),
  which fails with generic errors. Vela maps what it can and drops the rest.
- One endpoint, many providers: route each model name to Mistral, Ollama, or any
  OpenAI-compatible server.
- Clear logs: every request shows model, provider, latency, tokens, dropped
  fields and the real upstream error.

Do you need it? Mistral's own **Vibe extension** for VS Code and Cursor gives
Mistral 5 a full coding agent in its own panel; in Cursor it is the better
choice (with Vela, Cursor only runs custom models in Ask/Plan mode). Use Vela
if you want Mistral models inside **VS Code's own Agent mode** and chat, or
Mistral and local models behind one endpoint. Comparison of all four ways in
[experiment 004](docs/experiments/004-mistral-vibe.md).

## Requirements

- Node.js 20+ (no npm install needed)
- A Mistral API key (console.mistral.ai → API Keys)
- For Cursor: a public HTTPS URL (Cursor calls custom endpoints from its own
  servers, so `localhost` is not reachable). A free Cloudflare quick tunnel works.

## Quick start (Linux / WSL)

```bash
npm run init      # creates .env with a random VELA_TOKEN
nano .env         # paste your key into MISTRAL_API_KEY
npm run doctor    # checks key, config, and which models your account has
npm start         # http://127.0.0.1:8787/v1
npm run smoke     # in another terminal: streams a test answer through Vela
npm run bench     # tests every configured model, saves a report in docs/experiments/results/
```

Expose it for Cursor:

```bash
cloudflared tunnel --url http://localhost:8787
# copy the https://<random>.trycloudflare.com URL it prints
```

## VS Code setup (Agent mode, no tunnel)

Needs VS Code 1.122+ with the built-in GitHub Copilot Chat. No Copilot plan or
GitHub sign-in is required for your own models.

1. Command Palette → **Chat: Manage Language Models** → **Add Models** →
   **Custom Endpoint**. Name `Vela`, API key = your `VELA_TOKEN`, API type
   **Chat Completions**. ("Add Models" stays grey until Copilot Chat has
   finished activating.)
2. In the `chatLanguageModels.json` that opens, add the models (keep the
   generated `apiKey` reference):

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

3. In the chat, switch the harness (bottom-left) from **Copilot** to **Local**,
   pick a Vela model and use **Agent** mode.

Notes: VS Code runs on your machine, so `localhost` works without a tunnel
(also from a WSL window). In **Ask** mode VS Code gives the model no tools:
attach files, or use Agent and say "don't change files". In a WSL window the
Copilot harness refuses custom models even with
`"chat.agentHost.byokModels.enabled": true`. Agent requests are large (21–80k
input tokens each), but 91–96% of that is a repeated prefix billed at Mistral's
cached rate: all VS Code runs of experiment 003 cost about $0.22 at list price.
See [experiment 003](docs/experiments/003-vscode-vs-cursor.md).

## Cursor setup

Settings → Models → API Keys:

| Field | Value |
|---|---|
| OpenAI API Key | the `VELA_TOKEN` from `.env` (not your Mistral key) |
| Use OpenAI API Key | on |
| Override OpenAI Base URL | `https://<your-tunnel>.trycloudflare.com/v1` |

Then add the model ids from `vela.config.json` as custom models and use them in
Ask/Plan mode.

Known Cursor limits (not fixable by a gateway): Agent, Tab and Apply-from-Chat
do not run on custom keys, and the base URL override applies to every
OpenAI-family model, so turn it off to go back to Cursor's built-in models.

## Configuration

`vela.config.json`:

- `providers`: `baseUrl`, optional `apiKeyEnv`, `dialect` (`mistral` or `openai`),
  and optional `stripStatusPrefix: true` to remove agent-style status lines
  ("DONE", "REVIEW: …", "BLOCKED: …") that some models put before their answer.
- `models`: exposed `id` → `provider` + upstream `model`, plus optional
  `params` merged into every request for that model (values sent by the
  editor win). Use it to expose variants, e.g. a low-reasoning Flash:
  `{ "id": "flash-fast", "provider": "mistral", "model": "mistral-5-0-flash", "params": { "reasoning_effort": "low" } }`.
- `routes`: prefix rules; any model starting with `prefix` is passed through
  to that provider unchanged.
- You can also call `provider/model` directly, e.g. `ollama/qwen2.5-coder:7b`.

Environment (`.env`): `MISTRAL_API_KEY`, `VELA_TOKEN`, `VELA_PORT` (8787),
`VELA_HOST` (127.0.0.1), `VELA_DEBUG=1` to log the shape of every incoming request,
`VELA_UPSTREAM_TIMEOUT_MS` (120000) and `VELA_STREAM_IDLE_TIMEOUT_MS` (120000).

## Security

- Every request needs `Authorization: Bearer $VELA_TOKEN`. Keep the token
  secret: anyone with it and your tunnel URL can spend your Mistral credits.
- Vela binds to 127.0.0.1 by default; only the tunnel exposes it.
- Stop the tunnel when you are not using it.

## Experiments

Every test run is documented in [`docs/experiments/`](docs/experiments/).
Since experiment 004, tests run in a copy of the repo without the notebook:
models read the repo, and the notebook would give them the answers.
Windows + WSL setup: [`docs/setup-wsl.md`](docs/setup-wsl.md).

## Tests

```bash
npm test
```

## License

MIT
