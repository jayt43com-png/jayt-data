// 12/12 M1 (TĐH, sổ khóa máy): giữ bản cũ của gói khách đọc + so cũ/mới theo 5 sàn.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {demGoi, demSong, soSanh, bang, tenGoi, SAN} from '../scripts/so-goi-cu-moi.mjs';

const goi = counts => ({payload: JSON.stringify({snapshot: {shelves: [{id: 'deals', items: Object.entries(counts).flatMap(([platform, n]) => Array.from({length: n}, (_, i) => ({id: platform + i, platform})))}]}})});

test('dem du 5 san, ten san viet thuong va tiktokshop deu nhan', () => {
 assert.deepEqual(demGoi(goi({shopee: 3, tiki: 2, cellphones: 1, tiktokshop: 4})), {Shopee: 3, Lazada: 0, TikTok: 4, Tiki: 2, CellphoneS: 1});
 assert.deepEqual(demSong([{platform: 'Lazada', n: 285}, {platform: 'TikTok', n: 40}, {platform: 'la', n: 9}]), {Shopee: 0, Lazada: 285, TikTok: 40, Tiki: 0, CellphoneS: 0});
});

test('bang so: neu ten san it hon; san Lazada/TikTok tinh theo deal song; khong doc duoc thi noi ro', () => {
 const zero = Object.fromEntries(SAN.map(s => [s, 0]));
 const r = soSanh({truoc: {generated_at: 'A', goi: {...zero, Shopee: 100, Tiki: 81}, song: {...zero, Lazada: 0}}, sau: {generated_at: 'B', goi: {...zero, Shopee: 100, Tiki: 76}, song: {...zero, Lazada: 253}}});
 assert.deepEqual(r.kem_hon, ['Tiki']); assert.equal(r.da_thay, true);
 assert.match(bang(r), /\| Lazada \| 0 \| 0 \| 0 \| 253 \|/); assert.match(bang(r), /Ít hơn bản cũ: Tiki/);
 const mu = soSanh({truoc: {generated_at: 'A', goi: zero, song: null}, sau: {generated_at: 'A', goi: zero, song: null}});
 assert.deepEqual(mu.kem_hon, []); assert.match(bang(mu), /không đọc được/); assert.match(bang(mu), /vẫn là gói cũ/);
});

test('ten artifact kem generatedAt, khong co ky tu cam', () => {
 assert.equal(tenGoi('2026-12-11T15:23:43.045Z', 48937180857), 'goi-truoc-2026-12-11T15-23-43-045Z-48937180857');
});

test('workflow: cat ban cu sau buoc Save, truoc buoc ghi, giu 14 ngay; loi cat khong chan ghi', async () => {
 const wf = await readFile('.github/workflows/vong-du-lieu-cloud.yml', 'utf8');
 const at = s => { const i = wf.indexOf(s); assert.ok(i > 0, s); return i; };
 const save = at('- name: Save current D1 snapshot (rollback copy)'), cat = at('- name: Cat goi cu (artifact rieng, 14 ngay)'), ghi = at('- name: Publish approved candidate snapshot to D1');
 assert.ok(save < cat && cat < ghi && ghi < at('- name: So goi cu va moi theo 5 san'));
 const step = wf.slice(cat, ghi); assert.match(step, /nop-artifact/); assert.match(step, /retention-days: 14/); assert.match(step, /continue-on-error: true/);
});