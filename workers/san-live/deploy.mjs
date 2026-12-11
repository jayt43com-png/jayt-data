// 11/12 M4: đưa Worker jayt-san-live lên Cloudflare bằng API (không wrangler). Khóa đọc từ biến môi trường, không in ra.
// node workers/san-live/deploy.mjs   (chạy trong workflow san-live-worker-deploy.yml)
// Ngân sách D1: cron 10 phút = 144 lượt/ngày, mỗi lượt đọc 0 dòng (lỗi nguồn thì 1) + ghi 1 dòng; GET /now đệm 60 s mỗi colo, mỗi lần hụt đệm đọc 1 dòng.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN;
if (!TOKEN) throw new Error('CLOUDFLARE_API_TOKEN_MISSING');
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
const NAME = 'jayt-san-live', D1 = 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f', CRON = '*/10 * * * *';
const api = (p, init = {}) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${p}`, {...init, headers: {Authorization: `Bearer ${TOKEN}`, ...(init.headers || {})}}).then((r) => r.json());
const must = (r, what) => { if (!r.success) throw new Error(what + ' ' + JSON.stringify(r.errors).slice(0, 300)); return r.result; };
const fd = new FormData();
fd.append('metadata', new Blob([JSON.stringify({main_module: 'worker.mjs', compatibility_date: '2026-12-01', bindings: [{type: 'd1', name: 'JAYT_DATA_DB', id: D1}]})], {type: 'application/json'}));
fd.append('worker.mjs', new Blob([readFileSync(fileURLToPath(new URL('./worker.mjs', import.meta.url)), 'utf8')], {type: 'application/javascript+module'}), 'worker.mjs');
must(await api(`/workers/scripts/${NAME}`, {method: 'PUT', body: fd}), 'deploy');
must(await api(`/workers/scripts/${NAME}/schedules`, {method: 'PUT', headers: {'content-type': 'application/json'}, body: JSON.stringify([{cron: CRON}])}), 'cron');
must(await api(`/workers/scripts/${NAME}/subdomain`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({enabled: true})}), 'workers.dev');
console.log(JSON.stringify({deployed: NAME, cron: CRON, url: `https://${NAME}.jaytran1009.workers.dev/now`}));
