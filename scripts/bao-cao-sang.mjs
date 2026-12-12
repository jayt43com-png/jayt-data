// 11/12 M3 (TĐH, Chủ tịch duyệt "Giao M3"): BÁO CÁO SÁNG về web, thay phần Antigravity. Chỉ ĐỌC D1, ghi 1 khóa
// jayt_kv 'bao-cao-sang:moi-nhat' (Worker không đọc), gửi Telegram CHỈ chat của Chủ tịch (TELEGRAM_CHAT_ID).
// Xếp theo Điều 0 (khách sinh viên + văn phòng ĐN). Toàn tiếng Việt, không mã máy. Thiếu nguồn ghi "chưa có số". Tối đa 15 dòng.
// 11/12 TĐH soát lượt 1: hụt ghi bằng lời + số; tuổi deal/mã theo nguồn thật từng sàn; nhu cầu đọc thẳng cổng M1;
// workflow đỏ: số workflow + 3 cái đỏ nhiều nhất kèm chủ (config/chu-workflow.json); kênh từ khóa click-kenh:<ngày>.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const VN = 7 * 3600e3;
const ngayVN = t => new Date(t + VN).toISOString().slice(0, 10);
const SAN = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
const tenSan = s => SAN.find(x => x.toLowerCase() === String(s || '').toLowerCase().replace(/\.(vn|com)$/, '').replace(/^www\./, '').replace(/shop$/, '')) || (s ? String(s) : 'khác');
const CHUA = 'chưa có số';
export const NHOM = {'phu-kien-dien-thoai': 'phụ kiện điện thoại', sach: 'sách', 'phong-tro-gia-dung-nho': 'phòng trọ, gia dụng nhỏ', 'cong-nghe-phu': 'công nghệ',
  'thoi-trang-giay-tui': 'thời trang, giày túi', 'an-vat-do-uong': 'ăn vặt, đồ uống', 'hoc-tap-van-phong': 'học tập và văn phòng phẩm', 'cham-soc-da-ca-nhan': 'chăm sóc da, cá nhân'};
const KHOI = {deals: 'kệ deal', 'deal-grid': 'lưới deal', hero: 'ô lớn', shop: 'cửa hàng', voucher: 'mã', vouchers: 'mã', 'tui-tien': 'túi tiền', danang: 'Đà Nẵng', rap: 'rạp', 'ca-phe': 'cà phê', books: 'sách', tu: 'tủ', pdp: 'trang món', paste: 'ô dán link', search: 'tìm kiếm', combo: 'combo'};
const KENH = {telegram: 'Telegram', zalo: 'Zalo', facebook: 'Facebook', home: 'trang chủ', shop: 'mua sắm', voucher: 'mã', books: 'sách', explore: 'khám phá', saved: 'đã lưu', life: 'Đà Nẵng', product: 'trang món', deal: 'trang deal', member: 'thành viên', partners: 'đối tác', page: 'trang khác', unknown: 'không rõ'};
const tuoi = (iso, now) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return '?'; const p = Math.max(0, Math.round((now - t) / 60000)); return p < 120 ? p + ' phút' : Math.round(p / 60) + ' giờ'; };
const theoSan = o => SAN.map(s => `${s} ${o?.[s] ?? '?'}`).join(' · ');
const xep = o => Object.entries(o).sort((a, b) => b[1] - a[1]);

export function hut(so) {
  const d = SAN.filter(s => Number(so?.dealSau30?.[s] ?? 0) < 100).map(s => `${s} ${so?.dealSau30?.[s] ?? 0}`);
  const m = SAN.filter(s => Number(so?.ma?.[s] ?? 0) < 10).map(s => `${s} ${so?.ma?.[s] ?? 0}`);
  return [d.length && `món giảm ≥ 30% ${d.join(', ')} (cần 100)`, m.length && `mã ${m.join(', ')} (cần 10)`].filter(Boolean).join('; ');
}

