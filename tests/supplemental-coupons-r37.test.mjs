import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exactShopeeVoucher,publicationGate,addVerifiedVoucherBatch as add} from '../scripts/cloud-feed-jobs.mjs';
const now = Date.parse('2026-12-31T11:59:00Z');
import {couponRows,publisherId} from './fixtures/local-delta-sync.mjs';
import {BASELINE_ROWS} from '../scripts/coupon-job.mjs';
import {shopeeDiscovery,couponSnapshot} from '../scripts/coupon-snapshot-job.mjs';
const src = id => 'https://shopee.vn/search?promotionId='+(112233+id)+'&signature='+'a'.repeat(64)+'&voucherCode=TEST'+id+'&ref=fixture';
const aff = id => 'https://go.isclix.com/deep_link/'+publisherId+'/4751584435713464237?url='+encodeURIComponent(src(id));
const http={async get(url){
 const parsed=new URL(url);
 if(parsed.hostname==='go.isclix.com'){
  const target=new URL(parsed.searchParams.get('url'));
  target.searchParams.set('af_siteid',publisherId);
  return {status:302,headers:{location:target.href}};
 }
 return {status:200,page_check:'URL_REACHED'};
}};
function batch() {
 return {merged:{feeds:{coupons:{records:[]}},links:[]},capture:{},normalized:{held:[],sourceErrors:[],records:Array.from({length:21},(_,id)=>({
 id,platform:'shopee',observed_at:new Date(now-500).toISOString(),expires_at:new Date(now+7200000).toISOString(),
 code:'TEST'+id,product_url:src(id),aff_link:aff(id)
 }))}};
}
const pass=feed=>publicationGate({...feed,total_rows:feed.records.length,guard:{status:'AVAILABLE'}},{now,http});
const run=(b,verify=pass)=>add(b.merged,b.capture,b.normalized,{now},verify);
test('add once and retain evidence and observation',async()=>{
 const b=batch();assert.equal(await run(b),21); assert.equal(await run(b),0);assert.equal(b.merged.links.length,21);
 assert.deepEqual(b.merged.feeds.coupons.records,b.normalized.records);
});
for (const [why,change] of Object.entries({
 partial:b=>b.capture.acquisition={partial:true},fixture:b=>b.normalized.fixtureOnly=true,
 wrongSource:b=>b.normalized.sourceErrors.push({reason:'failed'}),expired:b=>b.normalized.records.forEach(r=>r.expires_at=new Date(now).toISOString()),
 future:b=>b.normalized.records.forEach(r=>r.observed_at=new Date(now+1).toISOString()),
 root:b=>b.normalized.records.forEach(r=>r.product_url='https://shopee.vn/?utm_source=abc'),
 duplicate:b=>b.normalized.records[1].id=0,small:b=>b.normalized.records.length=19,
 collision:async b=>b.merged.links.push(...(await pass(b.normalized)).snapshotLinks.slice(0,2))
}))test(why,async()=>{const b=batch();await change(b);const old=structuredClone(b.merged);assert.equal(await run(b),0);assert.deepEqual(b.merged,old)});
test('reject mismatched proof and private proof',async()=>{
 for(const change of [p=>p.scope='PRIVATE_PRICE_OBSERVATIONS',p=>p.snapshotLinks.forEach(l=>l.destination_url+='3'),p=>p.snapshotLinks.forEach(l=>l.redirect_report.results=[])]){
 const b=batch();assert.equal(await run(b,async f=>{const p=await pass(f);change(p);return p}),0);assert.equal(b.merged.links.length,0);}
});
test('real gate refuses failed requests',async()=>{const b=batch();await assert.rejects(add(b.merged,b.capture,b.normalized,{now,http:async()=>({status:403}),wait:async()=>{}}));assert.equal(b.merged.links.length,0)});
test('reject a generic product, home, mismatched voucher and repeated query params',()=>{
 const good=src(1);assert.ok(exactShopeeVoucher(good,'TEST1'));
 for(const bad of ['https://shopee.vn/','https://shopee.vn/product/1/2',good.replace('TEST1','TEST2'),good+'&voucherCode=TEST1',good+'&redirect=https://example.com/',good.replace('signature=','wrong='),good.replace('shopee.vn','shopee.vn.invalid')]) assert.equal(exactShopeeVoucher(bad,'TEST1'),false);
});
test('private full scan keeps ordinary coupons without replacing the freeship-only inbox',()=>{
 const rows=couponRows(BASELINE_ROWS);const feed={provider_count:rows.length,unique_rows:rows.length,stop:'SHORT_PAGE',pages:[{rows,evidence:{observed_at:new Date(now).toISOString()}}]};
 rows[0].name='Freeship';
 assert.equal(couponSnapshot(feed).data.length,1);
 assert.equal(shopeeDiscovery(feed).data.length,BASELINE_ROWS);
 assert.equal(couponSnapshot(feed).data.length,1);
 assert.equal(shopeeDiscovery({...feed,unique_rows:BASELINE_ROWS-1}),null);
 assert.throws(()=>shopeeDiscovery({...feed,stop:'MAX_PAGES_REACHED'}),/COUPON_FETCH_INCOMPLETE/);
 rows[1].campaign_id='9999';assert.equal(shopeeDiscovery(feed),null);
});
test('wrong destination, stale redirect and forged PASS are rejected',async()=>{
 for(const alter of [l=>l.redirect_report.results[0].final_url=src(77),l=>l.redirect_report.checked_at='2025-01-01T00:00:00.000Z',l=>l.redirect_report.results=[{status:'PASS'}]]){
 const b=batch();assert.equal(await run(b,async f=>{const p=await pass(f);p.snapshotLinks.forEach(alter);return p}),0);assert.equal(b.merged.links.length,0);}
});import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
test('complete independent raw scan -> parsed codes -> bounded redirect proofs -> registered direct routes',async()=>{
 const rows=couponRows(BASELINE_ROWS).map((row,id)=>({...row,link:src(id),aff_link:aff(id)}));
 const at='2026-11-07T02:00:00.000Z', observed=Date.parse(at);
 const capture=shopeeDiscovery({provider_count:rows.length,unique_rows:rows.length,stop:'SHORT_PAGE',pages:[{rows,evidence:{observed_at:at}}]});
 const normalized=collectMultiCoupons({snapshots:[capture]},{now:observed});
 const b=batch();
 assert.equal(await add(b.merged,capture,normalized,{now:observed,http}),50);
 assert.equal(b.merged.links.length,50);
 assert.equal(b.merged.feeds.coupons.records.every(r=>r.observed_at===at&&b.merged.links.some(l=>l.destination_url===r.source_url&&l.aff_link===r.affiliate_url)),true);
});
