/**
 * Response normalizer for providers that return message content as an array
 * of typed parts (Mistral reasoning models: [{type:"thinking",...},{type:"text",...}]).
 * Editors like Cursor expect `content` to be a plain string, so we flatten text
 * parts into `content` and move thinking into `reasoning_content`.
 */

function partsToText(parts, wanted) {
  let out = '';
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (wanted === 'text' && p.type === 'text' && typeof p.text === 'string') out += p.text;
    if (wanted === 'thinking' && p.type === 'thinking') {
      const t = p.thinking;
      if (typeof t === 'string') out += t;
      else if (Array.isArray(t)) out += partsToText(t, 'text');
    }
  }
  return out;
}

/** Mutates a message or delta object in place. Returns true if it changed. */
export function flattenContent(obj) {
  if (!obj || !Array.isArray(obj.content)) return false;
  const parts = obj.content;
  const thinking = partsToText(parts, 'thinking');
  obj.content = partsToText(parts, 'text');
  if (thinking) obj.reasoning_content = (obj.reasoning_content || '') + thinking;
  return true;
}

export function normalizeJsonBody(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { text, changed: false }; }
  let changed = false;
  for (const c of data.choices || []) changed = flattenContent(c.message) || changed;
  return changed ? { text: JSON.stringify(data), changed } : { text, changed };
}

/**
 * Stateful SSE line rewriter. Feed raw chunks, get rewritten text back.
 * Only complete lines are rewritten; partial lines are buffered.
 */
export function createSseNormalizer() {
  let buffer = '';
  let changed = false;

  function rewriteLine(line) {
    if (!line.startsWith('data:')) return line;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return line;
    let data;
    try { data = JSON.parse(payload); } catch { return line; }
    let touched = false;
    for (const c of data.choices || []) touched = flattenContent(c.delta) || touched;
    if (!touched) return line;
    changed = true;
    return `data: ${JSON.stringify(data)}`;
  }

  return {
    push(chunk) {
      buffer += chunk;
      const lastNl = buffer.lastIndexOf('\n');
      if (lastNl === -1) return '';
      const complete = buffer.slice(0, lastNl + 1);
      buffer = buffer.slice(lastNl + 1);
      return complete.split('\n').map((l) => rewriteLine(l.replace(/\r$/, ''))).join('\n');
    },
    flush() {
      const rest = buffer;
      buffer = '';
      return rest ? rewriteLine(rest) : '';
    },
    get changed() { return changed; },
  };
}

/**
 * Collects tool-call function names from an SSE stream or a JSON body
 * (OpenAI shape: choices[].delta.tool_calls[].function.name or message.tool_calls).
 */
export function createToolCallScanner() {
  let buffer = '';
  const names = [];
  const take = (data) => {
    for (const c of data?.choices || []) {
      for (const tc of (c.delta?.tool_calls || c.message?.tool_calls || [])) {
        const n = tc?.function?.name;
        if (n && !names.includes(n)) names.push(n);
      }
    }
  };
  return {
    push(text) {
      buffer += text;
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:') || !line.includes('tool_calls')) continue;
        try { take(JSON.parse(line.slice(5))); } catch { /* partial or non-JSON */ }
      }
    },
    finishJson(text) {
      if (!text.includes('tool_calls')) return;
      try { take(JSON.parse(text)); } catch { /* not JSON */ }
    },
    get names() { return names; },
  };
}

/** Names of tools whose results the editor is sending back in this request. */
export function toolResultsInRequest(messages) {
  if (!Array.isArray(messages)) return [];
  const byId = new Map();
  for (const m of messages) {
    for (const tc of m?.tool_calls || []) if (tc?.id) byId.set(tc.id, tc.function?.name);
  }
  // Only the trailing tool messages belong to this turn.
  const out = [];
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role === 'tool'; i--) {
    const n = byId.get(messages[i].tool_call_id) || messages[i].name || '?';
    out.unshift(n);
  }
  return out;
}
