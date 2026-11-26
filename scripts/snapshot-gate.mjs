import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {dirname, resolve} from 'node:path';
import {buildSnapshot, snapshotInputs} from './build-snapshot.mjs';
import {selectorInput} from './deal-selector.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {validateSnapshot, snapshotRegistry, shelfDiversityErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

// A deliberately small, reviewed presentation vocabulary, not a product feed.
// New copy must be reviewed here as well as in the renderer. Escaped strings and
// arbitrary templates are rejected instead of attempting to evaluate JavaScript.
const rendererLiterals = new Set([
 './traffic-client.js', 'visibilitychange',
 './lib/post-click-retention.mjs', 'jayt-local-retention',
 'Mua Khôn trên thiết bị này', 'Xem điều kiện mã',
 '${alert.sourceLabel} · Kiểm ${new Date(alert.checkedAt).toLocaleString(\'vi-VN\')}',
 'string', 'vi-VN', 'currency', 'VND', 'site-snapshot-v1', 'SNAPSHOT_INVALID',
 'section', 'h2', 'my-cabinet', 'p', 'article', 'h3', 'img', 'lazy', 'small',
 'Mã: ', 'details', 'summary', 'Xem điều kiện', 'AVAILABLE', 'a', 'Xem ưu đãi',
 'sponsored noopener', 'Nguồn', '/studio-api/snapshot', 'no-store', 'SNAPSHOT_UNAVAILABLE',
 'jayt-saved-snapshot-ids', '[]', 'shelves', 'status', 'undefined',
 'Dữ liệu đã hết hạn; đang chờ nguồn mới', 'Dữ liệu cập nhật ',
 'Chưa tải được dữ liệu; vui lòng thử lại sau.',
 '${item.source.label} · Kiểm ${new Date(item.source.checkedAt).toLocaleString(\'vi-VN\')}'
]);

