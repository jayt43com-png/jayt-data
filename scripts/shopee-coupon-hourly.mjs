// shopee-coupon-hourly.mjs (11/12 M2, TĐH duyệt): làm mới mã Shopee mỗi giờ, tách khỏi vòng mây 2 giờ/lần.
// Chạy ĐÚNG phần coupon-shopee của cloud-feed-jobs (runCouponJob + publicationGate) rồi ghi
// state/cloud/results/coupon-shopee-gates.json; export + publish-ma-kv --only shopee dùng tệp này.
// D1: chỉ đọc nhỏ có LIMIT của coupon-job; mọi câu GHI bị chặn (createDryPublishQuery) - bảng mã do vòng mây ghi.
import {mkdtemp, writeFile, rm, mkdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runCouponJob} from './coupon-job.mjs';
import {publicationGate, redirectHttp, createDryPublishQuery} from './cloud-feed-jobs.mjs';
import {d1Client} from './price-feed-job.mjs';

const OUT = 'state/cloud/results/coupon-shopee-gates.json';
const token = process.env.ACCESSTRADE_API_TOKEN || '';
if (!token.trim() || /[\r\n]/.test(token)) { console.log('SHOPEE_COUPON_HOURLY ' + JSON.stringify({status: 'ERROR', why: 'TOKEN_MISSING'})); process.exit(1); }
const config = await readFile('wrangler.toml', 'utf8');
const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
const cloudEnv = {...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN};
let blockedWrites = 0;
const query = createDryPublishQuery(d1Client(cloudEnv), {dryPublish: true, onBlocked: () => { blockedWrites++; }});
const priv = await mkdtemp(join(tmpdir(), 'jayt-shc-'));
const t0 = Date.now();
let gatesOut = null;
try {
 const envFile = join(priv, 'collector.env');
 await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=' + token + '\n', {mode: 0o600});
 cloudEnv.ACCESSTRADE_ENV_FILE = envFile;
 const cacheFile = 'state/redirect-verified.json';
 let cache = {};
 try { cache = JSON.parse(await readFile(cacheFile, 'utf8')); } catch {}
 const r = await runCouponJob({execute: true, publisherId: '7056405346456083290', envFile}, {
  env: cloudEnv, query, stateDir: join(priv, 'hash-cache'),
  async beforePublish(feed) {
   console.log('SHOPEE_BEFORE_PUBLISH ' + JSON.stringify({records: feed.records?.length ?? null, guard: feed.guard?.status ?? null, secs: Math.round((Date.now() - t0) / 1000)}));
   let gates;
   try { gates = await publicationGate(feed, {cache, localCache: {}, cacheFile, local: false, http: redirectHttp(globalThis.fetch)}); }
   catch (e) { console.log('SHOPEE_GATE_ERROR ' + JSON.stringify({msg: String(e?.message || e).slice(0, 160), code: e?.code ?? null, detail: e?.detail ? Object.fromEntries(Object.entries(e.detail).filter(([, v]) => typeof v !== 'object').slice(0, 12)) : null})); throw e; }
   await mkdir('state/cloud/results', {recursive: true});
   await writeFile(OUT + '.tmp', JSON.stringify(gates));
   await (await import('node:fs/promises')).rename(OUT + '.tmp', OUT);
   gatesOut = gates;
   return gates;
  }
 });
 const accepted = Array.isArray(gatesOut?.acceptedRecords) ? gatesOut.acceptedRecords.length : 0;
 const ok = accepted > 0;
 console.log('SHOPEE_COUPON_HOURLY ' + JSON.stringify({status: ok ? 'OK' : 'ERROR', job: r?.status, reason: r?.reason ?? null, accepted, total_rows: r?.total_rows ?? null, blocked_d1_writes: blockedWrites, secs: Math.round((Date.now() - t0) / 1000)}));
 process.exitCode = ok ? 0 : 1;
} catch (e) {
 console.log('SHOPEE_COUPON_HOURLY ' + JSON.stringify({status: 'ERROR', why: String(e?.code || e?.message || e).slice(0, 120), secs: Math.round((Date.now() - t0) / 1000)}));
 process.exitCode = 1;
} finally {
 await rm(priv, {recursive: true, force: true});
}
