import {compareQueue,readQueue} from './at-comparison.mjs';
import {analyzeCatalog} from './gtin-mpn-radar.mjs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {available} from '../lib/radar-cong-bo.mjs';
import {pairs} from '../lib/radar-mau.mjs';
import {current,labelFor,REPORT} from '../lib/radar-doi-chieu.mjs';
import {isValidProductUrl,rankCrossPlatformDeals,normPlatform} from '../lib/radar-gia-thuc.mjs';

const keys=['ke-deals','commerce','snapshot','lite','lite-chu'].flatMap(name=>['dl3ck','dl3k'].map(s=>'dung-san:'+name+':'+s));
const must=['id','name','platform','priceVnd','sourceUrl','goPath','cross_compare'];
export function unpack(raw){
 const cut=raw.indexOf('|'),stamp=Number(raw.slice(0,cut));
 if(cut!==13||!Number.isSafeInteger(stamp))throw Error('timestamp');
 const data=JSON.parse(gunzipSync(Buffer.from(raw.slice(cut+1),'base64'),{maxOutputLength:24*1024*1024}));
 if(!data.liveDealsCot){
  const rows=data.liveDeals||data.shelves?.flatMap(x=>x.items||[]);
  if(!Array.isArray(rows)||rows.length>20000)throw Error('rows');
  return {stamp,data,rows};
 }
 const {k,c,n}=data.liveDealsCot;
 if(!Number.isSafeInteger(n)||n<1||n>5000||k.length!==c.length||new Set(k).size!==k.length||!must.every(key=>k.includes(key))||c.some(col=>!Array.isArray(col)||col.length!==n))throw Error('columns');
 const rows=Array.from({length:n},(_,i)=>Object.fromEntries(k.map((key,j)=>[key,c[j][i]])));
 return {stamp,data,rows};
}
// Discovery only. Shared words and barcode-like numbers can never set a selling price.
function signals(d){
 const s=d.name.normalize('NFKC').toLowerCase();
 const ids=new Set(s.match(/\b(?:[a-z]{1,8}[-.]?\d{3,8}[a-z0-9-]{0,10}|\d{12,14})\b/g)||[]);
 for(const field of ['sku','mpn','barcode','productCode','modelCode','gtin','ean']){
  const id=String(d[field]??'').trim().toLowerCase();
  if(/^(?=.*\d)[a-z0-9][a-z0-9_.-]{3,39}$/.test(id))ids.add(id);
 }
 const title=s.replace(/[\p{P}\p{Z}]+/gu,' ').trim();
 if(title.length>=24)ids.add(title);
 return ids;
}
export function inventory(rows,now,queue=null){
 const platforms={},seen=new Set(),groups=new Map(),eligible=[];
 for(const d of rows){
  const p=normPlatform(d.platform);
  if(!p||typeof d.name!=='string'||!d.id||!Number.isSafeInteger(d.priceVnd)||d.priceVnd<=0||d.hiddenReason||d.hidden||seen.has(p+':'+d.id))continue;
  seen.add(p+':'+d.id);
  const entry=platforms[p]??={listings:0,productUrls:0,stockRecent:0};
  entry.listings++;
  if(!isValidProductUrl(d.sourceUrl,p))continue;
  entry.productUrls++;
  for(const key of signals(d)){
   if(!groups.has(key))groups.set(key,new Map());
   const group=groups.get(key);
   if(!group.has(p))group.set(p,new Set());
   group.get(p).add(d.id);
  }
  const at=Date.parse(d.stock_read_at);
  if(!(at<=now&&now-at<=900000&&d.stock_source===d.sourceUrl&&Number.isSafeInteger(d.stock_left)&&d.stock_left>0))continue;
  entry.stockRecent++;
  if(d.verifiedAt===d.stock_read_at&&d.verifiedBasis==='trang-san')eligible.push(d);
 }
 const cross=[...groups.values()].filter(m=>m.size>1);
 const audit=analyzeCatalog(rows,now);
 const discovery={gtinGroups:audit.gtinCandidates.length,mpnGroups:audit.mpnCandidates.length,byPlatform:audit.byPlatform};
 return {...(queue?{atVerifiedGroups:compareQueue(queue,rows,now).length}:{}),discovery,platforms,scanned:seen.size,candidateKeys:cross.length,rankable:rankCrossPlatformDeals(eligible,now).comparedGroups.length};
}
export function project(raw,report,now,active,queue=null){
 const {stamp,data,rows}=unpack(raw);
 const inventoryStats=data.liveDealsCot?inventory(rows,now,queue):{};
 if(stamp>now||now-stamp>3*3600000||!Number.isFinite(report?.at)||report.at>now||now-report.at>900000)return {inventoryStats,changed:0};
 const col=data.liveDealsCot?.c[data.liveDealsCot.k.indexOf('cross_compare')]||rows.map(d=>d?.cross_compare);
 let changed=0;
 for(const p of pairs){
  const r=report.items.find(x=>x.model===p.model);
  for(let i=0;i<rows.length;i++){
   if(rows[i]?.id!==p.c.id||col[i]?.kind!=='cung-mon')continue;
   const old=col[i].rows;
   if(!Array.isArray(old)||old.length!==1||old[0]?.go_path!==p.t.go)continue;
   const a=Date.parse(old[0].observed_at),b=Date.parse(old[0].expires_at);
   if(a<=now&&b>now&&b<=a+900000&&available(rows[i],now)&&available(active.get(p.c.id),now)&&
    !report.held?.[p.model]&&current(r,now)&&rows[i].priceVnd===r.c&&active.get(p.c.id).priceVnd===r.c&&old[0].price_vnd===r.t)continue;
   if(data.liveDealsCot)col[i]=null;else {delete rows[i].cross_compare;col[i]=null}
   changed++;
  }
  if(report.held?.[p.model]||!current(r,now)||r.until-now<60000||!active.has(p.c.id))continue;
  for(let i=0;i<rows.length;i++){
  if(rows[i]?.id!==p.c.id)continue;
  const d=rows[i],proof=active.get(p.c.id);
  if(!available(d,now)||!available(proof,now)||normPlatform(d.platform)!=='CellphoneS'||d.sourceUrl!==p.c.url||d.goPath!==p.c.go||d.priceVnd!==r.c||
    d.hiddenReason||d.outOfStock||d.inStock===false||proof.hiddenReason||proof.priceVnd!==r.c||
    proof.goPath!==p.c.go||proof.sourceUrl!==p.c.url||proof.cross_compare?.kind!=='cung-mon')continue;
  const cc=labelFor(p,r),row=proof.cross_compare.rows?.[0];
  if(row?.go_path!==p.t.go||row.price_vnd!==r.t||Date.parse(row.expires_at)!==r.until||Date.parse(row.observed_at)!==r.at)continue;
  if(col[i]&&col[i].kind!=='cung-loai'&&!col[i].rows?.every(x=>x.go_path===p.t.go&&Date.parse(x.observed_at)<r.at))continue;
  if(data.liveDealsCot)col[i]=cc;else d.cross_compare=cc;changed++;
  }
 }
 if(!changed)return {inventoryStats,changed};
 // A 1 ms revision invalidates the Worker's strict m.at > cached.at check.
 // Never re-date the underlying catalogue, observations, D1 updated_at or asOf.
 const next=(stamp+1)+'|'+gzipSync(JSON.stringify(data)).toString('base64');
 if(next.length>1400000||stamp>=now)throw Error('pack');
 return {inventoryStats,changed,next};
}
// Post-build comparisons must not split the four price packs produced in one transaction.
// CAS the exact payloads, since a label-only revision does not advance D1 updated_at.
const quartetSql=`WITH q(k,prior,revised) AS MATERIALIZED (
 VALUES (?,?,?),(?,?,?),(?,?,?),(?,?,?)
), ready AS MATERIALIZED (
 SELECT 1 WHERE EXISTS (SELECT 1 FROM health_state WHERE monitor=? AND checked_at=?)
 AND (SELECT COUNT(*) FROM q JOIN jayt_kv b ON b.key=q.k AND b.payload=q.prior
      WHERE b.source='worker/dung-san-group')=4
)
UPDATE jayt_kv SET payload=(SELECT revised FROM q WHERE q.k=jayt_kv.key)
 WHERE key IN (SELECT k FROM q) AND EXISTS (SELECT 1 FROM ready)`;
