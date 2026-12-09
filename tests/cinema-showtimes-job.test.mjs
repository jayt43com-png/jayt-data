import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {parseCinemaSource, runCinemaShowtimes, cinemaShowtimeRows} from '../scripts/cinema-showtimes-job.mjs';
import {runDanangJob} from '../scripts/danang-live-job.mjs';
import {collectShowtimes} from '../lib/showtimes.mjs';
import {sources, now, observed_at, event, page} from './fixtures/V2-10621/cinema.sample.mjs';

const parse = (events = [event()], options = {}) => parseCinemaSource(page(events), sources[0], {now, ...options});
const file = root => join(root, 'state/out/cinema-showtimes.json');
async function temporary(fn) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-cinema-'));
 try { return await fn(root); } finally { await rm(root, {recursive: true, force: true}); }
}
function http({robots = '', pages = {}, status = 200} = {}) {
 const calls = [], waits = [];
 return {calls, waits, wait: async ms => { waits.push(ms); }, fetchImpl: async (url, options) => {
  calls.push({url, options});
  if (url.endsWith('/robots.txt')) return new Response(robots);
  return new Response(pages[url] ?? page([event(new URL(url).hostname.includes('cgv') ? 'cgv' : 'galaxy')]), {status});
 }};
}

for (const source of sources) test(`nguồn ${source.cinema_id}: HTML công khai -> giữ tên, poster, rạp, giờ, giá và chứng cứ`, () => {
 const rows = parseCinemaSource(page([event(source.cinema_id)]), source, {now});
 assert.equal(rows[0].title, 'Phim mẫu, Giữ nguyên chữ');
 assert.equal(rows[0].ticket_price_vnd, 65000);
 assert.equal(rows[0].cinema_name, `${source.cinema_id} rạp mẫu Đà Nẵng`);
 assert.equal(rows[0].showtimes[0], '2026-11-17T11:30:00.000Z');
 assert.equal(rows[0].source_url, source.source_url);
 assert.equal(rows[0].observed_at, observed_at);
 assert.match(rows[0].poster_url, /^https:/);
 assert.equal(rows[0].refresh_by, '2026-11-17T17:00:00.000Z');
});
test('đầu vào: JSON công khai -> cùng đầu ra với HTML JSON-LD', () => {
 assert.deepEqual(parseCinemaSource({'@graph': [event()]}, sources[0], {now}), parse());
});
for (const [name, patch, reason] of [
 ['thiếu tên phim', {workPresented: {'@type': 'Movie'}}, 'MOVIE_OR_CINEMA_MISSING'],
 ['thiếu rạp', {location: {address: {addressLocality: 'Đà Nẵng'}}}, 'MOVIE_OR_CINEMA_MISSING'],
 ['thiếu địa phương', {location: {name: 'Rạp mẫu'}}, 'CINEMA_LOCALITY_MISSING'],
 ['thiếu giờ', {startDate: undefined}, 'SHOWTIME_INVALID'],
 ['giờ không múi', {startDate: '2026-11-17T18:30:00'}, 'SHOWTIME_INVALID'],
 ['giờ sai', {startDate: '2026-11-17T99:30:00+07:00'}, 'SHOWTIME_INVALID'],
 ['giá không', {offers: {'@type': 'Offer', price: 0, priceCurrency: 'VND'}}, 'TICKET_PRICE_INVALID'],
 ['thiếu tiền tệ', {offers: {'@type': 'Offer', price: 65000}}, 'TICKET_PRICE_INVALID'],
 ['mảng vé rỗng', {offers: []}, 'TICKET_PRICE_INVALID'],
 ['poster ngoài nguồn', {workPresented: {...event().workPresented, image: 'data:image/png;base64,abc'}}, 'POSTER_SOURCE_INVALID'],
 ['link đặt vé ngoài nguồn', {url: 'https://evil.invalid'}, 'OFFICIAL_SOURCE_REQUIRED']
]) test(`${name}: dữ liệu không đủ -> HELD ${reason}`, () => assert.throws(() => parse([event('cgv', patch)]), new RegExp(reason)));
test('trường tùy chọn: thiếu poster, tuổi, giá -> không tự điền', () => {
 const rows = parse([event('cgv', {workPresented: {'@type': 'Movie', name: 'Tên gốc'}, offers: undefined})]);
 for (const key of ['poster_url', 'age_rating', 'ticket_price_vnd']) assert.equal(Object.hasOwn(rows[0], key), false);
 assert.deepEqual(cinemaShowtimeRows({records: rows}, {now}), []);
});
test('giá vé: nhiều loại giá -> không chọn một giá thay khách', () => {
 const row = event(); row.offers = [row.offers, {...row.offers, price: '95000'}];
 assert.equal(Object.hasOwn(parse([row])[0], 'ticket_price_vnd'), false);
});
test('giá vé theo suất/loại ghế: nguồn nêu hạng ghế -> giữ từng giá, ngày và nguồn; ưu đãi thiếu được ghi lý do', () => {
 const row = event('cgv', {offers: [
  {'@type': 'Offer', name: 'Ghế thường', price: '65000', priceCurrency: 'VND'},
  {'@type': 'Offer', name: 'Ghế đôi', price: '95000', priceCurrency: 'VND'}]});
 const result = parse([row])[0];
 assert.deepEqual(result.ticket_prices.map(price => [price.seat_type, price.price_vnd, price.show_date]),
  [['Ghế thường', 65000, '2026-11-17'], ['Ghế đôi', 95000, '2026-11-17']]);
 assert.ok(result.ticket_prices.every(price => price.source_url === sources[0].source_url && price.observed_at === observed_at));
 assert.equal(result.ticket_price_vnd, undefined);
 assert.equal(result.promotions_reason, 'nguồn không công bố ưu đãi rạp theo ngày/thành viên/ngân hàng');
});
test('ưu đãi rạp: thứ, thành viên, ngân hàng và hạn lấy từ Offer -> điều kiện có cấu trúc cùng nguồn', () => {
 const row = event('cgv', {offers: {'@type': 'Offer', name: 'Ưu đãi Thứ 3',
  description: 'Dành cho thành viên, thanh toán bằng thẻ ngân hàng VPBank',
  validFrom: '2026-11-01', validThrough: '2026-12-31', price: '65000', priceCurrency: 'VND'}});
 const promo = parse([row])[0].promotions[0];
 assert.deepEqual(promo.offer_conditions.fields.weekdays.value, [2]);
 assert.equal(promo.offer_conditions.fields.customer.value, 'member');
 assert.deepEqual(promo.offer_conditions.fields.bank_eligibility.value, {required: true, banks: ['VPBank']});
 assert.equal(promo.offer_conditions.fields.expires_at.value, '2026-12-31');
 assert.equal(promo.source_url, sources[0].source_url);
});
test('poster: rỗng, object thiếu URL, host giả và ảnh AI -> HELD; URL tương đối -> giải theo nguồn', () => {
 for (const image of ['', {}, 'https://cgv.vn.evil.invalid/a.jpg', 'https://www.cgv.vn/ai-generated.jpg']) {
  assert.throws(() => parse([event('cgv', {workPresented: {...event().workPresented, image}})]), /POSTER_SOURCE_INVALID/);
 }
 assert.equal(parse([event('cgv', {workPresented: {...event().workPresented, image: '/media/a.jpg'}})])[0].poster_url, 'https://www.cgv.vn/media/a.jpg');
});
test('nguồn: thiếu URL, host giả, HTTP và thông tin đăng nhập -> từ chối', () => {
 for (const source_url of [undefined, 'https://cgv.vn.evil.invalid/', 'http://www.cgv.vn/', 'https://user:password@www.cgv.vn/']) {
  assert.throws(() => parseCinemaSource(page([event()]), {...sources[0], source_url}, {now}));
 }
});
test('suất chiếu: trùng chính xác -> gộp; trùng khác giá -> HELD', () => {
 assert.deepEqual(parse([event(), event()]), parse());
 assert.throws(() => parse([event(), event('cgv', {offers: {...event().offers, price: '75000'}})]), /CONFLICTING_SCREENING/);
});
test('thời gian: đúng giờ hiện tại -> giữ; quá một mili giây, ngày khác -> không giữ', () => {
 const at = Date.parse(event().startDate);
 assert.equal(parse([event()], {now: at})[0].showtimes[0], new Date(at).toISOString());
 assert.throws(() => parse([event()], {now: at + 1}), /NO_CURRENT_DANANG_SHOWTIMES/);
 assert.throws(() => parse([event('cgv', {startDate: '2026-11-18T18:30:00+07:00'})]), /NO_CURRENT_DANANG_SHOWTIMES/);
 for (const observed of [new Date(now + 1).toISOString(), new Date(now - 86400000).toISOString(), 'invalid']) {
  assert.throws(() => parse([event()], {observed_at: observed}), /OBSERVATION_INVALID/);
 }
 assert.equal(parse([event()], {observed_at: new Date(now - 86400000 + 1).toISOString()})[0].title, event().workPresented.name);
});
test('cấu trúc: trang chỉ danh mục, JSON hỏng, mảng rỗng -> HELD', () => {
 for (const body of ['<html>Thay cấu trúc</html>', page([]), JSON.stringify({'@type': 'Movie', name: 'Phim'})]) {
  assert.throws(() => parseCinemaSource(body, sources[0], {now}), /SOURCE_STRUCTURE_CHANGED/);
 }
 assert.throws(() => parseCinemaSource('{bad', sources[0], {now}), SyntaxError);
});
test('địa phương: rạp ngoài Đà Nẵng -> loại; nhiều dòng -> vẫn giữ dòng hợp lệ', () => {
 const outside = event('cgv', {location: {name: 'Rạp khác', address: {addressLocality: 'Hà Nội'}}});
 assert.throws(() => parse([outside]), /NO_CURRENT_DANANG_SHOWTIMES/);
 assert.deepEqual(parse([...Array.from({length: 25}, () => outside), event()]), parse());
});
test('nối hợp đồng: gom suất 18–22, giữ tên và affiliate gate hiện có -> collectShowtimes nhận', () => {
 const rows = parse([event(), event('cgv', {startDate: '2026-11-17T22:00:00+07:00'}), event('cgv', {startDate: '2026-11-17T17:00:00+07:00'})]);
 const adapted = cinemaShowtimeRows({records: rows}, {now});
 assert.equal(adapted[0].showtimes, '18:30|22:00');
 assert.equal(adapted[0].movie, event().workPresented.name);
 assert.equal(collectShowtimes(adapted, {now}).records[0].movie, event().workPresented.name);
 assert.equal(Object.hasOwn(adapted[0], 'poster_url'), false);
 const ambiguous = parse([event(), event('cgv', {location: {...event().location, name: 'Rạp thứ hai'}})]);
 assert.deepEqual(cinemaShowtimeRows({records: ambiguous}, {now}), []);
 assert.deepEqual(cinemaShowtimeRows({records: []}, {now}), []);
});
test('dry-run: mặc định -> không mạng, không tệp; CLI sai cờ -> từ chối', async () => temporary(async root => {
 const result = await runCinemaShowtimes({root, fetchImpl: () => assert.fail('NETWORK')});
 assert.equal(result.status, 'DRY_RUN');
 await assert.rejects(readFile(file(root)), {code: 'ENOENT'});
 const cli = spawnSync(process.execPath, ['scripts/cinema-showtimes-job.mjs'], {encoding: 'utf8'});
 assert.equal(cli.status, 0); assert.match(cli.stdout, /DRY_RUN/);
 const bad = spawnSync(process.execPath, ['scripts/cinema-showtimes-job.mjs', '--execute', '--dry-run'], {encoding: 'utf8'});
 assert.equal(bad.status, 1); assert.match(bad.stderr, /ARGUMENT_INVALID/);
}));
test('request: 2 nguồn -> robots trước, không đăng nhập, chờ ít nhất 2 giây mỗi yêu cầu', async () => temporary(async root => {
 const transport = http({robots: 'User-agent: JayTMediaBot\nCrawl-delay: 3'});
 const result = await runCinemaShowtimes({root, sources, now, execute: true, ...transport});
 assert.equal(result.status, 'READY');
 assert.deepEqual(new Set(result.records.map(row => row.cinema_id)), new Set(['cgv', 'galaxy']));
 assert.deepEqual(transport.calls.map(call => call.url), [new URL('/robots.txt', sources[0].source_url).href, sources[0].source_url, new URL('/robots.txt', sources[1].source_url).href, sources[1].source_url]);
 assert.deepEqual(transport.waits, [3000, 2000, 3000]);
 assert.ok(transport.calls.every(call => call.options.credentials === 'omit' && call.options.redirect === 'manual'));
 assert.deepEqual(JSON.parse(await readFile(file(root), 'utf8')), result);
}));
for (const [label, options, reason] of [
 ['robots cấm', {robots: 'User-agent: *\nDisallow: /'}, 'ROBOTS_BLOCKED'],
 ['HTTP lỗi', {status: 503}, 'SOURCE_HTTP_503'],
 ['đổi cấu trúc', {pages: {[sources[0].source_url]: '<html>Khác</html>'}}, 'SOURCE_STRUCTURE_CHANGED']
]) test(`cầu chì ${label}: nguồn lỗi -> HELD và giữ nguyên byte bản trước`, async () => temporary(async root => {
 await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http()});
 const before = await readFile(file(root), 'utf8');
 const result = await runCinemaShowtimes({root, now: now + 1, execute: true, sources: [sources[0]], ...http(options)});
 assert.equal(result.status, 'HELD'); assert.match(result.held[0].reason, new RegExp(reason));
 assert.equal(result.records[0].observed_at, observed_at);
 assert.equal(await readFile(file(root), 'utf8'), before);
 if (label === 'robots cấm') {
  const transport = http(options); await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...transport});
  assert.ok(transport.calls.every(call => call.url.endsWith('/robots.txt')));
 }
}));
test('cầu chì: bản cũ hết hạn hoặc fixture -> không tái dùng khi HELD', async () => temporary(async root => {
 const first = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http()});
 const expired = await runCinemaShowtimes({root, now: now + 86400000, execute: true, sources: [sources[0]], ...http({status: 503})});
 assert.deepEqual(expired.records, []);
 await writeFile(file(root), JSON.stringify({...first, fixtureOnly: true}));
 const fixture = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http({status: 503})});
 assert.deepEqual(fixture.records, []);
}));
test('cầu chì: giảm quá nửa -> HELD; đúng một nửa -> READY', async () => temporary(async root => {
 const many = [event(), event('cgv', {startDate: '2026-11-17T19:00:00+07:00'}), event('cgv', {startDate: '2026-11-17T20:00:00+07:00'}), event('cgv', {startDate: '2026-11-17T21:00:00+07:00'})];
 await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http({pages: {[sources[0].source_url]: page(many)}})});
 const before = await readFile(file(root), 'utf8');
 const held = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http()});
 assert.equal(held.status, 'HELD'); assert.equal(held.reason, 'ROW_COUNT_DROPPED_OVER_HALF');
 assert.equal(await readFile(file(root), 'utf8'), before);
 const half = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http({pages: {[sources[0].source_url]: page(many.slice(0, 2))}})});
 assert.equal(half.status, 'READY');
}));
test('biên tải: 20 nguồn lỗi -> xử lý hết và không xuất rỗng; quá 20 -> từ chối trước mạng', async () => temporary(async root => {
 const transport = http({status: 503});
 const result = await runCinemaShowtimes({root, now, execute: true, sources: Array.from({length: 20}, () => sources[0]), ...transport});
 assert.equal(result.status, 'HELD');
 assert.equal(result.held.length, 20);
 assert.equal(transport.calls.filter(call => !call.url.endsWith('/robots.txt')).length, 20);
 await assert.rejects(readFile(file(root)), {code: 'ENOENT'});
 for (const list of [[], Array.from({length: 21}, () => sources[0])]) await assert.rejects(runCinemaShowtimes({root, now, execute: true, sources: list, fetchImpl: () => assert.fail('NETWORK')}), /SOURCE_LIMIT/);
}));
test('redirect: ngoài nguồn -> chặn trước yêu cầu tiếp theo', async () => temporary(async root => {
 const calls = [];
 const result = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], wait: async () => {}, fetchImpl: async url => {
  calls.push(url);
  return url.endsWith('/robots.txt') ? new Response('') : new Response(null, {status: 302, headers: {location: 'https://evil.invalid/private'}});
 }});
 assert.equal(result.status, 'HELD'); assert.equal(result.held[0].reason, 'OFFICIAL_SOURCE_REQUIRED');
 assert.ok(calls.every(url => new URL(url).hostname === 'www.cgv.vn'));
}));
test('tự động: job Đà Nẵng gọi collector -> suất đến inventory, thiếu affiliate giữ hành động', async () => temporary(async root => {
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await writeFile(join(root, 'state/inbox/danang-input.json'), JSON.stringify({schema: 'jayt-danang-input-v1', fixtureOnly: false,
  sources: {sources: []}, preview: {venues: []}, rows: [], showtimes: [], entertainment: {links: []}}));
 const result = await runDanangJob({root, now, executeCinema: true, cinemaOptions: {sources: [sources[0]], ...http()}});
 assert.equal(result.entertainment.films[0].movie, event().workPresented.name);
 assert.equal(result.entertainment.films[0].needs_affiliate, true);
 assert.deepEqual(result.entertainment.films[0].publicLinks, {});
 assert.equal(JSON.parse(await readFile(file(root), 'utf8')).records[0].poster_url, event().workPresented.image);
 const workflow = await readFile('.github/workflows/feed-jobs.yml', 'utf8');
 assert.match(workflow, /cron: '0 \*\/2 \* \* \*'/);
 assert.match(workflow, /node scripts\/danang-live-job.mjs/);
 const cachedTransport = http();
 await runDanangJob({root, now, cached: true, executeCinema: true, cinemaOptions: {sources: [sources[0]], ...cachedTransport}});
 assert.deepEqual(cachedTransport.calls, []);
 const held = await runDanangJob({root, now, executeCinema: true, cinemaOptions: {sources: [sources[0]], ...http({status: 503})}});
 assert.equal(held.outbox.find(row => row.code === 'CINEMA_SOURCE_HELD').sources[0].reason, 'SOURCE_HTTP_503');
 assert.equal(held.entertainment.films[0].verified_at, observed_at);
}));
test('test bắt lỗi: cố ý đổi giá đầu ra -> kiểm định đúng giá thất bại', () => {
 const broken = structuredClone(parse()); broken[0].ticket_price_vnd = 1;
 assert.throws(() => assert.equal(broken[0].ticket_price_vnd, 65000), assert.AssertionError);
});

