import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {decodeImage, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';
import {analyzeRaster} from '../lib/image-picker.mjs';
import {assessFeedImage} from './image-fetch-host.mjs';
import {AUTO_OWNER, aiName, safeHttps, ccLicense, campaignRights, candidateRights, gateAutoImages, photoCredits} from '../lib/image-auto-gate.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import {traceAffiliate} from './redirect-evidence.mjs';
import {redirectHttp} from './cloud-feed-jobs.mjs';
import {REDIRECT_PROOF_TTL_MS, REDIRECT_PROOF_RENEW_MS} from '../lib/redirect-proof-age.mjs';

const plain = value => String(value ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();
async function responseBytes(response, max) {
 if (Number(response.headers.get('content-length')) > max || !response.body) throw Error('IMAGE_RESPONSE_LIMIT');
 const reader = response.body.getReader(), chunks = []; let size = 0;
 try {
  while (true) {
   const {value, done} = await reader.read(); if (done) break;
   size += value.length;
   if (size > max) throw Error('IMAGE_RESPONSE_LIMIT');
   chunks.push(value);
  }
 } finally { await reader.cancel(); }
 return Buffer.concat(chunks);
}
async function api(url, transport) {
 const response = await transport(url, {redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000)});
 if (response.status !== 200) throw Error('IMAGE_SOURCE_HTTP_FAILED');
 return JSON.parse((await responseBytes(response, 2 * 1024 * 1024)).toString('utf8'));
}
// Exact asset identity comes from the source ledger, never an arbitrary search
// result for a dish, city or venue with a similar name.
export async function discoverImages(item, {transport = globalThis.fetch, now = Date.now()} = {}) {
 const observedAt = new Date(now).toISOString();
 if (item.product) return (item.product.images ?? []).slice(0, 20).map(image => ({
  url: typeof image === 'string' ? image : image.url, provider: 'official-feed',
  sourceUrl: item.product.feed?.source_url, observedAt: item.product.feed?.observed_at, aiGenerated: image.aiGenerated ?? false
 }));
 if (item.commonsTitle) {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.search = new URLSearchParams({action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|extmetadata',
   titles: 'File:' + item.commonsTitle.replace(/^File:/, '')}).toString();
  const result = await api(url.href, transport), candidates = [];
  for (const page of Object.values(result.query?.pages ?? {})) {
   const info = page.imageinfo?.[0], meta = info?.extmetadata;
   if (!info || !meta || aiName(JSON.stringify(page)) || !/photograph/i.test(meta.Categories?.value ?? '')) continue;
   candidates.push({url: info.url, provider: 'commons', sourceUrl: info.descriptionurl, observedAt,
    aiGenerated: false, mediaType: 'photograph', subjectId: item.id, title: plain(meta.ObjectName?.value || page.title),
    creator: plain(meta.Artist?.value), licenseUrl: meta.LicenseUrl?.value,
    creatorUrl: safeHttps(meta.Artist?.value?.match(/href=["'](https:[^"']+)["']/i)?.[1])?.href ?? null,
    credit: plain(meta.Credit?.value),
    allowedHosts: ['upload.wikimedia.org']});
  }
  return candidates;
 }
 if (item.openverseId) {
  if (!/^[a-f0-9-]{36}$/i.test(item.openverseId)) throw Error('IMAGE_OPENVERSE_ID_INVALID');
  const result = await api('https://api.openverse.org/v1/images/' + item.openverseId + '/', transport);
  if (result.id !== item.openverseId || !ccLicense(result.license_url) || aiName(JSON.stringify(result)) ||
      result.category !== 'photograph') return [];
  return [{url: result.url, sourceUrl: result.foreign_landing_url, provider: 'openverse', observedAt,
   aiGenerated: false, mediaType: 'photograph', subjectId: item.id, title: plain(result.title), creator: plain(result.creator),
   creatorUrl: safeHttps(result.creator_url)?.href ?? null, credit: plain(result.attribution),
   licenseUrl: result.license_url, allowedHosts: item.allowedImageHosts ?? []}];
 }
 return [];
}
async function imageBytes(candidate, transport) {
 let url = candidate.url;
 for (let hop = 0; hop < 4; hop++) {
  const parsed = safeHttps(url), original = safeHttps(candidate.url);
  if (!parsed || parsed.hostname !== original?.hostname) throw Error('IMAGE_REDIRECT_HOST_INVALID');
  const response = await transport(url, {redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000)});
  if ([301, 302, 303, 307, 308].includes(response.status)) {
   const location = response.headers.get('location'); await response.body?.cancel();
   if (!location) throw Error('IMAGE_REDIRECT_INVALID');
   url = new URL(location, url).href; continue;
  }
  if (response.status !== 200 || !/^image\/(jpeg|png|webp)(;|$)/i.test(response.headers.get('content-type') ?? '')) {
   await response.body?.cancel(); throw Error('IMAGE_HTTP_OR_TYPE_INVALID');
  }
  return responseBytes(response, MAX_IMAGE_BYTES);
 }
 throw Error('IMAGE_REDIRECT_LIMIT');
}
// 02/12: 270 redirect proofs expired at the same minute (24 h after the nightly sweep) between deal-image-job and build-snapshot, and one stale proof held EVERY picture (0 deals). Drop only the expired product pictures; the gate still checks all that remain.
// Keep the original photo, rights, feed and retrieval dates. Only replace an expired
// redirect report with an exact, independently checked HOST report from this build.
export function refreshImageLinks(registry, input, links, now) {
 if (!Array.isArray(links) || !Array.isArray(registry?.images) || !Array.isArray(input?.items) || input.fixtureOnly !== false)
  return {registry,input,refreshed:0};
 const byLink=new Map(), updates=new Map(), items=new Map(input.items.filter(Boolean).map(x=>[x.kind+':'+x.id,x]));
 for (const link of links) {
  const r=link?.redirect_report, at=Date.parse(r?.checked_at);
  if (!link?.aff_link || !link.destination_url || link.status!=='verified' || link.fixtureOnly!==false ||
      r?.schema!=='jayt-redirect-evidence-v1'||(r.status!=null && r.status!=='PASS')||r.channel!==link.platform||r.mode!=='HOST'||r.fixtureOnly!==false||
      !Array.isArray(r.results)||!(at<=now && now-at<=REDIRECT_PROOF_TTL_MS)) continue;
  const key=JSON.stringify([link.platform,link.aff_link,link.destination_url]);
  if (at>(byLink.get(key)?.at??-Infinity)) byLink.set(key,{at,report:r});
 }
 const images=registry.images.map(img=>{
  if (img?.owner!==AUTO_OWNER || img.kind!=='deal' || img.fixtureOnly!==false || img.aiGenerated!==false ||
      img.publication!=='READY' || img.candidate?.provider!=='official-feed') return img;
  const key=img.kind+':'+img.itemId, item=items.get(key), product=item?.product;
  const old=Date.parse((img.candidate.redirectReport??item?.redirectReport)?.checked_at);
  if (!product || !Number.isFinite(old) || now-old<=REDIRECT_PROOF_TTL_MS) return img;
  const fresh=byLink.get(JSON.stringify([product.platform,product.aff_link,product.product_url]))?.report;
  if (!fresh) return img;
  try {
   if (!fresh.results.some(r=>r?.start_url===product.aff_link && r.source_url===product.product_url &&
      redirectResultPass(r,product.platform,undefined,{product_url:product.product_url,aff_link:product.aff_link}))) return img;
   const next={...img,candidate:{...img.candidate,redirectReport:fresh}};
   const updated={...item,redirectReport:fresh};
   if(gateHarvestImages({...registry,images:[next],rejections:[]},{...input,items:[updated]},{now}).status!=='PASS')return img;
   updates.set(key,updated);
   return next;
  } catch { return img; }
 });
 if(!updates.size)return {registry,input,refreshed:0};
 return {registry:{...registry,images},input:{...input,items:input.items.map(i=>updates.get(i?.kind+':'+i?.id)??i)},refreshed:updates.size};
}

