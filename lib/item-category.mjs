// V2-11723: Phan loai loai mon (type_key) va danh muc (category) dung chung cho lop dung snapshot/bundle.
// Dong bo tu dien LOAI_MON tu studio/ui/t5/detail.js (dot 51): uu tien cum chi loai xuat hien som nhat
// trong phan dau ten mon (bo ngoac vuong/tron/【..】 va so thuan; trung vi tri thi cum dai hon thang).
// Ten mo ho khong ro loai tra ve null, khong doan bua.

export const FEED_CATEGORY_MAP = Object.freeze({
 '4405': 'Chăm sóc cá nhân',
 '10550': 'Chăm sóc cá nhân',
 '10100539': 'Gia dụng',
 '8799': 'Thời trang',
 'camera': 'Điện tử',
 'electronics': 'Điện tử',
 'phone': 'Điện tử',
 'smartphone': 'Điện tử',
 'laptop': 'Điện tử',
 'accessories': 'Phụ kiện',
 'books': 'Sách',
 'book': 'Sách',
 'fashion': 'Thời trang',
 'beauty': 'Chăm sóc cá nhân',
 'personal care': 'Chăm sóc cá nhân',
 'home': 'Gia dụng',
 'home & living': 'Gia dụng',
 'food': 'Thực phẩm & đồ uống',
 'groceries': 'Thực phẩm & đồ uống',
 'shoes': 'Giày dép',
 'footwear': 'Giày dép',
 'stationery': 'Văn phòng phẩm',
 'toys': 'Đồ chơi',
 'pets': 'Thú cưng'
});

const GENERIC_CATEGORY_RE = /^(?:khác|tổng\s+hợp|general|other|tiêu\s+dùng|gia\s+dụng\s*&\s*tiêu\s+dùng|unknown|none|n\/a)$/iu;

