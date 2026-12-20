import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { validateConfig } from '../src/config.js';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { createServer, createHandler } from '../src/server.js';

const TOKEN = 'test-token';
const calls = [];
let mistral, ollama, gateway, base, testConfig;

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}

function mockUpstream(name) {
  return http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ name, url: req.url, auth: req.headers.authorization, body });
      if (body?.model === 'force-422') {
        res.writeHead(422, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ detail: 'Extra inputs are not permitted' }));
      }
      if (body?.model === 'stall' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'partial answer' } }] })}\n\n`);
        return; // never ends
      }
      if (body?.model === 'broken' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'partial answer' } }] })}\n\n`);
        setTimeout(() => res.socket.destroy(), 20);
        return;
      }
      if (body?.model === 'early-close' && body.stream) {
        // finish_reason arrives, then the provider is slow to send usage and [DONE].
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'done' }, finish_reason: 'stop' }] })}\n\n`);
        const t = setTimeout(() => res.end('data: [DONE]\n\n'), 2000);
        res.on('close', () => clearTimeout(t));
        return;
      }
      if (body?.model === 'drip' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        let n = 0;
        const t = setInterval(() => {
          if (res.destroyed) return clearInterval(t);
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: `chunk${n} ` } }] })}\n\n`);
          if (++n === 10) { clearInterval(t); res.end('data: [DONE]\n\n'); }
        }, 50);
        return;
      }
      if (body?.model === 'statusy' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const piece of ['DO', 'NE\n', '\nHello ', 'world']) {
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`);
        }
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (body?.model === 'statusy') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'REVIEW: diff proposto; sono in Ask mode.\n\nEcco il diff.' } }] }));
      }
      if (body?.model === 'plain-status') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Il DONE del giorno' } }] })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      if (body?.model === 'slow') {
        setTimeout(() => { if (!res.destroyed) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); } }, 400);
        return;
      }
      if (body?.model === 'tooler' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const tc = (i, name) => ({ index: i, id: `call_${i}`, type: 'function', function: { name, arguments: '{}' } });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [tc(0, 'read_file')] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [tc(1, 'grep_search')] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [tc(2, 'read_file')] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 2, function: { arguments: '{"path":"x"}' } }] } }] })}\n\n`);
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      if (body?.model === 'reasoner' && body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const think = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] }] } }] })}\n\n`;
        const answer = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: [{ type: 'text', text: 'Ciao è ok' }] } }] })}\n\n`;
        // split the second event mid-line (and mid multibyte char) to test buffering
        const buf = Buffer.from(answer);
        res.write(think);
        res.write(buf.subarray(0, 50));
        setTimeout(() => { res.write(buf.subarray(50)); res.end('data: [DONE]\n\n'); }, 10);
        return;
      }
      if (body?.model === 'reasoner') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: [
          { type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] }, { type: 'text', text: 'final' }] } }] }));
      }
      if (body?.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunks = ['Hel', 'lo'];
        chunks.forEach((c, i) => {
          setTimeout(() => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`), i * 10);
        });
        setTimeout(() => {
          res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } })}\n\n`);
          res.end('data: [DONE]\n\n');
        }, 40);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: `from ${name}` }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 3 },
      }));
    });
  });
}

const logs = [];

before(async () => {
  mistral = mockUpstream('mistral');
  ollama = mockUpstream('ollama');
  const mPort = await listen(mistral);
  const oPort = await listen(ollama);
  process.env.TEST_MISTRAL_KEY = 'sk-mistral-test';
  const config = validateConfig({
    providers: {
      mistral: { baseUrl: `http://127.0.0.1:${mPort}/v1/`, apiKeyEnv: 'TEST_MISTRAL_KEY', dialect: 'mistral' },
      ollama: { baseUrl: `http://127.0.0.1:${oPort}/v1`, dialect: 'openai' },
      clean: { baseUrl: `http://127.0.0.1:${mPort}/v1`, dialect: 'mistral', stripStatusPrefix: true },
    },
    models: [
      { id: 'mistral-5-flash', provider: 'mistral', model: 'mistral-5-0-flash' },
      { id: 'local-coder', provider: 'ollama', model: 'qwen2.5-coder:7b' },
      { id: 'force-422', provider: 'mistral' },
      { id: 'reasoner', provider: 'mistral' },
      { id: 'slow', provider: 'mistral' },
      { id: 'early-close', provider: 'mistral' },
      { id: 'tooler', provider: 'mistral' },
      { id: 'drip', provider: 'mistral' },
      { id: 'stall', provider: 'mistral' },
      { id: 'broken', provider: 'mistral' },
      { id: 'statusy', provider: 'clean' },
      { id: 'plain-status', provider: 'clean' },
      { id: 'flash-low', provider: 'mistral', model: 'mistral-5-0-flash', params: { reasoning_effort: 'low', temperature: 0.2 } },
    ],
    routes: [{ prefix: 'devstral-', provider: 'mistral' }],
  });
  testConfig = config;
  gateway = createServer(config, { token: TOKEN, log: (l) => logs.push(l) });
  base = `http://127.0.0.1:${await listen(gateway)}`;
});

