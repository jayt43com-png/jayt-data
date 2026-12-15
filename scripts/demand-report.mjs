// 11/12 M1 (TĐH): đo nhóm nhu cầu khách JayT trên TOÀN BỘ deal đã kiểm của 5 sàn trên mây (live_deals_multi + deals:<sàn>),
// CHỈ ĐỌC: không ghi khóa production nào (tổng deals:* đang sát trần đọc của Worker). Ra bảng sàn × nhóm: món giảm >= 30%, món <= 500k.
// Cổng: >= 8 nhóm chính, mỗi nhóm >= 10 món giảm >= 30% trên >= 2 sàn (nhóm phụ cong-nghe-phu không tính).
import {readFile, writeFile} from 'node:fs/promises';
import {loadDemandConfig, compileGroups, demandGroupOf} from '../lib/demand-groups.mjs';
import {nhomRieng} from '../lib/nhom-suat-rieng.mjs';
// Hai nhóm có ngưỡng riêng đếm theo LOẠI món (lib/loai-hang.mjs), đúng cái nút lọc khách bấm; chữ đầu tên bỏ sót "HẠT ĐIỀU...", "1Kg Kẹo..." (đo 15/12: 278 món thật, đếm ra 26).
const LOAI_NHOM = {an: 'an-vat-do-uong', 'tieu-dung': 'do-tieu-dung'};

// 15/12 S66 (TĐH đổi ngưỡng): nhóm có 'nguong' trong config phải đủ số món, số món dưới 100.000đ và số sàn; ngưỡng cũ báo ĐẠT với 19 món ăn vặt là quá thấp.
export const SIDE_GROUPS = new Set(['cong-nghe-phu']);
const num = v => (v == null || v === '' ? NaN : Number(v));
export const itemPrice = it => num(it.priceVnd ?? it.price_vnd ?? it.price);
export const itemPct = it => { const r = num(it.discountRate ?? it.pct ?? it.sale_pct_declared); return r > 0 && r < 1 ? r * 100 : r; };
const itemName = it => it.name ?? it.title ?? '';

export function demandTable(items, compiled) {
 const table = {}, seen = new Set();
 for (const it of items) {
  const key = `${it.platform}|${it.id ?? it.product_id ?? itemName(it)}`;
  if (seen.has(key)) continue; seen.add(key);
  const price = itemPrice(it), lo = LOAI_NHOM[nhomRieng({name: itemName(it), category: it.category, loai: it.loai, platform: it.platform, priceVnd: price})], g = (compiled.some(c => c.id === lo && c.nguong) ? lo : null) ?? demandGroupOf(itemName(it), compiled.filter(c => !c.nguong), price);
  if (!g) continue;
  const cell = ((table[g] ??= {})[it.platform] ??= {n: 0, deep30: 0, le500: 0, duoi100: 0});
  cell.n++; if (itemPct(it) >= 30) cell.deep30++; if (price <= 500000) cell.le500++; if (price < 100000) cell.duoi100++;
 }
 const gate = {};
 for (const [g, byP] of Object.entries(table)) {
  const deep = Object.values(byP).reduce((a, c) => a + c.deep30, 0), sans = Object.values(byP).filter(c => c.deep30 > 0).length;
  const ng = compiled.find(c => c.id === g)?.nguong, mon = Object.values(byP).reduce((a, c) => a + c.n, 0), duoi100 = Object.values(byP).reduce((a, c) => a + c.duoi100, 0), sanCo = Object.values(byP).filter(c => c.n > 0).length;
  gate[g] = {deep30: deep, sans, dat: ng ? mon >= ng.mon && duoi100 >= ng.duoi_100k && sanCo >= ng.san : deep >= 10 && sans >= 2, phu: SIDE_GROUPS.has(g), ...(ng ? {mon, duoi100, san: sanCo, nguong: ng} : {})};
 }
 for (const c of compiled) if (c.nguong && !gate[c.id]) gate[c.id] = {deep30: 0, sans: 0, dat: false, phu: false, mon: 0, duoi100: 0, san: 0, nguong: c.nguong};
 const mainPass = Object.entries(gate).filter(([g, v]) => v.dat && !v.phu).length;
 const thieu = Object.entries(gate).filter(([, v]) => v.nguong && !v.dat).map(([g, v]) => `${g}: ${v.mon}/${v.nguong.mon} món, dưới 100K ${v.duoi100}/${v.nguong.duoi_100k}, ${v.san}/${v.nguong.san} sàn`);
 return {table, gate, mainPass, thieu, verdict: mainPass >= 8 && !thieu.length ? 'DAT' : 'CHUA_DAT'};
}

if (process.argv[1]?.endsWith('demand-report.mjs')) {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 const since = new Date(Date.now() - 24 * 3600000).toISOString();
 const items = [];
 for (const r of (await query('SELECT platform, payload FROM live_deals_multi WHERE observed_at > ?', [since])).results || []) {
  try { const p = JSON.parse(r.payload); if (!p.hiddenReason) items.push({...p, platform: r.platform}); } catch {}
 }
 const liveCount = items.length;
 for (const r of (await query("SELECT payload FROM jayt_kv WHERE key IN ('deals:shopee', 'deals:lazada', 'deals:tiktok', 'deals:tiki', 'deals:cellphones')")).results || []) {
  try { const p = JSON.parse(r.payload); for (const it of p.items || []) items.push({...it, platform: it.platform || p.platform}); } catch {}
 }
 const out = {at: new Date().toISOString(), nguon: {live_deals_multi: liveCount, khoa_deals: items.length - liveCount}, ...demandTable(items, compileGroups(loadDemandConfig().groups))};
 await writeFile('demand-report.json', JSON.stringify(out, null, 1));
 // Khóa riêng, Worker production KHÔNG đọc (TĐH 11/12): chỉ để TĐH/M-chat xem bảng mới nhất.
 if (process.env.DEMAND_WRITE_KV === '1') await query("INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES ('nhu-cau-nhom:moi-nhat', ?, ?, 'demand-report', ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at", [JSON.stringify({at: out.at, nguon: out.nguon, table: out.table, gate: out.gate, mainPass: out.mainPass, verdict: out.verdict}), out.at, out.at]);
 console.log('| Nhóm | ' + ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'].join(' | ') + ' | Cổng |');
 console.log('|---|---|---|---|---|---|---|');
 for (const [g, byP] of Object.entries(out.table)) {
  const cells = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'].map(p => byP[p] ? `${byP[p].deep30}/${byP[p].le500}` : '-');
  console.log(`| ${g} | ${cells.join(' | ')} | ${out.gate[g].dat ? 'ĐẠT' : 'chưa'}${out.gate[g].phu ? ' (phụ)' : ''} |`);
 }
 for (const [g, v] of Object.entries(out.gate)) if (v.nguong) console.log(`\n${g}: ${v.mon} món, dưới 100K ${v.duoi100}, ${v.san} sàn (cần ${v.nguong.mon}/${v.nguong.duoi_100k}/${v.nguong.san}) -> ${v.dat ? 'ĐẠT' : 'CHƯA'}; theo sàn ${Object.entries(out.table[g] || {}).map(([p, c]) => `${p} ${c.n} (${c.duoi100} dưới 100K)`).join(', ')}`);
 if (out.thieu.length) console.log('::warning::NHOM_THIEU ' + out.thieu.join(' | '));
 console.log(`\nÔ = món giảm >= 30% / món <= 500k. Nhóm chính đạt: ${out.mainPass}/8 -> ${out.verdict}. Nguồn: ${JSON.stringify(out.nguon)}`);
}
