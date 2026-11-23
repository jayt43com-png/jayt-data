import {readFile, writeFile, mkdir, rename, rm, lstat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {decodeImage, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';
import {analyzeRaster, duplicateImages} from '../lib/image-picker.mjs';
import {commonsFileFromOsm} from '../lib/commons-venue-image.mjs';
import {filterCommonsImages} from '../lib/commons-media-license.mjs';
import imgAudit from '../qa/img-audit.cjs';

const AGENT = 'JayTMediaBot';
const LEDGER = 'state/cloud/images/danang-photo-ledger.json';
const DIRECTORY = 'state/cloud/images/danang';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const ai = value => /ai[ _-]*generated|generated[ _-]*by[ _-]*ai|midjourney|dall[ _-]?e|stable[ _-]?diffusion|ảnh[ _-]*ai/i.test(value);
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const sleep = ms => new Promise(done => setTimeout(done, ms));
const decoderName = () => process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert');
const websiteOf = tags => [tags?.website, tags?.['contact:website']].map(v => typeof v === 'string' ? v.trim() : '').find(Boolean) ?? '';
const OG_IMAGE_KINDS = new Set(['og:image', 'og:image:secure_url', 'og:image:url']);
const TWITTER_IMAGE_KINDS = new Set(['twitter:image', 'twitter:image:src']);

function publicUrl(value) {
 let u;
 try { u = new URL(value); } catch { throw Error('SOURCE_URL_INVALID'); }
 if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash ||
     !u.hostname.includes('.') || /^(?:\d|\[)|(?:^|\.)(?:localhost|local|internal)$/.test(u.hostname) ||
     /(?:^|\.)(?:google\.[a-z.]+|goo\.gl|gstatic\.com|googleusercontent\.com)$/.test(u.hostname)) throw Error('SOURCE_URL_FORBIDDEN');
 if (ai(u.href)) throw Error('AI_IMAGE_REJECTED');
 return u;
}

// Most specific user-agent group, longest matching path; Allow wins equal lengths.
export function robotsPolicy(text, url) {
 const groups = []; let group;
 for (const line of text.split(/\r?\n/)) {
  const match = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(line.split('#')[0]);
  if (!match) continue;
  const key = match[1].toLowerCase(), value = match[2];
  if (key === 'user-agent') {
   if (!group || group.started) { group = {agents: [], rules: [], delay: 2000, started: false}; groups.push(group); }
   group.agents.push(value.toLowerCase());
  } else if (group) {
   group.started = true;
   if (['allow', 'disallow'].includes(key) && value) group.rules.push({allow: key === 'allow', path: value});
   if (key === 'crawl-delay' && Number.isFinite(Number(value))) group.delay = Math.max(2000, Number(value) * 1000);
  }
 }
 const score = g => Math.max(-1, ...g.agents.map(a => a === '*' ? 0 : a && AGENT.toLowerCase().includes(a) ? a.length : -1));
 const best = Math.max(-1, ...groups.map(score));
 const selected = groups.filter(g => score(g) === best && best >= 0), path = new URL(url).pathname + new URL(url).search;
 const matches = selected.flatMap(g => g.rules).filter(rule => {
  const pattern = rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
  return new RegExp('^' + pattern).test(path);
 }).sort((a, b) => b.path.replace(/[*$]/g, '').length - a.path.replace(/[*$]/g, '').length || Number(b.allow) - Number(a.allow));
 return {allowed: matches[0]?.allow ?? true, delay: Math.max(2000, ...selected.map(g => g.delay))};
}

async function bytes(response, max) {
 if (Number(response.headers.get('content-length')) > max) { await response.body?.cancel(); throw Error('RESPONSE_TOO_LARGE'); }
 if (!response.body) throw Error('RESPONSE_BODY_MISSING');
 const reader = response.body.getReader(), chunks = []; let size = 0;
 try {
  for (;;) {
   const next = await reader.read(); if (next.done) break;
   size += next.value.length; if (size > max) throw Error('RESPONSE_TOO_LARGE');
   chunks.push(next.value);
  }
 } finally { await reader.cancel(); }
 return Buffer.concat(chunks);
}

export function mediaRequester({fetchImpl = globalThis.fetch, wait = sleep} = {}) {
 const robots = new Map(); let started = false;
 async function raw(url, delay) {
  if (started) await wait(Math.max(2000, delay));
  started = true;
  return fetchImpl(url, {redirect: 'manual', credentials: 'omit', headers: {'user-agent': AGENT + '/1.0 (+https://jayt43.com)'}, signal: AbortSignal.timeout(15000)});
 }
 return async function request(value, {max = 2 * 1024 * 1024, type} = {}) {
  let url = publicUrl(value);
  for (let hop = 0; hop < 5; hop++) {
   if (!robots.has(url.origin)) {
    const response = await raw(url.origin + '/robots.txt', 2000);
    if (response.status === 404) { await response.body?.cancel(); robots.set(url.origin, ''); }
    else if (response.status === 200) robots.set(url.origin, (await bytes(response, 512 * 1024)).toString('utf8'));
    else { await response.body?.cancel(); throw Error('ROBOTS_HTTP_' + response.status); }
   }
   const policy = robotsPolicy(robots.get(url.origin), url.href);
   if (!policy.allowed) throw Error('ROBOTS_BLOCKED');
   const response = await raw(url.href, policy.delay);
   if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location'); await response.body?.cancel();
    if (!location) throw Error('REDIRECT_WITHOUT_LOCATION');
    url = publicUrl(new URL(location, url).href); continue;
   }
   if (response.status !== 200) { await response.body?.cancel(); throw Error('SOURCE_HTTP_' + response.status); }
   if (type && !type.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); throw Error('NOT_AN_IMAGE'); }
   return {data: await bytes(response, max), url: url.href};
  }
  throw Error('REDIRECT_LIMIT');
 };
}

