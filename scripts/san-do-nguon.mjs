// 09/12 Chủ tịch duyệt "làm Bước 0 và Bước 1 hai mục săn" (KE_HOACH_HAI_MUC_SAN_0912.md).
// Bước 0, dò nguồn: mở trang CÔNG KHAI của từng nguồn Săn live và Săn ăn uống (GET, không đăng nhập, không vượt
// chặn, không bấm link trong trang), ghi mã trả về, cỡ trang, số dấu hiệu kèo. Chạy trên GitHub Actions để biết
// nguồn nào máy trên mây đọc được (IP trung tâm dữ liệu hay bị chặn). Kết quả: state/san/do-nguon.json.
import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// muc: live | an. loai: lich (lịch phiên), keo (kèo/ưu đãi), gia (giá món).
export const NGUON = [
 {muc: 'live', ten: 'Telegram tag live Shopee', loai: 'lich', url: 'https://t.me/s/tagliveshopee'},
 {muc: 'live', ten: 'Telegram săn sale TikTok', loai: 'lich', url: 'https://t.me/s/sansaletiktok'},
 {muc: 'live', ten: 'Shopee Live (trang web)', loai: 'lich', url: 'https://live.shopee.vn/'},
 {muc: 'live', ten: 'Shopee Live API phiên đang chạy', loai: 'lich', url: 'https://live.shopee.vn/api/v1/homepage/replay?offset=0&limit=10'},
 {muc: 'live', ten: 'Lazada LazLive', loai: 'lich', url: 'https://www.lazada.vn/lazlive/'},
 {muc: 'live', ten: 'TikTok LIVE', loai: 'lich', url: 'https://www.tiktok.com/live'},
 {muc: 'live', ten: 'Shopee Mall (gian chính hãng)', loai: 'gia', url: 'https://shopee.vn/mall'},
 {muc: 'live', ten: 'LazMall', loai: 'gia', url: 'https://www.lazada.vn/lazmall/'},
 {muc: 'an', ten: 'Highlands khuyến mãi', loai: 'keo', url: 'https://www.highlandscoffee.com.vn/vn/tin-tuc-su-kien.html'},
 {muc: 'an', ten: 'Katinat', loai: 'keo', url: 'https://katinat.vn/'},
 {muc: 'an', ten: 'Phúc Long khuyến mãi', loai: 'keo', url: 'https://phuclong.com.vn/khuyen-mai'},
 {muc: 'an', ten: 'Starbucks Việt Nam', loai: 'keo', url: 'https://www.starbucks.vn/'},
 {muc: 'an', ten: 'Gong Cha', loai: 'keo', url: 'https://gongcha.com.vn/'},
 {muc: 'an', ten: 'The Coffee House', loai: 'keo', url: 'https://thecoffeehouse.com/'},
 {muc: 'an', ten: 'Lotteria khuyến mãi', loai: 'keo', url: 'https://www.lotteria.vn/khuyen-mai'},
 {muc: 'an', ten: 'KFC khuyến mãi', loai: 'keo', url: 'https://kfcvietnam.com.vn/vi/khuyen-mai.html'},
 {muc: 'an', ten: 'Jollibee khuyến mãi', loai: 'keo', url: 'https://jollibee.com.vn/khuyen-mai'},
 {muc: 'an', ten: "McDonald's", loai: 'keo', url: 'https://mcdonalds.vn/'},
 {muc: 'an', ten: "Domino's (đang đọc)", loai: 'keo', url: 'https://dominos.vn/promotion'},
 {muc: 'an', ten: 'Pizza Hut (đang đọc)', loai: 'keo', url: 'https://pizzahut.vn/'},
 {muc: 'an', ten: "Pizza 4P's", loai: 'keo', url: 'https://pizza4ps.com/vn/'},
 {muc: 'an', ten: 'Golden Gate (Gogi, Kichi)', loai: 'keo', url: 'https://ggg.com.vn/khuyen-mai/'},
 {muc: 'an', ten: 'Pasgo Đà Nẵng (đang đọc)', loai: 'keo', url: 'https://pasgo.vn/da-nang'},
 {muc: 'an', ten: 'ShopeeFood Đà Nẵng', loai: 'keo', url: 'https://shopeefood.vn/da-nang'},
 {muc: 'an', ten: 'GrabFood ưu đãi', loai: 'keo', url: 'https://food.grab.com/vn/vi/'},
 {muc: 'an', ten: 'Be ưu đãi', loai: 'keo', url: 'https://be.com.vn/uu-dai/'},
 {muc: 'an', ten: 'Telegram ShopeeFood', loai: 'keo', url: 'https://t.me/s/thanhsansaleshopeelazada'}
];

