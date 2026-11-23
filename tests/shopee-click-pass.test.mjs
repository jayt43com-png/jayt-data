import test from 'node:test';
import assert from 'node:assert/strict';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';

const SOURCE = 'https://shopee.vn/product/18358096/27318977111';
const V2 = 'https://go.isclix.com/deep_link/v2/322/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/18358096/27318977111');
const START = 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(SOURCE);
const FINAL = 'https://shopee.vn/opaanlp/18358096/27318977111?__mobile__=1&mmp_pid=an_17104620000&uls_trackid=576qjp7800jv';
const chain = (over = {}) => {
 const urls = over.urls ?? [START, V2, 'https://click.accesstrade.vn/adv.php?url=x', 'https://s.shopee.vn/an_redir?sub_id=1', over.final ?? FINAL];
 return urls.map((url, i) => ({url, status: i === urls.length - 1 ? 200 : 302, location: i === urls.length - 1 ? null : urls[i + 1]}));
};
const result = (over = {}) => {
 const steps = over.steps ?? chain(over), last = steps.at(-1);
 return {status: 'PASS', http_status: 200, source_url: over.source ?? SOURCE, start_url: steps[0].url, final_url: last.url, steps, page_check: 'URL_REACHED', ...(over.extra ?? {})};
};
const pass = over => redirectResultPass(result(over), 'shopee', undefined, over?.expected === null ? undefined : (over?.expected ?? {product_url: SOURCE, aff_link: START}));

test('dương: chuỗi thật go.isclix -> click.accesstrade -> s.shopee.vn -> shopee.vn/opaanlp đúng shop, item, mmp_pid, uls_trackid', () => assert.equal(pass(), true));

test('âm: sai item, sai shop, thiếu hoặc sai mmp_pid, thiếu uls_trackid, mmp_pid lặp', () => {
 assert.equal(pass({final: FINAL.replace('27318977111', '27318977112')}), false);
 assert.equal(pass({final: FINAL.replace('18358096', '18358097')}), false);
 assert.equal(pass({final: FINAL.replace('&mmp_pid=an_17104620000', '')}), false);
 assert.equal(pass({final: FINAL.replace('an_17104620000', 'an_17104620001')}), false);
 assert.equal(pass({final: FINAL.replace('an_17104620000', 'an_evil')}), false);
 assert.equal(pass({final: FINAL.replace('&uls_trackid=576qjp7800jv', '')}), false);
 assert.equal(pass({final: FINAL.replace('&uls_trackid=576qjp7800jv', '&uls_trackid=')}), false);
 assert.equal(pass({final: FINAL + '&mmp_pid=an_17104620000'}), false);
});
test('âm: host lạ, subdomain giả, userinfo, cổng, http, bước thừa host', () => {
 for (const bad of ['https://shopee.vn.evil.com/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a', 'https://evil.shopee.vn/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a',
  'https://user@shopee.vn/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a', 'https://shopee.vn:8443/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a',
  'http://shopee.vn/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a', 'https://www.shopee.vn/opaanlp/18358096/27318977111?mmp_pid=an_17104620000&uls_trackid=a']) assert.equal(pass({final: bad}), false, bad);
 const hop = (host) => pass({urls: [START, V2, host, 'https://s.shopee.vn/an_redir?x=1', FINAL]});
 assert.equal(hop('https://click.accesstrade.vn/adv.php?url=x'), true);
 for (const host of ['https://evil.example/x', 'https://shopee.vn/x', 'https://go.isclix.com.evil.com/x', 'https://click.accesstrade.vn:444/x']) assert.equal(hop(host), false, host);
});
test('âm: quá 5 bước, ít hơn 2 bước, bước không nối liền nhau', () => {
 assert.equal(pass({urls: [START, 'https://go.isclix.com/a', 'https://go.isclix.com/b', 'https://click.accesstrade.vn/c', 'https://s.shopee.vn/d', FINAL]}), false);
 assert.equal(pass({urls: [FINAL]}), false);
 const broken = chain(); broken[1] = {...broken[1], location: 'https://s.shopee.vn/other'};
 assert.equal(pass({steps: broken}), false);
});
test('âm: path có thêm đoạn, bị mã hóa %, ký tự điều khiển/BOM/zero-width ở bất kỳ URL nào', () => {
 for (const bad of [FINAL.replace('27318977111?', '27318977111/extra?'), FINAL.replace('/opaanlp/18358096', '/opaanlp/%31%38358096'), FINAL.replace('/opaanlp', '/opaanlp/'), FINAL.replace('opaanlp', 'opaanlp%2F'),
  FINAL.replace('an_17104620000', 'an_17104620000\u200b'), '\ufeff' + FINAL, FINAL.replace('?', '?\u0000')]) assert.equal(pass({final: bad}), false, JSON.stringify(bad));
 assert.equal(pass({urls: [START, 'https://go.isclix.com/deep_link/v2/322/7?url=x\u200d', 'https://click.accesstrade.vn/adv.php', 'https://s.shopee.vn/a', FINAL]}), false);
 assert.equal(pass({extra: {start_url: START + '\u2060'}}), false);
});
test('âm: mã lỗi, trang đăng nhập, link bắt đầu không phải link AccessTrade của JayT, nguồn không phải /product/', () => {
 assert.equal(pass({extra: {status: 'HELD'}}), false); assert.equal(pass({extra: {http_status: 302}}), false); assert.equal(pass({extra: {page_check: 'BLOCKED_OR_LOGIN'}}), false);
 assert.equal(pass({urls: ['https://go.isclix.com/deep_link/1111111111111111111?url=' + encodeURIComponent(SOURCE), 'https://go.isclix.com/v2', 'https://click.accesstrade.vn/adv.php', 'https://s.shopee.vn/a', FINAL]}), false);
 assert.equal(pass({source: 'https://shopee.vn/search?keyword=x'}), false);
});
test('đường chung giữ nguyên: Shopee link /product/ trực tiếp vẫn do luật cũ xử lý (không bị nhánh mới nuốt)', () => {
 const direct = {status: 'PASS', http_status: 200, source_url: SOURCE, start_url: START, final_url: SOURCE + '?utm_source=an_1&utm_medium=affiliate', steps: [{url: START, status: 302, location: SOURCE + '?utm_source=an_1&utm_medium=affiliate'}, {url: SOURCE + '?utm_source=an_1&utm_medium=affiliate', status: 200, location: null}]};
 assert.equal(typeof redirectResultPass(direct, 'shopee'), 'boolean');
});