// Gate new snapshot entrypoints explicitly. Legacy UI is outside this migration.
export function interfaceErrors(html, js) {
 const errors = [];
 // New entrypoints contain only an empty mount and reviewed presentation copy.
 // Anything visible beyond this shell must be created from the snapshot at runtime.
 const shellCopy = new Set(['Mỗi ngày chọn đáng tiền.', 'Trang tham chiếu dữ liệu JayT', 'Đang tải dữ liệu…']);
 const body = html.match(/<body\s*>([\s\S]*?)<\/body\s*>/i)?.[1];
 if (!body || /<!--|<!(?!doctype\s+html\s*>)|<\?|\bdata-[\w-]+\s*=/i.test(html) ||
  [...body.matchAll(/<\/?([\w-]+)\b/g)].some(match => !['main', 'h1', 'p', 'div'].includes(match[1].toLowerCase())) ||
  body.replace(/<[^>]*>/g, '\n').split('\n').some(value => value.trim() && !shellCopy.has(value.trim())) ||
  !/<div\s+id=["']shelves["']\s*>\s*<\/div>/.test(body) ||
  /<(?:main|h1|p|div)\b[^>]*\s(?!id=["'](?:status|shelves)["']|role=["']status["'])[\w-]+\s*=/i.test(body)) errors.push('EMBEDDED_HTML_DATA');
 if (/<a\b|\bhref\s*=\s*["'](?:https?:|\/\/|#)|<script\b(?![^>]*\bsrc=)|application\/(?:ld\+)?json/i.test(html)) errors.push('EMBEDDED_ACTION_OR_DATA');
 if (/\b(?:priceVnd|salePrice|listingPrice|coupon_code|aff_link|title|name|code)\s*:\s*(?:\d|["'`])/i.test(js) || /=\s*\[\s*\{/.test(js) || /innerHTML|insertAdjacentHTML|document\.write|eval\s*\(/.test(js)) errors.push('EMBEDDED_DATA_OR_HTML');
 const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
 const literals = code.match(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g) ?? [];
 if (literals.some(literal => !rendererLiterals.has(literal.slice(1, -1)))) errors.push('EMBEDDED_DATA_OR_HTML');
 const requests = [...js.matchAll(/\bfetch\s*\(([^,)]+)/g)];
 if (requests.length !== 1 || requests[0][1].trim() !== "'/studio-api/snapshot'" || /XMLHttpRequest|WebSocket|import\s*\(|https?:\/\//i.test(js)) errors.push('SNAPSHOT_ONLY_FETCH');
 for (const match of js.matchAll(/\.href\s*=\s*([^;\n]+)/g)) if (!['item.goPath', 'item.source.goPath', 'alert.goPath', 'alert.couponGoPath', 'alert.sourceGoPath'].includes(match[1].trim())) errors.push('BARE_HREF');
 // Attribute mutation is deliberately outside this small renderer contract.
 // This also rejects computed attribute names and namespace variants.
 if (/\bsetAttribute(?:NS|Node)?\s*\(|\]\s*(?:=(?!=)|\+=|\?\?=|\|\|=|&&=)|\.attributes\b|\.location\s*=|window\.open\s*\(|Object\.(?:assign|defineProperty|defineProperties)|Reflect\.(?:set|defineProperty)/i.test(js)) errors.push('BARE_HREF');
 // No inline handlers, extra scripts or external styles can smuggle another feed.
 const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
 if (scripts.length !== 1 || !/\bsrc=["'][A-Za-z0-9_.-]+\.js["']/.test(scripts[0][1]) || /\bon\w+\s*=|(?:src|href)=["'](?:https?:|\/\/)/i.test(html)) errors.push('UNREVIEWED_SCRIPT_OR_REMOTE_ASSET');
 return [...new Set(errors)];
}
export async function runSnapshotGate({snapshotFile = 'src/site-snapshot.json', routesFile = 'src/snapshot-routes.json', htmlFile = 'snapshot-render-demo.html', inputFile, input, now = Date.now()} = {}) {
 // Every failure names its file, field or rule (no bare SNAPSHOT_GATE_FAILED): the cloud log is the only place a scheduled run can be diagnosed.
 const read = async file => { try { return await readFile(file, 'utf8'); } catch (error) { throw Error('SNAPSHOT_FILE_' + (error?.code === 'ENOENT' ? 'MISSING' : 'UNREADABLE') + ':' + file); } };
 const parse = (text, file) => { try { return JSON.parse(text); } catch { throw Error('SNAPSHOT_FILE_INVALID_JSON:' + file); } };
 const [snapshot, links, html] = await Promise.all([snapshotFile, routesFile, htmlFile].map(read));
 const data = parse(snapshot, snapshotFile), routes = parse(links, routesFile);
 const errors = validateSnapshot(data, schema, {now, links: routes}).errors;
 input ??= inputFile ? parse(await read(inputFile), inputFile) : await snapshotInputs();
 const sources = new Map((input.catalog ? selectorInput(input.catalog).records : []).map(row =>
  [platformKey(row) + ':' + row.id, row]));
 errors.push(...shelfDiversityErrors(data.shelves, sources));
 const expected = buildSnapshot(input, {now: Date.parse(data.generatedAt)});
 if (JSON.stringify(expected) !== JSON.stringify(data)) errors.push('SNAPSHOT_SOURCE_MISMATCH');
 const used = new Set(expected.shelves.flatMap(s => s.items.map(item => item.goPath)).filter(Boolean));
 for (const detail of expected.productDetails ?? []) for (const row of [...detail.platform_prices, ...detail.similar]) used.add(row.goPath);
 for (const cell of Object.values(expected.assistantCombos?.budgets ?? {})) if (cell.answer) {
  used.add(cell.answer.product.goPath); used.add(cell.answer.coupon.goPath);
 }
 for (const combo of expected.assistantCombos?.tonight ?? []) used.add(combo.goPath);
 for (const entry of [...expected.copy.tips, ...Object.values(expected.copy.blockLeads)]) for (const source of entry.sources) used.add(source.goPath);
 for (const offer of [...Object.values(expected.basketFiller ?? {}), ...Object.values(expected.groupBuyOffer ?? {})]) {
  for (const candidate of offer?.fillerCandidates ?? (offer ? [offer] : []))
   for (const source of candidate.copy.sources) used.add(source.goPath);
 }
 for (const shelf of expected.shelves) for (const item of shelf.items) if (item.best_coupon?.source?.goPath) used.add(item.best_coupon.source.goPath);
 for (const offer of expected.listingOffers ?? []) {
  if (offer?.goPath) used.add(offer.goPath);
  if (offer?.best_coupon?.source?.goPath) used.add(offer.best_coupon.source.goPath);
 }
 if (JSON.stringify(snapshotRegistry(input.links ?? []).filter(link => used.has(link.goPath))) !== JSON.stringify(routes)) errors.push('SNAPSHOT_REGISTRY_MISMATCH');
 const script = html.match(/<script\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
 if (!script || !/^[A-Za-z0-9_.-]+\.js$/.test(script)) errors.push('SCRIPT_INVALID');
 else errors.push(...interfaceErrors(html, await read(resolve(dirname(htmlFile), script))));
 if (errors.length) throw Error('SNAPSHOT_GATE_FAILED:' + errors.join(','));
 return {schema: 'PASS', honesty: 'PASS', affiliate: 'PASS', interface: 'PASS'};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--snapshot': 'snapshotFile', '--routes': 'routesFile', '--html': 'htmlFile', '--input': 'inputFile'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
   const key = keys[args[i]], value = args[++i];
   if (!key || !value || value.startsWith('--')) throw Error('SNAPSHOT_ARGUMENT_INVALID');
   options[key] = value;
  }
  console.log(await runSnapshotGate(options));
 } catch (error) { console.error(String(error?.message ?? '').startsWith('SNAPSHOT_') ? error.message : 'SNAPSHOT_GATE_FAILED:UNEXPECTED:' + (error?.name ?? 'Error') + ':' + String(error?.message ?? '').split('\n')[0].slice(0, 200)); process.exitCode = 1; }
}
