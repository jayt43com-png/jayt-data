// shopee-shop-ma-deals.mjs (12/12 M2, TĐH duyệt phương án a): thêm món giảm >= 30% của shop Shopee CÓ MÃ CHÉP ĐƯỢC
// vào live_deals_multi, dùng lại toDeal/merge của gom-deal (cùng dạng món, cùng link JayT). Chỉ shop trong SHOP_DUYET.
// - Lật hết feed AccessTrade đã lọc giảm 30-59% (luật 16), nghỉ 4 giây/trang. Gặp 429: chờ ĐÚNG Retry-After của nguồn rồi đọc lại đúng trang đó;
//   nguồn vẫn từ chối sau CHO_429.lan lần, hoặc bắt chờ quá lâu, thì dừng, lưu trang dở vào jayt_kv, lượt sau đọc tiếp; báo pages/total và vòng đã phủ đủ chưa.
// - Mỗi món ghi het_mua (luật 19i): món Noel rút sau 25/12, món còn lại rút sau mùa Tết. Hết mùa: xóa khỏi live_deals_multi.
// - Mã ghép, giá sau mã, live-deal-verify do các bước sẵn có làm (mã chỉ gắn khi giá >= đơn tối thiểu).
// Không đổi lược đồ D1. Không in khóa.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {rawGet, readToken, ORIGIN} from './deal-feed-job.mjs';
import {envelope} from '../src/accesstrade.js';
import {d1Client} from './price-feed-job.mjs';
import {toDeal, merge, SITES} from '../src/gom-deal.js';
import {publishGoAliases} from './publish-live-deals-multi.mjs';
import {nhomRieng} from '../lib/nhom-suat-rieng.mjs';

// TĐH 12/12: chỉ Lá Tre (đồ Tết/quà rẻ). Vũ Gia (remote "thay thế tương thích") bị loại.
export const SHOP_DUYET = {'199282415': 'Lá Tre Shop 2018'};
export const Q = '&discount_from=30&discount_to=59';
// 12/12 M1 (TĐH): khoảng giảm 30-59% của cả feed chỉ có 19 shop, đọc kỹ tới đâu cũng không có shop thứ 20. Đọc thêm khoảng 15-29% để có shop khác;
// ghi đúng % sàn khai, món giảm sâu vẫn đứng trước. Món sinh viên, dân văn phòng hay cần được chọn trước.
export const KHOANG = [{q: Q, tu: 30, moiShop: 25, tranGia: 500000}, {q: '&discount_from=15&discount_to=29', tu: 15, moiShop: 8, tranGia: 300000}];
export const CAN = /balo|túi (?:xách|tote|chống sốc)|bình (?:nước|giữ nhiệt)|hộp cơm|ly giữ nhiệt|đèn (?:bàn|học)|bàn phím|chuột|tai nghe|sạc|cáp|giá đỡ|ốp lưng|kính cường lực|quạt|áo (?:thun|phông|sơ mi|khoác|polo)|quần (?:jean|tây|short)|chân váy|giày|dép|tất|vớ|sổ tay|vở|bút|kẹp|móc|kệ|gối|chăn|ga giường|khăn|ấm siêu tốc|nồi|chảo|dầu gội|sữa tắm|kem chống nắng|sữa rửa mặt|áo mưa/iu;
export const CURSOR_KEY = 'cursor:shopee-shop-ma-deals';
export const NGUON = 'shop-ma';
const HET_NOEL = '2026-12-25T16:59:59.000Z';   // hết ngày 25/12 giờ VN
const HET_TET = '2027-02-11T16:59:59.000Z';    // Tết Đinh Mùi 06/02/2027, rút sau mùng 6
const shopOf = x => { const d = String(x?.shop_id ?? '').trim(); if (/^[1-9]\d{0,29}$/.test(d)) return d; const m = /^https:\/\/shopee\.vn\/product\/(\d+)\/\d+/.exec(String(x?.url ?? '')); return m ? m[1] : null; };

