import http from 'node:http';
import { Readable } from 'node:stream';
import { timingSafeEqual } from 'node:crypto';
import { resolveModel } from './config.js';
import { adaptRequest } from './dialects.js';
import { createSseNormalizer, normalizeJsonBody, createToolCallScanner, toolResultsInRequest } from './normalize.js';

const MAX_BODY_BYTES = 20 * 1024 * 1024; // images can be large

function sendJson(res, status, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function openAiError(res, status, message, type = 'invalid_request_error', code = null) {
  sendJson(res, status, { error: { message, type, code } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function tokenMatches(header, token) {
  const match = /^Bearer\s+(.+)$/i.exec(header || '');
  if (!match) return false;
  const a = Buffer.from(match[1].trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function extractUsage(text) {
  // Non-stream JSON, or the last SSE chunk that carries "usage".
  const idx = text.lastIndexOf('"usage"');
  if (idx === -1) return null;
  const m = /"prompt_tokens"\s*:\s*(\d+)[\s\S]*?"completion_tokens"\s*:\s*(\d+)/.exec(text.slice(idx));
  return m ? { in: Number(m[1]), out: Number(m[2]) } : null;
}

/**
 * @param {object} config parsed vela config
 * @param {object} [opts]
 * @param {string} [opts.token] required bearer token for clients (editors)
 * @param {(line: string) => void} [opts.log]
 * @param {typeof fetch} [opts.fetchImpl]
 */
export function createServer(config, opts = {}) {
  const log = opts.log ?? ((line) => console.log(line));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = opts.token;

  return http.createServer(async (req, res) => {
    const started = Date.now();
    // Accept both "/v1/chat/completions" and "/chat/completions".
    const path = (req.url || '/').split('?')[0].replace(/\/+$/, '').replace(/^\/v1(?=\/|$)/, '') || '/';

    if (req.method === 'GET' && path === '/health') {
      return sendJson(res, 200, { ok: true });
    }

    if (token && !tokenMatches(req.headers.authorization, token)) {
      const sent = /^Bearer\s+/i.test(req.headers.authorization || '') ? 'wrong token' : 'no token';
      log(`[vela] 401 ${req.method} ${path} rejected (${sent}): put VELA_TOKEN in the editor's API key field`);
      return openAiError(res, 401, 'Invalid or missing gateway token. Put VELA_TOKEN in your editor\'s API key field.', 'authentication_error');
    }

    if (req.method === 'GET' && path === '/models') {
      const ids = new Set(config.models.map((m) => m.id));
      return sendJson(res, 200, {
        object: 'list',
        data: [...ids].map((id) => ({ id, object: 'model', created: 0, owned_by: 'vela' })),
      });
    }

    if (req.method !== 'POST' || path !== '/chat/completions') {
      log(`[vela] 404 unsupported route ${req.method} ${req.url}`);
      return openAiError(res, 404, `Unknown route ${req.method} ${req.url}`, 'not_found');
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      return openAiError(res, err.status || 400, err.status ? err.message : 'Body is not valid JSON');
    }

    const debug = process.env.VELA_DEBUG === '1';
    if (debug) {
      const roles = Array.isArray(body.messages) ? body.messages.map((m) => m.role).join(',') : '-';
      const results = toolResultsInRequest(body.messages);
      log(`[vela:debug] in model=${body.model} keys=${Object.keys(body).join(',')} roles=${roles} tools=${body.tools?.length ?? 0}` +
        (results.length ? ` tool_results=${results.join(',')}` : ''));
    }

    const target = resolveModel(config, body.model);
    if (!target) {
      log(`[vela] 404 unknown model "${body.model}"`);
      return openAiError(
        res, 404,
        `Model "${body.model}" is not configured in Vela. If this is one of Cursor's built-in models, turn off "Override OpenAI Base URL" to use it.`,
        'invalid_request_error', 'model_not_found',
      );
    }

    const { provider, providerName } = target;
    // Per-model defaults from config (e.g. reasoning_effort); values sent by the editor win.
    const { body: upstreamBody, dropped } = adaptRequest(provider.dialect, { ...(target.params || {}), ...body, model: target.model });

    const headers = { 'content-type': 'application/json', accept: body.stream ? 'text/event-stream' : 'application/json' };
    if (provider.apiKeyEnv) {
      const key = process.env[provider.apiKeyEnv];
      if (!key) {
        return openAiError(res, 500, `Provider "${providerName}" needs ${provider.apiKeyEnv} to be set.`, 'server_error');
      }
      headers.authorization = `Bearer ${key}`;
    }

    const controller = new AbortController();
    res.on('close', () => { if (!res.writableFinished) controller.abort(); });

    let upstream;
    try {
      upstream = await fetchImpl(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamBody),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        log(`[vela] cancelled by client | ${body.model} -> ${providerName}/${target.model} | ${Date.now() - started}ms (before first byte)`);
        return;
      }
      log(`[vela] 502 ${body.model} -> ${providerName}/${target.model}: ${err.message}`);
      return openAiError(res, 502, `Could not reach provider "${providerName}" at ${provider.baseUrl}: ${err.message}`, 'server_error');
    }

    const outHeaders = { 'content-type': upstream.headers.get('content-type') || 'application/json' };
    if (body.stream) {
      outHeaders['cache-control'] = 'no-cache';
      outHeaders['x-accel-buffering'] = 'no';
    }
    res.writeHead(upstream.status, outHeaders);

    let tail = '';
    let finished = false;
    const scanner = createToolCallScanner();
    const finish = (cancelled = false) => {
      if (finished) return;
      finished = true;
      const usage = extractUsage(tail);
      const parts = [
        cancelled ? `[vela] cancelled by client (${upstream.status})` : `[vela] ${upstream.status}`,
        `${body.model} -> ${providerName}/${target.model}`,
        body.stream ? 'stream' : 'json',
        `${Date.now() - started}ms`,
      ];
      if (usage) parts.push(`tokens in=${usage.in} out=${usage.out}`);
      if (scanner.names.length) parts.push(`tool_calls=${scanner.names.join(',')}`);
      if (dropped.length) parts.push(`dropped=${dropped.join(',')}`);
      if (upstream.status >= 400) parts.push(`error=${tail.slice(0, 300).replace(/\s+/g, ' ')}`);
      log(parts.join(' | '));
    };

    if (!upstream.body) {
      res.end();
      return finish();
    }

    const normalize = provider.dialect === 'mistral' && upstream.ok;
    const sse = normalize && body.stream ? createSseNormalizer() : null;
    const decoder = new TextDecoder();
    let jsonBuffer = '';
    let sampled = false;

    const stream = Readable.fromWeb(upstream.body);
    stream.on('data', (chunk) => {
      const text = decoder.decode(chunk, { stream: true });
      tail = (tail + text).slice(-8192);
      if (body.stream) scanner.push(text);
      if (debug && !sampled && body.stream) {
        const first = text.split('\n').find((l) => l.startsWith('data: {') && l.includes('"content"'));
        if (first) { sampled = true; log(`[vela:debug] first chunk ${first.slice(0, 400)}`); }
      }
      if (sse) res.write(sse.push(text));
      else if (normalize) jsonBuffer += text;
      else res.write(chunk);
    });
    stream.on('end', () => {
      const rest = decoder.decode();
      if (sse) {
        res.write(sse.push(rest));
        res.end(sse.flush());
        if (sse.changed) dropped.push('(flattened content parts)');
      } else if (normalize) {
        scanner.finishJson(jsonBuffer + rest);
        const out = normalizeJsonBody(jsonBuffer + rest);
        if (out.changed) dropped.push('(flattened content parts)');
        res.end(out.text);
      } else {
        res.end();
      }
      finish();
    });
    stream.on('error', (err) => {
      if (controller.signal.aborted) finish(true);
      else log(`[vela] stream error: ${err.message}`);
      res.destroy(err);
    });
  });
}
