// M4 12/12 (A2): dò API công khai live.shopee.vn cho món trong phiên, mã live, ngành shop.
// Chỉ in tên trường, mã lỗi, số đếm và vài giá trị mẫu (không in token). Gặp 403/429/captcha thì dừng.
const H = {'user-agent': 'Mozilla/5.0 (compatible; JayT/1.0; +https://jayt43.com)', accept: 'application/json', referer: 'https://live.shopee.vn/'};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (...a) => console.log('M4_LIVE', ...a);
let stop = false;
async function get(u) {
  if (stop) return null;
  await sleep(1500);
  let r, t = '', j = null;
  try { r = await fetch(u, {headers: H}); t = await r.text(); j = JSON.parse(t); } catch (e) { out('ERR', u, String(e.message).slice(0, 80)); }
  const st = r?.status;
  if (st === 403 || st === 429 || /captcha|verify\/traffic/i.test(t.slice(0, 2000))) { out('BLOCKED', st, u); stop = true; return null; }
  return {st, j, t};
}
function shape(v, d = 0) {
  if (Array.isArray(v)) return `[${v.length}]` + (v.length && d < 2 ? shape(v[0], d + 1) : '');
  if (v && typeof v === 'object') return '{' + Object.keys(v).slice(0, 40).map((k) => d < 2 && v[k] && typeof v[k] === 'object' ? k + shape(v[k], d + 1) : k).join(',') + '}';
  return '';
}
const rob = await get('https://live.shopee.vn/robots.txt');
out('robots', rob?.st, (rob?.t || '').replace(/\s+/g, ' ').slice(0, 400));
const now = await (await fetch('https://jayt-san-live.jaytran1009.workers.dev/now?p=' + Date.now())).json();
const live = (now.sessions || []).filter((s) => s.is_live).slice(0, 3);
out('live', live.length, live.map((s) => s.id).join(' '));
for (const s of live) {
  const sid = s.id.split(':').pop(), uid = s.uid, shop = s.shop_id;
  const eps = [
    `https://live.shopee.vn/api/v1/session/${sid}`,
    `https://live.shopee.vn/api/v1/session/${sid}/more_items?offset=0&limit=20`,
    `https://live.shopee.vn/api/v1/session/${sid}/items?offset=0&limit=20`,
    `https://live.shopee.vn/api/v1/session/${sid}/show`,
    `https://live.shopee.vn/api/v1/session/${sid}/voucher`,
    `https://live.shopee.vn/api/v1/session/${sid}/vouchers`,
    `https://live.shopee.vn/api/v1/session/${sid}/vouchers?type=0`,
    `https://live.shopee.vn/api/v1/shop_page/live/ongoing?uid=${uid}`,
    shop ? `https://live.shopee.vn/api/v1/shop_page/shop_info?shop_id=${shop}` : null,
  ].filter(Boolean);
  for (const u of eps) {
    const r = await get(u); if (!r) { if (stop) break; continue; }
    const d = r.j?.data;
    out(r.st, 'err=' + (r.j?.err_code ?? r.j?.error ?? '-'), u.replace(/\d{6,}/g, '#'), shape(d).slice(0, 700));
    // mẫu món: tên, giá, ảnh (chỉ cho biết có/không)
    const list = d?.items || d?.list || d?.item_list || (Array.isArray(d) ? d : null);
    if (Array.isArray(list) && list.length) {
      const x = list[0].item || list[0];
      out('  sample', JSON.stringify(Object.fromEntries(Object.entries(x).filter(([k, v]) => typeof v !== 'object').slice(0, 30))).slice(0, 700));
    }
  }
  if (stop) break;
}
out('done stop=' + stop);
