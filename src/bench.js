/**
 * Phase-0 benchmark: send the same Cursor-shaped request to each model through
 * a running Vela gateway and record whether visible text comes back.
 */

export const DEFAULT_PROMPT =
  'Write a TypeScript function `slugify(text: string)` that handles Italian accents, with 3 usage examples.';

/** Body shaped like the requests Cursor sends (OpenAI-only fields included on purpose). */
export function cursorLikeBody(model, prompt, maxTokens = 800) {
  return {
    model,
    stream: true,
    user: 'vela-bench',
    stream_options: { include_usage: true },
    max_completion_tokens: maxTokens,
    messages: [
      { role: 'developer', content: 'You are a concise senior engineer. Answer with code first.' },
      { role: 'user', content: prompt },
    ],
  };
}

function textOf(delta) {
  if (typeof delta?.content === 'string') return delta.content;
  if (Array.isArray(delta?.content)) {
    return delta.content.filter((p) => p.type === 'text').map((p) => p.text || '').join('');
  }
  return '';
}

/**
 * @returns {Promise<object>} one result row
 */
export async function benchModel({ baseUrl, token, model, prompt = DEFAULT_PROMPT, maxTokens = 800, timeoutMs = 120000 }) {
  const row = {
    model, status: null, ok: false, ttftMs: null, totalMs: null,
    visibleChars: 0, reasoningChars: 0, arrayContent: false,
    tokensIn: null, tokensOut: null, finishReason: null, error: null, preview: '',
  };
  const started = Date.now();
  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(cursorLikeBody(model, prompt, maxTokens)),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    row.error = err.message;
    row.totalMs = Date.now() - started;
    return row;
  }
  row.status = res.status;
  if (!res.ok) {
    row.error = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
    row.totalMs = Date.now() - started;
    return row;
  }

  let buffer = '';
  let text = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:') || line === 'data: [DONE]') continue;
      let data;
      try { data = JSON.parse(line.slice(5)); } catch { continue; }
      if (data.usage) {
        row.tokensIn = data.usage.prompt_tokens ?? row.tokensIn;
        row.tokensOut = data.usage.completion_tokens ?? row.tokensOut;
      }
      if (data.choices?.[0]?.finish_reason) row.finishReason = data.choices[0].finish_reason;
      const delta = data.choices?.[0]?.delta;
      if (!delta) continue;
      if (Array.isArray(delta.content)) row.arrayContent = true;
      const piece = textOf(delta);
      if (piece && row.ttftMs === null) row.ttftMs = Date.now() - started;
      text += piece;
      if (typeof delta.reasoning_content === 'string') row.reasoningChars += delta.reasoning_content.length;
    }
  }
  row.totalMs = Date.now() - started;
  row.visibleChars = text.length;
  row.ok = text.trim().length > 0;
  row.preview = text.trim().replace(/\s+/g, ' ').slice(0, 120);
  return row;
}

export function toMarkdown(rows, meta) {
  const lines = [
    `# Bench ${meta.date}`,
    '',
    `- Vela: ${meta.version}`,
    `- Gateway: ${meta.baseUrl}`,
    `- Prompt: ${meta.prompt}`,
    `- Max output tokens: ${meta.maxTokens ?? 800}`,
    '- Request shape: Cursor-like (developer role, `user`, `stream_options`, `max_completion_tokens`, streaming)',
    '',
    '| Model | HTTP | Visible text | TTFT | Total | Tokens in/out | Finish | Reasoning chars | Array content | Error / preview |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const tok = r.tokensIn != null ? `${r.tokensIn}/${r.tokensOut}` : '—';
    const note = r.error ? `**${r.error}**` : r.preview.replace(/\|/g, '\\|');
    lines.push(`| \`${r.model}\` | ${r.status ?? '—'} | ${r.ok ? 'yes' : '**no**'} (${r.visibleChars}) | ${r.ttftMs ?? '—'} ms | ${r.totalMs} ms | ${tok} | ${r.finishReason ?? '—'} | ${r.reasoningChars} | ${r.arrayContent ? 'yes (not flattened!)' : 'no'} | ${note} |`);
  }
  lines.push('', 'Visible text = what an editor like Cursor would display. "Array content" should always be "no" when going through Vela.', '');
  return lines.join('\n');
}
