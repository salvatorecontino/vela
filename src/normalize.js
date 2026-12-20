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

/**
 * Agent-style status lines some models put before the answer when they follow
 * an editor's agent prompt ("DONE", "REVIEW: ...", "BLOCKED: ...").
 */
const STATUS_PREFIX = /^\s*(?:\*\*)?(?:DONE|REVIEW|BLOCKED)(?:\*\*)?(?:[ \t]*:[^\n]*)?[ \t]*\n+/;
const STATUS_WORD = /^\s*(?:\*\*)?(?:DONE|REVIEW|BLOCKED)\b/;

/** Returns { text, stripped } with a leading status line removed. */
export function stripStatusPrefix(text) {
  const m = STATUS_PREFIX.exec(text);
  return m ? { text: text.slice(m[0].length), stripped: true } : { text, stripped: false };
}

export function normalizeJsonBody(text, { stripPrefix = false } = {}) {
  let data;
  try { data = JSON.parse(text); } catch { return { text, changed: false, strippedPrefix: false }; }
  let changed = false;
  let strippedPrefix = false;
  for (const c of data.choices || []) {
    changed = flattenContent(c.message) || changed;
    if (stripPrefix && typeof c.message?.content === 'string') {
      const r = stripStatusPrefix(c.message.content);
      if (r.stripped) { c.message.content = r.text; strippedPrefix = true; }
    }
  }
  return changed || strippedPrefix
    ? { text: JSON.stringify(data), changed, strippedPrefix }
    : { text, changed, strippedPrefix };
}

/**
 * Stateful SSE line rewriter. Feed raw chunks, get rewritten text back.
 * Only complete lines are rewritten; partial lines are buffered.
 */
export function createSseNormalizer({ flatten = true, stripPrefix = false } = {}) {
  let buffer = '';
  let changed = false;
  let strippedPrefix = false;
  // Prefix handling: hold back content until we know whether it starts with a status line.
  let decided = !stripPrefix;
  let pending = '';
  let trimNext = false; // after a stripped prefix, drop blank lines that arrive in later chunks

  function decide(force) {
    if (decided) return null;
    const firstLineDone = pending.includes('\n');
    const clearlyNotStatus = pending.trim().length > 0 && !STATUS_WORD.test(pending) && pending.trimStart().length >= 8;
    if (!force && !firstLineDone && !clearlyNotStatus && pending.length < 200) return null;
    decided = true;
    const r = stripStatusPrefix(pending);
    pending = '';
    if (!r.stripped) return r.text;
    strippedPrefix = true;
    const text = r.text.replace(/^\s+/, '');
    trimNext = text.length === 0;
    return text;
  }

  function rewriteLine(line) {
    if (!line.startsWith('data:')) return line;
    const payload = line.slice(5).trim();
    if (!payload) return line;
    if (payload === '[DONE]') {
      const rest = decide(true);
      return rest ? `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: rest } }] })}\n\n${line}` : line;
    }
    let data;
    try { data = JSON.parse(payload); } catch { return line; }
    let touched = false;
    for (const c of data.choices || []) {
      if (flatten && flattenContent(c.delta)) { touched = true; changed = true; }
      if (decided && trimNext && (c.index ?? 0) === 0 && typeof c.delta?.content === 'string') {
        const t = c.delta.content.replace(/^\s+/, '');
        if (t.length) trimNext = false;
        if (t !== c.delta.content) { c.delta.content = t; touched = true; }
      } else if (!decided && (c.index ?? 0) === 0 && typeof c.delta?.content === 'string') {
        pending += c.delta.content;
        const out = decide(Boolean(c.finish_reason));
        c.delta.content = out ?? '';
        touched = true;
      } else if (!decided && (c.index ?? 0) === 0 && c.finish_reason) {
        const out = decide(true);
        if (out) { c.delta = { ...(c.delta || {}), content: out }; touched = true; }
      }
    }
    return touched ? `data: ${JSON.stringify(data)}` : line;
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
      let out = rest ? rewriteLine(rest) : '';
      const leftover = decide(true);
      if (leftover) out += `\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: { content: leftover } }] })}\n\n`;
      return out;
    },
    get changed() { return changed; },
    get strippedPrefix() { return strippedPrefix; },
  };
}

/**
 * Collects tool-call function names from an SSE stream or a JSON body
 * (OpenAI shape: choices[].delta.tool_calls[].function.name or message.tool_calls).
 */
export function createToolCallScanner() {
  let buffer = '';
  const seen = new Set();
  const counts = new Map();
  const take = (data) => {
    for (const c of data?.choices || []) {
      const list = c.delta?.tool_calls || c.message?.tool_calls || [];
      list.forEach((tc, i) => {
        const name = tc?.function?.name;
        if (!name) return;
        const key = `${c.index ?? 0}:${tc.id ?? tc.index ?? i}`;
        if (seen.has(key)) return;
        seen.add(key);
        counts.set(name, (counts.get(name) || 0) + 1);
      });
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
    get names() { return [...counts.keys()]; },
    get summary() { return formatCounts([...counts.entries()]); },
  };
}

/** ["Read","Read","Glob"] or [["Read",2],["Glob",1]] -> "Read×2,Glob" */
export function formatCounts(input) {
  const entries = Array.isArray(input[0]) ? input : Object.entries(
    input.reduce((acc, n) => { acc[n] = (acc[n] || 0) + 1; return acc; }, {}),
  );
  return entries.map(([n, k]) => (k > 1 ? `${n}×${k}` : n)).join(',');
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
