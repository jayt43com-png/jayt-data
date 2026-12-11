// 11/12 M1 (TĐH: lịch GitHub bỏ lượt — deal-heat-recheck hẹn 30 phút mà chỉ chạy ~2 giờ/lần, kv-deals-refresh chưa tự chạy lần nào).
// Cò Cloudflare: Worker cron mỗi 30 phút dựng lại jayt_kv deals:<sàn> TRỰC TIẾP trong D1 (INSERT ... SELECT, json_group_array),
// không cần khóa GitHub, CPU Worker gần 0. Cổng không ít hơn theo sàn ngay trong SQL: số món mới >= 90% khóa đang có, payload <= 1 MB;
// không đạt thì giữ khóa cũ (job GitHub kv-deals-refresh / vòng mây gộp món cũ khi rơi). Một sàn không đạt không chặn sàn khác.
export const PLATFORMS = {shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok', tiki: 'Tiki', cellphones: 'CellphoneS'};
// Cổng (TĐH 11/12, luật 22 + 19g): không ít hơn khóa cũ; chỉ được bớt đúng số món live-deal-verify đã ẩn có lý do (hiddenReason) và còn >= 100 món.
export const MAX_BYTES = 1000000 /* TĐH 11/12: KHÔNG nới; Worker đọc 5 khóa trong một câu, tổng > 3,2 MB vượt trần 2,5 giây. Cần thêm món thì tách deals:<sàn>:2 */, FRESH_HOURS = 24;

export const UPSERT_SQL = `INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at)
SELECT ?1, j, ?3, 'jayt-kv-cron', ?3 FROM (
 SELECT COUNT(*) AS n, json_object('platform', ?2, 'generatedAt', ?3, 'count', COUNT(*), 'items', json_group_array(json(p))) AS j FROM (
  SELECT p FROM (
   SELECT json_set(payload, '$.observed_at', observed_at) AS p FROM live_deals_multi
   WHERE platform = ?2 AND observed_at > ?4 AND json_valid(payload) AND json_extract(payload, '$.hiddenReason') IS NULL
   UNION ALL
   -- Gộp món của khóa cũ còn tươi (<= 24 giờ), không trùng món live, không bị live-deal-verify ẩn (luật 22).
   SELECT e.value FROM jayt_kv k, json_each(k.payload, '$.items') e
   WHERE k.key = ?1 AND COALESCE(json_extract(e.value, '$.observed_at'), json_extract(e.value, '$.observedAt'), k.generated_at) > ?4
    AND json_extract(e.value, '$.id') NOT IN (SELECT json_extract(payload, '$.id') FROM live_deals_multi
     WHERE platform = ?2 AND json_valid(payload) AND json_extract(payload, '$.id') IS NOT NULL
      AND (observed_at > ?4 OR json_extract(payload, '$.hiddenReason') IS NOT NULL))
  ) ORDER BY COALESCE(json_extract(p, '$.discountRate'), 0) DESC
 )
) WHERE n > 0 AND length(j) <= ${MAX_BYTES}
 AND (n >= COALESCE((SELECT json_extract(payload, '$.count') FROM jayt_kv WHERE key = ?1), 0)
  OR (n >= 100 AND COALESCE((SELECT json_extract(payload, '$.count') FROM jayt_kv WHERE key = ?1), 0) - n <=
   (SELECT COUNT(*) FROM live_deals_multi WHERE platform = ?2 AND json_valid(payload) AND json_extract(payload, '$.hiddenReason') IS NOT NULL)))
ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at`;

export async function refreshAll(db, now = Date.now()) {
 const nowIso = new Date(now).toISOString(), since = new Date(now - FRESH_HOURS * 3600000).toISOString();
 const out = {};
 for (const [slug, platform] of Object.entries(PLATFORMS)) {
  try {
   const r = await db.prepare(UPSERT_SQL).bind('deals:' + slug, platform, nowIso, since).run();
   out[slug] = (r?.meta?.changes ?? 0) > 0 ? 'WRITTEN' : 'KEPT_OLD';
  } catch (e) { out[slug] = 'ERROR ' + String(e?.message || e).slice(0, 80); }
 }
 return {at: nowIso, kv: out};
}

export default {
 async scheduled(_event, env, ctx) { ctx.waitUntil(refreshAll(env.DB).then(r => console.log('KV_CRON ' + JSON.stringify(r)))); },
 async fetch(req, env) {
  // Chỉ báo tuổi khóa (đọc 5 dòng nhỏ), không ghi gì.
  if (new URL(req.url).pathname !== '/tuoi') return new Response('jayt-kv-cron', {status: 404});
  const rows = (await env.DB.prepare("SELECT key, generated_at, source, json_extract(payload, '$.count') AS count FROM jayt_kv WHERE key LIKE 'deals:%'").all()).results || [];
  return Response.json(rows.map(r => ({...r, tuoi_phut: Math.round((Date.now() - Date.parse(r.generated_at)) / 60000)})));
 }
};
