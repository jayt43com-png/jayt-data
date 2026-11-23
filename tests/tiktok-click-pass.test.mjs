import test from 'node:test';
import assert from 'node:assert/strict';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';

const ID = '1735575053963528024', PUB = '7056405346456083290', CAMP = '6648523843406889655';
const SOURCE = `https://shop.tiktok.com/view/product/${ID}?region=VN&local=en`;
const START = `https://go.isclix.com/deep_link/${PUB}/${CAMP}?url=` + encodeURIComponent(SOURCE);
const V2 = `https://go.isclix.com/deep_link/v2/3501/${PUB}?url=` + encodeURIComponent(SOURCE);
const CLICK = 'https://click.accesstrade.vn/adv.php?url=' + encodeURIComponent(SOURCE + '&utm_source=accesstrade&aff_sid=x');
const DEST = SOURCE + '&utm_source=accesstrade&aff_sid=cEprBRwgFOmMPk4oWfH8vVI7wPB0Tb4qdG8cEf1795452492&atnct1=d494&atnct3=ptcXO0';
const mk = (over = {}) => {
 const urls = over.urls ?? [START, V2, CLICK], steps = urls.map((url, i) => ({url, status: i === urls.length - 1 ? 200 : 302, location: i === urls.length - 1 ? null : urls[i + 1]}));
 return {status: 'PASS', http_status: 200, page_check: 'URL_REACHED', source_url: over.source ?? SOURCE, start_url: urls[0], final_url: urls.at(-1), destination_url: 'dest' in over ? over.dest : DEST, steps, ...(over.extra ?? {})};
};
const pass = over => redirectResultPass(mk(over), 'tiktokshop', undefined, over?.expected === null ? undefined : (over?.expected ?? {product_url: SOURCE, aff_link: START}));

test('dương: go.isclix -> go.isclix v2 -> click.accesstrade (200, meta refresh) đúng sản phẩm, utm_source, aff_sid', () => assert.equal(pass(), true));
test('registry bắt buộc: thiếu/khác expected, sản phẩm khác tự nhất quán đều bị từ chối', () => {
 assert.equal(pass({expected: null}), false);
 assert.equal(pass({expected: {product_url: SOURCE.replace(ID, '1')}}), false);
 assert.equal(pass({expected: {product_url: SOURCE, aff_link: START + '&x=1'}}), false);
 const OTHER = SOURCE.replace(ID, '1735249789166913368'), OSTART = START.replace(encodeURIComponent(SOURCE), encodeURIComponent(OTHER));
 const o = mk({source: OTHER, urls: [OSTART, V2.replace(encodeURIComponent(SOURCE), encodeURIComponent(OTHER)), CLICK], dest: DEST.replace(ID, '1735249789166913368')});
 assert.equal(redirectResultPass(o, 'tiktokshop', undefined, {product_url: OTHER, aff_link: OSTART}), true);
 assert.equal(redirectResultPass(o, 'tiktokshop', undefined, {product_url: SOURCE, aff_link: START}), false);
});
test('đích meta refresh: sai sản phẩm, host lạ/subdomain giả, http, thiếu/sai utm_source, aff_sid lạ/lặp/ngắn, mất query của registry, fragment', () => {
 for (const bad of [DEST.replace(ID, '2'), DEST.replace('https://shop.tiktok.com', 'https://evil.example'), DEST.replace('https://shop.tiktok.com', 'https://shop.tiktok.com.evil.com'), DEST.replace('https://shop.tiktok.com', 'http://shop.tiktok.com'),
  DEST.replace('https://shop.tiktok.com', 'https://www.tiktok.com'), DEST.replace('&utm_source=accesstrade', ''), DEST.replace('utm_source=accesstrade', 'utm_source=other'), DEST.replace(/aff_sid=[A-Za-z0-9]+/, 'aff_sid=short'),
  DEST.replace(/aff_sid=[A-Za-z0-9]+/, 'aff_sid=%E2%80%8B' + 'a'.repeat(30)), DEST + '&aff_sid=cEprBRwgFOmMPk4oWfH8vVI7wPB0Tb4qdG8c', DEST.replace('region=VN&', ''), DEST + '#x', DEST.replace('/view/product/', '/view/product//'),
  DEST.replace('/view/product/' + ID, '/view/product/' + ID + '/extra'), DEST.replace('/view/product/', '/%76iew/product/'), DEST.replace('accesstrade', 'accesstrade\u200b')]) assert.equal(pass({dest: bad}), false, bad);
 assert.equal(pass({dest: null}), false);
});
test('chuỗi: thiếu click, click không ở cuối, quá 4 bước, host lạ, hop v2 sai publisher/url, path có dot-segment hoặc /login', () => {
 const A = `https://go.isclix.com/deep_link/v2/3501/${PUB}?url=` + encodeURIComponent(SOURCE);
 assert.equal(pass({urls: [START, A]}), false);
 assert.equal(pass({urls: [START, CLICK, A]}), false);
 assert.equal(pass({urls: [START, A, A.replace('v2/3501', 'v2/3502'), A.replace('3501', '3503'), CLICK]}), false);
 assert.equal(pass({urls: [START, 'https://evil.example/x', CLICK]}), false);
 assert.equal(pass({urls: [START, A.replace(PUB, '1111111111111111111'), CLICK]}), false);
 assert.equal(pass({urls: [START, A.replace(encodeURIComponent(SOURCE), 'x'), CLICK]}), false);
 assert.equal(pass({urls: [START, A, 'https://click.accesstrade.vn/a/../adv.php']}), false);
 assert.equal(pass({urls: [START, A, 'https://click.accesstrade.vn/login']}), false);
 assert.equal(pass({urls: [START, A, 'https://click.accesstrade.vn:444/adv.php']}), false);
 assert.equal(pass({urls: [START.replace(CAMP, '1'), A, CLICK]}), false);
 assert.equal(pass({urls: [START + '&extra=1', A, CLICK]}), false);
});
test('trạng thái: mã lỗi, 204, trang đăng nhập, chuỗi không nối liền đều bị từ chối', () => {
 assert.equal(pass({extra: {status: 'HELD'}}), false); assert.equal(pass({extra: {http_status: 204}}), false); assert.equal(pass({extra: {page_check: 'BLOCKED_OR_LOGIN'}}), false);
 const r = mk(); r.steps[0].location = 'https://go.isclix.com/other'; assert.equal(redirectResultPass(r, 'tiktokshop', undefined, {product_url: SOURCE, aff_link: START}), false);
});

