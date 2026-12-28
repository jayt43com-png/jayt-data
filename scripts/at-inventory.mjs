export async function allPages(endpoint,token,fetchImpl=fetch,pause=()=>new Promise(r=>setTimeout(r,850))){
 const campaigns=endpoint==='campaigns',seen=new Set(),rows=[];
 for(let page=1;page<=120;page++){
  const path=campaigns?'campaigns?approval=successful':'offers_informations?status=1&limit=100';
  const res=await fetchImpl('https://api.accesstrade.vn/v1/'+path+'&page='+page,{redirect:'error',signal:AbortSignal.timeout(90000),headers:{Authorization:'token '+token,Accept:'application/json'}});
  if(!res.ok)throw Error('AT_'+res.status+'_PAGE_'+page);
  const j=await res.json();
  if(!Array.isArray(j.data))throw Error('AT_FORMAT');
  const count=rows.length;
  for(const x of j.data){
   const id=String(x.id||'');if(!id)throw Error('AT_ID');
   if(!seen.has(id)){seen.add(id);rows.push(x)}
  }
  if(!j.data.length)return rows;
  if(rows.length===count)throw Error('AT_REPEAT_'+page);
  if(Number(j.total_page)>0&&page>=Number(j.total_page))return rows;
  await pause();
 }
 throw Error('AT_MORE_PAGES');
}
export function summary(campaigns,offers){
 const active=campaigns.filter(x=>x.approval==='successful'&&Number(x.status)===1);
 const merchants=new Set(active.map(x=>x.merchant).filter(Boolean));
 const eligible=offers.filter(x=>merchants.has(x.merchant));
 return {campaigns:campaigns.length,active:active.length,offers:offers.length,merchantMatched:eligible.length,highlands:eligible.filter(x=>x.merchant==='highland_antsomi_zalo').length,byMerchant:Object.fromEntries([...merchants].map(k=>[k,eligible.filter(x=>x.merchant===k).length]))};
}
