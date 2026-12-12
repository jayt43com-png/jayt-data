// 11/12 M4: kéo/đẩy lịch sử giá TikTok theo ngày (lib/tiktok-price-days.mjs) giữa tệp và D1 jayt_kv (16 khóa tiktok-price:NN).
// node scripts/tiktok-price-kv.mjs pull <file> | push <file>. Khóa Cloudflare đọc từ biến môi trường, không in ra.
// Ngân sách D1: mỗi lượt (mỗi giờ) đọc 16 dòng + ghi 16 dòng = 384 đọc + 384 ghi/ngày. Không đụng khóa của chủ khác.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {toChunks, fromChunks, gopDealTrungVi, DEAL_KEY} from '../lib/tiktok-price-days.mjs';

const TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
const DB = process.env.JAYT_D1_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f';

async function q(sql, params = []) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DB}/query`, {
    method: 'POST', headers: {Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json'}, body: JSON.stringify({sql, params}),
  });
  const j = await r.json().catch(() => null);
  if (!j?.success) throw new Error('D1_' + r.status + ' ' + JSON.stringify(j?.errors || '').slice(0, 200));
  return j.result?.[0]?.results || [];
}

const [mode, file] = process.argv.slice(2);
if (!TOKEN) { console.log('TIKTOK_PRICE_KV thieu CLOUDFLARE_API_TOKEN'); process.exit(2); }
if (mode === 'pull') {
  const rows = await q("SELECT key, payload FROM jayt_kv WHERE key >= 'tiktok-price:' AND key < 'tiktok-price;'");
  const st = fromChunks(rows);
  await mkdir(path.dirname(file), {recursive: true});
  await writeFile(file, JSON.stringify(st) + '\n', 'utf8');
  console.log('TIKTOK_PRICE_KV pull', JSON.stringify({keys: rows.length, products: Object.keys(st.items).length, updated_at: st.updated_at}));
} else if (mode === 'push') {
  const st = JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));
  const ch = toChunks(st), now = new Date().toISOString();
  for (const c of ch) {
    await q('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
      [c.key, c.payload, st.updated_at || now, 'tiktok-deep-deals-cloud (M4)', now]);
  }
  console.log('TIKTOK_PRICE_KV push', JSON.stringify({keys: ch.length, products: Object.keys(st.items || {}).length, max_bytes: Math.max(...ch.map((c) => c.payload.length))}));
} else if (mode === 'deal') {
  const scan = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const [r] = await q('SELECT payload FROM jayt_kv WHERE key = ?', [DEAL_KEY]);
  let cu = null; try { cu = JSON.parse(r.payload); } catch {}
  const goc = process.argv[4] && !process.argv[4].startsWith('--') ? JSON.parse(await readFile(process.argv[4], 'utf8')) : null;
  const st = gopDealTrungVi(cu, {...scan, da_doc: (goc?.products || []).map((x) => String(x.id))}), now = new Date().toISOString();
  if (!process.argv.includes('--dry-run')) await q('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
    [DEAL_KEY, JSON.stringify(st), now, 'tiktok-deep-deals-cloud (M1)', now]);
  console.log('TIKTOK_PRICE_KV deal', JSON.stringify({mon: Object.keys(st.items).length, truoc: Object.keys(cu?.items || {}).length}));
} else { console.log('dung: pull|push|deal <file>'); process.exit(2); }
