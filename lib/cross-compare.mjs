/**
 * Cross-platform comparison builder (CT-03 / QD-04).
 *
 * Contract:
 *   cross_compare: {
 *     kind: 'cung-mon' | 'cung-loai',
 *     rows: [{ platform, title, price_vnd, go_path, observed_at }]
 *   }
 *
 * Rules (03/12 TĐH):
 * - STRICTLY 5 JayT platforms only: `shopee`, `lazada`, `tiktokshop`, `tiki`, `cellphones`.
 *   External non-JayT retailers (e.g. `hoanghamobile`) are NEVER emitted in `cross_compare`.
 * - Priority 1 ('cung-mon'): reuse verified exact-model `price_by_platform` / `crossPlatform` rows
 *   on OTHER JayT platforms (within the 5 platforms).
 * - Priority 2 ('cung-loai'): pick 1-3 real catalog items on OTHER distinct JayT platforms that match ALL of:
 *     (1) same normalized macro category (`inferCrossCategory`),
 *     (2) >= 1 shared core product-type keyword (`từ khóa lõi`, NEVER category-only fallback),
 *     (3) price strictly within +/-40% of the target item (`0.60x .. 1.40x`),
 *     (4) verified `/go/snapshot-<24hex>` route backed by approved AccessTrade affiliate deeplink in `routeMap`.
 * - NEVER emits bare/unwrapped URLs, NEVER fabricates prices or candidates, NEVER matches mismatched product types.
 */

export const CROSS_COMPARE_MIN_PRICE_RATIO = 0.6;
export const CROSS_COMPARE_MAX_PRICE_RATIO = 1.4;
export const CROSS_COMPARE_MAX_ROWS = 3;
export const SNAPSHOT_GO_PATH_RE = /^\/go\/snapshot-[0-9a-f]{24}$/;
export const CORE_COMPARE_PLATFORMS = Object.freeze(
  new Set(['shopee', 'lazada', 'tiktokshop', 'tiki', 'cellphones'])
);

/**
 * Ordered core product-type rules matched on NFC-preserved lowercase Vietnamese (`(?:^| )...(?: |$)`).
 * Preserving Vietnamese diacritics prevents false collisions like:
 *   "chống vỡ" (shatterproof) vs "vớ" (socks),
 *   "gói mỳ" (pack) vs "gối" (pillow),
 *   "nhấn" / "phép nhân" vs "nhẫn" (ring),
 *   "ô ăn quan" vs "quần" (pants),
 *   "tóm lược" vs "lược chải" (hair comb).
 *
 * Specific accessory / sub-type guards run FIRST so e.g.
 *   "cọ vệ sinh tai nghe" -> `co_ve_sinh` (NOT `tai_nghe`),
 *   "dây đeo đồng hồ" -> `day_deo_dong_ho` (NOT `dong_ho_thong_minh`),
 *   "ốp lưng iPhone" -> `op_lung` (NOT `dien_thoai`),
 *   "decal đồ ăn vặt" -> `decal` (NOT `banh_keo`).
 */