const quartetKeys=new Set(['commerce','ke-deals'].flatMap(s=>['dl3ck','dl3k'].map(v=>'dung-san:'+s+':'+v)));
async function reviseQuartet(query,batch,report){
 if(batch.length!==4 || batch.some(x=>!x.changed || !x.next))return 'partial-projection';
 if(new Set(batch.map(x=>x.raw.slice(0,13))).size!==1)return 'mixed-generation';
 const params=batch.flatMap(({key,raw,next})=>[key,raw,next]);
 params.push(REPORT,new Date(report.at).toISOString());
 if(Buffer.byteLength(JSON.stringify({sql:quartetSql,params}))>5700000)return 'oversize';
 const result=await query(quartetSql,...params);
 return result.meta?.changes===4?null:'conflict';
}
export async function attachToShelf(db,now,write=false){
 const query=async(s,...params)=>(await db.prepare(s).bind(...params).all());
 const report=JSON.parse((await query('SELECT details FROM health_state WHERE monitor=?',REPORT)).results[0]?.details||'{}');
 const records=(await query('SELECT id,payload FROM live_deals_multi WHERE id IN ('+pairs.map(()=>'?').join(',')+') AND observed_at>?',...pairs.map(p=>p.c.id),new Date(now-21600000).toISOString())).results;
 const active=new Map(records.map(x=>[x.id,JSON.parse(x.payload)]));
 const queue=process.env.AT_COMPARISON_FILE?readQueue(process.env.AT_COMPARISON_FILE,now):null;
 const summary=[],batch=[];
 for(const key of keys){
  const raw=(await query('SELECT payload FROM jayt_kv WHERE key=?',key)).results[0]?.payload;
  if(!raw){summary.push({key,error:'missing'});continue}
  let result;
  try{result=project(raw,report,now,active,queue)}catch{summary.push({key,error:'pack'});continue}
  const {inventoryStats,changed,next}=result;
  let saved=0;
  if(quartetKeys.has(key)){
   const record={key,changed,saved,...inventoryStats};
   summary.push(record);
   batch.push({key,raw,next,changed,record});
   if(write&&batch.length===4&&batch.some(x=>x.changed)){
    const error=await reviseQuartet(query,batch,report);
    if(error){for(const x of batch)x.record.error=error;return summary}
    for(const x of batch)x.record.saved=1;
   }
   continue;
  }
  if(write&&batch.length!==4)return summary;
  if(write&&changed){
   const out=await query('UPDATE jayt_kv SET payload=? WHERE key=? AND payload=? AND EXISTS (SELECT 1 FROM health_state WHERE monitor=? AND checked_at=?)',next,key,raw,REPORT,new Date(report.at).toISOString());
   saved=out.meta.changes;
  }
  summary.push({key,changed,saved,...inventoryStats});
 }
 return summary;
}
