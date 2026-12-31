// 19/12 M6 (TĐH 18/12 23:53): tệp mồi. Dựng sẵn các gói dữ liệu jayt43.com trả cho khách, để Worker không phải dựng trong lượt khách (1102).
// Bộ dựng nằm ở một dòng D1 (jayt_kv "bo-dung:<sha>"), KHÔNG nằm trong repo công khai này. Chỉ chạy khi sha256 của dòng đó đúng số ghim dưới đây.
// Không in mã hay thân gói: chỉ cho qua các dòng số đo có đầu chữ đã biết; phần còn lại chỉ báo số dòng bị giấu.
import { xetTuoi } from './dung-goi-web-do.mjs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

// Lên bản web mới có đổi dữ liệu thì nạp dòng bo-dung mới rồi đổi hai số này trong cùng một commit.
export const GHIM = { sha: 'e308d15c0984cd736128b39732d63918224b919a', sha256: 'd4f65978ee145c339e0d4821eedbf22cd35b5f37306b125c5039b82150647de6' };
const CHO_QUA = /^(?:dem=(?:true|false) \/|GOI dung-san:|GO (?:link=|hong:)|KIEM_CHEO |SITEMAP_MUC_LUC_LECH |D1 doc \d|THIEU TEP |jayt-ban-tot-giu-cu |jayt-dung-san)/;
export const locDong = (d) => CHO_QUA.test(d) ? d.replace(/[A-Za-z0-9_-]{32,}/g, '***').slice(0, 420) : null;
export function moGoi(chu, ghim = GHIM) {
  if (typeof chu !== 'string' || createHash('sha256').update(chu).digest('hex') !== ghim.sha256) throw new Error('BO_DUNG_SAI_SHA256');
  const tep = JSON.parse(brotliDecompressSync(Buffer.from(chu, 'base64')).toString('utf8'));
  for (const f of Object.keys(tep)) if (path.isAbsolute(f) || f.includes('\\') || f.split('/').some((x) => x === '..' || x === '')) throw new Error('BO_DUNG_DUONG_DAN');
  if (ghim === GHIM && (!tep["scripts/pack-sync.mjs"] || !tep["scripts/dung-goi.mjs"]?.includes('from "./pack-sync.mjs"'))) throw Error("BO_DUNG_THIEU_PACK_SYNC");
  return tep;
}
// kết quả: hỏng khi bộ dựng thoát khác 0, hoặc không ghi được gói nào (job xanh mà 0 dòng là LỖI)
export function ketLuan(ma, dong, strict = false) {
  const ghi = dong.filter((d) => /^GOI .* da ghi/.test(d)).length, giu = dong.filter((d) => /GIU BAN CU|giu ban cu/.test(d)).length;
  const group = dong.filter(d => /^GOI dung-san:(?:commerce|ke-deals):dl3c?k /.test(d));
  const complete = group.length === 4 && new Set(group.map(d => d.split(" ")[1])).size === 4 && group.every(d => / da ghi(?: |$)/.test(d));
  return { ghi, giu, dat: ma === 0 && ghi > 0 && (!strict || (complete && dong.includes("KIEM_CHEO quartet=written"))) };
}

// The existing clock is a fallback. A fresh complete set already built after
// the five market feeds does not need a second scheduled build.
export function reuseScheduled(event,rows,now){
 return event==='schedule'&&Array.isArray(rows)&&Number.isFinite(now)&&xetTuoi(rows,now,24).length===0&&sameQuartet(rows);
}

// A label-only revision advances the payload prefix, not the D1 observation age.
// A scheduled run may only be skipped for a complete atomic generation.
export const freshnessSql=`SELECT key,updated_at,source,
 CASE WHEN key IN ('dung-san:commerce:dl3k','dung-san:commerce:dl3ck',
                   'dung-san:ke-deals:dl3k','dung-san:ke-deals:dl3ck')
 THEN substr(payload,1,14) END AS revision
 FROM jayt_kv WHERE key >= 'dung-san:' AND key < 'dung-san;'`;