export function hetMua(name) {
  return /noel|gi[aá]ng sinh|christmas|xmas/i.test(String(name).normalize('NFC')) ? HET_NOEL : HET_TET;
}
// Một dòng feed -> món (hoặc null). Dùng chung luật lọc với gom-deal (giá 20k-5tr, 30-59%, tên cấm, ảnh, link).
export function chonMon(row, now, shops = SHOP_DUYET) {
  const s = shopOf(row);
  if (!s || !shops[s]) return null;
  const d = toDeal(row, SITES.shopee, now);
  if (!d) return null;
  const het = hetMua(d.name);
  if (Date.parse(het) <= now) return null;
  return {...d, shop_id: s, shop_name: shops[s], het_mua: het};
}

// 12/12 M1 (lỗi M3 ghi ở bảng go-live-3: 204 món Shopee chỉ từ 12 shop, 3 shop chiếm 160): cả feed giảm 30-59% chỉ có 19 shop và xếp theo shop,
// gom-deal đọc 6 trang liền nhau nên rơi vào vài shop. Lượt này đã lật đủ trang, nên lấy luôn món các shop khác, đều tay, không thêm lượt gọi nào.
// Chỉ THÊM, không rút món đang bày (luật 22). Món vừa đọc dưới LAM_MOI_MS thì không ghi lại để đỡ lượt ghi D1.
export const SHOP_LOAI = {'125656249': 'Điện Tử Vũ Gia'}, MOI_SHOP = 25, LAM_MOI_MS = 3 * 3600000;
export function chonDeuShop(rows, now, {moiShop = MOI_SHOP, tranGia = 500000, tu = 30} = {}) {
  const theoShop = new Map(), thay = new Set();
  for (const r of rows) {
    const s = shopOf(r), d = s && !SHOP_DUYET[s] && !SHOP_LOAI[s] ? toDeal(r, SITES.shopee, now, {tu}) : null;
    if (!d || d.priceVnd > tranGia || thay.has(d.ids[0])) continue;
    thay.add(d.ids[0]);
    theoShop.set(s, [...(theoShop.get(s) || []), {...d, shop_id: s, shop_name: String(r.shop_name || '').slice(0, 80)}]);
  }
  // Món khách chính cần trước, rồi giảm sâu, bằng nhau thì rẻ trước, rồi theo mã món để lượt sau chọn lại đúng món cũ.
  return [...theoShop.values()].flatMap(ds => ds.sort((a, b) => Number(CAN.test(b.name)) - Number(CAN.test(a.name)) || b.discountRate - a.discountRate || a.priceVnd - b.priceVnd || (a.ids[0] < b.ids[0] ? -1 : 1)).slice(0, moiShop));
}

// 15/12 M1 (TĐH S66): đồ ăn vặt, đồ tiêu dùng trong feed vừa lật hết thì lấy đủ, không chịu trần món mỗi shop, và đọc lại trước khi quá 5 giờ (kệ khách).
// Vẫn qua toDeal (giá, ảnh, link, giờ nguồn) và vẫn bỏ shop trong SHOP_LOAI.
export const LAM_MOI_NHOM_MS = 2 * 3600000;
export function chonNhomRieng(rows, now, {tu = 30} = {}) {
  const ra = new Map();
  for (const r of rows) {
    const s = shopOf(r), d = s && !SHOP_DUYET[s] && !SHOP_LOAI[s] ? toDeal(r, SITES.shopee, now, {tu}) : null, n = d && nhomRieng(d);
    if (n && !ra.has(d.ids[0])) ra.set(d.ids[0], {...d, shop_id: s, shop_name: String(r.shop_name || '').slice(0, 80), nhom_rieng: n});
  }
  return [...ra.values()];
}