const ACCESSORY_GUARD_RULES = [
  { re: /(?:^| )(?:cho chó mèo|cho chó|cho mèo|thú cưng)(?: |$)/u, token: 'thu_cung' },
  { re: /(?:^| )(?:cọ|chổi|bộ|dụng cụ) vệ sinh(?: |$)/u, token: 'co_ve_sinh' },
  { re: /(?:^| )(?:cọ (?:quét|đắp|trang điểm|rửa mặt|tán)|que (?:nhựa )?trộn|bát trộn)(?: |$)/u, token: 'co_trang_diem' },
  { re: /(?:^| )(?:sáp wax|triệt lông|kem tẩy lông)(?: |$)/u, token: 'triet_long' },
  { re: /(?:^| )(?:decal|sticker|hình dán|miếng dán tường)(?: |$)/u, token: 'decal' },
  { re: /(?:^| )(?:bông tẩy trang|tăm bông)(?: |$)/u, token: 'bong_tay_trang' },
  { re: /(?:^| )(?:lót chuột|bàn di chuột|miếng lót chuột|mouse ?pad)(?: |$)/u, token: 'lot_chuot' },
  { re: /(?:^| )dây (?:đeo )?(?:đồng hồ|watch)(?: |$)/u, token: 'day_deo_dong_ho' },
  { re: /(?:^| )dây đeo (?:cổ tay )?máy ảnh(?: |$)/u, token: 'day_deo_may_anh' },
  { re: /(?:^| )(?:ốp tai nghe|bao đựng tai nghe|case airpods)(?: |$)/u, token: 'op_tai_nghe' },
  { re: /(?:^| )(?:ốp lưng|ốp điện thoại|ốp iphone|bao da ipad|bao da điện thoại)(?: |$)/u, token: 'op_lung' },
  { re: /(?:^| )(?:kính cường lực|miếng dán cường lực|miếng dán màn hình|cường lực)(?: |$)/u, token: 'cuong_luc' },
  { re: /(?:^| )(?:sạc dự phòng|pin dự phòng|power ?bank)(?: |$)/u, token: 'sac_du_phong' },
  { re: /(?:^| )(?:cáp sạc|dây sạc|dây cáp sạc|dây cáp type|cáp type ?c|cáp lightning)(?: |$)/u, token: 'cap_sac' },
  { re: /(?:^| )(?:củ sạc|cốc sạc|cục sạc|bộ sạc(?: nhanh)?|adapter sạc)(?: |$)/u, token: 'cu_sac' },
  { re: /(?:^| )(?:giá đỡ (?:điện thoại|laptop|ipad|màn hình)|đế tản nhiệt|chân đế)(?: |$)/u, token: 'gia_do' },
  { re: /(?:^| )(?:hub usb|cổng chuyển|bộ chuyển đổi|đầu đọc thẻ)(?: |$)/u, token: 'hub_chuyen_doi' },
  { re: /(?:^| )(?:remote|điều khiển (?:tivi|tv|máy lạnh|điều hòa)|điều khiển thay thế)(?: |$)/u, token: 'remote' },
  { re: /(?:^| )(?:nồi chiên không dầu)(?: |$)/u, token: 'noi_chien_khong_dau' },
  { re: /(?:^| )(?:nồi cơm điện)(?: |$)/u, token: 'noi_com_dien' },
  { re: /(?:^| )(?:đèn (?:bàn|học|ngủ|led|kẹp))(?: |$)/u, token: 'den_ban' },
  { re: /(?:^| )(?:khuôn (?:silicon|bánh|socola|rau câu|nhựa)|khuôn)(?: |$)/u, token: 'khuon_banh' },
  { re: /(?:^| )(?:thanh treo|móc treo|giá treo|kệ treo|tủ quần áo)(?: |$)/u, token: 'gia_treo' },
  { re: /(?:^| )(?:quần lót|áo lót|đồ lót|áo ngực)(?: |$)/u, token: 'do_lot' },
  { re: /(?:^| )(?:khăn trải bàn)(?: |$)/u, token: 'khan_trai_ban' },
  { re: /(?:^| )(?:nước giặt|bột giặt|viên giặt|nước xả vải)(?: |$)/u, token: 'nuoc_giat' },
  { re: /(?:^| )(?:(?:kem|gel|sữa|xịt|tinh chất) chống nắng|chống nắng|spf ?\d+)(?: |$)/u, token: 'chong_nang' },
];

