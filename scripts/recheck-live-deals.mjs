// recheck-live-deals.mjs (09/12 TDH, Chu tich: "lam tot viec nay hon nua"): giua hai vong du lieu, kiem lai DUNG cac mon khach dang thay.
// Het hang / het ban / gia tang thi AN NGAY (observed_at = HIDDEN_AT) va ghi ly do vao payload.hiddenReason; dong van con de /go tra loi khach.
// Chi doc trang cong khai cua san cho phep doc (Tiki, CellphoneS). Shopee, Lazada, TikTok chan may doc: khong tim cach vuot, khong dung toi.
// Dung: node scripts/recheck-live-deals.mjs [--dry-run]. Chi phi D1: ~600 dong doc/luot, chi ghi mon bi an.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {d1Client} from './price-feed-job.mjs';
import {readRowsToday} from './d1-budget-guard.mjs';
import {verifyBundle} from './live-deal-verify.mjs';
import {HIDDEN_AT} from './publish-live-deals-multi.mjs';

export const MAX_DROP_SHARE = 0.3; // an qua 30% mot san trong mot luot = nghi bo doc hong, khong an, bao dong
export const D1_STOP = 3500000;
const FAST = new Set(['Tiki', 'CellphoneS']); // 09/12 do that: Lazada tra trang chan, nen khong goi lien tuc

// Hoi don la bi san chan (09/12 do that o Tiki): moi luot chi kiem 1/4 so mon, san chan thi nghi 2 gio.
export const PARTS = 4, COOL_MS = 2 * 3600000, COOL_FILE = 'state/cloud/recheck-cooldown.json';
export function pickSlice(deals, now, cool = {}) {
  const part = Math.floor(now / 1200000) % PARTS, seen = {};
  return deals.filter(d => FAST.has(d.platform) && !(cool[d.platform] > now)).filter(d => (seen[d.platform] = (seen[d.platform] ?? -1) + 1) % PARTS === part);
}

// Mon bi bo phai hong o CA HAI lan doc moi an.
export async function findBad(deals, {verify = verifyBundle, pauseMs = 5000} = {}) {
  const checkable = deals.filter(d => FAST.has(d.platform));
  const pass = async list => {
    const {kept, report} = await verify({liveDealsMulti: list}, {reasons: true, concurrency: 2});
    const ok = new Set(kept.map(d => d.id));
    return {bad: list.filter(d => !ok.has(d.id)), report};
  };
  const first = await pass(checkable);
  const suspects = first.bad;
  let bad = [];
  if (suspects.length) {
    await new Promise(r => setTimeout(r, pauseMs));
    const second = await pass(suspects);
    bad = second.bad.map(d => ({d, v: second.report.verdicts?.[d.id] || {verdict: 'khong-ro'}}));
  }
  const total = {}, drop = {};
  for (const d of checkable) total[d.platform] = (total[d.platform] || 0) + 1;
  for (const b of bad) drop[b.d.platform] = (drop[b.d.platform] || 0) + 1;
  const held = Object.keys(drop).filter(p => drop[p] > Math.max(5, total[p] * MAX_DROP_SHARE));
  return {bad: bad.filter(b => !held.includes(b.d.platform)), held, total, drop, report: first.report};
}

export async function hideBad(query, bad, nowIso) {
  for (const {d, v} of bad) {
    const payload = JSON.stringify({...d, hiddenReason: v.verdict, hiddenAt: nowIso, ...(v.pagePrice ? {hiddenPriceVnd: v.pagePrice} : {})});
    await query('UPDATE live_deals_multi SET observed_at = ?, payload = ? WHERE id = ? AND observed_at > ?', [HIDDEN_AT, payload, d.id, HIDDEN_AT]);
  }
  if (bad.length) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [nowIso]);
}

async function main() {
  const dry = process.argv.includes('--dry-run'), t0 = Date.now();
  const token = process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN;
  const rowsToday = await readRowsToday({token, accountId: process.env.CLOUDFLARE_ACCOUNT_ID});
  if (rowsToday === null || rowsToday >= D1_STOP) { console.log(JSON.stringify({status: 'SKIP_D1_BUDGET', rowsToday})); return; }
  const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: token});
  const cutoff = new Date(Date.now() - 6 * 3600000).toISOString();
  const rows = (await query('SELECT payload FROM live_deals_multi WHERE observed_at > ? LIMIT 800', [cutoff])).results || [];
  const deals = rows.map(r => { try { return JSON.parse(r.payload); } catch { return null; } }).filter(d => d?.id && d.platform);
  if (!deals.length) { console.log(JSON.stringify({status: 'NO_ROWS'})); process.exitCode = 1; return; }
  const now = Date.now(); let cool = {}; try { cool = JSON.parse(await readFile(COOL_FILE, 'utf8')); } catch {}
  const {bad, held, total, drop, report} = await findBad(pickSlice(deals.sort((a, b) => a.id < b.id ? -1 : 1), now, cool));
  if (!dry) await hideBad(query, bad, new Date().toISOString());
  const lyDo = {}; for (const b of bad) lyDo[b.d.platform + ':' + b.v.verdict] = (lyDo[b.d.platform + ':' + b.v.verdict] || 0) + 1;
  const chan = Object.entries(report.perPlatform).filter(([, s]) => s.sanBiChan).map(([p]) => p);
  for (const p of chan) cool[p] = now + COOL_MS;
  if (chan.length) { await mkdir('state/cloud', {recursive: true}); await writeFile(COOL_FILE, JSON.stringify(cool)); }
  const nghi = Object.keys(cool).filter(p => cool[p] > now);
  console.log(JSON.stringify({status: dry ? 'DRY_RUN' : held.length ? 'HELD' : nghi.length ? 'SAN_CHAN' : 'OK', visible: deals.length, checked: total, hidden: bad.length, lyDo, rawDrop: drop, held, sanNghi: nghi, d1Today: rowsToday, secs: Math.round((Date.now() - t0) / 1000)}));
  if (held.length) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('recheck-live-deals FAIL', e?.message || e); process.exit(1); });