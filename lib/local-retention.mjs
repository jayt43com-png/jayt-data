import {normalizeClickHistory, recordLocalClick, detectPostClickBetterDeal, recordLocalLookup,
 buildMonthlySmartRecap, currentRows, lookups, go, list} from './post-click-retention.mjs';

// Browser adapter: no requests, telemetry or global storage access until invoked.
// Call update with each fresh snapshot; read results or subscribe to onUpdate.
export function createLocalRetention({storage = () => globalThis.localStorage, target, onUpdate = () => {}, now = () => Date.now(), savingsUnits = []} = {}) {
 let snapshot, history = [], state = {}, result;
 const read = (key, fallback) => { try { return JSON.parse(storage().getItem(key)) ?? fallback; } catch { return fallback; } };
 const write = (key, value) => { try { storage().setItem(key, JSON.stringify(value)); } catch {} };
 function update(currentSnapshot) {
  snapshot = currentSnapshot;
  history = normalizeClickHistory(read('localClickHistory', history), {now: now()});
  const loaded = read('jayt-local-smart-state-v1', state);
  state = {lookups: lookups(loaded, now()), entries: list(read('jayt-local-savings-v1', {}).entries)};
  write('localClickHistory', history);
  write('jayt-local-smart-state-v1', {lookups: state.lookups});
  result = {alerts: detectPostClickBetterDeal(history, snapshot, {now: now()}),
   recap: buildMonthlySmartRecap(state, snapshot, {now: now(), savingsUnits})};
  onUpdate(result); return result;
 }
 function click(event) {
  if (event.type === 'auxclick' && event.button !== 1) return;
  const anchor = event.target?.closest?.('a[href]');
  const path = anchor?.getAttribute('href');
  if (!go(path)) return;
  const product = currentRows(snapshot, now()).find(row => row.goPath === path && !row.code);
  if (product) {
   state = {...state, ...recordLocalLookup(state, product.id, snapshot, {now: now()})};
   write('jayt-local-smart-state-v1', {lookups: state.lookups});
  }
  history = recordLocalClick(history, path, snapshot, {now: now()});
  write('localClickHistory', history);
 }
 target?.addEventListener('click', click);
 target?.addEventListener('auxclick', click);
 return {update, get result() { return result; },
  recordLookup(itemId) {
   state = {...state, ...recordLocalLookup(state, itemId, snapshot, {now: now()})};
   write('jayt-local-smart-state-v1', {lookups: state.lookups});
  },
  dispose() { target?.removeEventListener('click', click); target?.removeEventListener('auxclick', click); }};
}
