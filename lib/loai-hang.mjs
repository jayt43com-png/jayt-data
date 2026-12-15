// 12/12 M1 (TĐH D1, HOC_TGDD mục 3): gắn loại hàng thật cho từng món trong vòng dữ liệu mây.
// Loại = danh từ chỉ món đứng SỚM NHẤT trong tên (bỏ ngoặc), so chữ tiếng Việt CÓ DẤU (luật 19c: cáp ≠ cấp).
// Danh từ của món không thuộc 9 loại (ốp, kính cường lực, chuột...) cũng được dò để chặn: "Ốp tai nghe" là ốp, không phải tai nghe.
// Nhãn chỉ gắn khi tên hoặc thông số sàn ghi rõ; không chắc thì để trống.

export const LOAI = Object.freeze({
 tai: 'Tai nghe, loa',
 sac: 'Sạc, cáp, pin dự phòng',
 tui: 'Balo, túi',
 mac: 'Áo quần, giày',
 bep: 'Đồ bếp, nhà trọ',
 an: 'Cà phê, ăn vặt',
 da: 'Chăm sóc da, tóc',
 sach: 'Sách',
 hoc: 'Đồ học tập, văn phòng', /* thêm 12/12: khách chính là sinh viên, văn phòng */
 may: 'Điện thoại, máy tính', /* thêm 12/12: 9 loại mục 3 để Khác 36,7%, phần lớn là ốp, dán kính, chuột, camera */
 dien: 'Điện máy', /* 15/12 S60: tủ lạnh, máy giặt, điều hòa, tivi trước đây nằm ở Khác */
 'tieu-dung': 'Đồ tiêu dùng', /* 15/12 S66: giấy, nước giặt, kem đánh răng, dầu gội... */
 khac: 'Khác',
});

