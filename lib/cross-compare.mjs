/**
 * Cross-platform comparison builder (CT-03 / QD-04).
 *
 * Contract:
 *   cross_compare: {
 *     kind: 'cung-mon' | 'cung-loai',
 *     rows: [{ platform, title, price_vnd, go_path, observed_at }]
 *   }
 *
 * Rules:
 * - Priority 1 ('cung-mon'): reuse verified exact-model `price_by_platform` / `crossPlatform` rows on OTHER platforms.
 * - Priority 2 ('cung-loai'): pick 1-3 real catalog items on OTHER platforms (distinct platforms) that match:
 *     (1) same normalized category,
 *     (2) >= 1 shared meaningful product token (with honest Vietnamese synonyms),
 *     (3) price strictly within +/-40% of the target item (`0.60x .. 1.40x`),
 *     (4) verified `/go/snapshot-<24hex>` route backed by approved AccessTrade affiliate deeplink in `routeMap`.
 * - NEVER emits bare/unwrapped URLs, NEVER fabricates prices or candidates.
 */

export const CROSS_COMPARE_MIN_PRICE_RATIO = 0.6;
export const CROSS_COMPARE_MAX_PRICE_RATIO = 1.4;
export const CROSS_COMPARE_MAX_ROWS = 3;
export const SNAPSHOT_GO_PATH_RE = /^\/go\/snapshot-[0-9a-f]{24}$/;
export const CORE_COMPARE_PLATFORMS = Object.freeze(
  new Set(['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'])
);

const STOP_TOKENS = new Set([
  'chinh', 'hang', 'viet', 'nam', 'gia', 'tot', 'moi', 'cao', 'cap', 'cho', 'va', 'cua', 'mau',
  'cai', 'chiec', 'ban', 'kem', 'tang', 'bao', 'hanh', 'khong', 'da', 'nang', 'co', 'tu',
  'den', 'trang', 'xanh', 'do', 'hong', 'xam', 'bac', 'vang', 'tim', 'nau', 'in', 'size', 'full',
  'box', 'seal', 'new', 'vn', 'vna', 'nhap', 'khau', 'chuan', 'quoc', 'te', 'free', 'ship', 'freeship',
  'hot', 'sieu', 'dep', 're', 'sale', 'voucher', 'combo', 'loai', 'chat', 'luong', 'the', 'he',
  'shop', 'mall', 'official', 'store', 'cong', 'ty', 'hcm', 'hn', 'uu', 'dai', 'thang', 'ngay',
  'gio', 'voi', 'tren', 'duoi', 'trong', 'ngoai', 'nhieu', 'hon', 'duoc', 'dung', 'lam', 'giup',
  'ho', 'tro', 'mang', 'lai', 'rat', 'cuc', 'ky', 'nhat', 'san', 'pham', 'nho', 'gon', 'tien', 'loi',
  'hang', 'xuat', 'hoa', 'don', 'chong', 'nuoc', 'ben', 'xinh', 'cute', 'kute', 'xai', 'vua', 'tay',
  'goi', 'thung', 'bich', 'cuon', 'mieng', 'tuyp', 'lon', 'loc', 'hop', 'chai', 'bo', 'set', 'mini',
]);

