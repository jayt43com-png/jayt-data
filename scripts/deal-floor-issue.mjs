import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Một Issue duy nhất nhãn "deal-floor": thiếu chuẩn thì mở một lần, các giờ sau chỉ sửa thân bài (không gửi thông báo),
// đủ chuẩn thì đóng. Không mail báo lỗi mỗi giờ.
const run = promisify(execFile);
const LABEL = 'deal-floor';
const NAMES = {shopee: 'Shopee', lazada: 'Lazada', tiktokshop: 'TikTok', tiki: 'Tiki', cellphones: 'CellphoneS'};

export function issueBody(r) {
 const rows = Object.keys(NAMES).map(p => `| ${NAMES[p]} | ${r.counts?.[p] ?? 0} | ${r.all?.[p] ?? 0} | ${r.codes?.[p] ?? 0} |`);
 return [`Đo ${r.at} (bản D1 ${r.generated_at ?? '?'}). Chuẩn: mỗi sàn >= ${r.floor?.deal} deal giảm >= ${r.floor?.deep_pct}%, >= ${r.floor?.ma} mã.`, '',
  '| Sàn | Deal giảm sâu | Tất cả deal | Mã |', '|---|---|---|---|', ...rows, '', `Thiếu: ${(r.low ?? []).join(', ') || 'không'}`].join('\n');
}

// 11/12 M3 (TĐH, luật 15): GitHub API 504/502 tạm thời từng làm workflow đỏ (run 48768201477). Thử lại 3 lần, giãn 5/15 giây.
const gh = async args => { for (let i = 0; ; i++) { try { return (await run('gh', args, {maxBuffer: 4e6})).stdout.trim(); } catch (e) { if (i >= 2 || !/\b(50[234]|timeout|ECONNRESET)\b/i.test(String(e.stderr || e.message))) throw e; await new Promise(r => setTimeout(r, i ? 15000 : 5000)); } } };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const r = JSON.parse(await readFile(process.argv[2], 'utf8'));
 const open = JSON.parse(await gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number,updatedAt', '--limit', '1']) || '[]')[0];
 if (r.status === 'PASS') {
  if (open) await gh(['issue', 'close', String(open.number), '--comment', 'Đủ chuẩn.\n\n' + issueBody(r)]);
  console.log('DealFloorIssue PASS', open ? 'closed #' + open.number : 'none');
 } else {
  await gh(['label', 'create', LABEL, '--color', 'D93F0B', '--force']).catch(() => {});
  if (!open) console.log('DealFloorIssue opened', await gh(['issue', 'create', '--label', LABEL, '--title', 'Deal dưới chuẩn (mỗi sàn >= 100 giảm sâu)', '--body', issueBody(r)]));
  else {
   await gh(['issue', 'edit', String(open.number), '--body', issueBody(r)]);
   console.log('DealFloorIssue updated #' + open.number);
  }
 }
}
