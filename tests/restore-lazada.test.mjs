import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {restoreLazada} from '../lib/restore-lazada.mjs';
const now=Date.parse('2027-01-01T17:00:00Z'),iso=(n=0)=>new Date(now+n).toISOString();
const report={generatedAt:iso(-200),runId:'17',boIds:{}};
function source(id){
 const sourceUrl='https://www.lazada.vn/products/pdp-i'+id+'.html';
 const affiliateUrl='https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507?url='+encodeURIComponent(sourceUrl);
 const goPath='/go/snapshot-'+createHash('sha256').update(affiliateUrl).digest('hex').slice(0,24);
 const route={aff_link:affiliateUrl,destination_url:sourceUrl},x={platform:'Lazada',id:'lazada:'+id,goPath,sourceUrl,affiliateUrl,route,name:'Tai nghe '+id,
  image:'https://example.org/a.jpg',priceVnd:56000,sourceUpdatedAt:iso(-60000),observedAt:iso(-500),
  discountEvidence:{basis:'SAME_LISTING_SAME_OBSERVATION',salePrice:56000,sourceUrl,observedAt:iso(-500)}};
 return {x,a:{goPath,id:x.id,platform:x.platform,route:{...route}},expires:iso(86400000)};
}
const fixture=()=>({snapshot:{shelves:[{id:'deals',items:[{id:'lazada:1',platform:'lazada',title:'Tai nghe 1'}]}]},routes:[]});
async function run(p,rows,r=report,max=90000,want=5){
 return restoreLazada(p,want,async(sql,args)=>{
  assert.match(sql,/^SELECT .*INNER JOIN resolver_links .*LIMIT 160$/);
  assert.equal(args.length,2);
  return {results:rows.map(({x,a,expires})=>({payload:JSON.stringify(x),alias:JSON.stringify(a),valid_to:expires}))};
 },r,{now,runId:'17',max});
}
const batch=()=>[2,3,4,5].map(source);
test('fill exactly four verified paths and preserve original observation times',async()=>{
 const p=fixture();assert.equal(await run(p,[...batch(),source(6)]),4); const items=p.snapshot.shelves[0].items;
 assert.equal(items.length,5);assert.equal(items[1].observedAt,iso(-500));assert.equal(items[1].source.checkedAt,iso(-60000));
 assert.equal(await run(p,batch()),0);assert.doesNotMatch(JSON.stringify(items),/go.isclix|affiliateUrl|best_coupon|inStock/);
});
for (const [key,mutate] of Object.entries({
 old:r=>r.x.sourceUpdatedAt=iso(-86400000),future:r=>r.x.observedAt=iso(100),hidden:r=>r.x.hiddenReason='sold',
 unavailable:r=>r.x.inStock=false,stock:r=>r.x.stock_left=0,expired:r=>r.x.expiresAt=iso(),aliasExpired:r=>r.expires=iso(),
 mismatch:r=>r.x.priceVnd++,badRoute:r=>r.a.route.destination_url='https://www.lazada.vn/',collision:r=>r.x.name='Tai nghe 1',
 badHash:r=>r.x.goPath+='1',missingProof:r=>delete r.x.discountEvidence,fixture:r=>r.x.fixtureOnly=true,untrusted:r=>r.a.fixtureOnly=true,expiredSnake:r=>r.x.expires_at=iso(),sold:r=>r.x.out_of_stock=true,currency:r=>r.x.currency='USD',wrongAlias:r=>r.a.id='lazada:234',
 wrongVariant:r=>r.x.id='lazada:987',wrongChannel:r=>r.x.platform='Shopee',noPicture:r=>delete r.x.image,
 root:r=>r.x.sourceUrl='https://www.lazada.vn/',unknownTime:r=>delete r.x.sourceUpdatedAt
}))test(key,async()=>{
 const p=fixture(),rows=batch();mutate(rows[0]);assert.equal(await run(p,rows),0);assert.deepEqual(p,fixture());
});
test('blocklist, run ownership, route conflicts and byte ceiling are enforced before append',async()=>{
 const p=fixture();
 for(const r of [{...report,boIds:{'lazada:2':'unavailable'}},{...report,runId:'99'},{...report,generatedAt:iso(-10800001)}])assert.equal(await run(p,batch(),r),0);
 assert.equal(await run(p,batch(),report,1250),0);
 p.routes.push({goPath:source(2).x.goPath,aff_link:'https://example.com'});assert.equal(await run(p,batch()),0);
 assert.equal(p.snapshot.shelves[0].items.length,1);
});