// Honest Vietnamese product-type synonym expansion (keeps 'cung-loai' semantically faithful).
const SYNONYM_MAP = Object.freeze({
  balo: ['balo', 'ba_lo', 'tui_deo'],
  vo: ['vo', 'tat'],
  tat: ['tat', 'vo'],
  chen: ['chen', 'bat', 'do_bep'],
  bat: ['bat', 'chen', 'do_bep'],
  coc: ['coc', 'ly', 'do_bep'],
  ly: ['ly', 'coc', 'do_bep'],
  thia: ['thia', 'muong', 'do_bep'],
  pijama: ['pijama', 'bo_ngu', 'ao', 'quan', 'mac_nha'],
  hoodie: ['hoodie', 'ao_khoac', 'ao'],
  sweater: ['sweater', 'ao_khoac', 'ao'],
  so_mi: ['so_mi', 'ao'],
  ao: ['ao', 'trang_phuc'],
  quan: ['quan', 'trang_phuc'],
  vay: ['vay', 'dam', 'trang_phuc'],
  dam: ['dam', 'vay', 'trang_phuc'],
  giay: ['giay', 'dep', 'giay_dep'],
  dep: ['dep', 'giay', 'giay_dep'],
  sandal: ['sandal', 'dep', 'giay_dep'],
  sandan: ['sandan', 'dep', 'giay_dep'],
  dieu_hoa: ['dieu_hoa', 'may_lanh'],
  may_lanh: ['may_lanh', 'dieu_hoa'],
  earphone: ['earphone', 'tai_nghe'],
  airpods: ['airpods', 'tai_nghe'],
  buds: ['buds', 'tai_nghe'],
  power: ['power', 'sac_du_phong', 'pin_du_phong'],
  smartwatch: ['smartwatch', 'dong_ho'],
  watch: ['watch', 'dong_ho'],
  iphone: ['iphone', 'dien_thoai'],
  smartphone: ['smartphone', 'dien_thoai'],
  shampoo: ['shampoo', 'dau_goi'],
  conditioner: ['conditioner', 'dau_xa'],
  micellar: ['micellar', 'tay_trang', 'cham_soc_da'],
  tay_trang: ['tay_trang', 'cham_soc_da', 'da'],
  chong_nang: ['chong_nang', 'cham_soc_da', 'da'],
  sua_rua_mat: ['sua_rua_mat', 'cham_soc_da', 'da'],
  rua_mat: ['rua_mat', 'cham_soc_da', 'da'],
  duong_da: ['duong_da', 'cham_soc_da', 'da'],
  duong_am: ['duong_am', 'cham_soc_da', 'da'],
  duong_trang: ['duong_trang', 'cham_soc_da', 'da'],
  serum: ['serum', 'cham_soc_da', 'da'],
  toner: ['toner', 'cham_soc_da', 'da'],
  mat_na: ['mat_na', 'cham_soc_da', 'da'],
  spf: ['spf', 'chong_nang', 'cham_soc_da'],
  toothbrush: ['toothbrush', 'ban_chai', 'rang_mieng', 'thiet_bi_ca_nhan'],
  ban_chai: ['ban_chai', 'rang_mieng', 'cham_soc', 'thiet_bi_ca_nhan'],
  ban_chai_dien: ['ban_chai_dien', 'ban_chai', 'rang_mieng', 'thiet_bi_ca_nhan'],
  danh_rang: ['danh_rang', 'rang_mieng', 'cham_soc'],
  tam_nuoc: ['tam_nuoc', 'rang_mieng', 'cham_soc', 'thiet_bi_ca_nhan'],
  cao_rau: ['cao_rau', 'thiet_bi_ca_nhan', 'cham_soc'],
  tong_do: ['tong_do', 'thiet_bi_ca_nhan', 'cham_soc'],
  say_toc: ['say_toc', 'thiet_bi_ca_nhan', 'cham_soc'],
  espresso: ['espresso', 'ca_phe'],
  robusta: ['robusta', 'ca_phe'],
  nescafe: ['nescafe', 'ca_phe'],
  vinacafe: ['vinacafe', 'ca_phe'],
  socola: ['socola', 'do_an_vat', 'banh_keo'],
  snack: ['snack', 'do_an_vat', 'banh_keo'],
  banh: ['banh', 'do_an_vat', 'banh_keo'],
  keo: ['keo', 'do_an_vat', 'banh_keo'],
  mang: ['mang', 'do_an_vat', 'thuc_pham_kho'],
  mien: ['mien', 'mi', 'thuc_pham_kho'],
  mi: ['mi', 'mien', 'thuc_pham_kho'],
  my: ['my', 'mi', 'mien', 'thuc_pham_kho'],
  den_led: ['den_led', 'den_ban', 'den_hoc', 'chieu_sang'],
  den_ban: ['den_ban', 'den_led', 'den_hoc', 'chieu_sang'],
  den_hoc: ['den_hoc', 'den_ban', 'den_led', 'chieu_sang'],
  led: ['led', 'den_led', 'chieu_sang'],
  sach: ['sach', 'doc_hoc'],
  truyen: ['truyen', 'sach', 'doc_hoc'],
  tieu_thuyet: ['tieu_thuyet', 'sach', 'doc_hoc'],
  van_hoc: ['van_hoc', 'sach', 'doc_hoc'],
  so_tay: ['so_tay', 'van_phong_pham', 'doc_hoc'],
  hop_but: ['hop_but', 'but', 'van_phong_pham', 'doc_hoc'],
  but: ['but', 'van_phong_pham', 'doc_hoc'],
  hoc_sinh: ['hoc_sinh', 'doc_hoc'],
  tu_lanh: ['tu_lanh', 'dien_lanh'],
  may_giat: ['may_giat', 'dien_lanh'],
});

