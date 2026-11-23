import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {runLiveCommand} from '../scripts/cloud-feed-live-command.mjs';
import {runMovieShowtimesJob} from '../scripts/movie-showtimes-job.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {html as metizHtml} from './fixtures/V2-11082/metiz-showtimes.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11061/lotte-danang-getplaysequence.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-22T18:00:00+07:00');
const env = {ACCESSTRADE_API_TOKEN: 'fixture', CLOUDFLARE_API_TOKEN: 'fixture', CLOUDFLARE_ACCOUNT_ID: 'fixture'};
const ready = {status: 'READY', publication: 'PUBLISHED'};
async function workspace(run) {
 const root = await mkdtemp(join(tmpdir(), 'v2-11086-'));
 try { await run(join(root, 'movie-showtimes.json')); }
 finally { await rm(root, {recursive: true, force: true}); }
}
const refresh = (file, at = now) => (_options, deps) => runMovieShowtimesJob({outputFile: file}, {...deps, now: () => at});
const cinemaItems = snap => snap.shelves.find(shelf => shelf.id === 'danang-cinemas').items;
function transport(calls, {lotte = fixture, fail} = {}) {
 return async (url, options = {}) => {
  calls.push({url, options});
  if (fail && url.includes(fail)) return new Response('', {status: 503});
  if (url.startsWith('https://www.lottecinemavn.com/')) return new Response(JSON.stringify(lotte));
  assert.ok(url.startsWith('https://metiz.vn/Film/PartialMovieShowTime?'));
  return new Response(metizHtml);
 };
}

test('làm mới lịch chiếu: đủ hai nguồn -> POST đúng rạp, lọc giờ và nối snapshot trước công bố', async () => workspace(async file => {
 const calls = [], fetchImpl = transport(calls), options = {env, fetchImpl};
 const result = await runLiveCommand(options, async received => {
  assert.equal(received, options);
  const movieShowtimes = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(movieShowtimes.observed_at, new Date(now).toISOString());
  const snap = buildSnapshot({movieShowtimes}, {now});
  assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
  assert.deepEqual(cinemaItems(snap).map(item => item.id), ['danang-cinemas:metiz-danang', 'danang-cinemas:lotte-danang']);
  const lotte = cinemaItems(snap).find(item => item.id.endsWith('lotte-danang'));
  const expected = fixture.PlaySeqs.Items.filter(slot => slot.StartTime >= '18:00');
  assert.deepEqual(lotte.showtimes.map(slot => slot.time24h), expected.map(slot => slot.StartTime).sort());
  assert.equal(lotte.showtimes[0].movie, fixture.PlaySeqsHeader.Items[0].MovieName);
  assert.equal(lotte.observed_at, movieShowtimes.observed_at);
  assert.ok(cinemaItems(snap).every(item => item.goPath === null || item.goPath.startsWith('/go/')));
  return ready;
 }, {refreshShowtimes: refresh(file)});
 assert.equal(result, ready);
 const posts = calls.filter(call => call.url.includes('lottecinemavn'));
 assert.deepEqual(posts.map(call => call.options.method), ['POST', 'POST']);
 assert.ok(posts.every(call => call.options.headers['content-type'] === 'application/x-www-form-urlencoded'));
 assert.deepEqual(posts.map(call => {
  const params = JSON.parse(new URLSearchParams(call.options.body).get('paramList'));
  assert.equal(params.MethodName, 'GetPlaySequence');
  assert.equal(params.cinemaID, '1|6|8007');
  return params.playDate;
 }), ['2026-11-22', '2026-11-23']);
}));

test('làm mới lịch chiếu: hai nguồn lỗi -> giữ nguyên tệp cũ và trạng thái HELD của công bố', async () => workspace(async file => {
 await runMovieShowtimesJob({outputFile: file}, {fetchImpl: transport([]), now: () => now});
 const previous = await readFile(file, 'utf8'), held = {status: 'HELD', publication: 'HELD'};
 let publications = 0;
 assert.equal(await runLiveCommand({env, fetchImpl: async () => new Response('', {status: 503})}, async () => {
  publications++;
  assert.equal(await readFile(file, 'utf8'), previous);
  return held;
 }, {refreshShowtimes: refresh(file)}), held);
 assert.equal(publications, 1);
 const stale = buildSnapshot({movieShowtimes: JSON.parse(previous)}, {now: now + 25 * 3600000});
 assert.ok(cinemaItems(stale).every(item => item.showtimes == null));
}));

