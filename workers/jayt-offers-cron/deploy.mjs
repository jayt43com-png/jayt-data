// Đưa Worker jayt-offers-cron lên Cloudflare bằng API (không wrangler). Khóa API đọc từ biến môi trường, không in ra.
// node workers/jayt-offers-cron/deploy.mjs
// Đặt/đổi khóa bí mật: JAYT_OFFER_KEY=<khóa> node workers/jayt-offers-cron/deploy.mjs  (đổi luôn GitHub secret JAYT_OFFER_KEY cùng giá trị)
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN_V3;
if (!TOKEN) throw new Error('CLOUDFLARE_API_TOKEN_MISSING');
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
const NAME = 'jayt-offers-cron';
const api = (p, init = {}) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${p}`, {...init, headers: {Authorization: `Bearer ${TOKEN}`, ...(init.headers || {})}}).then(r => r.json());
const must = (r, what) => { if (!r.success) throw new Error(what + ' ' + JSON.stringify(r.errors).slice(0, 300)); return r.result; };
const fd = new FormData();
// keep_bindings: giữ secret OFFER_KEY khi đưa lại mã
fd.append('metadata', new Blob([JSON.stringify({main_module: 'worker.mjs', compatibility_date: '2026-12-01', keep_bindings: ['secret_text']})], {type: 'application/json'}));
fd.append('worker.mjs', new Blob([readFileSync(fileURLToPath(new URL('./worker.mjs', import.meta.url)), 'utf8')], {type: 'application/javascript+module'}), 'worker.mjs');
must(await api(`/workers/scripts/${NAME}`, {method: 'PUT', body: fd}), 'deploy');
if (process.env.JAYT_OFFER_KEY) must(await api(`/workers/scripts/${NAME}/secrets`, {method: 'PUT', headers: {'content-type': 'application/json'}, body: JSON.stringify({name: 'OFFER_KEY', text: process.env.JAYT_OFFER_KEY, type: 'secret_text'})}), 'secret');
must(await api(`/workers/scripts/${NAME}/subdomain`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({enabled: true})}), 'workers.dev');
console.log(JSON.stringify({deployed: NAME, url: `https://${NAME}.jaytran1009.workers.dev`, key_set: !!process.env.JAYT_OFFER_KEY}));
