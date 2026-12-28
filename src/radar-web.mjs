// Read only. No product URLs or prices accepted from clients.
import {pairs} from '../lib/radar-mau.mjs';
import {current,REPORT} from '../lib/radar-doi-chieu.mjs';
const origin='https://jayt43.com';
const escape=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const money=x=>x.toLocaleString('vi-VN')+'đ';
const hhmm=x=>new Date(x+25200000).toISOString().slice(11,16);
export function visible(data,now){
 return pairs.flatMap(p=>{
  const r=data?.items?.find(x=>x.model===p.model);
  return current(r,now)?[{p,r}]:[];
 }).sort((a,b)=>Math.abs(b.r.c-b.r.t)-Math.abs(a.r.c-a.r.t));
}
function card({p,r}){
 const two=[['CellphoneS',p.c,r.c],['Tiki',p.t,r.t]].sort((a,b)=>a[2]-b[2]);
 const gap=two[1][2]-two[0][2];
 return `<article data-until="${r.until}">
 <div class="intro"><img width="100" height="100" src="${escape(p.t.image)}" alt="${escape(p.c.title)}">
 <div><h2>${escape(p.c.title)}</h2><div class="meta">${escape(p.variant)}</div>
 <span class="gap">${gap?escape(two[0][0])+' rẻ hơn '+money(gap):'Hai nơi bằng giá'}</span></div></div>
 ${two.map(([site,item,price],i)=>`<div class="offer"><div><b>${site}</b>${item.seller?'<small>'+escape(item.seller)+'</small>':''}</div><strong>${money(price)}</strong>
 <a class="${i&&gap?'other':'buy'}" rel="sponsored noopener" href="${origin}${escape(item.go)}?b=sosanh&amp;p=${i}" aria-label="Mua ${escape(p.model)} ở ${site}, ${money(price)}">Mua ở ${site}</a></div>`).join('')}
 <div class="note">Cả hai báo còn hàng lúc ${hhmm(r.at)} · Chưa gồm ship</div></article>`;
}
const css=`
:root{--bg:#F5F5F7;--paper:#fff;--ink:#1D1D1F;--line:#E8E8ED;--mute:#505054;--green:#14432C;--save:#15803D;--gold:#FFD86A;--action:var(--green)}
@media(prefers-color-scheme:dark){:root{--bg:#101111;--paper:#1D1D1F;--ink:#fff;--line:#414145;--mute:#D1D1D6;--save:#91E5B6;--action:var(--gold)}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 "Be Vietnam Pro",system-ui,sans-serif}header{background:var(--green);color:white}
nav,main{width:min(100% - 32px,1040px);margin:auto}nav,.intro,.offer,.heading{display:flex;align-items:center;justify-content:space-between;gap:12px}
nav{height:70px}a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;min-height:44px;font-weight:650}a:hover{text-decoration:underline}a:focus-visible{outline:3px solid currentColor;outline-offset:3px}
header img{width:min(47vw,222px);height:auto}nav a:last-child{color:var(--gold)}
main{padding:32px 0}h1,h2,p{margin:0}h1{font-size:clamp(25px,4vw,38px);letter-spacing:-.04em;line-height:1.2}
h2{font-size:19px;line-height:1.3;letter-spacing:-.025em}.heading a{flex:none;padding:0 15px;border:1px solid var(--action);color:var(--action);border-radius:24px}
p,.meta,small,.note,footer{color:var(--mute)}p{margin:10px 0 22px;max-width:71ch}
section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
article{background:var(--paper);border:1px solid var(--line);border-radius:20px;padding:20px}
.intro{justify-content:flex-start;gap:18px;min-height:112px;margin-bottom:14px}
.intro img{background:white;object-fit:contain;border-radius:12px;padding:4px}.meta{margin:4px 0}
.gap{color:var(--save);font-weight:700;font-size:15px}.offer{border-top:1px solid var(--line);display:grid;grid-template-columns:1fr auto 135px;min-height:72px;gap:16px}
small{display:block;font-size:12px}.offer strong{font-size:19px;font-variant-numeric:tabular-nums;letter-spacing:-.03em}
.offer a{border-radius:12px;min-height:46px;border:1px solid var(--action);color:var(--action)}
.offer a.buy{color:var(--paper);background:var(--action)}.note{border-top:1px solid var(--line);padding-top:12px;font-size:13px}
footer{margin-top:20px;font-size:13px;max-width:86ch}footer a,#empty a{color:var(--action);text-decoration:underline}
#empty{padding:24px;background:var(--paper);border-radius:16px}
@media(max-width:920px){section{grid-template-columns:1fr;gap:16px}nav,main{max-width:585px}}
@media(max-width:510px){nav,main{width:calc(100% - 24px)}main{padding:24px 0}nav{height:60px}article{padding:14px}.intro{gap:12px;min-height:96px}.intro img{width:80px;height:80px}.heading a{padding:0 12px;font-size:13px}h2{font-size:17px}.offer{grid-template-columns:1fr auto 109px;gap:7px;min-height:68px}.offer a,.meta,.note{font-size:12px}.offer strong,.gap{font-size:14px}small{font-size:11px}.offer b{font-size:13px}}
@media(max-width:355px){.offer{grid-template-columns:1fr auto;padding:10px 0}.offer a{grid-column:1/-1}.heading{flex-wrap:wrap}}
`;
export function render(rows,nonce,now){
 return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Radar so giá cùng sản phẩm · JayT43 Đà Nẵng</title><style nonce="${nonce}">${css}</style></head>
 <body><header><nav><a href="${origin}/"><img alt="JayT43" width="312" height="52" src="${origin}/assets/brand/jayt43-lockup-dark.svg"></a><a href="${origin}/mua">Xem thêm deal</a></nav></header>
 <main><div class="heading"><h1>Radar so giá</h1><a href="/">Cập nhật</a></div>
 <p>So giá hàng mới cùng mã tại Tiki và CellphoneS. Giá cho một sản phẩm, chưa trừ mã riêng hay cộng phí giao đến Đà Nẵng.</p>
 <section data-time="${now}">${rows.map(card).join('')}</section><div id="empty" ${rows.length?'hidden':''}>Chưa có mẫu nào đủ giá và tồn kho mới từ cả hai nơi. <a href="${origin}/mua">Xem deal khác</a></div>
 <footer>JayT43 kiểm tra mỗi 5 phút. Mẫu quá 15 phút sẽ tự ẩn. Giá và kho tại cửa hàng Đà Nẵng có thể khác. Kiểm tra tổng tiền trước khi đặt. JayT43 có thể nhận hoa hồng khi bạn mua qua liên kết.</footer></main>
 <script nonce="${nonce}">let start=Date.now(),base=${now},busy=false;function expire(){const t=base+Math.max(0,Date.now()-start);document.querySelectorAll('article').forEach(a=>{if(Number(a.dataset.until)<=t)a.remove()});document.querySelector('#empty').hidden=!!document.querySelector('article')}setInterval(expire,1000);addEventListener('pageshow',e=>{if(e.persisted)location.reload();else expire()});async function update(){
 expire();if(document.hidden||busy)return;busy=true;
 try{
  const before=Date.now(),res=await fetch('/',{cache:'no-store',redirect:'error'});
  if(!res.ok)return;
  const doc=new DOMParser().parseFromString(await res.text(),'text/html'),next=doc.querySelector('section'),time=Number(next?.dataset.time);
  if(!Number.isSafeInteger(time)||time<base)return;
  const section=document.querySelector('section');
  if(section.innerHTML!==next.innerHTML&&!section.contains(document.activeElement)){
   section.replaceChildren(...next.children)
  }
  base=time;start=before;expire()
 }catch{}finally{busy=false}
}
document.addEventListener('visibilitychange',update);setInterval(update,75000)</script></body></html>`;
}
let memo;
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
  if(url.pathname!=='/')return new Response(null,{status:404});
  const nonce=crypto.randomUUID();
  const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src https://jayt43.com https://salt.tikicdn.com; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
  let rows=[],status=200;
  try{
   if(!memo||memo.db!==env.JAYT_DATA_DB||memo.until<=Date.now()){
    const rec=await env.JAYT_DATA_DB.prepare('SELECT details FROM health_state WHERE monitor=?').bind(REPORT).first();
    memo={db:env.JAYT_DATA_DB,until:Date.now()+20000,data:JSON.parse(rec?.details||'{}')};
   }
   rows=visible(memo.data,Date.now());
  }catch{status=503}
  return new Response(request.method==='HEAD'?null:render(rows,nonce,Date.now()),{status,headers});
 }
};