export function reusableGeneration(rows,now){
 if(!reuseScheduled('schedule',rows,now))return false;
 const group=rows.filter(r=>/^dung-san:(?:commerce|ke-deals):dl3c?k$/.test(r.key));
 return new Set(group.map(r=>r.revision)).size===1&&group.every(r=>{
  if(r.source!=='worker/dung-san-group'||!/^\d{13}\|$/.test(r.revision))return false;
  const stamp=Number(r.revision.slice(0,13));
  return stamp>=Date.parse(r.updated_at)&&stamp<=now;
 });
}
async function chay() {
  const { CLOUDFLARE_ACCOUNT_ID: tk, CLOUDFLARE_API_TOKEN_V3: khoa, CLOUDFLARE_DATABASE_ID: db } = process.env;
  if (!tk || !khoa || !db) throw new Error('THIEU_BIEN: ' + ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN_V3', 'CLOUDFLARE_DATABASE_ID'].filter((x) => !process.env[x]).join(','));
  if(process.env.GITHUB_EVENT_NAME==='schedule'){
    const answer=await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(tk)}/d1/database/${encodeURIComponent(db)}/query`,{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:`Bearer ${khoa}`,'Content-Type':'application/json'},
     body:JSON.stringify({sql:freshnessSql})
    }).then(r=>r.ok?r.json():null).catch(()=>null);
    if(answer?.success && reusableGeneration(answer.result?.[0]?.results,Date.now())){
     console.log('DỰ PHÒNG · Cả 52 gói đã được dựng trong 24 phút. Không ghi thêm.');
     return;
    }
  }
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(tk)}/d1/database/${encodeURIComponent(db)}/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${khoa}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: 'SELECT payload FROM jayt_kv WHERE key = ?1', params: ['bo-dung:' + GHIM.sha] }), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => null); if (!r.ok || !j?.success) throw new Error('D1_' + r.status);
  const tep = moGoi(j.result?.[0]?.results?.[0]?.payload), goc = mkdtempSync(path.join(process.env.RUNNER_TEMP || tmpdir(), 'bo-dung-'));
  try {
    for (const [f, noi] of Object.entries(tep)) { const p = path.join(goc, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, noi); }
    const dong = []; let giau = 0, du = '';
    const nhan = (x) => { du += x; const ds = du.split('\n'); du = ds.pop(); for (const d of ds) { const l = locDong(d); if (l) { dong.push(l); console.log(l); } else if (d.trim()) giau++; } };
    const ma = await new Promise((xong) => {
      const c = spawn(process.execPath, [path.join(goc, 'scripts/dung-goi.mjs'), '--ghi'], { cwd: goc, stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, CF_ACCOUNT_ID: tk, CF_D1_ID: db, CF_D1_TOKEN: khoa, DUNG_GOI_TRAN_DOC: '100000' } });
      c.stdout.setEncoding('utf8').on('data', nhan); c.stderr.setEncoding('utf8').on('data', nhan); c.on('close', (m) => { nhan('\n'); xong(m); });
    });
    const k = ketLuan(ma, dong, true); console.log(`KET LUAN ma=${ma} ghi=${k.ghi} giu=${k.giu} dong_giau=${giau} ban=${GHIM.sha.slice(0, 8)} ${k.dat ? 'DAT' : 'HONG'}`);
    if (!k.dat) process.exitCode = 1;
  } finally { rmSync(goc, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) chay().catch((e) => { console.error('HONG', /^[A-Z0-9_]+(?:: [A-Z_,0-9]+)?$/.test(e?.message || '') ? e.message : e?.name || 'Error'); process.exitCode = 1; });

function sameQuartet(rows){
  const group=rows.filter(r=>/^dung-san:(?:commerce|ke-deals):dl3c?k$/.test(r.key));
  return group.length===4 && new Set(group.map(r=>r.key)).size===4 && new Set(group.map(r=>r.updated_at)).size===1;
}