const PHRASE_SYNONYMS = [
  [/\bba\s+lo\b/g, 'balo'],
  [/\bbo\s+ngu\b/g, 'bo_ngu'],
  [/\bdo\s+ngu\b/g, 'bo_ngu'],
  [/\bmac\s+nha\b/g, 'mac_nha'],
  [/\bso\s+mi\b/g, 'so_mi'],
  [/\bao\s+khoac\b/g, 'ao_khoac'],
  [/\bao\s+thun\b/g, 'ao_thun'],
  [/\bmay\s+lanh\b/g, 'may_lanh'],
  [/\bdieu\s+hoa\b/g, 'dieu_hoa'],
  [/\btai\s+nghe\b/g, 'tai_nghe'],
  [/\bsac\s+du\s+phong\b/g, 'sac_du_phong'],
  [/\bpin\s+du\s+phong\b/g, 'pin_du_phong'],
  [/\bpower\s*bank\b/g, 'sac_du_phong'],
  [/\bdong\s+ho\b/g, 'dong_ho'],
  [/\bdien\s+thoai\b/g, 'dien_thoai'],
  [/\bdau\s+goi\b/g, 'dau_goi'],
  [/\bdau\s+xa\b/g, 'dau_xa'],
  [/\bsua\s+tam\b/g, 'sua_tam'],
  [/\bbody\s+wash\b/g, 'sua_tam'],
  [/\btay\s+trang\b/g, 'tay_trang'],
  [/\bchong\s+nang\b/g, 'chong_nang'],
  [/\bsua\s+rua\s+mat\b/g, 'sua_rua_mat'],
  [/\brua\s+mat\b/g, 'rua_mat'],
  [/\bduong\s+da\b/g, 'duong_da'],
  [/\bduong\s+am\b/g, 'duong_am'],
  [/\bduong\s+trang\b/g, 'duong_trang'],
  [/\bmat\s+na\b/g, 'mat_na'],
  [/\bban\s+chai\s+dien\b/g, 'ban_chai_dien'],
  [/\bban\s+chai\b/g, 'ban_chai'],
  [/\bdanh\s+rang\b/g, 'danh_rang'],
  [/\btam\s+nuoc\b/g, 'tam_nuoc'],
  [/\bcao\s+rau\b/g, 'cao_rau'],
  [/\btong\s+do\b/g, 'tong_do'],
  [/\bsay\s+toc\b/g, 'say_toc'],
  [/\bca\s+phe\b/g, 'ca_phe'],
  [/\btu\s+lanh\b/g, 'tu_lanh'],
  [/\bmay\s+giat\b/g, 'may_giat'],
  [/\bmay\s+say\b/g, 'may_say'],
  [/\bcap\s+sac\b/g, 'cap_sac'],
  [/\bcu\s+sac\b/g, 'cu_sac'],
  [/\bbinh\s+giu\s+nhiet\b/g, 'binh_giu_nhiet'],
  [/\bnuoc\s+giat\b/g, 'nuoc_giat'],
  [/\bkinh\s+mat\b/g, 'kinh_mat'],
  [/\bban\s+phim\b/g, 'ban_phim'],
  [/\bden\s+led\b/g, 'den_led'],
  [/\bden\s+ban\b/g, 'den_ban'],
  [/\bden\s+hoc\b/g, 'den_hoc'],
  [/\bso\s+tay\b/g, 'so_tay'],
  [/\bhop\s+but\b/g, 'hop_but'],
  [/\btieu\s+thuyet\b/g, 'tieu_thuyet'],
  [/\bvan\s+hoc\b/g, 'van_hoc'],
  [/\bhoc\s+sinh\b/g, 'hoc_sinh'],
  [/\bdo\s+an\s+vat\b/g, 'do_an_vat'],
  [/\ban\s+vat\b/g, 'do_an_vat'],
];

