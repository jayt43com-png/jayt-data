import test from 'node:test';
import assert from 'node:assert/strict';
import {chamTrang, doMot, NGUON} from '../scripts/san-do-nguon.mjs';

const dai = s => s + ' '.repeat(10) + 'x'.repeat(500);

test('đếm kèo mua 1 tặng 1, 0 đồng, giảm %, live', () => {
 const r = chamTrang({status: 200, text: dai('<p>Mua 1 tặng 1 trà sữa</p><b>Giảm 50%</b> tặng ly 0đ. Phiên LIVE 20:00 Đà Nẵng')});
 assert.equal(r.ket, 'DOC_DUOC');
 assert.equal(r.dem.mua1tang1, 1); assert.equal(r.dem.giam, 1); assert.ok(r.dem.khongdong >= 1);
 assert.equal(r.dem.live, 1); assert.equal(r.dem.danang, 1); assert.equal(r.dem.gio, 1);
});

test('mã lỗi, bị chặn, trang rỗng, không dấu hiệu', () => {
 assert.equal(chamTrang({status: 403, text: 'x'}).ket, 'LOI_403');
 assert.equal(chamTrang({status: 200, text: dai('Please complete the captcha')}).ket, 'BI_CHAN');
 assert.equal(chamTrang({status: 200, text: '<div id=app></div>'}).ket, 'TRANG_RONG');
 assert.equal(chamTrang({status: 200, text: dai('Thực đơn cà phê')}).ket, 'KHONG_DAU_HIEU');
 assert.equal(chamTrang({status: 200, text: dai('ok'), finalUrl: 'https://x.vn/login?next=1'}).ket, 'BI_CHAN');
});

test('chữ trong script không tính', () => {
 assert.equal(chamTrang({status: 200, text: dai('<script>var a="mua 1 tặng 1"</script>menu')}).dem.mua1tang1, 0);
});

test('lỗi mạng ghi LOI_MANG, không ném', async () => {
 const r = await doMot({muc: 'an', ten: 't', url: 'https://x.invalid/'}, async () => { throw Object.assign(Error('x'), {cause: {code: 'ENOTFOUND'}}); });
 assert.equal(r.ket, 'LOI_MANG'); assert.equal(r.loi, 'ENOTFOUND');
});

test('danh sách nguồn đủ hai mục, url https', () => {
 assert.ok(NGUON.filter(n => n.muc === 'live').length >= 6);
 assert.ok(NGUON.filter(n => n.muc === 'an').length >= 15);
 assert.ok(NGUON.every(n => /^https:\/\//.test(n.url)));
});
