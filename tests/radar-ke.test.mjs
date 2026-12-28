import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {project,unpack,inventory} from '../scripts/radar-ke.mjs';
import {pairs} from '../lib/radar-mau.mjs';
import {labelFor} from '../lib/radar-doi-chieu.mjs';
const now=Date.parse('2026-12-28T04:15:00Z'),p=pairs[0],r={model:p.model,at:now-10000,until:now+890000,c:80000,t:77000};
const d={id:p.c.id,name:p.c.title,platform:'CellphoneS',sourceUrl:p.c.url,goPath:p.c.go,priceVnd:r.c,cross_compare:null};
const pack=(item=d)=> (now-3600000)+'|'+gzipSync(JSON.stringify({asOf:'unchanged',liveDealsCot:{n:1,k:Object.keys(item),c:Object.values(item).map(x=>[x])}})).toString('base64');
const report={at:now,items:[r]},live=new Map([[d.id,{...d,cross_compare:labelFor(p,r)}]]);
test('only comparison changes, original shelf and product times survive',()=>{
 const old=pack(),out=project(old,report,now,live);
 assert.equal(out.changed,1);
 const next=unpack(out.next);assert.equal(next.stamp,unpack(old).stamp+1);assert.equal(next.data.asOf,'unchanged');
 assert.deepEqual(next.rows[0],live.get(d.id));assert.equal(project(out.next,report,now,live).changed,0);
});
test('no mismatch, stale, hidden or missing evidence',()=>{
 for(const patch of [{id:'other'},{priceVnd:76000},{goPath:'/'},{sourceUrl:'invalid'},{inStock:false},{stock_left:0},{con_hang:false},{het_hang:true},{expiresAt:new Date(now).toISOString()}])assert.equal(project(pack({...d,...patch}),report,now,live).changed,0);
 assert.equal(project(pack(),report,now+900000,live).changed,0);
 assert.equal(project(pack(),report,now,new Map()).changed,0);
 assert.throws(()=>unpack('bad'));
});
test('all five sources scanned once, common title alone never ranks',()=>{
 const urls=['https://shopee.vn/product/12345/678910','https://www.lazada.vn/products/item-i123456.html',p.c.url,p.t.url,'https://www.tiktok.com/view/product/123456789'];
 const rows=['Shopee','Lazada','CellphoneS','Tiki','TikTok'].map((platform,i)=>({...d,platform,sourceUrl:urls[i]}));
 const x=inventory([...rows,...rows],now);assert.equal(x.scanned,5);assert.equal(x.rankable,0);assert.ok(x.candidateKeys>0);
});

test('native snapshot and commerce receive the exact offer with expiry',()=>{
 for(const data of [{shelves:[{items:[{...d,platform:'cellphones',cross_compare:{kind:'cung-loai',rows:[]}}]}]},{liveDeals:[d]}]){
  const raw=(now-5000)+'|'+gzipSync(JSON.stringify(data)).toString('base64');
  const next=project(raw,report,now,live);
  assert.equal(next.changed,1);assert.deepEqual(unpack(next.next).rows[0].cross_compare,labelFor(p,r));
 }
});

test('duplicate copies on the page must agree, expired proof cannot transfer',()=>{
 const raw=(now-5000)+'|'+gzipSync(JSON.stringify({liveDeals:[d,d]})).toString('base64');
 assert.equal(project(raw,report,now,live).changed,2);
 const proof={...live.get(d.id),expires_at:'2020-01-01'};
 assert.equal(project(raw,report,now,new Map([[d.id,proof]])).changed,0);
});

test('strip obsolete seller when next scan has no current stock, preserve unrelated offers',()=>{
 const stale=pack({...d,cross_compare:labelFor(p,r)});
 const q=project(stale,{at:now,items:[],held:{B100:'stock'}},now,live);
 assert.equal(unpack(q.next).rows[0].cross_compare,null);
 const other=pack({...d,cross_compare:{kind:'cung-loai',rows:[]}});
 assert.equal(project(other,{at:now,items:[]},now,live).changed,0);
});