test('Soát P2a/b: kênh tiktokshop KHÔNG BAO GIỜ rơi xuống luật chung: final shop.tiktok.com, thiếu expected, trace nhất quán của sản phẩm khác đều bị từ chối', () => {
 const direct = mk({urls: [START, V2, SOURCE + '&utm_source=accesstrade&aff_sid=cEprBRwgFOmMPk4oWfH8vVI7wPB0Tb4qdG8cEf1795452492']});
 assert.equal(redirectResultPass(direct, 'tiktokshop', undefined, {product_url: SOURCE, aff_link: START}), false);
 assert.equal(redirectResultPass(mk(), 'tiktokshop'), false);
 const wwwFinal = mk({urls: [START, V2, 'https://www.tiktok.com/view/product/' + ID + '?utm_source=accesstrade&aff_sid=cEprBRwgFOmMPk4oWfH8vVI7wPB0Tb4qdG8cEf1795452492']});
 assert.equal(redirectResultPass(wwwFinal, 'tiktokshop', undefined, {product_url: SOURCE, aff_link: START}), false);
});
test('Soát P2c: hop giữa chấp nhận đúng mẫu v2/<số>/<pub>, không chấp nhận /deep_link/<pub>/<số> hay v2 sai vị trí publisher', () => {
 const A = n => `https://go.isclix.com/deep_link/${n}?url=` + encodeURIComponent(SOURCE);
 assert.equal(pass({urls: [START, A(`v2/3501/${PUB}`), CLICK]}), true);
 for (const bad of [`${PUB}/3501`, `${PUB}/${CAMP}`, `v2/${PUB}/3501`, `v2/3501/${PUB}/9`, `${PUB}`]) assert.equal(pass({urls: [START, A(bad), CLICK]}), false, bad);
});
test('Soát P2d: %E2%80%8B và %-encode nhiều lớp, # ở bước bất kỳ bị từ chối', () => {
 for (const bad of [DEST.replace('aff_sid=', 'aff_sid=%E2%80%8B'), DEST.replace('aff_sid=', 'aff_sid=%25E2%2580%258B'), DEST + '&x=%EF%BB%BF', DEST + '&x=%E2%80%AE']) assert.equal(pass({dest: bad}), false, bad);
 assert.equal(pass({urls: [START, V2, CLICK + '%E2%80%8B']}), false);
 assert.equal(pass({urls: [START, V2, CLICK + '#x']}), false);
 assert.equal(pass({urls: [START, V2 + '#x', CLICK]}), false);
 assert.equal(pass({urls: [START + '&a=%E2%80%8B', V2, CLICK]}), false);
});
test('Soát lại: %-sequence hỏng trong đích hoặc bước bất kỳ => từ chối', () => {
 assert.equal(pass({dest: DEST + '&x=%ZZ'}), false);
 assert.equal(pass({dest: DEST + '&x=%'}), false);
 assert.equal(pass({urls: [START, V2, CLICK + '%ZZ']}), false);
});
test('Neon 1b #4/#7: tham số lặp (HPP) và page_check phải là URL_REACHED (allowlist)', () => {
 assert.equal(pass({dest: DEST.replace('region=VN', 'region=VN&region=US')}), false);
 assert.equal(pass({dest: DEST.replace('local=en', 'local=en&local=vi')}), false);
 for (const pc of [undefined, 'ERROR', 'OK', 'REACHED']) assert.equal(pass({extra: {page_check: pc}}), false, String(pc));
 assert.equal(pass({extra: {page_check: 'URL_REACHED'}}), true);
});
test('Neon 1b #1: trace tự nhất quán của www.tiktok.com / sản phẩm khác với expected shop.tiktok.com không qua luật chung', () => {
 const other = {status: 'PASS', http_status: 200, page_check: 'URL_REACHED', source_url: 'https://www.tiktok.com/view/product/999', start_url: `https://go.isclix.com/deep_link/${PUB}/${CAMP}?url=` + encodeURIComponent('https://www.tiktok.com/view/product/999'),
  final_url: 'https://www.tiktok.com/view/product/999?af_siteid=' + PUB, steps: []};
 other.steps = [{url: other.start_url, status: 302, location: other.final_url}, {url: other.final_url, status: 200, location: null}];
 assert.equal(redirectResultPass(other, 'tiktokshop', undefined, {product_url: SOURCE, aff_link: START}), false);
});
test('Soát lại P2#1: khóa thừa không phải tham số theo dõi ở đích (sku_id, spid, product_id) bị từ chối; tham số theo dõi (utm_*, aff_sid, atnct*, sub_id) vẫn được', () => {
 for (const extra of ['&sku_id=999', '&spid=999', '&product_id=2', '&shop_id=9', '&region_override=US']) assert.equal(pass({dest: DEST + extra}), false, extra);
 for (const extra of ['&utm_medium=aff', '&sub_id1=abc', '&atnct4=zz', '&fbclid=x']) assert.equal(pass({dest: DEST + extra}), true, extra);
});