for (const [label, startDate, accepted] of [
 ['ngày nhuận thật', '2028-02-29T18:30:00+07:00', true],
 ['ngày cuối tháng thật', '2026-04-30T18:30:00+07:00', true],
 ['ngày nhuận sai', '2026-02-29T18:30:00+07:00', false],
 ['ngày 31 tháng 4', '2026-04-31T18:30:00+07:00', false],
 ['giờ 24 tự tràn ngày', '2026-11-16T24:00:00+07:00', false]
]) test(`lịch nguồn: ${label} -> ${accepted ? 'giữ đúng giờ' : 'SHOWTIME_INVALID'}`, () => {
 const clock = Date.parse(startDate) - 3600000;
 const build = () => parse([event('cgv', {startDate})], {now: clock});
 if (accepted) assert.equal(build()[0].showtimes[0], new Date(Date.parse(startDate)).toISOString());
 else assert.throws(build, /SHOWTIME_INVALID/);
});

for (const [label, patch, expected] of [
 ['trùng sự kiện giống hệt', {}, 'READY'],
 ['cùng suất khác giá', {offers: {...event().offers, price: '75000'}}, 'HELD'],
 ['cùng suất khác poster', {workPresented: {...event().workPresented, image: '/media/other.jpg'}}, 'HELD'],
 ['cùng suất mất giá', {offers: undefined}, 'HELD'],
 ['khác suất cùng phim', {startDate: '2026-11-17T19:30:00+07:00'}, 'READY']
]) test(`nhiều trang nguồn: ${label} -> ${expected}, giữ chứng cứ`, async () => temporary(async root => {
 await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]], ...http()});
 const before = await readFile(file(root), 'utf8');
 const second = {...sources[0], source_url: sources[0].source_url + '?page=2'};
 const result = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0], second],
  ...http({pages: {[second.source_url]: page([event('cgv', patch)])}})});
 assert.equal(result.status, expected);
 if (expected === 'HELD') {
  assert.equal(result.reason, 'CONFLICTING_SCREENING');
  assert.equal(await readFile(file(root), 'utf8'), before);
  assert.equal(result.records[0].ticket_price_vnd, 65000);
 } else {
  assert.deepEqual(result.records.map(row => row.showtimes[0]), patch.startDate ?
   ['2026-11-17T11:30:00.000Z', '2026-11-17T12:30:00.000Z'] : ['2026-11-17T11:30:00.000Z']);
  assert.ok(result.records.every(row => row.source === row.source_url && row.observed_at === observed_at));
 }
}));

