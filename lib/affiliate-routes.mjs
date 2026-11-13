import {entertainmentAction} from './entertainment-links.mjs';

const providerFor = route => route.affiliateEvidence?.provider ?? 'ACCESSTRADE';
// Join exact issued receipts, never extrapolate a short link to another product.
export function attachAffiliateRoutes(links, issuedLinks = []) {
 return links.map(entry => {
  const revoked = [...(entry.affiliateRoutes ?? [entry]), ...issuedLinks.filter(issued => issued &&
   (issued.product_url ?? issued.url ?? issued.destination_url) === entry.destination_url &&
   (!issued.platform || issued.platform === entry.platform))]
   .filter(route => route?.publication === 'HELD_CAMPAIGN_REVOKED' && route.aff_link);
  const revokedLinks = new Set(revoked.map(route => route.aff_link));
  const routes = routeCandidates(entry).filter(route => !revokedLinks.has(route.aff_link));
  const additions = [];
  for (const issued of issuedLinks) {
   if (!issued || issued.publication === 'HELD_CAMPAIGN_REVOKED' || revokedLinks.has(issued.aff_link) ||
       (issued.product_url ?? issued.url ?? issued.destination_url) !== entry.destination_url ||
       issued.platform && issued.platform !== entry.platform) continue;
   const provider = providerFor(issued), priority = issued.priority ?? (provider === 'ACCESSTRADE' ? 1 : 2);
   if (routes.some(route => route.aff_link === issued.aff_link || route.priority === priority) ||
       additions.some(route => route.aff_link === issued.aff_link)) continue;
   additions.push({...issued, priority, provider, destination_url: issued.destination_url ?? entry.destination_url});
  }
  // Conflicting receipts for a priority need operator resolution, not an arbitrary winner.
  const affiliateRoutes = routes.concat(
   additions.filter(route => additions.filter(other => other.priority === route.priority).length === 1),
   [...new Map(revoked.map(route => [route.aff_link, route])).values()]);
  return {...entry, affiliateRoutes};
 });
}
export function routeCandidates(entry) {
 const routes = Array.isArray(entry.affiliateRoutes) ? entry.affiliateRoutes : [{priority: 1, provider: providerFor(entry), ...entry}];
 const revokedLinks = new Set(routes.filter(route => route?.publication === 'HELD_CAMPAIGN_REVOKED').map(route => route.aff_link));
 return routes.filter(route => route && !revokedLinks.has(route.aff_link) && [1, 2, 3].includes(route.priority) &&
  (route.provider ?? providerFor(route)) === providerFor(route) &&
  (route.priority === 3 || (route.destination_url ?? entry.destination_url) === entry.destination_url) &&
  (route.priority !== 2 || ['LAZAFFILIATE', 'SHOPEE_AFFILIATE'].includes(route.provider) && route.provider === providerFor(route)))
  .map(route => ({...route, platform: entry.platform, destination_url: route.destination_url ?? entry.destination_url,
   selectedPriority: route.priority, action_destination_url: route.destination_url ?? entry.destination_url,
   goPath: entry.goPath})).sort((a, b) => a.priority - b.priority);
}

// A failed primary affects its entire marketplace. Every replacement still needs
// its own exact issued-link receipt and final marketplace tracking capture.
export function selectAffiliateRoutes(links, {now = Date.now(), fixtureOnly = false} = {}) {
 const failed = new Set(links.filter(entry => !routeCandidates(entry).some(route => route.priority === 1 &&
  entertainmentAction(route.destination_url, {links: [route], now, fixtureOnly}).href))
  .map(entry => entry.platform));
 const channels = new Map();
 const selected = links.map(entry => {
  const candidates = routeCandidates(entry);
  const valid = route => {
   try { if (new URL(route.destination_url).hostname !== new URL(entry.destination_url).hostname) return false; } catch { return false; }
   return entertainmentAction(route.destination_url, {links: [route], now, fixtureOnly}).href;
  };
  const route = candidates.find(route => (!failed.has(entry.platform) || route.priority > 1) && valid(route)) ??
   candidates.find(route => route.priority === 1 && valid(route));
  const status = route ? route.priority === 1 ? 'PRIMARY' : 'FALLBACK' : 'HELD';
  const state = channels.get(entry.platform) ?? {channel: entry.platform, primaryFailed: failed.has(entry.platform), primary: 0, fallback: 0, held: 0};
  state[status.toLowerCase()]++; channels.set(entry.platform, state);
  return {...entry, ...(route ?? {status: 'held'}), affiliateRoutes: entry.affiliateRoutes ?? candidates,
   affiliateEvidence: route?.affiliateEvidence,
   destination_url: entry.destination_url, action_destination_url: route?.destination_url ?? entry.destination_url,
   selectedPriority: route?.priority ?? null, routeStatus: status,
   routeReason: !route ? 'NO_VERIFIED_ROUTE' : failed.has(entry.platform) && route.priority === 1 ? 'MISSING_VERIFIED_FALLBACK' : null};
 });
 return {links: selected, channels: [...channels.values()]};
}

