# Experiment 001: Mistral models inside Cursor's native chat

- **Date:** 2026-12-19
- **Editor:** Cursor (settings dialogs now branded "Grok Build")
- **Machine:** Windows + WSL, Node 20+
- **Mistral account:** API plan, models listed via `GET /v1/models`
- **Status:** in progress

## Goal

Use Mistral models (Mistral 5 Flash / Nano, Medium 3.5, Large 4, Mistral Code)
in Cursor's built-in chat through the "Override OpenAI Base URL" setting, first
directly and then through Vela.

## Run 1: direct, "Use OpenAI API Key" off

Settings: Base URL `https://api.mistral.ai/v1`, key saved, but the
"Use OpenAI API Key" toggle off.

Result: `AI Model Not Found — Model name is not valid: "mistral-5-0-flash"`.

Finding: without the key toggle the request goes to Cursor's own backend,
which does not know the model. The override alone is not enough.

## Run 2: direct, key on

Turning the key on shows a confirmation dialog: Tab, Apply from Chat and Agent
need Cursor's own models and cannot be billed to an API key. Only Ask/Plan chat
uses the custom endpoint.

Result: generic `Server error — An unexpected error occurred on our servers`.

Finding: Cursor hides the upstream error. See run 3 for the cause.

## Run 3: through Vela (cloudflared quick tunnel)

Settings: API key = `VELA_TOKEN`, Base URL = `https://<tunnel>.trycloudflare.com/v1`.
Cursor calls custom endpoints from its servers, so a public URL is required.

### What Cursor sends (every request)

```
keys=model,messages,stream,tools,user,stream_options
roles=system,user,user
tools=10
```

- `user` and `stream_options` are OpenAI fields that Mistral's API rejects.
  **This is the cause of the run 2 "Server error".** Vela drops them.
- About **14.3k input tokens per request** even for one-line questions
  (Cursor's system prompt, context and 10 tool definitions). Relevant for
  budgeting: every message costs like a long document.

### Results per model

| Model | Requests | HTTP | Latency | Output tokens | Visible answer in Cursor |
|---|---|---|---|---|---|
| `mistral-medium-3-5` | 1 | 200 | 11.8 s | 1147 | yes |
| `mistral-5-0-flash` | 8 | 200 | 1.4–8.8 s | 134–580 | no |
| `mistral-5-0-nano` | 12 | 200 | 0.9–2.4 s | 126–375 | no |
| `mistral-large-4` | 0 | — | — | — | no (never reached Vela) |
| `mistral-code-latest` | 0 | — | — | — | no (never reached Vela) |

### Open questions

1. **Flash / Nano answer but Cursor shows nothing.** Hypothesis: Mistral 5
   models stream `content` as an array of typed parts (thinking + text) instead
   of a string, which Cursor cannot render. Fix shipped in 0.1.1 (flattening);
   needs verification with the `[vela:debug] first chunk` log line.
2. **Large 4 and Mistral Code never reach the gateway.** Cursor blocks them
   before sending. To check: exact custom-model spelling, and the error Cursor
   shows.

## Takeaways so far

- Direct BYOK with Mistral in Cursor does not work out of the box because of
  OpenAI-only request fields. A thin translation layer fixes it.
- Agent, Tab and Apply are out of reach for any custom model in Cursor.
- Context overhead (~14k tokens/request) dominates cost; Nano is the cheap
  option for quick questions.
