import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {runVenueEventsJob} from '../scripts/venue-events-job.mjs';
import {snapshotInputs, buildSnapshot} from '../scripts/build-snapshot.mjs';
import {eventsFromPosts} from '../lib/venue-events.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11716/events.json', import.meta.url), 'utf8'));
const now = Date.parse(fixture.observed_at), day = 86400000;
const clone = () => structuredClone(fixture);
const save = async (file, value) => {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
};
async function sandbox(t, data = clone(), {bom = false} = {}) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-v2-11716-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 const inboxDir = join(root, 'state/inbox/events'), outFile = join(root, 'state/out/venue-events.json');
 await save(join(inboxDir, 'latest.json'), (bom ? '\uFEFF' : '') + JSON.stringify({file: 'posts.json'}));
 await save(join(inboxDir, 'posts.json'), (bom ? '\uFEFF' : '') + JSON.stringify(data));
 return {root, inboxDir, outFile, now};
}
const run = options => runVenueEventsJob(options);

test('job: inbox đủ bài và BOM -> ghi đúng sự kiện, nguồn và hạn kiểm', async t => {
 const options = await sandbox(t, clone(), {bom: true}), out = await run(options);
 assert.equal(out.status, 'READY');
 assert.equal(out.kept, fixture.posts.length);
 assert.equal(out.input, out.kept);
 assert.deepEqual(out.dropped, {});
 assert.deepEqual(JSON.parse(await readFile(options.outFile, 'utf8')), out);
 assert.equal(out.source, fixture.source);
 assert.equal(out.readAt, fixture.observed_at);
 assert.equal(out.rights, fixture.rights);
 assert.equal(Object.values(out.per_week).reduce((a, b) => a + b, 0), out.kept);
 for (const [i, event] of out.events.entries()) {
  assert.equal(event.title, fixture.posts[i].title);
  assert.equal(event.source_url, fixture.posts[i].link);
  assert.equal(event.source_type, 'gov_portal');
  assert.ok(event.location);
  assert.equal(event.verified_at, new Date(now).toISOString());
  assert.equal(Date.parse(event.expires_at) - now, 72 * 3600000);
  assert.ok(Date.parse(event.ends_at) > now);
  assert.ok(Date.parse(event.starts_at) >= now + 7 * day);
  assert.ok(Date.parse(event.starts_at) < now + 14 * day);
 }
});

for (const [name, file, content] of [
 ['thiếu con trỏ', 'latest.json', null],
 ['con trỏ lỗi JSON', 'latest.json', '{'],
 ['thiếu tệp bài', 'posts.json', null],
 ['tệp bài lỗi JSON', 'posts.json', '{']
]) test(`job: ${name} -> lý do thiếu inbox, không bịa sự kiện`, async t => {
 const options = await sandbox(t), target = join(options.inboxDir, file);
 if (content === null) await rm(target); else await save(target, content);
 const out = await run(options);
 assert.equal(out.status, 'NEEDS_DATA');
 assert.equal(out.reason, 'VENUE_EVENTS_INBOX_MISSING_OR_INVALID');
 assert.equal(out.kept, 0);
 assert.equal(out.input, 0);
 assert.deepEqual(out.events, []);
 assert.deepEqual(out.per_week, {});
 assert.deepEqual(JSON.parse(await readFile(options.outFile, 'utf8')), out);
});

for (const [name, posts] of [['rỗng', []], ['thiếu', undefined], ['sai kiểu', {}]])
 test(`job: danh sách bài ${name} -> không thay bằng dữ liệu mẫu`, async t => {
  const out = await run(await sandbox(t, {...clone(), posts}));
  assert.equal(out.status, 'NEEDS_DATA');
  assert.equal(out.kept, 0);
  assert.equal(out.input, 0);
  assert.deepEqual(out.events, []);
  assert.deepEqual(out.dropped, {});
 });

test('job: trùng bài, thiếu nguồn, bài cũ và ngày sai -> đếm riêng, giữ đủ bài đúng', async t => {
 const data = clone(), first = data.posts[0];
 data.posts.push({...first}, {...first, link: null},
  {...first, title: 'Hội chợ fixture đã qua', content: 'Hội chợ ngày 01/12/2026 tại Trung tâm mẫu.'},
  {...first, title: 'Triển lãm fixture ngày sai', content: 'Triển lãm ngày 31/02/2026 tại Bảo tàng mẫu.'});
 const out = await run(await sandbox(t, data));
 assert.equal(out.status, 'READY');
 assert.equal(out.kept, fixture.posts.length);
 assert.deepEqual(out.dropped, {NO_EVENT_DATE: 1, DUPLICATE: 1, SOURCE_NOT_ALLOWED: 1, ALREADY_ENDED: 1});
 assert.equal(out.input, out.kept + Object.values(out.dropped).reduce((a, b) => a + b, 0));
 assert.deepEqual(out.events.map(event => event.source_url), fixture.posts.map(post => post.link));
});

