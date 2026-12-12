// 12/12 M3 (TĐH, luật 19): ba ca giữ lỗi M7 tìm ở go-live-3 không lặp lại. MỘT tệp dùng cho hai máy, giữ giống hệt nhau:
//   jayt-data scripts/ca-mua.mjs (máy đo khách thấy trên mây) và jayt-studio qa/ca-mua.mjs (qa/bam-that.mjs, cổng trước production).
// (a) gio: lưu 2 món ở /mua, mở thẳng /tu-da-luu rồi tải lại, vẫn còn nút mua trỏ /go của món đã lưu.
// (b) nut: nút mua ở /san và trang chi tiết 5 sàn ra hình nút (có nền, cao >= 40px), nằm trong khung nhìn.
//     Trang chi tiết: thấy trọn nút ngay khi mở, không phải cuộn. /san là danh sách dài: nút không bị cắt ngang.
// (c) dinh: không có class dính liền kiểu "sn-nutsn-nut--chinh" (thiếu dấu cách khi ghép chuỗi).
// Máy không bấm link /go nào.

export const laDinh = c => /^([a-z][a-z0-9]*(?:[-_]+[a-z0-9]+)+)\1(?=$|--|__)/.test(c) || /[a-z0-9](?:jt|sn)-[a-z]/.test(c);

const coNen = bg => { const m = String(bg || '').match(/rgba?\(([^)]+)\)/); if (!m) return false; const p = m[1].split(/[ ,/]+/).filter(Boolean); return p.length < 4 || parseFloat(p[3]) > 0.1; };
// n: {t, bg, anhNen, h, trai, phai, tren, duoi}; khung: {w, h, dinh?}: mép nhìn thấy thật (cửa sổ giao với hộp chi tiết, vì hộp cắt phần thừa);
// tronMan: phải thấy trọn theo chiều dọc
export function loiNut(n, khung, tronMan) {
  const l = [];
  if (!coNen(n.bg) && !n.anhNen) l.push('không có nền');
  if (!(n.h >= 40)) l.push('cao ' + Math.round(n.h) + 'px');
  if (n.trai < -1 || n.phai > khung.w + 1) l.push('bị cắt ngang');
  if (tronMan && (n.tren < (khung.dinh || 0) - 1 || n.duoi > khung.h + 1)) l.push('khuất dọc (' + Math.round(n.tren) + '..' + Math.round(n.duoi) + '/' + khung.h + ')');
  return l;
}

const HAM = `const V=e=>{const r=e.getBoundingClientRect();return r.width>1&&r.height>1&&(!e.checkVisibility||e.checkVisibility({visibilityProperty:true}))};
const N=a=>{const r=a.getBoundingClientRect(),c=getComputedStyle(a);return {t:(a.innerText||a.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim().slice(0,40),bg:c.backgroundColor,anhNen:c.backgroundImage!=='none',h:r.height,trai:r.left,phai:r.right,tren:r.top,duoi:r.bottom}};
const K=()=>({w:document.documentElement.clientWidth,h:innerHeight});`;
const LOP = `[...new Set([...document.querySelectorAll('[class]')].flatMap(e=>[...e.classList]))]`;
const SAN5 = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];

