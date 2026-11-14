import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {extractTrigger, newTrigger} from '../scripts/gen-deal-feed-trigger-migration.mjs';

// The schema is loaded WITHOUT the trigger under test; the pre-migration trigger comes verbatim from the rollback file.
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const oldTrigger = extractTrigger(readFileSync(new URL('../docs/rollback-deal-feed-trigger.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n')), freshTrigger = newTrigger(oldTrigger);
const item = (run, i) => ({domain: 'tiki.vn', product_id: run + '-' + i, merchant: 'm', name: 'n' + i, category: 'c', price_vnd: 1000, listing_price_vnd: 2000, discount_rate: 50, campaign: 'c', promotion: null, image: 'https://x/i.jpg', affiliate_url: 'https://go.isclix.com/x', source_updated_at: '2026-11-14T00:00:00Z'});
function db(trigger, history) {
 const d = new DatabaseSync(':memory:'); d.exec(schema); d.exec('DROP TRIGGER IF EXISTS publish_deal_feed;');
 history.forEach((selected, i) => d.prepare("INSERT INTO deal_feed_runs (run_id, domain, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run) VALUES (?, 'tiki.vn', '2026-11-13T00:00:00Z', '2026-11-13T00:00:01Z', '2026-11-13T00:00:01Z', '2026-11-13T00:00:02Z', 1000, ?, 0, 1, 10)").run('h' + i, selected));
 d.exec(trigger); // history is seeded without the trigger (past runs); the trigger under test judges only the new run
 return d;
}
function publish(d, run, selected, {total = 1000} = {}) {
 const items = Array.from({length: selected}, (_, i) => item(run, i)), batches = selected ? Math.ceil(selected / 100) : 0;
 for (let b = 0; b < batches; b++) d.prepare('INSERT INTO deal_feed_stage (run_id, batch_no, payload) VALUES (?, ?, ?)').run(run, b, JSON.stringify(items.slice(b * 100, b * 100 + 100)));
 try { d.prepare("INSERT INTO deal_feed_runs (run_id, domain, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run) VALUES (?, 'tiki.vn', '2026-11-14T00:00:00Z', '2026-11-14T00:00:01Z', '2026-11-14T00:00:01Z', '2026-11-14T00:00:02Z', ?, ?, ?, 1, 10)").run(run, total, selected, batches); return 'OK'; }
 catch (error) { return String(error.message).match(/DEAL_[A-Z_]+/)?.[0] ?? error.message; }
}
const HISTORY = [393, 138, 138, 157, 157, 157, 157];
test('trigger CŨ: cửa sổ xoay 65 món bị từ chối ở SQL (tái hiện lỗi 7500)', () => {
 assert.equal(publish(db(oldTrigger, HISTORY), 'r1', 65), 'DEAL_SELECTED_ROWS_BELOW_HALF');
});
test('trigger MỚI: 65 món PASS và ghi vào deal_feed; 9 món FAIL ở sàn; 0 món FAIL', () => {
 const d = db(freshTrigger, HISTORY);
 assert.equal(publish(d, 'r1', 65), 'OK');
 assert.equal(d.prepare("SELECT COUNT(*) AS n FROM deal_feed WHERE domain = 'tiki.vn' AND run_id = 'r1'").get().n, 65);
 assert.equal(publish(db(freshTrigger, HISTORY), 'r2', 9), 'DEAL_SELECTED_ROWS_BELOW_FLOOR');
 assert.equal(publish(db(freshTrigger, HISTORY), 'r3', 10), 'OK');
 assert.notEqual(publish(db(freshTrigger, HISTORY), 'r4', 0), 'OK');
});
test('trigger MỚI: các trigger khác giữ nguyên (đáy tổng, nửa tổng, lần đầu quá nhỏ, stage thiếu)', () => {
 const d = db(freshTrigger, HISTORY);
 assert.equal(publish(d, 'a', 65, {total: 400}), 'DEAL_ROWS_BELOW_HALF'); // 400*2 < 1000
 const first = db(freshTrigger, []);
 assert.equal(publish(first, 'f', 5), 'DEAL_FIRST_RUN_TOO_SMALL');
 const stage = db(freshTrigger, HISTORY);
 try { stage.prepare("INSERT INTO deal_feed_runs (run_id, domain, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run) VALUES ('s', 'tiki.vn', '2026-11-14T00:00:00Z', '2026-11-14T00:00:01Z', '2026-11-14T00:00:01Z', '2026-11-14T00:00:02Z', 1000, 65, 1, 1, 10)").run(); assert.fail('stage'); }
 catch (error) { assert.match(String(error.message), /DEAL_STAGE_INCOMPLETE/); }
});
test('feed nhỏ (lịch sử < 20 món) không bị sàn SQL; migration chỉ đổi đúng MỘT khối so với trigger cũ', () => {
 assert.equal(publish(db(freshTrigger, [4, 4]), 't', 3), 'OK');
 const a = oldTrigger.split('\n'), b = freshTrigger.split('\n');
 const removed = a.filter(line => !b.includes(line)), added = b.filter(line => !a.includes(line));
 assert.ok(removed.length >= 3 && removed.length <= 4); assert.ok(added.length >= 1);
 assert.ok(removed.some(line => line.includes('DEAL_SELECTED_ROWS_BELOW_HALF'))); assert.ok(added.some(line => line.includes('DEAL_SELECTED_ROWS_BELOW_FLOOR')));
});