const CORE_PRODUCT_RULES = [
  // Công nghệ & Phụ kiện
  { re: /(?:^| )(?:chuột (?:không dây|gaming|bluetooth|máy tính|quang)|chuột)(?: |$)/u, token: 'chuot' },
  { re: /(?:^| )(?:bàn phím(?: cơ| không dây| bluetooth)?|keyboard)(?: |$)/u, token: 'ban_phim' },
  { re: /(?:^| )(?:tai nghe|earphone|airpods|earbuds|headphone|buds)(?: |$)/u, token: 'tai_nghe' },
  { re: /(?:^| )(?:loa (?:bluetooth|không dây|vi tính|mini|nghe nhạc)|loa)(?: |$)/u, token: 'loa' },
  { re: /(?:^| )(?:ba lô|balo)(?: |$)/u, token: 'balo' },
  { re: /(?:^| )(?:túi chống sốc|túi đựng laptop|cặp laptop)(?: |$)/u, token: 'tui_laptop' },
  { re: /(?:^| )(?:đồng hồ thông minh|smart ?watch|apple watch|galaxy watch|garmin|amazfit|mi ?band)(?: |$)/u, token: 'dong_ho_thong_minh' },
  { re: /(?:^| )(?:máy tính bảng|ipad|galaxy tab)(?: |$)/u, token: 'may_tinh_bang' },
  { re: /(?:^| )(?:laptop|macbook|máy tính xách tay)(?: |$)/u, token: 'laptop' },
  { re: /(?:^| )(?:màn hình (?:máy tính|gaming|cong|văn phòng)|monitor)(?: |$)/u, token: 'man_hinh' },
  { re: /(?:^| )(?:router|bộ phát wifi|kích sóng wifi|modem wifi)(?: |$)/u, token: 'router_wifi' },
  { re: /(?:^| )(?:camera|webcam)(?: |$)/u, token: 'camera' },
  { re: /(?:^| )(?:thẻ nhớ|ổ cứng|ssd|usb (?:flash|\d+ ?gb|lưu trữ)|bộ nhớ usb)(?: |$)/u, token: 'luu_tru' },
  { re: /(?:^| )(?:bút cảm ứng|apple pencil|stylus)(?: |$)/u, token: 'but_cam_ung' },
  { re: /(?:^| )(?:điện thoại|smartphone|iphone|nothing phone|sony xperia|xperia|galaxy [saz]\d+|redmi note)(?: |$)/u, token: 'dien_thoai' },

  // Điện máy & Thiết bị gia đình
  { re: /(?:^| )(?:tủ lạnh)(?: |$)/u, token: 'tu_lanh' },
  { re: /(?:^| )(?:máy giặt|tháp giặt)(?: |$)/u, token: 'may_giat' },
  { re: /(?:^| )máy sấy(?: [^\s]+){0,3} (?:quần áo|bơm nhiệt|ngưng tụ|thông hơi)(?: |$)/u, token: 'may_say_quan_ao' },
  { re: /(?:^| )(?:máy lạnh|điều hòa)(?: |$)/u, token: 'may_lanh' },
  { re: /(?:^| )(?:tivi|smart tv|google tv)(?: |$)/u, token: 'tivi' },
  { re: /(?:^| )(?:robot hút bụi|máy hút bụi)(?: |$)/u, token: 'may_hut_bui' },
  { re: /(?:^| )(?:máy lọc nước)(?: |$)/u, token: 'may_loc_nuoc' },
  { re: /(?:^| )(?:máy lọc không khí)(?: |$)/u, token: 'may_loc_khong_khi' },
  { re: /(?:^| )(?:bếp từ|bếp điện)(?: |$)/u, token: 'bep_dien' },
  { re: /(?:^| )(?:lò vi sóng)(?: |$)/u, token: 'lo_vi_song' },
  { re: /(?:^| )(?:máy xay|máy ép)(?: |$)/u, token: 'may_xay_ep' },
  { re: /(?:^| )(?:ấm siêu tốc|bình đun(?: siêu tốc)?)(?: |$)/u, token: 'am_sieu_toc' },
  { re: /(?:^| )(?:bàn ủi|bàn là)(?: |$)/u, token: 'ban_ui' },
  { re: /(?:^| )(?:quạt (?:cây|đứng|điều hòa|trần|điện|tích điện|mini))(?: |$)/u, token: 'quat' },

  // Chăm sóc cá nhân & Làm đẹp
  { re: /(?:^| )(?:gương trang điểm|gương để bàn|gương gấp|gương soi|gương)(?: |$)/u, token: 'guong' },
  { re: /(?:^| )(?:sữa rửa mặt|gel rửa mặt|bột rửa mặt|rửa mặt)(?: |$)/u, token: 'sua_rua_mat' },
  { re: /(?:^| )(?:nước tẩy trang|dầu tẩy trang|tẩy trang|micellar)(?: |$)/u, token: 'tay_trang' },
  { re: /(?:^| )(?:serum|tinh chất)(?: |$)/u, token: 'serum' },
  { re: /(?:^| )(?:toner|nước cân bằng)(?: |$)/u, token: 'toner' },
  { re: /(?:^| )(?:mặt nạ|mask)(?: |$)/u, token: 'mat_na' },
  { re: /(?:^| )(?:kem dưỡng(?: ẩm| da| trắng)?|sữa dưỡng thể|dung dịch dưỡng ẩm|dầu dưỡng|lotion)(?: |$)/u, token: 'kem_duong' },
  { re: /(?:^| )(?:sữa tắm|gel tắm|dầu tắm|body wash)(?: |$)/u, token: 'sua_tam' },
  { re: /(?:^| )(?:dầu gội|shampoo)(?: |$)/u, token: 'dau_goi' },
  { re: /(?:^| )(?:dầu xả|kem ủ tóc|ủ tóc|conditioner)(?: |$)/u, token: 'dau_xa' },
  { re: /(?:^| )(?:son (?:môi|bóng|kem|thỏi|dưỡng|lì)|son)(?: |$)/u, token: 'son' },
  { re: /(?:^| )(?:kem che khuyết điểm|phấn phủ|phấn nước|phấn má|kem nền|mascara|kẻ mắt|mi giả)(?: |$)/u, token: 'trang_diem_mat' },
  { re: /(?:^| )(?:bàn chải điện|bàn chải đánh răng|bàn chải|toothbrush)(?: |$)/u, token: 'ban_chai' },
  { re: /(?:^| )(?:kem đánh răng)(?: |$)/u, token: 'kem_danh_rang' },
  { re: /(?:^| )(?:máy tăm nước|tăm nước)(?: |$)/u, token: 'tam_nuoc' },
  { re: /(?:^| )(?:máy sấy tóc)(?: |$)/u, token: 'may_say_toc' },
  { re: /(?:^| )(?:máy cạo râu|dao cạo râu|tông đơ)(?: |$)/u, token: 'may_cao_rau' },
  { re: /(?:^| )(?:lăn khử mùi|xịt khử mùi|sáp khử mùi|khử mùi)(?: |$)/u, token: 'khu_mui' },
  { re: /(?:^| )(?:nước hoa|body mist|xịt thơm)(?: |$)/u, token: 'nuoc_hoa' },
  { re: /(?:^| )(?:tẩy tế bào|tẩy da chết)(?: |$)/u, token: 'tay_da_chet' },
  { re: /(?:^| )(?:lược chải|lược gỡ|lược gỗ|lược điện|lược tròn)(?: |$)/u, token: 'luoc' },

  // Gia dụng & Tiêu dùng
  { re: /(?:^| )(?:bình giữ nhiệt|ly giữ nhiệt|cốc giữ nhiệt|ca giữ nhiệt|bình nước)(?: |$)/u, token: 'binh_giu_nhiet' },
  { re: /(?:^| )(?:cây lau nhà|bộ lau nhà|chổi lau nhà|lau nhà|mop)(?: |$)/u, token: 'cay_lau_nha' },
  { re: /(?:^| )(?:gối (?:ngủ|nằm|ôm|memory foam|cổ|tựa)|vỏ gối|gối)(?: |$)/u, token: 'goi_ngu' },
  { re: /(?:^| )(?:chăn (?:bông|hè|lông|đắp)|mền|ga giường)(?: |$)/u, token: 'chan_ga' },
  { re: /(?:^| )(?:nệm (?:cao su|bông ép|lò xo|gấp|ngủ))(?: |$)/u, token: 'nem_ngu' },
  { re: /(?:^| )(?:khăn (?:tắm|mặt|gội|bông|giấy|ướt|lau))(?: |$)/u, token: 'khan' },
  { re: /(?:^| )(?:hộp đựng (?:thực phẩm|cơm|đồ)|hộp cơm)(?: |$)/u, token: 'hop_dung' },
  { re: /(?:^| )(?:bộ nồi|nồi (?:inox|chống dính|lẩu|đất|thủy tinh)|chảo chống dính|chảo)(?: |$)/u, token: 'noi_chao' },
  { re: /(?:^| )(?:chén|bát|đĩa sứ|đĩa nhựa|thìa|muỗng|đũa)(?: |$)/u, token: 'bat_dua' },
  { re: /(?:^| )(?:cốc (?:sứ|thủy tinh)|ly (?:sứ|thủy tinh))(?: |$)/u, token: 'coc_ly' },
  { re: /(?:^| )(?:nước rửa chén|nước lau sàn|viên tẩy)(?: |$)/u, token: 'tay_rua_nha' },
  { re: /(?:^| )(?:tượng|mô hình tượng)(?: |$)/u, token: 'tuong_decor' },

  // Thời trang & Phụ kiện thời trang
  { re: /(?:^| )(?:bộ ngủ|đồ ngủ|pijama|mặc nhà|đồ mặc nhà)(?: |$)/u, token: 'bo_ngu' },
  { re: /(?:^| )(?:áo thun|áo phông|t[\s-]*shirt)(?: |$)/u, token: 'ao_thun' },
  { re: /(?:^| )(?:áo sơ mi|sơ mi)(?: |$)/u, token: 'ao_so_mi' },
  { re: /(?:^| )(?:áo khoác|hoodie|sweater|áo nỉ|áo gió|áo giữ nhiệt|áo len)(?: |$)/u, token: 'ao_khoac' },
  { re: /(?:^| )(?:chân váy|váy|đầm)(?: |$)/u, token: 'vay_dam' },
  { re: /(?:^| )(?:quần (?:jean|jeans|short|dài|tây|ống rộng|suông|xuông|đùi|nỉ|jogger|kaki)|quần)(?: |$)/u, token: 'quan_mac' },
  { re: /(?:^| )(?:túi (?:xách|đeo chéo|đeo vai|vải canvas|tote))(?: |$)/u, token: 'tui_xach' },
  { re: /(?:^| )(?:ví (?:da|cầm tay|nam|nữ|ngắn|dài))(?: |$)/u, token: 'vi_cam_tay' },
  { re: /(?:^| )(?:giày (?:thể thao|sneaker|chạy bộ|lười|búp bê|cao gót)|giày)(?: |$)/u, token: 'giay' },
  { re: /(?:^| )(?:dép (?:sandal|sandan|lê|kẹp|sục)|sandal|sandan|dép)(?: |$)/u, token: 'dep' },
  { re: /(?:^| )(?:tất (?:chân|cổ ngắn|cổ cao|nam|nữ)|vớ (?:chân|cổ ngắn|cổ cao|nam|nữ)|tất|vớ)(?: |$)/u, token: 'tat_vo' },
  { re: /(?:^| )(?:kính (?:mát|râm|chống ánh sáng xanh|cận))(?: |$)/u, token: 'kinh_mat' },
  { re: /(?:^| )(?:kẹp tóc|cột tóc|băng đô)(?: |$)/u, token: 'kep_toc' },
  { re: /(?:^| )(?:bông tai|khuyên tai|vòng tay|dây chuyền|nhẫn)(?: |$)/u, token: 'trang_suc' },
  { re: /(?:^| )(?:mũ (?:lưỡi trai|bucket|bảo hiểm)|nón (?:kết|bảo hiểm))(?: |$)/u, token: 'mu_non' },

  // Sách & Văn phòng phẩm
  { re: /(?:^| )(?:sách|truyện|tiểu thuyết|văn học|giáo trình|từ điển|ielts|toeic|toefl|nxb|nhà xuất bản|combo sách)(?: |$)/u, token: 'sach' },
  { re: /(?:^| )(?:sổ tay|sổ ghi chép|vở ghi|tập vở)(?: |$)/u, token: 'so_tay' },
  { re: /(?:^| )(?:hộp bút|bút (?:bi|gel|chì|màu|lông|highlight)|bút)(?: |$)/u, token: 'but' },

  // Thực phẩm & Đồ uống
  { re: /(?:^| )(?:cà phê|coffee|espresso|robusta|nescafé|nescafe|vinacafé|vinacafe)(?: |$)/u, token: 'ca_phe' },
  { re: /(?:^| )(?:trà (?:sữa|gừng|đào|xanh|ô long|thảo mộc|chanh)|matcha)(?: |$)/u, token: 'tra_uong' },
  { re: /(?:^| )(?:socola|chocolate|kẹo|bánh (?:quy|gạo|tráng|bông lan|mì)|snack|ăn vặt)(?: |$)/u, token: 'banh_keo' },
  { re: /(?:^| )(?:mì (?:gói|tôm|ăn liền)|mỳ (?:tôm|sợi|gói|ăn liền)|miến|phở gói|bún khô)(?: |$)/u, token: 'mi_mien' },
  { re: /(?:^| )(?:sữa (?:[\p{L}\d]+ ){0,2}hạt|sữa đậu nành|sữa tươi|sữa bột|sữa đặc|sữa chua)(?: |$)/u, token: 'sua_uong' },
  { re: /(?:^| )(?:hạt (?:điều|bí|hạnh nhân|óc chó|chia|mix)|mix hạt|ngũ cốc|yến mạch|granola)(?: |$)/u, token: 'hat_ngu_coc' },
];