export function foldVi(input) {
  return String(input ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeComparePlatform(raw) {
  const k = foldVi(raw).replace(/[^a-z]/g, '');
  if (!k) return null;
  if (k.includes('shopee')) return 'shopee';
  if (k.includes('lazada') || k === 'lzd') return 'lazada';
  if (k.includes('tiktok') || k === 'ttshop') return 'tiktokshop';
  if (k.includes('tiki')) return 'tiki';
  if (k.includes('cellphone') || k === 'cps') return 'cellphones';
  if (k.includes('hoangha')) return 'hoanghamobile';
  return null;
}

/**
 * Classify a product into a coherent Vietnamese macro category using NFC diacritics
 * (so "sạch" never collides with "sách", and "cáp cho iPhone" stays in "Công nghệ & Phụ kiện").
 */
export function inferCrossCategory(item) {
  const title = String(item?.title || item?.name || '');
  const nfc =
    ' ' +
    title
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ') +
    ' ';
  const rawCat = String(item?.category || '')
    .normalize('NFC')
    .trim()
    .toLowerCase();

  // 0. Disambiguate phrases that otherwise collide with "sách" or "bút"
  if (/(?:^| )(?:sách bò|măng giòn|măng cay|cơm cháy|bánh tráng|khô bò|mỳ sợi|mỳ tôm|mỳ gói|mỳ ăn liền)(?: |$)/u.test(nfc)) {
    return 'Thực phẩm';
  }
  if (/(?:^| )(?:bút cảm ứng|apple pencil|stylus|digital pencil|balo|ba lô|router|bộ phát wifi)(?: |$)/u.test(nfc)) {
    return 'Công nghệ & Phụ kiện';
  }

  // 1. Sách & Văn phòng phẩm (exclude "đèn ... đọc sách" and "bộ sưu tập ...")
  const isCollectionPromo = /(?:^| )bộ sưu tập(?: |$)/u.test(nfc);
  const isLampOrShelfForBooks = /(?:^| )(?:đèn bàn|đèn học|đèn kẹp|tủ mini|giá đỡ|kệ đựng)(?: |$)/u.test(nfc);
  if (
    rawCat === 'sách' ||
    rawCat === 'văn phòng phẩm' ||
    (!isCollectionPromo && /(?:^| )(?:tập \d+)(?: |$)/u.test(nfc)) ||
    (!isLampOrShelfForBooks &&
      /(?:^| )(?:sách|truyện|tiểu thuyết|văn học|giáo trình|từ điển|ielts|toeic|toefl|cambridge|collins|nxb|nhà xuất bản|ngữ pháp|từ vựng|học tiếng anh|combo sách|bút bi|bút chì|bút màu|bút|vở|sổ tay|sổ|giấy in|giấy note|băng keo|keo dán|kẹp giấy|thước kẻ|hộp bút|văn phòng phẩm|sticker|bookmark|tập vẽ)(?: |$)/u.test(
        nfc
      ))
  ) {
    return 'Sách & Văn phòng phẩm';
  }

  // 2. Điện máy & Thiết bị gia đình (thiết bị lớn & gia dụng điện cố định; bàn chải điện/máy sấy tóc ở Chăm sóc cá nhân, quạt mini ở Gia dụng)
  if (
    /(?:^| )(?:tủ lạnh|máy giặt|máy sấy quần áo|máy sấy bơm nhiệt|tháp giặt|máy lạnh|điều hòa|tivi|smart tv|tủ chăm sóc|máy lọc nước|tủ chống ẩm|robot hút bụi|máy hút bụi|máy rửa bát|máy rửa chén|lò vi sóng|nồi chiên không dầu|bếp từ|bếp điện|máy xay|ấm siêu tốc|bàn ủi|quạt cây|quạt đứng|quạt điều hòa|quạt trần|quạt điện|máy ép|bình đun)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Điện máy & Thiết bị gia đình';
  }

  // 3. Công nghệ & Phụ kiện (cáp/sạc/tai nghe/chuột/bàn phím/loa/balo/đồng hồ/điện thoại/laptop/router)
  if (
    rawCat === 'phụ kiện' ||
    /(?:^| )(?:cáp sạc|cáp|dây cáp|dây sạc|củ sạc|bộ sạc|sạc nhanh|sạc dự phòng|pin dự phòng|power bank|tai nghe|earphone|airpods|buds|loa bluetooth|loa|chuột không dây|chuột gaming|chuột|bàn phím|balo|ba lô|túi chống sốc|ốp lưng|kính cường lực|cường lực|miếng dán|giá đỡ|chân đế|cổng chuyển|hub usb|usb|thẻ nhớ|ổ cứng|ssd|webcam|camera|máy ảnh|ống kính|chân máy|đầu đọc thẻ|dây đeo đồng hồ|remote|điều khiển|đế tản nhiệt|router|wifi|điện thoại|iphone|ipad|macbook|laptop|apple watch|đồng hồ thông minh|smartwatch|màn hình|máy tính bảng|nothing phone|galaxy s\d|galaxy a\d|galaxy z|redmi note|garmin|amazfit|kính thông minh|rokid|cọ vệ sinh tai nghe)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Công nghệ & Phụ kiện';
  }

  // 4. Chăm sóc cá nhân & Làm đẹp (gồm cả bàn chải điện, máy tăm nước, máy cạo râu, máy sấy tóc, chống nắng, tẩy trang)
  if (
    rawCat === 'chăm sóc cá nhân' ||
    rawCat === 'làm đẹp' ||
    /(?:^| )(?:dầu gội|dầu xả|sữa tắm|sữa rửa mặt|kem chống nắng|gel chống nắng|chống nắng|spf\s*\d+|serum|tẩy trang|toner|dưỡng ẩm|dưỡng thể|dưỡng da|son môi|son|phấn|mặt nạ|nước hoa|bàn chải điện|bàn chải đánh răng|bàn chải|máy tăm nước|máy cạo râu|tông đơ|máy sấy tóc|kem đánh răng|lăn khử mùi|xịt khử mùi|tăm bông|bông tẩy trang|gel tắm|dầu tắm|tẩy tế bào|tẩy da chết|body wash|shampoo|conditioner|micellar|collagen|mỹ phẩm|chăm sóc da|sữa dưỡng|lược chải|lược gỡ|wax)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Chăm sóc cá nhân';
  }

  // 5. Thực phẩm & Đồ uống
  if (
    /(?:^| )(?:cà phê|trà|sữa hạt|sữa tươi|sữa bột|bánh|kẹo|miến|mì gói|mì tôm|mì|mỳ|hạt bí|hạt điều|hạt|đậu|thịt nướng|thịt|gạo|nước mắm|gia vị|socola|matcha|ngũ cốc|yến mạch|ăn vặt|khô gà|mực|snack|mật ong|nescafé|vinacafé|vinamilk|vifon|omachi|trà sữa|bột ca cao|nước ngọt|nước uống|thực phẩm)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Thực phẩm';
  }

  // 6. Thời trang & Trang sức
  if (
    rawCat === 'thời trang' ||
    /(?:^| )(?:áo thun|áo sơ mi|áo khoác|áo giữ nhiệt|áo len|áo kiểu|áo|quần jean|quần short|quần dài|quần|váy|đầm|chân váy|giày|dép|tất|vớ|mũ|nón|túi xách|túi đeo|ví da|ví|thắt lưng|bông tai|khuyên tai|vòng tay|dây chuyền|nhẫn|trang sức|kính mát|đồ lót|hoodie|sweater|set bộ|bộ mặc nhà|sơ mi|khăn choàng|pijama|đồ ngủ|bộ ngủ|bộ nỉ)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Thời trang';
  }

  // 7. Gia dụng & Tiêu dùng
  return 'Gia dụng & Tiêu dùng';
}

export function tokenizeCrossTitle(title) {
  let folded = foldVi(title).replace(/[^a-z0-9]+/g, ' ').trim();
  const out = new Set();
  if (!folded) return out;

  for (const [re, phraseTok] of PHRASE_SYNONYMS) {
    if (re.test(folded)) {
      out.add(phraseTok);
      const exp = SYNONYM_MAP[phraseTok];
      if (exp) for (const s of exp) out.add(s);
    }
    re.lastIndex = 0;
  }

  for (const w of folded.split(/\s+/)) {
    if (w.length < 2 || STOP_TOKENS.has(w) || /^\d+$/.test(w)) continue;
    out.add(w);
    const exp = SYNONYM_MAP[w];
    if (exp) for (const s of exp) out.add(s);
  }
  return out;
}

function isRouteVerifiedInMap(goPath, routeMap, isValidRouteEntry) {
  if (typeof goPath !== 'string' || !SNAPSHOT_GO_PATH_RE.test(goPath)) return false;
  if (!(routeMap instanceof Map)) return false;
  const hash = goPath.slice('/go/snapshot-'.length);
  const entry = routeMap.get(hash);
  if (!entry) return false;
  return typeof isValidRouteEntry === 'function' ? Boolean(isValidRouteEntry(entry)) : true;
}

function toCompareRow({ platform, title, price_vnd, go_path, observed_at }) {
  return {
    platform,
    title: String(title || '').trim().slice(0, 140),
    price_vnd: Math.round(Number(price_vnd)),
    go_path,
    observed_at: observed_at || null,
  };
}

/**
 * Build `cross_compare = { kind: 'cung-mon' | 'cung-loai', rows: [...] }` for a single deal item.
 * Returns null if no verified cross-platform candidate passes all gates (never fabricates).
 */
export function buildCrossCompareForItem(
  item,
  catalogPool,
  routeMap,
  {
    now = Date.now(),
    isValidRouteEntry = null,
    registerCandidateRoute = null,
    maxRows = CROSS_COMPARE_MAX_ROWS,
    minPriceRatio = CROSS_COMPARE_MIN_PRICE_RATIO,
    maxPriceRatio = CROSS_COMPARE_MAX_PRICE_RATIO,
    requireTokenOverlap = true,
    allowCategoryFallback = true,
  } = {}
) {
  if (!item || typeof item !== 'object') return null;
  const ownPlat = normalizeComparePlatform(item.platform);
  const ownPrice = Math.round(Number(item.priceVnd ?? item.price_vnd ?? item.price ?? 0));
  const ownTitle = String(item.title || item.name || '').trim();
  if (!ownPlat || !Number.isSafeInteger(ownPrice) || ownPrice <= 0 || !ownTitle) return null;

  const ensureRoute = (cand) => {
    const gp = cand.go_path || cand.goPath || '';
    if (isRouteVerifiedInMap(gp, routeMap, isValidRouteEntry)) return gp;
    if (typeof registerCandidateRoute === 'function') {
      const reg = registerCandidateRoute(cand);
      if (reg && isRouteVerifiedInMap(reg, routeMap, isValidRouteEntry)) return reg;
    }
    return null;
  };

  // Priority 1: 'cung-mon' from verified price_by_platform (exact SKU/model match) or crossPlatform
  const exactSources = [];
  if (Array.isArray(item.price_by_platform) && item.price_by_platform.length >= 2) {
    for (const r of item.price_by_platform) {
      if (!r || typeof r !== 'object') continue;
      exactSources.push({
        platform: normalizeComparePlatform(r.platform),
        title: r.title || ownTitle,
        price_vnd: Math.round(Number(r.price_vnd ?? r.priceVnd ?? 0)),
        go_path: r.goPath || r.go_path || '',
        observed_at: r.observed_at || r.observedAt || item.source?.checkedAt || item.observedAt || null,
        affiliate_url: r.affiliate_url || r.aff_link || null,
        source_url: r.source_url || null,
      });
    }
  } else if (Array.isArray(item.crossPlatform) && item.crossPlatform.length >= 1) {
    for (const r of item.crossPlatform) {
      if (!r || typeof r !== 'object') continue;
      exactSources.push({
        platform: normalizeComparePlatform(r.platform),
        title: r.name || r.title || ownTitle,
        price_vnd: Math.round(Number(r.priceVnd ?? r.price_vnd ?? 0)),
        go_path: r.goPath || r.go_path || '',
        observed_at: r.observedAt || r.observed_at || item.observedAt || null,
        affiliate_url: r.affiliate_url || r.aff_link || null,
        source_url: r.source_url || null,
      });
    }
  }

  if (exactSources.length > 0) {
    const seenExactPlat = new Set([ownPlat]);
    const exactRows = [];
    for (const r of exactSources) {
      if (!r.platform || seenExactPlat.has(r.platform)) continue;
      if (!Number.isSafeInteger(r.price_vnd) || r.price_vnd <= 0) continue;
      const gp = ensureRoute(r);
      if (!gp) continue;
      seenExactPlat.add(r.platform);
      exactRows.push(toCompareRow({ ...r, go_path: gp }));
      if (exactRows.length >= maxRows) break;
    }
    if (exactRows.length > 0) {
      exactRows.sort((a, b) => a.price_vnd - b.price_vnd || a.platform.localeCompare(b.platform));
      return { kind: 'cung-mon', rows: exactRows };
    }
  }

  // Priority 2: 'cung-loai' from verified catalogPool (same category + token overlap + price within +/-40% + verified /go/snapshot-)
  if (!Array.isArray(catalogPool) || catalogPool.length === 0) return null;

  const ownCat = item._crossCategory || inferCrossCategory(item);
  const ownTokens = item._crossTokens || tokenizeCrossTitle(ownTitle);
  const minPrice = ownPrice * minPriceRatio;
  const maxPrice = ownPrice * maxPriceRatio;

  const scoredExactTok = [];
  const scoredCatOnly = [];
  for (const cand of catalogPool) {
    if (!cand || typeof cand !== 'object') continue;
    const cPlat = cand._plat || normalizeComparePlatform(cand.platform);
    if (!cPlat || cPlat === ownPlat) continue;
    const cPrice = cand._price ?? Math.round(Number(cand.price_vnd ?? cand.priceVnd ?? cand.price ?? 0));
    if (!Number.isSafeInteger(cPrice) || cPrice <= 0) continue;
    if (cPrice < minPrice - 1e-6 || cPrice > maxPrice + 1e-6) continue;

    if (cand.expiresAt) {
      const expMs = Date.parse(cand.expiresAt);
      if (Number.isFinite(expMs) && expMs <= now) continue;
    }

    const cCat = cand._crossCategory || inferCrossCategory(cand);
    if (cCat !== ownCat) continue;

    const cTokens = cand._crossTokens || tokenizeCrossTitle(cand.title || cand.name || '');
    let shared = 0;
    for (const w of ownTokens) {
      if (cTokens.has(w)) shared += 1;
    }
    const priceDelta = Math.abs(cPrice - ownPrice) / ownPrice;
    if (shared >= 1) {
      scoredExactTok.push({ cand, cPlat, cPrice, shared, priceDelta });
    } else if (!requireTokenOverlap || allowCategoryFallback) {
      scoredCatOnly.push({ cand, cPlat, cPrice, shared: 0, priceDelta });
    }
  }

  // Prefer Core-5 marketplace platforms (rendered directly by detail.js PN) over auxiliary peers (e.g. hoanghamobile)
  // so an auxiliary peer never starves out real Core-5 matches in the same category & +/-40% price band.
  const exactCorePlats = new Set(
    scoredExactTok.filter((e) => CORE_COMPARE_PLATFORMS.has(e.cPlat)).map((e) => e.cPlat)
  );
  let scored;
  if (scoredExactTok.length > 0) {
    if ((allowCategoryFallback || !requireTokenOverlap) && exactCorePlats.size < maxRows) {
      const catCore = scoredCatOnly.filter((e) => CORE_COMPARE_PLATFORMS.has(e.cPlat) && !exactCorePlats.has(e.cPlat));
      scored = [...scoredExactTok, ...catCore];
    } else {
      scored = scoredExactTok;
    }
  } else {
    scored = allowCategoryFallback || !requireTokenOverlap ? scoredCatOnly : [];
  }
  if (scored.length === 0) return null;

  // Prefer Core-5 platforms first, then higher token overlap, then closer price, then lower price, then deterministic title order
  scored.sort(
    (a, b) =>
      (CORE_COMPARE_PLATFORMS.has(a.cPlat) ? 0 : 1) - (CORE_COMPARE_PLATFORMS.has(b.cPlat) ? 0 : 1) ||
      b.shared - a.shared ||
      a.priceDelta - b.priceDelta ||
      a.cPrice - b.cPrice ||
      String(a.cand.title || a.cand.name || '').localeCompare(String(b.cand.title || b.cand.name || ''))
  );

  const seenPlat = new Set([ownPlat]);
  const rows = [];
  for (const entry of scored) {
    if (seenPlat.has(entry.cPlat)) continue;
    const gp = ensureRoute(entry.cand);
    if (!gp) continue;
    seenPlat.add(entry.cPlat);
    rows.push(
      toCompareRow({
        platform: entry.cPlat,
        title: entry.cand.title || entry.cand.name,
        price_vnd: entry.cPrice,
        go_path: gp,
        observed_at: entry.cand.observed_at || entry.cand.observedAt || entry.cand.source?.checkedAt || null,
      })
    );
    if (rows.length >= maxRows) break;
  }

  if (rows.length === 0) return null;
  return { kind: 'cung-loai', rows };
}

/**
 * Prepare a normalized, pre-tokenized candidate pool for fast O(N*M) cross-compare matching.
 */
export function prepareCrossCatalogPool(rawItems = []) {
  const pool = [];
  const seen = new Set();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const plat = normalizeComparePlatform(raw.platform);
    const title = String(raw.title || raw.name || '').trim();
    const price = Math.round(Number(raw.price_vnd ?? raw.priceVnd ?? raw.price ?? 0));
    if (!plat || !title || !Number.isSafeInteger(price) || price <= 0) continue;
    const dedupKey = `${plat}:${raw.id || title.slice(0, 60)}:${price}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    pool.push({
      ...raw,
      title,
      _plat: plat,
      _price: price,
      _crossCategory: inferCrossCategory({ title, category: raw.category }),
      _crossTokens: tokenizeCrossTitle(title),
    });
  }
  return pool;
}
