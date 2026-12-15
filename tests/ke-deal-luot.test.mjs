import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ghiKeTheoSan, tomKe, keTran} from '../scripts/publish-d1-enrich.mjs';
test('bao cao live-deal-verify phai cua chinh luot may dang chay (luat 21), khong thi giu ke cu', async () => {
 const f = path.join(os.tmpdir(), 'ldv-' + process.pid + '.json'), now = Date.now();
 fs.writeFileSync(f, JSON.stringify({generatedAt: new Date(now).toISOString(), runId: '111', boIds: {}, boGia: {}}));
 let hoi = 0; const query = async () => { hoi++; return {results: []}; };
 const r = await ghiKeTheoSan({snapshot: {shelves: []}}, {}, {query, boFile: f, runId: '222', now});
 assert.equal(r.thieuKiem, true); assert.equal(hoi, 0); assert.match(tomKe(r), /giu ke cu/); assert.match(keTran(r), /KE_DEAL_THIEU_KIEM/);
 fs.unlinkSync(f);
});

test('S66: ke cu het han ca, goi hut mon thi bu bang live_deals_multi; khong lay mon an, mon qua 24 gio; moc khong ha', async () => {
 const now = Date.parse('2026-12-15T06:00:00Z'), iso = h => new Date(now - h * 3600000).toISOString(), f = path.join(os.tmpdir(), 'ldv2-' + process.pid + '.json');
 fs.writeFileSync(f, JSON.stringify({generatedAt: iso(0), runId: '333', boIds: {}, boGia: {}}));
 const mon = (i, h, o = {}) => ({id: 'tiktokshop:tiktok.com:' + i, platform: 'TikTok', domain: 'tiktok.com', name: 'Áo thun ' + i, priceVnd: 90000, goPath: '/go/snapshot-' + i, image: 'https://p16-oec-sg.ibyteimg.com/a.jpg', sourceUrl: 'https://shop.tiktok.com/view/product/' + i, sourceUpdatedAt: iso(h), route: {aff_link: 'https://go.isclix.com/deep_link/1?url=x' + i}, ...o});
 const cu = {schema: 'jayt-ke-deal-v1', generatedAt: iso(47), items: Array.from({length: 3}, (_, i) => ({id: 'c' + i}))}, ghi = {};
 const chay = bang => ghiKeTheoSan({snapshot: {shelves: [{id: 'deals', items: []}]}}, {}, {boFile: f, runId: '333', now, query: async (sql, p = []) => {
  if (/json_array_length/.test(sql)) return {results: [{key: 'ke-deal:tiktok', n: 3}]};
  if (/FROM live_deals_multi/.test(sql)) return {results: bang.map(x => ({platform: 'TikTok', payload: JSON.stringify(x)}))};
  if (/SELECT key, payload FROM jayt_kv/.test(sql)) return {results: [{key: 'ke-deal:tiktok', payload: JSON.stringify(cu)}]};
  if (/INSERT INTO jayt_kv/.test(sql)) ghi[p[0]] = p[1];
  return {results: []};
 }});
 const r = await chay([mon(1, 1), mon(2, 2), mon(3, 3), mon(4, 1, {hiddenReason: 'het-hang'}), mon(5, 30)]);
 assert.equal(r.ke.tiktokshop.vi, 'DU'); assert.equal(JSON.parse(ghi['ke-deal:tiktok']).items.length, 3); assert.match(tomKe(r), /bu bang \{"TikTok":4\}/);
 delete ghi['ke-deal:tiktok'];
 const r2 = await chay([mon(1, 1), mon(5, 30)]); assert.equal(r2.ke.tiktokshop.vi, 'GIU_CU'); assert.equal(ghi['ke-deal:tiktok'], undefined);
 fs.unlinkSync(f);
});
