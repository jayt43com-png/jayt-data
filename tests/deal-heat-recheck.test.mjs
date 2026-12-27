// 10/12 M3: kiem lai deal dang hien theo do nong (lop b).
import test from 'node:test';
import assert from 'node:assert/strict';
import {pickBatch, planUpdates, runHeatRecheck, HOT_COUNT, ROTATE_SLICES} from '../scripts/deal-heat-recheck.mjs';

const mk = (i, platform = 'Tiki', discountRate = i) => ({id: 'd' + String(i).padStart(3, '0'), deal: {platform, discountRate, priceVnd: 100000, listingPriceVnd: 200000, sourceUrl: `https://tiki.vn/a-p${i + 1}.html?spid=${i + 1}`}});

test('pickBatch: mon nong moi luot, mon con lai moi mon duoc soat dung 1 lan sau ROTATE_SLICES luot', () => {
  const rows = Array.from({length: 300}, (_, i) => mk(i)).concat([mk(999, 'Shopee', 99)]);
  const seen = new Map();
  for (let k = 0; k < ROTATE_SLICES; k++) {
    const b = pickBatch(rows, k * 30 * 60000);
    assert.equal(b.hot.length, HOT_COUNT);
    assert.ok(b.hot.every((r) => r.deal.discountRate >= 240), 'nong = giam sau nhat');
    for (const r of b.slice) seen.set(r.id, (seen.get(r.id) || 0) + 1);
  }
  assert.equal(seen.size, 300 - HOT_COUNT);
  assert.ok([...seen.values()].every((n) => n === 1));
  assert.ok(!pickBatch(rows, 0).hot.some((r) => r.deal.platform === 'Shopee'), 'san chua soat duoc trang khong vao luot');
});

test('planUpdates: an het hang/gia tang kem ly do, ghi so luong co gio doc, san bi chan khong an', () => {
  const now = '2026-12-10T06:00:00.000Z';
  const r = planUpdates([
    {id: 'a', platform: 'Tiki', url: 'u-a', j: {verdict: 'het-hang'}},
    {id: 'b', platform: 'Tiki', url: 'u-b', j: {verdict: 'gia-tang', pagePrice: 150000}},
    {id: 'c', platform: 'Tiki', url: 'u-c', j: {verdict: 'dung', stockLeft: 7, sold: 120}},
    {id: 'd', platform: 'Lazada', url: 'u-d', j: {verdict: 'het-hang'}},
    {id: 'e', platform: 'Lazada', url: 'u-e', j: {verdict: 'khong-soat-duoc'}},
    {id: 'f', platform: 'Lazada', url: 'u-f', j: {verdict: 'khong-soat-duoc'}},
  ], now);
  assert.deepEqual(r.hide, [{id: 'a', reason: 'het-hang', basis: 'trang-san'}, {id: 'b', reason: 'gia-tang', basis: 'trang-san'}]);
  assert.deepEqual(r.stock, [{id: 'c', verifiedAt: now, verifiedBasis: 'trang-san', stock_left: 7, stock_read_at: now, stock_source: 'u-c', sold: 120, sold_read_at: now}]);
  assert.equal(r.report.Lazada.sanBiChan, true);
  assert.equal(r.report.Lazada.an, 0);
});

test('runHeatRecheck: an mon tren D1 va doi moc phien ban; khong co so thi khong ghi truong so luong', async () => {
  const sqls = [];
  const rows = [mk(1), mk(2)];
  const query = async (sql, params) => { sqls.push([sql, params]); return sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []}; };
  const fetcher = async (url) => url.includes('/products/2?') ? {state: 'read', price: 100000, inStock: false} : {state: 'read', price: 100000, inStock: true};
  const r = await runHeatRecheck({query, fetcher, now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.hidden, 1);
  assert.equal(r.stockUpdated, 0);
  assert.ok(sqls.some(([s, p]) => s.includes('SET observed_at') && p[1] === 'het-hang' && p[3] === 'trang-san' && p[4] === 'd001'));
  assert.ok(sqls.some(([s]) => s.includes('SET published_at')));
  assert.ok(!sqls.some(([s, p]) => s.includes('json_set') && p.includes('$.stock_left')));
});

