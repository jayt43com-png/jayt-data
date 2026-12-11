import test from 'node:test';
import assert from 'node:assert/strict';
import {lintWorkflow, lintAll, gitAddPaths} from '../scripts/lint-workflows.mjs';

const head = 'name: x\non: push\npermissions: {}\njobs: {}\n';

test('secret ngoài danh sách chung: đỏ nếu tệp không khai, xanh ở đúng tệp đã khai', () => {
  const w = head + 'env:\n  A: ${{ secrets.CLOUDFLARE_API_TOKEN_V3 }}\n';
  assert.deepEqual(lintWorkflow('a.yml', w), ['a.yml:SECRET_NOT_ALLOWED:CLOUDFLARE_API_TOKEN_V3']);
  assert.deepEqual(lintWorkflow('a.yml', w, {secrets: ['CLOUDFLARE_API_TOKEN_V3']}), []);
  assert.deepEqual(lintWorkflow('b.yml', w, {secrets: ['ENV_COLLECTOR']}), ['b.yml:SECRET_NOT_ALLOWED:CLOUDFLARE_API_TOKEN_V3']);
});

test('git push: không khai push_paths thì đỏ; git add ngoài push_paths thì đỏ; khớp thì xanh', () => {
  const w = head + 'run: |\n  git add state/out/x.json\n  git push\n';
  assert.deepEqual(lintWorkflow('a.yml', w), ['a.yml:GIT_PUSH_FORBIDDEN']);
  assert.deepEqual(lintWorkflow('a.yml', w, {push_paths: ['state/out/x.json']}), []);
  assert.deepEqual(lintWorkflow('a.yml', w, {push_paths: ['state/out/y.json']}), ['a.yml:GIT_ADD_NOT_ALLOWED:state/out/x.json']);
});

test('git add . / git add -A không đường dẫn / biến shell đều đỏ; * chỉ khớp trong một thư mục', () => {
  const allow = {push_paths: ['state/inbox/lazada/deals-*.json']};
  assert.deepEqual(lintWorkflow('a.yml', head + 'run: git add . && git push\n', allow), ['a.yml:GIT_ADD_NOT_ALLOWED:.']);
  assert.deepEqual(lintWorkflow('a.yml', head + 'run: git add -A && git push\n', allow), ['a.yml:GIT_ADD_NOT_ALLOWED:(trong)']);
  assert.deepEqual(lintWorkflow('a.yml', head + 'run: git add "$F" && git push\n', allow), ['a.yml:GIT_ADD_NOT_ALLOWED:"$F"']);
  assert.deepEqual(lintWorkflow('a.yml', head + 'run: git add state/inbox/lazada/deals-1.json && git push\n', allow), []);
  assert.deepEqual(lintWorkflow('a.yml', head + 'run: git add state/inbox/lazada/x/deals-1.json && git push\n', allow), ['a.yml:GIT_ADD_NOT_ALLOWED:state/inbox/lazada/x/deals-1.json']);
});

test('chữ "git push" trong dòng chú thích không phải lệnh', () => {
  assert.deepEqual(lintWorkflow('a.yml', head + '#  - No deploy, no git push.\n'), []);
});

test('tách đường dẫn git add, bỏ cờ, dừng ở && ; |', () => {
  assert.deepEqual(gitAddPaths('git add -f a.json b.json && git commit\ngit add -A state/at-scan; x'), ['a.json', 'b.json', 'state/at-scan']);
});

test('toàn kho: chỉ còn lỗi đã biết (không có lỗi mới)', async () => {
  const errs = await lintAll();
  assert.deepEqual(errs, []);
});
