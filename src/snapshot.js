import snapshot from './site-snapshot.json' with {type: 'json'};
import links from './snapshot-routes.json' with {type: 'json'};
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';

const json = (value, status = 200) => new Response(JSON.stringify(value), {status,
 headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});

export function snapshotFetch(request, {now = Date.now(), data = snapshot, routes = links} = {}) {
 const url = new URL(request.url), entry = routes.find(link => link.goPath === url.pathname);
 if (url.pathname !== '/studio-api/snapshot' && !entry) return null;
 if (request.method !== 'GET') return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 const current = currentSnapshot(data, {now, links: routes});
 if (validateSnapshot(current, schema, {now, links: routes}).status !== 'PASS') return json({error: 'SNAPSHOT_HELD'}, 503);
 if (!entry) return json(current);
 const active = current.shelves.some(shelf => shelf.items.some(item => item.goPath === entry.goPath));
 if (!active || !entertainmentAction(entry.destination_url, {links: routes, now}).href) return json({error: 'EXPIRED_OR_UNVERIFIED'}, 410);
 return new Response(null, {status: 302, headers: {Location: entry.aff_link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}});
}
