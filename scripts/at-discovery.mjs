import {buildQueue,QUEUE} from './at-comparison.mjs';
import {writeFileSync} from 'node:fs';
import {urlCode, readCodes, sourceStats, countSource} from './at-url-coverage.mjs';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {normPlatform,extractGtins,extractMpns,extractVariant,isValidProductUrl} from './gtin-mpn-radar.mjs';

// Generate a review queue only. Feed timestamps cannot establish live inventory.
const brand=/\b(logitech|sunhouse|samsung|xiaomi|philips|sony|panasonic|anker|ugreen|baseus|asus|acer|lenovo|dell|toshiba|canon|huawei|jbl|sandisk|kingston|bosch|tefal|sharp|lg|electrolux|casio|epson|oppo|realme|rapoo|razer|hyperx|havit|edifier|bear|kangaroo|locknlock)\b/gi;
export function discovery(dir,now=Date.now(),observations=null){
 const byPlatform={},seen=new Set(),groups=new Map();
 let blocks=0,duplicates=0,ignored=0;
 const files=readdirSync(dir).filter(f=>/^(?:(?:lazada\.vn|tiki\.vn|shopee\.vn|cellphones\.com\.vn)-b\d+|tiktok\.com)\.json$/.test(f));
 for(const f of files){
  const data=JSON.parse(readFileSync(join(dir,f),'utf8')), platform=normPlatform(f.replace(/(?:-b\d+)?\.json$/,''));
  if(!platform||!Array.isArray(data.items)) continue;
  blocks++;
  if(observations && Array.isArray(data.comparisonV1) && data.comparisonV1.length<=32){
   const ids=new Set([...data.items.map(x=>x?.product_id),...(data.identities||[]).map(x=>x[0])].map(id=>platform+":"+id));
   for(const r of data.comparisonV1)if(ids.has(r?.[0]))observations.push(r);
  }
  const stats=byPlatform[platform]??={stored:0,unique:0,validUrl:0,sourceUrl:sourceStats(),ageUnderDay:0,usableKey:0};
  const age=now-Date.parse(data.at);
  const flags = readCodes(data);
  const supplemental = (data.identities||[]).map(([product_id,name],i)=>({product_id,name,domain:platform,discoveryOnly:true,urlCode:flags[i]||'U'}));
  for(const d of [...data.items,...supplemental]){
   stats.stored++;
   if(!d?.product_id||!d.name||normPlatform(d.domain)!==platform){ignored++;continue}
   const id=platform+':'+d.product_id;
   if(seen.has(id)){duplicates++;continue}
   seen.add(id);stats.unique++;
   // validUrl retains its legacy meaning: valid product URLs stored on full deals only.
   countSource(stats.sourceUrl, d.discoveryOnly ? d.urlCode : urlCode(platform, d.product_id, d.url));
   if(!d.discoveryOnly){
    if(!isValidProductUrl(d.url,platform))continue;
    stats.validUrl++;
   }
   if(age>=0&&age<86400000)stats.ageUnderDay++;
   const keys=extractGtins(d).map(x=>'gtin:'+x);
   const title=d.name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
   if(title.length>=35&&/\d/.test(title))keys.push('title:'+title);
   const brands=new Set(d.name.toLowerCase().match(brand)||[]);
   const codes=extractMpns(d).fromName;
   if(brands.size===1&&codes.length===1)keys.push([...brands][0]+':'+codes[0]);
   if(!keys.length)continue;
   stats.usableKey++;
   for(const k of keys){
    if(!groups.has(k))groups.set(k,new Map());
    const g=groups.get(k);
    if(g.has(platform)){g.set(platform,null);continue}
    g.set(platform,{id,variant:extractVariant(d).variantKey});
   }
  }
 }
 const review=[];
 for(const [key,g] of groups)if(g.size>=2){
  const values=[...g.values()];
  review.push({key,platforms:[...g.keys()].sort(),onePerPlatform:values.every(Boolean),sameVariantHint:values.every(x=>x?.variant&&x.variant===values[0]?.variant),ids:values.filter(Boolean).map(x=>x.id)});
 }
 review.sort((a,b)=>Number(b.sameVariantHint)-Number(a.sameVariantHint)||b.platforms.length-a.platforms.length||a.key.localeCompare(b.key));
 return {blocks,byPlatform,unique:seen.size,duplicates,ignored,crossKeys:review.length,allFiveKeys:review.filter(x=>x.platforms.length===5).length,variantHints:review.filter(x=>x.sameVariantHint).length,review};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const dir=process.argv[2]||'state/at-scan', observations=[];
 const {review,...summary}=discovery(dir,Date.now(),observations);
 if(!summary.blocks||!summary.unique)throw Error('missing catalog');
 if(process.argv.includes('--prepare-comparison')){
  const q=buildQueue(review,observations,Date.now());
  writeFileSync(join(dir,QUEUE),JSON.stringify(q)+'\n');
  summary.comparison={groups:q.groups.length,observations:q.rows.length};
 }
 console.log(JSON.stringify(process.argv.includes('--review')?{...summary,review}:summary));
}
