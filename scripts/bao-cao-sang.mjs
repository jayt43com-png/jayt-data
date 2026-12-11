// 11/12 M3 (TĐH, Chủ tịch duyệt "Giao M3"): BÁO CÁO SÁNG về web, thay phần Antigravity. Chỉ ĐỌC D1, ghi 1 khóa
// jayt_kv 'bao-cao-sang:moi-nhat' (Worker không đọc), gửi Telegram CHỈ chat của Chủ tịch (TELEGRAM_CHAT_ID).
// Xếp theo Điều 0 (khách sinh viên + văn phòng ĐN). Thiếu nguồn ghi "chưa có số". Tối đa 15 dòng.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const VN = 7 * 3600e3;
const ngayVN = t => new Date(t + VN).toISOString().slice(0, 10);
const SAN = ['Shopee', 'Lazada', 'TikTok', 'Tiki', 'CellphoneS'];
const tenSan = s => SAN.find(x => x.toLowerCase() === String(s || '').toLowerCase().replace(/\.(vn|com)$/, '').replace(/^www\./, '').replace(/shop$/, '')) || (s ? String(s) : 'khác');
const CHUA = 'chưa có số';
const tuoi = (iso, now) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return '?'; const p = Math.round((now - t) / 60000); return p < 120 ? p + ' phút' : Math.round(p / 60) + ' giờ'; };
const theoSan = (o, f = v => v) => SAN.map(s => `${s} ${o?.[s] ?? '?'}`).join(' · ');

// v: {now, khachThay, bam: rows click_daily hôm qua, nhom: payload nhu-cau-nhom, kvTuoi: [{key, generated_at}], doDo: [{name, url}] | null}
export function lapBaoCao(v) {
  const {now} = v, homQua = ngayVN(now - 86400e3);
  const L = [`JayT báo cáo sáng ${ngayVN(now).split('-').reverse().join('/')} (khách SV + văn phòng ĐN)`];
  const k = v.khachThay;
  if (k?.so) {
    const tuoiDo = tuoi(k.at, now);
    L.push(`1. Khách thấy jayt43.com: ${k.verdict === 'PASS' ? 'ĐẠT' : 'CHƯA ĐẠT'}${k.failed?.length ? ' (hụt: ' + k.failed.join(', ') + ')' : ''}, đo cách đây ${tuoiDo}`);
    L.push(`   Deal: ${theoSan(k.so.deal)}`);
    L.push(`   Giảm ≥30%: ${theoSan(k.so.dealSau30)}`);
    L.push(`   Mã: ${theoSan(k.so.ma)} · Quán ĐN ${k.so.quan ?? '?'}`);
  } else L.push(`1. Khách thấy jayt43.com: ${CHUA} (máy đo khach-thay không có kết quả)`);
  if (Array.isArray(v.bam)) {
    const tong = v.bam.reduce((a, x) => a + (Number(x.clicks) || 0), 0);
    const s = {}, kenh = {};
    for (const x of v.bam) { const n = Number(x.clicks) || 0; s[tenSan(x.platform)] = (s[tenSan(x.platform)] || 0) + n; const kh = String(x.kind || '').startsWith('snap:') ? x.kind.slice(5) : 'không gắn khối'; kenh[kh] = (kenh[kh] || 0) + n; }
    L.push(`2. Lượt bấm mua hôm qua ${homQua.slice(8)}/${homQua.slice(5, 7)}: ${tong}${tong ? ' — ' + Object.entries(s).sort((a, b) => b[1] - a[1]).map(([a, b]) => a + ' ' + b).join(' · ') : ' (bộ đếm chưa ghi, xem Issue nhu-cau)'}`);
    L.push(`   Theo khối trên trang: ${tong ? Object.entries(kenh).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a, b]) => a + ' ' + b).join(' · ') : CHUA}; theo kênh (from): ${CHUA} (click_daily chưa có cột kênh)`);
  } else L.push(`2. Lượt bấm mua hôm qua: ${CHUA} (không đọc được click_daily)`);
  const g = v.nhom?.gate;
  if (g && typeof g === 'object') {
    const ds = Object.entries(g), dat = ds.filter(([, x]) => x?.dat);
    L.push(`3. Nhu cầu theo nhóm hàng: ${dat.length}/${ds.length} nhóm đạt${ds.length - dat.length ? '; chưa đạt: ' + ds.filter(([, x]) => !x?.dat).map(([n]) => n).join(', ') : ''}`);
  } else L.push(`3. Nhu cầu theo nhóm hàng: ${CHUA} (thiếu khóa nhu-cau-nhom:moi-nhat)`);
  const kv = v.kvTuoi || [];
  const t = p => SAN.map(s => { const r = kv.find(x => x.key === p + ':' + s.toLowerCase()); return `${s} ${r ? tuoi(r.generated_at, now) : '?'}`; }).join(' · ');
  L.push(`4. Sức khỏe mây: ${v.doDo == null ? 'workflow đỏ 24 giờ: ' + CHUA : v.doDo.length ? (w => w.length + ' workflow đỏ trong 24 giờ (' + v.doDo.length + ' lượt): ' + w.slice(0, 6).join(', ') + (w.length > 6 ? '…' : ''))([...new Set(v.doDo.map(x => x.name))]) : 'không workflow nào đỏ trong 24 giờ'}`);
  L.push(`   Tuổi deal: ${kv.length ? t('deals') : CHUA}`);
  L.push(`   Tuổi mã: ${kv.length ? t('ma') : CHUA}`);
  return L.slice(0, 15).join('\n');
}

async function main() {
  const now = Date.now(), homQua = ngayVN(now - 86400e3);
  const {d1Client} = await import('./price-feed-job.mjs');
  const q = d1Client(process.env);
  const thu = async f => { try { return await f(); } catch (e) { console.error('nguon-hong', e.message); return null; } };
  const khachThay = await thu(async () => JSON.parse((await readFile(process.env.KHACH_THAY_JSON || 'state/cloud-deploy/khach-thay.json', 'utf8')).replace(/^﻿/, '')));
  const bam = await thu(async () => (await q('SELECT kind, platform, clicks FROM click_daily WHERE day = ?', [homQua])).results || []);
  const nhom = await thu(async () => JSON.parse((await q("SELECT payload FROM jayt_kv WHERE key = 'nhu-cau-nhom:moi-nhat'")).results?.[0]?.payload || 'null'));
  const kvTuoi = await thu(async () => (await q("SELECT key, generated_at FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR (key >= 'ma:' AND key < 'ma;')")).results || []);
  const doDo = await thu(async () => {
    if (!process.env.GH_TOKEN || !process.env.GITHUB_REPOSITORY) return null;
    const tu = new Date(now - 86400e3).toISOString();
    const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/runs?status=failure&per_page=100&created=>=${tu}`, {headers: {authorization: 'Bearer ' + process.env.GH_TOKEN, accept: 'application/vnd.github+json'}});
    if (!r.ok) throw Error('github ' + r.status);
    return ((await r.json()).workflow_runs || []).map(x => ({name: x.name, url: x.html_url}));
  });
  const text = lapBaoCao({now, khachThay, bam, nhom, kvTuoi, doDo});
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
