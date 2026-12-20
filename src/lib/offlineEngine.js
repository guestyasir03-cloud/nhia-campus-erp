const API_CACHE_NAME = 'nhia-supabase-api-v2';
const HTTP_QUEUE_KEY = 'nhia_http_sync_queue_v1';
const nativeFetch = globalThis.fetch.bind(globalThis);

const freshCacheUntil = new Map();

function getTableName(url) {
  const m = String(url || '').match(/\/rest\/v1\/([^/?#]+)/);
  return m ? m[1] : null;
}

function normalizeHeaders(initHeaders, input) {
  const h = new Headers();
  if (input instanceof Request) {
    input.headers.forEach((v, k) => h.set(k, v));
  }
  if (initHeaders) {
    new Headers(initHeaders).forEach((v, k) => h.set(k, v));
  }
  return h;
}

function serializeHeaders(headers) {
  const obj = {};
  headers.forEach((v, k) => { obj[k] = v; });
  return obj;
}

function buildCacheRequest(url, method, headers) {
  const accept = headers.get('accept') || '';
  const range = headers.get('range') || '';
  const prefer = headers.get('prefer') || '';
  const sep = url.includes('?') ? '&' : '?';
  const keyUrl = `${url}${sep}__m=${method}&__acc=${encodeURIComponent(accept)}&__rng=${encodeURIComponent(range)}&__prf=${encodeURIComponent(prefer)}`;
  return { keyUrl, req: new Request(keyUrl, { method: 'GET' }) };
}

export function getHttpQueue() {
  try {
    const raw = localStorage.getItem(HTTP_QUEUE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function persistHttpQueue(q) {
  try {
    localStorage.setItem(HTTP_QUEUE_KEY, JSON.stringify(q));
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nhia-sync-change'));
  }
}

export function enqueueHttpOp(op) {
  const q = getHttpQueue();
  q.push({
    ...op,
    id: `http_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now()
  });
  persistHttpQueue(q);
  return q.length;
}

async function invalidateTableCache(table) {
  if (!table) return;
  const marker = `/rest/v1/${table}`;
  for (const k of Array.from(freshCacheUntil.keys())) {
    if (k.includes(marker)) freshCacheUntil.delete(k);
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(API_CACHE_NAME);
      const keys = await cache.keys();
      await Promise.all(
        keys.filter(r => r.url.includes(marker)).map(r => cache.delete(r))
      );
    } catch {}
  }
}

async function fetchWithTimeout(input, init, timeoutMs) {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await nativeFetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function makeEmptyResponse(method, accept) {
  if (method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: { 'Content-Range': '0-0/0', 'X-NHIA-Offline-Empty': '1' }
    });
  }
  const isSingle = accept.includes('vnd.pgrst.object');
  return new Response(isSingle ? 'null' : '[]', {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Content-Range': '*/0', 'X-NHIA-Offline-Empty': '1' }
  });
}

function makeOfflineWriteResponse(bodyText, accept) {
  const isSingle = accept.includes('vnd.pgrst.object');
  let out = isSingle ? 'null' : '[]';
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      if (isSingle) {
        out = JSON.stringify(Array.isArray(parsed) ? (parsed[0] || null) : parsed);
      } else {
        out = JSON.stringify(Array.isArray(parsed) ? parsed : [parsed]);
      }
    } catch {}
  }
  return new Response(out, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'X-NHIA-Offline-Queued': '1' }
  });
}

async function readApiCache(req, method) {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(API_CACHE_NAME);
    const cached = await cache.match(req);
    if (!cached) return null;
    if (method === 'HEAD') {
      const h = new Headers();
      const cr = cached.headers.get('content-range');
      if (cr) h.set('Content-Range', cr);
      const ct = cached.headers.get('content-type');
      if (ct) h.set('Content-Type', ct);
      return new Response(null, { status: 200, headers: h });
    }
    return cached;
  } catch {
    return null;
  }
}

async function writeApiCache(req, keyUrl, method, res) {
  if (typeof caches === 'undefined' || !res || (res.status !== 200 && res.status !== 206)) return;
  try {
    const h = new Headers();
    const ct = res.headers.get('content-type');
    const cr = res.headers.get('content-range');
    if (ct) h.set('Content-Type', ct);
    if (cr) h.set('Content-Range', cr);
    const bodyText = method === 'HEAD' ? '' : await res.clone().text();
    // Normalize 206 -> 200 because Browser Cache API rejects 206 Partial Content
    const cacheable = new Response(bodyText, { status: 200, headers: h });
    const cache = await caches.open(API_CACHE_NAME);
    await cache.put(req, cacheable);
    freshCacheUntil.set(keyUrl, Date.now() + 30000);
  } catch {}
}

export async function offlineSupabaseFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input?.url || '';
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

  if (!url.includes('/rest/v1/') || url.includes('/rest/v1/rpc/')) {
    return nativeFetch(input, init);
  }

  const headers = normalizeHeaders(init?.headers, input);
  const accept = headers.get('accept') || '';
  const table = getTableName(url);

  // READ REQUESTS (GET / HEAD)
  if (method === 'GET' || method === 'HEAD') {
    const { keyUrl, req } = buildCacheRequest(url, method, headers);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await readApiCache(req, method);
      if (cached) return cached;
      return makeEmptyResponse(method, accept);
    }

    // Instant Cache-First (Stale-While-Revalidate): return cached data in 0ms & refresh in background
    const cachedFast = await readApiCache(req, method);
    if (cachedFast) {
      if ((freshCacheUntil.get(keyUrl) || 0) <= Date.now()) {
        fetchWithTimeout(input, init, 8000)
          .then(res => writeApiCache(req, keyUrl, method, res))
          .catch(() => {});
      }
      return cachedFast;
    }

    try {
      const res = await fetchWithTimeout(input, init, 6000);
      if (res.status === 200 || res.status === 206) {
        await writeApiCache(req, keyUrl, method, res);
      }
      return res;
    } catch {
      const cached = await readApiCache(req, method);
      if (cached) return cached;
      return makeEmptyResponse(method, accept);
    }
  }

  // WRITE REQUESTS (POST / PATCH / PUT / DELETE)
  const bodyText = typeof init?.body === 'string' ? init.body : null;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueHttpOp({ url, method, headers: serializeHeaders(headers), body: bodyText, table });
    return makeOfflineWriteResponse(bodyText, accept);
  }

  invalidateTableCache(table);
  try {
    return await fetchWithTimeout(input, init, 12000);
  } catch {
    enqueueHttpOp({ url, method, headers: serializeHeaders(headers), body: bodyText, table });
    return makeOfflineWriteResponse(bodyText, accept);
  }
}

let isFlushingHttp = false;

export async function flushHttpQueue() {
  if (isFlushingHttp || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0, remaining: getHttpQueue().length };
  }
  const q = getHttpQueue();
  if (q.length === 0) return { synced: 0, remaining: 0 };

  isFlushingHttp = true;
  const remaining = [];
  let synced = 0;

  for (const item of q) {
    try {
      const res = await fetchWithTimeout(item.url, {
        method: item.method,
        headers: item.headers,
        body: item.body
      }, 15000);

      if (res.ok) {
        synced += 1;
        if (item.table) invalidateTableCache(item.table);
      } else if (res.status >= 500) {
        remaining.push(item);
      } else {
        synced += 1;
      }
    } catch {
      remaining.push(item);
    }
  }

  persistHttpQueue(remaining);
  isFlushingHttp = false;
  return { synced, remaining: remaining.length };
}
