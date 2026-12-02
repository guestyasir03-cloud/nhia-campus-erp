import { supabase } from './supabase';
import { getHttpQueue, flushHttpQueue } from './offlineEngine';

const PREFIX = 'nhia_cache_v1_';
const QUEUE_KEY = 'nhia_offline_queue_v1';

export function readCache(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && 'data' in parsed ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export function writeCache(key, data) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ ts: Date.now(), data }));
  } catch {}
}

export function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function getTotalPendingCount() {
  return getOfflineQueue().length + getHttpQueue().length;
}

function persistQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nhia-sync-change', { detail: { count: getTotalPendingCount() } }));
  }
}

export function enqueueOfflineOp(op) {
  try {
    const q = getOfflineQueue();
    q.push({ ...op, id: op.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() });
    persistQueue(q);
    return getTotalPendingCount();
  } catch {
    return 0;
  }
}

let isFlushing = false;

export async function flushOfflineQueue(supabaseClient = supabase) {
  const client = supabaseClient || supabase;
  if (isFlushing || !client || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0, remaining: getTotalPendingCount() };
  }

  const totalBefore = getTotalPendingCount();
  if (totalBefore === 0) return { synced: 0, remaining: 0 };

  isFlushing = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nhia-sync-status', { detail: { syncing: true, count: totalBefore } }));
  }

  // 1. Flush structured table ops
  const q = getOfflineQueue();
  const remaining = [];
  let synced = 0;

  for (const item of q) {
    try {
      let query = client.from(item.table);
      if (item.action === 'upsert') {
        const { error } = await query.upsert(item.payload, item.options || {});
        if (error) throw error;
      } else if (item.action === 'insert') {
        const { error } = await query.insert(item.payload);
        if (error) throw error;
      } else if (item.action === 'update') {
        const { error } = await query.update(item.payload).eq(item.matchCol || 'id', item.matchVal);
        if (error) throw error;
      } else if (item.action === 'delete') {
        const { error } = await query.delete().eq(item.matchCol || 'id', item.matchVal);
        if (error) throw error;
      }
      synced += 1;
    } catch {
      remaining.push(item);
    }
  }
  persistQueue(remaining);

  // 2. Flush universal HTTP offline ops (from all other modules)
  const httpRes = await flushHttpQueue();
  synced += httpRes.synced;

  const totalRemaining = getTotalPendingCount();
  isFlushing = false;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nhia-sync-status', { detail: { syncing: false, synced, count: totalRemaining } }));
  }
  return { synced, remaining: totalRemaining };
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushOfflineQueue(supabase);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      if (getTotalPendingCount() > 0) flushOfflineQueue(supabase);
      if (navigator.serviceWorker) {
        navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
      }
    }
  });
}
