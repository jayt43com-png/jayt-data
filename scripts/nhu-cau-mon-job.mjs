// nhu-cau-mon-job.mjs (12/12 M1, TĐH): lấy thêm món đúng nhu cầu khách (config/nhu-cau-mon.json) từ bản quét AccessTrade trên mây (nhánh at-scan).
// Đi đúng bước của deal-tiki: parseDealRow (link, ảnh, giá, tuổi nguồn) rồi verifyTikiDeals (hỏi lại giá và còn hàng). Link /go do cloud-feed-jobs kiểm như mọi món.
// Ra state/out/nhu-cau-history-candidates.json; không ghi D1, không bấm link.
import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseDealRow, verifyTikiDeals} from './deal-feed-job.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import {extractAtScanBranch} from '../lib/at-deep-deals-catalog.mjs';
import {docNhuCau, dungNhuCau, chonTuQuet, dongFeed, TUOI_QUET_MS} from '../lib/nhu-cau-mon.mjs';

export const RA = 'state/out/nhu-cau-history-candidates.json';
// Chưa có câu trả lời từ sàn (mạng, chặn): giữ bản đã kiểm trước đó với giờ cũ. Sai giá hay hết hàng thì bỏ ngay.
const CHUA_RO = new Set(['PRODUCT_HTTP', 'PRODUCT_TIMEOUT', 'PRODUCT_CONTENT_TYPE', 'PRODUCT_FETCH_OR_PARSE_FAILED']);
const dem = rows => rows.reduce((o, r) => ({...o, [r]: (o[r] ?? 0) + 1}), {});

export async function layTheoNhuCau({nhuCau, khoi, cu = [], now = Date.now(), fetchImpl = globalThis.fetch}) {
 const records = new Map(), bao = [];
 for (const n of nhuCau) {
  const {mon, boKhoi} = chonTuQuet(khoi, n, {now}), truot = [], feed = {records: [], held: []};
  for (const x of mon) {
   const q = parseDealRow(dongFeed(x), n.san, [], now);
   if (q.held) truot.push(q.held); else feed.records.push(q.record);
  }
  const guard = guardFeed(feed.records.map(r => ({...r, merchant: undefined})), {now});
  if (guard.status === 'HELD') { const hong = new Set(guard.held.map(h => h.index)); truot.push(...guard.held.map(h => h.reason ?? 'GUARD')); feed.records = feed.records.filter((_r, i) => !hong.has(i)); }
  const vuot = Math.max(0, feed.records.length - n.suat);
  feed.records = feed.records.slice(0, n.suat);
  const kiem = feed.records.length ? await verifyTikiDeals(feed, {fetchImpl, now: () => now}) : {calls: 0, matched: 0, results: []};
  const chuaRo = new Set(kiem.results.filter(r => CHUA_RO.has(r.reason)).map(r => String(r.id)));
  truot.push(...kiem.results.filter(r => r.reason).map(r => r.reason));
  for (const r of feed.records) if (!records.has(r.product_id)) records.set(r.product_id, {...r, id: r.domain + ':' + r.product_id, platform: n.platform, merchant: undefined, nhu_cau: n.id, fixtureOnly: false});
  let giuCu = 0;
  for (const r of cu) if (r?.nhu_cau === n.id && !records.has(r.product_id) && chuaRo.has(String(r.product_id)) && dungNhuCau(r, n) &&
   Date.parse(r.observed_at) <= now && now - Date.parse(r.observed_at) <= TUOI_QUET_MS) { records.set(r.product_id, r); giuCu++; }
  bao.push({id: n.id, trong_quet: mon.length, khoi_bo: boKhoi.length, hoi_gia: kiem.calls, dat: feed.records.length, giu_ban_cu: giuCu, vuot_suat: vuot, truot: dem(truot)});
 }
 return {records: [...records.values()], bao};
}

export async function docKhoi(dir, {readdir} = {}) {
 const fs = await import('node:fs/promises');
 const khoi = [];
 for (const ten of await (readdir ?? fs.readdir)(dir)) khoi.push({ten, doc: JSON.parse(await readFile(join(dir, ten), 'utf8'))});
 return khoi;
}

export async function chay({root = '.', now = Date.now(), execute = false, fetchImpl, scanDir} = {}) {
 const nhuCau = docNhuCau(JSON.parse(await readFile(join(root, 'config/nhu-cau-mon.json'), 'utf8')));
 const san = [...new Set(nhuCau.map(n => n.san.replaceAll('.', '\\.')))].join('|');
 const quet = scanDir ? {dir: scanDir} : await extractAtScanBranch({root, match: new RegExp('/(?:' + san + ')-b\\d+\\.json$')});
 if (!quet) return {status: 'HELD', reason: 'AT_SCAN_KHONG_CO_KHOI', records: 0};
 const khoi = await docKhoi(quet.dir);
 if (!scanDir) await rm(quet.dir, {recursive: true, force: true});
 let cu = [];
 try { cu = JSON.parse(await readFile(join(root, RA), 'utf8')).records ?? []; } catch (e) { if (e.code !== 'ENOENT') console.error('NHU_CAU_BAN_CU_HONG'); }
 const {records, bao} = await layTheoNhuCau({nhuCau, khoi, cu, now, ...(fetchImpl ? {fetchImpl} : {})});
 // Nguồn không cho món nào thì báo lỗi và để nguyên tệp cũ; bên đọc tự bỏ món quá 24 giờ.
 if (!records.length) return {status: 'HELD', reason: 'NHU_CAU_0_MON', records: 0, khoi: khoi.length, nhu_cau: bao};
 if (execute) {
  const file = join(root, RA);
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file + '.tmp', JSON.stringify({schema: 'jayt-nhu-cau-mon-ra-v1', fixtureOnly: false, generatedAt: new Date(now).toISOString(), records}, null, 1) + '\n');
  await rename(file + '.tmp', file);
 }
 return {status: execute ? 'READY' : 'DRY_RUN', records: records.length, khoi: khoi.length, nhu_cau: bao};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const a = process.argv.slice(2);
 let kq;
 try {
  if (a.length !== 1 || !['--execute', '--dry-run'].includes(a[0])) throw Error('THAM_SO_SAI');
  kq = await chay({execute: a[0] === '--execute'});
 } catch (e) { kq = {status: 'HELD', reason: String(e?.message ?? e).slice(0, 120), records: 0}; }
 console.log('NHU_CAU_MON ' + JSON.stringify(kq));
 if (kq.status === 'HELD') process.exitCode = 1;
}