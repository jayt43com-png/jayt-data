// 12/12 M5 lo 2: robots.txt cho buoc trinh duyet, render khi khong co PW_ROOT thi bao loi ro, khong goi mang
import test from 'node:test';
import assert from 'node:assert/strict';
import { robotsChoPhep, safeFetchText } from '../scripts/fnb-offers-cloud.mjs';

test('robots: Disallow cho * thi cam, Allow dai hon thi cho', () => {
  const r = 'User-agent: *\nDisallow: /khuyen-mai\nAllow: /khuyen-mai/an-uong\n\nUser-agent: Googlebot\nDisallow: /';
  assert.equal(robotsChoPhep(r, '/khuyen-mai/abc'), false);
  assert.equal(robotsChoPhep(r, '/khuyen-mai/an-uong'), true);
  assert.equal(robotsChoPhep(r, '/'), true);
  assert.equal(robotsChoPhep('', '/x'), true);
});

test('render khong co PW_ROOT: tra loi, khong ok', async () => {
  const cu = process.env.PW_ROOT;
  delete process.env.PW_ROOT;
  const r = await safeFetchText('https://example.com/', { render: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /PW_ROOT/);
  if (cu) process.env.PW_ROOT = cu;
});