function unescapeHtml(value) {
 return value.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, v => {
  if (v[1] !== '#') return ({'&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>'})[v.toLowerCase()];
  const code = v[2].toLowerCase() === 'x' ? parseInt(v.slice(3), 16) : parseInt(v.slice(2), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : v;
 });
}

async function candidates(venue, request) {
 const match = /^osm-(node|way|relation)-(\d+)$/.exec(venue.id);
 if (!match) throw Error('VENUE_ID_INVALID');
 const page = `https://www.openstreetmap.org/${match[1]}/${match[2]}`;
 let tags = venue.tags;
 if (!tags) {
  const result = await request(`https://www.openstreetmap.org/api/0.6/${match[1]}/${match[2]}.json`);
  tags = JSON.parse(result.data).elements?.find(e => e.type === match[1] && String(e.id) === match[2])?.tags;
 }
 if (!tags) throw Error('OSM_TAGS_MISSING');
 const found = [], errors = [];
 if (ai(JSON.stringify(tags))) throw Error('AI_IMAGE_REJECTED');
 if (tags.image) {
  try { found.push({source_url: publicUrl(tags.image).href, page_url: page, origin: 'osm-image'}); }
  catch (error) { errors.push(error.message); }
 }
 const commons = commonsFileFromOsm(tags);
 if (commons) {
  try {
   const before = found.length;
   const query = new URLSearchParams({action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|extmetadata', titles: commons.file});
   const response = await request('https://commons.wikimedia.org/w/api.php?' + query);
   const pages = Object.values(JSON.parse(response.data).query?.pages ?? {});
   for (const p of pages) {
    if (ai(JSON.stringify(p))) continue;
    for (const photo of filterCommonsImages(p.imageinfo)) found.push({source_url: photo.image_url, page_url: photo.source_url, license: photo.license, attribution: photo.artist_clean, origin: 'osm-commons'});
   }
   if (found.length === before) errors.push('COMMONS_LICENSE_OR_ATTRIBUTION_MISSING');
  } catch (error) { errors.push(error.message); }
 }
 const website = websiteOf(tags);
 if (website) {
  try {
   const before = found.length;
   const response = await request(publicUrl(website).href, {max: 1024 * 1024});
   const html = response.data.toString('utf8').replace(/<!--[\s\S]*?-->|<(script|style|title|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
   const images = [];
    // Consume tags in HTML attribute states, including invalid '<' in unquoted values.
    const tags = /<[a-z][\w:-]*/gi; let match;
    while ((match = tags.exec(html))) {
     let end = tags.lastIndex, state = 'before-attribute', quote;
     for (; end < html.length; end++) {
      const char = html[end], space = /[\t\n\f\r ]/.test(char);
      if (state === 'quoted') { if (char === quote) state = 'before-attribute'; continue; }
      if (char === '>') break;
      if (state === 'unquoted') { if (space) state = 'before-attribute'; continue; }
      if (state === 'before-value') {
       if (space) continue;
       if (char === '"' || char === "'") { quote = char; state = 'quoted'; }
       else state = 'unquoted';
      } else if (state === 'attribute') {
       if (char === '=') state = 'before-value';
       else if (space) state = 'after-attribute';
      } else if (state === 'after-attribute' && char === '=') state = 'before-value';
      else if (!space && char !== '/') state = 'attribute';
     }
     tags.lastIndex = end + 1;
     if (end === html.length) break;
     const tag = html.slice(match.index, end + 1);
    if (!/^<meta(?=[\s/>])/i.test(tag)) continue;
    const attrs = Object.fromEntries([...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)].map(m => [m[1].toLowerCase(), unescapeHtml(m[2] ?? m[3] ?? m[4])]));
    const kind = (attrs.property ?? attrs.name)?.trim().toLowerCase();
    if ((OG_IMAGE_KINDS.has(kind) || TWITTER_IMAGE_KINDS.has(kind)) && attrs.content?.trim()) images.push({kind, content: attrs.content.trim()});
   }
   for (const image of images.sort((a, b) => Number(OG_IMAGE_KINDS.has(b.kind)) - Number(OG_IMAGE_KINDS.has(a.kind)))) {
    try {
     const source_url = publicUrl(new URL(image.content, response.url).href).href;
     if (!found.some(source => source.source_url === source_url)) found.push({source_url, page_url: response.url, origin: OG_IMAGE_KINDS.has(image.kind) ? 'official-og-image' : 'official-twitter-image'});
    } catch (error) { errors.push(error.message); }
   }
   if (found.length === before) errors.push('WEBSITE_OG_IMAGE_MISSING');
  } catch (error) { errors.push(error.message); }
 }
 if (!found.length) throw Error(errors.join(';') || 'OSM_IMAGE_COMMONS_WEBSITE_TAGS_MISSING');
 return {found, errors};
}

// Use the existing host ImageMagick decoder, without adding a dependency.
export function optimizePhoto(input, {decoder = decoderName()} = {}) {
 return new Promise((done, fail) => {
  const child = spawn(decoder, ['-limit', 'memory', '128MiB', '-limit', 'map', '128MiB', '-[0]', '-auto-orient', '-resize', '480x320^', '-gravity', 'center', '-extent', '480x320', '-strip', '-quality', '82', 'webp:-'], {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
  const chunks = []; let size = 0;
  const timer = setTimeout(() => { child.kill(); fail(Error('IMAGE_OPTIMIZER_TIMEOUT')); }, 15000);
  child.on('error', () => { clearTimeout(timer); fail(Error('IMAGE_OPTIMIZER_REQUIRED')); });
  child.stdout.on('data', data => { size += data.length; if (size > MAX_IMAGE_BYTES) { child.kill(); fail(Error('IMAGE_OUTPUT_TOO_LARGE')); } else chunks.push(data); });
  child.stderr.resume(); child.stdin.on('error', () => {});
  child.on('close', code => { clearTimeout(timer); code === 0 ? done(Buffer.concat(chunks)) : fail(Error('IMAGE_OPTIMIZER_FAILED')); });
  child.stdin.end(input);
 });
}

async function safeDirectories(root) {
 for (const segment of ['state', 'state/cloud', 'state/cloud/images', DIRECTORY]) {
  const directory = resolve(root, segment);
  await mkdir(directory, {recursive: true});
  if ((await lstat(directory)).isSymbolicLink()) throw Error('IMAGE_DIRECTORY_SYMLINK');
 }
}
async function atomicJson(file, value) {
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}
function fileOf(row) {
 if (!/^osm-(node|way|relation)-\d+$/.test(row.venue_id)) throw Error('VENUE_ID_INVALID');
 return `${DIRECTORY}/${row.venue_id}.webp`;
}
async function removePhoto(root, row) {
 // Never follow an arbitrary old ledger path for deletion.
 if (row.file && row.file !== fileOf(row)) throw Error('LEDGER_FILE_OUTSIDE_DIRECTORY');
 await rm(resolve(root, fileOf(row)), {force: true});
}

export async function runDanangMedia({root = '.', execute = false, limit = 30, now = Date.now(), fetchImpl, wait, decode = decodeImage, optimize = optimizePhoto, removedIds = []} = {}) {
 if (!Number.isInteger(limit) || limit < 15 || limit > 100) throw Error('LIMIT_MUST_BE_15_TO_100');
 const input = await json(resolve(root, 'state/out/danang-osm-venues.json'));
 if (input.fixtureOnly && execute && !fetchImpl) throw Error('FIXTURE_LIVE_FETCH_FORBIDDEN');
 const venues = [...(input.cinemas ?? []), ...(input.venues ?? []).filter(v => ['food', 'cafe', 'cinema'].includes(v.category))];
 // Website sources must not be starved by the first page of OSM venues.
 const hasWebsite = venue => Boolean(websiteOf(venue.tags));
 const picks = [...new Map(venues.map(v => [v.id, v])).values()]
  .sort((a, b) => Number(hasWebsite(b)) - Number(hasWebsite(a))).slice(0, limit);
 if (picks.length < 15) throw Error('AT_LEAST_15_VENUES_REQUIRED');
 const withWebsite = picks.filter(hasWebsite).length;
 if (!execute) return {status: 'DRY_RUN', total: venues.length, selected: picks.length, withWebsite, network: false};
 let previous;
 try { previous = await json(resolve(root, LEDGER)); } catch (error) { if (error.code !== 'ENOENT') throw error; previous = {records: []}; }
 if (!Array.isArray(previous.records)) throw Error('LEDGER_RECORDS_INVALID');
 const records = new Map(previous.records.map(row => [row.venue_id, row])), removed = new Set(removedIds);
 const request = mediaRequester({fetchImpl, wait});
 await safeDirectories(root);
 for (const id of removed) {
  const row = records.get(id) ?? {venue_id: id, file: null, source_url: null, page_url: null};
  await removePhoto(root, row);
  records.set(id, {...row, status: 'REMOVED', file: null, fetched_at: new Date(now).toISOString(), reason: 'OWNER_REMOVAL_REQUEST'});
 }
 const selectedIds = new Set(picks.map(v => v.id));
 const accepted = [...records.values()].filter(r => r.status === 'ACTIVE' && !selectedIds.has(r.venue_id)).map(r => ({...r.quality, url: r.source_url}));
 for (const venue of picks) {
  const old = records.get(venue.id);
  if (old?.status === 'REMOVED') { await removePhoto(root, old); continue; }
  const row = {venue_id: venue.id, file: null, source_url: null, page_url: null, fetched_at: new Date(now).toISOString(), status: 'MISSING'};
  const failures = [];
  try {
   const {found: sources, errors} = await candidates(venue, request);
   failures.push(...errors);
   for (const source of sources) {
    try {
     delete row.license; delete row.attribution;
     Object.assign(row, source);
     const response = await request(source.source_url, {max: MAX_IMAGE_BYTES, type: /^image\/(jpeg|webp|png)(?:;|$)/i});
     const raster = await decode(response.data), width = raster.originalWidth ?? raster.width, height = raster.originalHeight ?? raster.height;
     if (Math.min(width, height) < 720) throw Error('IMAGE_TOO_SMALL');
     const quality = {...analyzeRaster(raster, {contentHash: digest(response.data), byteLength: response.data.length}), width, height};
     if (quality.whiteRatio >= .98 || quality.topBandRatio >= .035) throw Error('IMAGE_QUALITY_REJECTED');
     if (accepted.some(prior => duplicateImages({...quality, url: response.url}, prior))) throw Error('DUPLICATE_IMAGE');
     const output = await optimize(response.data), check = await decode(output);
     if (check.originalWidth !== undefined ? check.originalWidth !== 480 || check.originalHeight !== 320 : check.width !== 480 || check.height !== 320) throw Error('DERIVATIVE_DIMENSIONS_INVALID');
     if (output.toString('ascii', 0, 4) !== 'RIFF' || output.toString('ascii', 8, 12) !== 'WEBP') throw Error('DERIVATIVE_FORMAT_INVALID');
     row.file = fileOf(row);
     await writeFile(resolve(root, row.file) + '.tmp', output);
     await rename(resolve(root, row.file) + '.tmp', resolve(root, row.file));
     Object.assign(row, {status: 'ACTIVE', aiGenerated: false, quality, width: 480, height: 320, output_hash: digest(output), fetched_at: new Date(now).toISOString(), source_url: response.url});
     accepted.push({...quality, url: response.url}); break;
    } catch (error) { row.file = null; failures.push(error.message); }
   }
   if (row.status !== 'ACTIVE') row.reason = failures.join(';');
  } catch (error) { row.reason = error.message; }
  if (row.status !== 'ACTIVE' && old?.file) await removePhoto(root, old);
  records.set(venue.id, row);
 }
 const ledger = {schema: 'jayt-danang-photo-ledger-v1', records: [...records.values()]};
 await atomicJson(resolve(root, LEDGER), ledger);
 return {status: 'READY', selected: picks.length, withWebsite, active: picks.filter(v => records.get(v.id)?.status === 'ACTIVE').length, total: picks.length, missing: picks.filter(v => records.get(v.id)?.status === 'MISSING').length, removed: ledger.records.filter(r => r.status === 'REMOVED').length};
}

export async function auditDanangLedger({root = '.', decode = decodeImage} = {}) {
 const ledger = await json(resolve(root, LEDGER)), findings = [], items = [];
 if (ledger.schema !== 'jayt-danang-photo-ledger-v1' || !Array.isArray(ledger.records) || ledger.records.length < 15) return {status: 'FAIL', active: 0, findings: [{reason: 'LEDGER_SCHEMA_OR_COVERAGE_INVALID'}]};
 const seen = new Set(), qualities = [];
 for (const row of ledger.records ?? []) {
  try {
   fileOf(row);
   if (seen.has(row.venue_id)) throw Error('LEDGER_DUPLICATE_VENUE');
   seen.add(row.venue_id);
   if (!['ACTIVE', 'REMOVED', 'MISSING'].includes(row.status) || !Number.isFinite(Date.parse(row.fetched_at))) throw Error('LEDGER_STATUS_OR_TIME_INVALID');
   if (row.status !== 'ACTIVE') { if (row.file || !row.reason) throw Error('INACTIVE_FILE_OR_REASON_INVALID'); continue; }
   if (row.file !== fileOf(row) || row.aiGenerated !== false) throw Error('LEDGER_FILE_OR_AI_INVALID');
   publicUrl(row.source_url); publicUrl(row.page_url);
   if (row.origin === 'osm-commons' && !filterCommonsImages([{url: row.source_url, descriptionurl: row.page_url,
    extmetadata: {LicenseShortName: {value: row.license}, Artist: {value: row.attribution}}}]).length) throw Error('LEDGER_COMMONS_ATTRIBUTION_INVALID');
   if (row.width !== 480 || row.height !== 320 || !(Math.min(row.quality?.width, row.quality?.height) >= 720) ||
       !row.quality?.contentHash || !Number.isFinite(row.quality.whiteRatio) || row.quality.whiteRatio >= .98 ||
       !Number.isFinite(row.quality.topBandRatio) || row.quality.topBandRatio >= .035) throw Error('LEDGER_QUALITY_INVALID');
   const quality = {...row.quality, url: row.source_url};
   if (qualities.some(prior => duplicateImages(quality, prior))) throw Error('LEDGER_DUPLICATE_IMAGE');
   const data = await readFile(resolve(root, row.file)), raster = await decode(data);
   if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP' || digest(data) !== row.output_hash || (raster.originalWidth ?? raster.width) !== 480 || (raster.originalHeight ?? raster.height) !== 320) throw Error('LEDGER_FILE_INVALID');
   qualities.push(quality);
   items.push({id: row.venue_id, media: {src: '/' + row.file, width: 480, height: 320, placeholderColor: '#eeeeee', fallback: {active: false}}});
  } catch (error) { findings.push({venue_id: row.venue_id, reason: error.message}); }
 }
 findings.push(...imgAudit.auditSnapshot({shelves: [{items}]}));
 return {status: findings.length ? 'FAIL' : 'PASS', active: items.length, findings};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.some(a => !['--execute', '--audit'].includes(a) && !/^--(?:limit=\d+|remove=osm-(?:node|way|relation)-\d+)$/.test(a))) throw Error('ARGUMENT_INVALID');
  const result = args.includes('--audit') ? await auditDanangLedger() : await runDanangMedia({execute: args.includes('--execute'), limit: Number(args.find(a => a.startsWith('--limit='))?.split('=')[1] ?? 30), removedIds: args.filter(a => a.startsWith('--remove=')).map(a => a.slice(9))});
  console.log(JSON.stringify(result)); if (result.status === 'FAIL') process.exitCode = 1;
 } catch (error) { console.error('DANANG_MEDIA_FAILED', error.message); process.exitCode = 1; }
}
