// A check on one offer never establishes cross-market equivalence.
export function tikiKey(raw) {
 let url;
 try{url=new URL(raw)}catch{return null}
 const id=/-p(\d+)\.html$/.exec(url.pathname)?.[1];
 const sellers=url.searchParams.getAll('spid');
 if(!id||url.origin!=='https://tiki.vn'||url.username||url.password||url.hash||sellers.length!==1||
  !/^[1-9]\d*$/.test(sellers[0])||[...url.searchParams.keys()].some(k=>/^(sku|variant|model|seller)(_?id)?$/i.test(k)))return null;
 return {id,spid:sellers[0]};
}

export function readTikiOffer(source,text,parse) {
 const key=tikiKey(source), blocked={state:'blocked'};
 if(!key)return blocked;
 let data;
 try{data=JSON.parse(text)}catch{return blocked}
 const seller=data?.current_seller;
 if(String(data?.id)!==key.id||String(seller?.product_id)!==key.spid||
  !Number.isSafeInteger(data.price)||data.price<1||data.price!==seller.price||
  (data.currency && data.currency!=='VND')||!['available','out_of_stock'].includes(data.inventory_status))return blocked;
 const qty=data.stock_item?.qty;
 if(qty!=null&&(!Number.isSafeInteger(qty)||qty<0))return blocked;
 const obs=parse?parse(text):{state:'read',price:data.price,inStock:data.inventory_status==='available'&&qty!==0,stockLeft:qty};
 if(obs.state!=='read'||obs.price!==data.price)return blocked;
 if(obs.inStock===true&&obs.stockLeft>0&&obs.stockLeft===qty)
  obs.offerKey=[key.id,key.spid,data.price,qty].join(':');
 return obs;
}

// Keep direct checks separate from sourceUpdatedAt and from lowest-price ranking.
export function currentTikiOffer(d,now) {
 const t=Date.parse(d?.stock_read_at),key=tikiKey(d?.sourceUrl);
 return !!(key&&d.platform==='Tiki'&&d.stock_source===d.sourceUrl&&d.verifiedBasis==='trang-san'&&
  d.stock_read_at===d.verifiedAt&&t<=now&&now-t<=900000&&Number.isSafeInteger(d.stock_left)&&d.stock_left>0&&
  !d.hiddenReason&&!d.hidden&&!d.outOfStock&&!d.out_of_stock&&d.inStock!==false&&String(d.status_discount)!=='0' && d.status!=='out_of_stock'&&
  [d.expiresAt,d.expires_at,d.het_han].every(x=>x==null||Date.parse(x)>now)&&
  Number.isSafeInteger(d.priceVnd)&&d.priceVnd>0&&d.radarTiki===[key.id,key.spid,d.priceVnd,d.stock_left].join(':'));
}

// One conditional write for at most PER_RUN exact readings. If any source row
// changed while awaiting the seller, leave that row alone.
export async function recordOffers(db,rows,iso,limit,hiddenAt) {
 const entries=rows.filter(x=>x.v==='dung' && x.d.platform==='Tiki' && x.obs.offerKey &&
  x.obs.price===x.d.priceVnd && !x.d.hiddenReason && !x.d.hidden && x.d.id===x.id &&
  String(x.d.status_discount)!=='0' && (!x.d.verifiedAt || Date.parse(x.d.verifiedAt)<Date.parse(iso)) &&
  [x.d.expiresAt,x.d.expires_at,x.d.het_han].every(v=>v==null||Date.parse(v)>Date.parse(iso)));
 if(!entries.length)return 0;
 if(!Number.isSafeInteger(limit)||entries.length>limit)throw Error('OFFER_LIMIT');
 const args=entries.flatMap(x=>[x.id,x.prior,x.obs.offerKey,x.obs.stockLeft,x.d.sourceUrl]);
 const stmt=`WITH proof(pid,prior,tag,qty,url) AS (VALUES ${entries.map(()=>'(?,?,?,?,?)').join(',')})
 UPDATE live_deals_multi AS d SET payload=json_set(d.payload,'$.verifiedBasis','trang-san',
 '$.verifiedAt',?,'$.stock_read_at',?,'$.stock_source',proof.url,'$.stock_left',proof.qty,'$.radarTiki',proof.tag)
 FROM proof WHERE d.id=proof.pid AND d.platform='Tiki' AND d.payload=proof.prior AND d.observed_at>?`;
 const res=await db.prepare(stmt).bind(...args,iso,iso,hiddenAt).run();
 return res?.meta?.changes ?? null;
}
