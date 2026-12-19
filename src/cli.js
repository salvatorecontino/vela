#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { loadDotEnv, loadConfig } from './config.js';
import { createServer } from './server.js';

const [cmd = 'start', ...args] = process.argv.slice(2);

function port() { return Number(process.env.VELA_PORT || 8787); }
function host() { return process.env.VELA_HOST || '127.0.0.1'; }

function init() {
  if (existsSync('.env')) {
    console.log('.env already exists, leaving it untouched.');
    return;
  }
  const token = `vela_${randomBytes(24).toString('base64url')}`;
  writeFileSync('.env', [
    '# Your Mistral API key (console.mistral.ai -> API Keys)',
    'MISTRAL_API_KEY=',
    '',
    '# Token editors must send as their "API key". Keep it secret.',
    `VELA_TOKEN=${token}`,
    '',
    'VELA_PORT=8787',
    'VELA_HOST=127.0.0.1',
    '',
    '# Log the shape of every incoming request (set 0 to silence)',
    'VELA_DEBUG=1',
    '',
  ].join('\n'), { mode: 0o600 });
  console.log('Created .env with a fresh VELA_TOKEN. Now paste your Mistral key into MISTRAL_API_KEY.');
}

function start() {
  const config = loadConfig();
  const token = process.env.VELA_TOKEN;
  if (!token && process.env.VELA_ALLOW_NO_AUTH !== '1') {
    console.error('VELA_TOKEN is not set. Run "npm run init" first (or set VELA_ALLOW_NO_AUTH=1 for local-only tests).');
    process.exit(1);
  }
  const server = createServer(config, { token });
  server.listen(port(), host(), () => {
    console.log(`[vela] listening on http://${host()}:${port()}/v1`);
    console.log(`[vela] models: ${config.models.map((m) => m.id).join(', ')}`);
  });
}

async function doctor() {
  let ok = true;
  const line = (good, msg) => { console.log(`${good ? 'OK  ' : 'FAIL'}  ${msg}`); if (!good) ok = false; };

  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 20, `Node ${process.versions.node} (needs >= 20)`);
  line(Boolean(process.env.VELA_TOKEN), 'VELA_TOKEN is set');

  let config;
  try { config = loadConfig(); line(true, 'vela.config.json is valid'); }
  catch (err) { line(false, err.message); return process.exit(1); }

  for (const [name, p] of Object.entries(config.providers)) {
    const headers = {};
    if (p.apiKeyEnv) {
      if (!process.env[p.apiKeyEnv]) { line(false, `${name}: ${p.apiKeyEnv} is empty`); continue; }
      headers.authorization = `Bearer ${process.env[p.apiKeyEnv]}`;
    }
    try {
      const r = await fetch(`${p.baseUrl}/models`, { headers, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { line(false, `${name}: GET /models returned ${r.status} ${(await r.text()).slice(0, 200)}`); continue; }
      const available = new Set(((await r.json()).data || []).map((m) => m.id));
      line(true, `${name}: reachable, ${available.size} models available`);
      for (const m of config.models.filter((x) => x.provider === name)) {
        line(available.has(m.model), `  ${m.id} -> ${m.model}${available.has(m.model) ? '' : ' (not in your account list: fix the name in vela.config.json)'}`);
      }
    } catch (err) {
      const optional = p.dialect !== 'mistral';
      console.log(`${optional ? 'SKIP' : 'FAIL'}  ${name}: not reachable at ${p.baseUrl} (${err.message})`);
      if (!optional) ok = false;
    }
  }
  console.log(ok ? '\nAll good. Run "npm start".' : '\nSome checks failed, see above.');
  process.exit(ok ? 0 : 1);
}

async function smoke() {
  const model = args[0] || 'mistral-5-flash';
  const url = `http://127.0.0.1:${port()}/v1/chat/completions`;
  console.log(`POST ${url} model=${model} (stream)`);
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.VELA_TOKEN}` },
    body: JSON.stringify({
      model,
      stream: true,
      max_completion_tokens: 200,
      messages: [
        { role: 'developer', content: 'You are a terse senior engineer.' },
        { role: 'user', content: 'Write a one-line TypeScript function that reverses a string.' },
      ],
    }),
  });
  if (!r.ok) { console.error(`HTTP ${r.status}: ${await r.text()}`); process.exit(1); }
  let buffer = '';
  for await (const chunk of r.body) {
    buffer += Buffer.from(chunk).toString('utf8');
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const lineText = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!lineText.startsWith('data:') || lineText === 'data: [DONE]') continue;
      try {
        const delta = JSON.parse(lineText.slice(5)).choices?.[0]?.delta?.content;
        if (typeof delta === 'string') process.stdout.write(delta);
        // Reasoning models may stream content as typed parts.
        else if (Array.isArray(delta)) {
          for (const part of delta) if (part.type === 'text' && part.text) process.stdout.write(part.text);
        }
      } catch { /* ignore partial lines */ }
    }
  }
  console.log('\n\nSmoke test passed.');
}

loadDotEnv();
const commands = { init, start, doctor, smoke };
if (!commands[cmd]) {
  console.error(`Unknown command "${cmd}". Use: init | start | doctor | smoke [model]`);
  process.exit(1);
}
await commands[cmd]();
