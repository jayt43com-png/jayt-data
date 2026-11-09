import {affiliateHopAllowed, affiliateTracking} from '../lib/truth-and-affiliate-guard.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const REDIRECTS = [301, 302, 303, 307, 308];
const CHANNELS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones', 'concung', 'klookvn'];
const DOMAINS = Object.fromEntries(CHANNELS.map(channel => [channel, permissions.channels[channel].domain]));
const need = (ok, code) => { if (!ok) throw Error(code); };

// Both gates share one deadline. No cookies, provider credentials or purchases.
export async function pagesGates(base, {fetchImpl = globalThis.fetch, timeout = 35000, now = Date.now()} = {}) {
 const origin = new URL(base).origin, signal = AbortSignal.timeout(timeout);
 const get = url => fetchImpl(url, {redirect: 'manual', credentials: 'omit', signal, headers: {'Cache-Control': 'no-cache'}});
 let html, snapshot;
 const checks = {smoke: 'FAIL', purchase: 'FAIL'};
 try {
  const [home, data] = await Promise.all([get(origin + '/'), get(origin + '/studio-api/snapshot')]);
  need(home.status === 200 && /text\/html/i.test(home.headers.get('content-type') ?? ''), 'HOME_HTTP');
  html = await home.text();
  need(/<html\b/i.test(html) && /<\/html>/i.test(html) && !/cf-chl-|verify you are human/i.test(html), 'HOME_CONTENT');
  need(data.status === 200, 'SNAPSHOT_HTTP');
  snapshot = await data.json();
  need(snapshot?.schema === 'site-snapshot-v1' && Array.isArray(snapshot.shelves) && !snapshot.fixtureOnly, 'SNAPSHOT_CONTENT');
  const assets = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+\.(?:m?js|css)(?:\?[^"']*)?)["']/gi)]
   .map(match => new URL(match[1].replace(/&amp;/g, '&'), origin)).filter(url => url.origin === origin);
  need(assets.length > 0 && assets.length <= 40, 'ASSETS_MISSING_OR_LIMIT');
  await Promise.all([...new Set(assets.map(url => url.href))].map(async url => {
   const response = await get(url);
   try { need(response.status === 200 && /javascript|text\/css/i.test(response.headers.get('content-type') ?? ''), 'ASSET_HTTP'); }
   finally { await response.body?.cancel(); }
  }));
  checks.smoke = 'PASS';
 } catch { return checks; }
 try {
  const paths = new Map();
  for (const shelf of snapshot.shelves) for (const item of shelf.items ?? []) {
   if (!CHANNELS.includes(item.platform) || item.status !== 'AVAILABLE') continue;
   need(Date.parse(item.expiresAt) > now && Date.parse(item.source?.checkedAt) <= now, 'ITEM_STALE');
   for (const path of [item.goPath, item.source?.goPath]) {
    need(typeof path === 'string' && /^\/go\/[A-Za-z0-9_?=&%./-]+$/.test(path) && !path.includes('..'), 'GO_PATH_INVALID');
    need(!paths.has(path) || paths.get(path) === item.platform, 'GO_PLATFORM_CONFLICT');
    paths.set(path, item.platform);
   }
  }
  need(paths.size > 0 && paths.size <= 200, 'PURCHASE_LINKS_MISSING_OR_LIMIT');
  // Reject direct marketplace links in the server HTML, including source links.
  for (const match of html.matchAll(/\bhref=["'](https?:\/\/[^"']+)["']/gi)) {
   const host = new URL(match[1].replace(/&amp;/g, '&')).hostname;
   need(!Object.values(DOMAINS).some(domain => host === domain || host.endsWith('.' + domain)), 'DIRECT_MARKETPLACE_LINK');
  }
  const queue = [...paths];
  await Promise.all(Array.from({length: Math.min(8, queue.length)}, async () => {
   while (queue.length) {
    const [path, channel] = queue.shift();
    let url = origin + path, reached = false;
    const seen = new Set();
    for (let hop = 0; hop < 9; hop++) {
     need(!seen.has(url), 'REDIRECT_LOOP'); seen.add(url);
     if (hop) need(affiliateHopAllowed(url, channel), 'UNSAFE_AFFILIATE_HOP');
     const response = await get(url);
     if (REDIRECTS.includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      need(location, 'MISSING_LOCATION'); url = new URL(location, url).href; continue;
     }
     try {
      const final = new URL(url), domain = DOMAINS[channel];
      need(hop > 0 && [domain, 'www.' + domain].includes(final.hostname) && response.status === 200 &&
       affiliateTracking(url).found && /text\/html/i.test(response.headers.get('content-type') ?? ''), 'FINAL_TRACKING_UNCONFIRMED');
      const reader = response.body?.getReader();
      need(reader, 'FINAL_BODY_MISSING');
      let bytes = 0; const chunks = [];
      try {
       while (bytes < 32768) {
        const {value, done} = await reader.read(); if (done) break;
        const chunk = value.subarray(0, 32768 - bytes); chunks.push(chunk); bytes += chunk.length;
       }
      } finally { await reader.cancel(); }
      need(!/cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(captcha|login|đăng nhập)/i.test(Buffer.concat(chunks).toString('utf8')), 'FINAL_BLOCKED');
      reached = true;
     } finally { if (!response.body?.locked) await response.body?.cancel(); }
     break;
    }
    need(reached, 'REDIRECT_LIMIT');
   }
  }));
  checks.purchase = 'PASS';
 } catch { /* A blocked destination is a failed gate, never invented proof. */ }
 return checks;
}
