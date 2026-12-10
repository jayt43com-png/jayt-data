// Đưa workers/lay-vouchersan-worker.mjs lên Cloudflare (Worker jayt-lay-vouchersan, bật workers.dev). Khóa đọc từ biến môi trường, không in.
// Dùng: CLOUDFLARE_API_TOKEN_V3=... node scripts/deploy-lay-vouchersan.mjs
import {readFile} from 'node:fs/promises';
const A = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1', T = process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN, N = 'jayt-lay-vouchersan';
if (!T) { console.error('THIEU_KHOA'); process.exit(1); }
const api = (p, o = {}) => fetch(`https://api.cloudflare.com/client/v4/accounts/${A}${p}`, {...o, headers: {authorization: 'Bearer ' + T, ...(o.headers || {})}});
const code = await readFile(new URL('../workers/lay-vouchersan-worker.mjs', import.meta.url), 'utf8');
const fd = new FormData();
fd.append('metadata', new Blob([JSON.stringify({main_module: 'w.mjs', compatibility_date: '2026-11-01'})], {type: 'application/json'}));
fd.append('w.mjs', new Blob([code], {type: 'application/javascript+module'}), 'w.mjs');
const put = await api(`/workers/scripts/${N}`, {method: 'PUT', body: fd});
const sd = await api(`/workers/scripts/${N}/subdomain`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({enabled: true})});
console.log(JSON.stringify({worker: N, put: put.status, subdomain: sd.status}));
if (!put.ok) process.exit(1);