// ev(chuỗi JS) -> giá trị; load(đường dẫn) -> mở thẳng trang. Trả [{ca, ok, boQua?, chiTiet}]
export async function chayCaMua({ev, load, sleep = ms => new Promise(r => setTimeout(r, ms))}) {
  const ra = [], ghi = (ca, ok, chiTiet, boQua) => ra.push({ca, ok, chiTiet, ...(boQua ? {boQua: true} : {})});
  const cho = async (js, ms) => { let v; for (let i = 0; i * 400 < ms; i++) { v = await ev(js); if (v && !v.__err) return v; await sleep(400); } return null; };
  const dinh = {}, quet = async r => { const l = await ev(LOP); const x = (Array.isArray(l) ? l : []).filter(laDinh); if (!Array.isArray(l) || !l.length) dinh[r] = ['không đọc được class']; else if (x.length) dinh[r] = x; };

  // (a)
  await load('/mua');
  const TIM = `[...document.querySelectorAll('button.js-heart[data-go^="/go/"]')]`;
  await cho(`(()=>{${HAM} return ${TIM}.filter(V).length>=2})()`, 20000);
  const luu = await ev(`(async()=>{${HAM} const o=[],k=new Set();for(const b of ${TIM}.filter(V)){if(o.length>=2)break;const key=b.dataset.key;if(k.has(key)||b.getAttribute('aria-pressed')==='true')continue;k.add(key);o.push({go:b.dataset.go,ten:(b.dataset.name||'').slice(0,40)});b.click();await new Promise(r=>setTimeout(r,500))}return o})()`);
  await sleep(800); await quet('/mua');
  if (!Array.isArray(luu) || luu.length < 2) ghi('gio', false, 'không lưu được 2 món ở /mua');
  else {
    const DEM = `(()=>{${HAM} const g=${JSON.stringify(luu.map(x => x.go))};return [...document.querySelectorAll('main a[href*="/go/"], dialog a[href*="/go/"]')].filter(V).filter(a=>g.includes(new URL(a.href,location.href).pathname)).length})()`;
    for (const lan of ['mở thẳng', 'tải lại']) {
      await load('/tu-da-luu');
      const n = (await cho(DEM, 12000)) || 0;
      ghi('gio', n > 0, lan + ' /tu-da-luu sau khi lưu 2 món: ' + n + ' nút mua /go');
    }
    await quet('/tu-da-luu');
  }

  // (b) trang chi tiết
  for (const s of SAN5) {
    // bấm nút lọc sàn như khách (mở thẳng /mua?san=... không lọc); chỉ nhận khóa của món (shopee:..., tiki:...), không nhận khóa của mã giảm giá
    await load('/mua');
    const LOC = `document.querySelector('button[data-jt-mua-plat="${s.toLowerCase()}"]')`;
    if (await cho('!!' + LOC, 20000)) { await ev(LOC + '.click()'); await sleep(1500); }
    const k = await cho(`([...document.querySelectorAll('[data-jt-detail]')].map(e=>e.getAttribute('data-jt-detail')||'').find(k=>/^${s.toLowerCase()}[a-z]*:/i.test(k)))||null`, 20000);
    if (!k) { ghi('nut', false, 'chi tiết ' + s + ': /mua không có món nào để mở'); continue; }
    await sleep(1500);
    await ev(`location.hash='#/mon/'+${JSON.stringify(encodeURIComponent(k))}`);
    const NUT = `(()=>{${HAM} const d=document.querySelector('dialog.jt-detail[open]');if(!d)return null;const a=d.querySelector('.jt-detail__footer a.jt-detail__button[href*="/go/"]');if(!a)return null;const r=d.getBoundingClientRect(),k=K();return {n:N(a),k:{w:k.w,dinh:Math.max(0,r.top),h:Math.min(k.h,r.bottom)}}})()`;
    if (!await cho(NUT, 20000)) { ghi('nut', false, 'chi tiết ' + s + ': không thấy nút mua'); continue; }
    await sleep(2500);
    const r = await ev(NUT), l = r && r.n ? loiNut(r.n, r.k, true) : ['nút mua biến mất'];
    ghi('nut', !l.length, 'chi tiết ' + s + (r?.n ? ' "' + r.n.t + '"' : '') + ': ' + (l.join(', ') || 'đạt'));
    await quet('chi tiết ' + s);
  }

  // (b) /san
  await load('/san');
  const coSan = await cho(`!!document.querySelector('#sn-pane-live .sn-h1, #sn-pane-live a[href*="/go/"]')`, 15000);
  if (!coSan) {
    const khong = await ev(`/404/.test((document.querySelector('main')||document.body).innerText.slice(0,200))`);
    ghi('nut', khong === true, '/san: ' + (khong === true ? 'bản này chưa có trang (404), chưa đo' : 'trang không dựng'), khong === true);
  } else {
    await sleep(2500);
    const r = await ev(`(()=>{${HAM} return {k:K(),l:[...document.querySelectorAll('a[href*="/go/"]')].filter(V).filter(a=>/nut/.test(a.className)||/^Mua\\b/.test(a.innerText.trim())).map(N)}})()`);
    const l = r?.l || [], x = l.map(n => [n, loiNut(n, r.k, false)]).filter(([, e]) => e.length);
    ghi('nut', l.length > 0 && !x.length, '/san: ' + (l.length - x.length) + '/' + l.length + ' nút đạt' + (x.length ? '; ví dụ "' + x[0][0].t + '": ' + x[0][1].join(', ') : ''));
    await quet('/san');
  }
  for (const p of ['/', '/ma', '/da-nang', '/sach']) { await load(p); await sleep(3000); await quet(p); }
  // (c)
  const d = Object.entries(dinh);
  ghi('dinh', !d.length, d.length ? d.map(([r, c]) => r + ': ' + c.slice(0, 3).join(' ')).join('; ') : 'không có class dính liền');
  return ra;
}
