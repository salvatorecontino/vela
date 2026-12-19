#!/usr/bin/env node
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { loadDotEnv, loadConfig } from './config.js';
import { createServer } from './server.js';
import { benchModel, toMarkdown, DEFAULT_PROMPT } from './bench.js';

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
  const model = args[0] || 'mistral-5-0-flash';
  const baseUrl = `http://127.0.0.1:${port()}/v1`;
  console.log(`POST ${baseUrl}/chat/completions model=${model} (stream, Cursor-like body)`);
  const r = await benchModel({
    baseUrl, token: process.env.VELA_TOKEN, model,
    prompt: 'Write a one-line TypeScript function that reverses a string.',
  });
  if (r.ok) {
    console.log(r.preview);
    console.log(`\nSmoke test passed: ${r.visibleChars} visible chars, ${r.reasoningChars} reasoning chars, ${r.totalMs}ms.`);
    return;
  }
  console.error(`Smoke test FAILED: HTTP ${r.status ?? '-'} ${r.error ?? 'no visible text'}` +
    (r.reasoningChars ? ` (${r.reasoningChars} reasoning chars: the model may have spent its token budget thinking)` : ''));
  process.exit(1);
}

async function bench() {
  const config = loadConfig();
  const models = args.filter((a) => !a.startsWith('--'));
  const list = models.length ? models : config.models.map((m) => m.id);
  const promptArg = args.find((a) => a.startsWith('--prompt='));
  const prompt = promptArg ? promptArg.slice(9) : DEFAULT_PROMPT;
  const maxArg = args.find((a) => a.startsWith('--max-tokens='));
  const maxTokens = maxArg ? Number(maxArg.slice(13)) : 800;
  const baseUrl = `http://127.0.0.1:${port()}/v1`;
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;

  try { await fetch(`${baseUrl.replace(/\/v1$/, '')}/health`, { signal: AbortSignal.timeout(3000) }); }
  catch { console.error(`Vela is not running on ${baseUrl}. Start it with "npm start" in another terminal.`); process.exit(1); }

  const rows = [];
  for (const model of list) {
    process.stdout.write(`${model.padEnd(24)} `);
    const r = await benchModel({ baseUrl, token: process.env.VELA_TOKEN, model, prompt, maxTokens });
    rows.push(r);
    const extra = `out ${r.tokensOut ?? '?'}/${maxTokens} tok  reasoning ${r.reasoningChars} chars  finish ${r.finishReason ?? '?'}`;
    console.log(r.ok
      ? `OK   ${r.status}  ttft ${r.ttftMs}ms  total ${r.totalMs}ms  ${r.visibleChars} chars  ${extra}${r.arrayContent ? '  ARRAY CONTENT!' : ''}`
      : `FAIL ${r.status ?? '-'}  ${r.error ?? 'no visible text'}  ${extra}`);
  }

  const date = new Date().toISOString().replace(/:/g, '-').slice(0, 16);
  const dir = 'docs/experiments/results';
  mkdirSync(dir, { recursive: true });
  const md = toMarkdown(rows, { date, version, baseUrl, prompt, maxTokens });
  writeFileSync(`${dir}/bench-${date}.md`, md);
  writeFileSync(`${dir}/bench-${date}.json`, JSON.stringify({ date, version, prompt, maxTokens, rows }, null, 2));
  console.log(`\nSaved ${dir}/bench-${date}.md and .json`);
  process.exit(rows.every((r) => r.ok) ? 0 : 1);
}

loadDotEnv();
const commands = { init, start, doctor, smoke, bench };
if (!commands[cmd]) {
  console.error(`Unknown command "${cmd}". Use: init | start | doctor | smoke [model] | bench [models...] [--prompt=...] [--max-tokens=N]`);
  process.exit(1);
}
await commands[cmd]();