const TU = [
 ['tai', 'tai nghe|tai phone|earbuds?|headphones?|airpods|loa bluetooth|loa vi tính|loa kéo|loa mini|loa|soundbar|micro thu âm|micro không dây|mic thu âm'],
 ['sac', 'củ sạc|cốc sạc|bộ sạc|sạc dự phòng|pin dự phòng|sạc nhanh|sạc không dây|đế sạc|sạc|cáp sạc|dây sạc|cáp type-c|cáp lightning|cáp usb|cáp|pin sạc|pin aa|pin aaa|pin tiểu|pin|adapter sạc|hub usb|ổ cắm|dây nối dài'],
 ['tui', 'balo|ba lô|túi đeo chéo|túi xách|túi tote|túi vải|túi đeo|túi chống sốc|túi đựng laptop|túi|cặp xách|cặp laptop|cặp|ví nam|ví nữ|ví cầm tay|ví da|ví|bóp|vali|túi du lịch'],
 ['mac', 'đồ đá banh|đồ đá bóng|khăn lụa|áo thun|áo phông|áo sơ mi|áo khoác|áo polo|áo len|áo hoodie|hoodie|áo nỉ|áo giữ nhiệt|áo ngực|áo lót|áo croptop|áo kiểu|áo dài|áo|quần jean|quần jeans|quần short|quần tây|quần âu|quần ống rộng|quần lót|quần|váy|đầm|chân váy|set đồ|set bộ|đồng hồ nam|đồng hồ nữ|đồng hồ thời trang|đồng hồ đeo tay|đồ lót|lắc chân|lăc chân|bộ đồ|đồ bộ|đồ ngủ|giày thể thao|giày sneaker|giày|sneaker|dép|sandal|guốc|tất|vớ|mũ|nón|khăn choàng|thắt lưng|dây nịt|pijama|pyjama|jumpsuit|yếm|legging|kính mát|kính râm|mắt kính|gọng kính|nhẫn|vòng cổ|vòng tay|lắc tay|bông tai|khuyên tai|dây chuyền|kẹp tóc|cài tóc|buộc tóc'],
 // 15/12 M1 (TĐH, M6 đo): 'Xô đựng nước' gắn nhầm ăn vặt vì sàn để danh mục Thực phẩm; 'cá nhân' trong tên sách thành 'cá'.
 ['bep', 'hũ rắc|lọ rắc|hũ đựng|lọ đựng|hũ gia vị|lọ gia vị|xô|thau|chậu|gáo|hộp nhựa|tinh dầu|chân kê|khăn phủ|bàn chải|vỉ nướng|bếp nướng|lò nướng|máy nướng|nồi chiên|nồi cơm|nồi áp suất|nồi lẩu|nồi|chảo|xoong|bếp từ|bếp điện|bếp hồng ngoại|bếp ga|bếp|ấm siêu tốc|ấm đun|ấm|bình giữ nhiệt|ly giữ nhiệt|cốc giữ nhiệt|bình nước|bình đựng nước|bình|ly|cốc|tách|bát|chén|đĩa|đũa|muỗng|thìa|dao|kéo|thớt|hộp đựng|hộp cơm|hộp bảo quản|khay|rổ|máy làm sữa hạt|máy làm sữa|máy xay|máy ép|máy pha|lò vi sóng|quạt|đèn ngủ|đèn bàn|đèn|chăn|ga giường|ga trải|gối|nệm|đệm ngồi|đệm lót|tấm đệm|màn|rèm|móc treo|móc|kệ|giá treo|giá phơi|sào phơi|lăn bụi|lõi lăn|thùng rác|chổi|cây lau|giẻ|khăn tắm|khăn mặt|khăn|bàn chải toilet|móc dán|hộp giấy|bàn ủi|bàn là|máy hút bụi|máy lọc|nhiệt kế|ổ khóa|thảm|ghế|bàn gấp|tủ|decal dán|decal|tranh treo|tranh|poster|lịch treo|lịch để bàn|lịch bàn|lịch bloc|lịch tết|nến thơm|hoa giả|cây giả|khuôn silicon|khuôn'],
 ['an', 'bánh quy|kẹo dẻo|khô heo|cơm cháy|bắp rang|bim bim|đồ uống|nước dừa|sữa bột|sữa đậu|sách bò|óc chó|măng|củ cải|chân vịt|cổ vịt|chân gà|mông bò|thanh cua|dầu ớt|dầu hoa tiêu|dầu tê|hoa hẹ|ớt|xoài sấy|nam việt quất|yến sào|bột cacao|cà phê|cafe|coffee|trà sữa|trà|bánh|kẹo|snack|hạt điều|hạt mắc ca|hạt|khô gà|khô bò|khô mực|khô cá|mì|miến|phở|bún|cháo|sữa tươi|sữa hạt|sữa chua|sữa đặc|nước ngọt|nước uống|nước ép|nước tăng lực|socola|chocolate|ngũ cốc|granola|yến mạch|rong biển|mứt|ô mai|gia vị|nước mắm|nước tương|tương ớt|dầu ăn|đường phèn|đường cát|đường nâu|đường thốt nốt|đường ăn kiêng|muối|gạo|xúc xích|chả|thịt|cá(?! nhân)(?! tính)(?! thể)(?! cược)(?! độ)(?! sấu)(?! mập)|tôm|đậu|tăm cay|pate|đồ ăn vặt|ăn vặt|thạch|kem ăn|bột ngũ cốc|mật ong'],
 ['da', 'bàn chải đánh răng điện|máy triệt lông|máy hút mụn|hút mụn|sáp vuốt tóc|gội xả|cặp gội|bút che khuyết điểm|che khuyết điểm|hồng nhũ hoa|dán nhũ hoa|tắm trắng|bột diếp cá|bột tảo|xịt sạch chấy|bàn chải điện|bàn chải xoay|bàn chải rung|tinh dầu bưởi|ủ trắng|tẩy da chết|xịt bưởi|nước tây trang|sáp wax|wax lạnh|wax lông|niacinamide|mi giả|dưỡng móng|dưỡng dài móng|sữa rửa mặt|rửa mặt|kem chống nắng|chống nắng|kem dưỡng|serum|tinh chất|toner|nước hoa hồng|tẩy trang|nước tẩy trang|tẩy tế bào chết|mặt nạ|son dưỡng|son|phấn|cushion|kem nền|mascara|kẻ mắt|chì kẻ|má hồng|nước hoa|xịt khoáng|xịt thơm|lăn khử mùi|khử mùi|dưỡng thể|dưỡng tóc|ủ tóc|kem ủ|thuốc nhuộm|nhuộm tóc|máy sấy tóc|máy duỗi|máy uốn|lược|máy cạo râu|bông tẩy trang|gel rửa|sữa dưỡng|lotion|kem trị mụn|trị mụn|dầu tẩy trang|bút tạo khối|bút kẻ mắt|bút kẻ mày|bút kẻ|tăm nước|lông mi|dầu dừa|dưỡng môi|dưỡng da|kem'],
 // 15/12 S66 (TĐH): hàng tiêu dùng mua đi mua lại, tách khỏi bếp và làm đẹp để /mua lọc riêng.
 ['tieu-dung', 'giấy vệ sinh|khăn giấy|giấy ăn|giấy rút|khăn ướt|khăn lau bếp|nước giặt|bột giặt|viên giặt|nước xả|nước rửa chén|nước rửa bát|nước lau sàn|nước lau|nước lau kính|nước tẩy|viên tẩy|bột tẩy|tẩy lồng giặt|túi rác|màng bọc|màng bọc thực phẩm|kem đánh răng|bàn chải đánh răng|nước súc miệng|chỉ nha khoa|tăm chỉ|dầu gội|dầu xả|sữa tắm|tắm gội|xà phòng|xà bông|nước rửa tay|gel rửa tay|băng vệ sinh|tampon|dung dịch vệ sinh|dao cạo|tã quần|tã dán|tã|bỉm|miếng rửa chén|nước giặt xả'],
 ['sach', 'ehon|sách|truyện|tiểu thuyết|giáo trình|tập truyện|combo sách|bộ sách|từ điển|tuyển tập|cẩm nang|tạp chí|cuốn sách|bộ 2 cuốn|2 cuốn|3 cuốn'],
 ['may', 'máy chiếu|vga|card đồ họa|card màn hình|bo mạch chủ|vi xử lý|mini pc|macbook|oppo|xiaomi redmi|redmi|realme|đồng hồ định vị|ốp lưng|ốp|bao da|kính cường lực|cường lực|miếng dán|dán màn hình|dán kính|chuột|bàn phím|lót chuột|đồng hồ thông minh|smartwatch|vòng đeo tay thông minh|dây đeo|điện thoại|máy tính bảng|laptop|máy tính|ipad|màn hình|camera|webcam|router|bộ phát wifi|usb wifi|wifi|bộ kích sóng|thẻ nhớ|usb|ổ cứng|ssd|ram|mainboard|nguồn máy tính|bộ chuyển đổi|bộ chuyển|bộ chia|hub|tay cầm|máy chơi game|giá đỡ điện thoại|giá đỡ laptop|giá đỡ|kẹp điện thoại|gậy chụp ảnh|tripod|remote|điều khiển|sim|máy in|bút cảm ứng|bút trình chiếu|iphone|samsung galaxy|cpu|dán paperlike|paperlike'],
 ['hoc', 'bảng nam châm|bút bi|bút gel|bút chì|bút dạ|bút highlight|bút nhớ|bút xóa|bút|hộp bút|vở|sổ tay|sổ|giấy note|giấy nhớ|giấy in|giấy a4|thước kẻ|thước đo|thước|tẩy|gôm|bìa hồ sơ|bìa còng|bìa|kẹp giấy|ghim bấm|dập ghim|máy bấm lỗ|bấm lỗ giấy|kéo văn phòng|băng dính|bảng trắng|bảng từ|bảng hoạt động|bảng khen|thẻ học|bảng chữ|thẻ phát triển|học liệu|bộ thẻ học|tranh poster|flashcard|luyện viết|tập tô|máy tính cầm tay|máy tính casio|balo học sinh|đèn học|giá sách|kệ sách|mindmap|văn phòng phẩm'],
 ['dien', 'tivi|tủ lạnh|tủ đông|tủ mát|máy giặt|máy sấy quần áo|điều hòa|điều hoà|máy lạnh|máy rửa bát|máy rửa chén|bình nóng lạnh|máy nước nóng'],
 // Món không thuộc loại nào: chỉ để chặn danh từ đứng sau.
 ['khac', 'hạt giống|gói hạt giống|hạt mầm|hạt rau giống|postcard|bưu thiếp|áp phích|treo nôi|nước rửa trang sức|nước rửa làm sạch trang sức|bộ bài|đai tập đi|tranh poster|túi quà|túi giấy|túi zip|túi nilon|túi đựng quà|máy massage|súng massage|massage|bồn ngâm chân|cân điện tử|cân sức khỏe|mặt nạ in hình|xịt giải|xịt mũi|viên nhai|dán|đồng hồ|đồ chơi|lego|mô hình|xếp hình|búp bê|gấu bông|máy in|vitamin|thực phẩm chức năng|viên uống|khẩu trang|băng keo|keo dán|pin đồng hồ|xe đạp|mũ bảo hiểm|phụ kiện xe|dầu nhớt|thức ăn cho mèo|thức ăn cho chó|cát vệ sinh|thiệp|quà tặng'],
];

