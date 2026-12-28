import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {main,docKenh,maMon,soSanhDaSan} from '../scripts/radar-deal-soc.mjs';
import {identity,safeShelf,scopedMentions,currentEvidence,matchesSource,conflict,sourceState} from '../lib/radar-nguon.mjs';
import {evaluateObservation,rankCrossPlatformDeals} from '../lib/radar-gia-thuc.mjs';
import {gzipSync} from 'node:zlib';
import {inspectShelf,readShelf,summary,checkDelivery,inspectPack} from '../scripts/radar-kiem-ke.mjs';

const now=Date.parse('2026-12-28T03:00:00Z'),ago=min=>new Date(now-min*60000).toISOString();
const s='https://shopee.vn/product/123456/777888999',t='https://tiki.vn/mon-p988877.html';
const facts={productCode:'ZX-140',variant:'đỏ 454g',unit:'hộp',qty:1,condition:'new',inStock:true};
const a={...facts,platform:'Shopee',sourceUrl:s,priceVnd:90000,sourceUpdatedAt:ago(5),id:'shopee:shopee:322_777888999',goPath:'/go/shopee-abc'};
const b={...a,platform:'Tiki',sourceUrl:t,id:'tiki:tiki.vn:988877',priceVnd:89000,goPath:'/go/tiki-abc'};
const feed={...facts,product_id:'322_777888999',name:'Hộp bánh quy 454g',price:90000,discount:40,url:s,image:'https://down-vn.img.susercontent.com/file/a',update_time:'28-12-2026T09:55:00',status_discount:1};
const msg=(url,at=ago(4))=>'<div class="tgme_widget_message_wrap"><div class="tgme_widget_message_photo_wrap" style="background-image:url(\'https://cdn5.telesco.pe/file/a.jpg\')"></div><div class="tgme_widget_message_text">Hộp bánh quy 454g 90k: <a href="'+url+'">x</a></div><time datetime="'+at+'"></time></div>';
async function trial({html=msg(s),row=feed,rows=[b],quick=false,clock,db,mutate}={}){
 const sql=[],calls=[];
 const m=await main({now,clock,quick,write:true,skipExitCode:true,skipWriteReport:true,sleep:async()=>{},token:'test-only',
 fetchImpl:async(url,opts)=>{calls.push(url);assert.ok(url.startsWith('https://t.me/s/'));return {status:200,text:async()=>html}},
 fetchPartnerRow:async()=>({row}),ghiKhoaGo:async()=>{},query:async(q,p)=>{
  sql.push(q);
  if(db && !q.includes('jayt_kv')){
   if(!q.startsWith('SELECT'))mutate?.();
   return {results:db.prepare(q).all(...p)};
  }
  if(q.startsWith('WITH incoming')||q.startsWith('INSERT INTO live_deals_multi'))return {results:[{id:p[0]}]};
  if(!q.startsWith('SELECT'))return {};
  const old=JSON.parse(p[0]);
  return {results:rows.map(x=>({id:x.id,platform:x.platform,payload:JSON.stringify(x),_src:old.includes(x.id)?'old':'recent'}))};
 }});
 return {...m,sql,calls};
}
function shelf(list) {
 const k=[...new Set(list.flatMap(row=>Object.keys(row)))];
 return {asOf:ago(1),liveDealsCot:{k,n:list.length,c:k.map(f=>list.map(x=>x[f]))}};
}