test('job: lô toàn lỗi hoặc nhiều bài lỗi trước bài đúng -> không bỏ bài cuối', async t => {
 const bad = Array.from({length: 200}, () => ({...fixture.posts[0], link: null}));
 const options = await sandbox(t, {...clone(), posts: bad}), empty = await run(options);
 assert.equal(empty.status, 'NEEDS_DATA');
 assert.equal(empty.kept, 0);
 assert.equal(empty.dropped.SOURCE_NOT_ALLOWED, bad.length);
 await save(join(options.inboxDir, 'posts.json'), {...clone(), posts: [...bad, fixture.posts[0]]});
 const out = await run(options);
 assert.equal(out.status, 'READY');
 assert.equal(out.kept, 1);
 assert.equal(out.events[0].title, fixture.posts[0].title);
 assert.equal(out.dropped.SOURCE_NOT_ALLOWED, bad.length);
 assert.equal(out.input, bad.length + out.kept);
});

test('đột biến: bỏ điều kiện loại sự kiện đã qua -> hợp đồng bắt được lỗi', async () => {
 const posts = [...clone().posts, {...fixture.posts[0], title: 'Hội chợ fixture đã qua',
  content: 'Hội chợ ngày 01/12/2026 tại Trung tâm mẫu.'}];
 const check = out => {
  assert.equal(out.dropped.ALREADY_ENDED, 1);
  assert.equal(out.kept, fixture.posts.length);
  assert.ok(out.events.every(event => Date.parse(event.ends_at) > now));
 };
 check(eventsFromPosts(posts, {now}));
 const source = await readFile(new URL('../lib/venue-events.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('if (end < now)', 'if (false)');
 assert.notEqual(mutated, source);
 const {eventsFromPosts: broken} = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
 assert.throws(() => check(broken(posts, {now})), assert.AssertionError);
});

for (const [name, posts] of [['có bài', fixture.posts], ['không có bài', []]])
 test(`snapshotInputs: job ${name} -> giữ sự kiện cũ và nối đúng đầu ra mới`, async t => {
  const options = await sandbox(t, {...clone(), posts}), out = await run(options);
  const existing = {id: 'existing-fixture-event', title: 'Sự kiện fixture sẵn có'};
  await save(join(options.root, 'state/entertainment/inventory.json'), {events: [existing], films: [{id: 'existing-fixture-film'}]});
  const input = await snapshotInputs({root: options.root, now});
  assert.deepEqual(input.entertainment.events, [existing, ...out.events]);
  assert.deepEqual(input.entertainment.films, [{id: 'existing-fixture-film'}]);
  assert.equal(Object.hasOwn(input, 'venueEvents'), false);
 });

test('snapshot: sự kiện có nguồn nhưng thiếu affiliate -> giữ thông tin, không phát link thô hay giá vé', async t => {
 const options = await sandbox(t, {...clone(), posts: [fixture.posts[0]]}), out = await run(options);
 const input = await snapshotInputs({root: options.root, now});
 const snapshot = buildSnapshot({...input, fixtureOnly: true}, {now, allowFixtures: true});
 const shelf = snapshot.shelves.find(shelf => shelf.id === 'danang-events');
 assert.equal(shelf.status, 'READY');
 assert.equal(shelf.items.length, out.kept);
 const item = shelf.items[0];
 assert.equal(item.title, fixture.posts[0].title);
 assert.equal(item.start_date, '2026-12-12');
 assert.equal(item.end_date, '2026-12-12');
 assert.equal(item.source.checkedAt, out.events[0].verified_at);
 assert.equal(item.status, 'NEEDS_AFFILIATE');
 assert.equal(item.goPath, null);
 assert.equal(item.source.goPath, null);
 assert.equal(Object.hasOwn(item.source, 'url'), false);
 // 13/12 TĐH (luật 20f): mọi thẻ sự kiện, có ảnh hay không, mang link bài gốc để nút Nguồn mở đúng bài
 for (const [i, it] of shelf.items.entries()) assert.equal(it.source_url, out.events[i].source_url);
 assert.match(item.source_url, /^https:\/\/danangfantasticity\.com\/[a-z0-9%-]+\/?$/);
 assert.equal(item.priceVnd, null);
 assert.equal(item.expiresAt, out.events[0].expires_at);
});
