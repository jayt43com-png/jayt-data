import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyAffiliate} from '../lib/link-resolver.mjs';

// V2-11210: the resolver's own verifier must produce what the tightened redirect gates ask for (page_check URL_REACHED, destination_url from the click page's meta refresh).
const ID = '1735575053963528024', PUB = '7056405346456083290', CAMP = '6648523843406889655';
const SOURCE = `https://shop.tiktok.com/view/product/${ID}?region=VN&local=en`;
const START = `https://go.isclix.com/deep_link/${PUB}/${CAMP}?url=` + encodeURIComponent(SOURCE);
const V2 = `https://go.isclix.com/deep_link/v2/3501/${PUB}?url=` + encodeURIComponent(SOURCE);
const CLICK = 'https://click.accesstrade.vn/adv.php?url=' + encodeURIComponent(SOURCE);
const DEST = SOURCE + '&utm_source=accesstrade&aff_sid=cEprBRwgFOmMPk4oWfH8vVI7wPB0Tb4qdG8cEf1795452492';
const chain = (body = `<meta http-equiv='refresh' content='0;url=${DEST.replace(/&/g, '&amp;')}'>`) => async url => {
 if (url === START) return new Response(null, {status: 302, headers: {location: V2}});
 if (url === V2) return new Response(null, {status: 302, headers: {location: CLICK}});
 if (url === CLICK) return new Response(body, {status: 200, headers: {'content-type': 'text/html; charset=utf-8'}});
 throw Error('unexpected ' + url);
};
const record = {platform: 'tiktokshop', product_url: SOURCE, aff_link: START};

test('TikTok Shop: chuỗi thật (302, 302, click page 200 + meta refresh) -> PASS, kết quả mang page_check URL_REACHED và destination_url', async () => {
 const report = await verifyAffiliate(record, {fetchImpl: chain()});
 assert.equal(report.results[0].page_check, 'URL_REACHED'); assert.equal(report.results[0].destination_url, DEST);
});
test('trang click dẫn tới sản phẩm khác / không có meta refresh / là trang đăng nhập => FINAL_TRACKING_REQUIRED hoặc DESTINATION_BLOCKED', async () => {
 await assert.rejects(verifyAffiliate(record, {fetchImpl: chain(`<meta http-equiv='refresh' content='0;url=${DEST.replace(ID, '99').replace(/&/g, '&amp;')}'>`)}), /FINAL_TRACKING_REQUIRED/);
 await assert.rejects(verifyAffiliate(record, {fetchImpl: chain('<html>no refresh</html>')}), /FINAL_TRACKING_REQUIRED/);
 await assert.rejects(verifyAffiliate(record, {fetchImpl: chain('<title>Đăng nhập</title>')}), /DESTINATION_BLOCKED/);
});
