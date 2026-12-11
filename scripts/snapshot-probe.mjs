// 11/12 M1 (TĐH): dò sau khi ghi site_snapshot_current. Cổng cỡ đo byte đã nén, Worker phải giải nén (3,0 MB -> ~8,8 MB).
// --save <tep>: chép dòng đang có ra tệp TRƯỚC khi ghi.
// --check <tep>: gọi /studio-api/snapshot?part=lite 3 lần (UA trình duyệt); có lần 5xx hay 1102 thì trả gói cũ ngay và mở Issue.
// Luôn ghi cỡ nén / giải nén vào log để theo dõi trần thật.
import {readFile, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {unpackPayload} from '../lib/payload-compact.mjs';

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const SITE = process.env.JAYT_SITE_URL || 'https://jayt43.com';

export function payloadSizes(text) {
 const packed = Buffer.byteLength(text);
 let unpacked = packed;
 try { unpacked = Buffer.byteLength(JSON.stringify(unpackPayload(JSON.parse(text)))); } catch {}
 return {packed, unpacked};
}

// 11/12 TĐH: WAF chặn IP GitHub (403), nên khi có khóa JAYT_OFFER_KEY thì dò qua Worker jayt-offers-cron /probe (chạy trên Cloudflare, URL cố định).
export const PROBE_WORKER = 'https://jayt-offers-cron.jaytran1009.workers.dev/probe';
export async function probeViaWorker({fetchImpl = fetch, key = String(process.env.JAYT_OFFER_KEY || '').trim()} = {}) {
 if (!key) return null;
 try {
  const res = await fetchImpl(PROBE_WORKER, {headers: {'x-jayt-key': key}});
  if (res.status !== 200) return {ok: true, via: 'worker', unavailable: res.status, calls: []}; // Worker hỏng thì không trả gói cũ vì lý do dò
  const j = await res.json();
  const calls = (j.calls || []).map(c => ({status: c.status, ms: c.ms, bad: c.status === 0 || c.status >= 500}));
  return {ok: calls.length > 0 && calls.every(x => !x.bad), via: 'worker', calls};
 } catch { return {ok: true, via: 'worker', unavailable: 'FETCH_ERROR', calls: []}; }
}
export async function probeLite({fetchImpl = fetch, tries = 3, waitMs = 2000} = {}) {
 const viaWorker = await probeViaWorker({fetchImpl});
 if (viaWorker && !viaWorker.unavailable) return viaWorker;
 const out = [];
 for (let i = 0; i < tries; i++) {
  const t0 = Date.now();
  let status = 0, bad = false;
  try {
   const res = await fetchImpl(`${SITE}/studio-api/snapshot?part=lite&probe=${Date.now()}${i}`, {headers: {'user-agent': UA, accept: 'application/json'}});
   status = res.status;
   const body = await res.text();
   bad = status >= 500 || /error code: 1102/i.test(body.slice(0, 400));
  } catch { bad = true; }
  out.push({status, ms: Date.now() - t0, bad});
  if (i < tries - 1) await new Promise(r => setTimeout(r, waitMs));
 }
 return {ok: out.every(x => !x.bad), calls: out};
}

async function d1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}
const readRow = async query => ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0] || null;

function openIssue(title, body) {
 const r = spawnSync('gh', ['issue', 'create', '--title', title, '--body', body], {encoding: 'utf8'});
 console.log('ISSUE ' + (r.status === 0 ? r.stdout.trim() : 'FAILED ' + (r.stderr || '').slice(0, 200)));
}

async function main() {
 const [mode, file] = process.argv.slice(2);
 const query = await d1();
 if (mode === '--save') {
  const row = await readRow(query);
  if (!row) { console.log('SNAPSHOT_PROBE_SAVE NO_ROW'); return; }
  await writeFile(file, JSON.stringify(row));
  console.log('SNAPSHOT_PROBE_SAVE ' + JSON.stringify({generated_at: row.generated_at, ...payloadSizes(row.payload)}));
  return;
 }
 if (mode !== '--check') throw Error('dung: --save <tep> | --check <tep>');
 const row = await readRow(query);
 const sizes = row ? payloadSizes(row.payload) : null;
 const probe = await probeLite();
 console.log('SNAPSHOT_PROBE ' + JSON.stringify({generated_at: row?.generated_at, ...sizes, ...probe}));
 if (probe.ok) return;
 let old = null; try { old = JSON.parse(await readFile(file, 'utf8')); } catch {}
 if (!old?.payload || old.generated_at === row?.generated_at) {
  openIssue('Snapshot lite loi sau khi ghi, KHONG co goi cu de tra', 'SNAPSHOT_PROBE ' + JSON.stringify({generated_at: row?.generated_at, sizes, probe}));
  process.exitCode = 1; return;
 }
 await query('UPDATE site_snapshot_current SET generated_at = ?, payload = ? WHERE id = 1', [old.generated_at, old.payload]);
 const after = await probeLite();
 console.log('SNAPSHOT_PROBE_ROLLBACK ' + JSON.stringify({to: old.generated_at, ...payloadSizes(old.payload), after}));
 openIssue(`Snapshot ${row?.generated_at} lam Worker loi, da tra goi ${old.generated_at}`,
  'Do sau khi ghi: ' + JSON.stringify({generated_at: row?.generated_at, sizes, probe}) + '\nSau khi tra goi cu: ' + JSON.stringify(after) + `\nRun: ${process.env.GITHUB_SERVER_URL || ''}/${process.env.GITHUB_REPOSITORY || ''}/actions/runs/${process.env.GITHUB_RUN_ID || ''}`);
 process.exitCode = 1;
}

if (process.argv[1]?.endsWith('snapshot-probe.mjs')) main().catch(e => { console.error('snapshot-probe FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
