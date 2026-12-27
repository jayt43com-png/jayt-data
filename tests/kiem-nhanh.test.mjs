import test from 'node:test';
import assert from 'node:assert/strict';
import {targetOf, parseTiki, parseCellphones, judge, run} from '../src/kiem-nhanh.js';

test('doc dung gia va con hang', () => {
  assert.deepEqual(parseTiki('{"id":1,"price":99000,"list_price":1,"inventory_status":"available"}'), {price: 99000, inStock: true});
  const ld = '<script type="application/ld+json">{"@type":"Product","offers":{"price":"500000","availability":"https://schema.org/OutOfStock"}}</script>';
  assert.deepEqual(parseCellphones(ld), {price: 500000, inStock: false});
  assert.equal(parseCellphones('<html>captcha</html>'), null);
  assert.equal(targetOf({platform: 'Tiki', sourceUrl: 'https://tiki.vn/a-p12.html?spid=34'}), 'https://tiki.vn/api/v2/products/12?spid=34');
  assert.equal(targetOf({platform: 'Shopee', sourceUrl: 'https://shopee.vn/x'}), null);
  assert.equal(judge({priceVnd: 100}, {price: 104, inStock: true}), 'dung');
  assert.equal(judge({priceVnd: 100}, {price: 110, inStock: true}), 'gia-tang');
});

function fakeDb(items) {
  let state = null; const hidden = [];
  return {hidden, get state() { return JSON.parse(state); }, prepare: sql => ({bind: (...a) => ({
    first: async () => state ? {details: state} : null,
    all: async () => ({results: (/id IN \(/.test(sql) ? items.filter(d => a.includes(d.id)) : items.filter(d => d.id > a[a.length - 2]).slice(0, a[a.length - 1])).filter(d => !hidden.includes(d.id) && a.includes(d.platform)).map(d => ({id: d.id, payload: JSON.stringify(d)}))}),
    run: async () => { if (/^INSERT/.test(sql)) state = a[1]; else if (/SET observed_at/.test(sql)) hidden.push(a[2]); }
  })})};
}
const items = Array.from({length: 10}, (_, i) => ({id: 'Tiki:' + i, platform: 'Tiki', priceVnd: 100000, sourceUrl: `https://tiki.vn/a-p${i}.html?spid=${i+10}`}));
const page = bad => async url => new Response(JSON.stringify({id:Number(new URL(url).pathname.split('/').at(-1)),price:100000,current_seller:{price:100000,product_id:new URL(url).searchParams.get('spid')},inventory_status:bad && url.includes('/2?')?'out_of_stock':'available'}));

test('hong hai luot moi an, va di het vong', async () => {
  const db = fakeDb(items);
  await run({db, hide: true, now: 1e12, fetchImpl: page(true)}); assert.deepEqual(db.hidden, []);
  await run({db, hide: true, now: 1e12 + 3e5, fetchImpl: page(true)}); assert.deepEqual(db.hidden, ['Tiki:2']);
  assert.equal(db.state.luot, 2); assert.equal(db.state.cursor, 'Tiki:6');
  await run({db, hide: true, now: 1e12 + 6e5, fetchImpl: page(true)}); assert.equal(db.state.cursor, '');
});
test('san chan thi nghi, khong an', async () => {
  const db = fakeDb(items); let n = 0; const block = async () => { n++; return new Response('x', {status: 403}); };
  await run({db, hide: true, now: 1e12, fetchImpl: block}); const first = n;
  await run({db, hide: true, now: 1e12 + 3e5, fetchImpl: block});
  assert.equal(n, first); assert.deepEqual(db.hidden, []);
});
test('hong qua nua luot thi khong an', async () => {
  const db = fakeDb(items), all = async url => new Response(JSON.stringify({id:Number(new URL(url).pathname.split('/').at(-1)),price:100000,current_seller:{price:100000,product_id:new URL(url).searchParams.get('spid')},inventory_status:'out_of_stock'}));
  for (let i = 0; i < 4; i++) await run({db, hide: true, now: 1e12 + i * 3e5, fetchImpl: all});
  assert.deepEqual(db.hidden, []);
});
test('Kết quả đúng người bán được ghi theo lô, bỏ qua dòng đổi giá giữa lúc đọc',async t=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {recordOffers}=await import('../lib/radar-tiki.mjs');
 const {HIDDEN_AT,PER_RUN}=await import('../src/kiem-nhanh.js');
 const {currentTikiOffer}=await import('../lib/radar-tiki.mjs');
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec('CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY,platform TEXT,payload TEXT,observed_at TEXT)');
 const iso=new Date().toISOString(), sourceUpdatedAt=new Date(Date.now()-3600000).toISOString();
 const rows=items.slice(1,4).map((item,i)=>{
  const d={...item,sourceUpdatedAt};
  const prior=JSON.stringify(d);
  sql.prepare('INSERT INTO live_deals_multi VALUES(?,?,?,?)').run(item.id,'Tiki',i===1?JSON.stringify({...d,priceVnd:97500}):prior,sourceUpdatedAt);
  return {id:d.id,prior,d,v:'dung',obs:{price:100000,stockLeft:4,offerKey:[i+1,i+11,100000,4].join(':')}};
 });
 const db={prepare:q=>({bind:(...a)=>({run:()=>({meta:sql.prepare(q).run(...a)})})})};
 assert.equal(await recordOffers(db,rows,iso,PER_RUN,HIDDEN_AT),2);
 const after=sql.prepare('SELECT payload FROM live_deals_multi ORDER BY id').all().map(r=>JSON.parse(r.payload));
 assert.deepEqual(after.map(d=>currentTikiOffer(d,Date.parse(iso))),[true,false,true]);
 assert.equal(after[1].priceVnd,97500);
 assert.ok(after.every(d=>d.sourceUpdatedAt===sourceUpdatedAt));
});
test('Phản hồi từ người bán khác không được dùng để ẩn hay báo đã xác minh',async()=>{
 const db=fakeDb(items);
 const fetchImpl=async url=>new Response(JSON.stringify({id:new URL(url).pathname.split('/').at(-1),price:99000,inventory_status:'out_of_stock',current_seller:{price:99000,product_id:888}}));
 const r=await run({db,hide:true,fetchImpl});
 assert.equal(r.doc.Tiki.chan,4);
 assert.equal(r.tikiExactSaved,0);
 assert.deepEqual(db.hidden,[]);
});