test('Đường công khai đích danh của năm sàn, không dùng liên kết rút gọn làm định danh',()=>{
 const urls=[s,t,'https://www.lazada.vn/products/banh-i111111-s1234.html','https://shop.tiktok.com/view/product/33333333','https://cellphones.com.vn/pin-sac.html'];
 assert.equal(docKenh(urls.map(url=>msg(url)).join(''),'test').length,5);
 assert.deepEqual(urls.map(u=>identity(u)?.platform),['Shopee','Tiki','Lazada','TikTok','CellphoneS']);
 for(const u of ['https://tiki.vn.evil.example/mon-p123456.html','https://s.shopee.vn/test',s+'?model_id=1111',s.replace('https:','http:')])assert.equal(identity(u),null);
 assert.notEqual(identity(urls[2]).key,identity(urls[2].replace('1234','9876')).key);
 assert.notEqual(identity(t).key,identity(t+'?spid=8').key);
});
test('Giờ sai không làm mất cả kênh, bài tương lai không được tính',async()=>{
 const q=await trial({html:msg(s,'invalid')+msg(s,ago(-2))});
 assert.equal(q.rep.bai_24h,0);assert.equal(q.sql.length,0);
});
test('Dòng nguồn đúng cả shop, sản phẩm và đường mua',async()=>{
 for(const row of [{...feed,url:s.replace('123456','999999')},{...feed,shop_id:99},{...feed,product_id:'322_123475666'}]){
  assert.equal(matchesSource(row,{shop:'123456',item:'777888999'}),false);
  const x=await trial({row});
  assert.equal(x.out.length,0);assert.equal(x.rep.ly_do.NHAM_SHOP_HOAC_MA_MON,1);
 }
});
test('Giá từ cộng đồng chỉ sang kho chờ, không ghi vào live_deals_multi',async()=>{
 const q=await trial({row:null});
 assert.equal(q.rep.postOnly,1);assert.equal(q.rep.stored,0);assert.equal(q.rep.storedWaiting,1);
 assert.equal(q.rep.priceState,'HELD');assert.equal(q.rep.cho_gia,1);
 assert.ok(!q.sql.some(s=>s.startsWith('INSERT INTO live_deals_multi')));
 assert.equal(q.sql.filter(s=>s.startsWith('SELECT')).length,1);
});
test('Giữ bằng chứng do chính nguồn cung cấp đến khi ghép 2 sàn, chỉ ghi món mới',async()=>{
 const q=await trial();
 assert.equal(q.rep.so_sanh_san.da_so,1);assert.equal(q.rep.compared_groups[0].winner.platform,'Tiki');
 assert.equal(q.rep.instant_verified,1);assert.equal(q.rep.stored,1);assert.equal(q.out[0].platform,'Shopee');
 assert.equal(q.rep.publicShelf,'NOT_CHECKED');
});
test('Giá mất độ mới trong lúc quét không được quảng bá',async()=>{
 const q=await trial({clock:()=>now+11*60000});
 assert.equal(q.rep.instant_verified,0);assert.equal(q.rep.compared_groups.length,0);assert.equal(q.rep.stored,0);
});
test('Nhắc tới Tiki trên cộng đồng tìm đúng giá mới sẵn có, không ghi lại kệ',async()=>{
 const q=await trial({html:msg(t),rows:[a,b]});
 assert.equal(q.rep.matchedShelf,1);assert.equal(q.rep.partnerQueries,0);assert.equal(q.rep.so_sanh_san.da_so,1);
 assert.equal(q.sql.length,1);assert.equal(q.calls.length,2);
});
test('Kho trùng mơ hồ, quá hạn, món đã ẩn hay lệch sàn không ghép',()=>{
 const keys=new Set([identity(t).key]);
 for(const row of [{...b,expiresAt:ago(0)},{...b,hiddenReason:'HIDDEN'},{...b,sourceUpdatedAt:ago(16)},{...b,platform:'Shopee'}])assert.equal(safeShelf(row,now),false);
 assert.equal(scopedMentions([b,{...b,id:'other'}],keys,now).length,0);
 assert.equal(conflict(b,a),'SAI_DINH_DANH_CU');assert.equal(conflict(a,{...a,sourceUpdatedAt:ago(6)}),'GIA_CU_HOAC_XUNG_DOT');
});
test('Không kế thừa tồn, giá sau mã, biến thể, phí giao hay giá cộng đồng cũ',()=>{
 const x=currentEvidence({...a,giaTuBai:true,shippingVnd:0,coupon:{},stock_left:1},{});
 for(const key of ['coupon','stock_left','inStock','shippingVnd','productCode','giaTuBai'])assert.ok(!(key in x));
 assert.equal(evaluateObservation(x,now).eligible,false);
});
test('Không tự nhận phí giao 0đ khi thiếu xác nhận tại Đà Nẵng',()=>{
 const x=currentEvidence(a,{...feed,shippingVnd:0,shippingConfirmed:true});
 assert.equal(x.shippingVnd,undefined);
 assert.equal(currentEvidence(a,{...feed,shippingVnd:0,shippingConfirmed:true,shippingDestination:'VN-DN'}).shippingVnd,0);
});
test('So khớp mã theo giờ, shop và điều kiện áp dụng',()=>{
 const coupon={platform:'Shopee',du_can_cu:true,discountVnd:10000,verifiedApplicable:true,expiresAt:ago(-60),checkedAt:ago(10),new_user_only:false,minSpendVnd:0,scope:'shop',shop_id:'123456'};
 const use=c=>evaluateObservation({...a,shop_id:'123456',coupon:c},now);
 assert.equal(use(coupon).normalized.effectivePriceVnd,80000);
 for(const patch of [{checkedAt:ago(1441)},{checkedAt:ago(-10)},{shop_id:'999999'},{minSpendVnd:null},{new_user_only:null},{needs_save:true},{eligible:false}])assert.equal(use({...coupon,...patch}).eligible,false);
});
test('Giờ kho cũ và biến thể thiếu căn cứ ngăn xếp hạng',()=>{
 for(const patch of [{stock_read_at:ago(16)},{qty:null},{variant:['đỏ']},{unit:'unknown'},{expiresAt:ago(1)},{hiddenReason:'incorrect_price'}])assert.equal(evaluateObservation({...a,...patch},now).eligible,false);
});
test('Chỉ kiểm tin mới không xóa kho chờ khi không có tin hoặc dữ liệu thiếu',async()=>{
 const q=await trial({quick:true,html:msg(s,ago(31))});
 assert.equal(q.sql.length,0);assert.equal(q.rep.priceState,'NO_NEW_LINKS');
 const missing=await trial({quick:true,row:null});assert.equal(missing.rep.storedWaiting,0);
});
test('Gói 1 phút, giá gốc 90 phút và giá từ bài đăng không được ghi nhận mới',()=>{
 const h=inspectShelf(shelf([{...a,observedAt:ago(1),sourceUpdatedAt:ago(90)},{...b,giaTuBai:true}]),now);
 assert.equal(h.state,'HELD');assert.equal(h.snapshotAgeMinutes,1);assert.equal(h.fresh,0);assert.equal(h.verified,0);
 assert.equal(h.byShop.Shopee.minAgeMinutes,90);assert.equal(h.byShop.Tiki.community,1);
 assert.ok(!JSON.stringify(h).includes('/go/'));assert.ok(!summary(h,{}).includes('undefined'));
});
test('Không nhận bản rỗng, sai cấu trúc, HTTP lỗi; chỉ 1 GET cố định',async()=>{
 assert.throws(()=>inspectShelf(shelf([]),now),/BAD_SHAPE/);
 await assert.rejects(()=>readShelf(async()=>new Response('x',{status:503})),/HTTP_503/);
 let hits=0;
 const r=await readShelf(async(url,opts)=>{assert.ok(url.startsWith('https://jayt43.com/'));assert.equal(opts.redirect,'error');hits++;return new Response(JSON.stringify(shelf([a,b])))},()=>now);
 assert.equal(hits,1);assert.equal(r.groups,1);assert.equal(r.groupsWithShipping,0);
});
test('07-01 Không tái sử dụng số tiền, mã, tên và chứng cứ cũ dù trùng giá',async()=>{
 const fields=['best_coupon','price_after_coupon','coupons_applicable','coupon_scope','final_price_view','cross_compare','verifiedAt','verifiedPriceVnd','decision','price_original','discountEvidence','sale_pct_declared'];
 const old={...a,...Object.fromEntries(fields.map(f=>[f,'old']))};
 const q=await trial({rows:[old]});
 assert.equal(q.out[0].name,feed.name);
 for(const f of fields)assert.ok(!(f in q.out[0]),f);
});
test('07-02 Không xếp hạng theo phí giao khác tỉnh hoặc chưa xác nhận',async()=>{
 const d={...a,shippingVnd:0},e={...b,shippingVnd:0,shippingConfirmed:true,shippingDestination:'VN-HN'};
 for(const x of [d,e]){
  const ev=evaluateObservation(x,now);
  assert.equal(ev.eligible,false);
  assert.equal(ev.normalized.shippingVnd,null);
 }
 assert.equal(rankCrossPlatformDeals([d,e],now).comparedGroups.length,0);
 assert.equal(inspectShelf(shelf([d,e]),now).groupsWithShipping,0);
 const q=await trial({row:{...feed,shippingVnd:0,shippingConfirmed:true,shippingDestination:'VN-DN'},rows:[e]});
 assert.equal(q.rep.compared_groups.length,0);
 for(const bad of [{shippingVnd:-5000},{shippingConfirmed:false,shippingVnd:0},{shippingConfirmed:false}]){
  const sample=[{...a,...bad},{...b,...bad}];
  const h=inspectShelf(shelf(sample),now);
  assert.equal(h.verified,0);assert.equal(h.groups,0);
  assert.equal(sourceState(sample,now).byShop.Shopee.verified,0);
  assert.equal((await trial({row:{...feed,...bad}})).rep.stored,0);
 }
});
test('07-03 Không trừ mã khác sàn, mã thẻ, mã bị đánh dấu chưa xác minh',()=>{
 const valid={platform:'Shopee',du_can_cu:true,scope:'platform_wide',minSpendVnd:0,new_user_only:false,checkedAt:ago(2),expiresAt:ago(-10),verifiedApplicable:true,discountVnd:30000};
 for(const bad of [{platform:'Lazada'},{platform:null},{chua_xac_nhan:true},{du_can_cu:false},{can_the:true},{offer_kind:'BANK_CARD'}]){
  const result=evaluateObservation({...a,coupon:{...valid,...bad}},now);
  assert.equal(result.eligible,false);
  assert.equal(result.normalized.couponAppliedVnd,0);
  assert.equal(result.normalized.effectivePriceVnd,a.priceVnd);
 }
});
test('07-04 Chặn cả hai khóa kho, bản bị ẩn, đã hết hàng, tương lai và giá 35 giờ',async()=>{
 const other={...a,id:'shopee:shopee:777888999',sourceUpdatedAt:ago(2)};
 for(const opts of [{rows:[other]},{rows:[a,other]},{rows:[{...a,hiddenReason:'incorrect_price'}]},
  {rows:[a],row:{...feed,update_time:'28-12-2026T10:20:00'}},{row:{...feed,update_time:'26-12-2026T23:00:00'}},{row:{...feed,inStock:false}}]){
  const q=await trial(opts);
  assert.equal(q.out.length,0);assert.ok(q.sql.every(sql=>sql.startsWith('SELECT')));
 }
});
test('07-04 SQLite thật không ghi đè khi kho đã đổi hoặc mất dòng trong lúc quét',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE live_deals_multi(id TEXT PRIMARY KEY, platform TEXT, observed_at TEXT, payload TEXT, published_at TEXT)');
 const select=()=>db.prepare('SELECT * FROM live_deals_multi').all();
 assert.equal((await trial({db})).rep.stored,1);
 assert.equal((await trial({db})).rep.stored,1);
 const newer=JSON.stringify({...a,priceVnd:83000,sourceUpdatedAt:ago(1)});
 const race=await trial({db,mutate:()=>db.prepare('UPDATE live_deals_multi SET payload=?').run(newer)});
 assert.equal(race.rep.stored,0);assert.equal(select()[0].payload,newer);
 db.prepare('UPDATE live_deals_multi SET payload=?').run(JSON.stringify(a));
 assert.equal((await trial({db,mutate:()=>db.exec('DELETE FROM live_deals_multi')})).rep.stored,0);
 assert.equal(select().length,0);
 const alias={...a,id:'shopee:shopee:777888999'};
 const raced=await trial({db,mutate:()=>db.prepare("INSERT INTO live_deals_multi VALUES(?,?,?,?,?)").run(alias.id,'Shopee',ago(5),JSON.stringify(alias),ago(5))});
 assert.equal(raced.rep.stored,0);assert.equal(select().length,1);
 assert.equal((await trial({db})).rep.stored,1);assert.equal(select()[0].id,alias.id);
 const fallback=await trial({row:null,rows:[alias,{...a,hiddenReason:'hidden'}]});
 assert.equal(fallback.rep.cho_gia,0);assert.equal(fallback.rep.matchedShelf,1);
});
test('07-05 Kệ sai URL, hết hàng hay bị ẩn không được tính mới, sàn lạ có cảnh báo',()=>{
 const v={platform:'Lazada',expires_at:ago(-10),checked_at:ago(2),du_can_cu:true,offer_kind:'COPY_CODE',discount_vnd:5000,code:'ABC',min_spend:999000,new_user_only:true};
 const h=inspectShelf(shelf([{...a,hidden:true,inStock:false,best_coupon:v,price_after_coupon:85000},
  {...b,sourceUrl:s},{...a,platform:'other'},{...b,stock_left:0}]),now);
 assert.equal(h.unknownPlatforms,1);assert.ok(h.issues.includes('UNKNOWN_PLATFORM'));
 assert.ok(h.issues.includes('NO_FRESH_SOURCE'));assert.equal(h.fresh,0);assert.equal(h.codes.copyCandidates,0);
});
test('07-06 Nhận link www và dấu câu, không nâng HTTP, phút 08 và 09 đọc hệ thập phân',()=>{
 const www=s.replace('https://','https://www.');
 assert.deepEqual(maMon(www),maMon(s));
 assert.equal(docKenh(msg('('+www+').'),'test')[0].links[0].url,www);
 assert.equal(docKenh(msg(s.replace('https:','http:')),'test')[0].links.length,0);
 assert.ok(readFileSync(new URL('../.github/workflows/radar-deal-soc.yml',import.meta.url),'utf8').includes('10#$(date -u +%M)'));
});

