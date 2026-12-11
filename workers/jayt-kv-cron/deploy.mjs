// Đưa Worker jayt-kv-cron lên Cloudflare bằng API (không wrangler): gắn D1 jayt-data (DB), lịch mỗi 30 phút. Khóa API đọc từ môi trường, không in.
// node workers/jayt-kv-cron/deploy.mjs
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN_V3;
if (!TOKEN) throw new Error('CLOUDFLARE_API_TOKEN_MISSING');
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '46331f2df6de023e2675cbec3663ead1';
const NAME = 'jayt-kv-cron', D1_ID = 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f', CRONS = []; // gói miễn phí hết cron 5/5: lịch nằm ở jayt-kiem-nhanh (:05,:35); Worker này chỉ phục vụ /tuoi
const api = (p, init = {}) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${p}`, {...init, headers: {Authorization: `Bearer ${TOKEN}`, ...(init.headers || {})}}).then(r => r.json());
const must = (r, what) => { if (!r.success) throw new Error(what + ' ' + JSON.stringify(r.errors).slice(0, 300)); return r.result; };
const fd = new FormData();
fd.append('metadata', new Blob([JSON.stringify({main_module: 'worker.mjs', compatibility_date: '2026-12-01', bindings: [{type: 'd1', name: 'DB', id: D1_ID}]})], {type: 'application/json'}));
fd.append('worker.mjs', new Blob([readFileSync(fileURLToPath(new URL('./worker.mjs', import.meta.url)), 'utf8')], {type: 'application/javascript+module'}), 'worker.mjs');
must(await api(`/workers/scripts/${NAME}`, {method: 'PUT', body: fd}), 'deploy');
if (CRONS.length) must(await api(`/workers/scripts/${NAME}/schedules`, {method: 'PUT', headers: {'content-type': 'application/json'}, body: JSON.stringify(CRONS.map(cron => ({cron})))}), 'schedules');
must(await api(`/workers/scripts/${NAME}/subdomain`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({enabled: true})}), 'workers.dev');
console.log(JSON.stringify({deployed: NAME, crons: CRONS, url: `https://${NAME}.jaytran1009.workers.dev/tuoi`}));
