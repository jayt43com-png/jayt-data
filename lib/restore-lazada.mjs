import {createHash} from 'node:crypto';
import {khoaTrung,laTenRac,lamSachTen} from './lam-sach-deal.mjs';
import {ganLoai} from './loai-hang.mjs';
import {MUC_TIEU} from './snapshot-size-budget.mjs';
import rules from '../config/campaign-permissions.json' with {type:'json'};

const DAY = 86400000;
const safe = u => u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.hash;
function parse(row,now,blocked) {
 const x=JSON.parse(row.payload), a=JSON.parse(row.alias), d=x.discountEvidence, key=/^lazada:([1-9]\d*)$/.exec(x.id);
 if (!key || x.fixtureOnly || a.fixtureOnly || x.route?.fixtureOnly || a.route?.fixtureOnly || x.out_of_stock || x.in_stock===false || x.has_inventory===false || (x.currency && x.currency!=='VND') || x.platform!=='Lazada' || blocked[x.id] || x.hidden || x.hiddenReason || x.outOfStock || x.inStock===false ||
     x.stock_left!=null && !(+x.stock_left>0) || x.status && x.status!=='AVAILABLE' || !x.name || laTenRac(x.name)) return;
 const obs=Date.parse(x.observedAt), src=Date.parse(x.sourceUpdatedAt);
 if (!(src<=now && obs<=now && Math.min(src,obs)>now-DAY && Date.parse(row.valid_to)>now) ||
     !Number.isSafeInteger(x.priceVnd) || x.priceVnd<=0 || d?.basis!=='SAME_LISTING_SAME_OBSERVATION' ||
     d.salePrice!==x.priceVnd || d.sourceUrl!==x.sourceUrl || Date.parse(d.observedAt)!==obs) return;
 const end=Math.min(src+DAY,obs+DAY,Date.parse(row.valid_to),x.expiresAt==null?Infinity:Date.parse(x.expiresAt),x.expires_at==null?Infinity:Date.parse(x.expires_at));
 if (!(end>now)) return;
 const u=new URL(x.sourceUrl), af=new URL(x.route.aff_link), img=new URL(x.image);
 if (![u,af,img].every(safe) || !['www.lazada.vn','lazada.vn'].includes(u.hostname) || u.pathname!=='/products/pdp-i'+key[1]+'.html' || u.search ||
     af.host!=='go.isclix.com' || af.pathname!=='/deep_link/'+rules.publisherId+'/'+rules.channels.lazada.campaignId ||
     af.searchParams.size!==1 || af.searchParams.get('url')!==x.sourceUrl || x.route.destination_url!==x.sourceUrl ||
     x.affiliateUrl!==x.route.aff_link || x.goPath!=='/go/snapshot-'+createHash('sha256').update(x.affiliateUrl).digest('hex').slice(0,24) ||
     a.id!==x.id || a.platform!==x.platform || a.goPath!==x.goPath || a.route?.aff_link!==x.affiliateUrl || a.route.destination_url!==x.sourceUrl) return;
 // The live /go alias is the resolver. Never synthesize verified status, coupon, stock or a discount.
 const it={id:x.id,platform:'lazada',title:lamSachTen(x.name),priceVnd:x.priceVnd,image:x.image,goPath:x.goPath,sourceUrl:x.sourceUrl,
  sourceUpdatedAt:x.sourceUpdatedAt,observedAt:x.observedAt,source:{label:'Lazada',checkedAt:x.sourceUpdatedAt,goPath:x.goPath},
  expiresAt:new Date(end).toISOString(),added_by:'d1-enrich'};
 if(!it.title) return;
 ganLoai(it);
 return it;
}

export async function restoreLazada(payload,target,query,report,{now=Date.now(),runId=process.env.GITHUB_RUN_ID,max=MUC_TIEU}={}){
 const items=payload?.snapshot?.shelves?.find(s=>s.id==='deals')?.items;
 const checked=Date.parse(report?.generatedAt);
 if(!items || !Number.isSafeInteger(target) || !report?.boIds || typeof report.boIds!=='object' || Array.isArray(report.boIds) || !(checked<=now && now-checked<3*3600000) ||
    !runId || String(report.runId)!==String(runId))return 0;
 const need=target-items.filter(x=>x.platform==='lazada').length;
 if(need<=0 || need>24) return 0;
 const rows=(await query("SELECT d.payload,r.payload AS alias,r.expires_at AS valid_to FROM live_deals_multi d INNER JOIN resolver_links r ON r.id = 'go:' || json_extract(d.payload,'$.goPath') WHERE d.platform='Lazada' AND d.observed_at > ? AND r.expires_at > ? ORDER BY d.observed_at DESC LIMIT 160",[new Date(now-DAY).toISOString(),new Date(now).toISOString()])).results;
 const ids=new Set(items.map(x=>x.id)), names=new Set(items.map(khoaTrung)), paths=new Set(items.map(x=>x.goPath)), add=[];
 let bytes=Buffer.byteLength(JSON.stringify(payload));
 for(const row of rows){
  let it;try{it=parse(row,now,report.boIds)}catch{continue}
  if(!it || ids.has(it.id)||paths.has(it.goPath)||!khoaTrung(it)||names.has(khoaTrung(it)))continue;
  if(payload.routes?.some(x=>x.goPath===it.goPath && (x.status!=='verified'||x.fixtureOnly!==false||x.destination_url!==it.sourceUrl||x.aff_link!==JSON.parse(row.alias).route.aff_link)))continue;
  const size=Buffer.byteLength(JSON.stringify(it))+1;
  if(bytes+size>Math.min(max,MUC_TIEU))continue;
  ids.add(it.id);paths.add(it.goPath);names.add(khoaTrung(it));bytes+=size;add.push(it);
  if(add.length===need){items.push(...add);return add.length;}
 }
 return 0;
}
