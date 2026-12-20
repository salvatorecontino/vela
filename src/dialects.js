/**
 * Request adapters. Editors send OpenAI-style bodies with fields some
 * providers reject. Mistral's API is strict about unknown fields, so the
 * "mistral" dialect maps what it can and drops the rest.
 */

const MISTRAL_ALLOWED = new Set([
  'model', 'messages', 'temperature', 'top_p', 'max_tokens', 'stream', 'stop',
  'random_seed', 'response_format', 'tools', 'tool_choice', 'presence_penalty',
  'frequency_penalty', 'n', 'prediction', 'parallel_tool_calls', 'prompt_mode',
  'safe_prompt', 'reasoning_effort', 'prompt_cache_key', 'guardrails', 'logprobs',
  // Listed on docs.mistral.ai/api/endpoint/chat (checked 2026-12-20).
  'min_tokens', 'repetition_penalty', 'service_tier', 'top_k', 'top_logprobs',
  'prompt_logprobs', 'top_prompt_logprobs', 'watermarking',
]);

const MISTRAL_MESSAGE_KEYS = new Set(['role', 'content', 'tool_calls', 'tool_call_id', 'name', 'prefix']);

function adaptMistralMessage(msg) {
  const out = {};
  for (const [k, v] of Object.entries(msg)) {
    if (MISTRAL_MESSAGE_KEYS.has(k)) out[k] = v;
  }
  // OpenAI "developer" role is the newer name for "system".
  if (out.role === 'developer') out.role = 'system';
  // Assistant turns that only carry tool calls may have content: null.
  if (out.role === 'assistant' && out.content == null) out.content = '';
  // "name" is only meaningful on tool results for Mistral.
  if (out.role !== 'tool') delete out.name;
  return out;
}

export function adaptMistral(body) {
  const src = { ...body };
  if (src.max_completion_tokens != null && src.max_tokens == null) src.max_tokens = src.max_completion_tokens;
  if (src.seed != null && src.random_seed == null) src.random_seed = src.seed;

  const out = {};
  const dropped = [];
  for (const [k, v] of Object.entries(src)) {
    if (k === 'max_completion_tokens' || k === 'seed') continue;
    if (MISTRAL_ALLOWED.has(k)) out[k] = v;
    else dropped.push(k);
  }
  if (Array.isArray(out.messages)) out.messages = out.messages.map(adaptMistralMessage);
  // Reasoning models reject any temperature other than 1.0 when
  // reasoning_effort is set ("temperature is controlled by reasoning_effort").
  // VS Code sends one by default, so drop it.
  if (out.reasoning_effort != null && out.temperature != null && out.temperature !== 1) {
    delete out.temperature;
    dropped.push('temperature');
  }
  return { body: out, dropped };
}

export function adaptRequest(dialect, body) {
  if (dialect === 'mistral') return adaptMistral(body);
  return { body, dropped: [] };
}
