import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {pairs} from '../lib/radar-mau.mjs';
import {compare,current,scan} from '../lib/radar-doi-chieu.mjs';
import {publish,tikiAlias,refreshRadar} from '../lib/radar-cong-bo.mjs';
import {wrapApprovedAccessTradeDeeplink as wrap} from '../scripts/cross-market-lookup-job.mjs';

const now=Date.parse('2026-12-27T09:00:00Z'),p=pairs[0];
function fixture(p,change=()=>{}){
 const make=(x,seller,price)=>({'@type':'Product',sku:x.sellerSku||x.sku,name:x.title,brand:{name:p.brand},itemCondition:'https://schema.org/NewCondition',
  offers:{'@type':'Offer',price,priceCurrency:'VND',seller:{name:seller},availability:'https://schema.org/InStock',url:x.url.split('?')[0]}});
 const c=make(p.c,'CELLPHONES',80000),t=make(p.t,p.t.seller,77000),api={id:p.t.id,name:t.name,sku:p.t.sku,price:77000,brand:t.brand,inventory_status:'available',stock_item:{qty:3},
  current_seller:{name:p.t.seller,id:p.t.sid,product_id:p.t.spid,sku:p.t.sellerSku,price:77000},...(p.t.option?{configurable_options:[{values:[{label:p.t.option}]}]}:{specifications:[{attributes:[{code:'item_model_number',value:p.model}]}]})};
 change(c,t,api);
 const html=x=>({body:'<script type="application/ld+json">'+JSON.stringify(x)+'</script>',at:now});
 return {c:html(c),t:html({'@graph':[t]}),api:{at:now,body:JSON.stringify(api)}};
}
for(const x of pairs)test(x.model+' links and exact identity',()=>{
 const v=compare(x,fixture(x),now);
 assert.ok(current(v,now+899999));assert.ok(!current(v,now+900000));
 const link=wrap(x.t.url,'tiki');assert.equal(tikiAlias(x).route.aff_link,link);
 assert.equal(x.t.go,'/go/snapshot-'+createHash('sha256').update(link).digest('hex').slice(0,24));
});
for(const [k,fn] of Object.entries({
 combo:c=>c.name+=' + combo',code:c=>c.sku+='x',used:c=>c.itemCondition='https://schema.org/UsedCondition',
 range:c=>c.offers.lowPrice=100,preorder:c=>c.offers.availability='https://schema.org/PreOrder',
 stock:(c,t,a)=>a.stock_item.qty=0,unknown:(c,t,a)=>delete a.stock_item,price:(c,t)=>t.offers.price=79999,
 option:(c,t,a)=>a.configurable_options=[{}],model:(c,t,a)=>a.specifications[0].attributes[0].value='B100X',
 sku:(c,t,a)=>a.current_seller.sku='123',seller:(c,t,a)=>a.current_seller.product_id='88',
 currency:c=>c.offers.priceCurrency='USD',expires:(c,t)=>t.offers.priceValidUntil='2026-12-26',
 priceString:c=>c.offers.price='80k',wrongURL:c=>c.offers.url+='?ref=other',
}))test('reject '+k,()=>assert.throws(()=>compare(p,fixture(p,fn),now)));
test('reject stale and asynchronous evidence',()=>{
 for(const dt of [-900001,1,-120001]){const f=fixture(p);f.api.at+=dt;assert.throws(()=>compare(p,f,now))}
});
test('HTTP errors, bad clocks and stale cache fail closed',async()=>{
 for(const status of [403,429,500,200])await assert.rejects(scan(p,async()=>new Response('blocked',{status,headers:{age:'1000'}}),()=>now));
});
function dbFor(p){
 const sql=new DatabaseSync(':memory:');
 sql.exec('CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY, platform TEXT, observed_at TEXT, payload TEXT); CREATE TABLE resolver_links(id TEXT PRIMARY KEY,expires_at TEXT,payload TEXT); CREATE TABLE health_state(monitor TEXT PRIMARY KEY,lease_token TEXT,lease_until INTEGER,details TEXT,checked_at TEXT);');
 const d={id:p.c.id,platform:'CellphoneS',name:p.c.title,goPath:p.c.go,priceVnd:80000,sourceUrl:p.c.url,route:{destination_url:p.c.url,aff_link:wrap(p.c.url,'cellphones')}};
 sql.prepare('INSERT INTO live_deals_multi VALUES(?,?,?,?)').run(d.id,d.platform,new Date(now-3000).toISOString(),JSON.stringify(d));
 sql.prepare('INSERT INTO resolver_links VALUES(?,?,?)').run('go:'+p.c.go,new Date(now+86400000).toISOString(),JSON.stringify(d));
 const db={prepare:s=>({bind:(...b)=>({all:()=>({results:sql.prepare(s).all(...b)}),run:()=>({meta:sql.prepare(s).run(...b)})})}),batch:stmts=>stmts.map(q=>q.run())};
 return {db,sql};
}
test('real SQL checks both routes, preserves original price and observation',async()=>{
 const {db,sql}=dbFor(p),v=compare(p,fixture(p),now);
 const q=await publish(db,[v],{},now);assert.equal(q.attached,1);
 const row=sql.prepare('SELECT * FROM live_deals_multi').get(),d=JSON.parse(row.payload);
 assert.equal(d.priceVnd,80000);assert.equal(Date.parse(row.observed_at),now-3000);
 assert.equal(Date.parse(d.cross_compare.rows[0].expires_at),now+900000);
 assert.equal(d.cross_compare.rows[0].price_vnd,77000);
 assert.equal((await publish(db,[v],{},now)).attached,0);
 sql.close();
});
test('never overwrite unrelated paths',async()=>{
 const {db,sql}=dbFor(p),v=compare(p,fixture(p),now);
 sql.prepare('INSERT INTO resolver_links VALUES(?,?,?)').run('go:'+p.t.go,new Date(now+86400000).toISOString(),'{}');
 const q=await publish(db,[v],{},now);assert.equal(q.attached,0);assert.equal(q.held[p.model],'route');sql.close();
});
test('no ranking on hidden listings or different feed price',async()=>{
 const {db,sql}=dbFor(p),v=compare(p,fixture(p),now);
 assert.equal((await publish(db,[{...v,c:123456}],{},now)).attached,0);
 sql.exec("UPDATE live_deals_multi SET payload=json_set(payload,'$.hiddenReason','x')");
 assert.equal((await publish(db,[v],{},now)).items.length,0);sql.close();
});
test('honor cooldown and stop at rate limit',async()=>{
 const {db,sql}=dbFor(p);let calls=0;
 const read=async()=>{calls++;throw Error('http-429')};
 await refreshRadar(db,{Tiki:now+2},()=>now,read);assert.equal(calls,0);
 await refreshRadar(db,{},()=>now,read);assert.equal(calls,1);sql.close();
});