// 12/12 M3 (TĐH duyệt): máy ghé do Worker đếm vào jayt_kv khach:<ngày VN>. Đếm máy/trình duyệt, không phải người, nên luôn ghi "máy" và "ước lượng".
const ngayThang = d => d.slice(8) + '/' + d.slice(5, 7);
export function dongKhach(k, tu) {
  if (!k || typeof k !== 'object') return `   Máy ghé hôm qua: ${CHUA}${tu ? ' (bộ đếm không ghi, đếm từ ' + ngayThang(tu) + ')' : ' (bộ đếm chưa chạy)'}`;
  const n = x => Number(k[x]) || 0, ghe = n('moi') + n('quay-lai') + n('lau');
  const it = co => k[co] ? 'ít nhất ' : '', thieu = [k.tran_ghe && 'máy ghé', k.tran_mua && 'bấm mua'].filter(Boolean);
  return `   Máy ghé hôm qua (ước lượng): ${it('tran_ghe')}${ghe} — mới ${n('moi')} · quay lại trong 7 ngày ${n('quay-lai')} · lâu mới ghé ${n('lau')}; máy có bấm mua ${it('tran_mua')}${n('mua')}`
    + (thieu.length ? ` (THIẾU SỐ: chạm trần đếm ${thieu.join(', ')})` : '') + (tu ? `; đếm và lọc robot từ ${ngayThang(tu)}, không so với trước ngày đó` : '');
}
export function dongMonTheoKhoi(bam, ten = {}) {
  const top = {};
  for (const x of bam || []) {
    const b = String(x.kind || '').startsWith('snap:') ? x.kind.slice(5) : '', kh = KHOI[b], n = Number(x.clicks) || 0;
    if (kh && x.item_id && n > (top[kh]?.n || 0)) top[kh] = {n, id: x.item_id};
  }
  const l = Object.entries(top).sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([kh, t]) => { const m = String(ten[t.id] || 'món đã rời kệ').trim(); return `${kh}: ${m.length > 45 ? m.slice(0, 44).trim() + '…' : m} (${t.n})`; });
  return '   Món được bấm nhiều nhất theo khối: ' + (l.length ? l.join(' · ') : CHUA);
}

// v: {now, khachThay, bam, kenh: {kênh: lượt}|null, nhom: payload nhu-cau-nhom, tuoiDeal/tuoiMa: {Sàn: iso}|null, doDo: [{path,name}]|null, chu: {file: [nhãn, chủ]}}
export function lapBaoCao(v) {
  const {now} = v, homQua = ngayVN(now - 86400e3), chu = v.chu || {};
  const L = [`JayT báo cáo sáng ${ngayVN(now).split('-').reverse().join('/')} (khách sinh viên + văn phòng Đà Nẵng)`];
  const k = v.khachThay;
  if (k?.so) {
    const h = hut(k.so);
    L.push(`1. Khách thấy jayt43.com: ${k.verdict === 'PASS' && !h ? 'ĐẠT' : 'CHƯA ĐẠT'} (đo cách đây ${tuoi(k.at, now)})`);
    if (h) L.push(`   Hụt: ${h}`);
    L.push(`   Deal: ${theoSan(k.so.deal)}`);
    L.push(`   Giảm ≥ 30%: ${theoSan(k.so.dealSau30)}`);
    L.push(`   Mã: ${theoSan(k.so.ma)} · Quán Đà Nẵng ${k.so.quan ?? '?'}`);
  } else L.push(`1. Khách thấy jayt43.com: ${CHUA} (máy đo khách thấy không có kết quả)`);
  if (Array.isArray(v.bam)) {
    const tong = v.bam.reduce((a, x) => a + (Number(x.clicks) || 0), 0), s = {}, khoi = {};
    for (const x of v.bam) { const n = Number(x.clicks) || 0, sn = tenSan(x.platform), b = String(x.kind || '').startsWith('snap:') ? x.kind.slice(5) : ''; s[sn] = (s[sn] || 0) + n; const kb = KHOI[b] || 'không gắn khối'; khoi[kb] = (khoi[kb] || 0) + n; }
    L.push(`2. Lượt bấm mua hôm qua ${homQua.slice(8)}/${homQua.slice(5, 7)}: ${tong}${tong ? ' — ' + xep(s).map(([a, b]) => a + ' ' + b).join(' · ') : ' (bộ đếm chưa ghi, xem Issue nhu-cau)'}`);
    const kn = v.kenh && Object.keys(v.kenh).length ? xep(v.kenh).slice(0, 5).map(([a, b]) => (KENH[a] || a) + ' ' + b).join(' · ') : CHUA;
    L.push(`   Theo kênh: ${kn}; theo khối: ${tong ? xep(khoi).slice(0, 4).map(([a, b]) => a + ' ' + b).join(' · ') : CHUA}`);
  } else L.push(`2. Lượt bấm mua hôm qua: ${CHUA} (không đọc được bảng lượt bấm)`);
  L.push(dongKhach(v.khach, v.khachTu), dongMonTheoKhoi(v.bam, v.tenMon));
  const g = v.nhom?.gate;
  if (g && typeof g === 'object' && Number.isFinite(v.nhom.mainPass)) {
    const thieu = Object.entries(g).filter(([, x]) => !x?.phu && !x?.dat).map(([n]) => NHOM[n] || n);
    L.push(`3. Nhu cầu nhóm hàng chính: ${v.nhom.mainPass}/8 đạt${thieu.length ? '; chưa đạt: ' + thieu.join('; ') : ''}`);
  } else L.push(`3. Nhu cầu nhóm hàng chính: ${CHUA} (thiếu kết quả cổng nhu cầu của M1)`);
  if (v.doDo == null) L.push(`4. Sức khỏe mây: workflow đỏ 24 giờ ${CHUA}`);
  else if (!v.doDo.length) L.push('4. Sức khỏe mây: không workflow nào đỏ trong 24 giờ');
  else {
    const dem = {};
    for (const x of v.doDo) { const f = String(x.path || '').split('/').pop() || x.name; dem[f] = (dem[f] || 0) + 1; }
    const top = xep(dem).slice(0, 3).map(([f, n]) => `${chu[f]?.[0] || String(f).replace(/\.yml$/, '')} ${n} lượt (${chu[f]?.[1] || 'chưa có chủ'})`);
    L.push(`4. Sức khỏe mây: ${Object.keys(dem).length} workflow đỏ trong 24 giờ (${v.doDo.length} lượt); nhiều nhất: ${top.join(', ')}`);
  }
  L.push(`   Tuổi deal theo nguồn: ${v.tuoiDeal ? SAN.map(s => `${s} ${tuoi(v.tuoiDeal[s], now)}`).join(' · ') : CHUA}`);
  L.push(`   Tuổi mã theo nguồn: ${v.tuoiMa ? SAN.map(s => `${s} ${tuoi(v.tuoiMa[s], now)}`).join(' · ') : CHUA}`);
  return L.slice(0, 15).join('\n');
}

