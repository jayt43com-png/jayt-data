#!/usr/bin/env node
// 09/12 Chủ tịch "sân chơi live săn sale real time": đọc lịch phiên Shopee Live thật (API công khai live.shopee.vn, GET, không
// đăng nhập, không vượt chặn), lật hết trang theo has_more (luật 16), bọc link phòng live bằng deep_link JayT, ghi
// state/out/shopee-live-schedule.json. build-snapshot đọc tệp này thành trường liveSchedule.
// Mã thoát: 0 = có dòng mới; 2 = nguồn lỗi hoặc 0 dòng (luật 3: exit 0 mà 0 dòng là LỖI), tệp vẫn ghi HELD/ERROR và giữ bản cũ còn hạn.
// Gọi bởi .github/workflows/feed-jobs.yml mỗi giờ, trước bước dựng snapshot.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {SHOPEE_LIVE_PLAN_URL, SHOPEE_LIVE_NOW_URL, LIVE_JOB_MAX, normalizeShopeeLive, guardLiveSchedule} from '../lib/shopee-live-schedule.mjs';

export const DEFAULT_OUT = 'state/out/shopee-live-schedule.json';
const PAGE = 20, MAX_PAGES = 50;

async function defaultFetchJson(url) {
 const res = await fetch(url, {headers: {'user-agent': 'Mozilla/5.0', accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
 if (!res.ok) throw new Error('HTTP_' + res.status);
 return res.json();
}

async function readAll(base, fetchJson) {
 const list = [];
 let pages = 0, offset = 0;
 for (; pages < MAX_PAGES;) {
  const json = await fetchJson(`${base}?offset=${offset}&limit=${PAGE}`);
  pages++;
  if (json?.err_code !== 0 || !Array.isArray(json?.data?.list)) throw new Error('SHAPE_' + (json?.err_code ?? 'NA'));
  list.push(...json.data.list);
  if (!json.data.has_more || !json.data.list.length) break;
  offset += json.data.list.length;
 }
 return {list, pages};
}

export async function runShopeeLiveScheduleJob({outFile = DEFAULT_OUT, now = Date.now(), fetchJson = defaultFetchJson, log = () => {}} = {}) {
 let previous = null;
 try { previous = JSON.parse(await readFile(outFile, 'utf8')); } catch { previous = null; }
 let plan = {list: [], pages: 0}, live = {list: [], pages: 0}, fetchOk = true, error = null;
 try {
  plan = await readAll(SHOPEE_LIVE_PLAN_URL, fetchJson);
  live = await readAll(SHOPEE_LIVE_NOW_URL, fetchJson);
 } catch (e) { fetchOk = false; error = String(e?.message ?? e).slice(0, 120); }
 const fresh = fetchOk ? normalizeShopeeLive({plans: plan.list, lives: live.list, now}).slice(0, LIVE_JOB_MAX) : [];
 const guard = guardLiveSchedule({rows: fresh, previous, now, fetchOk});
 const doc = {
  schema: 'shopee-live-schedule/v1', generated_at: new Date(now).toISOString(), status: guard.status,
  ...(guard.reason ? {reason: guard.reason} : {}), ...(error ? {error} : {}),
  source: {plan: SHOPEE_LIVE_PLAN_URL, live: SHOPEE_LIVE_NOW_URL},
  pages: {plan: plan.pages, live: live.pages},
  counts: {plan_seen: plan.list.length, live_seen: live.list.length,
   upcoming: guard.rows.filter(r => r.status === 'UPCOMING').length, live: guard.rows.filter(r => r.status === 'LIVE').length},
  rows: guard.rows
 };
 await mkdir(dirname(resolve(outFile)), {recursive: true});
 await writeFile(outFile, JSON.stringify(doc, null, 1) + '\n');
 const exitCode = fetchOk && fresh.length ? 0 : 2;
 log(`shopee-live-schedule status=${doc.status} upcoming=${doc.counts.upcoming} live=${doc.counts.live} plan_seen=${doc.counts.plan_seen} pages=${plan.pages}/${live.pages}${error ? ' error=' + error : ''} exit=${exitCode}`);
 return {exitCode, doc};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
 const outArg = process.argv.find(a => a.startsWith('--out='));
 const r = await runShopeeLiveScheduleJob({outFile: outArg ? outArg.slice(6) : DEFAULT_OUT, log: console.log});
 process.exitCode = r.exitCode;
}