after(() => { gateway.close(); mistral.close(); ollama.close(); });

const post = (path, body, token = TOKEN) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});

test('rejects requests without the gateway token', async () => {
  const r = await post('/v1/chat/completions', { model: 'mistral-5-flash', messages: [] }, null);
  assert.equal(r.status, 401);
  const r2 = await post('/v1/chat/completions', { model: 'mistral-5-flash', messages: [] }, 'wrong');
  assert.equal(r2.status, 401);
});

test('health needs no token', async () => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.status, 200);
});

test('lists configured models', async () => {
  const r = await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${TOKEN}` } });
  const ids = (await r.json()).data.map((m) => m.id);
  assert.deepEqual(ids, ['mistral-5-flash', 'local-coder', 'force-422', 'reasoner', 'slow', 'early-close', 'tooler', 'drip', 'stall', 'broken', 'statusy', 'plain-status', 'flash-low']);
});

test('routes to Mistral with its key and sanitizes the OpenAI body', async () => {
  calls.length = 0;
  const r = await post('/v1/chat/completions', {
    model: 'mistral-5-flash',
    max_completion_tokens: 100,
    seed: 7,
    stream_options: { include_usage: true },
    store: false,
    user: 'cursor-user',
    reasoning_effort: 'high',
    tool_choice: 'required',
    messages: [
      { role: 'developer', content: 'be terse' },
      { role: 'user', content: 'hi', name: 'sal' },
      { role: 'assistant', content: null, refusal: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'f', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a', name: 'f', content: '{}' },
    ],
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).choices[0].message.content, 'from mistral');

  const call = calls.at(-1);
  assert.equal(call.name, 'mistral');
  assert.equal(call.url, '/v1/chat/completions');
  assert.equal(call.auth, 'Bearer sk-mistral-test');
  assert.equal(call.body.model, 'mistral-5-0-flash');
  assert.equal(call.body.max_tokens, 100);
  assert.equal(call.body.random_seed, 7);
  assert.equal(call.body.reasoning_effort, 'high');
  assert.equal(call.body.tool_choice, 'required');
  for (const k of ['max_completion_tokens', 'seed', 'stream_options', 'store', 'user']) {
    assert.equal(k in call.body, false, `${k} should be dropped`);
  }
  const [sys, usr, asst, tool] = call.body.messages;
  assert.equal(sys.role, 'system');
  assert.equal('name' in usr, false);
  assert.equal(asst.content, '');
  assert.equal('refusal' in asst, false);
  assert.equal(tool.name, 'f');
  assert.match(logs.at(-1), /dropped=stream_options,store,user/);
  assert.match(logs.at(-1), /tokens in=5 out=3/);
});

test('also works without the /v1 prefix', async () => {
  const r = await post('/chat/completions', { model: 'mistral-5-flash', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.status, 200);
});

test('prefix routes pass the model name through', async () => {
  calls.length = 0;
  await post('/v1/chat/completions', { model: 'devstral-small-latest', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(calls.at(-1).name, 'mistral');
  assert.equal(calls.at(-1).body.model, 'devstral-small-latest');
});

test('openai dialect (Ollama) is forwarded untouched, without auth', async () => {
  calls.length = 0;
  const body = { model: 'ollama/llama3.2:3b', stream_options: { include_usage: true }, messages: [{ role: 'developer', content: 'x' }] };
  const r = await post('/v1/chat/completions', body);
  assert.equal(r.status, 200);
  const call = calls.at(-1);
  assert.equal(call.name, 'ollama');
  assert.equal(call.auth, undefined);
  assert.equal(call.body.model, 'llama3.2:3b');
  assert.deepEqual(call.body.stream_options, { include_usage: true });
  assert.equal(call.body.messages[0].role, 'developer');
});

test('unknown models get a clear OpenAI-style 404', async () => {
  const r = await post('/v1/chat/completions', { model: 'gpt-5.6-luna', messages: [] });
  assert.equal(r.status, 404);
  const err = (await r.json()).error;
  assert.equal(err.code, 'model_not_found');
  assert.match(err.message, /Override OpenAI Base URL/);
});

test('streams SSE through intact and logs usage', async () => {
  const r = await post('/v1/chat/completions', { model: 'mistral-5-flash', stream: true, messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const text = await r.text();
  const content = text.split('\n').filter((l) => l.startsWith('data: {'))
    .map((l) => JSON.parse(l.slice(6)).choices[0]?.delta?.content ?? '').join('');
  assert.equal(content, 'Hello');
  assert.ok(text.trim().endsWith('data: [DONE]'));
  await new Promise((r2) => setTimeout(r2, 20));
  assert.match(logs.at(-1), /stream .*tokens in=12 out=2/);
});

test('upstream errors keep their status', async () => {
  const r = await post('/v1/chat/completions', { model: 'force-422', messages: [] });
  assert.equal(r.status, 422);
  assert.match(logs.at(-1), /error=.*Extra inputs/);
});

test('invalid JSON is a 400', async () => {
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{nope',
  });
  assert.equal(r.status, 400);
});

test('flattens Mistral content parts in streams (thinking -> reasoning_content)', async () => {
  const r = await post('/v1/chat/completions', { model: 'reasoner', stream: true, messages: [{ role: 'user', content: 'x' }] });
  const events = (await r.text()).split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)));
  const deltas = events.map((e) => e.choices[0].delta);
  assert.ok(deltas.every((d) => typeof d.content === 'string'));
  assert.equal(deltas.map((d) => d.content).join(''), 'Ciao è ok');
  assert.equal(deltas[0].reasoning_content, 'hmm');
  await new Promise((r2) => setTimeout(r2, 20));
  assert.match(logs.at(-1), /flattened content parts/);
});

test('flattens Mistral content parts in JSON responses', async () => {
  const r = await post('/v1/chat/completions', { model: 'reasoner', messages: [{ role: 'user', content: 'x' }] });
  const msg = (await r.json()).choices[0].message;
  assert.equal(msg.content, 'final');
  assert.equal(msg.reasoning_content, 'hmm');
});

test('bench: Cursor-like request through Vela yields visible text and flattened content', async () => {
  const { benchModel, toMarkdown } = await import('../src/bench.js');
  const ok = await benchModel({ baseUrl: `${base}/v1`, token: TOKEN, model: 'reasoner' });
  assert.equal(ok.status, 200);
  assert.equal(ok.ok, true);
  assert.equal(ok.arrayContent, false);
  assert.equal(ok.reasoningChars, 3);
  assert.equal(ok.preview, 'Ciao è ok');

  const fail = await benchModel({ baseUrl: `${base}/v1`, token: TOKEN, model: 'force-422' });
  assert.equal(fail.ok, false);
  assert.equal(fail.status, 422);

  const md = toMarkdown([ok, fail], { date: 'd', version: 'v', baseUrl: 'b', prompt: 'p' });
  assert.match(md, /`reasoner` \| 200 \| yes/);
  assert.match(md, /`force-422` \| 422 \| \*\*no\*\*/);
});

test('per-model params are applied, editor values win', async () => {
  calls.length = 0;
  await post('/v1/chat/completions', { model: 'flash-low', reasoning_effort: 'high', messages: [{ role: 'user', content: 'x' }] });
  const b = calls.at(-1).body;
  assert.equal(b.model, 'mistral-5-0-flash');
  assert.equal(b.reasoning_effort, 'high');
});

test('0.2.4: temperature is dropped when reasoning_effort is set (VS Code sends one)', async () => {
  calls.length = 0;
  await post('/v1/chat/completions', { model: 'flash-low', temperature: 0.1, top_p: 1, messages: [{ role: 'user', content: 'x' }] });
  const b = calls.at(-1).body;
  assert.equal(b.reasoning_effort, 'low');
  assert.equal('temperature' in b, false);
  assert.equal(b.top_p, 1);
  calls.length = 0;
  await post('/v1/chat/completions', { model: 'mistral-5-flash', temperature: 0.1, messages: [{ role: 'user', content: 'x' }] });
  assert.equal(calls.at(-1).body.temperature, 0.1);
});

test('401s are logged with the reason', async () => {
  await post('/v1/chat/completions', { model: 'mistral-5-flash', messages: [] }, 'wrong');
  assert.match(logs.at(-1), /401 .*rejected \(wrong token\)/);
  await post('/v1/chat/completions', { model: 'mistral-5-flash', messages: [] }, null);
  assert.match(logs.at(-1), /401 .*rejected \(no token\)/);
});

test('client cancellation is logged as cancelled, not 502', async () => {
  const ac = new AbortController();
  const p = fetch(`${base}/v1/chat/completions`, {
    method: 'POST', signal: ac.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ model: 'slow', messages: [{ role: 'user', content: 'x' }] }),
  }).catch(() => null);
  setTimeout(() => ac.abort(), 50);
  await p;
  await new Promise((r) => setTimeout(r, 100));
  assert.match(logs.at(-1), /cancelled by client .*slow/);
  assert.ok(!logs.some((l) => /502 slow/.test(l)));
});

test('tool calls in the response are logged by name', async () => {
  const r = await post('/v1/chat/completions', { model: 'tooler', stream: true, messages: [{ role: 'user', content: 'x' }] });
  await r.text();
  await new Promise((r2) => setTimeout(r2, 20));
  assert.match(logs.at(-1), /tool_calls=read_file×2,grep_search/);
});

test('debug log names the tool results the editor sends back', async () => {
  process.env.VELA_DEBUG = '1';
  try {
    await post('/v1/chat/completions', {
      model: 'mistral-5-flash',
      messages: [
        { role: 'user', content: 'x' },
        { role: 'assistant', content: null, tool_calls: [
          { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{}' } },
          { id: 'b', type: 'function', function: { name: 'grep_search', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'a', content: '...' },
        { role: 'tool', tool_call_id: 'b', content: '...' },
      ],
    });
    assert.ok(logs.some((l) => /\[vela:debug\] in .*tool_results=read_file,grep_search/.test(l)));
  } finally { delete process.env.VELA_DEBUG; }
});

test('0.2.3: non-object JSON bodies get a 400 and do not crash the gateway', async () => {
  for (const raw of ['null', '[]', '42', '"x"']) {
    const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: raw });
    assert.equal(r.status, 400, raw);
  }
  const bad = await post('/v1/chat/completions', { model: 'mistral-5-flash', messages: 'hi' });
  assert.equal(bad.status, 400);
  const alive = await fetch(`${base}/health`);
  assert.equal(alive.status, 200);
});

test('0.2.3: provider that never answers -> 504 after the upstream timeout', async () => {
  const lines = [];
  const g = createServer(testConfig, { token: TOKEN, log: (l) => lines.push(l), upstreamTimeoutMs: 100 });
  const port = await listen(g);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ model: 'slow', messages: [{ role: 'user', content: 'x' }] }),
    });
    assert.equal(r.status, 504);
    assert.equal((await r.json()).error.code, 'upstream_timeout');
    assert.match(lines.at(-1), /504 slow/);
  } finally { g.close(); }
});

test('0.2.3: stream that goes silent -> error event to the editor after the idle timeout', async () => {
  const lines = [];
  const g = createServer(testConfig, { token: TOKEN, log: (l) => lines.push(l), streamIdleTimeoutMs: 150 });
  const port = await listen(g);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ model: 'stall', stream: true, messages: [{ role: 'user', content: 'x' }] }),
    });
    const text = await r.text();
    assert.match(text, /partial answer/);
    assert.match(text, /"type":"upstream_error"/);
    assert.match(text, /"code":"upstream_timeout"/);
    assert.ok(text.trim().endsWith('data: [DONE]'));
    assert.match(lines.at(-1), /interrupted/);
  } finally { g.close(); }
});

test('0.2.3: upstream dying mid-stream is reported to the editor, not cut silently', async () => {
  const r = await post('/v1/chat/completions', { model: 'broken', stream: true, messages: [{ role: 'user', content: 'x' }] });
  const text = await r.text();
  assert.match(text, /partial answer/);
  assert.match(text, /"type":"upstream_error"/);
  await new Promise((r2) => setTimeout(r2, 20));
  assert.ok(logs.some((l) => /interrupted .*broken/.test(l) || /broken .*error=/.test(l)));
});

test('0.2.3: client leaving mid-stream is logged once as cancelled, never as success', async () => {
  const before = logs.length;
  const ac = new AbortController();
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', signal: ac.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ model: 'drip', stream: true, messages: [{ role: 'user', content: 'x' }] }),
  });
  const reader = r.body.getReader();
  await reader.read();
  ac.abort();
  await new Promise((r2) => setTimeout(r2, 700));
  const mine = logs.slice(before).filter((l) => l.includes('drip'));
  assert.equal(mine.length, 1, mine.join('\n'));
  assert.match(mine[0], /cancelled by client/);
});

test('0.2.3: status prefixes ("DONE", "REVIEW: ...") are stripped when enabled, even split across chunks', async () => {
  const r = await post('/v1/chat/completions', { model: 'statusy', stream: true, messages: [{ role: 'user', content: 'x' }] });
  const content = (await r.text()).split('\n').filter((l) => l.startsWith('data: {'))
    .map((l) => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('');
  assert.equal(content, 'Hello world');
  await new Promise((r2) => setTimeout(r2, 20));
  assert.match(logs.at(-1), /\(status prefix\)/);

  const j = await post('/v1/chat/completions', { model: 'statusy', messages: [{ role: 'user', content: 'x' }] });
  assert.equal((await j.json()).choices[0].message.content, 'Ecco il diff.');
});

test('0.2.3: normal text that merely contains DONE is left alone', async () => {
  const r = await post('/v1/chat/completions', { model: 'plain-status', stream: true, messages: [{ role: 'user', content: 'x' }] });
  const content = (await r.text()).split('\n').filter((l) => l.startsWith('data: {'))
    .map((l) => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('');
  assert.equal(content, 'Il DONE del giorno');
});

test('0.2.5: closing after finish_reason (VS Code) is a normal end, not a cancel', async () => {
  const ac = new AbortController();
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST', signal: ac.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ model: 'early-close', stream: true, messages: [{ role: 'user', content: 'x' }] }),
  });
  const reader = res.body.getReader();
  let text = '';
  while (!text.includes('finish_reason')) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  await new Promise((r) => setTimeout(r, 150));
  const line = logs.findLast((l) => /early-close/.test(l));
  assert.match(line, /^\[vela\] 200 \| early-close/);
  assert.match(line, /client closed after finish/);
  assert.ok(!/cancelled/.test(line));
});

// ---- 0.2.6 -------------------------------------------------------------

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`;
const upstreamResponse = (body) => ({ status: 200, ok: true, headers: new Headers({ 'content-type': 'text/event-stream' }), body });

test('0.2.6: Mistral parameters from the current docs pass through', async () => {
  calls.length = 0;
  await post('/v1/chat/completions', {
    model: 'mistral-5-flash', top_k: 40, min_tokens: 5, repetition_penalty: 1.1, service_tier: 'standard',
    messages: [{ role: 'user', content: 'x' }],
  });
  const b = calls.at(-1).body;
  assert.equal(b.top_k, 40);
  assert.equal(b.min_tokens, 5);
  assert.equal(b.repetition_penalty, 1.1);
  assert.equal(b.service_tier, 'standard');
});

test('0.2.6: a slow editor (backpressure) does not trigger the idle timeout', async () => {
  const lines = [];
  let pulls = 0;
  const g = createServer(testConfig, {
    token: TOKEN, log: (l) => lines.push(l), streamIdleTimeoutMs: 40,
    fetchImpl: async () => upstreamResponse(new ReadableStream({
      pull(c) {
        if (++pulls > 2000) return c.close();
        c.enqueue(new TextEncoder().encode(sse({ choices: [{ index: 0, delta: { content: 'x'.repeat(65536) } }] })));
      },
    })),
  });
  const port = await listen(g);
  const socket = net.connect(port, '127.0.0.1');
  try {
    await new Promise((r) => socket.once('connect', r));
    socket.pause(); // never read: the gateway's writes fill up and it must pause the provider
    const body = JSON.stringify({ model: 'mistral-5-flash', stream: true, messages: [] });
    socket.write(`POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${TOKEN}\r\n` +
      `Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(pulls > 1, 'provider produced data');
    assert.ok(pulls < 2000, 'provider was paused');
    assert.ok(!lines.some((l) => /interrupted|no data from provider/.test(l)), lines.join('\n'));
  } finally {
    socket.destroy();
    await new Promise((r) => setTimeout(r, 100));
    g.close();
  }
  assert.match(lines.at(-1), /cancelled by client/);
});

test('0.2.6: provider end racing a dead socket is logged as cancelled, not 200', async () => {
  const lines = [];
  let upstream;
  const handler = createHandler(testConfig, {
    token: TOKEN, log: (l) => lines.push(l),
    fetchImpl: async () => upstreamResponse(new ReadableStream({
      start(c) { upstream = c; c.enqueue(new TextEncoder().encode(sse({ choices: [{ index: 0, delta: { content: 'hi' } }] }))); },
    })),
  });
  const req = Object.assign(new EventEmitter(), {
    method: 'POST', url: '/v1/chat/completions', headers: { authorization: `Bearer ${TOKEN}` },
  });
  const res = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, writableFinished: false, headersSent: false,
    writeHead() { this.headersSent = true; },
    write() { return true; },
    end() { this.writableEnded = true; this.writableFinished = true; },
    destroy() { this.destroyed = true; },
  });
  handler(req, res);
  req.emit('data', Buffer.from(JSON.stringify({ model: 'mistral-5-flash', stream: true, messages: [] })));
  req.emit('end');
  for (let i = 0; i < 100 && !res.headersSent; i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
  // The socket dies first, the provider ends next, the response 'close' arrives last.
  res.destroyed = true;
  upstream.close();
  for (let i = 0; i < 20 && lines.length === 0; i++) await new Promise((r) => setImmediate(r));
  res.emit('close');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /cancelled by client/);
});

test('0.2.6: finish_reason split across chunks still counts as a normal end', async () => {
  const lines = [];
  const g = createServer(testConfig, {
    token: TOKEN, log: (l) => lines.push(l),
    fetchImpl: async () => {
      let t;
      return upstreamResponse(new ReadableStream({
        async start(c) {
          const enc = new TextEncoder();
          c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"done"},"finish_'));
          await new Promise((r) => setTimeout(r, 30));
          c.enqueue(enc.encode('reason":"stop"}]}\n\n'));
          t = setTimeout(() => c.close(), 2000);
        },
        cancel() { clearTimeout(t); },
      }));
    },
  });
  const port = await listen(g);
  const ac = new AbortController();
  const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', signal: ac.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ model: 'mistral-5-flash', stream: true, messages: [] }),
  });
  const reader = r.body.getReader();
  let text = '';
  while (!text.includes('finish_reason')) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  await new Promise((res) => setTimeout(res, 150));
  g.close();
  assert.match(lines.at(-1), /^\[vela\] 200 \|/);
  assert.match(lines.at(-1), /client closed after finish/);
});

// ---- 0.2.8 -------------------------------------------------------------

test('0.2.8: a client that leaves before the flush completes is logged as cancelled, not 200', async () => {
  const lines = [];
  let upstream;
  const handler = createHandler(testConfig, {
    token: TOKEN, log: (l) => lines.push(l),
    fetchImpl: async () => upstreamResponse(new ReadableStream({
      start(c) {
        upstream = c;
        c.enqueue(new TextEncoder().encode(sse({ choices: [{ index: 0, delta: { content: 'hi' } }] })));
      },
    })),
  });
  const req = Object.assign(new EventEmitter(), {
    method: 'POST', url: '/v1/chat/completions', headers: { authorization: `Bearer ${TOKEN}` },
  });
  // Realistic flush: end() sets writableEnded at once, but writableFinished and
  // 'finish' only when the bytes actually leave (here 30ms later, like a slow client
  // with a full kernel buffer). Destroying the socket first means no flush, no 'finish'.
  const res = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, writableFinished: false, headersSent: false,
    writeHead() { this.headersSent = true; },
    write() { return true; },
    end() {
      this.writableEnded = true;
      this.flushTimer = setTimeout(() => {
        if (this.destroyed) return;
        this.writableFinished = true;
        this.emit('finish');
      }, 30);
    },
    destroy() { this.destroyed = true; clearTimeout(this.flushTimer); },
  });
  handler(req, res);
  req.emit('data', Buffer.from(JSON.stringify({ model: 'mistral-5-flash', stream: true, messages: [] })));
  req.emit('end');
  for (let i = 0; i < 100 && !res.headersSent; i++) await new Promise((r) => setTimeout(r, 5));
  upstream.close();                            // provider ends: the gateway calls res.end()
  await new Promise((r) => setTimeout(r, 10));  // flush still pending
  res.destroyed = true;                         // the editor goes away mid-flush
  res.emit('close');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /cancelled by client/);
});
