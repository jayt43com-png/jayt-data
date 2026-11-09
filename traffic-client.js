import {trafficSource} from './lib/traffic.mjs';

// One visible, successfully rendered page per document lifetime. Refreshing the
// snapshot does not add views. No storage, IDs, query strings or external calls.
let sent = false;
export function signalPageView() {
 if (sent || document.visibilityState !== 'visible' || navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return;
 sent = true;
 fetch('/studio-api/view', {method: 'POST', credentials: 'omit', keepalive: true,
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({source: trafficSource(document.referrer, location.origin)})}).catch(() => {});
}
