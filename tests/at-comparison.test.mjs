import {pairs} from '../lib/radar-mau.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {scanDomain} from '../scripts/at-full-scan.mjs';
import {buildQueue,compareQueue,targets,tracker,capture,readQueue,QUEUE} from '../scripts/at-comparison.mjs';
import {inventory,project} from '../scripts/radar-ke.mjs';

const now=Date.now(),iso=new Date(now).toISOString();
const name='Logitech MX12345 phiên bản màu đen 128GB';
const ids=['Shopee:322_1234567','Tiki:62_1234568'];
const review=[{onePerPlatform:true,sameVariantHint:true,ids}];
const urls=['https://shopee.vn/product/12345/1234567','https://tiki.vn/example-p182731.html?spid=1234568'];
const rows=ids.map((key,i)=>[key,urls[i],i?90000:83000,now-4000]);
const queue=buildQueue(review,rows,now);
const shelf=rows.map(([key,sourceUrl,priceVnd])=>({
 id:key,platform:key.split(':')[0],name,priceVnd,sourceUrl,currency:'VND',gtin:'4006381333931',
 radarTiki:'182731:1234568:90000:4',variant:'black 128GB',unit:'piece',qty:1,condition:'new',inStock:true,stock_left:4,stock_source:sourceUrl,
 stock_read_at:iso,verifiedAt:iso,sourceUpdatedAt:iso,verifiedBasis:'trang-san'
}));
test('existing shelf consumer ranks only separately verified offers for the exact SKU',()=>{
 const [g]=compareQueue(queue,shelf,now);
 assert.equal(g.winner.platform,'Shopee');
 assert.equal(g.winner.priceVnd,83000);
 assert.equal(g.shippingIncluded,false);
 assert.equal(inventory(shelf,now,queue).atVerifiedGroups,1);
 assert.equal(compareQueue(queue,shelf,now+900001).length,0);
 for(const change of [{id:'Shopee:322_9876543'},{status:'sold_out'},{stock_left:null},{stock_left:0},{stock_left:true},{stock_source:urls[1]},{stock_read_at:null},{inStock:false},{verifiedBasis:'nguon-doi-tac'},
   {sourceUpdatedAt:new Date(now-900001).toISOString()},{verifiedAt:new Date(now+1).toISOString()},{verifiedPriceVnd:10},{priceVnd:81000},
   {variant:'black 256GB'},{gtin:null},{gtin:'4006381333932'},{gtin:'9780306406157'},{condition:'used'},{qty:2},{unit:'pack'},
   {expires_at:iso},{currency:'USD'},{hidden:true},{coupon:{}},{priceBasis:'listing'}]){
   assert.deepEqual(compareQueue(queue,[{...shelf[0],...change},shelf[1]],now),[],JSON.stringify(change));
 }
 assert.deepEqual(compareQueue(queue,[...shelf,shelf[1]],now),[]);
 assert.deepEqual(compareQueue(queue,[shelf[0],{...shelf[1],radarTiki:null}],now),[]);
});
test('two discovery runs collect below 30% without exposing affiliate data or adding deep deals',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'compare-'));
 const scan=async(wanted)=>{
  for(const [i,domain] of ['shopee.vn','tiki.vn'].entries()){
   const data=[{product_id:ids[i].split(':')[1],name,url:urls[i]+(i?'':'?utm_source=trackingSecret'),
    price:i?100000:83000,discount:i?90000:17,aff_link:'trackingSecret'}];
   const result=await scanDomain({domain,compareTargets:wanted,token:'local',pauseMs:0,toPage:1,fetchImpl:async()=>Response.json({data,total:1})});
   assert.equal(result.deep30,0);
   assert.equal(result.items.length,0);
   assert.doesNotMatch(JSON.stringify(result),/trackingSecret/);
   writeFileSync(join(dir,domain+'-b0.json'),JSON.stringify(result));
  }
  const cli=fileURLToPath(new URL('../scripts/at-discovery.mjs',import.meta.url));
  const log=execFileSync(process.execPath,[cli,dir,'--prepare-comparison'],{encoding:'utf8'});
  assert.doesNotMatch(log,/83000|90000|https:|trackingSecret/);
  return readQueue(join(dir,QUEUE));
 };
 const initial=await scan(new Set());
 assert.equal(initial.rows.length,0);
 assert.ok(ids.every(id=>targets(initial).has(id)));
 const next=await scan(targets(initial));
 assert.equal(next.rows.length,2);
 for(const [key,url,price] of next.rows)assert.deepEqual([key,url,price],rows.find(x=>x[0]===key).slice(0,3));
 for(const f of ['shopee.vn-b0.json','tiki.vn-b0.json',QUEUE])unlinkSync(join(dir,f));
 rmdirSync(dir);
});
test('unsafe or ambiguous observations never become queue prices',()=>{
 const wanted=targets(queue),row={price:83000,url:urls[0],discount:20};
 const check=v=>capture(wanted,'shopee.vn','322_1234567',{...row,...v},now);
 assert.equal(check({})[2],83000);
 for(const v of [{url:'https://shopee.vn/'},{url:urls[0]+'9'},{url:urls[0]+'?sku=5'},{price_min:1234},{price:0},{out_of_stock:true},{currency:'USD'}])assert.equal(check(v),null);
 assert.equal(capture(wanted,'tiki.vn','62_1234568',{url:urls[1],price:100000,discount:10},now),null);
 const t=tracker(wanted);
 for(let i=0;i<2;i++)t.add('shopee.vn','322_1234567',row,now);
 assert.deepEqual(t.finish(),{});
 assert.equal(buildQueue(review,[...rows,rows[1]],now).rows.length,1);
 assert.equal(buildQueue(review,rows,now+900001).rows.length,0);
 assert.equal(buildQueue([{...review[0],onePerPlatform:false}],rows,now).rows.length,0);
});
test('limit target identities, observed price records per block and total queue size',()=>{
 const many=Array.from({length:1000},(_,i)=>({onePerPlatform:true,sameVariantHint:true,ids:['Shopee:322_'+(1234567+i),'Tiki:62_'+(1234568+i)]}));
 const q=buildQueue(many,[],now),wanted=targets(q),tr=tracker(wanted);
 assert.equal(wanted.size,256);
 for(let i=0;i<500;i++)tr.add('shopee.vn','322_'+(1234567+i),{price:87000,url:'https://shopee.vn/product/12345/'+(1234567+i)},now);
 assert.equal(tr.finish().comparisonV1.length,32);
 assert.ok(Buffer.byteLength(JSON.stringify(q))<262144);
});
test('five-market queue permits only the reviewed CellphoneS ID and product URL',()=>{
 const {c}=pairs[0],id=c.id.split(':').at(-1),key='CellphoneS:'+id;
 const keys=[key,...ids,'TikTok:1730486311356434852','Lazada:476_4392340044'];
 const five=buildQueue([{ids:keys,onePerPlatform:true,sameVariantHint:true}],[],now);
 assert.ok(five.groups.some(g=>g.length===5));
 const wanted=targets(five);
 const get=(url,pid=id)=>capture(wanted,'cellphones.com.vn',pid,{url,price:120000,discount:108000},now);
 assert.deepEqual(get(c.url),[key,c.url,108000,now]);
 assert.equal(get(pairs[1].c.url),null);
 assert.equal(get(c.url+'?utm_source=track'),null);
 wanted.add('CellphoneS:3049_987654');
 assert.equal(get(c.url,'3049_987654'),null);
 const q={...five,rows:[get(c.url),rows[0]]};
 const cps={...shelf[0],id:c.id,platform:'CellphoneS',name:c.title,sku:c.sku,sourceUrl:c.url,stock_source:c.url,priceVnd:108000};
 // A shelf row that points at another seller SKU must be held even if the GTIN agrees.
 assert.equal(compareQueue(q,[shelf[0],{...cps,sku:'wrong'}],now).length,0);
});
test('offline five-seller fixture uses separate trusted shelf rows and never mutates the sealed pack',async()=>{
 const {gzipSync}=await import('node:zlib');
 const {c,t}=pairs[0];
 const fixtures=[
  ['CellphoneS',c.id,c.url],
  ['Tiki','tiki:tiki.vn:62_'+t.spid,t.url],
  ['TikTok','tiktokshop:tiktok.com:1730486311356434852','https://shop.tiktok.com/view/product/1730486311356434852'],
  ['Shopee','shopee:shopee:322_1234567',urls[0]],
  ['Lazada','lazada:lazada.vn:476_4392340044','https://www.lazada.vn/products/example-i1193680234-s4392340044.html']
 ];
 const proof=fixtures.map(([platform,id,sourceUrl],i)=>({
  ...shelf[0],platform,id,sourceUrl,stock_source:sourceUrl,priceVnd:100000+i*1000,
  name:c.title,variant:pairs[0].variant,sku:i===0?c.sku:null,goPath:null,cross_compare:null,
  radarTiki:i===1?[t.id,t.spid,101000,4].join(':'):null
 }));
 const candidates=proof.map(d=>[d.platform+':'+d.id.split(':').at(-1),d.sourceUrl,d.priceVnd,now-1]);
 const q={at:now,groups:[candidates.map(x=>x[0])],rows:candidates};
 const [rank]=compareQueue(q,proof,now);
 assert.equal(rank.comparedCount,5);
 const k=Object.keys(proof[0]);
 const raw=(now-10)+'|'+gzipSync(JSON.stringify({liveDealsCot:{n:proof.length,k,c:k.map(key=>proof.map(item=>item[key]))}})).toString('base64');
 const before=project(raw,{at:now,items:[]},now,new Map());
 const after=project(raw,{at:now,items:[]},now,new Map(),q);
 assert.equal(after.inventoryStats.atVerifiedGroups,1);
 delete after.inventoryStats.atVerifiedGroups;
 assert.deepEqual(before,after);
 assert.equal(after.changed,0);
 assert.equal(after.next,undefined);
});