const BIEN = '(?<![\\p{L}\\p{N}])';
const HET = '(?![\\p{L}\\p{N}])';
TU.push(['sach', '1980books|alphabooks|bizbooks|thái hà books|first news|nhã nam|nxb|nhà xuất bản']);
const DS = [];
const GOI_NHOM = [];
for (const [loai, tu] of TU) for (const w of tu.split('|')) DS.push([loai, new RegExp(BIEN + w + HET, 'iu'), w.length]);
for (const [loai, re] of DS) if (loai === 'an' || loai === 'tieu-dung') GOI_NHOM.push(re);
const coChuGoiNhom = (ten) => { const s = String(ten ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' '); return /(?<![\p{L}])(?:cá|trà|bánh|hạt|sữa|nước|đậu|thịt|tôm|kẹo|mì)(?![\p{L}])/iu.test(s) || GOI_NHOM.some(re => re.test(' ' + s + ' ')); };

// 15/12 S60: bột cám gạo, bột cà phê, nghệ... bán để đắp mặt là đồ làm đẹp, không phải đồ ăn.
const DAP_MAT = /(?<![\p{L}])(?:đắp mặt|trắng da|sạch mụn|mờ mụn|tẩy tế bào chết|tẩy da chết|mặt nạ|làm đẹp)(?![\p{L}])/iu;
// 15/12 S60 (TĐH, M6): kẹo Creatine, kẹo cai thuốc Nicorette là thực phẩm bổ sung, thuốc; không phải ăn vặt dù tên có 'kẹo'.
const NGOAI_AN = /(?<![\p{L}])(?:creatine|whey|bcaa|collagen|nicorette|cai thu\S*|nicotine|thực phẩm bổ sung|thực phẩm chức năng|thuốc|vitamin|omega|men vi sinh|tăng cơ|giảm cân)(?![\p{L}])/iu;
const SACH_GOI_Y = /(?:^[^-]{6,80} - \p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+){1,3}\s*$)|(?<![\p{L}])(?:tái bản|bìa cứng|bìa mềm|nxb|nhà xuất bản)(?![\p{L}])|(?<![\p{L}])tập [12](?![\p{N}])/u;
const SACH_DANH_MUC = /^(?:sách|book|books)$/i;
// 15/12 S60: sàn xếp nhầm dụng cụ vào nhóm book ('Dụng Cụ Mài Dao Kéo Lock&Lock'): tên mở đầu bằng dụng cụ thì không tin danh mục.
const DAU_DUNG_CU = /^\s*(?:bộ )?dụng cụ(?![\p{L}])/iu;
// 15/12 M1 (TĐH, M4 thấy 'Vỉ Nướng Điện Lock&Lock EJG222 - Hàng Chính Hãng' bị gắn sách): luật đoán theo dáng tên sách ('Tên - Tác Giả', tái bản, tập 1)
// chỉ dùng cho món Tiki hoặc món sàn xếp vào nhóm sách. Món ở sàn khác chỉ là sách khi tên có từ chỉ sách (sách, truyện, giáo trình...).
const SAN_SACH = /^(?:tiki|tiki\.vn)$/i, NHOM_SACH = /(?<![\p{L}])(?:sách|books?)(?![\p{L}])/iu;
const DANH_MUC = [
 [/thời trang|giày dép|fashion|quần áo/i, 'mac'],
 [/thực phẩm|đồ uống|food|beverage/i, 'an'],
 [/chăm sóc cá nhân|làm đẹp|health_and_beauty|beauty/i, 'da'],
 [/văn phòng phẩm/i, 'hoc'],
 [/gia dụng|nhà cửa|domestic|home|lifestyle/i, 'bep'],
];