test('Chạy tự động có kiểm trước ghi, báo bỏ lượt và kiểm lại kệ',()=>{
 const y=readFileSync(new URL('../.github/workflows/radar-deal-soc.yml',import.meta.url),'utf8');
 assert.ok(y.indexOf('tests/radar-nguon.test.mjs')<y.indexOf('node scripts/radar-deal-soc.mjs'));
 assert.ok(y.includes('--gap 13') && y.includes('node scripts/radar-kiem-ke.mjs') && y.includes('Chỉ kiểm tra lịch'));
});

test('Kệ công khai bị chặn chỉ được báo số nội bộ, không xác nhận khách đã thấy',async()=>{
 const packet=now+'|'+gzipSync(JSON.stringify(shelf([a,b]))).toString('base64');
 let n=0;
 const readPack=async()=>{n++;return packet};
 const read=async()=>{throw Error('SHELF_HTTP_403')};
 const r=await checkDelivery({read,readPack,clock:()=>now});
 assert.equal(r.state,'UNKNOWN');assert.equal(r.total,2);assert.equal(r.publicState,'UNKNOWN');assert.equal(r.source,'jayt_kv');
 assert.match(summary(r,{}),/nội bộ/);
 await assert.rejects(()=>checkDelivery({read:async()=>{throw Error('SHELF_HTTP_503')},readPack}),/503/);
 assert.throws(()=>inspectPack(packet,now-1),/FUTURE/);
 assert.throws(()=>inspectPack('invalid',now),/BAD_PACK/);
 assert.equal(await checkDelivery({read:async()=>true,readPack}),true);
 assert.equal(n,1);
});

