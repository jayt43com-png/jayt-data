// 15/12 M1 (TĐH S66, Chủ tịch hỏi vì sao ít đồ ăn vặt và đồ tiêu dùng): hai nhóm này có suất riêng, không chịu trần chung của sàn (luật 22: chỉ thêm).
// Nhóm lấy theo loaiHang nên cùng một cách xếp loại với nút lọc trên web. Mọi cổng giá gốc, độ mới, ảnh, link mua giữ nguyên ở nơi gọi.
import {loaiHang} from './loai-hang.mjs';
export const NHOM_RIENG = Object.freeze(['an', 'tieu-dung']), GIA_NHOM = 300000, SUAT_NHOM = 100;
const KHONG_HOP = /thực phẩm chức năng|viên uống|giảm cân|thải độc|giải độc|chữa bệnh|điều trị|hỗ trợ điều trị|dạ dày|rượu|thức ăn cho (?:chó|mèo)|(?:cho|dành cho) (?:chó|mèo|thú cưng)/iu;
export function nhomRieng(d) {
 const ten = String(d?.name ?? d?.title ?? '').normalize('NFC'), gia = Number(d?.priceVnd);
 if (!(gia > 0 && gia <= GIA_NHOM) || KHONG_HOP.test(ten)) return null;
 const l = loaiHang(ten, d.category, d.kind, d.platform ?? d.domain);
 return NHOM_RIENG.includes(l) ? l : null;
}