export function foldVi(input) {
  return String(input ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Normalize platform to one of the 5 JayT platforms ONLY:
 * `shopee`, `lazada`, `tiktokshop`, `tiki`, `cellphones`.
 * Returns `null` for external non-JayT retailers (including `hoanghamobile`).
 */
export function normalizeComparePlatform(raw) {
  const k = foldVi(raw).replace(/[^a-z]/g, '');
  if (!k) return null;
  if (k.includes('shopee')) return 'shopee';
  if (k.includes('lazada') || k === 'lzd') return 'lazada';
  if (k.includes('tiktok') || k === 'ttshop') return 'tiktokshop';
  if (k.includes('tiki')) return 'tiki';
  if (k.includes('cellphone') || k === 'cps') return 'cellphones';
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

  // 0. Disambiguate phrases that otherwise collide with "sách", "bút", or "thực phẩm"
  if (/(?:^| )(?:decal|sticker|hình dán)(?: |$)/u.test(nfc)) {
    return 'Gia dụng & Tiêu dùng';
  }
  if (/(?:^| )(?:sách bò|măng giòn|măng cay|cơm cháy|bánh tráng|khô bò|mỳ sợi|mỳ tôm|mỳ gói|mỳ ăn liền)(?: |$)/u.test(nfc)) {
    return 'Thực phẩm';
  }
  if (/(?:^| )(?:bút cảm ứng|apple pencil|stylus|digital pencil|balo|ba lô|router|bộ phát wifi)(?: |$)/u.test(nfc)) {
    return 'Công nghệ & Phụ kiện';
  }

  // 1. Sách & Văn phòng phẩm (exclude "đèn ... đọc sách" and "bộ sưu tập ...")
  const isCollectionPromo = /(?:^| )bộ sưu tập(?: |$)/u.test(nfc);
  const isLampOrShelfForBooks = /(?:^| )(?:đèn bàn|đèn học|đèn ngủ|đèn kẹp|tủ mini|giá đỡ|kệ đựng)(?: |$)/u.test(nfc);
  if (
    rawCat === 'sách' ||
    rawCat === 'văn phòng phẩm' ||
    (!isCollectionPromo && /(?:^| )(?:tập \d+)(?: |$)/u.test(nfc)) ||
    (!isLampOrShelfForBooks &&
      /(?:^| )(?:sách|truyện|tiểu thuyết|văn học|giáo trình|từ điển|ielts|toeic|toefl|cambridge|collins|nxb|nhà xuất bản|ngữ pháp|từ vựng|học tiếng anh|combo sách|bút bi|bút chì|bút màu|bút|vở|sổ tay|sổ|giấy in|giấy note|băng keo|keo dán|kẹp giấy|thước kẻ|hộp bút|văn phòng phẩm|bookmark|tập vẽ)(?: |$)/u.test(
        nfc
      ))
  ) {
    return 'Sách & Văn phòng phẩm';
  }

  // 2. Điện máy & Thiết bị gia đình
  if (
    /(?:^| )(?:tủ lạnh|máy giặt|tháp giặt|máy lạnh|điều hòa|tivi|smart tv|tủ chăm sóc|máy lọc nước|tủ chống ẩm|robot hút bụi|máy hút bụi|máy rửa bát|máy rửa chén|lò vi sóng|nồi chiên không dầu|bếp từ|bếp điện|máy xay|ấm siêu tốc|bàn ủi|quạt cây|quạt đứng|quạt điều hòa|quạt trần|quạt điện|máy ép|bình đun)(?: |$)/u.test(
      nfc
    ) ||
    /(?:^| )máy sấy(?: [^\s]+){0,3} (?:quần áo|bơm nhiệt|ngưng tụ|thông hơi)(?: |$)/u.test(nfc)
  ) {
    return 'Điện máy & Thiết bị gia đình';
  }

  // 3. Công nghệ & Phụ kiện
  if (
    rawCat === 'phụ kiện' ||
    /(?:^| )(?:cáp sạc|cáp|dây cáp|dây sạc|củ sạc|bộ sạc|sạc nhanh|sạc dự phòng|pin dự phòng|power bank|tai nghe|earphone|airpods|buds|loa bluetooth|loa|chuột không dây|chuột gaming|chuột|bàn phím|balo|ba lô|túi chống sốc|ốp lưng|kính cường lực|cường lực|miếng dán|giá đỡ|chân đế|cổng chuyển|hub usb|usb|thẻ nhớ|ổ cứng|ssd|webcam|camera|máy ảnh|ống kính|chân máy|đầu đọc thẻ|dây đeo đồng hồ|remote|điều khiển|đế tản nhiệt|router|wifi|điện thoại|iphone|ipad|macbook|laptop|apple watch|đồng hồ thông minh|smartwatch|màn hình|máy tính bảng|nothing phone|sony xperia|xperia|galaxy s\d|galaxy a\d|galaxy z|redmi note|garmin|amazfit|kính thông minh|rokid|cọ vệ sinh tai nghe)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Công nghệ & Phụ kiện';
  }

  // 4. Chăm sóc cá nhân & Làm đẹp
  if (
    rawCat === 'chăm sóc cá nhân' ||
    rawCat === 'làm đẹp' ||
    /(?:^| )(?:dầu gội|dầu xả|sữa tắm|sữa rửa mặt|kem chống nắng|gel chống nắng|chống nắng|spf\s*\d+|serum|tẩy trang|toner|dưỡng ẩm|dưỡng thể|dưỡng da|son môi|son|phấn|mặt nạ|nước hoa|bàn chải điện|bàn chải đánh răng|bàn chải|máy tăm nước|máy cạo râu|tông đơ|máy sấy tóc|kem đánh răng|lăn khử mùi|xịt khử mùi|tăm bông|bông tẩy trang|gel tắm|dầu tắm|tẩy tế bào|tẩy da chết|body wash|shampoo|conditioner|micellar|collagen|mỹ phẩm|chăm sóc da|sữa dưỡng|lược chải|lược gỡ|wax|gương trang điểm)(?: |$)/u.test(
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
    /(?:^| )(?:áo thun|áo sơ mi|áo khoác|áo giữ nhiệt|áo len|áo kiểu|áo|quần jean|quần short|quần dài|quần|váy|đầm|chân váy|giày|dép|tất|vớ|mũ|nón|túi xách|túi đeo|ví da|ví|thắt lưng|bông tai|khuyên tai|vòng tay|dây chuyền|nhẫn|trang sức|kính mát|đồ lót|hoodie|sweater|set bộ|bộ mặc nhà|sơ mi|khăn choàng|pijama|đồ ngủ|bộ ngủ|bộ nỉ|kẹp tóc)(?: |$)/u.test(
      nfc
    )
  ) {
    return 'Thời trang';
  }

  // 7. Gia dụng & Tiêu dùng
  return 'Gia dụng & Tiêu dùng';
}

/**
 * Extract core product-type tokens (`từ khóa lõi`).
 * 1) Accessory guards take strict precedence (e.g. "cọ vệ sinh tai nghe" -> `co_ve_sinh`, NOT `tai_nghe`;
 *    "dây đeo đồng hồ" -> `day_deo_dong_ho`, NOT `dong_ho_thong_minh`; "ốp lưng iPhone" -> `op_lung`, NOT `dien_thoai`).
 * 2) Core product-type rules extract canonical Vietnamese product-type tokens.
 * 3) Only when NO core product-type rule fires does it fall back to non-stopword content tokens
 *    (so specific product nouns never leak modifier words like "trang", "diem", "day", "nhua").
 */
export function tokenizeCrossTitle(title) {
  // Strip leading promotional brackets like "[TẶNG nước hoa]", "[MUA LÀ CÓ QUÀ]", "[HCM]"
  const cleaned = String(title || '').replace(/^(?:\s*\[[^\]]{1,40}\]\s*)+/g, ' ');
  const nfc =
    ' ' +
    cleaned
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() +
    ' ';
  const out = new Set();
  if (nfc.trim().length === 0) return out;

  // 1. Specific accessory / sub-type guards take strict precedence (earliest match wins)
  let bestGuard = null;
  for (const rule of ACCESSORY_GUARD_RULES) {
    const m = rule.re.exec(nfc);
    if (m && (!bestGuard || m.index < bestGuard.index)) {
      bestGuard = { index: m.index, token: rule.token };
    }
  }
  if (bestGuard) {
    out.add(bestGuard.token);
    return out;
  }

  // 2. Canonical core product-type head noun (earliest position in title wins -> no secondary-modifier leaks!)
  let bestCore = null;
  for (const rule of CORE_PRODUCT_RULES) {
    const m = rule.re.exec(nfc);
    if (m && (!bestCore || m.index < bestCore.index)) {
      bestCore = { index: m.index, token: rule.token };
    }
  }
  if (bestCore) {
    out.add(bestCore.token);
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
 * Strict 5 JayT platforms only + strict category & core product-type keyword overlap (NO category-only fallback).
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
  } = {}
) {
  if (!item || typeof item !== 'object') return null;
  const ownPlat = normalizeComparePlatform(item.platform);
  const ownPrice = Math.round(Number(item.priceVnd ?? item.price_vnd ?? item.price ?? 0));
  const ownTitle = String(item.title || item.name || '').trim();
  if (!ownPlat || !CORE_COMPARE_PLATFORMS.has(ownPlat) || !Number.isSafeInteger(ownPrice) || ownPrice <= 0 || !ownTitle) return null;

  const ensureRoute = (cand) => {
    const gp = cand.go_path || cand.goPath || '';
    if (isRouteVerifiedInMap(gp, routeMap, isValidRouteEntry)) return gp;
    if (typeof registerCandidateRoute === 'function') {
      const reg = registerCandidateRoute(cand);
      if (reg && isRouteVerifiedInMap(reg, routeMap, isValidRouteEntry)) return reg;
    }
    return null;
  };

  // Priority 1: 'cung-mon' from verified price_by_platform (exact SKU/model match) or crossPlatform on OTHER JayT platforms only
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
      if (!r.platform || !CORE_COMPARE_PLATFORMS.has(r.platform) || seenExactPlat.has(r.platform)) continue;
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

  // Priority 2: 'cung-loai' strictly from 5 JayT platforms (same category + >= 1 shared core product keyword + +/-40% price + verified /go/snapshot-)
  if (!Array.isArray(catalogPool) || catalogPool.length === 0) return null;

  const ownCat = item._crossCategory || inferCrossCategory(item);
  const ownTokens = item._crossTokens || tokenizeCrossTitle(ownTitle);
  if (!ownTokens || ownTokens.size === 0) return null;

  const minPrice = ownPrice * minPriceRatio;
  const maxPrice = ownPrice * maxPriceRatio;

  const scored = [];
  for (const cand of catalogPool) {
    if (!cand || typeof cand !== 'object') continue;
    const cPlat = cand._plat || normalizeComparePlatform(cand.platform);
    if (!cPlat || !CORE_COMPARE_PLATFORMS.has(cPlat) || cPlat === ownPlat) continue;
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
    if (!cTokens || cTokens.size === 0) continue;

    let shared = 0;
    for (const w of ownTokens) {
      if (cTokens.has(w)) shared += 1;
    }
    if (shared < 1) continue;

    const priceDelta = Math.abs(cPrice - ownPrice) / ownPrice;
    scored.push({ cand, cPlat, cPrice, shared, priceDelta });
  }

  if (scored.length === 0) return null;

  // Prefer higher core-keyword overlap, then closer price, then lower price, then deterministic title order
  scored.sort(
    (a, b) =>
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
 * Prepare a normalized, pre-tokenized candidate pool (strictly 5 JayT platforms only)
 * for fast O(N*M) cross-compare matching.
 */
export function prepareCrossCatalogPool(rawItems = []) {
  const pool = [];
  const seen = new Set();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const plat = normalizeComparePlatform(raw.platform);
    if (!plat || !CORE_COMPARE_PLATFORMS.has(plat)) continue;
    const title = String(raw.title || raw.name || '').trim();
    const price = Math.round(Number(raw.price_vnd ?? raw.priceVnd ?? raw.price ?? 0));
    if (!title || !Number.isSafeInteger(price) || price <= 0) continue;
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
