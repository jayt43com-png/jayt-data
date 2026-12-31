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

import {DatabaseSync} from 'node:sqlite';
import {attachToShelf} from '../scripts/radar-ke.mjs';
import {REPORT} from '../lib/radar-doi-chieu.mjs';
function dbFixture(onWrite){
 const store=new DatabaseSync(':memory:');
 store.exec(`CREATE TABLE health_state(monitor TEXT PRIMARY KEY,details TEXT,checked_at TEXT);
 CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY,payload TEXT,observed_at TEXT);
 CREATE TABLE jayt_kv(key TEXT PRIMARY KEY,payload TEXT,source TEXT,updated_at TEXT);`);
 const asOf=new Date(now-3600000).toISOString(),currentAt=new Date(now).toISOString();
 store.prepare('INSERT INTO health_state VALUES(?,?,?)').run(REPORT,JSON.stringify(report),currentAt);
 store.prepare('INSERT INTO live_deals_multi VALUES(?,?,?)').run(d.id,JSON.stringify(live.get(d.id)),currentAt);
 const group=['ke-deals','commerce'].flatMap(name=>['dl3ck','dl3k'].map(s=>'dung-san:'+name+':'+s));
 const commerce=(now-3600000)+'|'+gzipSync(JSON.stringify({asOf,liveDeals:[d]})).toString('base64');
 for(const key of group){
  store.prepare('INSERT INTO jayt_kv VALUES(?,?,?,?)').run(key,key.includes(':commerce:')?commerce:pack(),'worker/dung-san-group',asOf);
 }
 for(const name of ['snapshot','lite','lite-chu'])for(const suffix of ['dl3ck','dl3k']){
  const extra=(now-3600000)+'|'+gzipSync(JSON.stringify({asOf,shelves:[{items:[]}]})).toString('base64');
  store.prepare('INSERT INTO jayt_kv VALUES(?,?,?,?)').run('dung-san:'+name+':'+suffix,extra,'legacy',asOf);
 }
 let writes=0;
 const db={prepare:sql=>({bind:(...args)=>({all:()=>{
  const stmt=store.prepare(sql);
  if(/^SELECT/.test(sql))return {results:stmt.all(...args)};
  if(onWrite)onWrite(store);
  writes++;
  return {meta:stmt.run(...args)};
 }})})};
 const loaded=()=>store.prepare("SELECT * FROM jayt_kv WHERE source='worker/dung-san-group'").all();
 return {loaded,store,run:(write=true)=>attachToShelf(db,now,write),asOf,group,writes:()=>writes};
}
test('one atomic correction, same generation, original observation age preserved',async()=>{
 const x=dbFixture();
 const result=await x.run();
 assert.equal(result.length,10);
 assert.equal(x.writes(),1);
 assert.equal(result.filter(s=>s.saved===1).length,4);
 for(const row of x.loaded()){
  assert.equal(row.updated_at,x.asOf);
  const {stamp,rows}=unpack(row.payload);
  assert.equal(stamp,now-3600000+1);
  assert.equal(rows[0].cross_compare.rows[0].price_vnd,r.t);
 }
 await x.run();assert.equal(x.writes(),1);
});
for(const [reason,change] of Object.entries({
 'stale report':x=>x.store.exec("UPDATE health_state SET checked_at='different'"),
 'one pack has a different age':x=>x.store.prepare('UPDATE jayt_kv SET payload=? WHERE key=?').run((now-90000)+pack().slice(13),x.group[0]),
 'old writer':x=>x.store.prepare("UPDATE jayt_kv SET source='legacy' WHERE key=?").run(x.group[1]),
 'missing pack':x=>x.store.prepare('DELETE FROM jayt_kv WHERE key=?').run(x.group[1]),
 'one price changed':x=>x.store.prepare('UPDATE jayt_kv SET payload=? WHERE key=?').run(pack({...d,priceVnd:2}),x.group[1]),
 'corrupt pack':x=>x.store.prepare("UPDATE jayt_kv SET payload='bad' WHERE key=?").run(x.group[0]),
 'statement abort':x=>x.store.exec("CREATE TRIGGER race BEFORE UPDATE ON jayt_kv WHEN OLD.key='dung-san:commerce:dl3k' BEGIN SELECT RAISE(ABORT, 'race'); END")
}))test('no partial corrections on '+reason,async()=>{
 const x=dbFixture();change(x);
 const before=x.loaded();
 if(reason==='statement abort')await assert.rejects(x.run(),/race/);
 else assert.ok((await x.run()).some(s=>s.error));
 assert.deepEqual(x.loaded(),before);
});
test('project-only mode performs no writes',async()=>{
 const x=dbFixture(),old=x.loaded();
 await x.run(false);
 assert.equal(x.writes(),0);assert.deepEqual(x.loaded(),old);
});

test('an intervening update with unchanged updated_at cannot be lost',async()=>{
 const x=dbFixture(db=>db.prepare('UPDATE jayt_kv SET payload=? WHERE key=?').run(pack({...d,priceVnd:83000}),x.group[1]));
 const result=await x.run();
 assert.equal(x.writes(),1);
 assert.equal(result.filter(s=>s.error==='conflict').length,4);
 for(const row of x.loaded()){
  const {rows,stamp}=unpack(row.payload);
  assert.equal(stamp,now-3600000);
  assert.equal(rows[0].priceVnd,row.key===x.group[1]?83000:d.priceVnd);
  assert.equal(rows[0].cross_compare,null);
 }
});
