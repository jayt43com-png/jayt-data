// sach-nguon.mjs (12/12 M3, TĐH mục F GS-01/YN-05): dò nguồn sách CÔNG KHAI/AccessTrade có thể so giá cùng cuốn.
// Chỉ ĐỌC: danh sách chiến dịch AccessTrade đã duyệt (lọc sách) + mỗi chiến dịch sách 1 trang datafeed để xem có ISBN/giá không.
// Không ghi D1, không bấm link. In một dòng JSON SACH_NGUON để chat M3 quyết nguồn so giá.
const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
if (!token) { console.log('SACH_NGUON ' + JSON.stringify({status: 'ERROR', why: 'TOKEN_MISSING'})); process.exit(1); }
const H = {Authorization: 'token ' + token, Accept: 'application/json'};
const SACH = /s[aá]ch|book|fahasa|kim\s*đ?d?[oồ]ng|nh[aã]\s*nam|ph[uư][oơ]ng\s*nam|vinabook|alpha|nxb|tiki/i;
const get = async u => { const r = await fetch(u, {headers: H, signal: AbortSignal.timeout(30000)}); if (r.status !== 200) throw Error('HTTP_' + r.status); let j = await r.json(); if (typeof j === 'string') try { j = JSON.parse(j); } catch {} return j; };
const camps = [];
for (let page = 1; page <= 30; page++) {
  const j = await get(`https://api.accesstrade.vn/v1/campaigns?limit=50&page=${page}`);
  if (page === 1) console.log('SACH_KHOA ' + JSON.stringify({kieu: typeof j, chuoi: typeof j === 'string' ? j.slice(0, 120) : null, khoa: typeof j === 'object' ? Object.keys(j || {}).slice(0, 10) : null, total: j?.total ?? null, mau: Array.isArray(j?.data) && j.data[0] ? Object.keys(j.data[0]) : null}));
  const d = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
  camps.push(...d);
  if (d.length < 50) break;
}
console.log('SACH_DUYET ' + JSON.stringify(camps.reduce((a, c) => (a[String(c.approval ?? c.status)] = (a[String(c.approval ?? c.status)] || 0) + 1, a), {})));
console.log('SACH_TEN ' + JSON.stringify(camps.map(c => c.merchant || c.name)));
const sach = camps.filter(c => SACH.test([c.name, c.merchant, c.url, c.category, c.sub_category].join(' ')));
const out = [];
for (const c of sach.slice(0, 12)) {
  const row = {id: c.id, name: c.name, merchant: c.merchant, url: c.url, status: c.status};
  try {
    const f = await get(`https://api.accesstrade.vn/v1/datafeeds?campaign=${encodeURIComponent(c.merchant || '')}&limit=5&page=1`);
    const items = Array.isArray(f) ? f : Array.isArray(f?.data) ? f.data : [];
    row.datafeed = {total: f.total ?? null, mau: items.length, truong: items[0] ? Object.keys(items[0]).slice(0, 40) : [],
      co_isbn: items.some(x => /isbn/i.test(JSON.stringify(x))), co_gia: items.some(x => Number(x.price) > 0 || Number(x.discount) > 0)};
  } catch (e) { row.datafeed = {loi: e.message}; }
  out.push(row);
  await new Promise(x => setTimeout(x, 1500));
}
console.log('SACH_NGUON ' + JSON.stringify({status: 'OK', duyet: camps.length, sach: sach.length, chien_dich: out}));
