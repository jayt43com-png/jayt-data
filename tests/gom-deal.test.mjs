import {DatabaseSync} from 'node:sqlite';
import {rankCrossPlatformDeals} from '../lib/radar-gia-thuc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {partnerFacts,SITES, stepOf, toDeal, merge, run, parseFeed} from '../src/gom-deal.js';
const now = Date.UTC(2026, 11, 9, 3), iso = new Date(now).toISOString();
const tiki = (o = {}) => ({price: 200000, discount: 100000, name: 'Binh giu nhiet thep khong gi', url: 'https://tiki.vn/binh-p1.html?spid=2', image: 'https://salt.tikicdn.com/a.jpg', product_id: '62_2', update_time: '09-12-2026T06:00:00', ...o});
const shopee = (o = {}) => ({...tiki(), price: 100000, discount: 40, url: 'https://shopee.vn/product/1/22', image: 'https://cf.shopee.vn/file/x', product_id: '322_22', ...o});
test('loc dung muc giam, gia, anh, do moi', () => {
 assert.equal(toDeal(tiki(), SITES.tiki, now).discountRate, 50);
 for (const bad of [{discount: 150000}, {discount: 50000}, {image: 'https://x.com/a.jpg'}, {update_time: '15-09-2021T18:20:10'}, {url: 'https://evil.vn/p'}, {name: 'Vien thuoc giảm cân abc'}]) assert.equal(toDeal(tiki(bad), SITES.tiki, now), null);
});
test('Shopee: price la gia ban, khong tu suy gia goc', () => {
 const d = toDeal(shopee(), SITES.shopee, now);
 assert.equal(d.priceVnd, 100000); assert.equal(d.listingPriceVnd, null); assert.match(d.image, /down-vn\.img\.susercontent/); assert.ok(d.ids.includes('shopee:shopee:22'));
});
test('mon moi co link JayT khop /go', async () => {
 const m = await merge(toDeal(tiki(), SITES.tiki, now), null, iso);
 assert.match(m.goPath, /^\/go\/snapshot-[0-9a-f]{24}$/); assert.equal(new URL(m.route.aff_link).searchParams.get('url'), m.route.destination_url); assert.match(m.route.aff_link, /deep_link\/7056405346456083290\/4348614231480407268\?/);
});
test('gia doi thi bo ma ghep cu, gia giu thi giu', async () => {
 const d = toDeal(tiki(), SITES.tiki, now), old = {id: 'a', priceVnd: 100000, best_coupon: {x: 1}, goPath: '/go/a'};
 assert.ok((await merge(d, old, iso)).best_coupon);
 const c = await merge(d, {...old, priceVnd: 90000}, iso); assert.equal(c.best_coupon, undefined); assert.equal(c.priceVnd, 100000); assert.equal(c.goPath, '/go/a');
});
test('M3: gia may kiem da sua thi nguon cu khong ghi de (24 gio), gia nguon moi thi theo nguon', async () => {
 const d = toDeal(tiki(), SITES.tiki, now); // nguon 100000
 const old = {id: 'a', priceVnd: 95000, verifiedPriceVnd: 95000, priceFixedFrom: 100000, priceFixedAt: new Date(now - 3600e3).toISOString(), goPath: '/go/a'};
 assert.equal((await merge(d, old, iso)).priceVnd, 95000);
 assert.equal((await merge(d, {...old, priceFixedAt: new Date(now - 25 * 3600e3).toISOString()}, iso)).priceVnd, 100000);
 assert.equal((await merge(d, {...old, priceFixedFrom: 110000}, iso)).priceVnd, 100000);
});
test('buoc xoay du 3 san, trang hop le; JSON NaN doc duoc', () => {
 const s = Array.from({length: 18}, (_, i) => stepOf(i, now)); assert.equal(new Set(s.map(x => x.key + x.page)).size, 18); assert.ok(s.every(x => x.page >= 1));
 assert.equal(parseFeed('{"data":[{"desc": NaN,"name":"NaN"}]}').data[0].name, 'NaN');
});
test('Gom ba sàn chuyển đúng dữ liệu đối tác, không suy đoán thuộc tính hoặc kế thừa tồn cũ',async()=>{
 const facts={gtin:'0123456789012',qty:2,unit:'hop',condition:'new',variant:'xanh 500ml',inStock:true,
  shippingVnd:12000,shippingConfirmed:true,shippingDestination:'VN-DN',update_time:'09-12-2026T09:58:00'};
 for(const [key,row] of [
  ['tiki',tiki({...facts,url:'https://tiki.vn/binh-p777888.html?spid=88'})],
  ['shopee',shopee({...facts,url:'https://shopee.vn/product/123456/777888999',product_id:'322_777888999'})],
  ['cps',tiki({...facts,url:'https://cellphones.com.vn/binh.html',image:'https://cdn2.cellphones.com.vn/a.jpg'})]]){
  const item=await merge(toDeal(row,SITES[key],now),null,iso);
  const x=partnerFacts(item,row,now);
  assert.equal(x.gtin,facts.gtin);assert.equal(x.qty,2);assert.equal(x.inStock,true);
  assert.equal(x.shippingVnd,12000);assert.equal(x.sourceUpdatedAt,'2026-12-09T02:58:00.000Z');
  const bare=partnerFacts(x,{product_id:row.product_id,update_time:row.update_time,url:row.url},now);
  if(key==='shopee')assert.equal(partnerFacts(x,{update_time:row.update_time,url:row.url},now),null);
  for(const k of ['gtin','inStock','variant','shippingVnd','productCode'])assert.equal(bare[k],undefined);
  for(const patch of [{inStock:false},{stock:0},{shippingVnd:-1},{update_time:'09-12-2026T10:01:00'}])assert.equal(partnerFacts(item,{...row,...patch},now),null);
 }
});

