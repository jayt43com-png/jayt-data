// tests/at-bo-env-collector.test.mjs (14/12 M2, TĐH): 2 job mã không nhận gói ENV_COLLECTOR; token AccessTrade từ secret riêng, PUBLISHER_ID từ config (không phải bí mật).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JAYT_PUBLISHER_ID} from '../lib/shopee-live-schedule.mjs';
import {LAZADA_PUBLISHER_ID} from '../scripts/lazada-offers-job.mjs';

const wf = (n) => readFile(new URL(`../.github/workflows/${n}.yml`, import.meta.url), 'utf8');

for (const n of ['coupon-shopee-hourly', 'kv-ma-refresh']) {
  test(`${n}: không dùng ENV_COLLECTOR, token từ ACCESSTRADE_API_TOKEN và được che, PUBLISHER_ID đọc config`, async () => {
    const t = await wf(n);
    assert.doesNotMatch(t, /secrets\.ENV_COLLECTOR|\$ENV_COLLECTOR/);
    assert.match(t, /AT_OLD: \$\{\{ secrets\.ACCESSTRADE_API_TOKEN \}\}/);
    assert.match(t, /::add-mask::\$AT_OLD/);
    assert.match(t, /config\/accesstrade\.json'\)\.publisher_id/);
    assert.match(t, /echo "ACCESSTRADE_ENV_FILE=\$f"; echo "ACCESSTRADE_API_TOKEN=\$at"; echo "JAYT_PUBLISHER_ID=\$pub"/);
  });
}

test('config/accesstrade.json: publisher_id khớp số đang dùng trong link deep_link', async () => {
  const c = JSON.parse(await readFile(new URL('../config/accesstrade.json', import.meta.url), 'utf8'));
  assert.match(c.publisher_id, /^\d{19}$/);
  assert.equal(c.publisher_id, JAYT_PUBLISHER_ID);
  assert.equal(c.publisher_id, LAZADA_PUBLISHER_ID);
  assert.deepEqual(Object.keys(c).sort(), ['_ghi_chu', 'publisher_id'], 'tệp này không chứa khóa hay token');
});

test('workflow-allow: 2 job không được cấp ENV_COLLECTOR', async () => {
  const a = JSON.parse(await readFile(new URL('../config/workflow-allow.json', import.meta.url), 'utf8'));
  for (const n of ['coupon-shopee-hourly.yml', 'kv-ma-refresh.yml']) assert.ok(!(a[n]?.secrets || []).includes('ENV_COLLECTOR'), n);
});