export const LOAI_MON = Object.freeze({
 'giu-nhiet': ['giữ nhiệt', 'bình nước', 'bình đựng nước'],
 'tai-nghe': ['tai nghe', 'earphone', 'earbuds', 'headphone', 'airpods', 'galaxy buds'],
 'sac-du-phong': ['sạc dự phòng', 'pin dự phòng', 'pin sạc dự phòng', 'power bank'],
 'cap-sac': ['cáp sạc', 'dây sạc', 'dây cáp', 'cáp usb', 'cáp type', 'cáp lightning'],
 'cu-sac': ['củ sạc', 'cốc sạc', 'bộ sạc', 'adapter sạc', 'đế sạc', 'sạc nhanh', 'sạc'],
 'hub-usb': ['hub usb', 'hub chuyển đổi', 'đầu đọc thẻ'],
 'the-nho': ['thẻ nhớ', 'ổ cứng', 'usb'],
 'ong-kinh': ['ống kính', 'đèn flash', 'chân máy ảnh', 'tripod'],
 'co-ve-sinh': ['cọ vệ sinh', 'bộ vệ sinh'],
 'day-deo': ['dây đeo'],
 'tan-nhiet': ['tản nhiệt', 'đế tản nhiệt'],
 'ke': ['kệ', 'tủ giày', 'giá để'],
 'moc-treo': ['móc treo', 'móc dán', 'giá treo'],
 'tui-dung': ['túi đựng', 'túi zip', 'túi rác'],
 'chuot': ['chuột'],
 'lot-chuot': ['lót chuột', 'bàn di chuột'],
 'ban-phim': ['bàn phím'],
 'loa': ['loa'],
 'micro': ['microphone', 'micro thu âm', 'micro không dây', 'mic thu âm'],
 'balo': ['balo', 'ba lô', 'backpack'],
 'tui-xach': ['túi xách', 'túi đeo', 'túi tote', 'túi chống sốc'],
 'vi': ['ví'],
 'dau-goi': ['dầu gội', 'dầu xả'],
 'sua-tam': ['sữa tắm'],
 'sua-rua-mat': ['sữa rửa mặt', 'gel rửa mặt', 'bọt rửa mặt', 'rửa mặt'],
 'may-rua-mat': ['máy rửa mặt'],
 'chong-nang': ['chống nắng', 'kem chống nắng', 'sữa chống nắng', 'gel chống nắng'],
 'tay-trang': ['tẩy trang', 'nước tẩy trang', 'bông tẩy trang'],
 'duong-da': ['kem dưỡng', 'serum', 'tinh chất', 'toner', 'mặt nạ', 'sữa dưỡng', 'dưỡng ẩm', 'che khuyết điểm', 'dầu làm sáng da', 'dầu dưỡng', 'dầu thân'],
 'son': ['son', 'son dưỡng', 'son môi', 'son kem'],
 'giay-tham-dau': ['giấy thấm dầu'],
 'khu-mui': ['lăn khử mùi', 'xịt khử mùi', 'khử mùi'],
 'nuoc-suc-mieng': ['nước súc miệng'],
 'tam-nuoc': ['tăm nước'],
 'nuoc-giat': ['nước giặt', 'bột giặt', 'viên giặt'],
 'xa-vai': ['nước xả', 'xả vải'],
 'rua-chen': ['nước rửa chén', 'rửa chén', 'nước rửa bát'],
 'ban-chai': ['bàn chải'],
 'kem-danh-rang': ['kem đánh răng'],
 'den': ['đèn'],
 'o-cam': ['ổ cắm'],
 'quat': ['quạt'],
 'camera': ['camera ip', 'camera', 'dji pocket', 'action cam', 'webcam'],
 'dien-thoai': ['điện thoại', 'nothing phone', 'iphone', 'smartphone', 'xperia', 'galaxy s', 'galaxy a', 'galaxy z', 'redmi', 'poco', 'oppo', 'vivo', 'realme', 'phone'],
 'may-tinh-bang': ['máy tính bảng', 'ipad', 'tablet', 'galaxy tab'],
 'laptop': ['laptop', 'macbook', 'máy tính xách tay'],
 'dong-ho': ['đồng hồ', 'smartwatch', 'apple watch', 'galaxy watch'],
 'phan-mem': ['vietmap', 'bản quyền phần mềm'],
 'tu-lanh': ['tủ lạnh', 'tủ đông', 'tủ mát'],
 'may-giat': ['máy giặt', 'tháp giặt'],
 'may-lanh': ['máy lạnh', 'điều hòa', 'điều hoà'],
 'tivi': ['tivi', 'smart tv', 'google tv', 'android tv'],
 'goi': ['gối'],
 'chan-nem': ['chăn', 'nệm', 'đệm', 'ga giường', 'drap'],
 'khan': ['khăn'],
 'khan-trai-ban': ['khăn trải bàn', 'khăn bàn'],
 'giay-ve-sinh': ['khăn giấy', 'giấy vệ sinh', 'giấy ăn', 'giấy rút'],
 'guong': ['gương'],
 'noi-chien': ['nồi chiên', 'air fryer'],
 'noi-com': ['nồi cơm'],
 'noi': ['nồi'],
 'chao': ['chảo'],
 'dia-chen': ['đĩa', 'chén', 'bát'],
 'dep': ['dép', 'sandal', 'sandan', 'slipper'],
 'giay': ['giày', 'sneaker'],
 'do-lot': ['quần lót', 'áo lót', 'đồ lót'],
 'ao': ['áo'],
 'quan': ['quần'],
 'vay': ['váy', 'chân váy', 'đầm', 'váy dầm'],
 'bong-tai': ['bông tai', 'khuyên tai'],
 'kinh-mat': ['kính mát', 'kính râm', 'kính chống ánh sáng xanh'],
 'do-bo': ['set bộ', 'bộ ngủ', 'đồ ngủ', 'đồ bộ', 'pijama', 'pyjama'],
 'ca-phe': ['cà phê', 'cafe', 'nescafé', 'nescafe', 'coffee'],
 'tra': ['trà'],
 'sua-hat': ['sữa hạt', 'sữa đậu nành', 'sữa 9 loại hạt', 'loại hạt'],
 'sua': ['sữa tươi', 'sữa bột', 'sữa đặc', 'sữa chua'],
 'hat-kho': ['hạt mix', 'hạt điều', 'hạt dinh dưỡng', 'mắc ca', 'hạnh nhân'],
 'mi': ['mì', 'mỳ', 'phở', 'bún', 'miến', 'cháo', 'hủ tiếu', 'hủ tíu'],
 'an-vat': ['ăn vặt', 'bim bim', 'snack', 'sấy giòn', 'khô gà', 'konjac', 'que đậu', 'măng giòn', 'sách bò', 'gà đỏ cay', 'chân gà'],
 'banh-keo': ['bánh', 'kẹo', 'socola', 'chocolate'],
 'gia-vi': ['gia vị', 'nước mắm', 'hạt nêm', 'dầu ăn', 'nước tương', 'sốt đậu', 'sốt chấm', 'sốt', 'vỏ xúc xích'],
 'so-vo': ['sổ tay', 'sổ ghi', 'tập vở', 'vở'],
 'but': ['hộp bút', 'bút'],
 'qua-tang': ['quà tặng', 'set quà', 'hộp quà'],
 'thiep': ['thiệp', 'bưu thiếp', 'sticker', 'postcard'],
 'khuon': ['khuôn'],
 'decal': ['decal', 'giấy dán', 'tranh dán', 'ngôi sao dán', 'dán tường'],
 'dieu-khien': ['điều khiển', 'remote'],
 'lau-nha': ['lau nhà', 'cây lau', 'chổi'],
 'may-say-toc': ['máy sấy tóc'],
 'may-say-do': ['máy sấy', 'tủ chăm sóc', 'tủ sấy'],
 'thu-cung': ['sữa tắm cho chó', 'sữa tắm chó', 'sữa tắm cho mèo', 'thức ăn cho chó', 'thức ăn cho mèo', 'hạt cho chó', 'hạt cho mèo', 'pate', 'cát vệ sinh'],
 'cao-rau': ['máy cạo', 'dao cạo'],
 'nuoc-hoa': ['nước hoa'],
 'hop-dung': ['hộp đựng', 'hộp cơm', 'hộp nhựa', 'hộp bảo quản'],
 'op-lung': ['ốp lưng', 'kính cường lực', 'cường lực', 'bao da'],
 'gia-do': ['giá đỡ', 'kẹp điện thoại'],
 'am-dun': ['ấm siêu tốc', 'ấm đun', 'bình đun'],
 'may-xay': ['máy xay'],
 'ban-ui': ['bàn ủi', 'bàn là'],
 'hut-bui': ['máy hút bụi', 'hút bụi'],
 'dung-cu': ['bộ công cụ', 'dụng cụ sửa'],
 'mo-hinh': ['mô hình', 'figure'],
 'do-choi': ['đồ chơi', 'trò chơi', 'lego', 'xếp hình'],
 'me-be': ['tã', 'bỉm', 'bình sữa'],
 'sach': ['sách', 'truyện tranh', 'truyện dài', 'truyện cổ tích', 'truyện', 'tiểu thuyết', 'light novel', 'văn học cổ điển', 'tái bản', '1980books', '1980 books', 'amak books', 'giáo trình', 'luyện thi', 'toeic', 'ielts']
});