test('nhiều trang nguồn: cùng suất khác bảng giá ghế -> HELD, không chọn danh sách đầu tiên', async () => temporary(async root => {
 const first = event('cgv', {offers: [
  {'@type': 'Offer', name: 'Ghế thường', price: '65000', priceCurrency: 'VND'},
  {'@type': 'Offer', name: 'Ghế đôi', price: '95000', priceCurrency: 'VND'}]});
 const second = event('cgv', {offers: [
  {'@type': 'Offer', name: 'Ghế thường', price: '70000', priceCurrency: 'VND'},
  {'@type': 'Offer', name: 'Ghế đôi', price: '95000', priceCurrency: 'VND'}]});
 const alternate = {...sources[0], source_url: sources[0].source_url + '?page=2'};
 const result = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0], alternate],
  ...http({pages: {[sources[0].source_url]: page([first]), [alternate.source_url]: page([second])}})});
 assert.equal(result.status, 'HELD');
 assert.equal(result.reason, 'CONFLICTING_SCREENING');
 assert.deepEqual(result.records, []);
}));

test('nhiều trang nguồn: xung đột khi chưa có bản cũ -> HELD, không xuất tệp rỗng', async () => temporary(async root => {
 const second = {...sources[0], source_url: sources[0].source_url + '?page=2'};
 const result = await runCinemaShowtimes({root, now, execute: true, sources: [sources[0], second],
  ...http({pages: {[second.source_url]: page([event('cgv', {offers: {...event().offers, price: '75000'}})])}})});
 assert.equal(result.status, 'HELD');
 assert.equal(result.reason, 'CONFLICTING_SCREENING');
 assert.deepEqual(result.records, []);
 await assert.rejects(readFile(file(root)), {code: 'ENOENT'});
}));

