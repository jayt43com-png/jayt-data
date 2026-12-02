import tipBankV2 from '../data/copy/tip-bank-v2.json' with {type: 'json'};
// Reviewed templates only. Values are derived from the current, gated sources.
export const LEAD_BANK = Object.freeze({
 rain: ['Đà Nẵng có mưa: cân nhắc {block} cho ngày mưa.', 'Ngày mưa ở Đà Nẵng, ghé {block}.', 'Cân ngân sách ngày mưa cùng {block} tại Đà Nẵng.', 'Đà Nẵng có mưa, xem {block} trước khi chọn.', 'Chọn cho ngày mưa Đà Nẵng từ {block}.'],
 hot: ['Đà Nẵng nắng nóng: cân nhắc {block} để tránh nóng.', 'Ngày nóng ở Đà Nẵng, ghé {block}.', 'Cân ngân sách ngày nóng cùng {block} tại Đà Nẵng.', 'Đà Nẵng nắng nóng, xem {block} trước khi chọn.', 'Chọn cho ngày nóng Đà Nẵng từ {block}.'],
 payday: ['Theo lịch ngày lương, xem món đã lưu trong {block} vừa ngân sách.', 'Dịp ngày lương theo lịch, cân món đã lưu trong {block}.', 'Cân ngân sách ngày lương theo lịch với món đã lưu trong {block}.', 'Ghé {block} xem món đã lưu dịp ngày lương theo lịch.', 'Theo lịch ngày lương, cân nhắc món đã lưu từ {block}.'],
 friday: ['Kèo Thứ Sáu, cùng cân ngân sách với {block}.', 'Thứ Sáu, ghé {block} chọn kèo vừa túi tiền.', 'Cân tiền cho kèo Thứ Sáu cùng {block}.', 'Chọn kèo Thứ Sáu từ {block}.', 'Thứ Sáu, dành chút thời gian xem {block}.'],
 neutral: ['Ghé {block} để chọn vừa ngân sách.', 'Cân nhắc lựa chọn từ {block}.', 'Dành chút thời gian xem {block}.', 'Chọn đáng tiền cùng {block}.', 'Xem {block} trước khi chọn.'],
 morning: ['Buổi sáng, chọn {block} vừa túi tiền.', 'Mở ngày mới với {block}.', 'Sáng nay, ghé {block} trước khi chọn.', 'Cân ngân sách buổi sáng cùng {block}.', 'Bắt đầu ngày với {block} đáng cân nhắc.'],
 noon: ['Nghỉ trưa, ghé {block}.', 'Buổi trưa, chọn nhanh từ {block}.', 'Tranh thủ giờ trưa xem {block}.', 'Giữa ngày, cân tiền cùng {block}.', 'Một chút giờ trưa dành cho {block}.'],
 afternoon: ['Chiều nay, ghé {block}.', 'Buổi chiều, cân nhắc {block}.', 'Dành chút giờ chiều xem {block}.', 'Chọn vừa túi tiền chiều nay cùng {block}.', 'Trước khi hết buổi chiều, xem {block}.'],
 evening: ['Tối nay, ghé {block}.', 'Buổi tối, thong thả chọn {block}.', 'Cuối ngày, cân tiền cùng {block}.', 'Dành chút buổi tối xem {block}.', 'Chọn cho buổi tối từ {block}.'],
 lateNight: ['Giờ khuya, thong thả xem {block}.', 'Đêm muộn, cân nhắc {block}.', 'Khuya rồi, chọn vừa ngân sách cùng {block}.', 'Một chút giờ đêm dành cho {block}.', 'Trước khi nghỉ, ghé {block}.'],
 weekday: ['Ngày trong tuần, chọn {block} vừa ngân sách.', 'Cân tiền cho ngày thường cùng {block}.', 'Ghé {block} cho lựa chọn hôm nay.', 'Ngày thường, dành chút thời gian xem {block}.', 'Chọn đáng tiền hôm nay từ {block}.'],
 weekend: ['Cuối tuần, ghé {block}.', 'Chọn cho cuối tuần từ {block}.', 'Thong thả cuối tuần cùng {block}.', 'Cân ngân sách cuối tuần với {block}.', 'Dành chút cuối tuần xem {block}.'],
 '11.11': ['Ghé {block} trong lịch sale {event} đã kiểm.', 'Lịch {event} đang diễn ra: xem {block}.', 'Chọn từ {block} trong dịp {event}.', 'Cân tiền dịp {event} cùng {block}.', 'Theo lịch sale {event}, ghé {block}.'],
 '12.12': ['Ghé {block} trong lịch sale {event} đã kiểm.', 'Lịch {event} đang diễn ra: xem {block}.', 'Chọn từ {block} trong dịp {event}.', 'Cân tiền dịp {event} cùng {block}.', 'Theo lịch sale {event}, ghé {block}.'],
 tet: ['Ghé {block} trong lịch {event} đã kiểm.', 'Dịp {event}, cân nhắc {block}.', 'Chọn cho {event} từ {block}.', 'Cân ngân sách dịp {event} cùng {block}.', 'Theo lịch {event}, xem {block}.']
});
export const TIP_BANK = Object.freeze({
 basket: ['Giỏ {basket} tại {platform}: mã {code} bớt {saving}, còn {remaining}, chưa gồm phí vận chuyển.', 'Tại {platform}, giỏ {basket} dùng {code} còn {remaining}, bớt {saving}, chưa gồm phí vận chuyển.', 'Với giỏ {basket} tại {platform}, mã {code} giảm {saving}: còn {remaining}, chưa gồm phí vận chuyển.', 'Mã {code} tại {platform}: giỏ {basket} còn {remaining} sau giảm {saving}, chưa gồm phí vận chuyển.', 'Giỏ {basket} tại {platform}: dùng {code}, bớt {saving}, còn {remaining}, chưa gồm phí vận chuyển.'],
 stack: ['{title}, {platform}: {basket}−{saving}={remaining}, dùng {code}+{payment}, chưa gồm phí vận chuyển. Xem điều kiện.', '{title}, {platform}: dùng {code}+{payment}, {basket}−{saving}={remaining}, chưa gồm phí vận chuyển. Xem điều kiện.', '{title}, {platform}: {code}+{payment}, {basket}−{saving}={remaining}, chưa gồm phí vận chuyển. Xem điều kiện.', '{title}, {platform}: {basket}−{saving}={remaining} với {code}+{payment}, chưa gồm phí vận chuyển. Xem điều kiện.', '{title}, {platform}: với {code}+{payment}, {basket}−{saving}={remaining}, chưa gồm phí vận chuyển. Xem điều kiện.'],
 deal: ['{title}: bớt {percent}% so với giá sàn đang treo, còn {price}.', '{title} còn {price}, bớt {percent}% so với giá sàn đang treo.', 'Bớt {percent}% so với giá sàn đang treo: {title} còn {price}.', 'Còn {price}: {title} bớt {percent}% so với giá sàn đang treo.', 'Giá sàn đang treo giảm {percent}%: {title} còn {price}.'],
 freeship: ['Mã {code} tại {platform} hỗ trợ phí vận chuyển tối đa {cap}, đơn từ {minimum}. Xem điều kiện.', 'Đơn từ {minimum} tại {platform}: mã {code} hỗ trợ phí vận chuyển tối đa {cap}. Xem điều kiện.', 'Cân phí vận chuyển tại {platform}: mã {code} hỗ trợ tối đa {cap} cho đơn từ {minimum}. Xem điều kiện.', 'Với đơn từ {minimum}, mã {code} tại {platform} hỗ trợ tối đa {cap} phí vận chuyển. Xem điều kiện.', 'Tại {platform}, xem mã {code}: hỗ trợ phí vận chuyển tối đa {cap}, đơn từ {minimum}. Xem điều kiện.'],
 sale: ['Lịch {event} tại {platform} đang diễn ra, đã kiểm nguồn sàn.', '{platform} đang trong lịch {event} đã kiểm.', 'Ghé {platform} theo lịch {event} đang diễn ra.', 'Dịp {event} tại {platform}: xem điều kiện từ nguồn đã kiểm.', 'Theo lịch đã kiểm, {event} tại {platform} đang diễn ra.']
});
const BASKET_BANK = Object.freeze({
 basketFiller: ['Ghép {title} giá {extra}: sau mã còn {total}, bớt {saving}. {scope}'],
 groupBuy2x: ['Bạn ở Đà Nẵng ơi, ghép đơn {title} với mình hỉ? Hai món cùng loại sau mã còn {total}, chia phần {first} và {second}, mã {code} giảm {saving}. {scope} Chưa gồm phí vận chuyển. Món: {productUrl} Xem điều kiện mã: {couponUrl}']
});
const HERO_BANK = Object.freeze({morning: ['Đáng tiền sáng nay'], neutral: ['Mỗi ngày chọn đáng tiền.']});
const SWIPE_BANK = Object.freeze({
 title: ['{title}'], price: ['Giá {price}, chưa gồm phí vận chuyển.'],
 venuePrice: ['Giá nguồn {price}. Xem điều kiện.'], source: ['Nguồn: {label}.']
});
const EVIDENCE_BANK = Object.freeze({
 original: ['Giá {price}, so với giá niêm yết {original}.'],
 min30: ['Giá thấp nhất đã ghi nhận trong 30 ngày: {minimum}.'],
 cross_platform: ['Giá đã kiểm cùng mẫu: {prices}.'],
 drop_week: ['Giảm {saving} so với giá đã kiểm tuần trước.'],
 declared: ['Giảm {pct}% theo sàn']
});
const COMMUNITY_BANK = Object.freeze({
 hot: ['Cộng đồng nhắc {mentions} lần từ {hosts} nguồn trong 24 giờ qua.'],
 flash_active: ['Bảng flash đối chiếu {hosts} nguồn, đợt {slot} đang mở.'],
 flash_upcoming: ['Bảng flash đối chiếu {hosts} nguồn, giá áp dụng đợt {slot}.']
});
export const templateBank = key => BASKET_BANK[key] || (key.startsWith('community:') ? COMMUNITY_BANK[key.slice(10)] : key.startsWith('hero:') ? HERO_BANK[key.slice(5)] : key.startsWith('tip-v2:') ? tipBankV2[key.slice(7)]?.template : key.startsWith('evidence:') ? EVIDENCE_BANK[key.slice(9)] : key.startsWith('swipe:') ? SWIPE_BANK[key.slice(6)] : key.startsWith('lead:') ? LEAD_BANK[key.slice(5)] : TIP_BANK[key]);
export function renderCopy(template, variant, values) {
 const pattern = templateBank(template)?.[variant];
 if (!pattern || !values || typeof values !== 'object') return null;
 const keys = [...pattern.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
 if (keys.some(key => typeof values[key] !== 'string' || !values[key]) || Object.keys(values).some(key => !keys.includes(key))) return null;
 return pattern.replace(/\{(\w+)\}/g, (_, key) => values[key]);
}
export const COPY_BANK_STATS = Object.freeze({leadSituations: Object.keys(LEAD_BANK).length,
 leadTemplates: Object.values(LEAD_BANK).reduce((n, bank) => n + bank.length, 0),
 tipSituations: Object.keys(TIP_BANK).length, tipTemplates: Object.values(TIP_BANK).reduce((n, bank) => n + bank.length, 0)});
export const CABINET_STATES = Object.freeze({expiredDeal: 'Hết deal · món tương tự'});
export const SHELF_STATES = Object.freeze({browse: 'Xem lựa chọn ở kệ khác.'});
