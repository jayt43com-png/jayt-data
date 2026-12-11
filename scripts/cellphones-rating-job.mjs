// 03/12 TĐH: sao + số đánh giá CellphoneS từ JSON-LD trên trang món (CT-02: thẻ CellphoneS 0/55 có sao).
// Đầu vào: state/cloud/results/deal-cellphones-gates.json (acceptedRecords, link trang lấy từ tham số url= của link affiliate).
// Đầu ra: state/out/cellphones-ratings.json { observed_at, ratings: { "<id>": {rating_avg, review_count, sourceUrl, observedAt} } }.
// Giữ bản đọc cũ <= 7 ngày, mỗi lượt đọc tối đa LIMIT trang (ưu tiên món giảm sâu chưa có sao), 2 luồng, nghỉ 300 ms.
// Exit 0 khi có >= 1 sao mới hoặc còn; exit 2 khi 0 sao (job nguồn 0 dòng = lỗi, luật 3).
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCellphonesRating, cellphonesPdpUrl, cellphonesKey, CPS_RATING_MAX_AGE_MS} from '../lib/cellphones-rating.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = Number(process.env.CPS_RATING_LIMIT || 80);
const CPS_NONE_TTL_MS = 3 * 24 * 3600000;
const CPS_REFRESH_MS = 48 * 3600000;
const readJson = async p => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function runCellphonesRating({root = ROOT, fetchImpl = fetch, now = Date.now(), limit = LIMIT, delayMs = 300} = {}) {
  const gates = await readJson(join(root, 'state/cloud/results/deal-cellphones-gates.json'));
  const recs = Array.isArray(gates?.acceptedRecords) ? gates.acceptedRecords : [];
  const outPath = join(root, 'state/out/cellphones-ratings.json');
  const prevOut = await readJson(outPath); const prev = prevOut?.ratings || {};
  // 03/12 TĐH: món trang có mà chưa có đánh giá -> nhớ 3 ngày, lượt sau thử món khác (trước đó 80 món đầu bị thử lại mãi, 460 món còn lại không tới lượt)
  const none = {};
  for (const [k, at0] of Object.entries(prevOut?.none || {})) { const at = Date.parse(at0); if (Number.isFinite(at) && now - at <= CPS_NONE_TTL_MS) none[k] = at0; }
  const ratings = {};
  for (const [k, r] of Object.entries(prev)) { const at = Date.parse(r?.observedAt || ''); if (Number.isFinite(at) && now - at <= CPS_RATING_MAX_AGE_MS) ratings[k] = r; }
  // 12/12 M4 (CT-02): build-snapshot chỉ nhận sao đọc < 72 giờ, nên sao cũ hơn 48 giờ được đọc lại (món chưa có sao đi trước).
  const stale = k => { const at = Date.parse(ratings[k]?.observedAt || ''); return Number.isFinite(at) && now - at > CPS_REFRESH_MS; };
  const todo = recs.map(r => ({key: r?.product_id ? cellphonesKey(r.product_id) : '', url: cellphonesPdpUrl(r), pct: Number(r?.discount_rate) || 0}))
    .filter(x => x.key && x.url && (!ratings[x.key] || stale(x.key)) && !none[x.key])
    .sort((a, b) => (ratings[a.key] ? 1 : 0) - (ratings[b.key] ? 1 : 0) || b.pct - a.pct).slice(0, limit);
  let fetched = 0, found = 0, failed = 0;
  const queue = todo.slice();
  const worker = async () => {
    for (let x = queue.shift(); x; x = queue.shift()) {
      try {
        const res = await fetchImpl(x.url, {headers: {'User-Agent': 'Mozilla/5.0 (compatible; JayT/1.0)', Accept: 'text/html'}, signal: AbortSignal.timeout(15000)});
        fetched++;
        if (res.ok) { const r = parseCellphonesRating(await res.text()); if (r) { ratings[x.key] = {...r, sourceUrl: x.url, observedAt: new Date(now).toISOString()}; found++; } else none[x.key] = new Date(now).toISOString(); }
        else failed++;
      } catch { failed++; }
      if (delayMs) await sleep(delayMs);
    }
  };
  await Promise.all([worker(), worker()]);
  const total = Object.keys(ratings).length;
  await mkdir(dirname(outPath), {recursive: true});
  await writeFile(outPath, JSON.stringify({observed_at: new Date(now).toISOString(), provider: 'CELLPHONES_PDP_JSONLD', ratings, none}, null, 1));
  return {status: total ? 'READY' : 'EMPTY', candidates: recs.length, tried: todo.length, fetched, found, failed, total, none: Object.keys(none).length};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await runCellphonesRating();
  console.log('CPS_RATING ' + JSON.stringify(r));
  process.exit(r.total ? 0 : 2);
}
