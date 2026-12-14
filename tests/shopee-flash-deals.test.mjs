import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flashItemToRecord, runShopeeFlash} from '../scripts/shopee-flash-deals.mjs';

const now = Date.parse('2026-12-10T06:00:00Z');
const sec = ms => Math.floor(ms / 1000);
const item = (o = {}) => ({itemid: 27626748474, shopid: 1024026797, name: 'Hat cho meo 1kg', image: 'vn-11134207-81ztc-abcdefgh', price: 16500000000, price_before_discount: 25000000000,
 flash_sale_stock: 30, start_time: sec(now - 3600e3), end_time: sec(now + 3600e3), promotionid: 1, ...o});

test('duong: mon flash >= 30% dang chay -> ban ghi co han that, link qua JayT', () => {
 const {record} = flashItemToRecord(item(), {now});
 assert.equal(record.price_vnd, 165000);
 assert.equal(record.price_original, 250000);
 assert.equal(record.sale_pct_declared, 34);
 assert.equal(record.expires_at, new Date(sec(now + 3600e3) * 1000).toISOString());
 assert.match(record.aff_link, /^https:\/\/go\.isclix\.com\/deep_link\//);
 assert.match(record.image, /^https:\/\/down-vn\.img\.susercontent\.com\/file\//);
});

test('am: giam duoi 30%, het hang, an gia, het phien, chua toi phien -> bo', () => {
 assert.equal(flashItemToRecord(item({price: 20000000000}), {now}).drop, 'PCT_OUT');
 assert.equal(flashItemToRecord(item({flash_sale_stock: 0, stock: 0}), {now}).drop, 'SOLD_OUT');
 assert.equal(flashItemToRecord(item({hidden_price_display: '?'}), {now}).drop, 'PRICE_HIDDEN');
 assert.equal(flashItemToRecord(item({end_time: sec(now - 1000)}), {now}).drop, 'NOT_RUNNING');
 assert.equal(flashItemToRecord(item({start_time: sec(now + 60e3)}), {now}).drop, 'NOT_RUNNING');
});

test('bien: giam 90% van nhan, 91% nghi gia ao -> bo', () => {
 assert.ok(flashItemToRecord(item({price: 2500000000}), {now}).record);
 assert.equal(flashItemToRecord(item({price: 2250000000}), {now}).drop, 'PCT_OUT');
});

test('nguon 403 -> trang thai loi, khong ghi tep', async () => {
 const r = await runShopeeFlash({now, out: 'state/tmp-never.json', fetchImpl: async () => new Response('{}', {status: 403}), pauseMs: 0});
 assert.equal(r.status, 'HTTP_403');
 assert.equal(r.count, 0);
});

test('phien ke: API tra lai mon phien dang chay -> phien ke chi co gio, khong co mon', async () => {
 const {mkdtemp, readFile} = await import('node:fs/promises'), {tmpdir} = await import('node:os'), {join} = await import('node:path');
 const out = join(await mkdtemp(join(tmpdir(), 'flash-')), 'f.json'), chay = {promotionid: 1, start_time: sec(now - 3600e3), end_time: sec(now + 3600e3)}, ke = {promotionid: 2, start_time: sec(now + 3600e3), end_time: sec(now + 7200e3)};
 const gia = monKe => async url => new Response(JSON.stringify({data: url.includes('get_all_sessions') ? {sessions: [chay, ke]} : {items: /offset=0/.test(url) ? [url.includes('promotionid=2') ? monKe : item()] : []}}), {status: 200});
 await runShopeeFlash({now, out, fetchImpl: gia(item()), pauseMs: 0});
 let d = JSON.parse(await readFile(out, 'utf8'));
 assert.equal(d.sessions.length, 2); assert.equal(d.sessions[0].records.length, 1); assert.equal(d.sessions[1].records.length, 0); assert.equal(d.diagnostics.phien_ke.sai_phien, 1);
 await runShopeeFlash({now, out, fetchImpl: gia(item(ke)), pauseMs: 0});
 d = JSON.parse(await readFile(out, 'utf8'));
 assert.equal(d.sessions[1].records.length, 1); assert.equal(d.records.length, 1);
});
