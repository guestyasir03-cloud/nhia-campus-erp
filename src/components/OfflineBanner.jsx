import React, { useEffect, useState } from 'react';
import { flushOfflineQueue, getOfflineQueue } from '../lib/offlineCache';

export default function OfflineBanner() {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pending, setPending] = useState(() => getOfflineQueue().length);
  const [syncing, setSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);

  useEffect(() => {
    const onOnline = () => { setOnline(true); flushOfflineQueue(); };
    const onOffline = () => setOnline(false);
    const onQueueChange = (e) => setPending(e.detail?.count ?? getOfflineQueue().length);
    const onSyncStatus = (e) => {
      setSyncing(!!e.detail?.syncing);
      setPending(e.detail?.count ?? getOfflineQueue().length);
      if (!e.detail?.syncing && e.detail?.synced > 0) {
        setJustSynced(true);
        setTimeout(() => setJustSynced(false), 3500);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('nhia-sync-change', onQueueChange);
    window.addEventListener('nhia-sync-status', onSyncStatus);

    if (navigator.onLine && getOfflineQueue().length > 0) flushOfflineQueue();

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('nhia-sync-change', onQueueChange);
      window.removeEventListener('nhia-sync-status', onSyncStatus);
    };
  }, []);

  if (online && pending === 0 && !syncing && !justSynced) return null;

  let bg = '#b45309';
  let text = `Offline Mode — ${pending > 0 ? pending + ' pending (net varumbol auto-sync aakum)' : 'cached data offline-il kaanam'}`;

  if (online && syncing) {
    bg = '#2563eb';
    text = `Syncing ${pending} offline changes...`;
  } else if (online && pending > 0) {
    bg = '#d97706';
    text = `${pending} changes waiting to sync...`;
  } else if (justSynced) {
    bg = '#15803d';
    text = 'All offline changes synced successfully!';
  }

  return (
    <div style={{
      position: 'sticky', top: 0, zIndex: 9999, background: bg, color: '#fff',
      fontSize: 12, fontWeight: 700, textAlign: 'center', padding: '7px 12px',
      display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10
    }}>
      <span>{text}</span>
      {online && pending > 0 && !syncing && (
        <button onClick={() => flushOfflineQueue()} style={{
          background: '#fff', color: '#0f172a', border: 'none', borderRadius: 6,
          padding: '2px 8px', fontSize: 11, fontWeight: 800, cursor: 'pointer'
        }}>Sync Now</button>
      )}
    </div>
  );
}