test('làm mới lịch chiếu: một nguồn lỗi hoặc hết suất -> giữ nguồn còn lại và nhánh rạp showtimes=null', async () => workspace(async file => {
 for (const fail of ['lottecinemavn', 'metiz.vn']) {
  await runLiveCommand({env, fetchImpl: transport([], {fail})}, async () => {
   const input = JSON.parse(await readFile(file, 'utf8'));
   assert.deepEqual(input.cinemas.map(cinema => cinema.cinema_id), [fail === 'metiz.vn' ? 'lotte-danang' : 'metiz-danang']);
   assert.equal(validateSnapshot(buildSnapshot({movieShowtimes: input}, {now}), schema, {now}).status, 'PASS');
   return ready;
  }, {refreshShowtimes: refresh(file)});
 }
 const empty = structuredClone(fixture); empty.PlaySeqs.Items = [];
 await runLiveCommand({env, fetchImpl: transport([], {lotte: empty})}, async () => {
  const snap = buildSnapshot({movieShowtimes: JSON.parse(await readFile(file, 'utf8'))}, {now});
  assert.equal(cinemaItems(snap).find(item => item.id.endsWith('lotte-danang')).showtimes, null);
  assert.ok(cinemaItems(snap).find(item => item.id.endsWith('metiz-danang')).showtimes.length > 0);
  return ready;
 }, {refreshShowtimes: refresh(file)});
}));

test('làm mới lịch chiếu: 200 suất sai trước suất đúng giờ bắt đầu -> vẫn xuất đúng suất biên', async () => workspace(async file => {
 const mixed = structuredClone(fixture), valid = {...mixed.PlaySeqs.Items[0], StartTime: '18:00'};
 mixed.PlaySeqs.Items = [...Array.from({length: 200}, (_, i) => ({...valid, StartTime: i % 2 ? '25:99' : '17:59'})), valid];
 await runLiveCommand({env, fetchImpl: transport([], {lotte: mixed})}, async () => {
  const snap = buildSnapshot({movieShowtimes: JSON.parse(await readFile(file, 'utf8'))}, {now});
  const lotte = cinemaItems(snap).find(item => item.id.endsWith('lotte-danang'));
  assert.deepEqual(lotte.showtimes, [{time24h: '18:00', format: '2D', room: 'Screen02', movie: fixture.PlaySeqsHeader.Items[0].MovieName}]);
  return ready;
 }, {refreshShowtimes: refresh(file)});
}));

test('làm mới lịch chiếu: peak-light hoặc thiếu từng bí mật -> không thu thập, vẫn chuyển đúng tùy chọn tới runner', async () => {
 const options = [{env, peakLight: true}, ...Object.keys(env).map(key => ({env: {...env, [key]: ''}})), {env: {}}];
 for (const option of options) {
  let refreshes = 0, publications = 0;
  assert.equal(await runLiveCommand(option, async received => {
   assert.equal(received, option); publications++; return ready;
  }, {refreshShowtimes: async () => { refreshes++; }}), ready);
  assert.equal(refreshes, 0);
  assert.equal(publications, 1);
 }
});

test('làm mới lịch chiếu: nguồn hỏng khi chưa có tệp -> vẫn dựng snapshot rỗng, không bịa suất', async () => workspace(async file => {
 await runLiveCommand({env, fetchImpl: async () => { throw Error('FIXTURE_OFFLINE'); }}, async () => {
  await assert.rejects(readFile(file), {code: 'ENOENT'});
  assert.ok(cinemaItems(buildSnapshot({}, {now})).every(item => item.showtimes == null));
  return ready;
 }, {refreshShowtimes: refresh(file)});
}));

test('đột biến nối dây: đảo điều kiện chạy full -> phép kiểm phát hiện job chưa chạy trước runner', async () => {
 const url = new URL('../scripts/cloud-feed-live-command.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace("'./movie-showtimes-job.mjs'", JSON.stringify(new URL('./movie-showtimes-job.mjs', url).href));
 const broken = source.replace('!options.peakLight', 'options.peakLight');
 assert.notEqual(broken, source);
 const {runLiveCommand: mutant} = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const oracle = async command => {
  let refreshed = false;
  await command({env}, async () => {
   assert.equal(refreshed, true, 'SHOWTIMES_MUST_REFRESH_BEFORE_PUBLICATION');
   return ready;
  }, {refreshShowtimes: async () => { refreshed = true; }});
 };
 await oracle(runLiveCommand);
 await assert.rejects(oracle(mutant), {code: 'ERR_ASSERTION', message: /SHOWTIMES_MUST_REFRESH_BEFORE_PUBLICATION/});
});

test('nối mặc định: không thay job -> job thật ghi lịch trước khi runner đọc snapshot', async t => workspace(async file => {
 t.mock.timers.enable({apis: ['Date'], now});
 const cwd = process.cwd();
 try {
  process.chdir(dirname(file));
  await runLiveCommand({env, fetchImpl: transport([])}, async () => {
   const movieShowtimes = JSON.parse(await readFile('state/out/movie-showtimes.json', 'utf8'));
   assert.deepEqual(movieShowtimes.cinemas.map(cinema => cinema.cinema_id), ['metiz-danang', 'lotte-danang']);
   const snap = buildSnapshot({movieShowtimes}, {now});
   assert.ok(cinemaItems(snap).every(item => item.observed_at === new Date(now).toISOString()));
   assert.equal(validateSnapshot(snap, schema, {now}).status, 'PASS');
   return ready;
  });
 } finally { process.chdir(cwd); }
}));
