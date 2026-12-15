// 11/12 M1: ghép món vào nhóm nhu cầu khách JayT (config/demand-groups.json, theo CHAN_DUNG_KHACH_JAYT.md).
// So CÓ DẤU, chữ thường, theo ranh giới từ (luật 19c: cáp/cấp, ví/vị); exclude loại món sai loại; max_vnd = trần giá vừa túi.
import {readFileSync} from 'node:fs';

export const norm = s => String(s ?? '').normalize('NFC').toLowerCase();
export function loadDemandConfig(path = new URL('../config/demand-groups.json', import.meta.url)) {
 try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {extra_per_platform: 0, groups: {}}; }
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = words => words.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${words.map(w => esc(norm(w))).join('|')})($|[^\\p{L}\\p{N}])`, 'u') : null;
// Loại hàng phải đứng NGAY ĐẦU tên (sau tiền tố [HCM], "combo 2"...): "Tủ mini đựng mỹ phẩm sách" không thành sách.
const startRe = words => words.length ? new RegExp(`^(${words.map(w => esc(norm(w))).join('|')})($|[^\\p{L}\\p{N}])`, 'u') : null;
export function compileGroups(groups = {}) {
 return Object.entries(groups)
  .map(([id, g]) => { const c = Array.isArray(g) ? {words: g} : g; return {id, weight: c.weight ?? 1, max: c.max_vnd ?? Infinity, nguong: c.nguong || null, re: startRe(c.words || []), ex: wordRe(c.exclude || [])}; })
  .sort((a, b) => b.weight - a.weight);
}
// Tên món trên sàn mở đầu bằng loại hàng: chỉ xét phần đầu (bỏ tiền tố [HCM], (SIÊU RẺ)...), để "kem trị thâm đầu gối" không thành "gối".
export const HEAD_CHARS = 30;
export const headOf = title => norm(title).replace(/^(\s*[\[(【][^\])】]*[\])】]\s*)+/u, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/^(combo\s+|set\s+|bộ\s+|hộp\s+|lốc\s+|thùng\s+)(\d+\s*)?(gói|hộp|chai|cái|món|chiếc|đôi)?\s*/u, '').slice(0, HEAD_CHARS);
export function demandGroupOf(title, compiled, price) {
 const t = headOf(title), full = norm(title); // loại hàng xét ở đầu tên; từ loại trừ xét cả tên
 for (const g of compiled) {
  if (!g.re || !g.re.test(t) || (g.ex && g.ex.test(full))) continue;
  if (Number.isFinite(price) && price > g.max) continue;
  return g.id;
 }
 return null;
}
export const priceOf = r => Number(r.price ?? r.sale_price ?? r.priceVnd ?? r.price_vnd ?? NaN);
// Giữ THÊM tối đa `extra` món khớp nhóm từ phần bị trần loại; nhóm trọng số cao lấy trước mỗi vòng, món giảm sâu trước.
export function pickDemandExtra(qualified, kept, {extra = 0, compiled = [], titleOf = r => r.title} = {}) {
 if (!(extra > 0) || !compiled.length) return [];
 const keptSet = new Set(kept), byGroup = new Map(compiled.map(g => [g.id, []]));
 for (const r of qualified) {
  if (keptSet.has(r)) continue;
  const g = demandGroupOf(titleOf(r), compiled, priceOf(r));
  if (g) byGroup.get(g).push(r);
 }
 const out = [], queues = [...byGroup.values()];
 for (let i = 0; out.length < extra && queues.some(q => q.length); i = (i + 1) % queues.length) if (queues[i].length) out.push(queues[i].shift());
 return out;
}
