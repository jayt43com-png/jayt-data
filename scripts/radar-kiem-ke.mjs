import {gunzipSync} from 'node:zlib';
import {appendFile,readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {rankCrossPlatformDeals,parseSourceTimeMs,evaluateObservation} from '../lib/radar-gia-thuc.mjs';
import {currentTikiOffer} from '../lib/radar-tiki.mjs';
import {sourceState} from '../lib/radar-nguon.mjs';

export const endpoint='https://jayt43.com/studio-api/studio/commerce/shelf/deals';
export function inspectShelf(body,now) {
 const {n,k,c}=body?.liveDealsCot??{};
 if(!Number.isSafeInteger(n)||n<1||n>10000||!Array.isArray(k)||!Array.isArray(c)||c.length!==k.length||
  k.length>250||new Set(k).size!==k.length||!k.every((f,i)=>typeof f==='string' && Array.isArray(c[i]) && c[i].length===n)||
  !['sourceUpdatedAt','priceVnd','platform','goPath','id'].every(f=>k.includes(f)))throw Error('SHELF_BAD_SHAPE');
 const rows=Array.from({length:n},(_,i)=>Object.fromEntries(k.map((f,j)=>[f,c[j][i]])));
 const {byShop,reasons,unknownPlatforms}=sourceState(rows,now);
 const {comparedGroups}=rankCrossPlatformDeals(rows,now);
 const shops=Object.values(byShop),count=f=>shops.reduce((n,p)=>n+p[f],0);
 const fresh=count('within15'), verified=count('verified'), groups=comparedGroups.length;
 const issues=[],asOf=parseSourceTimeMs(body.asOf);
 if(!Number.isFinite(asOf)||asOf>now)issues.push('UNKNOWN_SNAPSHOT_CLOCK');
 if(shops.some(p=>!p.total))issues.push('MISSING_PLATFORM');
 if(asOf<=now && now-asOf>900000)issues.push('STALE_SNAPSHOT');
 if(unknownPlatforms)issues.push('UNKNOWN_PLATFORM');
 if(!fresh)issues.push('NO_FRESH_SOURCE');
 if(!verified)issues.push('NO_VERIFIED_ITEM');
 if(!groups)issues.push('NO_COMPARABLE_GROUP');
 const codes={total:0,expired:0,staleOrMissingProof:0,copyCandidates:0};
 for(const d of rows){
  const v=d.best_coupon;if(!v)continue;
  codes.total++;
  if(!(parseSourceTimeMs(v.expires_at??v.expiresAt)>now)){codes.expired++;continue;}
  const at=parseSourceTimeMs(v.checked_at??v.source?.checkedAt);
  if(!(at<=now && now-at<=86400000) || v.du_can_cu!==true||v.chua_xac_nhan===true||v.eligible===false){codes.staleOrMissingProof++;continue;}
  const candidate=evaluateObservation({...d,coupon:{...v,discountVnd:v.discount_vnd}},now);
  if(candidate.eligible && candidate.normalized.couponAppliedVnd===v.discount_vnd && typeof v.code==='string' && v.code.trim() && !v.needs_save && v.offer_kind==='COPY_CODE' && d.price_after_coupon>0 && d.price_after_coupon===d.priceVnd-v.discount_vnd && v.discount_vnd>0) codes.copyCandidates++;
 }
 return {source:endpoint,observedAt:new Date(now).toISOString(),shelfAsOf:Number.isFinite(asOf)?new Date(asOf).toISOString():null,
  snapshotAgeMinutes:asOf<=now?Math.floor((now-asOf)/60000):null,state:issues.length?'HELD':'COMPARABLE',issues,
  total:n,fresh,verified,groups,directTiki:rows.filter(d=>currentTikiOffer(d,now)).length,groupsWithShipping:comparedGroups.filter(g=>g.shippingIncluded).length,byShop,reasons,unknownPlatforms,codes};
}
export async function readShelf(fetchImpl=fetch,clock=Date.now,origin=null){
 if(origin!==null&&!/^https:\/\/[a-f0-9]{8}\.jayt43-web\.pages\.dev$/.test(origin))throw Error('SHELF_BAD_ORIGIN');
 const target=origin?new URL(new URL(endpoint).pathname,origin).href:endpoint;
 const r=await fetchImpl(target,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/json'}});
 if(!r.ok||!r.body)throw Error('SHELF_HTTP_'+r.status);
 const buffers=[];let size=0;
 for await(const part of r.body){size+=part.byteLength;if(size>16*1024*1024)throw Error('SHELF_TOO_LARGE');buffers.push(part);}
 const report=inspectShelf(JSON.parse(Buffer.concat(buffers).toString('utf8')),clock());
 return {...report,source:target};
}

// Diagnostic only. Never treat the packed response as a successful public check.
export function inspectPack(payload, now) {
 if(typeof payload!=='string'||payload.length>2800000||!/^\d{13}\|H4sI[A-Za-z0-9+/=]+$/.test(payload))throw Error('SHELF_BAD_PACK');
 const built=Number(payload.slice(0,13));
 if(built>now)throw Error('SHELF_PACK_FUTURE');
 const bytes=gunzipSync(Buffer.from(payload.slice(14),'base64'),{maxOutputLength:16*1024*1024});
 const report=inspectShelf(JSON.parse(bytes.toString('utf8')),now);
 return {...report,source:'jayt_kv',publicState:'UNKNOWN',packedAt:new Date(built).toISOString()};
}
export async function inspectProduction({resolve,fetchImpl=fetch,clock=Date.now}){
 const {base,banId}=await resolve();
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(banId)||
    base!=='https://'+banId.slice(0,8)+'.jayt43-web.pages.dev')throw Error('SHELF_BAD_DEPLOYMENT');
 const verified=await readShelf(fetchImpl,clock,base);
 return {...verified,publicState:'PRODUCTION_DEPLOYMENT',domainHTTP:403};
}
export async function checkDelivery({read=readShelf,readPack,production,clock=Date.now}={}) {
 try{return await read()}catch(e){
  if(e.message!=='SHELF_HTTP_403')throw e;
  if(production){
   try{return await inspectProduction({clock,...production})}
   catch(error){if(!readPack)throw error}
  }
  if(!readPack)throw e;
  const pack=inspectPack(await readPack(),clock());
  return {...pack,packState:pack.state,state:'UNKNOWN',issues:['PUBLIC_HTTP_403',...pack.issues]};
 }
}
async function readPack(){
 const {d1Client}=await import('./price-feed-job.mjs');
 const db=(await readFile('wrangler.toml','utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query=d1Client({...process.env,CLOUDFLARE_DATABASE_ID:db});
 const result=await query("SELECT payload FROM jayt_kv WHERE key = ?",['dung-san:ke-deals:dl3ck']);
 return result.results?.[0]?.payload;
}

export function summary(health,scan) {
 const s=['## JayT43 · Radar giá','',
 '• Lượt quét (UTC) '+(scan?.at||'chưa xác nhận')+' · đối tác trả giá đúng món '+(scan?.theo_san?.Shopee?.khop_gia??'—')+' · chỉ có tin cộng đồng '+(scan?.postOnly??'—')+' · đang chờ '+(scan?.cho_gia??'—'),
 (health.publicState==='UNKNOWN'?'• Không xác nhận được kệ công khai (HTTP 403). Chỉ kiểm tra gói nội bộ (UTC) ':health.publicState==='PRODUCTION_DEPLOYMENT'?'• Đã đo qua bản production do Cloudflare xác nhận. Tên miền trả HTTP 403 cho máy đo (UTC) ':'• Dữ liệu khách xem (UTC) ')+(health.shelfAsOf||'chưa rõ')+' · đo lúc '+health.observedAt,
 '• Tiki đã khớp mã hàng, người bán, giá và tồn trong 15 phút · '+(health.directTiki??'—')+' món. Không dùng số này để xếp giá liên sàn.',
 '• '+health.state+' · '+health.fresh+'/'+health.total+' giá trong 15 phút · '+health.verified+' đủ bằng chứng · '+health.groups+' nhóm so sánh · '+health.groupsWithShipping+' nhóm có phí giao',
 '','|Sàn|Món|Mới nhất (phút)|Trong 15 phút|Đủ bằng chứng|Từ cộng đồng|','|---|---:|---:|---:|---:|---:|'];
 for(const [name,p] of Object.entries(health.byShop))s.push('|'+[name,p.total,p.minAgeMinutes??'—',p.within15,p.verified,p.community].join('|')+'|');
 return s.join('\n')+'\n';
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const runner=process.env.GITHUB_ACTIONS==='true'&&process.env.CLOUDFLARE_API_TOKEN_V3;
  const result=await checkDelivery(runner?{readPack,production:{resolve:async()=> (await import('./khach-thay.mjs')).timBanProduction()}}:{});
  if(result.publicState==='PRODUCTION_DEPLOYMENT')console.warn('::warning::SHELF_DOMAIN_HTTP_403 · measured canonical production deployment');
  if(result.publicState==='UNKNOWN'){
   console.error('::error::RADAR_SHELF_UNKNOWN SHELF_HTTP_403 · internal diagnostics only');
   process.exitCode=1;
  }
  if(process.env.GITHUB_STEP_SUMMARY){
   let scan;
   try{scan=JSON.parse(await readFile('state/out/radar-deal-soc.json','utf8'));if(scan.runId!==process.env.GITHUB_RUN_ID)scan=null;}catch{}
   await appendFile(process.env.GITHUB_STEP_SUMMARY,summary(result,scan));
   if(result.state==='HELD')console.log('::warning::RADAR_SHELF_HELD '+result.issues.join(','));
  }
  console.log(JSON.stringify(result));
 }catch(e){console.error('::error::RADAR_SHELF_UNKNOWN '+(/^SHELF_/.test(e.message)?e.message:'READ_FAILED'));process.exitCode=1}
}
