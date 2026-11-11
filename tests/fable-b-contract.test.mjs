import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot,validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type:'json'};
globalThis.fetch=()=>{throw Error('REAL_NETWORK_FORBIDDEN');};
const dir=new URL('../fixtures/fable-b/',import.meta.url);
const load=async name=>JSON.parse(await readFile(new URL(name,dir),'utf8'));
const fixtures=await Promise.all((await readdir(dir)).filter(n=>/^v2-31[1-8]-.*\.json$/.test(n)).sort().map(load));
const build=(f,input=f.full_data)=>buildSnapshot(input,{now:f.now,allowFixtures:true,...(f.communityMinimum ? {communityMinimum:f.communityMinimum} : {})});
function target(f,s) {
 if(f.target==='snapshot') return s;
 if(f.target==='detail') return s.productDetails.find(r=>r.itemId==='shopee:TESTONLY-shopee-0');
 return s.shelves.find(r=>r.id===(f.target==='cinema'?'danang-cinemas':'deals')).items[0];
}
function absent(output,key) {
 assert.ok(output,'Bản ghi vẫn hiện, chỉ bỏ trường thiếu');
 // V1 root index under50k always exists; absence means no eligible IDs.
 if(key==='under50k') assert.deepEqual(output[key],[]);
 else assert.equal(Object.hasOwn(output,key),false,key+' phải vắng mặt');
}
function full(f,s,key) {const out=target(f,s);assert.ok(out);assert.deepEqual(out[key],f.expected[key]);}
function missing(f,key) {
 const i=structuredClone(f.full_data);
 if(key==='under50k') for(const r of i.catalog.records) delete r.discountEvidence;
 else if(['rating','sold','freeship'].includes(key)) {
  const r=i.catalog.records[0];
  for(const k of key==='rating'?['rating_avg','rating']:[key]) {
   delete r[k];delete r.marketplaceEvidence?.[k];delete r.fieldEvidence[k];delete r.fieldEvidence['marketplaceEvidence.'+k];
  }
 } else if(key==='price_series') i.catalog.priceObservations=[];
 else if(key==='community') delete i.communityCounts;
 else if(key==='poster') delete i.imageRegistry;
 else if(key==='next_showtime') for(const r of i.entertainment.films) {r.showtimes=[];r.nextShowtimes=[];}
 else if(key==='rating_age') for(const r of i.entertainment.films) {delete r.age_rating;delete r.rating_age;}
 else for(const r of i.catalog.records) {delete r[key];delete r.fieldEvidence?.[key];}
 return i;
}
function boundary(f,key) {
 const i=structuredClone(f.full_data);
 if(key==='under50k') i.catalog.records=i.catalog.records.slice(0,7);
 else if(['rating','sold','freeship'].includes(key)) {
  const r=i.catalog.records[0],value=key==='freeship'?false:key==='rating'?5:0;
  for(const k of key==='rating'?['rating_avg','rating']:[key]) {
   r[k]=value;r.marketplaceEvidence[k]=value;r.fieldEvidence[k].value=value;r.fieldEvidence['marketplaceEvidence.'+k].value=value;
  }
  return {input:i,expected:value};
 } else if(key==='price_series') i.catalog.priceObservations=i.catalog.priceObservations.slice(0,6);
 else if(key==='community') i.communityCounts.rows[0].total=19;
 else if(key==='poster') i.imageRegistry.images[0].rights.expiresAt=new Date(f.now).toISOString();
 else if(key==='next_showtime') {i.entertainment.films[0].showtimes=[new Date(f.now).toISOString()];return {input:i,expected:new Date(f.now).toISOString()};}
 else if(key==='rating_age') i.entertainment.films[0].age_rating=i.entertainment.films[0].rating_age='unknown';
 else return {input:missing(f,key)};
 return {input:i};
}
// V2-311 evidence is derived from sourced list-price evidence (never copied from a record field):
// missing evidence means the deal is dropped from the shelf, not shown with level "none".
const evidenceFixture=fixtures.find(r=>r.taskId==='V2-311');
const noListPrice=input=>{const i=structuredClone(input);for(const r of i.catalog.records) {delete r.discountEvidence;delete r.listingPrice;delete r.discountEvidenceState;}return i;};
const dealsOf=(f,input,diagnostics)=>buildSnapshot(input,{now:f.now,allowFixtures:true,evidenceDiagnostics:diagnostics}).shelves.find(r=>r.id==='deals').items;
test('V2-311 evidence_level: đủ dữ liệu -> bậc original, nhãn khớp từng số',()=>{
 const [item]=dealsOf(evidenceFixture,evidenceFixture.full_data);
 assert.equal(item.evidence_level,evidenceFixture.expected.evidence_level);
 assert.equal(item.price_original,200000);
 assert.ok(item.evidence_label.includes('100.000') && item.evidence_label.includes('200.000'));
 assert.notEqual(item.evidence_level,'none');
});
test('V2-311 evidence_level: thiếu giá niêm yết có nguồn -> món bị loại khỏi kệ deals',()=>{
 assert.deepEqual(dealsOf(evidenceFixture,noListPrice(evidenceFixture.full_data)),[]);
});
test('V2-311 evidence_level: nhiều món lỗi -> không món nào lên kệ với bậc none',()=>{
 const i=noListPrice(evidenceFixture.full_data);
 i.catalog.records=Array.from({length:40},(_,n)=>({...structuredClone(i.catalog.records[0]),id:`TESTONLY-invalid-${n}`}));
 for(const item of dealsOf(evidenceFixture,i)) assert.notEqual(item.evidence_level,'none');
 assert.equal(dealsOf(evidenceFixture,i).length,0);
});
for(const f of fixtures) for(const key of f.fields) {
 if(f.taskId==='V2-311' && key==='evidence_level') continue;
 // V2-312 is implemented: contract lives in tests/deal-coupon-matcher.test.mjs and the V2-312 cases of tests/site-snapshot.test.mjs (real coupon feed shape).
 if(f.taskId==='V2-312') continue;
 const props=f.target==='snapshot'?schema.properties:f.target==='detail'?schema.$defs.productDetail.properties:schema.$defs.item.properties;
 const skip=Object.hasOwn(props,key)?false:`${f.taskId}: ${key} chưa được triển khai trong schema snapshot`;
 test(`${f.taskId} ${key}: đủ dữ liệu -> đúng giá trị snapshot`,{skip},()=>full(f,build(f),key));
 test(`${f.taskId} ${key}: thiếu nguồn -> trường vắng mặt`,{skip},()=>{
  assert.deepEqual(f.missing_data[key],missing(f,key));absent(target(f,build(f,f.missing_data[key])),key);
 });
 test(`${f.taskId} ${key}: biên dữ liệu -> đúng hợp đồng`,{skip},()=>{
  const {input,expected}=boundary(f,key),out=target(f,build(f,input));
  if(expected!==undefined) assert.deepEqual(out[key],expected);else absent(out,key);
 });
 test(`${f.taskId} ${key}: nhiều dữ liệu lỗi -> không bịa hoặc chặn snapshot`,{skip},()=>{
  const i=missing(f,key);
  if(key==='price_series') i.catalog.priceObservations=Array.from({length:40},(_,n)=>({fixtureOnly:true,source:'fixture',observed_at:new Date(f.now-n).toISOString(),price_vnd:-1}));
  else if(key==='community') i.communityCounts={as_of:new Date(f.now).toISOString(),rows:Array.from({length:40},()=>({coupon_id:'missing',type:'copy_code',day:'invalid',total:-1}))};
  else if(key==='under50k') i.catalog.records=Array.from({length:40},(_,n)=>({...i.catalog.records[0],id:`TESTONLY-invalid-${n}`}));
  else if(['rating','sold','freeship'].includes(key)) i.catalog.records=Array.from({length:40},()=>structuredClone(i.catalog.records[0]));
  else if(f.target==='cinema') {
   if(key==='poster') i.imageRegistry={schema:'jayt-image-registry-v1',images:Array.from({length:40},(_,n)=>({id:`TESTONLY-invalid-${n}`,fixtureOnly:true,permission:''}))};
   else i.entertainment.films=Array.from({length:40},()=>structuredClone(i.entertainment.films[0]));
  }
  absent(target(f,build(f,i)),key);
 });
}
test('fixture: mọi JSON có cờ cách ly -> không trộn dữ liệu thật',async()=>{
 for(const name of (await readdir(dir)).filter(n=>n.endsWith('.json'))) {const data=await load(name);assert.equal(data.fixtureOnly,true,name);assert.throws(()=>buildSnapshot(data,{now:fixtures[0].now}),/SNAPSHOT_FIXTURE_FORBIDDEN/);}
 for(const f of fixtures) {assert.equal(f.source,'fixture');assert.ok(Number.isFinite(Date.parse(f.observed_at)));assert.equal(f.full_data.fixtureOnly,true);for(const i of Object.values(f.missing_data)) assert.equal(i.fixtureOnly,true);}
});
test('fixture: cờ ở gốc hoặc lồng sâu -> builder thật từ chối',()=>{
 assert.equal(buildSnapshot({},{now:fixtures[0].now}).fixtureOnly,false);
 for(const f of fixtures) for(const input of [f.full_data,...Object.values(f.missing_data)]) {
  const nested=structuredClone(input);delete nested.fixtureOnly;
  for(const i of [input,nested]) for(const options of [{now:f.now},{now:f.now,allowFixtures:false}]) assert.throws(()=>buildSnapshot(i,options),/SNAPSHOT_FIXTURE_FORBIDDEN/);
 }
});
test('fixture: snapshot mẫu -> cổng thật từ chối và reader xóa dữ liệu',()=>{
 for(const f of fixtures) {
  const s=build(f);assert.equal(s.fixtureOnly,true);const options={now:f.now,links:f.full_data.links??[],...(f.communityMinimum ? {communityMinimum:f.communityMinimum} : {})};
  assert.equal(validateSnapshot(s,schema,{...options,allowFixtures:true}).status,'PASS');
  assert.equal(validateSnapshot(s,schema,options).status,'FAIL');
  const visible=currentSnapshot(s,options);assert.ok(visible.shelves.every(r=>r.items.length===0));assert.deepEqual(visible.under50k,[]);assert.equal(Object.hasOwn(visible,'community'),false);assert.deepEqual(visible.productDetails,[]);
 }
});
test('hợp đồng: cố ý làm sai sold đầu ra -> test bắt được lỗi',()=>{
 const f=fixtures.find(r=>r.taskId==='V2-314'),s=build(f);target(f,s).sold++;
 assert.throws(()=>full(f,s,'sold'),assert.AssertionError);
});
