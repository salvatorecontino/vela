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
