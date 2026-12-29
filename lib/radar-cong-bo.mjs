import {pairs} from './radar-mau.mjs';
import {REPORT,scan,current,labelFor} from './radar-doi-chieu.mjs';

const aff=(url,campaign)=>'https://go.isclix.com/deep_link/7056405346456083290/'+campaign+'?url='+encodeURIComponent(url);
export function available(d,now){
 if(!d||d.hidden||d.hiddenReason||d.inStock===false||d.outOfStock||d.out_of_stock||d.het_hang||d.con_hang===false||
    ['out_of_stock','sold_out','discontinued'].includes(d.status)||String(d.status_discount)==='0')return false;
 if(d.stock_left!=null&&!/^[1-9][0-9]*$/.test(String(d.stock_left)))return false;
 return [d.expiresAt,d.expires_at,d.het_han].every(x=>x==null||Date.parse(x)>now);
}
export function tikiAlias(p){
 return {id:'tiki:tiki.vn:62_'+p.t.spid,platform:'Tiki',name:p.t.title,goPath:p.t.go,
  route:{destination_url:p.t.url,aff_link:aff(p.t.url,'4348614231480407268')}};
}
const aliasSql=`INSERT INTO resolver_links(id,expires_at,payload) VALUES(?,?,?)
 ON CONFLICT(id) DO UPDATE SET expires_at=excluded.expires_at
 WHERE resolver_links.expires_at<? AND json_extract(resolver_links.payload,'$.route.aff_link')=json_extract(excluded.payload,'$.route.aff_link')
 AND json_extract(resolver_links.payload,'$.route.destination_url')=json_extract(excluded.payload,'$.route.destination_url')`;
const updateSql=`UPDATE live_deals_multi SET payload=json_set(payload,'$.cross_compare',json(?))
 WHERE id=? AND platform='CellphoneS' AND payload=? AND observed_at>? AND observed_at<=?`;
export async function publish(db,observed,errors,now){
 const iso=new Date(now).toISOString(),cut=new Date(now-6*3600000).toISOString();
 const marks=pairs.map(()=>'?').join(',');
 const rows=(await db.prepare('SELECT id,payload,observed_at FROM live_deals_multi WHERE id IN ('+marks+')').bind(...pairs.map(p=>p.c.id)).all()).results;
 const aliases=[],held={...errors},ok=[];
 for(const p of pairs){
  const r=observed.find(x=>x.model===p.model);
  if(!current(r,now))continue;
  const row=rows.find(x=>x.id===p.c.id);
  let d;try{d=JSON.parse(row?.payload)}catch{}
  if(!available(d,now)||d.priceVnd!==r.c||d.id!==p.c.id||d.platform!=='CellphoneS'||d.goPath!==p.c.go||d.sourceUrl!==p.c.url||
    d.route?.destination_url!==p.c.url||d.route?.aff_link!==aff(p.c.url,'6259155740535091857')||
    d.hidden||d.hiddenReason||d.inStock===false||d.outOfStock||d.out_of_stock||
    !(Date.parse(row.observed_at)>now-21600000&&Date.parse(row.observed_at)<=now)||
    [d.expires_at,d.expiresAt,d.het_han].some(t=>t!=null&&!(Date.parse(t)>now))){held[p.model]='shelf';continue}
  // Reuse only the already approved exact merchant destination, with the same key as the live shelf.
  const {id,platform,goPath,name,route}=d;
  for(const link of [tikiAlias(p),{id,platform,goPath,name,route}])
   aliases.push(db.prepare(aliasSql).bind('go:'+link.goPath,new Date(now+604800000).toISOString(),JSON.stringify(link),new Date(now+259200000).toISOString()));
  ok.push({p,r,row,d});
 }
 if(aliases.length)await db.batch(aliases);
 const proofs=ok.flatMap(({p})=>['go:'+p.t.go,'go:'+p.c.go]);
 const resolved=proofs.length?(await db.prepare('SELECT id,payload FROM resolver_links WHERE expires_at>? AND id IN ('+proofs.map(()=>'?').join(',')+')').bind(new Date(now+900000).toISOString(),...proofs).all()).results:[];
 const writes=[],items=[];
 for(const {p,r,row,d} of ok){
  if(![tikiAlias(p),d].every(x=>{
   let a;try{a=JSON.parse(resolved.find(y=>y.id==='go:'+x.goPath)?.payload)}catch{return false}
   return a.goPath===x.goPath&&a.route?.destination_url===x.route.destination_url&&a.route?.aff_link===x.route.aff_link;
  })){held[p.model]='route';continue}
  items.push(r);
  // Never replace the main feed's price or time. A cached comparison expires independently.
  if(r.c===d.priceVnd&&(!d.cross_compare||d.cross_compare.kind==='cung-loai'||
      d.cross_compare.rows?.every(x=>x.go_path===p.t.go&&Date.parse(x.observed_at)<r.at))){
   writes.push(db.prepare(updateSql).bind(JSON.stringify(labelFor(p,r)),p.c.id,row.payload,cut,iso));
  }
 }
 const report={at:now,items,held};
 writes.push(db.prepare(`INSERT INTO health_state(monitor,lease_token,lease_until,details,checked_at) VALUES(?,NULL,0,?,?)
 ON CONFLICT(monitor) DO UPDATE SET details=excluded.details,checked_at=excluded.checked_at WHERE health_state.checked_at<excluded.checked_at`).bind(REPORT,JSON.stringify(report),iso));
 const result=await db.batch(writes);
 return {...report,attached:result.slice(0,-1).reduce((n,x)=>n+(x.meta?.changes||0),0)};
}
export async function refreshRadar(db,cool={},clock=Date.now,read=scan,onHttpPause=null){
 if([cool.Tiki,cool.CellphoneS].some(t=>t>clock()))return {paused:true};
 const previous=await db.prepare('SELECT details FROM health_state WHERE monitor=?').bind(REPORT).all();
 const prev=JSON.parse(previous.results?.[0]?.details||'{}');
 if(Object.values(prev.held||{}).some(s=>s!=='t-http-403'&&/http-(429|403)$/.test(s))&&prev.at<=clock()&&prev.at>clock()-7200000)return onHttpPause?onHttpPause(prev):{paused:true};
 const observed=[],errors={};
 for(const p of pairs){
  try{observed.push(await read(p,fetch,clock))}
  catch(e){
   const code=String(e?.message);
   errors[p.model]=/^(?:(?:api|c|t)-)?(?:http-\d{3}|sku|stock|age|product|price|clock|seller|condition|expiry|variant|rank|size|tiki-sku|tiki-stock-price|redirect|timeout|connect|read|transport|json)$/.test(code)?code:'unavailable';
   if(/http-(429|403)$/.test(code))break;
  }
 }
 return publish(db,observed,errors,clock());
}