function lamSach(ten) {
 return ' ' + String(ten ?? '').normalize('NFC')
  .replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, ' ')
  .replace(/[|/,+_]+/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, 90) + ' ';
}

/** Loại của món: mã ngắn trong LOAI. Danh từ đứng sớm nhất thắng; trùng chỗ thì cụm dài hơn thắng. */
export function loaiHang(ten, danhMuc = '', kind = '', san = '') {
 if ((kind === 'book' || SACH_DANH_MUC.test(String(danhMuc || '').trim())) && !DAU_DUNG_CU.test(String(ten ?? '').normalize('NFC'))) return 'sach';
 const s = lamSach(ten);
 let best = null, pos = Infinity, len = 0;
 for (const [loai, re, l] of DS) {
  const m = re.exec(s);
  if (!m) continue;
  if (m.index < pos || (m.index === pos && l > len)) { best = loai; pos = m.index; len = l; }
 }
 // 15/12 S60 (M6): 'Dụng Cụ Băm Nhỏ Thực Phẩm, Nghiền Thịt' là đồ bếp, không phải thịt.
 if (best === 'an' && DAU_DUNG_CU.test(String(ten ?? '').normalize('NFC'))) return 'bep';
 // 15/12 S60 (M6): 'Sống Xanh Như Những Lá Trà' (Tiki) là tên sách: món ăn Tiki mở đầu bằng tên món và có khối lượng, số lượng.
 if (best === 'an' && pos > 1 && SAN_SACH.test(String(san || '').trim()) && !/\d/.test(String(ten ?? '')) && String(ten ?? '').trim().split(/\s+/).length <= 8) return 'sach';
 if (best === 'an' && DAP_MAT.test(String(ten ?? '').normalize('NFC'))) return 'da';
 if (best === 'an' && NGOAI_AN.test(String(ten ?? '').normalize('NFKC'))) return 'khac';
 if (best) return best;
 // Tên sách không có danh từ món: 'Tên - Tác Giả', tái bản, bìa cứng, tập 1.
 if ((SAN_SACH.test(String(san || '').trim()) || NHOM_SACH.test(String(danhMuc || '').normalize('NFC'))) && SACH_GOI_Y.test(String(ten ?? '').normalize('NFC'))) return 'sach';
 const dm = String(danhMuc || '').normalize('NFC');
 for (const [re, loai] of DANH_MUC) if (re.test(dm)) return loai;
 return 'khac';
}

