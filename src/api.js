// Low-level access to the MediaWiki Action API: one sequential queue,
// cache-friendly URLs, and 429 backoff (spec section 3).
import { CONFIG } from './config.js';

export class ApiError extends Error {}
export class BusyError extends Error {}

const statusListeners = new Set();

// fn receives 'waiting' while backing off and 'ok' otherwise.
export function onStatus(fn) {
  statusListeners.add(fn);
}

function setStatus(status) {
  for (const fn of statusListeners) fn(status);
}

let queue = Promise.resolve();

// All calls go through one queue so requests are never sent in parallel.
// options.apiUrl: another MediaWiki-style API (Wikidata); it gets no Api-User-Agent header,
// so the request stays a simple one with no CORS preflight.
export function request(params, options = {}) {
  const run = () => send(params, options);
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

export function buildUrl(params, apiUrl = CONFIG.apiUrl) {
  const url = new URL(apiUrl);
  const all = {
    format: 'json',
    formatversion: '2',
    origin: '*',
    maxage: CONFIG.cacheSeconds,
    smaxage: CONFIG.cacheSeconds,
    ...params,
  };
  for (const [key, value] of Object.entries(all)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url;
}

async function send(params, { apiUrl } = {}) {
  const url = buildUrl(params, apiUrl);
  const headers = CONFIG.sendApiUserAgent && !apiUrl ? { 'Api-User-Agent': CONFIG.apiUserAgent } : {};
  let delay = CONFIG.backoffStartMs;

  for (let attempt = 0; ; attempt++) {
    let res = null;
    try {
      res = await fetch(url, { headers });
    } catch (err) {
      // A 429 from Wikimedia's edge may arrive without CORS headers, which fetch
      // reports as a network error, so these are retried like a 429.
      console.warn(`[network] ${new Date().toISOString()} ${url.href}`, err);
    }

    if (res?.ok) {
      setStatus('ok');
      const data = await res.json();
      if (data.error) throw new ApiError(`${data.error.code}: ${data.error.info}`);
      if (data.warnings) console.warn('API warnings', data.warnings, url.href);
      return data;
    }
    if (res && res.status !== 429 && res.status < 500) {
      setStatus('ok');
      throw new ApiError(`HTTP ${res.status}`);
    }
    if (res?.status === 429) console.warn(`[429] ${new Date().toISOString()} ${url.href}`);

    if (attempt >= CONFIG.maxRetries) {
      setStatus('ok');
      throw new BusyError('Wikipedia is busy, try again');
    }
    setStatus('waiting');
    await sleep(retryAfterMs(res) ?? delay);
    delay = Math.min(delay * 2, CONFIG.backoffMaxMs);
  }
}

// Retry-After is not a CORS-safelisted header, so it is often unreadable here.
function retryAfterMs(res) {
  const value = res?.headers.get('Retry-After');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// action=query with prop modules, following `continue` until the props are complete.
// Not for list=categorymembers, where `continue` means the next page of members.
export async function queryAll(params, maxCalls = 10) {
  const pages = new Map();
  let cont = {};
  for (let call = 0; call < maxCalls; call++) {
    const data = await request({ action: 'query', ...params, ...cont });
    for (const page of data.query?.pages ?? []) mergePage(pages, page);
    if (!data.continue) break;
    cont = data.continue;
  }
  return [...pages.values()];
}

function mergePage(pages, page) {
  const key = page.pageid ?? `title:${page.title}`;
  const existing = pages.get(key);
  if (!existing) {
    pages.set(key, { ...page });
    return;
  }
  for (const [field, value] of Object.entries(page)) {
    if (Array.isArray(value) && Array.isArray(existing[field])) {
      existing[field] = existing[field].concat(value);
    } else if (existing[field] === undefined) {
      existing[field] = value;
    }
  }
}