export const CATEGORY_BY_TYPE_KEY = Object.freeze({
 'sach': 'Sách',
 'tai-nghe': 'Phụ kiện',
 'sac-du-phong': 'Phụ kiện',
 'cap-sac': 'Phụ kiện',
 'cu-sac': 'Phụ kiện',
 'hub-usb': 'Phụ kiện',
 'the-nho': 'Phụ kiện',
 'ong-kinh': 'Phụ kiện',
 'co-ve-sinh': 'Phụ kiện',
 'day-deo': 'Phụ kiện',
 'tan-nhiet': 'Phụ kiện',
 'chuot': 'Phụ kiện',
 'lot-chuot': 'Phụ kiện',
 'ban-phim': 'Phụ kiện',
 'loa': 'Phụ kiện',
 'micro': 'Phụ kiện',
 'op-lung': 'Phụ kiện',
 'gia-do': 'Phụ kiện',
 'dieu-khien': 'Phụ kiện',
 'dien-thoai': 'Điện tử',
 'may-tinh-bang': 'Điện tử',
 'laptop': 'Điện tử',
 'dong-ho': 'Điện tử',
 'camera': 'Điện tử',
 'tivi': 'Điện tử',
 'phan-mem': 'Điện tử',
 'dau-goi': 'Chăm sóc cá nhân',
 'sua-tam': 'Chăm sóc cá nhân',
 'sua-rua-mat': 'Chăm sóc cá nhân',
 'may-rua-mat': 'Chăm sóc cá nhân',
 'chong-nang': 'Chăm sóc cá nhân',
 'tay-trang': 'Chăm sóc cá nhân',
 'duong-da': 'Chăm sóc cá nhân',
 'son': 'Chăm sóc cá nhân',
 'giay-tham-dau': 'Chăm sóc cá nhân',
 'khu-mui': 'Chăm sóc cá nhân',
 'nuoc-suc-mieng': 'Chăm sóc cá nhân',
 'tam-nuoc': 'Chăm sóc cá nhân',
 'ban-chai': 'Chăm sóc cá nhân',
 'kem-danh-rang': 'Chăm sóc cá nhân',
 'may-say-toc': 'Chăm sóc cá nhân',
 'cao-rau': 'Chăm sóc cá nhân',
 'nuoc-hoa': 'Chăm sóc cá nhân',
 'guong': 'Chăm sóc cá nhân',
 'giu-nhiet': 'Gia dụng',
 'den': 'Gia dụng',
 'o-cam': 'Gia dụng',
 'quat': 'Gia dụng',
 'tu-lanh': 'Gia dụng',
 'may-giat': 'Gia dụng',
 'may-lanh': 'Gia dụng',
 'may-say-do': 'Gia dụng',
 'goi': 'Gia dụng',
 'chan-nem': 'Gia dụng',
 'khan': 'Gia dụng',
 'khan-trai-ban': 'Gia dụng',
 'giay-ve-sinh': 'Gia dụng',
 'nuoc-giat': 'Gia dụng',
 'xa-vai': 'Gia dụng',
 'rua-chen': 'Gia dụng',
 'noi-chien': 'Gia dụng',
 'noi-com': 'Gia dụng',
 'noi': 'Gia dụng',
 'chao': 'Gia dụng',
 'dia-chen': 'Gia dụng',
 'ke': 'Gia dụng',
 'moc-treo': 'Gia dụng',
 'tui-dung': 'Gia dụng',
 'hop-dung': 'Gia dụng',
 'am-dun': 'Gia dụng',
 'may-xay': 'Gia dụng',
 'ban-ui': 'Gia dụng',
 'hut-bui': 'Gia dụng',
 'lau-nha': 'Gia dụng',
 'khuon': 'Gia dụng',
 'decal': 'Gia dụng',
 'dung-cu': 'Gia dụng',
 'ca-phe': 'Thực phẩm & đồ uống',
 'tra': 'Thực phẩm & đồ uống',
 'sua-hat': 'Thực phẩm & đồ uống',
 'sua': 'Thực phẩm & đồ uống',
 'hat-kho': 'Thực phẩm & đồ uống',
 'mi': 'Thực phẩm & đồ uống',
 'an-vat': 'Thực phẩm & đồ uống',
 'banh-keo': 'Thực phẩm & đồ uống',
 'gia-vi': 'Thực phẩm & đồ uống',
 'dep': 'Giày dép',
 'giay': 'Giày dép',
 'ao': 'Thời trang',
 'quan': 'Thời trang',
 'vay': 'Thời trang',
 'do-bo': 'Thời trang',
 'do-lot': 'Thời trang',
 'bong-tai': 'Thời trang',
 'kinh-mat': 'Thời trang',
 'vi': 'Thời trang',
 'tui-xach': 'Thời trang',
 'balo': 'Văn phòng phẩm',
 'so-vo': 'Văn phòng phẩm',
 'but': 'Văn phòng phẩm',
 'thiep': 'Văn phòng phẩm',
 'qua-tang': 'Văn phòng phẩm',
 'me-be': 'Mẹ & bé',
 'mo-hinh': 'Đồ chơi',
 'do-choi': 'Đồ chơi',
 'thu-cung': 'Thú cưng'
});

