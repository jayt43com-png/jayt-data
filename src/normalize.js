// Provider filtering and record fields mirror reference/normalize.cjs.
const H = 3600000;
export async function sha(value) {
 const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
 return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
function civil(v){const m=String(v??'').match(/^(\d{4})\/(\d{2})\/(\d{2})(?: (\d{2}):(\d{2}))?$/);if(!m)return null;const [y,mo,d,h,mi]=m.slice(1).map(x=>Number(x??0)),n=Date.UTC(y,mo-1,d,h,mi),x=new Date(n);return x.getUTCFullYear()===y&&x.getUTCMonth()===mo-1&&x.getUTCDate()===d&&h<24&&mi<60?n:null;}
function windowFor(x){const explicit=v=>typeof v==='string'&&/(?:Z|GMT|[+-]\d\d:?\d\d)$/i.test(v.trim());const a2=Date.parse(x.start_date),b2=Date.parse(x.end_date);if(explicit(x.start_date)&&explicit(x.end_date)&&Number.isFinite(a2)&&Number.isFinite(b2)&&b2>a2)return {basis:'EXPLICIT_PROVIDER_OFFSET',not_before:new Date(a2).toISOString(),stop_display_at:new Date(b2).toISOString(),provider_timezone:'EXPLICIT_SOURCE_OFFSET',exact_expiry_known:true,customer_expiry_label:x.end_date,not_for_countdown:false};const a=civil(x.start_time),b=civil(x.end_time);if(a!==null&&b!==null&&b>a)return {basis:'CIVIL_OFFSET_INTERSECTION_UTC_MINUS_12_TO_PLUS_14',not_before:new Date(a+12*H).toISOString(),stop_display_at:new Date(b-14*H).toISOString(),provider_timezone:null,exact_expiry_known:false,customer_expiry_label:x.end_time,not_for_countdown:true};return null;}
function currentFeedWindow(x,evidence){const original=windowFor(x),o=Date.parse(evidence.observed_at);let endpoint;try{endpoint=new URL(evidence.endpoint);}catch{return null;}if(endpoint.origin!=='https://api.accesstrade.vn'||endpoint.pathname!=='/v1/offers_informations/coupon'||endpoint.searchParams.get('is_next_day_coupon')!=='false'||x.status!==1||!original||!Number.isFinite(o))return null;
 // Current-feed status proves publication at capture, not an inferred civil timezone.
 const start=civil(x.start_time);if(start!==null&&start>o+14*H)return null;
 if(typeof x.time_left==='string'&&(/hết hạn|expired|kết thúc/i.test(x.time_left)||/còn\s*(?:lại\s*)?0\s*ngày\s*0\s*giờ(?:\s*0\s*phút)?\s*$/i.test(x.time_left)))return null;
 return {...original,basis:'PROVIDER_CURRENT_FEED_STATUS_WITH_CONSERVATIVE_EXPIRY',not_before:evidence.observed_at,stop_display_at:new Date(Math.min(Date.parse(original.stop_display_at),o+48*H)).toISOString(),provider_start_time:x.start_time??null,provider_end_time:x.end_time??null,current_feed_parameter:false,active_at_observation:true,provider_timezone:null,exact_expiry_known:false,not_for_countdown:true};}
const HOSTS={tikivn:['tiki.vn'],shopee:['shopee.vn'],lazada:['lazada.vn','www.lazada.vn'],tiktok_cps:['shop.tiktok.com','www.tiktok.com'],cellphones_cps:['cellphones.com.vn'],nxbkimdong:['nxbkimdong.com.vn'],vexere:['vexere.com']};
function route(x,publisher){try{const a=new URL(x.aff_link),s=new URL(x.link),d=new URL(a.searchParams.get('url'));return a.protocol==='https:'&&!a.username&&!a.password&&!a.port&&a.hostname==='go.isclix.com'&&a.pathname===`/deep_link/${publisher}/${x.campaign_id}`&&a.searchParams.getAll('url').length===1&&[...a.searchParams.keys()].every(k=>k==='url')&&d.href===s.href&&s.protocol==='https:'&&!s.username&&!s.password&&!s.port&&HOSTS[x.merchant]?.includes(s.hostname);}catch{return false;}}
function plain(v){return String(v??'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,12000);}
function minimumShopee(text){
 const matches=[...text.matchAll(/(?:đơn(?:\s+hàng)?\s+từ|tối\s*thiểu)\s+([\d.,]+)\s*(?:vnđ|vnd)(?![\p{L}\d])/giu)];
 const amounts=matches.map(m=>/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(m[1])?Number(m[1].replace(/[.,]/g,'')):null);
 // Compare every legacy-unit match too; mixed units can state conflicting minima.
 for(const m of text.matchAll(/(?:đơn(?:\s+hàng)?\s+(?:từ|tối\s*thiểu)|tối\s*thiểu)\s+([\d.,]+)\s*(k|nghìn|triệu|đ|₫)(?![\p{L}\d])/giu)){
  // Grouped thousands apply before scaling K; keep the existing decimal triệu form.
  const grouped=/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(m[1]);
  const amount=grouped?m[1].replace(/[.,]/g,''):m[2].toLowerCase()==='triệu'&&/^\d+[.,]\d{1,2}$/.test(m[1])?m[1]:null;
  amounts.push(amount===null?null:minimum('đơn từ '+amount+' '+m[2]));
 }
 return amounts.length&&amounts.every(v=>Number.isSafeInteger(v)&&v>=0&&v===amounts[0])?amounts[0]:null;
}
function minimum(text,merchant){if(merchant==='shopee')return minimumShopee(text);const m=text.match(/đơn(?:\s+hàng)?\s+(?:từ|tối\s*thiểu)\s+([\d.,]+)\s*(k|nghìn|triệu|đ|₫)/iu);if(!m)return null;let n=m[1];const unit=m[2].toLowerCase();if(unit==='đ'||unit==='₫')n=n.replace(/[.,]/g,'');else n=n.replace(',','.');const v=Number(n)*(unit==='k'||unit==='nghìn'?1000:unit==='triệu'?1000000:1);return Number.isSafeInteger(v)&&v>=0?v:null;}
function qualifyRaw(x,evidence,campaigns,publisher,now,routeMatch,window){const reasons=[],observed=Date.parse(evidence.observed_at);if(!Number.isFinite(observed)||observed>now||now-observed>48*H)reasons.push('SOURCE_STALE_OR_FUTURE');if(x.status!==1)reasons.push('PROVIDER_STATUS_NOT_ACTIVE');const campaign=campaigns.find(c=>c.row.id===x.campaign_id&&c.row.merchant===x.merchant&&c.row.approval==='successful'&&String(c.row.status)==='1'&&Date.parse(c.evidence.observed_at)<=now&&now-Date.parse(c.evidence.observed_at)<=24*H);if(!campaign)reasons.push('APPROVED_CAMPAIGN_WITNESS_MISSING');if(!routeMatch)reasons.push('EXACT_ISSUER_CAMPAIGN_DESTINATION_BINDING_MISSING');const w=window;if(!w)reasons.push('TIME_WINDOW_UNRESOLVED');else if(now<Date.parse(w.not_before))reasons.push('CONSERVATIVE_WINDOW_NOT_STARTED');else if(now>=Date.parse(w.stop_display_at))reasons.push('EXPIRED_CONSERVATIVE_WINDOW');const codes=Array.isArray(x.coupons)?x.coupons.map(c=>c.coupon_code).filter(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{2,100}$/.test(v)):[];if(codes.length!==1)reasons.push('ONE_REAL_COPY_CODE_REQUIRED');const title=plain(x.name),terms=plain(x.content);if(!title||!terms)reasons.push('TITLE_AND_TERMS_REQUIRED');const min=minimum(title+' '+terms),brand=title.match(/^\[([^\]]+)\]/)?.[1]??x.merchant;
 return {record:{id:String(x.id),kind:'COPY_CODE',title,merchant:x.merchant,platform:x.merchant==='tikivn'?'Tiki':x.merchant,brand,benefit_label:plain(x.coupons?.[0]?.coupon_desc)||title.replace(/^\[[^\]]+\]-?/,''),code:codes[0]??null,source_url:x.link,affiliate_url:x.aff_link,observed_at:evidence.observed_at,source_endpoint:evidence.endpoint,current_feed:true,is_next_day_coupon:false,provider_status:x.status,provider_start_time:x.start_time??null,provider_end_time:x.end_time??null,provider_time_left:x.time_left??null,terms,customer_minimum_spend:min,minimum_spend_basis:min===null?'NOT_STATED_IN_TERMS':'EXPLICIT_PROVIDER_TERMS',provider_structured_min_spend:x.min_spend??null,discount_value:x.discount_value??null,discount_percentage:x.discount_percentage??null,max_value:x.max_value??null,conservative_time_window:w,account_approval_evidence:campaign?{provider:'ACCESSTRADE_CAMPAIGNS',campaign_id:x.campaign_id,merchant:x.merchant,approval:'successful',status:'1',observed_at:campaign.evidence.observed_at,response_sha256:campaign.evidence.response_sha256,response_file:campaign.evidence.file}:null,issuer_evidence:{provider:'ACCESSTRADE_AUTHENTICATED_COUPON_RESPONSE',publisher_id:publisher,campaign_id:x.campaign_id,source_url:x.link,affiliate_url:x.aff_link,response_sha256:evidence.response_sha256,response_file:evidence.file,route_match:!!routeMatch},source_response_sha256:evidence.response_sha256,commission_guaranteed:false,wallet_saved:false,checkout_eligibility_verified:false},reasons};}
// Preserve provider response URLs separately; only remove the explicitly disallowed third-party ref.
function qualify(x,evidence,campaigns,publisher,now,cache){
 const cached=(map,key,compute)=>{if(!map)return compute();if(!map.has(key))map.set(key,compute());return map.get(key);};
 const routeKey=cache?JSON.stringify([publisher,x.merchant,x.campaign_id,x.link,x.aff_link]):'';
 const windowKey=cache?JSON.stringify([evidence.endpoint,evidence.observed_at,x.status,x.start_time,x.end_time,x.start_date,x.end_date,x.time_left]):'';
 const routeMatch=cached(cache?.routes,routeKey,()=>route(x,publisher));
 const window=cached(cache?.windows,windowKey,()=>currentFeedWindow(x,evidence));
 const q=qualifyRaw(x,evidence,campaigns,publisher,now,routeMatch,window);
 if(x.merchant==='tikivn'&&x.campaign_id==='4348614231480407268'&&routeMatch){
  const cleaned=cached(cache?.cleaned,routeKey,()=>{
   const src=new URL(x.link),a=new URL(x.aff_link);
   if(src.searchParams.has('ref')&&src.searchParams.get('ref')!=='sansandeals')return null;
   src.searchParams.delete('ref');a.searchParams.set('url',src.href);
   return {source_url:src.href,affiliate_url:a.href};
  });
  if(!cleaned){q.reasons.push('UNREVIEWED_REF');return q;}
  Object.assign(q.record,cleaned);
  Object.assign(q.record.issuer_evidence,cleaned,{raw_source_url:x.link,raw_affiliate_url:x.aff_link,derivation:'REMOVE_ONLY_REF_SANSANDEALS_V1'});
 }
 return q;
}
function derive(batch,existingIds=[],now=Date.now()){const cache={routes:new Map(),windows:new Map(),cleaned:new Map()};const records=[],held=[],duplicates=[],seen=new Set(),existing=new Set(existingIds);for(const p of batch.pages)for(const x of p.rows){const q=qualify(x,p.evidence,batch.campaigns,batch.publisher_id,now,cache),key=[x.merchant,q.record.code,x.link].join('|');if(seen.has(key)||existing.has(String(x.id))){duplicates.push({id:x.id,reason:existing.has(String(x.id))?'EXISTING_TYPED_TIKI_RECORD':'DUPLICATE_MERCHANT_CODE_SOURCE'});continue;}seen.add(key);if(q.reasons.length)held.push({record:q.record,state:'BACKLOG_NOT_CURRENT',hold_reasons:q.reasons});else records.push(q.record);}return {records,held,duplicates};}

// Collection must also prove that both campaign and coupon pagination finished.
export async function normalize(batch, now = Date.now()) {
 const {records, held, duplicates} = derive(batch, [], now);
 const sorted = [...batch.pages].sort((a, b) => a.page - b.page);
 const contiguous = sorted.every((p, i) => p.page === i + 1 && p.rows.length <= 50 && p.rows.every(r => r?.merchant === 'tikivn'));
 const complete = batch.pagination.complete === true && batch.pagination.campaigns_complete === true && contiguous && sorted.length > 0 && (sorted.at(-1).rows.length < 50 || Number.isSafeInteger(sorted[0].provider_count) && sorted.reduce((n, p) => n + p.rows.length, 0) >= sorted[0].provider_count);
 const payload = {schema:'jayt-voucher-superhub-r24-v1', prepared_at:new Date(now).toISOString(), source_ttl_hours:48, approval_ttl_hours:24, complete, pagination_complete:complete, legacy_replacement:complete, records, source_batch_file:'SOURCE_BATCH.json', source_batch_sha256:await sha(JSON.stringify(batch)), counts:{COPY_CODE:records.length, COLLECTIBLE_HUB:0, SELLER_PROMO:0}, cookie_guaranteed:false, commission_guaranteed:false};
 return {payload, held, duplicates};
}
export {civil, windowFor, currentFeedWindow, minimum, route, qualify, derive};
