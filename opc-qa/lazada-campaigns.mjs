// qa/lazada-campaigns.mjs - Lazada CAMPAIGN cards (no product prices): ongoing LazAffiliate offers + official tracking link per offer (Open API /marketing/getlink inputType=offerId).
// Offer list = state/lazada-offers-seed.json (captured read-only from the logged-in LazAffiliate portal: Offer > Campaign Offer; offerId is the portal's NCPVN... id).
// Output: jayt-data/state/inbox/lazada-affiliate/lazada-campaigns-YYYY-MM-DD.json (schema lazada-campaigns-v1), max 8 cards, expired offers dropped, no commission figures, no product price.
// No valid offer / no key / API refusal => writes count 0 with reason (never invents). Keys via qa/lazada-open-api.mjs loadKey (DPAPI), never printed. Usage: node qa/lazada-campaigns.mjs
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadKey, call, TokenExpired, tokenAlarm} from './lazada-open-api.mjs';

const V = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = process.env.OPC_LAZADA_SEED || path.join(V, 'state', 'lazada-offers-seed.json');
const OUT = process.env.OPC_LAZADA_OUT || path.join(V, 'jayt-data', 'state', 'inbox', 'lazada-affiliate');
const MEMBER_ID = '262501305';
const {traceAffiliate} = await import(new URL('../jayt-data/scripts/redirect-evidence.mjs', import.meta.url));
// Public GET only (same as redirect-evidence --host): no cookies, manual redirects.
const hostHttp = {async get(url) {
  const r = await fetch(url, {method: 'GET', redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000)});
  const out = {status: r.status, headers: {location: r.headers.get('location')}};
  if (r.status >= 200 && r.status < 300) out.page_check = /text\/html/i.test(r.headers.get('content-type') ?? '') ? 'URL_REACHED' : 'UNCONFIRMED_CONTENT_TYPE';
  await r.body?.cancel(); return out;
}};
const OFFICIAL_IMG =/^https:\/\/filebroker-cdn\.lazada\.vn\//;

export function pickCards(seed, links, now) {
  const cards = [];
  for (const o of seed.offers || []) {
    const end = Number(o.end_ms), l = links[o.offer_id];
    if (!l || !/^https:\/\/s\.lazada\.vn\//.test(l.url) || !Number.isFinite(end) || end <= now.getTime() || Number(o.start_ms) > now.getTime()) continue;
    cards.push({offer_id: o.offer_id, title: String(o.name).trim().slice(0, 80), starts_at: new Date(Number(o.start_ms)).toISOString(), expires_at: new Date(end).toISOString(),
      image: OFFICIAL_IMG.test(o.banner || '') ? o.banner : null, affiliate_url: l.url, platform: 'lazada', kind: 'CAMPAIGN'});
  }
  return cards.sort((a, b) => a.expires_at.localeCompare(b.expires_at)).slice(0, 8);
}

export async function run({key, seed, fetchImpl = fetch, now = new Date(), gap} = {}) {
  const stats = {calls: 0}, links = {};
  for (const o of seed.offers || []) {
    const res = await call(key, '/marketing/getlink', {userToken: key.userToken, inputType: 'offerId', inputValue: o.offer_id, subId1: 'jayt'}, {fetchImpl, stats, gap});
    const li = res.data?.offerBatchGetLinkInfoList?.[0];
    // 23/11 (TDH): the guard accepts only https://s.lazada.vn/s.XXXX with NO query; the API appends ?t=...&sub_id1=...: cut it (the short code alone still resolves to the same campaign page under our member).
    if (li?.offerPromotionLink) { const u = new URL(String(li.offerPromotionLink)); links[o.offer_id] = {url: u.origin + u.pathname}; }
  }
  const cards = pickCards(seed, links, now), day = now.toISOString().slice(0, 10);
  for (const c of cards) {
    c.affiliateEvidence = {provider: 'LAZAFFILIATE', memberId: MEMBER_ID, issuedLink: c.affiliate_url};
    c.redirect_report = {schema: 'jayt-redirect-evidence-v1', mode: 'HOST', fixtureOnly: false, channel: 'lazada', checked_at: now.toISOString(),
      results: [await traceAffiliate({product_url: 'https://www.lazada.vn/', aff_link: c.affiliate_url, affiliateEvidence: c.affiliateEvidence}, {http: hostHttp})]};
  }
  const file = path.join(OUT, `lazada-campaigns-${day}.json`);
  fs.mkdirSync(OUT, {recursive: true});
  fs.writeFileSync(file, JSON.stringify({schema: 'lazada-campaigns-v1', observed_at: now.toISOString(), seed_captured_at: seed.captured_at || null, count: cards.length, reason: cards.length ? null : 'CHUA_CO_NGUON_LAZADA', cards}, null, 1));
  // 23/11: real-browser proof for the same links, written into the same file (browser_trace, mode BROWSER, fixtureOnly false). Skipped in tests (fetchImpl injected) and on failure the cards simply stay without browser_trace (guard => HELD).
  let traced = false;
  if (cards.length && fetchImpl === fetch) { const t = spawnSync(process.execPath, [path.join(V, 'qa', 'lazada-browser-trace.cjs'), file, '--write'], {encoding: 'utf8', timeout: 240000, windowsHide: true}); traced = t.status === 0; }
  return {calls: stats.calls, cards: cards.length, file, traced};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let key; try { key = loadKey(); } catch (e) { console.error(e.message); process.exit(3); }
  if (!key) { console.error('CHUA_CO_KHOA'); process.exit(3); }
  if (!fs.existsSync(SEED)) { console.error('CHUA_CO_NGUON_LAZADA: thieu ' + SEED); process.exit(5); }
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const scrub = s => String(s).split(key.secret).join('***').split(key.userToken).join('***');
  try { const r = await run({key, seed}); console.log(`lazada-campaigns: ${r.cards} the chien dich (${r.calls} lan goi, trace trinh duyet: ${r.traced ? 'OK' : 'khong'}) -> ${r.file}`); }
  catch (e) { if (e instanceof TokenExpired) { tokenAlarm(scrub(e.message)); console.error('TOKEN_EXPIRED: ' + scrub(e.message)); process.exit(4); } console.error('lazada-campaigns LOI: ' + scrub(e.message)); process.exit(1); }
}