const PACK_PREFIX_WORDS = new Set([
 'combo', 'thùng', 'set', 'lốc', 'bộ', 'gói', 'hộp', 'túi', 'chai', 'bịch',
 'tuýp', 'lọ', 'tô', 'cuộn', 'quyển', 'cuốn', 'size', 'lớn', 'nhỏ', 'mini',
 'hcm', 'toàn', 'quốc', 'giao', 'hàng', 'chính', 'hãng', 'date'
]);

const ACCESSORY_FOR_PREP_RE = /(?:^| )(?:cho|dành cho|dùng cho|tương thích|tương thích với|cài|gắn lên)$/u;
const SINGLE_WORD_BOOK_FALSE_RE = /(?:đọc\s+sách|sách\s+bò|giá\s+sách|kệ\s+sách|đèn[^\n]*sách)/iu;
const SINGLE_WORD_MOLD_FALSE_RE = /khuôn\s+mặt/iu;
const BOOK_EXPLICIT_RE = /(?<![\p{L}\p{N}_])(?:truyện\s+(?:tranh|dài|ngắn|cổ\s+tích|thiếu\s+nhi)|tiểu\s+thuyết|light\s+novel|văn\s+học\s+cổ\s+điển|tái\s+bản|1980\s*books|amak\s+books|trọn\s+bộ\s+\d+\s*(?:quyển|cuốn|tập)|nhà\s+xuất\s+bản|nxb)(?![\p{L}\p{N}_])/iu;