const sanCuaKhoa = key => SAN.find(s => key.endsWith(':' + s.toLowerCase()));

async function main() {
  const now = Date.now(), homQua = ngayVN(now - 86400e3);
  const {d1Client} = await import('./price-feed-job.mjs');
  const q = d1Client(process.env);
  const thu = async f => { try { return await f(); } catch (e) { console.error('nguon-hong', e.message); return null; } };
  const docJson = async p => JSON.parse((await readFile(p, 'utf8')).replace(/^﻿/, ''));
  const khachThay = await thu(() => docJson(process.env.KHACH_THAY_JSON || 'state/cloud-deploy/khach-thay.json'));
  const chu = (await thu(() => docJson(new URL('../config/chu-workflow.json', import.meta.url)))) || {};
  const bam = await thu(async () => (await q('SELECT kind, item_id, platform, clicks FROM click_daily WHERE day = ?', [homQua])).results || []);
  const kenh = await thu(async () => JSON.parse((await q('SELECT payload FROM jayt_kv WHERE key = ?', ['click-kenh:' + homQua])).results?.[0]?.payload || 'null'));
  const khach = await thu(async () => JSON.parse((await q('SELECT payload FROM jayt_kv WHERE key = ?', ['khach:' + homQua])).results?.[0]?.payload || 'null'));
  const khachTu = await thu(async () => (await q("SELECT min(key) AS k FROM jayt_kv WHERE key >= 'khach:2' AND key < 'khach:3'")).results?.[0]?.k?.slice(6) || null);
  // Tên món lấy từ API kệ đang công khai (đọc qua cache, không quét D1).
  const tenMon = bam?.length ? await thu(async () => {
    const r = await fetch('https://jayt43.com/studio-api/studio/commerce/shelf/deals', {headers: {accept: 'application/json', 'user-agent': 'jayt-bao-cao-sang/1'}, signal: AbortSignal.timeout(20000)});
    if (!r.ok) throw Error('ke deal ' + r.status);
    const o = {}, di = x => { if (!x || typeof x !== 'object') return; const m = /^\/go\/(snapshot-[0-9a-f]{24})/.exec(x.goPath || ''), t = x.name || x.title; if (m && typeof t === 'string') o[m[1]] = t; for (const y of Object.values(x)) di(y); };
    di(await r.json()); return o;
  }) : null;
  const nhom = await thu(async () => JSON.parse((await q("SELECT payload FROM jayt_kv WHERE key = 'nhu-cau-nhom:moi-nhat'")).results?.[0]?.payload || 'null'));
  // Tuổi theo nguồn thật: món mới nhất của từng sàn (deal: sourceUpdatedAt; mã: source.checkedAt), không phải giờ ghi khóa.
  const tuoiNguon = async (p, duong) => {
    const r = (await q(`SELECT kv.key AS key, max(json_extract(j.value, '${duong}')) AS t FROM jayt_kv kv, json_each(kv.payload, '$.items') j WHERE kv.key >= ? AND kv.key < ? GROUP BY kv.key`, [p + ':', p + ';'])).results || [];
    const o = {}; for (const x of r) { const s = sanCuaKhoa(x.key); if (s && x.t) o[s] = x.t; } return Object.keys(o).length ? o : null;
  };
  const tuoiDeal = await thu(() => tuoiNguon('deals', '$.sourceUpdatedAt'));
  // Mã: khóa ma:* bị ma-kv-refresh ghi đè checkedAt = giờ làm mới, nên đọc giờ kiểm thật trong kệ vouchers-* của snapshot D1.
  const tuoiMa = await thu(async () => {
    const r = (await q("SELECT json_extract(s.value, '$.id') AS id, max(json_extract(i.value, '$.source.checkedAt')) AS t FROM site_snapshot_current c, json_each(c.payload, '$.snapshot.shelves') s, json_each(s.value, '$.items') i WHERE c.id = 1 AND json_extract(s.value, '$.id') LIKE 'vouchers-%' GROUP BY 1")).results || [];
    const o = {}; for (const x of r) { const s = sanCuaKhoa(':' + String(x.id).replace(/^vouchers-/, '').replace(/shop$/, '')); if (s && x.t) o[s] = x.t; } return Object.keys(o).length ? o : null;
  });
  const doDo = await thu(async () => {
    if (!process.env.GH_TOKEN || !process.env.GITHUB_REPOSITORY) return null;
    const tu = new Date(now - 86400e3).toISOString();
    const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/runs?status=failure&per_page=100&created=>=${tu}`, {headers: {authorization: 'Bearer ' + process.env.GH_TOKEN, accept: 'application/vnd.github+json'}});
    if (!r.ok) throw Error('github ' + r.status);
    return ((await r.json()).workflow_runs || []).map(x => ({path: x.path, name: x.name}));
  });
  const text = lapBaoCao({now, khachThay, bam, khach, khachTu, tenMon: tenMon || {}, kenh, nhom, tuoiDeal, tuoiMa, doDo, chu});
  if (/hoa hồng/i.test(text)) throw Error('chữ cấm trong báo cáo');
  const at = new Date(now).toISOString();
  const rec = {schema: 'jayt-bao-cao-sang-v1', generatedAt: at, text, gui: null};
  const tk = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (process.argv.includes('--gui') && tk && chat) {
    const r = await fetch(`https://api.telegram.org/bot${tk}/sendMessage`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({chat_id: chat, text, disable_web_page_preview: true})});
    const j = await r.json().catch(() => ({}));
    rec.gui = j.ok ? {ok: true, message_id: j.result?.message_id} : {ok: false, loi: String(j.description || r.status).slice(0, 120)};
  } else rec.gui = {ok: false, loi: tk && chat ? 'không bật --gui' : 'thiếu secret Telegram'};
  if (process.argv.includes('--write-d1')) await q("INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES ('bao-cao-sang:moi-nhat', ?, ?, 'jayt-data/bao-cao-sang', strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at", [JSON.stringify(rec), at]);
  await mkdir('state/cloud-deploy', {recursive: true});
  await writeFile('state/cloud-deploy/bao-cao-sang.json', JSON.stringify(rec, null, 1));
  console.log(text);
  console.log('BAO_CAO_SANG', JSON.stringify({dong: text.split('\n').length, gui: rec.gui}));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error('BAO_CAO_SANG_HONG', e.message); process.exit(1); });