export function dropExpiredHarvest(registry, input, {now = Date.now()} = {}) {
 if (!Array.isArray(registry?.images) || !Array.isArray(input?.items) || input.fixtureOnly === true) return {registry, input, expired: 0};
 const dead = new Set(), key = row => row.kind + ':' + row.itemId;
 const itemByKey = new Map(input.items.filter(Boolean).map(item => [item.kind + ':' + item.id, item]));
 for (const image of registry.images) {
  if (!image) continue;
  const report = image.candidate?.redirectReport ?? itemByKey.get(key(image))?.redirectReport;
  const stamp = image.owner === AUTO_OWNER && image.candidate?.provider === 'official-feed' ? Date.parse(report?.checked_at) : NaN;
  if (Number.isFinite(stamp) && now - stamp > REDIRECT_PROOF_TTL_MS) dead.add(key(image));
 }
 if (!dead.size) return {registry, input, expired: 0};
 return {registry: {...registry, images: registry.images.filter(image => !image || image.owner !== AUTO_OWNER || !dead.has(key(image)))},
  input: {...input, items: input.items.filter(item => !item || !dead.has(item.kind + ':' + item.id))}, expired: dead.size};
}
// Rejections suppress images only; they never grant image publication rights.
export function gateHarvestImages(registry, input, {now = Date.now()} = {}) {
 const gate = gateAutoImages(registry, input, {now});
 const rejected = new Set((registry?.rejections ?? []).filter(record => {
  const item = input?.items?.find(item => item.id === record.itemId && item.kind === record.kind);
  return item?.product && record.platform === item.product.platform && record.media?.rejected?.length > 0 &&
   record.media.rejected.every(entry => Array.isArray(entry.reasons) && entry.reasons.length > 0 &&
    item.product.images.some(image => (typeof image === 'string' ? image : image.url) === entry.url)) &&
   !registry.images.some(image => image.owner === AUTO_OWNER && image.itemId === item.id);
 }).map(record => record.itemId));
 const failures = gate.failures.filter(failure => failure.reason !== 'IMAGE_RECORD_MISSING_OR_DUPLICATE' || !rejected.has(failure.id));
 return {...gate, failures, status: failures.length ? 'HELD' : 'PASS'};
}
// 04/12 TĐH (gốc 15/48 sách Tiki mất bìa, có cả cuốn đứng đầu kệ): luật "dải trên đầu ảnh" (topBandRatio: dải màu đều
// hoặc >= 3 hàng chữ trong 20% phía trên) bắt dải quảng cáo của người bán trên ẢNH SẢN PHẨM, nhưng bìa sách luôn có
// tên tác giả/tủ sách ở mép trên -> bìa thật của Tiki bị loại TOP_BAND_SUSPECT. Với kind 'book' của TIKI (ảnh bìa nhà xuất bản trên tikicdn)
// coi dải trên là thiết kế bìa; ảnh sách người bán Shopee/Lazada tự đăng hay bị chèn dải quảng cáo -> vẫn chặn
// (topBandRatio 0, giữ số đo gốc ở topBandRaw để soát); mọi cổng khác (ảnh trắng, độ phân giải, ảnh trùng, quyền ảnh) giữ nguyên.
export function qualityForKind(quality, kind, platform) {
 if (!quality || kind !== 'book' || platform !== 'tiki' || !(quality.topBandRatio > 0)) return quality;
 return {...quality, topBandRaw: quality.topBandRatio, topBandRatio: 0};
}
export async function harvestImages(input, {registry, transport = globalThis.fetch, discover = discoverImages, decoder, now = Date.now(), proofOnly = false, deadline = Infinity, previousImages = []} = {}) {
 if (input?.schema !== 'jayt-image-harvest-v1' || !Array.isArray(input.items) || !input.items.length || input.items.length > 2000 ||
     input.items.some(item => !item || !/^[a-zA-Z0-9_:.-]{1,180}$/.test(item.id) || !['restaurant', 'cafe', 'book', 'event', 'deal'].includes(item.kind)) ||
     new Set(input.items.map(item => item.id)).size !== input.items.length || registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images)) throw Error('IMAGE_HARVEST_INPUT_INVALID');
 const records = [], rejections = [], failures = [], cache = new Map();
 const priorById = new Map(previousImages.filter(img=>img?.owner===AUTO_OWNER && !img.fixtureOnly &&
  img.publication==='READY' && img.aiGenerated===false && img.quality?.measurement==='LOCAL_PIXELS' &&
  img.quality?.httpStatus===200 && /^[0-9a-f]{64}$/.test(img.quality.contentHash) &&
  Date.parse(img.retrievedAt)<=now && now-Date.parse(img.retrievedAt)<86400000)
  .map(img=>[img.kind+':'+img.itemId,img]));
 for (const item of input.items) {
  let selected = null;
  const rejected = [];
  try {
   if (item.product && campaignRights(item, {now})) {
    failures.push({id: item.id, reason: 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED'}); continue;
   }
   const candidates = await discover(item, {transport, now});
   if (!candidates.length) failures.push({id: item.id, reason: 'IMAGE_SOURCE_LEDGER_ENTRY_MISSING'});
   // Refresh the full redirect chain on the host; ledger PASS flags alone are
   // insufficient. Fixture reports never escape into a live inventory.
   let redirectReport;
   if (item.product && input.fixtureOnly !== true) {
    const existing = item.redirectReport;
    const validExisting = existing?.schema === 'jayt-redirect-evidence-v1' && existing.channel === item.product.platform &&
     existing.mode === 'HOST' && existing.fixtureOnly === false && Date.parse(existing.checked_at) <= now &&
     now - Date.parse(existing.checked_at) <= REDIRECT_PROOF_TTL_MS && existing.results?.some(result =>
      result?.start_url === item.product.aff_link && result?.source_url === item.product.product_url &&
      redirectResultPass(result, item.product.platform, undefined, {product_url: item.product.product_url, aff_link: item.product.aff_link}));
    // Renew after 6 days (07/12, was 18 h: every renewal is a real AccessTrade click): a proof about to expire must outlive the slow snapshot step. If the renewal fails, a still valid proof is kept.
    if (proofOnly && !validExisting) { failures.push({id:item.id,reason:'IMAGE_AFFILIATE_PROOF_REQUIRED'}); continue; }
    if (validExisting && (proofOnly || now - Date.parse(existing.checked_at) <= REDIRECT_PROOF_RENEW_MS)) redirectReport = existing;
    else try {
     const traced = await traceAffiliate(item.product, {http: redirectHttp(transport)});
     const tracedOk = traced?.start_url === item.product.aff_link && traced?.source_url === item.product.product_url &&
      redirectResultPass(traced, item.product.platform, undefined, {product_url: item.product.product_url, aff_link: item.product.aff_link});
     if (validExisting && !tracedOk) redirectReport = existing;
     else redirectReport = {schema: 'jayt-redirect-evidence-v1', channel: item.product.platform, mode: 'HOST', fixtureOnly: false, checked_at: new Date(now).toISOString(), results: [traced]};
    } catch (error) { if (!validExisting) throw error; redirectReport = existing; }
   }
   for (const candidate of candidates.slice(0, 20)) {
    if (redirectReport) candidate.redirectReport = redirectReport;
    const reason = candidateRights(item, candidate, {now, fixtureOnly: input.fixtureOnly === true});
    if (reason) { failures.push({id: item.id, reason}); continue; }
    try {
     const prior = priorById.get(item.kind+':'+item.id);
     const reuse = proofOnly && item.product && prior && prior.imageUrl===candidate.url &&
      prior.candidate?.url===candidate.url && prior.candidate.provider==='official-feed' &&
      prior.candidate.sourceUrl===candidate.sourceUrl && prior.candidate.redirectReport?.results?.some(
       r=>r.source_url===item.product.product_url && r.start_url===item.product.aff_link);
     if (reuse) cache.set(candidate.url,{...prior.quality});
     if (!cache.has(candidate.url)) {
      if (Date.now()>=deadline) { failures.push({id:item.id,reason:'IMAGE_BATCH_DEADLINE'});continue; }
      const bytes = await imageBytes(candidate, transport), raster = await decodeImage(bytes, {decoder});
      cache.set(candidate.url, {...analyzeRaster(raster, {byteLength: bytes.length,
       contentHash: createHash('sha256').update(bytes).digest('hex')}), httpStatus: 200});
     }
     const quality = qualityForKind(cache.get(candidate.url), item.kind, item.product?.platform ?? item.platform);
     if (item.product) {
      const previous = records.filter(record => record.kind === item.kind &&
       (input.items.find(other => other.id === record.itemId)?.product?.block ?? null) === (item.product.block ?? null))
       .map(record => ({...record.quality, url: record.url}));
      const scored = assessFeedImage(candidate, quality, previous);
      if (!scored.eligible) {
       rejected.push({url: candidate.url, reasons: scored.reasons});
       failures.push({id: item.id, reason: 'IMAGE_DOWNLOAD_OR_QUALITY_FAILED'}); continue;
      }
      if (selected && selected.quality.score >= scored.score) continue;
      quality.score = scored.score;
     }
     if (quality.width < 300 || quality.height < 300 || quality.topBandRatio >= .035 || quality.whiteRatio >= .98) throw Error('IMAGE_QUALITY_REJECTED');
     selected = {id: AUTO_OWNER + ':' + item.id, owner: AUTO_OWNER, itemId: item.id, kind: item.kind,
      imageUrl: candidate.url, url: candidate.url, aiGenerated: false, candidate, quality,
      ...(reuse ? {retrievedAt:prior.retrievedAt} : {}),
      fixtureOnly: input.fixtureOnly === true, publication: input.fixtureOnly ? 'HELD_FIXTURE' : 'READY',
      attributionDisplay: ccLicense(candidate.licenseUrl)?.attribution ? 'info-icon' : 'none'};
     if (!item.product) break;
    } catch { failures.push({id: item.id, reason: 'IMAGE_DOWNLOAD_OR_QUALITY_FAILED'}); }
   }
  } catch { failures.push({id: item.id, reason: 'IMAGE_SOURCE_UNAVAILABLE'}); }
  if (selected) {
   if (item.product) selected.media = {rejected};
   records.push(selected);
  } else if (item.product && rejected.length) {
   rejections.push({itemId: item.id, kind: item.kind, platform: item.product.platform, media: {rejected}});
  }
 }
 const ids = new Set(input.items.map(item => item.id));
 const next = {...registry, images: [...registry.images.filter(image => image.owner !== AUTO_OWNER || !ids.has(image.itemId)), ...records],
  rejections: [...(registry.rejections ?? []).filter(record => !ids.has(record.itemId)), ...rejections]};
 const gate = gateHarvestImages(next, input, {now});
 return {registry: next, credits: photoCredits(next, input), gate, failures};
}
async function optionalJson(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
// Roll back both files if any write/rename fails. CI concurrency serializes writers.
export async function writeImageBundle(entries, {write = writeFile, move = rename} = {}) {
 const previous = await Promise.all(entries.map(async ([file]) => {
  try { return await readFile(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
 }));
 const staged = entries.map(([file]) => file + '.' + randomUUID() + '.tmp');
 try {
  for (let i = 0; i < entries.length; i++) {
   await mkdir(dirname(entries[i][0]), {recursive: true});
   await write(staged[i], JSON.stringify(entries[i][1], null, 1) + '\n');
  }
  for (let i = 0; i < entries.length; i++) await move(staged[i], entries[i][0]);
 } catch (error) {
  for (let i = 0; i < entries.length; i++) {
   if (previous[i] === null) await rm(entries[i][0], {force: true});
   else await writeFile(entries[i][0], previous[i]);
  }
  throw error;
 } finally { for (const file of staged) await rm(file, {force: true}); }
}
export async function runImageHarvester({root = '.', inputFile = 'state/inbox/image-auto-harvester.json', fixture = false, transport, discover, decoder, now = Date.now()} = {}) {
 const finish = async result => {
  // Operational state is separate from the accepted inventory and never grants rights.
  const statusFile = join(root, fixture ? 'state/cloud-fixtures/images/V2-277.status.json' : 'state/V2-277.status.json');
  await writeImageBundle([[statusFile, {
   item: 'V2-277', implementation: 'DONE', ...result, checkedAt: new Date(now).toISOString(),
   scope: fixture ? '120 diagnostic placements only; not real-photo or public-URL acceptance.' : 'Source-ledger acquisition, rights gate, atomic registry and separate credits; no UI changes.',
   assumption: 'GIẢ ĐỊNH: nguồn thật được nạp theo config/image-auto-harvester.schema.json; quyền chiến dịch do người có thẩm quyền rà, không tự phê duyệt.',
   needs_data: result.status === 'READY' ? [] : [
    'Sổ nguồn ảnh thật đúng id snapshot: Commons File hoặc Openverse id đã đối chiếu chủ thể; sách/deal từ Product Feed chính thức.',
    'Bằng chứng quyền ảnh từng chiến dịch: APPROVED, campaignId, reviewedBy, reviewedAt, expiresAt, evidenceUrl.',
    'Kiểm trên host: HTTP 200, bytes ảnh ít nhất 300px, giấy phép và affiliate tới trang đích có tracking.'
   ]
  }]]);
  return result;
 };
 const input = fixture ? (await import('../fixtures/image-auto-harvester.sample.mjs')).imageFixture(now) : await optionalJson(join(root, inputFile));
 if (!input) return finish({status: 'NEEDS_DATA', reason: 'IMAGE_SOURCE_LEDGER_MISSING', checked: 0, rollback: true});
 if (!fixture && input.fixtureOnly === true) throw Error('IMAGE_FIXTURE_FORBIDDEN');
 if (input.schema === 'jayt-image-harvest-v1' && Array.isArray(input.items) && !input.items.length) {
  return finish({status: 'NEEDS_DATA', reason: 'IMAGE_SOURCE_LEDGER_EMPTY', checked: 0, rollback: true});
 }
 const registryFile = join(root, fixture ? 'state/cloud-fixtures/images/IMAGE_REGISTRY.json' : 'IMAGE_REGISTRY.json');
 const registry = (fixture ? null : await optionalJson(join(root, 'state/cloud/images/IMAGE_REGISTRY.json'))) ??
  await optionalJson(registryFile) ?? {schema: 'jayt-image-registry-v1', images: []};
 if (fixture) {
  const fixtureTools = await import('../fixtures/image-auto-harvester.sample.mjs');
  transport = fixtureTools.fixtureTransport;
  discover = fixtureTools.fixtureDiscover;
 }
 const result = await harvestImages(input, {registry, transport, discover, decoder, now});
 if (result.gate.status !== 'PASS') {
  const dependencies = result.failures.filter(failure =>
   ['IMAGE_SOURCE_LEDGER_ENTRY_MISSING', 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED'].includes(failure.reason));
  return finish({status: dependencies.length ? 'NEEDS_DATA' : 'HELD', checked: result.gate.checked,
   ...(dependencies.length ? {reason: 'IMAGE_SOURCE_OR_RIGHTS_INCOMPLETE', dependencies} : {}),
   failures: result.gate.failures, acquisitionFailures: result.failures, rollback: true});
 }
 const entries = [[registryFile, result.registry],
  [join(root, fixture ? 'state/cloud-fixtures/images/photo-credits.json' : 'state/out/photo-credits.json'), result.credits]];
 if (!fixture) entries.push([join(root, 'state/cloud/images/IMAGE_REGISTRY.json'), result.registry],
  [join(root, 'state/cloud/images/photo-credits.json'), result.credits]);
 await writeImageBundle(entries);
 return finish({status: fixture ? 'READY_OFFLINE' : 'READY', checked: result.gate.checked, fixtureOnly: fixture});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length && !['--fixture', '--live'].includes(args[0])) throw Error('IMAGE_ARGUMENT_INVALID');
  const result = await runImageHarvester({fixture: args[0] === '--fixture', decoder: process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'linux' ? 'convert' : 'magick')});
  console.log(JSON.stringify(result));
  if (result.status === 'HELD') process.exitCode = 2;
 } catch { console.error('IMAGE_AUTO_HARVEST_FAILED'); process.exitCode = 1; }
}
