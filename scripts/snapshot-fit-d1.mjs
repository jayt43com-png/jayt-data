// 11/12 M1 P0: đọc gói site_snapshot_current đang có, quá trần (3 MB) thì cắt theo bậc rồi ghi lại.
// Chỉ ghi khi dòng chưa bị vòng khác thay lúc đang sửa (cùng cách dn-keo-d1). Đọc 1 dòng, ghi 1 dòng.
// Dùng: node scripts/snapshot-fit-d1.mjs [--dry-run]
import {readFile} from 'node:fs/promises';
import {fitSnapshotBudget, SNAPSHOT_MAX_BYTES} from '../lib/snapshot-size-budget.mjs';
import {snapshotWriteGate} from '../lib/snapshot-write-gate.mjs';

async function d1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}

export async function fitD1Snapshot({query, dry = false, max = SNAPSHOT_MAX_BYTES}) {
 const row = ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
 if (!row || typeof row.payload !== 'string') return {status: 'NO_ROW'};
 const payload = JSON.parse(row.payload);
 const fit = fitSnapshotBudget(payload, {max});
 const out = {generated_at: row.generated_at, ...fit};
 if (!fit.steps.length) return {status: 'OK_SIZE', ...out};
 if (!fit.fits) return {status: 'HELD_SIZE', ...out};
 const text = JSON.stringify(payload), gate = snapshotWriteGate({next: payload, nextText: text, current: JSON.parse(row.payload), currentText: row.payload, max, checkCoupons: true});
 if (!gate.ok) return {status: 'HELD_GATE', why: gate.why, ...out};
 if (dry) return {status: 'DRY_RUN', ...out};
 const res = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [text, row.generated_at]);
 return {status: Number(res?.meta?.changes ?? res?.changes) === 0 ? 'SKIPPED_NEWER' : 'PUBLISHED', ...out};
}

if (process.argv[1]?.endsWith('snapshot-fit-d1.mjs')) {
 fitD1Snapshot({query: await d1(), dry: process.argv.includes('--dry-run')})
  .then(r => { console.log('SNAPSHOT_FIT_D1 ' + JSON.stringify(r)); if (r.status === 'HELD_SIZE') process.exitCode = 2; })
  .catch(e => { console.error('snapshot-fit-d1 FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
}