const NHAN = {
 tai: [['tai-nghe', /(?<![\p{L}])(?:tai nghe|earbuds?|headphones?|airpods)(?![\p{L}])/iu], ['loa', /(?<![\p{L}])loa(?![\p{L}])/iu], ['mic', /(?<![\p{L}])(?:có mic|micro|mic)(?![\p{L}])/iu]],
 sac: [['cap', /(?<![\p{L}])(?:cáp|dây sạc)(?![\p{L}])/iu], ['cu-sac', /(?<![\p{L}])(?:củ sạc|cốc sạc|bộ sạc|adapter)(?![\p{L}])/iu], ['pin-du-phong', /(?<![\p{L}])(?:sạc dự phòng|pin dự phòng)(?![\p{L}])/iu], ['typec', /type[\s-]?c|usb[\s-]?c(?![\p{L}])/iu], ['lightning', /lightning/iu]],
 tui: [['balo', /(?<![\p{L}])(?:balo|ba lô)(?![\p{L}])/iu], ['deo-cheo', /đeo chéo/iu], ['laptop', /laptop/iu], ['chong-nuoc', /chống nước/iu]],
 mac: [['nam', /(?<![\p{L}])(?<!việt |miền |phía |hướng )nam(?![\p{L}])/iu], ['nu', /(?<![\p{L}])nữ(?![\p{L}])/iu], ['giay-dep', /(?<![\p{L}])(?:giày|dép|sandal|sneaker|guốc)(?![\p{L}])/iu]],
 bep: [['noi-chao', /(?<![\p{L}])(?:nồi|chảo|xoong)(?![\p{L}])/iu], ['bep-tu', /bếp từ/iu], ['giu-nhiet', /giữ nhiệt/iu]],
 an: [['ca-phe', /(?<![\p{L}])(?:cà phê|cafe|coffee)(?![\p{L}])/iu], ['banh-keo', /(?<![\p{L}])(?:bánh|kẹo|snack|socola|chocolate)(?![\p{L}])/iu], ['phin', /(?<![\p{L}])phin(?![\p{L}])/iu], ['hat-rang', /hạt rang|rang xay/iu]],
 da: [['rua-mat', /rửa mặt/iu], ['sua-tam', /sữa tắm/iu], ['dau-goi', /dầu gội/iu], ['chong-nang', /chống nắng/iu]],
 sach: [['toeic', /toeic/iu], ['ielts', /ielts/iu], ['hsk', /(?<![\p{L}])hsk(?![\p{L}])/iu]],
};