test('Đầu vào đối tác qua gom-deal đến so sánh hai sàn, giữ giá tốt hơn sau phí giao',async t=>{
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec('CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY, platform TEXT,observed_at TEXT,payload TEXT,published_at TEXT);CREATE TABLE health_state(monitor TEXT PRIMARY KEY,lease_token TEXT,lease_until INTEGER,details TEXT,checked_at TEXT)');
 const db={prepare:q=>({bind:(...args)=>({
  first:async()=>sql.prepare(q).get(...args),
  all:async()=>({results:sql.prepare(q).all(...args)}),
  run:async()=>({meta:sql.prepare(q).run(...args)})
 })})};
 const facts={gtin:'0123456789012',qty:2,unit:'hop',condition:'new',variant:'xanh 500ml',inStock:true,
  shippingConfirmed:true,shippingDestination:'VN-DN',update_time:'09-12-2026T09:58:00'};
 const a=shopee({...facts,price:90000,shippingVnd:20000,url:'https://shopee.vn/product/123456/777888999',product_id:'322_777888999'});
 const b=tiki({...facts,shippingVnd:0,url:'https://tiki.vn/binh-p777888.html?spid=88'});
 const load=async data=>run({db,token:'test',now,fetchImpl:async()=>new Response(JSON.stringify({data}))});
 const read=()=>sql.prepare('SELECT payload FROM live_deals_multi').all().map(x=>JSON.parse(x.payload));
 const first=await load([a,{...a,product_id:'777888999'}]);assert.equal(first.rec.stored,1,first.rec.loi);
 const second=await load([b]);assert.equal(second.rec.stored,1,second.rec.loi);
 const g=rankCrossPlatformDeals(read(),now).comparedGroups[0];
 assert.equal(g.shippingIncluded,true);assert.equal(g.winner.platform,'Tiki');assert.equal(g.winner.totalVnd,100000);
 await load([]);
 const update=await load([{...a,price:70000,update_time:'09-12-2026T09:59:00'}]);
 assert.equal(update.rec.stored,1,update.rec.loi);assert.equal(read().length,2);
 assert.equal(rankCrossPlatformDeals(read(),now).comparedGroups[0].winner.platform,'Shopee');
 assert.equal(rankCrossPlatformDeals(read(),now+16*60000).comparedGroups.length,0);
});