for (const [label, pagesCount, freshCount, expected] of [
 ['còn hơn nửa số suất', 2, 3, 'READY'],
 ['trang lặp che mất suất', 4, 1, 'HELD'],
 ['đúng nửa số suất dù trang lặp', 4, 2, 'READY'],
 ['20 trang cùng một suất', 20, 1, 'HELD']
]) test(`cầu chì suất phân biệt: ${label} -> ${expected}`, async () => temporary(async root => {
 const screenings = ['18:30', '19:00', '20:00', '21:00'].map(time => event('cgv', {startDate: `2026-11-17T${time}:00+07:00`}));
 await runCinemaShowtimes({root, now, execute: true, sources: [sources[0]],
  ...http({pages: {[sources[0].source_url]: page(screenings)}})});
 const before = await readFile(file(root), 'utf8');
 const repeated = Array.from({length: pagesCount}, (_, index) => ({...sources[0], source_url: sources[0].source_url + '?page=' + index}));
 const pages = Object.fromEntries(repeated.map(source => [source.source_url, page(screenings.slice(0, freshCount))]));
 const result = await runCinemaShowtimes({root, now, execute: true, sources: repeated, ...http({pages})});
 assert.equal(result.status, expected);
 if (expected === 'HELD') {
  assert.equal(result.reason, 'ROW_COUNT_DROPPED_OVER_HALF');
  assert.equal(await readFile(file(root), 'utf8'), before);
  assert.deepEqual(result.records, JSON.parse(before).records);
 } else {
  assert.deepEqual(result.records.map(row => row.showtimes[0]), screenings.slice(0, freshCount).map(row => new Date(row.startDate).toISOString()));
  assert.deepEqual(JSON.parse(await readFile(file(root), 'utf8')), result);
 }
}));