// Build side of the failover: give each registry entry that has a verified direct-marketplace fallback its affiliateRoutes (primary + fallback),
// so the registry published to D1 carries them and /go can switch networks. Sources are exact issued-link receipts with their own redirect capture
// (priority 2, provider SHOPEE_AFFILIATE or LAZAFFILIATE, never fixtures in production). An entry without a fallback keeps its single implicit
// primary route (identical behaviour, no extra payload). Pure: never touches the network.
export function attachFallbackRoutes(input, sources, {fixtureOnly = false} = {}) {
 const rows = (Array.isArray(sources) ? sources : sources?.links ?? []).filter(row => row && typeof row === 'object' &&
  row.priority === 2 && row.aff_link && row.redirect_report && (fixtureOnly || row.fixtureOnly !== true));
 if (!rows.length || !Array.isArray(input?.links)) return input;
 const attached = attachAffiliateRoutes(input.links, rows);
 return {...input, links: attached.map((entry, index) =>
  (entry.affiliateRoutes ?? []).some(route => route.priority === 2 && route.aff_link !== entry.aff_link) ? entry : input.links[index])};
}

// /go: pick the route at click time with the build's own rule, so a failed or revoked primary network sends the click to its verified fallback
// network instead of losing the commission or answering 410. Entries without affiliateRoutes keep their single route (priority 1).
// Returns the selected entry (its aff_link is the redirect target) or null when no verified route exists.
export function goAffiliateLink(entry, links = [entry], {now = Date.now(), fixtureOnly = false} = {}) {
 if (!entry || typeof entry !== 'object') return null;
 const peers = (Array.isArray(links) ? links : []).filter(link => link && link.platform === entry.platform && link.goPath !== entry.goPath);
 const selected = selectAffiliateRoutes([entry, ...peers], {now, fixtureOnly}).links[0];
 return selected?.routeStatus === 'HELD' || !selected?.aff_link ? null : selected;
}

export function applyAffiliateRoutes(input, {now = Date.now(), fixtureOnly = false} = {}) {
 const issuedLinks = [...(input.affiliateRouteSources ?? []), ...(input.resolverConfig?.issuedLinks ?? []), ...(input.issuedLinks ?? [])]
  .filter(route => fixtureOnly || route?.fixtureOnly !== true);
 const links = issuedLinks.length ? attachAffiliateRoutes(input.links ?? [], issuedLinks) : input.links ?? [];
 const selection = selectAffiliateRoutes(links, {now, fixtureOnly});
 if (!links.some(entry => entry.affiliateRoutes)) return input;
 const byLink = new Map();
 for (const entry of selection.links) for (const route of entry.affiliateRoutes ?? []) byLink.set(route.aff_link, entry);
 const rewrite = value => {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(rewrite);
  const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [key,
   ['affiliateRoutes', 'affiliateRouteSources', 'issuedLinks'].includes(key) ? child : rewrite(child)]));
  const entry = byLink.get(value.aff_link ?? value.affiliate_url ?? value.affiliateUrl);
  if (entry?.selectedPriority && entry.selectedPriority !== 3) {
   const source = value.product_url ?? value.source_url ?? value.destination_url;
   if (source && source !== entry.destination_url) return result; // Never rebind a product to a campaign page.
   for (const key of ['aff_link', 'affiliate_url', 'affiliateUrl']) if (key in value) result[key] = entry.aff_link;
   if (value.publicLinks) result.publicLinks = Object.fromEntries(Object.entries(value.publicLinks).map(([key, link]) =>
    [key, byLink.get(link)?.selectedPriority ? byLink.get(link).aff_link : link]));
   if (entry.affiliateEvidence) result.affiliateEvidence = entry.affiliateEvidence;
   else delete result.affiliateEvidence;
  }
  return result;
 };
 return {...rewrite({...input, links: undefined}), links: selection.links, affiliateChannels: selection.channels};
}

// Captures validate a route; they must never replace the current click.
// Open the issued affiliate URL in the external Android browser so the provider
// records this visit before handing off to the marketplace. iOS follows HTTPS.
export function affiliateRedirect(link, userAgent = '', {entry, now = Date.now(), fixtureOnly = false} = {}) {
 const url = new URL(link);
 if (url.protocol !== 'https:' || url.username || url.password || url.port) throw Error('INVALID_AFFILIATE_REDIRECT');
 const embedded = /Zalo|FBAN|FBAV|Telegram/i.test(userAgent);
 let location = link, method = 'HTTPS_REDIRECT';
 if (embedded && entry?.aff_link === link && entertainmentAction(entry.destination_url, {links: [entry], now, fixtureOnly}).href) {
  if (/Android/i.test(userAgent) && !url.hash) {
   // Keep the issued URL byte-for-byte, including duplicate attribution parameters.
   // A fragment could inject Intent directives; leave such links on HTTPS.
   location = 'intent://' + link.slice('https://'.length) + '#Intent;scheme=https;action=android.intent.action.VIEW;' +
    'category=android.intent.category.BROWSABLE;S.browser_fallback_url=' + encodeURIComponent(link) + ';end';
   method = 'ANDROID_INTENT';
  }
 }
 return {method, status: 302,
  headers: {Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}};
}
