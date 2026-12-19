import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Minimal .env loader: KEY=VALUE lines, # comments, optional quotes.
 * Existing environment variables always win.
 */
export function loadDotEnv(path = '.env') {
  const file = resolve(path);
  if (!existsSync(file)) return false;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

export function loadConfig(path = process.env.VELA_CONFIG || 'vela.config.json') {
  const file = resolve(path);
  if (!existsSync(file)) {
    throw new Error(`Config file not found: ${file}`);
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  return validateConfig(config);
}

export function validateConfig(config) {
  if (!config || typeof config.providers !== 'object') {
    throw new Error('Config must have a "providers" object');
  }
  for (const [name, p] of Object.entries(config.providers)) {
    if (!p.baseUrl) throw new Error(`Provider "${name}" is missing baseUrl`);
    p.baseUrl = p.baseUrl.replace(/\/+$/, '');
    p.dialect = p.dialect || 'openai';
  }
  config.models = config.models || [];
  config.routes = config.routes || [];
  for (const m of config.models) {
    if (!m.id || !m.provider) throw new Error('Each model needs "id" and "provider"');
    if (!config.providers[m.provider]) throw new Error(`Model "${m.id}" uses unknown provider "${m.provider}"`);
    m.model = m.model || m.id;
  }
  for (const r of config.routes) {
    if (!config.providers[r.provider]) throw new Error(`Route "${r.prefix}" uses unknown provider "${r.provider}"`);
  }
  return config;
}

/**
 * Resolve a model name sent by the editor to { provider, providerName, model }.
 * Order: exact model id -> "provider/model" syntax -> prefix routes.
 */
export function resolveModel(config, requested) {
  if (!requested || typeof requested !== 'string') return null;

  const exact = config.models.find((m) => m.id === requested);
  if (exact) {
    return { providerName: exact.provider, provider: config.providers[exact.provider], model: exact.model, params: exact.params };
  }

  const slash = requested.indexOf('/');
  if (slash > 0) {
    const providerName = requested.slice(0, slash);
    if (config.providers[providerName]) {
      return { providerName, provider: config.providers[providerName], model: requested.slice(slash + 1) };
    }
  }

  const route = config.routes.find((r) => requested.startsWith(r.prefix));
  if (route) {
    return { providerName: route.provider, provider: config.providers[route.provider], model: requested };
  }
  return null;
}
