import {pairs} from '../lib/radar-mau.mjs';
import {currentTikiOffer} from '../lib/radar-tiki.mjs';
import {readFileSync,lstatSync} from 'node:fs';
import {urlCode} from './at-url-coverage.mjs';
import {normPlatform,evaluateEligibility,isValidGtin} from './gtin-mpn-radar.mjs';
import {rankCrossPlatformDeals,buildVariantKey} from '../lib/radar-gia-thuc.mjs';

const reviewed=new Map(pairs.map(({c})=>['CellphoneS:'+c.id.split(':').at(-1),c]));
const MAX=256, TTL=900000;
export const QUEUE='comparison-v1.json';
const allowed=/^(?:Shopee:322_|Lazada:476_|Tiki:62_|TikTok:|CellphoneS:3049_)[1-9]\d{0,23}$/;
const fresh=(at,now)=>Number.isSafeInteger(at)&&at<=now&&now-at<=TTL;
export function readQueue(path,now=Date.now()){
 try {
  const st=lstatSync(path);
  if(!st.isFile()||st.size>256*1024)return null;
  const q=JSON.parse(readFileSync(path,'utf8'));
  if(q?.version===1&&Array.isArray(q.groups)&&q.groups.length<=MAX&&Array.isArray(q.rows)&&q.rows.length<=MAX&&
    Number.isSafeInteger(q.at)&&q.at<=now&&now-q.at<86400000&&q.groups.every(g=>Array.isArray(g)&&g.length>=2&&g.length<=5&&g.every(id=>typeof id==='string'&&allowed.test(id))))return q;
 }catch{}
 return null;
}
export function targets(q){return new Set(q?.groups.flat()||[])}
function clean(key,raw){
 if(typeof raw!=='string'||raw.length>512||raw.includes('#')||raw.includes('\\'))return null;
 const [p,id]=key.split(':');
 if(!allowed.test(key))return null;
 if(p==='CellphoneS')return reviewed.get(key)?.url===raw?raw:null;
 if(urlCode(p,id,raw)!=='I')return null;
 const u=new URL(raw);
 for(const k of u.searchParams.keys()){
  if(p==='Tiki'&&k==='spid')continue;
  if(!/^utm_(source|medium|campaign|content|term)$/.test(k))return null;
 }
 if(p!=='Tiki')u.search='';
 if(/@|%40|%3[fFdD]|%26|%23|%2[fF]/.test(u.pathname))return null;
 return u.href.length<=320?u.href:null;
}
function validPrice(price){return Number.isSafeInteger(price)&&price>=10000&&price<=30000000}
export function capture(wanted,domain,id,row,now){
 const p=normPlatform(domain),key=p+':'+id;
 if(!wanted.has(key)||row.domain&&normPlatform(row.domain)!==p||row.currency!=null&&row.currency!=='VND'||
   ['sold_out','discontinued','out_of_stock'].includes(row.status)||row.in_stock===false||row.has_inventory===false||row.out_of_stock||row.stock_left!=null&&!(Number(row.stock_left)>0)||
   row.status_discount!=null&&String(row.status_discount)==='0'||row.price_min!=null||row.price_max!=null)return null;
 const url=clean(key,row.url);
 const value=p==='Shopee'?row.price:p==='TikTok'?row.price_vnd:row.discount;
 if(!url||!/^[1-9]\d*$/.test(String(value))||!validPrice(Number(value)))return null;
 if((p==='Tiki'||p==='Lazada'||p==='CellphoneS')&&(!/^[1-9]\d*$/.test(String(row.price))||!Number.isSafeInteger(Number(row.price))||
     Number(value)>Number(row.price)||Number(value)*100<Number(row.price)*10))return null;
 return [key,url,Number(value),now];
}
export function tracker(wanted){
 const seen=new Map();
 return {
  add(domain,id,row,at){
   const key=normPlatform(domain)+':'+id;
   if(!wanted.has(key)||seen.size>=32&&!seen.has(key))return;
   seen.set(key,seen.has(key)?null:capture(wanted,domain,id,row,at));
  },
  finish(){const rows=[...seen.values()].filter(Boolean);return rows.length?{comparisonV1:rows}:{}}
 };
}
function checked(row,now){
 if(!Array.isArray(row)||row.length!==4)return false;
 const [key,url,price,at]=row;
 return typeof key==='string'&&allowed.test(key)&&typeof url==='string'&&clean(key,url)===url&&validPrice(price)&&fresh(at,now);
}
export function buildQueue(review,observations,now){
 const groups=[],ids=new Set(),rows=[],seen=new Set();
 // The existing reviewed pairs seed discovery even when their titles have no extractable specs.
 const seeds=pairs.map(({c,t})=>({ids:['CellphoneS:'+c.id.split(':').at(-1),'Tiki:62_'+t.spid],onePerPlatform:true,sameVariantHint:true}));
 for(const g of [...seeds,...review]){
  if(!g.onePerPlatform||!g.sameVariantHint)continue;
  const keys=g.ids.filter(id=>allowed.test(id)&&(!id.startsWith('CellphoneS:')||reviewed.has(id)));
  if(groups.length>=MAX)break;
  if(keys.length<2||keys.length>5||ids.size+keys.length>MAX)continue;
  const set=JSON.stringify([...keys].sort());
  if(seen.has(set))continue;
  seen.add(set);
  groups.push(keys);
  keys.forEach(id=>ids.add(id));
 }
 const byId=new Map();
 for(const row of observations){
  if(!ids.has(row?.[0]))continue;
  byId.set(row[0],byId.has(row[0])||!checked(row,now)?null:row);
 }
 for(const row of byId.values())if(row)rows.push(row);
 return {version:1,at:now,groups,rows};
}

