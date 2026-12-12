// 12/12 M1 (TĐH): tên món nguồn gửi bị rơi dấu thanh ("Thơt tre tư nhiên" -> "Thớt tre tự nhiên"). Chỉ sửa khi chắc chắn:
// 1) Tên phải có bằng chứng rơi dấu: một âm tiết không thể có trong tiếng Việt (có ă â ê ô ơ ư, kết thúc p t c ch mà không có dấu thanh).
// 2) Từ thay lấy từ bảng học trên tên món thật (config/dau-tieng-viet.json, scripts/hoc-dau-tieng-viet.mjs): một cách viết chiếm gần hết mới nhận.
// Không khớp bảng thì giữ nguyên. Chỉ thêm dấu thanh, không đổi chữ cái, không đụng chữ đã có dấu.
import bang from '../config/dau-tieng-viet.json' with {type: 'json'};

const THANH = /[\u0300\u0301\u0303\u0309\u0323]/g;
export const boThanh = w => w.normalize('NFD').replace(THANH, '').normalize('NFC');
export const matDau = w => /[ăâêôơư]/.test(w) && /(?:p|t|c|ch)$/.test(w) && boThanh(w) === w;

export function suaDau(ten, {don = bang.don, doi = bang.doi} = {}) {
 if (typeof ten !== 'string' || !ten) return ten;
 const goc = ten.normalize('NFC'), tu = [...goc.matchAll(/\p{L}+/gu)].map(m => ({i: m.index, w: m[0], t: m[0].toLocaleLowerCase('vi'), khoa: null, moi: null}));
 if (!tu.some(x => matDau(x.t))) return ten;
 for (const x of tu) x.khoa = boThanh(x.t);
 const dat = (x, w) => { if (x.t !== x.khoa || w === x.t) return; if (x.moi && x.moi !== w) x.lech = true; x.moi = w; };
 for (let k = 0; k + 1 < tu.length; k++) {
  const a = tu[k], b = tu[k + 1], cap = /^\s+$/.test(goc.slice(a.i + a.w.length, b.i)) ? doi[a.khoa + ' ' + b.khoa] : null;
  if (!cap) continue;
  const [x, y] = cap.split(' ');
  if ((a.t === a.khoa || a.t === x) && (b.t === b.khoa || b.t === y)) { dat(a, x); dat(b, y); }
 }
 for (const x of tu) if (!x.moi && matDau(x.t) && don[x.t]) x.moi = don[x.t];
 let ra = goc;
 for (const x of tu.reverse()) if (x.moi && !x.lech) ra = ra.slice(0, x.i) + [...x.moi].map((c, j) => x.w[j] !== x.t[j] ? c.toLocaleUpperCase('vi') : c).join('') + ra.slice(x.i + x.w.length);
 return ra;
}