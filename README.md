# Vela

A tiny, zero-dependency gateway that lets **Cursor** (and other editors with an
OpenAI-compatible "custom base URL" setting) chat with **Mistral** models and
**local models** (Ollama, vLLM) through a single endpoint.

Why it exists:

- Mistral's API rejects unknown request fields. Editors send OpenAI-style bodies
  (`stream_options`, `store`, `user`, `max_completion_tokens`, `developer` role…),
  which fails with generic errors. Vela maps what it can and drops the rest.
- One endpoint, many providers: route each model name to Mistral, Ollama, or any
  OpenAI-compatible server.
- Clear logs: every request shows model, provider, latency, tokens, dropped
  fields and the real upstream error.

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
Windows + WSL setup: [`docs/setup-wsl.md`](docs/setup-wsl.md).

## Tests

```bash
npm test
```

## License

MIT
