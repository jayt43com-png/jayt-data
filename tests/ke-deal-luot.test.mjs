import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ghiKeTheoSan, tomKe, keTran} from '../scripts/publish-d1-enrich.mjs';
test('bao cao live-deal-verify phai cua chinh luot may dang chay (luat 21), khong thi giu ke cu', async () => {
 const f = path.join(os.tmpdir(), 'ldv-' + process.pid + '.json'), now = Date.now();
 fs.writeFileSync(f, JSON.stringify({generatedAt: new Date(now).toISOString(), runId: '111', boIds: {}, boGia: {}}));
 let hoi = 0; const query = async () => { hoi++; return {results: []}; };
 const r = await ghiKeTheoSan({snapshot: {shelves: []}}, {}, {query, boFile: f, runId: '222', now});
 assert.equal(r.thieuKiem, true); assert.equal(hoi, 0); assert.match(tomKe(r), /giu ke cu/); assert.match(keTran(r), /KE_DEAL_THIEU_KIEM/);
 fs.unlinkSync(f);
});