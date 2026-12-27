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