// 16/12 M1 (TĐH P0, Shopee còn 1 món): lượt 49680932794 dừng ngay ở 429 đầu tiên khi vòng mây cùng gọi AccessTrade. Nay chờ đúng giờ nguồn yêu cầu,
// không sớm hơn; thêm toiThieuMs để không gọi dồn. Không đổi khóa, không đổi cách gọi.
export const CHO_429 = {lan: 4, toiThieuMs: 5000, toiDaMs: 90000, tongMs: 150000}; // tổng chờ <= 150 giây: vòng mây cắt việc ở 600 giây, cắt giữa chừng là mất món đã đọc
export async function docTrang(goi, {ngu = ms => new Promise(r => setTimeout(r, ms)), so = {cho: 0, ms: 0}} = {}) {
  for (let lan = 1; ; lan++) {
    try { return await goi(); } catch (e) {
      const ms = Math.max(CHO_429.toiThieuMs * lan, (Number(e?.retryAfterMs) || 0) + 250);
      if (e?.http_status !== 429 || lan > CHO_429.lan || ms > CHO_429.toiDaMs || so.ms + ms > CHO_429.tongMs) throw e;
      so.cho++; so.ms += ms; await ngu(ms);
    }
  }
}

async function main() {
  const now = Date.now(), iso = new Date(now).toISOString();
  const db = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: db, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const token = await readToken(process.env.ACCESSTRADE_ENV_FILE);
  const pause = Number(process.env.PAUSE_MS || 4000);
  let cur = {page: 1, vong: 0, mon_vong: 0};
  try { const r = (await query('SELECT payload FROM jayt_kv WHERE key = ?', [CURSOR_KEY])).results?.[0]; if (r) cur = {...cur, ...JSON.parse(r.payload)}; } catch {}
  const startPage = cur.page, khoangDau = KHOANG[cur.khoang] ? cur.khoang : 0;
  let k = khoangDau;
  let page = startPage, count = null, pages = 0, stop = 'PAGE_CAP', doc = 0;
  const mon = new Map(), dongDoc = KHOANG.map(() => []), tongTheoKhoang = {}, cho429 = {cho: 0, ms: 0};
  for (let i = 0; i < 80; i++) {
    let x;
    try { x = await docTrang(() => rawGet(`${ORIGIN}/v1/datafeeds?domain=shopee.vn&limit=50&page=${page}${KHOANG[k].q}`, token, fetch, () => Date.now(), {tries: 1}), {so: cho429}); }
    catch (e) { stop = 'FETCH_' + (e?.http_status || String(e?.message || e).slice(0, 40)); break; }
    let body; try { body = JSON.parse(x.text.replace(/:\s*NaN\b/g, ': null')); } catch { stop = 'JSON_INVALID'; break; }
    const e = envelope(body); pages++; doc += e.rows.length;
    if (Number.isSafeInteger(e.count)) { count = e.count; tongTheoKhoang[KHOANG[k].tu] = count; }
    for (const r of e.rows) { const d = chonMon(r, now); if (d) mon.set(d.ids[0], d); }
    dongDoc[k].push(...e.rows);
    if (e.rows.length < 50 || (count != null && page * 50 >= count)) {
      if (k === KHOANG.length - 1) { stop = 'HET_TRANG'; break; }
      k++; page = 0; count = null; // sang khoảng giảm kế tiếp
    }
    page++;
    await new Promise(r => setTimeout(r, pause));
  }
  const tongTrang = count != null ? Math.ceil(count / 50) : null;
  const phuDu = stop === 'HET_TRANG', deu = KHOANG.flatMap((kh, i) => chonDeuShop(dongDoc[i], now, kh));
  const nhom = KHOANG.flatMap((kh, i) => chonNhomRieng(dongDoc[i], now, kh));
  for (const d of [...nhom, ...deu]) if (!mon.has(d.ids[0])) mon.set(d.ids[0], d);
  // Ghi món: đọc bản cũ theo id (giữ ẩn do máy kiểm, giữ mã đã ghép nếu giá không đổi), rồi upsert.
  const ids = [...mon.values()].flatMap(d => d.ids), olds = new Map();
  for (let k = 0; k < ids.length; k += 90) {
    const part = ids.slice(k, k + 90);
    for (const r of (await query(`SELECT id, payload FROM live_deals_multi WHERE id IN (${part.map(() => '?').join(',')})`, part)).results || []) { try { olds.set(r.id, JSON.parse(r.payload)); } catch {} }
  }
  const out = [];
  for (const d of mon.values()) {
    const old = d.ids.map(i => olds.get(i)).find(Boolean);
    if (old?.hiddenReason && now - Date.parse(old.hiddenAt) < 86400000) continue;
    if (!SHOP_DUYET[d.shop_id]) {
      if (old && now - Date.parse(old.observedAt) < (d.nhom_rieng ? LAM_MOI_NHOM_MS : LAM_MOI_MS)) continue;
      out.push({...await merge(d, old, iso), shop_id: d.shop_id});
      continue;
    }
    const m = await merge(d, old, iso);
    out.push({...m, shop_id: d.shop_id, het_mua: d.het_mua, nguon_phu: NGUON});
  }
  const thu = process.argv.includes('--dry-run');
  if (!thu) for (let k = 0; k < out.length; k += 18) {
    const part = out.slice(k, k + 18);
    await query('INSERT INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + part.map(() => '(?, ?, ?, ?, ?)').join(', ') + ' ON CONFLICT (id) DO UPDATE SET observed_at = excluded.observed_at, payload = excluded.payload',
      part.flatMap(d => [d.id, 'Shopee', iso, JSON.stringify(d), iso]));
  }
  if (!thu) await ghiKhoaGo(query, out, iso);
  // Hết mùa thì rút (luật 19i).
  const rut = thu ? 0 : (await query(`DELETE FROM live_deals_multi WHERE platform = 'Shopee' AND payload LIKE '%"nguon_phu":"${NGUON}"%' AND json_extract(payload, '$.het_mua') < ?`, [iso])).meta?.changes ?? 0;
  const next = phuDu ? {khoang: 0, page: 1, vong: cur.vong + 1, mon_vong: 0, vong_truoc: {xong: iso, mon: cur.mon_vong + out.filter(d => d.nguon_phu === NGUON).length}} : {...cur, khoang: k, page, mon_vong: cur.mon_vong + out.filter(d => d.nguon_phu === NGUON).length};
  if (!thu) await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, updated_at = excluded.updated_at',
    [CURSOR_KEY, JSON.stringify(next), iso, 'shopee-shop-ma-deals', iso]);
  const rep = {at: iso, nhom_rieng: nhom.reduce((o, d) => ({...o, [d.nhom_rieng]: (o[d.nhom_rieng] || 0) + 1}), {}), ...(thu ? {chay_thu: true} : {}), shops: Object.values(SHOP_DUYET), khoang_tu: KHOANG[khoangDau].tu, khoang_den: KHOANG[k].tu, tong_theo_khoang: tongTheoKhoang, trang_tu: startPage, trang_doc: pages, trang_den: page, tong_trang: tongTrang, total: count, stop, cho_429: cho429, phu_du_vong: phuDu, dong_doc: doc, mon_ghi: out.length, deu_shop: {shop: new Set(deu.map(d => d.shop_id)).size, chon: deu.length, ghi: out.filter(d => !d.nguon_phu || d.nguon_phu !== NGUON).length},
    mon_noel: out.filter(d => d.het_mua === HET_NOEL).length, rut_het_mua: rut};
  await mkdir('state/out', {recursive: true});
  await writeFile('state/out/shopee-shop-ma-deals.json', JSON.stringify(rep, null, 1));
  console.log('SHOP_MA_DEALS ' + JSON.stringify(rep));
  // Luật 3: đọc 0 trang là lỗi. 429 giữa vòng không phải lỗi (lượt sau đọc tiếp) trừ khi không đọc được trang nào.
  if (pages === 0) process.exit(1);
}
// 13/12 M2 (M6 đo): món ghi vào live_deals_multi phải có khóa 'go:<goPath>' trong resolver_links, nếu không /go phải dò cả bảng.
// Không dọn khóa hết hạn ở đây (don: false), vòng mây đã dọn.
export const ghiKhoaGo = (query, mon, iso) => publishGoAliases(query, mon.map(d => ({payload: JSON.stringify(d)})), iso, {don: false});
if (process.argv[1]?.endsWith('shopee-shop-ma-deals.mjs')) main().catch(e => { console.error('SHOP_MA_DEALS_FAIL', String(e?.message || e).slice(0, 160)); process.exit(1); });
