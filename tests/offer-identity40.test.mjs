import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readIdentity,offerIdentity} from '../lib/offer-identity40.mjs';
import {makeLiveDealMulti} from '../scripts/export-studio-bundle.mjs';
const at='2027-01-01T13:00:00Z',stock='2027-01-01T12:59:00Z';
const row={gtin:'4006381333931',variant:'red 128 GB',unit:'pcs',qty:1,condition:'new',currency:'VND',inStock:true,stock_left:4,stock_read_at:stock};
const urls={shopee:'https://shopee.vn/product/12345/1234567',tiki:'https://tiki.vn/abc-p123456.html?spid=56789',lazada:'https://www.lazada.vn/products/abc-i123456-s789123.html',tiktokshop:'https://www.tiktok.com/view/product/123456789',cellphones:'https://cellphones.com.vn/abc.html'};
for(const [platformKey,url] of Object.entries(urls))test(platformKey,()=>{
 const record=readIdentity(row,url,59000,at);
 const deal=makeLiveDealMulti({record,platformKey,id:'verified-test',name:'example',priceVnd:59000,route:{aff_link:'https://example.org',goPath:'/go/test'},localImagePath:'/img/test.webp',sourceUrl:url,sourceUpdatedAtIso:at,observedAtIso:'2027-01-01T13:08:00Z'});
 assert.equal(deal.gtin,'04006381333931');assert.equal(deal.stock_read_at,stock);assert.equal(deal.verifiedPriceVnd,undefined);
 assert.deepEqual(offerIdentity(record,url+'x',platformKey,59000,at),{});
 assert.deepEqual(offerIdentity(record,url,platformKey,59001,at),{});
 assert.deepEqual(offerIdentity(record,url,platformKey,59000,stock),{});
});
for(const change of [{gtin:'4006381333932'},{barcode:'036000291452'},{variant:''},{condition:null},{qty:0},{price_min:59000},{currency:'USD'},{unit:null}])test(JSON.stringify(change),()=>{
 assert.deepEqual(readIdentity({...row,...change},urls.tiki,59000,at),{});
});
for(const change of [{in_stock:false},{stock_left:0},{stock_read_at:'2027-01-01T12:01:00Z'},{stock_read_at:'2027-01-01T13:01:00Z'},{stock_read_at:null},{out_of_stock:true}])test(JSON.stringify(change),()=>{
 assert.equal(readIdentity({...row,...change},urls.tiki,59000,at).identityEvidence.inStock,undefined);
});
