// The first card of "Deal hôm nay" doubles as the hero. For Da Nang students and office workers,
// the hero prioritizes mass-appeal non-book everyday/tech/care items in 25.000đ .. 700.000đ with a real image and real saving.
// Niche camera/replacement-remote accessories are demoted below everyday items; books and >700.000đ / bulky appliances only fall back last.

import {isListOverHistory} from './history-saving.mjs';

const uwb = body => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${body})(?![\\p{L}\\p{N}_])`, 'iu');

const BOOK_RE = /^(?:sách|sach|combo\s+sách|bộ\s+sách|truyện)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:toeic|ielts|giáo\s+trình|luyện\s+thi|quét\s+mã\s+qr\s+sau\s+sách|gồm\s+sách)(?![\p{L}\p{N}_])/iu;
const SMALL_ACCESSORY_PREFIX_RE = /^(?:remote|điều\s+khiển|khung\s+treo|giá\s+treo|giá\s+đỡ|ốp|vỏ\s+bọc|túi\s+bọc|bọc\s+che|chân\s+đế|cáp|dây)(?![\p{L}\p{N}_])/iu;
const BULKY_APPLIANCE_RE = uwb('tủ\\s+lạnh|tủ\\s+đông|tủ\\s+mát|tủ\\s+chăm\\s+sóc\\s+quần\\s+áo|máy\\s+giặt|máy\\s+sấy\\s+(?:quần\\s+áo|bơm\\s+nhiệt|\\d+\\s*kg)|máy\\s+sấy\\s+aqua|máy\\s+sấy\\s+lg|máy\\s+sấy\\s+samsung|máy\\s+sấy\\s+electrolux|tháp\\s+giặt|giặt\\s+sấy|điều\\s+hòa|máy\\s+lạnh|tivi|smart\\s+tv|google\\s+tv|android\\s+tv');

const JUNK_SKU_RE = /(?:phối\s+tinh\s+(?:heo|lợn)|thụ\s+tinh\s+(?:lợn|heo|gia\s+súc|bò)|dụng\s+cụ\s+thú\s+y|(?<![\p{L}\p{N}_])thú\s+y(?![\p{L}\p{N}_])|dây\s+buộc\s+cành|kìm\s+buộc\s+cành|thuốc\s+trừ\s+sâu|thuốc\s+diệt\s+cỏ|thẻ\s+cảm\s+ơn(?:\s+quý\s+khách)?|link\s+thanh\s+toán|(?<![\p{L}\p{N}_])(?:đơn|phôi|link)\s+live(?![\p{L}\p{N}_])|bản\s+vẽ\s+vương\s+miện|(?<![\p{L}\p{N}_])vương\s+miện(?![\p{L}\p{N}_])|miss\s+universe|miss\s+cosmo|mgi\s+all\s+stars|miss\s+grand|miss\s+earth|(?<![\p{L}\p{N}_])tặng\s+khách(?![\p{L}\p{N}_])|tặng\s+cô\s+giáo|(?:phụ\s+gia\s+)?súc\s+béc(?:\s+dầu)?|béc\s+dầu\s+diesel|jetcleaner\s+diesel|(?:bộ\s+)?ốc\s+wave(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])ốc\s+salaya(?![\p{L}\p{N}_])|chân\s+chống[^\n]*xe\s+điện|khuôn\s+(?:silicon|ép\s+silicon|rau\s+câu|thạch|làm\s+bánh\s+sinh\s+nhật|làm\s+bánh\s+rau\s+câu|con\s+gấu)|bánh\s+trung\s+thu|quà\s+tặng\s+trung\s+thu|vòng\s+bi\s+bạc\s+đạn|bạc\s+đạn\s+nsk|khớp\s+nối\s+nhanh|đầu\s+cái\s+ren|giàn\s+xà\s+đơn|(?<![\p{L}\p{N}_])xà\s+kép(?![\p{L}\p{N}_])|máy\s+tập\s+tổng\s+hợp|trang\s+trí\s+quán(?:\s+trà\s+sữa|\s+cà\s+phê|\s+ăn)?|thu\s+hút\s+khách\s+hàng|xuất\s+hóa\s+đơn\s+công\s+ty|điện\s+thoại[^\n]{0,25}trẻ\s+em|đồng\s+hồ\s+định\s+vị\s+trẻ\s+em|(?<![\p{L}\p{N}_])masstel(?![\p{L}\p{N}_])|carrie\s+junior|(?<![\p{L}\p{N}_])maboo\d*(?![\p{L}\p{N}_])|siêu\s+thị\s+mẹ\s+bé|(?<![\p{L}\p{N}_])pigeon(?![\p{L}\p{N}_])|nhấn\s+đậu\s+thôi\s+nôi|(?<![\p{L}\p{N}_])thôi\s+nôi(?![\p{L}\p{N}_])|đồ\s+chơi\s+(?:giáo\s+dục|lắp\s+ráp|xếp\s+hình|khối\s+nam\s+châm|trẻ\s+em|cho\s+bé)|xếp\s+hình\s+12\s+con\s+giáp|con\s+dấu\s+tạo\s+phép\s+tính|xúc\s+xắc\s+lục\s+lạc|tăm\s+cay\s+học\s+sinh|thịt\s+hổ|xúc\s+xích\s+mắt|ăn\s+vặt\s+tuổi\s+thơ|đậu\s+đũa\s+kiều)/iu;

const JUNK_SKU_FOLDED_RE = /(?:phoi\s+tinh\s+(?:heo|lon)|thu\s+tinh\s+(?:lon|heo|gia\s+suc)|dung\s+cu\s+thu\s+y|\bthu\s+y\b|day\s+buoc\s+canh|kim\s+buoc\s+canh|thuoc\s+tru\s+sau|the\s+cam\s+on(?:\s+quy\s+khach)?|link\s+thanh\s+toan|\b(?:don|phoi|link)\s+live\b|ban\s+ve\s+vuong\s+mien|\bvuong\s+mien\b|miss\s+universe|miss\s+cosmo|mgi\s+all\s+stars|miss\s+grand|miss\s+earth|\btang\s+khach\b|tang\s+co\s+giao|(?:phu\s+gia\s+)?suc\s+bec(?:\s+dau)?|bec\s+dau\s+diesel|(?:bo\s+)?oc\s+wave\b|\boc\s+salaya\b|khuon\s+(?:silicon|ep\s+silicon|rau\s+cau|thach|lam\s+banh\s+sinh\s+nhat|lam\s+banh\s+rau\s+cau|con\s+gau)|banh\s+trung\s+thu|qua\s+tang\s+trung\s+thu|vong\s+bi\s+bac\s+dan|khop\s+noi\s+nhanh|dau\s+cai\s+ren|gian\s+xa\s+don|\bxa\s+kep\b|trang\s+tri\s+quan\s+tra\s+sua|thu\s+hut\s+khach\s+hang|dien\s+thoai[^\n]{0,25}tre\s+em|\bmasstel\b|carrie\s+junior|\bmaboo\d*\b|sieu\s+thi\s+me\s+be|\bpigeon\b|\bthoi\s+noi\b|do\s+choi\s+(?:giao\s+duc|lap\s+rap|xep\s+hinh|khoi\s+nam\s+cham)|xep\s+hinh\s+12\s+con\s+giap|con\s+dau\s+tao\s+phep\s+tinh|xuc\s+xac\s+luc\s+lac|tam\s+cay\s+hoc\s+sinh|thit\s+ho|xuc\s+xich\s+mat|an\s+vat\s+tuoi\s+tho|dau\s+dua\s+kieu)/i;

const KIDS_NON_BOOK_RE = /(?<![\p{L}\p{N}_])(?:cho\s+bé(?:\s+gái|\s+trai|\s+yêu|\s+sơ\s+sinh)?|bé\s+gái|bé\s+trai|trẻ\s+sơ\s+sinh|quần\s+áo\s+trẻ\s+em|giày\s+dép\s+trẻ\s+em|sữa\s+tắm\s+gội[^\n]*cho\s+bé)(?![\p{L}\p{N}_])/iu;

const CHILDREN_BOOK_RE = /(?:bút\s+sáp\s+màu|bé\s+tập\s+kể\s+chuyện|thị\s+trấn\s+nấm|chim\s+đa\s+đa|sophie\s+quire|người\s+gác\s+truyện|cổ\s+tích\s+cho\s+bé|truyện\s+thiếu\s+nhi|sách\s+thiếu\s+nhi|sách\s+tô\s+màu|(?<![\p{L}\p{N}_])ehon(?![\p{L}\p{N}_])|mẫu\s+giáo|(?<![\p{L}\p{N}_])lớp\s*[1-9](?![\p{L}\p{N}_])|\b\d\s*[-–]\s*\d+\s*tuổi\b)/iu;

const NICHE_ACCESSORY_RE = /(?:dây\s+đeo[^\n]*máy\s+ảnh|túi\s+máy\s+ảnh|bọc\s+che\s+mưa[^\n]*máy\s+ảnh|quạt\s+làm\s+mát\s+máy\s+ảnh|ống\s+kính\s+(?:camera|điện\s+thoại|máy\s+ảnh)|(?<![\p{L}\p{N}_])apexel(?![\p{L}\p{N}_])|camera\s+(?:ip\s+)?ngoài\s+trời|ulanzi\s+m10|đèn\s+led\s+trợ\s+sáng\s+từ\s+tính|(?<![\p{L}\p{N}_])fungus(?![\p{L}\p{N}_])|điều\s+khiển\s+flash|chân\s+máy\s+ảnh|khung\s+gắn\s+tròng\s+kính|gọng\s+kính\s+rokid|cáp\s+sạc\s+rokid|remote\s+điều\s+khiển|điều\s+khiển\s+(?:thay\s+thế|điều\s+hòa|điều\s+hoà|tivi|tv\b)|(?:giá|khung)\s+treo\s+tivi|(?:lắc|lăc)\s+chân\s+nữ(?:\s+bạc|[^\n]*bạc\s+ta)|lắc\s+tay\s+nữ\s+bạc|mặt\s+cỏ\s+4\s+lá\s+bạc|nhẫn[^\n]*bạc\s+ta|(?:bông|hoa)\s+tai[^\n]*bạc\s+(?:ta|925)|móc\s+khóa\s+bạc|túi\s+đeo\s+chéo\s+nữ\s+29k|xả\s+hàng[^\n]*túi\s+xách[^\n]*29k|gia\s+vị\s+lẩu\s+cay\s+tứ\s+xuyên|mô\s+hình\s+(?:tượng|nhân\s+vật|one\s+piece|gojo|chainsaw)|bộ\s+trò\s+chơi\s+ô\s+ăn\s+quan|postcard\s+(?:decor|vintage|decal)|tranh\s+dán\s+tường)/iu;

export function cleanProductTitle(rawTitle) {
 if (typeof rawTitle !== 'string') return '';
 let t = rawTitle.normalize('NFC').replace(/&amp;?/gi, '&').replace(/\s+/g, ' ').trim();
 if (!t) return '';
 // Fix glued trailing category tags like "làm sạchPhụ Kiện" or "chống thấmGia Dụng"
 t = t.replace(/([\p{Ll}])((?:Phụ\s*Kiện|Gia\s*Dụng|Làm\s*Đẹp|Thời\s*Trang|Nhà\s*Cửa|Đời\s*Sống|Văn\s*Phòng\s*Phẩm|Chăm\s*Sóc\s*Cá\s*Nhân)\b.*)$/u, '$1');
 // 04/12: chỉ tách khi cả từ bên trái viết thường và dài >= 2 chữ ("sạchHàng"); giữ 20000mAh, iPhone, AirPods, MacBook
 t = t.replace(/(^|[^\p{L}\p{N}])(\p{Ll}{2,})(?=\p{Lu}\p{Ll})/gu, '$1$2 ');
 // Fix common feed typos (e.g. Collins B2 Uper -> Upper)
 t = t.replace(/\bUper\b/g, 'Upper').replace(/\buper\b/g, 'upper');
 // Strip repetitive SEO keyword tails after comma/pipe when lead clause is descriptive
 const parts = t.split(/\s*\|\s*/);
 if (parts[0] && parts[0].length >= 20) t = parts[0];
 const commaParts = t.split(/\s*,\s*/);
 if (commaParts.length >= 3 && commaParts[0].length >= 18) {
  const head2 = `${commaParts[0]}, ${commaParts[1]}`;
  const tail = commaParts.slice(2).join(', ');
  if (/\b(hot\s*trend|freeship|giá\s*rẻ|siêu\s*bền|quà\s*tặng\s*học\s*sinh\s*quà\s*tặng|style\s*hàn\s*quốc|for\s+women|for\s+men|high\s+quality|fashion)\b/iu.test(tail) || tail.length > 48) {
   t = head2;
  }
 }
 return t.replace(/[,;:\s–—-]+$/u, '').replace(/\s+/g, ' ').trim();
}

const LIFESTYLE_FAVORED_RE = uwb('bình\\s+giữ\\s+nhiệt|ly\\s+giữ\\s+nhiệt|cốc\\s+giữ\\s+nhiệt|tai\\s+nghe|loa\\s+bluetooth|cáp\\s+sạc|củ\\s+sạc|sạc\\s+nhanh|sạc\\s+dự\\s+phòng|pin\\s+dự\\s+phòng|chuột|bàn\\s+phím|giá\\s+đỡ\\s+laptop|giá\\s+đỡ\\s+điện\\s+thoại|đế\\s+tản\\s+nhiệt|hub\\s+chuyển\\s+đổi|hub\\s+usb|đèn\\s+bàn|đèn\\s+học|đèn\\s+led|đèn\\s+trợ\\s+sáng|ấm\\s+đun|ấm\\s+siêu\\s+tốc|cây\\s+lau\\s+nhà|chổi\\s+lau\\s+nhà|gối|balo|ba\\s+lô|túi\\s+chống\\s+sốc|sổ\\s+tay|hộp\\s+bút|bàn\\s+chải\\s+điện|máy\\s+sấy\\s+tóc|sữa\\s+rửa\\s+mặt|nước\\s+tẩy\\s+trang|kem\\s+chống\\s+nắng|nước\\s+xả|nước\\s+giặt|sữa\\s+tắm|dầu\\s+gội|lăn\\s+khử\\s+mùi|gương\\s+trang\\s+điểm');

const HERO_TECH_RE = uwb('đèn\\s+led|đèn\\s+bàn|đèn\\s+học|đèn\\s+trợ\\s+sáng|tai\\s+nghe|loa|chuột|bàn\\s+phím|cáp\\s+sạc|củ\\s+sạc|sạc\\s+nhanh|sạc\\s+dự\\s+phòng|pin\\s+dự\\s+phòng|giá\\s+đỡ|đế\\s+tản\\s+nhiệt|hub|ổ\\s+cắm|túi\\s+chống\\s+sốc|ốp\\s+lưng');
const HERO_CARE_RE = uwb('bình\\s+giữ\\s+nhiệt|ly\\s+giữ\\s+nhiệt|cốc\\s+giữ\\s+nhiệt|cây\\s+lau\\s+nhà|chổi\\s+lau\\s+nhà|nước\\s+tẩy\\s+trang|sữa\\s+rửa\\s+mặt|kem\\s+chống\\s+nắng|nước\\s+xả|nước\\s+giặt|sữa\\s+tắm|dầu\\s+gội|lăn\\s+khử\\s+mùi|gối|ấm\\s+đun|ấm\\s+siêu\\s+tốc|gương\\s+trang\\s+điểm|khăn\\s+tắm|khăn\\s+mặt|serum|tinh\\s+chất|mặt\\s+nạ|dưỡng\\s+da|bàn\\s+chải|máy\\s+sấy\\s+tóc');
const SAFE_GO_RE = /^\/go\/snapshot-[A-Za-z0-9_-]+$/;

function foldAscii(value) {
 return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
}

export function isChildrenBook(itemOrTitle) {
 if (!itemOrTitle) return false;
 const raw = typeof itemOrTitle === 'string'
  ? itemOrTitle
  : `${itemOrTitle.title ?? ''} ${itemOrTitle.name_vi ?? ''} ${itemOrTitle.name ?? ''} ${itemOrTitle.read_when?.text ?? ''}`;
 const text = String(raw).normalize('NFC').trim();
 if (!text) return false;
 return CHILDREN_BOOK_RE.test(text);
}

export function isExcludedJunkSku(itemOrTitle) {
 if (!itemOrTitle) return false;
 const raw = typeof itemOrTitle === 'string'
  ? itemOrTitle
  : `${itemOrTitle.title ?? ''} ${itemOrTitle.name_vi ?? ''} ${itemOrTitle.name ?? ''} ${itemOrTitle.reason ?? ''}`;
 const text = String(raw).normalize('NFC').trim();
 if (!text) return false;
 if (JUNK_SKU_RE.test(text) || JUNK_SKU_FOLDED_RE.test(foldAscii(text))) return true;
 const bookLike = typeof itemOrTitle === 'object' && itemOrTitle !== null
  ? isHeroBook(itemOrTitle)
  : BOOK_RE.test(text);
 if (!bookLike && KIDS_NON_BOOK_RE.test(text)) return true;
 return false;
}

// 06/12 TĐH (Carbon I1): dụng cụ sửa/bảo dưỡng xe (xả phanh, dầu phanh, tháo xích...) là món ngách, không đứng màn đầu.
const NICHE_VEHICLE_TOOL_RE = /(?<![\p{L}\p{N}])(?:(?:xả|bơm|dầu|má|dây)\s+phanh|phanh\s+dầu|dụng\s+cụ\s+(?:sửa|tháo)[^\n]{0,30}(?:xe\s+(?:đạp|máy|hơi)|ô\s*tô|mô\s*tô)|(?:tháo|cắt|nối)(?:\s+lắp)?\s+xích|vá\s+(?:săm|lốp))(?![\p{L}\p{N}])/iu;

export function isNicheAccessory(item) {
 const title = String(typeof item === 'string' ? item : (item?.title ?? item?.name_vi ?? item?.name ?? '')).normalize('NFC').trim();
 return Boolean(title) && (NICHE_ACCESSORY_RE.test(title) || NICHE_VEHICLE_TOOL_RE.test(title));
}

export function isMassAppealItem(item) {
 if (isExcludedJunkSku(item) || isNicheAccessory(item)) return false;
 const title = String(typeof item === 'string' ? item : (item?.title ?? item?.name_vi ?? item?.name ?? '')).normalize('NFC').trim();
 return Boolean(title) && LIFESTYLE_FAVORED_RE.test(title);
}

export function isHeroBook(item) {
 const title = String(item?.title ?? '').trim();
 const cat = String(item?.category ?? '').trim().toLowerCase();
 return cat === 'sách' || cat === 'sach' || BOOK_RE.test(title) || String(item?.id ?? '').includes('book-');
}

export function itemComboDomain(item) {
 if (!item) return 'care_home';
 if (isHeroBook(item) || isChildrenBook(item)) return 'book';
 const cat = String(item?.category ?? '').normalize('NFC').trim().toLowerCase();
 const title = String(item?.title ?? item?.name_vi ?? item?.name ?? '').normalize('NFC').trim();
 if (cat === 'thời trang' || /\b(áo\s+thun|áo\s+khoác|áo\s+sơ\s+mi|áo\s+giữ\s+nhiệt|áo\s+croptop|áo\s+2\s+dây|chân\s+váy|quần\s+jean|quần\s+legging|bông\s+tai|khuyên\s+tai|ví\s+nữ)\b/iu.test(title)) {
  return 'fashion';
 }
 if (['phụ kiện', 'văn phòng phẩm', 'thiết bị số', 'công nghệ'].includes(cat) || HERO_TECH_RE.test(title) || /\b(sổ\s+tay|bút|balo|ba\s+lô|cọ\s+vệ\s+sinh\s+tai\s+nghe|kính[^\n]*ánh\s+sáng\s+xanh|thẻ\s+nhớ|ổ\s+cứng|máy\s+ảnh|thiệp)\b/iu.test(title)) {
  return 'tech_desk';
 }
 return 'care_home';
}

export function classifyDealBucket(item) {
 if (isHeroBook(item)) return 'book';
 const price = Number(item?.priceVnd || item?.listingPrice || 0);
 if (price > 0 && price < 65000) return 'under65k';
 const domain = itemComboDomain(item);
 if (domain === 'tech_desk' && price >= 65000 && price <= 700000) return 'tech_150_600';
 if ((domain === 'care_home' || domain === 'fashion') && price >= 65000 && price <= 450000) return 'essential_80_350';
 return 'other';
}

export function isBulkyAppliance(item) {
 const title = String(item?.title ?? '').trim();
 const price = Number(item?.priceVnd);
 if (SMALL_ACCESSORY_PREFIX_RE.test(title) && Number.isFinite(price) && price > 0 && price <= 700000) return false;
 return BULKY_APPLIANCE_RE.test(title);
}

function hasValidHeroImage(item) {
 const img = item?.image ?? item?.media?.src;
 if (typeof img !== 'string' || !img.trim()) return false;
 if (/\.svg(?:$|\?)/i.test(img)) return false;
 if (/ai[_-]generated|midjourney|dalle|stable[_-]diffusion/i.test(img)) return false;
 if (item?.media?.fallback?.active === true) return false;
 return img.startsWith('/assets/deals/') || /^https:\/\/[^\s<>"'\\]+$/i.test(img);
}

export function heroScore(item) {
 if (isExcludedJunkSku(item) || isListOverHistory(item)) return 0;
 const saving = Number(item?.saving_vnd), sold = Number(item?.sold ?? item?.units_sold);
 const price = Number(item?.priceVnd);
 if (!(saving > 0) || !hasValidHeroImage(item) || !(price > 0)) return 0;
 return saving * (1 + Math.log10(1 + (Number.isFinite(sold) && sold > 0 ? sold : 0)));
}

function declaredTierBScore(item) {
 if (isExcludedJunkSku(item) || isListOverHistory(item)) return 0;
 const pct = Number(item?.sale_pct_declared);
 const price = Number(item?.priceVnd);
 if (item?.deal_tier !== 'B' || !(pct >= 15 && pct <= 50) || !hasValidHeroImage(item) || !(price > 0)) return 0;
 const impliedSaving = Math.round((price * pct) / (100 - pct));
 return impliedSaving * 0.85;
}

function lifestyleBoost(item) {
 if (isNicheAccessory(item)) return 0.65;
 if (isMassAppealItem(item)) return 1.25;
 const cat = String(item?.category ?? '').toLowerCase();
 if (['phụ kiện', 'gia dụng', 'làm đẹp', 'văn phòng phẩm'].includes(cat)) return 1.1;
 return 1;
}

export function pickHeroIndex(items, {window = 12, minPrice = 25000, maxPrice = 700000} = {}) {
 const slice = (items ?? []).slice(0, Math.max(0, window));
 // Tiers:
 // 0 = mass-appeal non-book non-bulky 25k..700k (Tier A)
 // 1 = general non-niche non-book non-bulky 25k..700k (Tier A)
 // 2 = mass-appeal non-book non-bulky 25k..700k (Tier B)
 // 3 = general non-niche non-book non-bulky 25k..700k (Tier B)
 // 4 = niche accessory 25k..700k (camera strap/lens, replacement remote, TV mount)
 // 5 = non-book non-bulky < minPrice (<= maxPrice)
 // 6 = non-book non-bulky <= 2M
 // 7 = other non-book
 // 8 = book fallback
 const bestByTier = new Map();

 const consider = (tier, index, weightedScore) => {
  if (!(weightedScore > 0)) return;
  const prev = bestByTier.get(tier);
  if (!prev || weightedScore > prev.score) {
   bestByTier.set(tier, {index, score: weightedScore});
  }
 };

 for (const [index, item] of slice.entries()) {
   if (isExcludedJunkSku(item) || isListOverHistory(item)) continue;
  const price = Number(item?.priceVnd);
  const book = isHeroBook(item);
  const bulky = isBulkyAppliance(item);
  const niche = isNicheAccessory(item);
  const mass = isMassAppealItem(item);
  const baseScore = heroScore(item);

  if (baseScore > 0) {
   if (book) {
    consider(8, index, baseScore);
   } else if (!bulky && price >= minPrice && price <= maxPrice) {
    if (mass) consider(0, index, baseScore * lifestyleBoost(item));
    else if (!niche) consider(1, index, baseScore * lifestyleBoost(item));
    else consider(4, index, baseScore * lifestyleBoost(item));
   } else if (!bulky && price > 0 && price <= maxPrice) {
    consider(5, index, baseScore * lifestyleBoost(item));
   } else if (!bulky && price <= 2000000) {
    consider(6, index, baseScore);
   } else {
    consider(7, index, baseScore);
   }
  } else if (!book && !bulky && price >= minPrice && price <= maxPrice) {
   const tierB = declaredTierBScore(item);
   if (tierB > 0) {
    if (mass) consider(2, index, tierB * lifestyleBoost(item));
    else if (!niche) consider(3, index, tierB * lifestyleBoost(item));
    else consider(4, index, tierB * lifestyleBoost(item));
   }
  }
 }

 for (const tier of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
  if (bestByTier.has(tier)) return bestByTier.get(tier).index;
 }
 return -1;
}

// Moves the chosen card to the front; every other card keeps its order.
export function promoteHero(items, options) {
 const index = pickHeroIndex(items, options);
 if (index <= 0) return {items: [...(items ?? [])], moved: null};
 return {items: [items[index], ...items.slice(0, index), ...items.slice(index + 1)], moved: {from: index, id: items[index].id}};
}

function deckRankScore(item, fromDeals) {
 const price = Number(item?.priceVnd) || 0;
 const baseA = heroScore(item);
 const baseB = declaredTierBScore(item);
 const sold = Number(item?.units_sold ?? item?.sold) || 0;
 const listingSignal = Math.min(price * 0.25, 60000) * (1 + Math.log10(1 + Math.max(0, sold)));
 const raw = baseA > 0 ? baseA + 200000 : (baseB > 0 ? baseB + 100000 : listingSignal);
 const dealBonus = fromDeals ? 50000 : 0;
 const bandBonus = price >= 25000 && price <= 700000 ? 100000 : (price > 0 && price < 25000 ? 40000 : 0);
 return (raw + dealBonus + bandBonus) * lifestyleBoost(item);
}

function toHeroDeckCard(slotKey, label, entry) {
 const {item, sourceKind} = entry;
 const img = String(item.image ?? item.media?.src).trim();
 const title = String(item.title ?? item.name ?? '').trim();
 const shortTitle = typeof item.title_short === 'string' && item.title_short.trim()
  ? item.title_short.trim()
  : title.slice(0, 60).trim();
 return {
  key: slotKey,
  label,
  itemId: item.id,
  id: item.id,
  title,
  title_short: shortTitle,
  platform: item.platform,
  priceVnd: item.priceVnd,
  price_original: Number.isSafeInteger(item.price_original) && item.price_original > item.priceVnd ? item.price_original : null,
  saving_vnd: Number.isSafeInteger(item.saving_vnd) && item.saving_vnd > 0 ? item.saving_vnd : null,
  sale_pct_declared: Number.isInteger(item.sale_pct_declared) && item.sale_pct_declared > 0 ? item.sale_pct_declared : null,
  price_after_coupon: Number.isSafeInteger(item.price_after_coupon) && item.price_after_coupon > 0 ? item.price_after_coupon : null,
  best_coupon_code: typeof item.best_coupon?.code === 'string' ? item.best_coupon.code : null,
  image: img,
  goPath: item.goPath,
  sourceKind
 };
}

/**
 * Build a 4-taste Hero Deck (`top`, `tech`, `care`, `student`) pointing to distinct, curated, non-book, non-bulky items.
 */
export function buildHeroDeck(deals = [], listingOffers = []) {
 const pool = [];
 const seenPoolIds = new Set();
 const pushCandidate = (item, sourceKind) => {
  if (!item || typeof item !== 'object' || !item.id || seenPoolIds.has(item.id)) return;
  if (isExcludedJunkSku(item) || isHeroBook(item) || isBulkyAppliance(item) || isListOverHistory(item)) return;
  const price = Number(item.priceVnd);
  if (!Number.isSafeInteger(price) || price <= 0) return;
  if (!hasValidHeroImage(item) || !SAFE_GO_RE.test(String(item.goPath ?? ''))) return;
  seenPoolIds.add(item.id);
  pool.push({
   item,
   sourceKind,
   score: deckRankScore(item, sourceKind === 'deals')
  });
 };

 for (const d of deals ?? []) pushCandidate(d, 'deals');
 for (const lo of listingOffers ?? []) pushCandidate(lo, 'listingOffers');

 const usedIds = new Set();
 const pickBest = (predicate, fallbackPredicate = () => true) => {
  const primary = pool
   .filter(c => !usedIds.has(c.item.id) && predicate(c.item, c))
   .sort((a, b) => b.score - a.score);
  if (primary.length) {
   usedIds.add(primary[0].item.id);
   return primary[0];
  }
  const secondary = pool
   .filter(c => !usedIds.has(c.item.id) && fallbackPredicate(c.item, c))
   .sort((a, b) => b.score - a.score);
  if (secondary.length) {
   usedIds.add(secondary[0].item.id);
   return secondary[0];
  }
  return null;
 };

 const deck = [];

 // 1. top: Đáng chốt nhất (align with Hero #1 if it is a <=700K non-niche mass-appeal item)
 const firstDealEntry = pool.find(c => c.sourceKind === 'deals' && c.item.id === deals?.[0]?.id && c.item.priceVnd >= 25000 && c.item.priceVnd <= 700000 && !isNicheAccessory(c.item));
 let topHit = null;
 if (firstDealEntry) {
  usedIds.add(firstDealEntry.item.id);
  topHit = firstDealEntry;
 } else {
  topHit = pickBest(
   it => it.priceVnd >= 25000 && it.priceVnd <= 700000 && isMassAppealItem(it),
   it => it.priceVnd <= 700000 && !isNicheAccessory(it)
  ) ?? pickBest(() => true);
 }
 if (topHit) deck.push(toHeroDeckCard('top', 'Đáng chốt nhất', topHit));

 // 2. tech: Bàn làm việc & Tech (prioritize true tech/desk gear like LED lamps, chargers, audio, mice, stands before general stationery)
 const techHit = pickBest(
  it => it.priceVnd >= 25000 && it.priceVnd <= 700000 && !isNicheAccessory(it) && HERO_TECH_RE.test(it.title),
  it => it.priceVnd >= 25000 && it.priceVnd <= 700000 && !isNicheAccessory(it) && ['Phụ kiện', 'Công nghệ', 'Văn phòng phẩm'].includes(it.category)
 ) ?? pickBest(it => it.priceVnd <= 700000);
 if (techHit) deck.push(toHeroDeckCard('tech', 'Bàn làm việc & Tech', techHit));

 // 3. care: Nhà cửa & Cá nhân
 const careHit = pickBest(
  it => it.priceVnd >= 25000 && it.priceVnd <= 700000 && !isNicheAccessory(it) && (HERO_CARE_RE.test(it.title) || ['Gia dụng', 'Làm đẹp'].includes(it.category)),
  it => it.priceVnd <= 700000 && (HERO_CARE_RE.test(it.title) || ['Gia dụng', 'Làm đẹp'].includes(it.category))
 ) ?? pickBest(it => it.priceVnd <= 700000);
 if (careHit) deck.push(toHeroDeckCard('care', 'Nhà cửa & Cá nhân', careHit));

 // 4. student: Dưới 100K
 const studentHit = pickBest(
  it => it.priceVnd >= 15000 && it.priceVnd <= 100000 && isMassAppealItem(it),
  it => it.priceVnd > 0 && it.priceVnd <= 100000 && !isNicheAccessory(it)
 ) ?? pickBest(it => it.priceVnd > 0 && it.priceVnd <= 100000);
 if (studentHit) deck.push(toHeroDeckCard('student', 'Dưới 100K', studentHit));

 return deck;
}
