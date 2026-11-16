// Pure helpers. Check robots before fetching; pass the same evidence as the
// optional third parse argument to check again before reading cached content.
function robotsPath(value) {
  // RFC 9309: normalize encoded unreserved characters, but preserve encoded '/'.
  return value.replace(/[^\x00-\x7F]/gu, c => encodeURIComponent(c))
    .replace(/%[\da-f]{2}/gi, code => {
      const c = String.fromCharCode(parseInt(code.slice(1), 16));
      return /[A-Za-z0-9._~-]/.test(c) ? c : code.toUpperCase();
    });
}
export function isAllowedByRobots(robotsTxt, path) {
  if (typeof robotsTxt !== 'string' || typeof path !== 'string') return false;
  let target;
  try {
    if (/^https?:\/\//i.test(path)) {
      const url = new URL(path);
      if (url.username || url.password) return false;
      target = url.pathname + url.search;
    } else if (path.startsWith('/') && !path.startsWith('//')) target = path.split('#')[0];
    else return false;
    target = robotsPath(target);
  } catch { return false; }
  let active = false, rules = [], group = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const match = line.replace(/\s*#.*/, '').match(/^\s*([^:]+):\s*(.*?)\s*$/);
    if (!match) continue;
    const key = match[1].toLowerCase(), value = match[2];
    if (key === 'user-agent') {
      if (group) { active = false; group = false; }
      active ||= value === '*';
    } else {
      group = true;
      if (active && value && (key === 'allow' || key === 'disallow')) rules.push([key, robotsPath(value)]);
    }
  }
  let best = -1, allowed = true;
  for (const [key, pattern] of rules) {
    const anchored = pattern.endsWith('$');
    const expr = (anchored ? pattern.slice(0, -1) : pattern).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (anchored ? '$' : '');
    if (new RegExp('^' + expr).test(target) && pattern.replace(/[*$]/g, '').length >= best) {
      const size = pattern.replace(/[*$]/g, '').length;
      if (size > best || key === 'allow') allowed = key === 'allow';
      best = size;
    }
  }
  return allowed;
}

function time(value, zone) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let s = value.trim().replace(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/, (_, y, m, d, h, mi, sec, z) => `${y}-${m}-${d}${h ? `T${h}:${mi}:${sec}${z}` : ''}`);
  const parts = s.match(/^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?(Z|[+-]\d\d:\d\d)?)?$/);
  if (!parts) return null;
  const [, y, month, day, hour = '00', minute = '00', second = '00', , offset] = parts;
  const calendar = new Date(`${y}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== `${y}-${month}-${day}` || +hour > 23 || +minute > 59 || +second > 59) return null;
  if (offset && offset !== 'Z' && (+offset.slice(1, 3) > 23 || +offset.slice(4) > 59)) return null;
  // Floating feed times are local to Da Nang. Unknown explicit TZIDs are held;
  // treating a foreign timezone as Vietnam would invent a screening time.
  const zones = {'Asia/Ho_Chi_Minh': '+07:00', 'Asia/Saigon': '+07:00', UTC: 'Z', GMT: 'Z', 'Etc/UTC': 'Z'};
  if (zone && !Object.hasOwn(zones, zone)) return null;
  if (!parts[4]) s += 'T00:00:00';
  if (!offset) s += zone ? zones[zone] : '+07:00';
  const n = Date.parse(s);
  const local = new Date(n + 7 * 3600000);
  return Number.isFinite(n) && Number.isFinite(local.getTime()) ? local.toISOString().replace(/\.000Z$/, '+07:00').replace(/Z$/, '+07:00') : null;
}
function record(title, venue, start, end, url, startZone, endZone) {
  const start_time = time(start, startZone), end_time = end ? time(end, endZone) : null;
  if (typeof url !== 'string') return null;
  try { const u = new URL(url); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null; } catch { return null; }
  if (typeof title !== 'string' || !title.trim() || !start_time || (end && (!end_time || Date.parse(end_time) < Date.parse(start_time)))) return null;
  return { title: title.trim(), venue_name: typeof venue === 'string' ? venue.trim() : '', start_time, end_time, source_url: url };
}
const decode = s => (s || '').split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g).map(part => part.startsWith('<![CDATA[') ? part.slice(9, -3) : part.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, m => {
  const named = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[m.toLowerCase()];
  if (named) return named;
  const n = m[2].toLowerCase() === 'x' ? parseInt(m.slice(3, -1), 16) : parseInt(m.slice(2, -1), 10);
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
})).join('').trim();
function tag(block, name) { return decode(block.match(new RegExp('<(?:[\\w-]+:)?' + name + '\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?' + name + '\\s*>', 'i'))?.[1]); }

export function parseEventFeed(text, kind, access) {
  if (access !== undefined && (!access || !isAllowedByRobots(access.robotsTxt, access.sourceUrl))) return [];
  if (typeof text !== 'string') return [];
  let rows = [];
  if (kind === 'json-ld' || kind === 'jsonld') {
    try {
      const visit = x => {
        if (Array.isArray(x)) return x.forEach(visit);
        if (!x || typeof x !== 'object') return;
        if ([x['@type']].flat().some(t => t === 'Event' || t === 'ScreeningEvent' || /^https?:\/\/schema\.org\/(?:Event|ScreeningEvent)$/.test(t || ''))) rows.push(record(x.name, typeof x.location === 'string' ? x.location : x.location?.name, x.startDate, x.endDate, x.url));
        if (x['@graph']) visit(x['@graph']);
      };
      const scripts = [...text.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      if (scripts.length) scripts.forEach(s => { try { visit(JSON.parse(s[1])); } catch {} }); else visit(JSON.parse(text));
    } catch { return []; }
  } else if (kind === 'ics') {
    const unfolded = text.replace(/\r?\n[ \t]/g, '');
    for (const m of unfolded.matchAll(/BEGIN:VEVENT\s*([\s\S]*?)END:VEVENT/gi)) {
      const fields = {}, zones = {};
      let nested = false;
      for (const line of m[1].split(/\r?\n/)) {
        if (/^BEGIN:/i.test(line)) { nested = true; continue; }
        if (/^END:/i.test(line)) { nested = false; continue; }
        const p = line.indexOf(':');
        if (p <= 0 || nested) continue;
        const [name, ...params] = line.slice(0, p).split(';'), key = name.toUpperCase();
        fields[key] = line.slice(p + 1).replace(/\\([nN,;\\])/g, (_, c) => /[nN]/.test(c) ? ' ' : c);
        zones[key] = params.find(param => /^TZID=/i.test(param))?.slice(5).replace(/^"|"$/g, '');
      }
      rows.push(record(fields.SUMMARY, fields.LOCATION, fields.DTSTART, fields.DTEND, fields.URL, zones.DTSTART, zones.DTEND));
    }
  } else if (kind === 'rss' || kind === 'atom') {
    for (const m of text.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
      const b = m[2];
      const links = [...b.matchAll(/<(?:[\w-]+:)?link\b[^>]*>/gi)].map(match => {
        const attributes = Object.fromEntries([...match[0].matchAll(/\s([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)].map(a => [a[1].toLowerCase(), a[3]]));
        return !attributes.rel || attributes.rel === 'alternate' ? attributes.href : null;
      });
      const link = links.find(Boolean) || tag(b, 'link');
      rows.push(record(tag(b, 'title'), tag(b, 'location') || tag(b, 'venue'), tag(b, 'startDate') || tag(b, 'start'), tag(b, 'endDate') || tag(b, 'end'), decode(link)));
    }
  }
  return rows.filter(Boolean);
}