test('runHeatRecheck: 404 chap chon (lan 2 doc duoc) khong an mon', async () => {
  const rows = [mk(1, 'Lazada')];
  const query = async (sql) => sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []};
  let n = 0;
  const fetcher = async () => (++n === 1 ? {state: 'gone'} : {state: 'read', price: null, inStock: true});
  const r = await runHeatRecheck({query, fetcher, now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.hidden, 0);
  assert.equal(n, 2);
});

test('tu sua gia: san re hon > 0,5% => gia the = gia san, bo gia sau ma cu, doi moc phien ban', async () => {
  const rows = [{id: 'c1', deal: {platform: 'CellphoneS', discountRate: 40, priceVnd: 3490000, listingPriceVnd: 5000000, sourceUrl: 'https://cellphones.com.vn/a.html'}}];
  const sqls = [];
  const query = async (sql, params) => { sqls.push([sql, params]); return sql.startsWith('SELECT') ? {results: rows.map((r) => ({id: r.id, payload: JSON.stringify(r.deal)}))} : {results: []}; };
  const r = await runHeatRecheck({query, fetcher: async () => ({state: 'read', price: 2990000, inStock: true}), now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(r.priceFixed, 1);
  const upd = sqls.find(([s]) => s.includes('json_remove'));
  assert.ok(upd && upd[0].includes('$.final_price_view') && upd[1][0] === 2990000 && upd[1][2] === 3490000 && upd[1][4] === 'trang-san' && upd[1][5] === 40);
  assert.ok(sqls.some(([s]) => s.includes('SET published_at')));
  const same = await runHeatRecheck({query, fetcher: async () => ({state: 'read', price: 3495000, inStock: true}), now: new Date('2026-12-10T06:00:00Z')});
  assert.equal(same.priceFixed, 0, 'lech <= 0,5% giu nguyen');
});

import {keepHeatVerdict} from '../scripts/publish-live-deals-multi.mjs';
test('vong 2 gio khong dua lai mon may kiem vua an, giu gia da sua khi nguon con gia cu', () => {
  const now = Date.UTC(2026, 11, 10, 8), h = ms => new Date(now - ms).toISOString();
  const row = (id, price) => ({id, platform: 'CellphoneS', observed_at: h(0), payload: JSON.stringify({id, priceVnd: price, discountRate: 50, final_price_view: {x: 1}})});
  const olds = new Map([
    ['an', {hiddenReason: 'het-hang', hiddenAt: h(3600e3)}],
    ['an-cu', {hiddenReason: 'het-hang', hiddenAt: h(25 * 3600e3)}],
    ['sua', {priceVnd: 375000, verifiedPriceVnd: 375000, priceFixedFrom: 390000, priceFixedAt: h(3600e3), discountRate: 53}],
    ['sua-nguon-moi', {priceVnd: 375000, priceFixedFrom: 390000, priceFixedAt: h(3600e3)}]
  ]);
  const {rows, kept} = keepHeatVerdict([row('an', 1), row('an-cu', 1), row('sua', 390000), row('sua-nguon-moi', 360000), row('moi', 5)], olds, now);
  assert.deepEqual(rows.map(r => r.id), ['an-cu', 'sua', 'sua-nguon-moi', 'moi']);
  assert.deepEqual(kept, {hidden: 1, fixed: 1});
  const s = JSON.parse(rows[1].payload);
  assert.equal(s.priceVnd, 375000); assert.equal(s.discountRate, 53); assert.equal(s.final_price_view, undefined);
  assert.equal(JSON.parse(rows[2].payload).priceVnd, 360000);
});

import {partnerPath, partnerRowPrice, judgePartner} from '../lib/partner-price-check.mjs';
import {runHeatRecheck as runHeat2} from '../scripts/deal-heat-recheck.mjs';
test('nguon doi tac: duong tra, gia theo san, ket luan co can cu', () => {
  assert.equal(partnerPath({platform: 'Shopee', id: 'shopee:shopee:322_24036048685'}), '/v1/datafeeds?domain=shopee.vn&sku=24036048685');
  assert.equal(partnerPath({platform: 'Lazada', id: 'lazada:476_6065558828'}), '/v1/datafeeds?domain=lazada.vn&product_id=476_6065558828');
  assert.equal(partnerPath({platform: 'Lazada', id: 'lazada:2471930444'}), null);
  assert.equal(partnerPath({platform: 'TikTok', id: 'tiktokshop:tiktok.com:1'}), null);
  assert.equal(partnerRowPrice('Lazada', {price: 214000, discount: 89964}), 89964);
  assert.equal(partnerRowPrice('Shopee', {price: 167500, discount: 47}), 167500);
  const at = '2026-12-10T08:00:00.000Z', d = {platform: 'Shopee', priceVnd: 100000};
  assert.equal(judgePartner(d, null, at).verdict, 'khong-soat-duoc');
  assert.deepEqual([judgePartner(d, {price: 100000, status_discount: 1}, at).verdict, judgePartner(d, {price: 100000}, at).basis], ['dung', 'nguon-doi-tac']);
  assert.equal(judgePartner(d, {price: 110000}, at).verdict, 'gia-tang');
  assert.equal(judgePartner(d, {price: 90000}, at).pagePrice, 90000);
});
test('luot kiem: Shopee doi chieu doi tac, sua gia ghi can cu, khong thay thi khong an', async () => {
  const p = (id, price) => ({id, payload: JSON.stringify({id, platform: 'Shopee', priceVnd: price, discountRate: 50, sourceUrl: 'https://shopee.vn/product/1/' + id.split('_').pop()})});
  const rows = [p('shopee:shopee:322_111111', 100000), p('shopee:shopee:322_222222', 100000), p('shopee:shopee:322_333333', 100000), p('shopee:shopee:322_444444', 100000)];
  const sqls = [];
  const query = async (sql, params) => { sqls.push([sql, params]); return sql.startsWith('SELECT') ? {results: rows} : {}; };
  const src = {111111: {price: 100000}, 222222: {price: 90000}, 333333: null, 444444: {price: 130000}};
  const r = await runHeat2({query, now: new Date('2026-12-10T08:00:00Z'), partnerToken: 't', partnerFetch: async (path) => ({row: src[path.split('=').pop()]})});
  assert.deepEqual(r.partner, {checked: 4, khongThay: 1, loi: 0});
  assert.deepEqual(r.perPlatform.Shopee.canCu, {'nguon-doi-tac': 3});
  assert.deepEqual(r.hiddenList.map(h => [h.id, h.reason, h.basis]), [['shopee:shopee:322_444444', 'gia-tang', 'nguon-doi-tac']]);
  assert.deepEqual(r.fixList.map(f => [f.id, f.priceVnd, f.basis]), [['shopee:shopee:322_222222', 90000, 'nguon-doi-tac']]);
  assert.ok(sqls.some(([s, a]) => s.includes('priceFixedBasis') && a.includes('nguon-doi-tac')));
});

test('pickPartner phu du: mon chua soat doi tac truoc, mon soat cu truoc mon soat moi, bo mon da an, <= cap', async () => {
  const {pickPartner} = await import('../scripts/deal-heat-recheck.mjs');
  const mk = (id, platform, extra = {}) => ({id, deal: {platform, id: platform === 'Shopee' ? 'shopee:shopee:' + id + '0000' : 'lazada:476_' + id + '0000', sourceUrl: platform === 'Shopee' ? `https://shopee.vn/product/1/${id}` : `https://www.lazada.vn/products/a-i${id}-s2.html`, discountRate: 30, ...extra}});
  const rows = [
    mk('1', 'Shopee', {verifiedBasis: 'nguon-doi-tac', verifiedAt: '2026-12-10T10:00:00Z'}),
    mk('2', 'Shopee', {verifiedBasis: 'nguon-doi-tac', verifiedAt: '2026-12-10T02:00:00Z'}),
    mk('3', 'Shopee'), mk('4', 'Shopee', {hiddenReason: 'gia-tang'}), mk('5', 'Lazada'), mk('6', 'Tiki')];
  const ids = pickPartner(rows, [], Date.now(), {cap: 10}).map((r) => r.id);
  assert.deepEqual(ids.filter((x) => x !== '5').slice(0, 3), ['3', '2', '1']);
  assert.ok(!ids.includes('4') && !ids.includes('6'));
  assert.equal(pickPartner(rows, [], Date.now(), {cap: 2}).length, 2);
});
test('partnerPath nhan id vong du lieu shopee:shopee:<itemid> va link san', () => {
  assert.equal(partnerPath({platform: 'Shopee', id: 'shopee:shopee:53105560758'}), '/v1/datafeeds?domain=shopee.vn&sku=53105560758');
  assert.equal(partnerPath({platform: 'Shopee', id: 'x', sourceUrl: 'https://shopee.vn/product/52686604/53105560758'}), '/v1/datafeeds?domain=shopee.vn&sku=53105560758');
  assert.equal(partnerPath({platform: 'Shopee', id: 'gom_123456'}), '/v1/datafeeds?domain=shopee.vn&sku=123456');
});
// 17/12 M3 (TĐH B2): chỉ đọc món quan sát trong 26 giờ (khách chỉ thấy món <= 24 giờ), không quét cả bảng.
import {CUA_SO_SOAT_GIO, moc_soat} from '../scripts/deal-heat-recheck.mjs';
test('B2 doc D1: runHeatRecheck chi doc mon trong 26 gio, khong con moc 2000', async () => {
  const sqls = [];
  const query = async (sql, params) => { sqls.push([sql, params]); return {results: []}; };
  await runHeatRecheck({query, fetcher: async () => ({state: 'read'}), now: new Date('2026-12-17T03:00:00Z')});
  assert.equal(CUA_SO_SOAT_GIO, 26);
  assert.deepEqual(sqls[0][1], ['2026-12-16T01:00:00.000Z']);
  assert.notEqual(sqls[0][1][0], '2000-01-01T00:00:00.000Z');
  // bien: dung 24 gio truoc (cua so kv-deals-refresh) van nam trong cua so soat; 27 gio thi ngoai
  const now = new Date('2026-12-17T03:00:00Z');
  assert.ok(new Date(now - 24 * 3600000).toISOString() > moc_soat(now));
  assert.ok(new Date(now - 27 * 3600000).toISOString() <= moc_soat(now));
});
test('Một lần bị giới hạn hoặc từ chối thì dừng đối tác, không sửa hay ẩn hàng', async () => {
 const {fetchPartnerRow}=await import('../lib/partner-price-check.mjs');
 const rows=['111111','222222'].map(id=>({id:'shopee:shopee:322_'+id,payload:JSON.stringify({id:'shopee:shopee:322_'+id,platform:'Shopee',priceVnd:100000,sourceUrl:'https://shopee.vn/product/1/'+id})}));
 for(const status of [401,403,429]){
  let calls=0,writes=0;
  const r=await runHeatRecheck({query:async sql=>{if(!sql.startsWith('SELECT'))writes++;return {results:rows}},partnerToken:'test',partnerFetch:(p,opts)=>fetchPartnerRow(p,{...opts,sleep:async()=>{},fetchImpl:async()=>{calls++;return new Response('',{status})}})});
  assert.equal(calls,1);
  assert.equal(writes,0);
  assert.equal(r.partner.stopped,status);
  assert.equal(r.partner.checked,0);
 }
});

test('Tiki khớp cả sản phẩm, người bán, giá, tồn kho và thời gian mới là bằng chứng một món',async()=>{
 const {readTikiOffer,currentTikiOffer}=await import('../lib/radar-tiki.mjs');
 const {parseTiki}=await import('../scripts/live-deal-verify.mjs');
 const source='https://tiki.vn/mon-p123456.html?spid=777999';
 const row={id:123456,price:50000,stock_item:{qty:5},inventory_status:'available',current_seller:{product_id:777999,price:50000}};
 const read=(patch,url=source)=>readTikiOffer(url,JSON.stringify({...row,...patch}),parseTiki);
 const obs=read({});
 assert.equal(obs.offerKey,'123456:777999:50000:5');
 for(const patch of [{id:2},{price:10},{currency:'USD'},{current_seller:{price:50000,product_id:777}},{stock_item:{qty:-1}},{stock_item:null},{stock_item:{qty:0}},{inventory_status:'hidden'}])assert.ok(!read(patch).offerKey);
 for(const url of [source+'&spid=2',source.replace('tiki.vn','test.invalid'),source.replace('?spid','?bad'),source+'#review'])assert.ok(!read({},url).offerKey);
 const now=Date.now(),t=new Date(now).toISOString();
 const d={platform:'Tiki',sourceUrl:source,stock_source:source,verifiedBasis:'trang-san',priceVnd:50000,stock_left:5,verifiedAt:t,stock_read_at:t,radarTiki:obs.offerKey};
 assert.ok(currentTikiOffer(d,now));
 for(const patch of [{stock_left:0},{priceVnd:50001},{hidden:true},{verifiedBasis:'nguon-doi-tac'},{sourceUrl:source+'&spid=3'},{verifiedAt:null},{expiresAt:t}])assert.ok(!currentTikiOffer({...d,...patch},now));
 assert.equal(currentTikiOffer(d,now+900001),false);assert.equal(currentTikiOffer(d,now-1),false);
});
test('Kiểm thực với SQLite. Không đổi ngày nguồn, không ghi đè món đã đổi trong lúc quét',async t=>{
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY,payload TEXT,observed_at TEXT,published_at TEXT)');
 const now=new Date('2026-12-28T01:00:00Z'),stamp='2026-12-27T22:15:00Z',url='https://tiki.vn/mon-p123456.html?spid=888777';
 const original={id:'d',platform:'Tiki',priceVnd:100000,listingPriceVnd:200000,sourceUrl:url,sourceUpdatedAt:stamp,price_after_coupon:95000,best_coupon:{code:'old'}};
 const put=d=>db.prepare("INSERT OR REPLACE INTO live_deals_multi VALUES('d',?,?,?)").run(JSON.stringify(d),stamp,stamp);
 const read=()=>JSON.parse(db.prepare('SELECT payload FROM live_deals_multi').get().payload);
 const query=async(sql,p)=>sql.startsWith('SELECT')?{results:db.prepare(sql).all(...p)}:{meta:db.prepare(sql).run(...p)};
 const run=(price,race)=>runHeatRecheck({query,now,clock:()=>now.getTime()+20,fetcher:async(u,parse)=>{
  if(race)put({...original,priceVnd:81000});
  return parse(JSON.stringify({id:123456,price,current_seller:{product_id:888777,price},inventory_status:'available',stock_item:{qty:4}}));
 }});
 put(original);assert.equal((await run(100000)).confirmed,1);
 assert.equal(read().sourceUpdatedAt,stamp);assert.equal(read().stock_source,url);assert.equal(read().radarTiki,'123456:888777:100000:4');
 for(const price of [100000,90000]){put(original);assert.equal((await run(price,true)).changedDuringRead,1);assert.equal(read().priceVnd,81000);assert.ok(!read().verifiedAt)}
 put(original);await run(90000);assert.equal(read().priceVnd,90000);assert.equal(read().stock_left,4);assert.ok(!read().best_coupon);assert.equal(read().price_after_coupon,undefined);
});