test('KH28 nguồn mới loại bỏ dữ liệu cũ, giữ hạn, từ chối tồn hỏng và khóa sai',async()=>{
 const source=shopee({url:'https://shopee.vn/product/123456/777888999',product_id:'322_777888999',update_time:'09-12-2026T09:59:00',inStock:true,expiresAt:new Date(now+60000).toISOString()});
 const deal=await merge(toDeal(source,SITES.shopee,now),null,iso);
 const fields=['best_coupon','price_after_coupon','final_price_view','coupons_applicable','coupon_scope','cross_compare','discountEvidence','verifiedAt','verifiedPriceVnd','decision','price_original','coupon','giaTuBai','nguon_phu'];
 const old={...deal,...Object.fromEntries(fields.map(k=>[k,true])),status:'out_of_stock',stock_left:0,shippingConfirmed:false,name:'old'};
 const live=partnerFacts(old,source,now);
 for(const k of fields)assert.ok(!(k in live),k);
 assert.notEqual(live.name,'old');assert.equal(live.expiresAt,source.expiresAt);assert.equal(live.inStock,true);
 for(const patch of [{stock:-1},{stock_read_at:new Date(now-7*86400000).toISOString(),stock_left:5},
  {url:source.url+'?model_id=5'},{product_id:'405_777888999'},{product_id:'322_555666777'},{shop_id:'777888'}]){
  assert.equal(partnerFacts(old,{...source,...patch},now),null);
 }
 const {conflict}=await import('../lib/radar-nguon.mjs');
 assert.ok(conflict({...deal,priceFixedAt:iso},{...deal,priceVnd:85000}));
 assert.ok(conflict({...deal,sourceUpdatedAt:'invalid'},deal));
});
test('loi nguon: khong dung toi bang deal, ghi trang thai; du 150 thi khong them', async () => {
 const mk = vis => { const w = []; return {w, prepare: sql => ({bind: (...a) => ({first: async () => /COUNT/.test(sql) ? {n: vis} : {details: '{"i":1}'}, all: async () => ({results: []}), run: async () => { w.push(sql); }})})}; };
 let db = mk(0); const bad = await run({db, token: 'x', now, fetchImpl: async () => new Response('', {status: 429})}); assert.equal(bad.loiLienTiep, 1); assert.ok(db.w.every(s => /health_state/.test(s)));
 const ok = async () => new Response(JSON.stringify({data: [tiki()]}));
 db = mk(150); assert.equal((await run({db, token: 'x', now, fetchImpl: ok})).rec.them, 0);
 db = mk(10); assert.equal((await run({db, token: 'x', now, fetchImpl: ok})).rec.them, 1); assert.ok(db.w.some(s => /INSERT INTO live_deals_multi/.test(s)));
});

test('Shopee bỏ trống shop_id nhưng URL, mã hàng và SKU khớp. Không lấy giá sai cửa hàng',async()=>{
 const input=shopee({shop_id:'',sku:'777888999',product_id:'322_777888999',url:'https://shopee.vn/product/123456/777888999'});
 const d=await merge(toDeal(input,SITES.shopee,now),null,iso);
 const accepted=partnerFacts(d,input,now);
 assert.equal(accepted.shop_id,'123456');
 assert.equal(accepted.sourceUpdatedAt,d.sourceUpdatedAt);
 for(const bad of [{sku:'777888111'},{shop_id:'0'},{shop_id:'123457'},{shop_id:' '},{product_id:'405_777888999'},{url:input.url.replace('123456','123457')}]){
  assert.equal(partnerFacts(d,{...input,...bad},now),null);
 }
 const db={prepare:()=>({bind:()=>({first:async()=>null,all:async()=>({results:[]})})})};
 const r=await run({db,now,write:false,token:'fixture',fetchImpl:async()=>new Response(JSON.stringify({data:[input]}))});
 assert.equal(r.rec.hop,1);assert.equal(r.rec.them,1);assert.equal(r.sample.shop_id,'123456');
});