const DAU_HIEU = {
 mua1tang1: /mua\s*1\s*t[ặa]ng\s*1|1\s*t[ặa]ng\s*1|buy\s*1\s*get\s*1/gi,
 khongdong: /\b0\s*(đ|đồng|d)\b|miễn phí|tặng (ly|món|phần|nước)/gi,
 giam: /giảm\s*\d{1,2}\s*%|-\s*\d{1,2}\s*%|\d{1,2}\s*%\s*off/gi,
 dongia: /đồng giá\s*\d+/gi,
 live: /\blive\b|livestream|phiên live/gi,
 danang: /đà nẵng|da nang/gi,
 gio: /\b\d{1,2}[:h]\d{2}\b/g
};

// Chấm trang: đếm dấu hiệu trong chữ đã bỏ thẻ HTML. Trang chặn máy (captcha, đăng nhập, quá ít chữ) thì ghi rõ.
export function chamTrang({status = 0, text = '', finalUrl = ''} = {}) {
 const chu = String(text).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
 const dem = Object.fromEntries(Object.entries(DAU_HIEU).map(([k, re]) => [k, (chu.match(re) || []).length]));
 // Chỉ xét chữ hiện ra (nhiều trang nhúng reCAPTCHA trong script mà vẫn đọc được) và dấu trang thử thách thật.
 const chan = /captcha|verify you are human|access denied|unusual traffic|đăng nhập để tiếp tục/i.test(chu) || /cf-chl|captcha-delivery|px-captcha/i.test(text) || /\/(login|captcha|verify)/i.test(finalUrl);
 const keo = dem.mua1tang1 + dem.khongdong + dem.giam + dem.dongia;
 const ket = !(status >= 200 && status < 300) ? 'LOI_' + (status || 'MANG') : chan ? 'BI_CHAN' : chu.length < 400 ? 'TRANG_RONG' : keo + dem.live > 0 ? 'DOC_DUOC' : 'KHONG_DAU_HIEU';
 return {ket, chu_dai: chu.length, dem};
}

export async function doMot(n, fetchImpl = fetch) {
 const t0 = Date.now();
 try {
  const r = await fetchImpl(n.url, {redirect: 'follow', headers: {'user-agent': 'Mozilla/5.0 (compatible; JayT-do-nguon/1; +https://jayt43.com)', 'accept-language': 'vi-VN,vi;q=0.9'}, signal: AbortSignal.timeout(20000)});
  const text = (await r.text()).slice(0, 3e6);
  return {...n, http: r.status, url_cuoi: r.url, bytes: text.length, ms: Date.now() - t0, ...chamTrang({status: r.status, text, finalUrl: r.url})};
 } catch (e) {
  return {...n, http: 0, ms: Date.now() - t0, ket: 'LOI_MANG', loi: String(e?.cause?.code || e?.name || e).slice(0, 60)};
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const ra = [];
 for (let i = 0; i < NGUON.length; i += 6) ra.push(...await Promise.all(NGUON.slice(i, i + 6).map(n => doMot(n))));
 const tong = {};
 for (const r of ra) tong[r.muc + ':' + r.ket] = (tong[r.muc + ':' + r.ket] || 0) + 1;
 const may = process.env.GITHUB_ACTIONS ? 'github-actions' : 'may-nha';
 await mkdir('state/san', {recursive: true});
 await writeFile(`state/san/do-nguon-${may}.json`, JSON.stringify({at: new Date().toISOString(), may, tong, nguon: ra}, null, 1) + '\n');
 for (const r of ra) console.log([r.muc, r.ket, r.http, r.bytes ?? 0, JSON.stringify(r.dem ?? {}), r.ten].join(' | '));
 console.log(JSON.stringify({may, tong}));
 // Luật 3: chạy xong mà không nguồn nào đọc được là LỖI.
 if (!ra.some(r => r.ket === 'DOC_DUOC')) process.exitCode = 1;
}