// Cac nhom loai mon co dau hieu ro rang, luon uu tien sua nhan cu bi regex cu gan nham
// (vd: ca phe -> Cham soc ca nhan, mi ly -> Gia dung, sua tam cho meo -> Cham soc ca nhan, light novel -> Van phong pham)
const STRONG_OVERRIDE_TYPE_KEYS = new Set([
 'ca-phe', 'tra', 'sua-hat', 'sua', 'hat-kho', 'mi', 'an-vat', 'banh-keo', 'gia-vi',
 'thu-cung', 'sach', 'dep', 'giay', 'ban-chai', 'quat', 'dong-ho', 'dien-thoai', 'camera', 'duong-da'
]);

const LOAI_MON_LIST = [];
for (const [k, phrases] of Object.entries(LOAI_MON)) {
 for (const ph of phrases) {
  const isSingle = !ph.includes(' ');
  LOAI_MON_LIST.push([` ${ph} `, k, isSingle, ph.length]);
 }
}

export function sanitizeCategoryLabel(rawCat) {
 if (typeof rawCat !== 'string') return null;
 const trimmed = rawCat.normalize('NFC').trim();
 if (!trimmed) return null;
 if (Object.hasOwn(FEED_CATEGORY_MAP, trimmed)) return FEED_CATEGORY_MAP[trimmed];
 const low = trimmed.toLowerCase();
 if (Object.hasOwn(FEED_CATEGORY_MAP, low)) return FEED_CATEGORY_MAP[low];
 if (/^\d+$/.test(trimmed)) return null;
 if (GENERIC_CATEGORY_RE.test(trimmed)) return null;
 return trimmed;
}

function normalizeTitleTokens(title) {
 const raw = String(title ?? '')
  .normalize('NFC')
  .toLowerCase()
  .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();
 if (!raw) return [];
 return raw.split(/\s+/).filter(x => x && !/^\d+(?:g|gr|gram|kg|ml|l|lit|lít|cm|mm|w|mah|gb|tb|mp)?$/i.test(x));
}

export function typeKeyOf(title, existingCat = null, kind = '') {
 const cleanExisting = sanitizeCategoryLabel(existingCat);
 if (kind === 'book' || (cleanExisting && cleanExisting.toLowerCase() === 'sách')) return 'sach';
 const rawStr = String(title ?? '').normalize('NFC');
 const tokens = normalizeTitleTokens(rawStr);
 if (!tokens.length) return null;
 const s = ' ' + tokens.slice(0, 12).join(' ') + ' ';
 const bookBlocked = SINGLE_WORD_BOOK_FALSE_RE.test(rawStr);
 const moldBlocked = SINGLE_WORD_MOLD_FALSE_RE.test(rawStr);
 let best = null;
 let bestPos = -1;
 let bestLen = 0;
 for (const [needle, key, isSingle, phLen] of LOAI_MON_LIST) {
  if (key === 'sach' && bookBlocked && needle === ' sách ') continue;
  if (key === 'khuon' && moldBlocked && needle === ' khuôn ') continue;
  const idx = s.indexOf(needle);
  if (idx < 0) continue;
  const beforeStr = s.slice(0, idx).trim();
  if (beforeStr && !needle.includes(' cho ') && ACCESSORY_FOR_PREP_RE.test(beforeStr)) continue;
  if (isSingle) {
   const beforeWords = beforeStr.split(/\s+/).filter(Boolean);
   const nonPackBefore = beforeWords.filter(w => !PACK_PREFIX_WORDS.has(w));
   if (nonPackBefore.length > 3) continue;
  }
  if (bestPos < 0 || idx < bestPos || (idx === bestPos && phLen > bestLen)) {
   best = key;
   bestPos = idx;
   bestLen = phLen;
  }
 }
 if (!best && !bookBlocked && BOOK_EXPLICIT_RE.test(rawStr)) return 'sach';
 return best;
}