test('Máy đo dùng đúng bản production khi tên miền chặn, không cấp quyền cho host tùy ý',async()=>{
 const base='https://abcdef98.jayt43-web.pages.dev',banId='abcdef98-1234-1212-1212-987654321abc';
 let calls=0;
 const read=async()=>{throw Error('SHELF_HTTP_403')};
 const fetchImpl=async(u,opts)=>{
  calls++;assert.equal(u,base+'/studio-api/studio/commerce/shelf/deals');assert.equal(opts.redirect,'error');
  assert.deepEqual(opts.headers,{Accept:'application/json'});
  return new Response(JSON.stringify(shelf([a,b])));
 };
 const go=(info)=>checkDelivery({read,production:{resolve:async()=>info,fetchImpl},clock:()=>now});
 const r=await go({base,banId});
 assert.equal(r.publicState,'PRODUCTION_DEPLOYMENT');assert.equal(r.domainHTTP,403);
 assert.equal(r.total,2);assert.ok(r.source.startsWith(base));
 for(const patch of [{banId:'invalid'},{base:'https://abcdef98.jayt-studio-preview.pages.dev'},{base:base.replace('abc','111')},{base:base+'@malicious.invalid'}]){
  await assert.rejects(go({base,banId,...patch}),/BAD_DEPLOYMENT/);
 }
 assert.equal(calls,1);
});