/** Nhãn cho câu hỏi của loại; tối đa 3, chỉ khi tên hoặc thông số sàn ghi rõ. */
export function nhanHang(ten, loai, thongSo = '') {
 const s = String(ten ?? '').normalize('NFC') + ' ' + String(thongSo ?? '').normalize('NFC');
 const out = [];
 for (const [nhan, re] of NHAN[loai] || []) if (re.test(s)) out.push(nhan);
 if (loai === 'sac') {
  const m = /(\d{1,2})[.,]?(\d{3})\s*mah/iu.exec(s.replace(/\s+(?=\d{3}\s*mah)/iu, ''));
  const mah = m ? Number(m[1] + m[2]) : 0;
  if (mah >= 5000 && mah <= 50000) out.unshift(mah + 'mAh');
 }
 if (loai === 'mac' && out.includes('nam') && out.includes('nu')) out.splice(out.indexOf('nam'), 2, 'unisex');
 return out.slice(0, 3);
}

/** Gắn loai + nhan vào món (không đổi trường cũ). ghiDu: ghi cả 'khac' để kệ deals có loai ở đủ món (S60); gói chính sát trần nên vẫn bỏ. */
export function ganLoai(mon, {ghiDu = false} = {}) {
 if (!mon || typeof mon !== 'object') return mon;
 const ten = mon.title ?? mon.name ?? '';
 const loai = loaiHang(ten, mon.category, mon.kind, mon.platform ?? mon.domain);
 const nhan = nhanHang(ten, loai, mon.specs_text || '');
 /* M2 12/12: không ghi loai khac, không ghi nhan rỗng; thiếu trường = chưa rõ (bớt byte gói) */
 /* 15/12 M1 (TĐH đo v2): thiếu trường loai thì /mua tự xếp theo tên ('cá nhân' thành ăn vặt); tên có chữ gợi ăn/tiêu dùng mà máy xếp khác thì ghi rõ 'khac'. */
 if (ghiDu || loai !== 'khac' || coChuGoiNhom(ten)) mon.loai = loai; else delete mon.loai;
 if (nhan.length) mon.nhan = nhan; else delete mon.nhan;
 return mon;
}
