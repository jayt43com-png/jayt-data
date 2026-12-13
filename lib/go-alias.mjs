// Tách khỏi scripts/publish-live-deals-multi.mjs (13/12 M1) để Worker gom-deal dùng chung, không kéo theo node:fs.
export const GO_ALIAS_DAYS = 7;
// Ghi bảng tra /go theo khóa chính (resolver_links đã có sẵn, không đổi lược đồ). Chỉ ghi lại khi link đổi hoặc hạn còn < 6 ngày: ít dòng ghi.
export async function publishGoAliases(query, rows, publishedAt, {don = true} = {}) {
  const at = Date.parse(publishedAt), exp = new Date(at + GO_ALIAS_DAYS * 86400000).toISOString(), renew = new Date(at + (GO_ALIAS_DAYS - 1) * 86400000).toISOString();
  const items = [];
  for (const r of rows) { let p; try { p = JSON.parse(r.payload); } catch { continue; } if (!/^\/go\/[A-Za-z0-9_-]{1,180}$/.test(String(p?.goPath || '')) || !p?.route?.aff_link) continue; items.push(['go:' + p.goPath, exp, JSON.stringify({goPath: p.goPath, id: p.id, platform: p.platform, name: p.name, route: {aff_link: p.route.aff_link, destination_url: p.route.destination_url}})]); }
  for (let i = 0; i < items.length; i += 25) {
    const chunk = items.slice(i, i + 25);
    await query('INSERT INTO resolver_links (id, expires_at, payload) VALUES ' + chunk.map(() => '(?, ?, ?)').join(', ') + ' ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, payload = excluded.payload WHERE resolver_links.payload <> excluded.payload OR resolver_links.expires_at < ?', [...chunk.flat(), renew]);
  }
  if (don) await query("DELETE FROM resolver_links WHERE id >= 'go:' AND id < 'go;' AND expires_at < ?", [publishedAt]);
  return items.length;
}
