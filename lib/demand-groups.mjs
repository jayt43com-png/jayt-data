// 11/12 M1: ghép món vào nhóm nhu cầu (config/demand-groups.json, lấy từ radar nhóm săn sale). So không dấu, chữ thường, theo ranh giới từ.
import {readFileSync} from 'node:fs';

export const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
export function loadDemandConfig(path = new URL('../config/demand-groups.json', import.meta.url)) {
 try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {extra_per_platform: 0, groups: {}}; }
}
export function compileGroups(groups = {}) {
 const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
 return Object.entries(groups).map(([id, words]) => [id, new RegExp(`(^|[^a-z0-9])(${words.map(w => esc(fold(w))).join('|')})($|[^a-z0-9])`)]);
}
export function demandGroupOf(title, compiled) {
 const t = fold(title);
 for (const [id, re] of compiled) if (re.test(t)) return id;
 return null;
}
// Giữ THÊM tối đa `extra` món khớp nhóm nhu cầu từ phần bị trần loại, chia đều giữa các nhóm (vòng tròn), món giảm sâu trước.
export function pickDemandExtra(qualified, kept, {extra = 0, compiled = [], titleOf = r => r.title} = {}) {
 if (!(extra > 0) || !compiled.length) return [];
 const keptSet = new Set(kept), byGroup = new Map();
 for (const r of qualified) {
  if (keptSet.has(r)) continue;
  const g = demandGroupOf(titleOf(r), compiled);
  if (!g) continue;
  if (!byGroup.has(g)) byGroup.set(g, []);
  byGroup.get(g).push(r);
 }
 const out = [], queues = [...byGroup.values()];
 for (let i = 0; out.length < extra && queues.some(q => q.length); i = (i + 1) % queues.length) {
  const q = queues[i];
  if (q.length) out.push(q.shift());
 }
 return out;
}
