import http from 'node:http';
import { Readable } from 'node:stream';
import { timingSafeEqual } from 'node:crypto';
import { resolveModel } from './config.js';
import { adaptRequest } from './dialects.js';
import { createSseNormalizer, normalizeJsonBody, createToolCallScanner, toolResultsInRequest, formatCounts } from './normalize.js';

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
 * @param {number} [opts.upstreamTimeoutMs] max wait for the provider's first byte (default 120s, env VELA_UPSTREAM_TIMEOUT_MS)
 * @param {number} [opts.streamIdleTimeoutMs] max silence mid-stream (default 120s, env VELA_STREAM_IDLE_TIMEOUT_MS)
 */
export function createServer(config, opts = {}) {
  return http.createServer(createHandler(config, opts));
}

/** The request handler behind createServer, usable with any (req, res) pair. */
export function createHandler(config, opts = {}) {
  const log = opts.log ?? ((line) => console.log(line));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = opts.token;
  const upstreamTimeoutMs = opts.upstreamTimeoutMs ?? Number(process.env.VELA_UPSTREAM_TIMEOUT_MS || 120000);
  const streamIdleTimeoutMs = opts.streamIdleTimeoutMs ?? Number(process.env.VELA_STREAM_IDLE_TIMEOUT_MS || 120000);

  return (req, res) => {
    handle(req, res).catch((err) => {
      // Never let one bad request take the whole gateway down.
      log(`[vela] 500 internal error: ${err?.stack || err}`);
      if (!res.headersSent) openAiError(res, 500, 'Internal gateway error', 'server_error');
      else if (!res.destroyed) res.destroy();
    });
  };

  async function handle(req, res) {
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
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      log('[vela] 400 body is not a JSON object');
      return openAiError(res, 400, 'Request body must be a JSON object');
    }
    if (body.messages !== undefined && !Array.isArray(body.messages)) {
      log('[vela] 400 messages is not an array');
      return openAiError(res, 400, '"messages" must be an array');
    }

    const debug = process.env.VELA_DEBUG === '1';
    if (debug) {
      const roles = Array.isArray(body.messages) ? body.messages.map((m) => m?.role).join(',') : '-';
      const results = toolResultsInRequest(body.messages);
      log(`[vela:debug] in model=${body.model} keys=${Object.keys(body).join(',')} roles=${roles} tools=${body.tools?.length ?? 0}` +
        (results.length ? ` tool_results=${formatCounts(results)}` : ''));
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

    const route = `${body.model} -> ${providerName}/${target.model}`;
    const controller = new AbortController();
    let cancelled = false;   // the editor went away
    let sawFinish = false;   // a finish_reason already reached the editor
    let timedOut = null;     // 'headers' | 'idle'
    let stream = null;

    res.on('error', (err) => { if (!cancelled) log(`[vela] response error: ${err.message}`); });
    res.on('close', () => {
      if (res.writableFinished) return;
      cancelled = true;
      controller.abort();
      stream?.destroy();
    });

    // Time to first byte from the provider.
    const headersTimer = setTimeout(() => { timedOut = 'headers'; controller.abort(); }, upstreamTimeoutMs);

    let upstream;
    try {
      upstream = await fetchImpl(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamBody),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(headersTimer);
      if (cancelled) {
        log(`[vela] cancelled by client | ${route} | ${Date.now() - started}ms (before first byte)`);
        return;
      }
      if (timedOut) {
        log(`[vela] 504 ${route}: no response from provider within ${upstreamTimeoutMs}ms`);
        return openAiError(res, 504, `Provider "${providerName}" did not respond within ${Math.round(upstreamTimeoutMs / 1000)}s`, 'server_error', 'upstream_timeout');
      }
      log(`[vela] 502 ${route}: ${err.message}`);
      return openAiError(res, 502, `Could not reach provider "${providerName}" at ${provider.baseUrl}: ${err.message}`, 'server_error');
    }
    clearTimeout(headersTimer);

    if (cancelled) {
      // fetch resolved even though the editor already left.
      await upstream.body?.cancel().catch(() => {});
      log(`[vela] cancelled by client | ${route} | ${Date.now() - started}ms (before first byte)`);
      return;
    }

    const outHeaders = { 'content-type': upstream.headers.get('content-type') || 'application/json' };
    if (body.stream) {
      outHeaders['cache-control'] = 'no-cache';
      outHeaders['x-accel-buffering'] = 'no';
    }
    res.writeHead(upstream.status, outHeaders);

    let tail = '';
    let finished = false;
    let streamError = null;
    let idleTimer = null;
    let backpressured = false;
    const scanner = createToolCallScanner();
    const finish = () => {
      if (finished) return;
      // The socket can be destroyed before the response's 'close' listener
      // runs; a queued upstream 'end' must not log that disconnect as a success.
      if (!cancelled && !streamError && res.destroyed && !res.writableFinished) cancelled = true;
      finished = true;
      clearTimeout(idleTimer);
      const usage = extractUsage(tail);
      let head = `[vela] ${upstream.status}`;
      // VS Code closes the connection as soon as it sees finish_reason, before
      // Mistral's trailing usage chunk and [DONE]. That is a normal end.
      const closedAfterFinish = cancelled && sawFinish;
      if (cancelled && !closedAfterFinish) head = `[vela] cancelled by client (${upstream.status})`;
      else if (streamError) head = `[vela] ${upstream.status} interrupted`;
      const parts = [head, route, body.stream ? 'stream' : 'json', `${Date.now() - started}ms`];
      if (usage) parts.push(`tokens in=${usage.in} out=${usage.out}`);
      if (scanner.summary) parts.push(`tool_calls=${scanner.summary}`);
      if (dropped.length) parts.push(`dropped=${dropped.join(',')}`);
      if (closedAfterFinish) parts.push('client closed after finish');
      if (streamError) parts.push(`error=${streamError}`);
      else if (upstream.status >= 400) parts.push(`error=${tail.slice(0, 300).replace(/\s+/g, ' ')}`);
      log(parts.join(' | '));
    };

    const live = () => !cancelled && !res.destroyed && !res.writableEnded;
    // Write with backpressure: pause the upstream while the editor's socket is full.
    const write = (data) => {
      if (!data || !live()) return;
      if (!res.write(data) && stream && !stream.isPaused()) {
        // The editor is slow, not the provider: stop the idle timer while paused.
        backpressured = true;
        clearTimeout(idleTimer);
        stream.pause();
        res.once('drain', () => {
          backpressured = false;
          if (live()) { stream.resume(); armIdle(); }
        });
      }
    };

    const armIdle = () => {
      clearTimeout(idleTimer);
      if (!live() || backpressured) return;
      idleTimer = setTimeout(() => {
        timedOut = 'idle';
        stream?.destroy(new Error(`no data from provider for ${Math.round(streamIdleTimeoutMs / 1000)}s`));
      }, streamIdleTimeoutMs);
    };

    if (!upstream.body) {
      res.end();
      // Log only once the response is flushed (see the 'end' handler below).
      res.once('finish', finish);
      res.once('close', finish);
      return;
    }

    const normalize = provider.dialect === 'mistral' && upstream.ok;
    const stripPrefix = Boolean(provider.stripStatusPrefix) && upstream.ok;
    const sse = body.stream && (normalize || stripPrefix)
      ? createSseNormalizer({ flatten: normalize, stripPrefix })
      : null;
    const bufferJson = !body.stream && (normalize || stripPrefix);
    const decoder = new TextDecoder();
    let jsonBuffer = '';
    let sampled = false;

    stream = Readable.fromWeb(upstream.body);
    armIdle();
    stream.on('data', (chunk) => {
      if (!live()) return;
      armIdle();
      const text = decoder.decode(chunk, { stream: true });
      tail = (tail + text).slice(-8192);
      if (body.stream) {
        scanner.push(text);
        // Search the recent tail, not just this chunk: the marker can be split across chunks.
        if (!sawFinish && /"finish_reason"\s*:\s*"/.test(tail.slice(-(text.length + 64)))) sawFinish = true;
      }
      if (debug && !sampled && body.stream) {
        const first = text.split('\n').find((l) => l.startsWith('data: {') && l.includes('"content"'));
        if (first) { sampled = true; log(`[vela:debug] first chunk ${first.slice(0, 400)}`); }
      }
      if (sse) write(sse.push(text));
      else if (bufferJson) jsonBuffer += text;
      else write(chunk);
    });
    stream.on('end', () => {
      if (!live()) return finish();
      const rest = decoder.decode();
      if (sse) {
        write(sse.push(rest));
        res.end(sse.flush());
        if (sse.changed) dropped.push('(flattened content parts)');
        if (sse.strippedPrefix) dropped.push('(status prefix)');
      } else if (bufferJson) {
        scanner.finishJson(jsonBuffer + rest);
        const out = normalizeJsonBody(jsonBuffer + rest, { stripPrefix });
        if (out.changed) dropped.push('(flattened content parts)');
        if (out.strippedPrefix) dropped.push('(status prefix)');
        res.end(out.text);
      } else {
        res.end();
      }
      // Log the outcome only once the response has actually reached the client:
      // 'finish' means the flush completed; a 'close' before that (the close
      // handler above has already marked the request cancelled) means the editor
      // went away mid-flush and must not be logged as a success.
      clearTimeout(idleTimer);
      res.once('finish', finish);
      res.once('close', finish);
    });
    stream.on('error', (err) => {
      if (cancelled) return finish();
      streamError = timedOut === 'idle' ? err.message : `upstream stream failed: ${err.message}`;
      if (live() && body.stream) {
        // Tell the editor what happened instead of cutting the response silently.
        const event = { error: { message: `Vela: ${streamError}`, type: 'upstream_error', code: timedOut === 'idle' ? 'upstream_timeout' : 'upstream_error' } };
        res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
      } else if (!res.destroyed) {
        res.destroy(err);
      }
      finish();
    });
    stream.on('close', () => { if (cancelled) finish(); });
  }
}