// 06/12 TĐH (Carbon I1): đồ xe đạp/xe máy/ô tô shop gắn mã danh mục nhà cửa -> Hero chọn nhầm và PDP in câu gia dụng; tên món nói rõ loại xe thì thắng mã danh mục.
const VEHICLE_STRONG_PART_RE = /(?<![\p{L}\p{N}])(?:phanh\s+(?:dầu|đĩa|cơ|xe)|(?:xả|bơm|dầu|má|dây)\s+phanh|săm\s+xe|lốp\s+xe|xích\s+xe|nhông\s+xích|(?:tháo|cắt|nối)(?:\s+lắp)?\s+xích|vá\s+(?:săm|lốp))(?![\p{L}\p{N}])/iu;
const VEHICLE_PART_RE = /(?<![\p{L}\p{N}])(?:xe\s+đạp|xe\s+máy|ô\s*tô|xe\s+hơi|mô\s*tô)(?![\p{L}\p{N}])/iu;
const VEHICLE_BOOK_EXCLUSION_RE = /(?<![\p{L}\p{N}])(?:sách|truyện|tiểu\s+thuyết|tô\s+màu|tập\s+tô|giáo\s+trình|cẩm\s+nang)(?![\p{L}\p{N}])/iu;
const NON_VEHICLE_CONTEXT_RE = /(?<![\p{L}\p{N}])(?:đồ\s+chơi|mô\s+hình|xếp\s+hình|lắp\s+ráp|lego|điều\s+khiển\s+từ\s+xa|xe\s+đẩy|em\s+bé|trẻ\s+em|cho\s+bé|cân\s+bằng|tập\s+thể\s+dục|áo\s+mưa|áo\s+chống\s+nắng|áo\s+khoác|quần\s+áo|găng\s+tay|khẩu\s+trang|kính\s+(?:mát|râm)|gia\s+đình|văn\s+phòng|nhà\s+bếp|phòng\s+khách|khăn\s+giấy|gối\s+tựa|máy\s+hút\s+bụi)(?![\p{L}\p{N}])/iu;

export function classifyItemCategory(title, existingCat = null, kind = '') {
 const existingClean = sanitizeCategoryLabel(existingCat);
 const typeKey = typeKeyOf(title, existingClean, kind);
 if (kind === 'book') return {category: 'Sách', typeKey: 'sach'};
 const normTitle = String(title ?? '').normalize('NFC');
 if (
  typeKey !== 'sach' &&
  existingClean !== 'Sách' &&
  !VEHICLE_BOOK_EXCLUSION_RE.test(normTitle) &&
  (VEHICLE_STRONG_PART_RE.test(normTitle) || (VEHICLE_PART_RE.test(normTitle) && !NON_VEHICLE_CONTEXT_RE.test(normTitle)))
 ) {
  return {category: 'Xe & phụ tùng', typeKey: null};
 }
 if (typeKey && Object.hasOwn(CATEGORY_BY_TYPE_KEY, typeKey)) {
  if (!existingClean || STRONG_OVERRIDE_TYPE_KEYS.has(typeKey)) {
   return {category: CATEGORY_BY_TYPE_KEY[typeKey], typeKey};
  }
  return {category: existingClean, typeKey};
 }
 if (existingClean) {
  return {category: existingClean, typeKey: existingClean.toLowerCase() === 'sách' ? 'sach' : null};
 }
 return {category: null, typeKey: null};
}