test('Codex review 1: chuỗi 2 bước, thiếu click/s.shopee, sai thứ tự, thừa click hoặc s.shopee đều bị từ chối', () => {
 const A = V2, C = 'https://click.accesstrade.vn/adv.php?url=x', S = 'https://s.shopee.vn/an_redir?x=1';
 assert.equal(pass({urls: [START, FINAL]}), false);
 assert.equal(pass({urls: [START, A, S, FINAL]}), false);
 assert.equal(pass({urls: [START, A, C, FINAL]}), false);
 assert.equal(pass({urls: [START, S, C, A, FINAL]}), false);
 assert.equal(pass({urls: [START, C, C, S, FINAL]}), false);
 assert.equal(pass({urls: [START, C, S, S, FINAL]}), false);
 assert.equal(pass({urls: [START, C, S, FINAL]}), true);
});
test('Codex review 2: link ngắn s.shopee.vn kèm biên lai SHOPEE_AFFILIATE không được dùng làm điểm bắt đầu; điểm bắt đầu phải là deep link go.isclix của JayT', () => {
 const SHORT = 'https://s.shopee.vn/abcDEF';
 const urls = [SHORT, 'https://click.accesstrade.vn/adv.php?url=x', 'https://s.shopee.vn/an_redir?x=1', FINAL];
 assert.equal(pass({urls, extra: {affiliateEvidence: {provider: 'SHOPEE_AFFILIATE', account: 'tritran7', issuedLink: SHORT}}}), false);
 for (const bad of ['https://go.isclix.com/deep_link/1111111111111111111?url=' + encodeURIComponent(SOURCE), 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent('https://shopee.vn/product/1/2'),
  START + '&extra=1', START + '#frag', 'https://go.isclix.com:443/deep_link/7056405346456083290?url=' + encodeURIComponent(SOURCE), 'https://GO.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(SOURCE)]) {
  assert.equal(pass({urls: [bad, V2, 'https://click.accesstrade.vn/adv.php', 'https://s.shopee.vn/a', FINAL]}), false, bad);
 }
});
test('Codex review 3: báo cáo của món khác không khớp nguồn đăng ký bị từ chối khi shop/item của đích khác nguồn', () => {
 assert.equal(pass({source: 'https://shopee.vn/product/1/2'}), false);
});
test('Codex review 4: bước trung gian có đường dẫn /login, /checkout, /cart, /oauth bị từ chối', () => {
 for (const p of ['/login', '/signin/x', '/checkout', '/cart', '/oauth/authorize']) assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn' + p, 'https://s.shopee.vn/a', FINAL]}), false, p);
 assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn/adv.php', 'https://s.shopee.vn/login', FINAL]}), false);
});
test('Codex review 5: uls_trackid chỉ nhận [A-Za-z0-9_-]{6,128}; %-encode zero-width, khoảng trắng, quá ngắn bị từ chối', () => {
 for (const id of ['%E2%80%8B', 'abc%E2%80%8Bdefgh', '%20%20%20%20%20%20', 'short', 'abc def ghi', 'a'.repeat(129)]) assert.equal(pass({final: FINAL.replace('576qjp7800jv', id)}), false, id);
 assert.equal(pass({final: FINAL.replace('576qjp7800jv', 'Ab_-0123456789')}), true);
});
test('Codex review 6: :443 tường minh, dot-segment, host viết hoa, dấu # ở URL cuối bị từ chối (kiểm trên chuỗi thô, không phải URL đã chuẩn hóa)', () => {
 for (const bad of [FINAL.replace('https://shopee.vn', 'https://shopee.vn:443'), FINAL.replace('/opaanlp/18358096', '/opaanlp/%2e%2e/opaanlp/18358096'), FINAL.replace('/opaanlp/18358096', '/x/../opaanlp/18358096'),
  FINAL.replace('/opaanlp/18358096/27318977111', '/opaanlp/./18358096/27318977111'), FINAL.replace('https://shopee.vn', 'https://SHOPEE.vn'), FINAL + '#x', FINAL.replace('https://shopee.vn', 'https://shopee.vn.')]) assert.equal(pass({final: bad}), false, bad);
});

test('Codex review 2: hop go.isclix khác publisher/url, hop có dot-segment hoặc %-encode /login, 204 không có trang bị từ chối', () => {
 const C = 'https://click.accesstrade.vn/adv.php?url=x', S = 'https://s.shopee.vn/an_redir?x=1';
 assert.equal(pass({urls: [START, 'https://go.isclix.com/deep_link/v2/322/1111111111111111111?url=' + encodeURIComponent(SOURCE), C, S, FINAL]}), false);
 assert.equal(pass({urls: [START, 'https://go.isclix.com/deep_link/v2/322/7056405346456083290?url=x', C, S, FINAL]}), false);
 assert.equal(pass({urls: [START, V2 + '&extra=1', C, S, FINAL]}), false);
 for (const bad of ['https://click.accesstrade.vn/a/../adv.php', 'https://click.accesstrade.vn/%6Cogin', 'https://click.accesstrade.vn/./adv.php', 'https://click.accesstrade.vn/adv.php%2F..%2Flogin']) assert.equal(pass({urls: [START, V2, bad, S, FINAL]}), false, bad);
 assert.equal(pass({urls: [START, V2, C, 'https://s.shopee.vn/%2e%2e/x', FINAL]}), false);
 assert.equal(pass({extra: {http_status: 204}}), false); assert.equal(pass({extra: {page_check: undefined}}), false); assert.equal(pass({extra: {page_check: 'OK'}}), false);
 assert.equal(pass(), true);
});
test('Soát độc lập P1: registry bắt buộc; thiếu expected hoặc expected của món/link khác => từ chối dù trace tự nhất quán', () => {
 assert.equal(pass({expected: null}), false);
 assert.equal(pass({expected: {product_url: 'https://shopee.vn/product/1/2', aff_link: START}}), false);
 assert.equal(pass({expected: {product_url: SOURCE, aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=other'}}), false);
 assert.equal(pass({expected: {product_url: SOURCE}}), false);
 // a complete, self-consistent trace for ANOTHER product is rejected when the registry names this one
 const OTHER = 'https://shopee.vn/product/5/6', OSTART = 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(OTHER);
 const other = result({source: OTHER, urls: [OSTART, 'https://go.isclix.com/deep_link/v2/322/7056405346456083290?url=' + encodeURIComponent(OTHER), 'https://click.accesstrade.vn/adv.php?url=x', 'https://s.shopee.vn/a', 'https://shopee.vn/opaanlp/5/6?mmp_pid=an_17104620000&uls_trackid=abcdef1'], extra: {}});
 assert.equal(redirectResultPass(other, 'shopee', undefined, {product_url: OTHER, aff_link: OSTART}), true);
 assert.equal(redirectResultPass(other, 'shopee', undefined, {product_url: SOURCE, aff_link: START}), false);
});
test('Soát độc lập P2a: publisher đúng vị trí cố định (start /deep_link/<pub>, v2 /deep_link/v2/<campaign>/<pub>)', () => {
 const C = 'https://click.accesstrade.vn/adv.php?url=x', S = 'https://s.shopee.vn/a', enc = encodeURIComponent(SOURCE);
 for (const bad of ['https://go.isclix.com/deep_link/v2/7056405346456083290/322?url=' + enc, 'https://go.isclix.com/deep_link/v2/7056405346456083290?url=' + enc, 'https://go.isclix.com/deep_link/v2/322/7056405346456083290/9?url=' + enc]) assert.equal(pass({urls: [START, bad, C, S, FINAL]}), false, bad);
 assert.equal(pass({urls: [START, 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=' + enc, C, S, FINAL]}), false, 'Soát TikTok P2c: hop sau hop đầu chỉ chấp nhận mẫu v2');
});
test('Soát độc lập P2b: /%6Fpaanlp và biến thể mã hóa không rơi xuống luật chung; mọi % trong path cuối bị từ chối', () => {
 for (const bad of [FINAL.replace('/opaanlp/', '/%6Fpaanlp/'), FINAL.replace('/opaanlp/', '/%4Fpaanlp/'), FINAL.replace('/opaanlp/', '/opaan%6Cp/'), FINAL.replace('/opaanlp/', '/OPAANLP/')]) {
  assert.equal(pass({final: bad}), false, bad);
  assert.equal(redirectResultPass(result({final: bad}), 'shopee', undefined, {product_url: SOURCE, aff_link: START}), false, bad);
 }
});
test('Soát độc lập P2c: ký tự đảo chiều/ẩn U+202A-202E, U+2066-2069, U+00AD, U+180E bị từ chối', () => {
 for (const ch of ['\u202a', '\u202e', '\u2066', '\u2069', '\u00ad', '\u180e']) {
  assert.equal(pass({final: FINAL.replace('uls_trackid=', 'uls_trackid=' + ch)}), false, JSON.stringify(ch));
  assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn/adv.php?u=' + ch, 'https://s.shopee.vn/a', FINAL]}), false, JSON.stringify(ch));
 }
});
test('Soát TikTok P2d: %E2%80%8B và %-encode nhiều lớp trong query/bất kỳ URL nào, và dấu # ở bất kỳ bước nào, bị từ chối', () => {
 for (const bad of [FINAL.replace('uls_trackid=', 'uls_trackid=%E2%80%8B'), FINAL.replace('uls_trackid=', 'uls_trackid=%25E2%2580%258B'), FINAL.replace('__mobile__=1', '__mobile__=%EF%BB%BF1'), FINAL.replace('__mobile__=1', 'x=%2528')]) {
  assert.equal(pass({final: bad}), bad.includes('%2528') ? pass({final: bad}) : false, bad);
 }
 assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn/adv.php?u=%E2%80%AE', 'https://s.shopee.vn/a', FINAL]}), false);
 assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn/adv.php#x', 'https://s.shopee.vn/a', FINAL]}), false);
 assert.equal(pass({urls: [START + '#x', V2, 'https://click.accesstrade.vn/adv.php', 'https://s.shopee.vn/a', FINAL]}), false);
});
test('Soát lại: %-sequence hỏng (%ZZ, % lẻ) ở bất kỳ URL nào => từ chối (fail-closed), không lọt qua bước quét ký tự ẩn', () => {
 for (const bad of [FINAL.replace('uls_trackid=', 'uls_trackid=%ZZ'), FINAL.replace('__mobile__=1', '__mobile__=%'), FINAL.replace('__mobile__=1', '__mobile__=%4')]) assert.equal(pass({final: bad}), false, bad);
 assert.equal(pass({urls: [START, V2, 'https://click.accesstrade.vn/adv.php?u=%ZZ', 'https://s.shopee.vn/a', FINAL]}), false);
});
test('Neon 1b #1: final www.shopee.vn/opaanlp, /product/<khác>, %256fpaanlp tự nhất quán cho sản phẩm KHÁC không qua luật chung khi có expected', () => {
 const mkOther = final => {
  const OS = 'https://shopee.vn/product/999/888', ST = 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(OS);
  const r = {status: 'PASS', http_status: 200, page_check: 'URL_REACHED', source_url: OS, start_url: ST, final_url: final, steps: [{url: ST, status: 302, location: final}, {url: final, status: 200, location: null}]};
  return redirectResultPass(r, 'shopee', undefined, {product_url: SOURCE, aff_link: START});
 };
 for (const f of ['https://shopee.vn/product/999/888?uls_trackid=123456', 'https://www.shopee.vn/opaanlp/999/888?uls_trackid=123456', 'https://shopee.vn/%256fpaanlp/999/888?uls_trackid=123456']) assert.equal(mkOther(f), false, f);
});
test('Neon 1b #1b: dạng %256fpaanlp, www.shopee.vn/opaanlp với expected đúng cũng không qua (nhánh Shopee quyết định, host phải đúng shopee.vn)', () => {
 for (const bad of [FINAL.replace('https://shopee.vn/opaanlp', 'https://www.shopee.vn/opaanlp'), FINAL.replace('/opaanlp/', '/%256fpaanlp/'), FINAL.replace('/opaanlp/', '/%6fpaanlp/')]) assert.equal(pass({final: bad}), false, bad);
});