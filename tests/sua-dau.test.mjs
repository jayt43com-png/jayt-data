import assert from 'node:assert/strict';
import {test} from 'node:test';
import {suaDau} from '../lib/sua-dau.mjs';
import {hocDau} from '../scripts/hoc-dau-tieng-viet.mjs';
import {normalizeDealPayload} from '../lib/aff-campaign.mjs';
import {parseDealRow} from '../scripts/deal-feed-job.mjs';
import {toDeal, SITES} from '../src/gom-deal.js';

test('sửa tên thật trên /mua và giữ kiểu chữ hoa', () => {
 assert.equal(suaDau('Thơt tre tư nhiên Sunhouse KS-CH3020B'), 'Thớt tre tự nhiên Sunhouse KS-CH3020B');
 assert.equal(suaDau('COMBO2 HÔP BÔNG TẨY TRANG'), 'COMBO2 HỘP BÔNG TẨY TRANG');
 assert.equal(suaDau('Nươc hoa party 100ml'), 'Nước hoa party 100ml');
});
test('không có bằng chứng rơi dấu thì không đụng, kể cả chữ không dấu', () => {
 for (const t of ['Ban hoc go tu nhien', 'Tai nghe Sony WH-1000XM5', 'Bàn tư duy cho bé', 'Áo thun nam cotton', 'iPhone 16 Pro Max 256GB', '', null]) assert.equal(suaDau(t), t);
});
test('chữ nhiều cách hiểu thì giữ nguyên (măc: mặc hay mắc)', () => {
 assert.equal(suaDau('Quần short măc đi chơi', {don: {}, doi: {}}), 'Quần short măc đi chơi');
 const b = hocDau([...Array.from({length: 30}, (_, i) => `áo mặc nhà số ${i}`), ...Array.from({length: 30}, (_, i) => `dây mắc võng số ${i}`)]);
 assert.equal(b.don['măc'], undefined);
 assert.equal(suaDau('Áo măc', b), 'Áo măc');
});
test('hai cặp chữ cho hai dấu khác nhau thì không sửa', () => {
 assert.equal(suaDau('a băc b thơt', {don: {}, doi: {'a băc': 'a bắc', 'băc b': 'bặc b'}}), 'a băc b thơt');
});
test('chỉ thêm dấu thanh: độ dài và chữ cái gốc không đổi', () => {
 const bo = s => s.normalize('NFD').replace(/[\u0300\u0301\u0303\u0309\u0323]/g, '');
 for (const t of ['[HCM]MĂT NA YÊN HOA MÔC', 'Cao Câp, Bên Bi - Hang Chinh Hang', 'CHÂT COTTON, THÂM HUT MÔ HÔI']) { const r = suaDau(t); assert.notEqual(r, t); assert.equal(bo(r), bo(t)); assert.equal(suaDau(r), r); }
});
test('nối vào mọi cửa: payload D1, datafeed Tiki, gom-deal Cloudflare', () => {
 const p = {name: 'Thơt tre tư nhiên'}; assert.equal(normalizeDealPayload(p), 0); assert.equal(p.name, 'Thớt tre tự nhiên');
 const now = Date.parse('2026-12-12T10:00:00Z'), url = 'https://tiki.vn/thot-p1.html?spid=2';
 const r = parseDealRow({domain: 'tiki.vn', product_id: '62_2', name: 'Thơt tre tư nhiên Sunhouse', price: 200000, discount: 100000, discount_rate: null, image: 'https://salt.tikicdn.com/a.jpg', url, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(url), cate: 'Nhà cửa', update_time: '12-12-2026T06:19:33'}, 'tiki.vn', [], now);
 assert.equal(r.record?.name, 'Thớt tre tự nhiên Sunhouse', JSON.stringify(r));
 const thuoc = parseDealRow({domain: 'tiki.vn', product_id: '62_3', name: 'Thuôc trị chấy', price: 200000, discount: 100000, discount_rate: null, image: 'https://salt.tikicdn.com/a.jpg', url, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(url), cate: 'x', update_time: '12-12-2026T06:19:33'}, 'tiki.vn', [], now);
 assert.ok(thuoc.held, 'tên cấm bị rơi dấu không được lọt');
 const g = toDeal({product_id: '62_2', name: 'Thơt tre tư nhiên Sunhouse', price: 200000, discount: 100000, url, image: 'https://salt.tikicdn.com/ts/a.jpg', update_time: '12-12-2026T06:19:33'}, SITES.tiki, now);
 assert.equal(g?.name, 'Thớt tre tự nhiên Sunhouse');
});