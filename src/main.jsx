import { registerSW } from 'virtual:pwa-register';

// Auto-update app silently when internet is available
registerSW({
  immediate: true,
  onRegisteredSW(swUrl, r) {
    if (r) {
      setInterval(() => { r.update(); }, 60 * 60 * 1000);
    }
  }
});

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
// Register Offline & Background Sync Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      window.addEventListener('online', () => {
        if (reg.active) {
          reg.active.postMessage({ type: 'SYNC_NOW' });
        }
      });
    }).catch(() => {});
  });
}