// lib/anh-mon.mjs (13/12 M1): tải ảnh món, tách nền (tach-nen.mjs), nén webp <= 58 KB, lưu lên nhánh 'anh-mon' của jayt-data.
// Không ghi D1. Worker đọc /anh-mon/<10 hex>.webp từ nhánh này. Tên tệp theo địa chỉ ảnh gốc + phiên bản luật tách: đổi luật thì tăng PHIEN_BAN.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tachNen, NGUONG_TACH} from './tach-nen.mjs';
import {MAX_IMAGE_BYTES} from './image-raster.mjs';

export const PHIEN_BAN = 2, NHANH = 'anh-mon';
export const tenAnhMon = (url) => createHash('sha1').update(PHIEN_BAN + '|' + String(url)).digest('hex').slice(0, 10);
export const duongAnhMon = (ten) => `/anh-mon/${ten}.webp`;
export const laWebp = (b) => b.length > 100 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';

const goi = (lenh, doi) => new Promise((ok, loi) => execFile(lenh, doi, {encoding: 'buffer', maxBuffer: 64 << 20, timeout: 30000, windowsHide: true}, (e, out) => e ? loi(Error('GIAI_ANH ' + String(e.code ?? e.signal))) : ok(out)));

// Trả {buf, rong, cao, do} hoặc {loi} (lỗi của ảnh, nhớ được). Lỗi mạng hay máy thì ném ra, không nhớ.
export async function tachMon(url, cat, {sach = false, bia = false, giai = 'convert', fetchImpl = fetch} = {}) {
  const r = await fetchImpl(url.replace('/enlarge:1/', '/enlarge:0/'), {signal: AbortSignal.timeout(15000)});
  if (!r.ok) throw Error('HTTP_' + r.status);
  const goc = Buffer.from(await r.arrayBuffer()); if (goc.length > MAX_IMAGE_BYTES) return {loi: 'anh-qua-lon'};
  const dir = await mkdtemp(join(tmpdir(), 'anh-mon-'));
  try {
    const vao = join(dir, 'goc'); await writeFile(vao, goc);
    const [W, H] = (await goi(giai, [vao + '[0]', '-format', '%w %h', 'info:'])).toString().trim().split(' ').map(Number);
    if (!(W > 0 && H > 0)) return {loi: 'khong-doc-duoc'};
    const cw = Math.round(cat[2] * W), ch = Math.round(cat[3] * H), ti = Math.min(1, NGUONG_TACH.dai / Math.max(cw, ch));
    const A = Math.max(1, Math.round(cw * ti)) + 10, B = Math.max(1, Math.round(ch * ti)) + 10;
    const data = await goi(giai, [vao + '[0]', '-crop', `${cw}x${ch}+${Math.round(cat[0] * W)}+${Math.round(cat[1] * H)}`, '+repage', '-background', 'white', '-alpha', 'remove', '-resize', `${A - 10}x${B - 10}!`, '-bordercolor', 'white', '-border', '5', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-']);
    if (data.length !== A * B * 4) return {loi: 'khong-doc-duoc'};
    const t = tachNen({width: A, height: B, data}, {sach, bia, canhGoc: Math.max(cw, ch)}); if (t.loi) return {loi: t.loi, do: t.do};
    const tho = join(dir, 'mon.rgba'); await writeFile(tho, t.data);
    for (const [q, co] of [[86, 100], [76, 100], [76, 84], [68, 72]]) {
      const buf = await goi(giai, ['-size', `${t.width}x${t.height}`, '-depth', '8', 'rgba:' + tho, '-resize', co + '%', '-quality', String(q), '-define', 'webp:alpha-quality=90', '-define', 'webp:method=6', 'webp:-']);
      if (!laWebp(buf)) throw Error('KHONG_NEN_DUOC_WEBP');
      if (buf.length <= NGUONG_TACH.toiDa) return {buf, rong: Math.round(t.width * co / 100), cao: Math.round(t.height * co / 100), do: t.do};
    }
    return {loi: 'qua-nang', do: t.do};
  } finally { await rm(dir, {recursive: true, force: true}); }
}

// Kho ảnh trên nhánh anh-mon qua API GitHub: mỗi ảnh một tệp, đã có thì không gửi lại. Nhánh chưa có thì tạo nhánh trống riêng.
export function khoAnhGithub({repo, token, fetchImpl = fetch}) {
  const api = (duong, tuy = {}) => fetchImpl(`https://api.github.com/repos/${repo}/${duong}`, {...tuy, headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'jayt-data'}, signal: AbortSignal.timeout(20000)});
  const can = async (r, viec) => { if (!r.ok) throw Error(`GITHUB_${viec}_${r.status}`); return r.json(); };
  const gui = (duong, than, method = 'POST') => api(duong, {method, body: JSON.stringify(than)});
  return {
    async co() { // Map tên -> byte
      const r = await api(`git/trees/${NHANH}?recursive=1`);
      if (r.status === 404 || r.status === 409) {
        const cay = await can(await gui('git/trees', {tree: [{path: 'README.md', mode: '100644', type: 'blob', content: 'Anh mon tach nen cho banner trang chu (chon-mon-trang-chu.yml, M1).\n'}]}), 'CAY');
        const ghi = await can(await gui('git/commits', {message: 'data: mo nhanh anh-mon', tree: cay.sha, parents: []}), 'COMMIT');
        await can(await gui('git/refs', {ref: 'refs/heads/' + NHANH, sha: ghi.sha}), 'NHANH'); return new Map();
      }
      return new Map((await can(r, 'DOC')).tree.map((t) => [/^img\/([0-9a-f]{10})\.webp$/.exec(t.path)?.[1], t.size]).filter(([k]) => k));
    },
    async luu(ten, buf) { await can(await gui(`contents/img/${ten}.webp`, {message: 'data: anh mon ' + ten, content: buf.toString('base64'), branch: NHANH}, 'PUT'), 'LUU'); },
  };
}

// Chọn tấm tới khi mọi món chính đều có ảnh tách nền. dung(hong): dựng lại khi loại các món trong hong. tach(mon): {ten, kb, rong, cao} | {loi}.
export async function chonCoAnh(dung, tach, {toiDa = 60} = {}) {
  const hong = new Set(), duoc = new Map(), ly = []; let k = dung(hong);
  const thieu = () => [...new Map([...k.t.tam, ...k.t.du_phong].flatMap((t) => t.mon.filter((m) => m.chinh && !duoc.has(m.id))).map((m) => [m.id, m])).values()];
  for (let i = 0, can; i < toiDa && (can = thieu()).length;) {
    const truoc = hong.size;
    for (const m of can) { i++; const r = await tach(m); if (r.loi) { hong.add(m.id); ly.push(`${m.san} ${m.ten}: ${r.loi}`); } else duoc.set(m.id, r); }
    if (hong.size > truoc) k = dung(hong);
  }
  return {k, duoc, ly, du: !thieu().length};
}
