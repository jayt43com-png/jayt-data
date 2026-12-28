import {pairs} from './radar-mau.mjs';
import {readTikiOffer} from './radar-tiki.mjs';
import {MAX_SOURCE_AGE_MS,rankCrossPlatformDeals,strictNonNegInt} from './radar-gia-thuc.mjs';

export const REPORT='radar-cung-mon-v1';
const schema='https://schema.org/';
const eq=(a,b)=>typeof a==='string'&&a.trim()===b;
function product(html){
 const rows=[];
 for(const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  let data;
  try{data=JSON.parse(match[1])}catch{continue}
  for(const p of (Array.isArray(data)?data:data?.['@graph']||[data]))if(p?.['@type']==='Product')rows.push(p);
 }
 if(rows.length!==1)throw Error('product');
 return rows[0];
}
function check(ok,why){if(!ok)throw Error(why)}
function validOffer(p,expected,brand,seller,now){
 const o=p.offers;
 check(p.name===expected.title&&p.brand?.name===brand&&String(p.sku)===(expected.sellerSku||expected.sku),'sku');
 check(o?.['@type']==='Offer'&&o.seller?.name===seller&&o.priceCurrency==='VND'&&o.url===expected.url.split('?')[0],'seller');
 check([p.itemCondition,o.itemCondition].filter(x=>x!=null).length>0&&[p.itemCondition,o.itemCondition].every(x=>x==null||x===schema+'NewCondition'),'condition');
 check(o.availability===schema+'InStock','stock');
 check(!o.priceValidUntil||Date.parse(o.priceValidUntil)>now,'expiry');
 const price=strictNonNegInt(o.price);
 check(price>0&&o.lowPrice==null&&o.highPrice==null,'price');
 return price;
}
// The seller SKU condition was reviewed in Tiki Product JSON-LD. Only query its public seller API on the clock.
// The marketplace SKU and seller SKU are separate identifiers.
export function compare(p,docs,now){
 const {c,t}=p;
 let cp,tp;
 try{cp=product(docs.c.body)}catch{throw Error('c-product')}
 if(docs.t)try{tp=product(docs.t.body)}catch{throw Error('t-product')}
 const left=validOffer(cp,c,p.brand,'CELLPHONES',now);
 let api;try{api=JSON.parse(docs.api.body)}catch{throw Error('api-json')}
 const obs=readTikiOffer(t.url,docs.api.body);
 check(tp||(pairs.includes(p)&&t.condition==='NewCondition'&&api.is_used!==true&&api.current_seller?.is_used!==true&&[api.condition,api.current_seller?.condition].every(x=>x==null||x==='new')),'condition');
 const right=tp?validOffer(tp,t,p.brand,t.seller,now):api.price;
 check(obs.offerKey&&obs.inStock&&obs.price===right&&api.current_seller?.id===t.sid&&api.current_seller.name===t.seller&&api.current_seller.sku===t.sellerSku,'tiki-stock-price');
 check(api.sku===t.sku&&api.name===t.title&&api.brand?.name===p.brand,'tiki-sku');
 const opts=api.configurable_options??[];
 const model=(api.specifications??[]).flatMap(x=>x.attributes||[]).filter(a=>a.code==='item_model_number');
 check(t.option?opts.length===1&&opts[0].values?.length===1&&opts[0].values[0].label===t.option&&model.every(a=>eq(a.value,p.model))
 :opts.length===0&&model.length===1&&eq(model[0].value,p.model),'variant');
 const stamp=Math.min(docs.c.at,docs.t?.at??docs.api.at,docs.api.at);
 check(Object.values(docs).every(x=>Number.isSafeInteger(x.at)&&x.at<=now&&x.at>=now-MAX_SOURCE_AGE_MS)&&Math.max(docs.c.at,docs.t?.at??docs.api.at,docs.api.at)-stamp<=120000,'age');
 const row=(platform,src,priceVnd,at)=>({platform,productCode:p.brand+' '+p.model,variant:p.variant,unit:'chiếc',qty:1,condition:'new',
  sourceUrl:src.url,goPath:src.go,currency:'VND',priceVnd,inStock:true,basis:'trang-san',stock_read_at:at,sourceUpdatedAt:at});
 const result=rankCrossPlatformDeals([row('CellphoneS',c,left,docs.c.at),row('Tiki',t,right,Math.min(docs.api.at,docs.t?.at??docs.api.at))],now);
 check(result.comparedGroups.length===1,'rank');
 const deadline=Math.min(stamp+MAX_SOURCE_AGE_MS,...[cp,tp].filter(Boolean).map(d=>d.offers.priceValidUntil?Date.parse(d.offers.priceValidUntil):Infinity));
 return {model:p.model,at:stamp,until:deadline,c:left,t:right};
}
async function read(url,fetchImpl,clock,html){
 const start=clock();
 let res;
 // Manual mode works in both runtimes. Reject all 3xx without following any location.
 try{res=await fetchImpl(url,{redirect:'manual',headers:{Accept:html?'text/html':'application/json','Accept-Language':'vi-VN,vi;q=0.9'},signal:AbortSignal.timeout(11000)})}
 catch(e){throw Error(e?.name==='TimeoutError'?'timeout':'connect')}
 if(res.status!==200){await res.body?.cancel();throw Error('http-'+res.status)}
 check(!res.redirected&&(!res.url||res.url===url),'redirect');
 const age=strictNonNegInt(res.headers.get('age')??0),date=Date.parse(res.headers.get('date'));
 // HTTP Date can be a few seconds ahead. Never stamp a quote after request start.
 check(age!=null&&age<900&&Number.isFinite(date)&&date<=clock()+5000,'clock');
 const at=Math.min(start-age*1000,date);
 const reader=res.body.getReader(),decoder=new TextDecoder();let body='',n=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done){body+=decoder.decode();break}
   n+=value.length;check(n<=2400000,'size');
   body+=decoder.decode(value,{stream:true});
  }
 }finally{await reader.cancel().catch(()=>{})}
 return {body,at};
}
export async function scan(p,fetchImpl=fetch,clock=Date.now){
 const {t,c}=p;
 const load=async(name,url,html)=>{
  try{return await read(url,fetchImpl,clock,html)}
  catch(e){
   const code=String(e?.message);
   const kind=/^(?:http-\d{3}|redirect|clock|size|timeout|connect)$/.test(code)?code:
    e?.name==='TimeoutError'?'timeout':e?.name==='TypeError'?'transport':'read';
   throw Error(name+'-'+kind);
  }
 };
 const results=await Promise.allSettled([load('c',c.url,true),
  load('api','https://tiki.vn/api/v2/products/'+t.id+'?spid='+t.spid,false)]);
 const failures=results.filter(x=>x.status==='rejected');
 if(failures.length)throw (failures.find(x=>/http-(429|403)$/.test(x.reason.message))||failures[0]).reason;
 const [a,d]=results.map(x=>x.value);
 return compare(p,{c:a,api:d},clock());
}
export function current(r,now){
 return !!(r&&pairs.some(p=>p.model===r.model)&&Number.isSafeInteger(r.at)&&r.at<=now&&Number.isSafeInteger(r.until)&&r.until>now&&
  r.until<=r.at+MAX_SOURCE_AGE_MS&&[r.c,r.t].every(v=>Number.isSafeInteger(v)&&v>=5000&&v<=30000000));
}
export function labelFor(p,r){
 return {kind:'cung-mon',rows:[{platform:'Tiki',title:p.t.title,go_path:p.t.go,price_vnd:r.t,observed_at:new Date(r.at).toISOString(),expires_at:new Date(r.until).toISOString()}]};
}