test('HTTP Date never extends a quote or follows a redirect',async()=>{
 const f=fixture(p);
 const remote=(dt,status=200)=>async(url,options)=>{
  assert.equal(options.redirect,'manual');
  return new Response((url===p.c.url?f.c:url===p.t.url?f.t:f.api).body,{status,headers:{date:new Date(now+dt).toUTCString()}});
 };
 assert.equal((await scan(p,remote(4000),()=>now)).at,now);
 await assert.rejects(scan(p,remote(30000),()=>now),/clock/);
 await assert.rejects(scan(p,remote(0,302),()=>now),/http-302/);
});
test('restore missing alias only from a verified target on an active listing',async()=>{
 const {db,sql}=dbFor(p);sql.exec('DELETE FROM resolver_links');
 const out=await publish(db,[compare(p,fixture(p),now)],{},now);
 assert.equal(out.attached,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM resolver_links').get().n,2);
 sql.close();
});

test('seller API only for reviewed seller SKUs, reject used and changed prices',async()=>{
 const f=fixture(p);delete f.t;
 assert.equal(compare(p,f,now).t,77000);
 for(const patch of [{is_used:true},{price:76000},{condition:'used'},{sku:'x'}]){
  const copy=structuredClone(f);
  copy.api.body=JSON.stringify({...JSON.parse(copy.api.body),...patch});
  assert.throws(()=>compare(p,copy,now));
 }
});