// Never use feed price as verification. Match only a separately proven seller offer in this pack.
export function compareQueue(queue,shelf,now){
 if(!queue||!fresh(queue.at,now))return [];
 const byUrl=new Map(),byKey=new Map(),result=new Map();
 for(const d of shelf)if(d?.sourceUrl)byUrl.set(d.sourceUrl,byUrl.has(d.sourceUrl)?null:d);
 for(const row of queue.rows){
  if(!checked(row,now))continue;
  const [key,url,price,readAt]=row,d=byUrl.get(url);
  if(byKey.has(key)){byKey.set(key,null);continue}
  byKey.set(key,null);
  if(!d||typeof d.id!=='string'||d.id.split(':').at(-1)!==key.split(':')[1]||['sold_out','discontinued'].includes(d.status)||
    d.platform==='Tiki'&&!currentTikiOffer(d,now)||
    d.platform==='CellphoneS'&&(reviewed.get(key)?.sku!==d.sku||reviewed.get(key)?.id!==d.id)||d.platform!==key.split(':')[0]||d.priceVnd!==price||!evaluateEligibility(d,now).eligible||
    !(Date.parse(d.verifiedAt)>=readAt)||d.verifiedPriceVnd!=null&&d.verifiedPriceVnd!==price||
    d.coupon||d.price_after_coupon!=null||d.priceFixedCarried||d.currency!=='VND'||d.inStock!==true)continue;
  const gtin=String(d.gtin??d.ean??'');
  if(!isValidGtin(gtin)||[d.gtin,d.ean,d.barcode,d.upc,d.productCode].some(v=>v!=null&&String(v)!==gtin)||
     !buildVariantKey(d)||[d.variant,d.unit,d.condition].some(x=>typeof x!=='string'||/[/:?@#]/.test(x)))continue;
  byKey.set(key,{...d,productCode:gtin});
 }
 for(const group of queue.groups){
  const offers=group.map(id=>byKey.get(id)).filter(Boolean);
  if(offers.length<2||new Set(offers.map(d=>d.platform)).size!==offers.length||
    new Set(offers.map(d=>JSON.stringify([d.productCode,d.variant,d.unit,d.qty,d.condition]))).size!==1)continue;
  for(const g of rankCrossPlatformDeals(offers,now).comparedGroups)result.set(JSON.stringify(g.offers.map(x=>x.sourceUrl).sort()),g);
 }
 return [...result.values()];
}
