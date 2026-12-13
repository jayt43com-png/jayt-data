#!/usr/bin/env node
'use strict';
// 13/12 M3: tóm tắt state/cloud-deploy/khach-thay-anh.json (kiem-khach-thay.cjs --chi-anh) cho GITHUB_STEP_SUMMARY. Không có tệp = bộ đo hỏng -> thoát 1.
const fs = require('node:fs'), f = process.argv[2] || 'state/cloud-deploy/khach-thay-anh.json';
let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.log('### Anh theo khoi: KHONG CO KET QUA (' + e.message + ')'); process.exit(1); }
const kb = n => Math.round((n || 0) / 1024) + ' KB';
const out = ['### Anh theo khoi (luat 5): ' + j.verdict, '', 'Ban: ' + j.base + ' · ' + j.at, '', '| Kho | HTTP | LCP | Byte truoc LCP | Byte ca trang | Khoi (that/khung) |', '|---|---|---|---|---|---|'];
for (const [w, l] of Object.entries(j.lcp || {})) out.push('| ' + w + ' | ' + l.http + ' | ' + l.lcp + ' ms | ' + kb(l.byteTruocLcp) + ' (' + l.taiNguyenTruocLcp + ' tep) | ' + kb(l.byteTatCa) + ' | ' + Object.entries((j.khoi || {})[w] || {}).map(([b, o]) => b + ' ' + o.real + '/' + o.frames + (o.ok ? '' : ' ✗')).join(', ') + ' |');
if ((j.hong || []).length) out.push('', 'Hong: ' + j.hong.join(' | '));
console.log(out.join('\n'));
