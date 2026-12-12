// 12/12 M1 (TĐH): khóa máy bằng mã tệp. Tệp đã khóa đổi mà không có dòng mở khóa kèm lý do -> đỏ.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {blobSha, lintKhoa} from '../scripts/lint-workflows.mjs';

const tep = '.github/workflows/a.yml', cu = blobSha('name: a\n'), moi = blobSha('name: b\n');
const config = (mo_khoa = []) => ({khoa: [{may: 'a', tep, ma: cu}], mo_khoa});
const mo = {tep, ma_moi: moi, ly_do: 'giãn lịch vì nguồn trả 429', nguoi_duyet: 'TĐH', ngay: '2026-12-12'};

test('ma tep = ma blob git, CRLF tren Windows khong lam sai', () => {
 assert.equal(blobSha('hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a');
 assert.equal(blobSha('name: a\r\n'), cu);
});

test('dung ma thi dat; doi khong mo khoa, mo khoa sai ma, thieu ly do, xoa tep deu do', () => {
 assert.deepEqual(lintKhoa(config(), () => 'name: a\n'), []);
 assert.deepEqual(lintKhoa(config(), () => 'name: b\n'), [tep + ':MAY_DA_KHOA_BI_DOI:' + moi]);
 assert.deepEqual(lintKhoa(config([mo]), () => 'name: b\n'), []);
 assert.deepEqual(lintKhoa(config([mo]), () => 'name: c\n'), [tep + ':MAY_DA_KHOA_BI_DOI:' + blobSha('name: c\n')]);
 assert.deepEqual(lintKhoa(config([{...mo, ly_do: 'x'}]), () => 'name: b\n'), [tep + ':MO_KHOA_THIEU_LY_DO']);
 assert.deepEqual(lintKhoa(config(), () => null), [tep + ':MAY_DA_KHOA_BI_XOA']);
 assert.deepEqual(lintKhoa(null, () => ''), ['khoa-may.json:INVALID']);
 assert.deepEqual(lintKhoa({khoa: [], mo_khoa: []}, () => ''), ['khoa-may.json:INVALID']);
});

test('so that: du 4 may TDH khoa 12/12; workflow-lint chay cong nay moi lan doi workflow', async () => {
 const c = JSON.parse(await readFile('config/khoa-may.json', 'utf8'));
 assert.deepEqual(c.khoa.map(x => x.may).sort(), ['bao-cao-sang', 'flash-multi', 'kv-ma-refresh', 'pdp-enrich']);
 assert.match(await readFile('.github/workflows/workflow-lint.yml', 'utf8'), /node scripts\/lint-workflows\.mjs --kho/);
});