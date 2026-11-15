import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedByRobots, parseEventFeed } from '../lib/public-feeds.mjs';

// Offline source material, kept here to respect this item's two-file scope.
const fixture = {source: 'fixture', observed_at: '2026-11-15T08:00:00+07:00',
  event: {'@type': 'Event', name: 'Đêm nhạc Đà Nẵng', location: {name: 'Nhà hát'},
    startDate: '2026-11-15T12:00:00Z', url: 'https://example.com/event?lang=vi'}};
const jsonFeed = changes => JSON.stringify({...fixture.event, ...changes});
const feeds = {
  'json-ld': jsonFeed(),
  rss: '<rss><item><title>Đêm nhạc</title><location>Nhà hát</location><startDate>2026-11-15T12:00:00Z</startDate><link>https://example.com/event</link></item></rss>',
  atom: '<feed><entry><title>Đêm nhạc</title><location>Nhà hát</location><start>2026-11-15T12:00:00Z</start><link href="https://example.com/event"/></entry></feed>',
  ics: 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Đêm nhạc\nLOCATION:Nhà hát\nDTSTART:20261115T120000Z\nURL:https://example.com/event\nEND:VEVENT\nEND:VCALENDAR',
};

for (const [label, robots, path, allowed] of [
  ['nhóm wildcard sau nhóm riêng', 'User-agent: Other\nDisallow: /\nUser-agent: *\nDisallow: /private', '/event', true],
  ['directive khác đóng nhóm agent', 'User-agent: *\nCrawl-delay: 1\nUser-agent: Other\nDisallow: /', '/event', true],
  ['gộp hai nhóm wildcard', 'User-agent: *\nDisallow: /private\nUser-agent: Other\nDisallow: /\nUser-agent: *\nDisallow: /event', '/event', false],
  ['allow thắng khi bằng độ dài', 'User-agent: *\nAllow: /event\nDisallow: /event', '/event', true],
  ['URL đầy đủ và query', 'User-agent: *\nDisallow: /event?private=', 'https://example.com/event?private=1#top', false],
  ['ký tự percent tương đương', 'User-agent: *\nDisallow: /private', '/%70rivate', false],
  ['dấu slash mã hóa không tương đương', 'User-agent: *\nDisallow: /private/', '/private%2Fevent', true],
  ['đường dẫn tiếng Việt', 'User-agent: *\nDisallow: /sự-kiện', '/s%E1%BB%B1-ki%E1%BB%87n', false],
  ['quy tắc rỗng', 'User-agent: *\nDisallow:', '/', true],
  ['robots rỗng', '', '/event', true],
  ['đường dẫn sai', '', 'event', false],
  ['protocol sai', '', 'ftp://example.com/event', false],
]) test(`robots: ${label} -> ${allowed}`, () => {
  assert.equal(isAllowedByRobots(robots, path), allowed);
});

for (const kind of ['json-ld', 'rss', 'atom', 'ics']) {
  test(`robots trước parse ${kind}: URL cấm, thiếu robots và biên -> không đọc nội dung`, t => {
    const parse = t.mock.method(JSON, 'parse');
    const robotsTxt = 'User-agent: *\nDisallow: /blocked';
    for (const sourceUrl of ['https://example.com/blocked', 'https://example.com/blocked?q=1', 'https://example.com/%62locked']) {
      assert.deepEqual(parseEventFeed(feeds[kind], kind, {robotsTxt, sourceUrl}), []);
    }
    assert.deepEqual(parseEventFeed(feeds[kind], kind, {sourceUrl: 'https://example.com/open'}), []);
    assert.deepEqual(parseEventFeed(feeds[kind], kind, {robotsTxt}), []);
    assert.equal(parse.mock.callCount(), 0);
    const rows = parseEventFeed(feeds[kind], kind, {robotsTxt, sourceUrl: 'https://example.com/open'});
    assert.equal(rows[0].start_time, '2026-11-15T19:00:00+07:00');
    assert.deepEqual(rows, parseEventFeed(feeds[kind], kind));
  });
}

test('robots trước parse: URL được phép -> sự kiện có đúng năm trường', () => {
  const rows = parseEventFeed(jsonFeed(), 'json-ld', {robotsTxt: 'User-agent: *\nDisallow: /blocked', sourceUrl: 'https://example.com/open'});
  assert.deepEqual(rows, [{title: fixture.event.name, venue_name: 'Nhà hát', start_time: '2026-11-15T19:00:00+07:00', end_time: null, source_url: fixture.event.url}]);
});

for (const [value, expected] of [
  ['2026-11-15T12:00:00Z', '2026-11-15T19:00:00+07:00'],
  ['2026-11-15T19:00', '2026-11-15T19:00:00+07:00'],
  ['2026-11-15T19:00:00+07:00', '2026-11-15T19:00:00+07:00'],
  ['2026-11-15T23:30:00-05:00', '2026-11-16T11:30:00+07:00'],
  ['2024-02-29', '2024-02-29T00:00:00+07:00'],
  ['2026-12-31T23:30:00Z', '2027-01-01T06:30:00+07:00'],
]) test(`thời gian: ${value} -> ${expected}`, () => {
  const [row] = parseEventFeed(jsonFeed({startDate: value}), 'json-ld');
  assert.equal(row.start_time, expected);
  assert.equal(Date.parse(row.start_time), Date.parse(expected));
});

for (const changes of [
  {name: '  '}, {name: 4}, {url: ''}, {url: 'javascript:alert(1)'},
  {startDate: null}, {startDate: '2026-02-29T19:00:00+07:00'},
  {startDate: '2026-04-31'}, {startDate: '2026-11-15T24:00:00+07:00'},
  {startDate: 'November 15 2026'}, {endDate: 'not a date'},
  {endDate: '2026-11-15T11:59:59Z'},
]) test(`bản ghi: ${JSON.stringify(changes)} -> loại và giữ hàng hợp lệ sau`, () => {
  assert.deepEqual(parseEventFeed(JSON.stringify([{...fixture.event, ...changes}, fixture.event]), 'json-ld'), parseEventFeed(jsonFeed(), 'json-ld'));
});

test('JSON-LD: script hỏng, kiểu đầy đủ, vị trí dạng chuỗi và ảnh -> chỉ metadata gốc', () => {
  const text = `<script type="application/ld+json">{</script><script type='application/ld+json'>${JSON.stringify({'@graph': [{...fixture.event, '@type': ['Thing', 'https://schema.org/ScreeningEvent'], location: 'Rạp Đà Nẵng', image: 'https://example.com/poster.jpg'}]})}</script>`;
  const rows = parseEventFeed(text, 'jsonld');
  assert.equal(rows[0].venue_name, 'Rạp Đà Nẵng');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['end_time', 'source_url', 'start_time', 'title', 'venue_name']);
  assert.equal(rows[0].source_url, fixture.event.url);
});

test('RSS/Atom: chọn link alternate, CDATA, Unicode và entity lỗi -> không đổi nguồn', () => {
  const atom = '<feed><entry><title><![CDATA[Đêm &amp; nhạc]]></title><start>2026-11-15T19:00</start><link rel="self" href="https://example.com/api"/><link rel="enclosure" href="https://example.com/poster.jpg"/><link rel="alternate" href="https://example.com/event?a=1&amp;b=2"/></entry></feed>';
  assert.deepEqual(parseEventFeed(atom, 'atom'), [{title: 'Đêm &amp; nhạc', venue_name: '', start_time: '2026-11-15T19:00:00+07:00', end_time: null, source_url: 'https://example.com/event?a=1&b=2'}]);
  const rss = '<rss><item><title>Nhạc &#x110; &AMP; &#999999999;</title><ev:startDate>2026-11-15T12:00Z</ev:startDate><link>https://example.com/event</link></item></rss>';
  assert.equal(parseEventFeed(rss, 'rss')[0].title, 'Nhạc Đ & &#999999999;');
  assert.deepEqual(parseEventFeed('<rss><item><title>Chỉ ngày đăng</title><pubDate>Sun, 15 Nov 2026 12:00:00 GMT</pubDate><link>https://example.com/event</link></item></rss>', 'rss'), []);
});

test('ICS: TZID Việt Nam, UTC, ngày đơn và múi giờ lạ -> giờ đúng hoặc loại', () => {
  const calendar = (start, end = '') => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Đêm nhạc\\, phim\nLOCATION:Rạp\\; Đà Nẵng\n${start}\n${end}\nURL:https://example.com/event\nEND:VEVENT\nEND:VCALENDAR`;
  for (const start of ['DTSTART;TZID=Asia/Ho_Chi_Minh:20261115T190000', 'DTSTART;TZID=Asia/Saigon:20261115T190000', 'DTSTART;TZID=UTC:20261115T120000', 'DTSTART:20261115T120000Z']) {
    const [row] = parseEventFeed(calendar(start), 'ics');
    assert.equal(row.start_time, '2026-11-15T19:00:00+07:00');
    assert.equal(row.title, 'Đêm nhạc, phim');
    assert.equal(row.venue_name, 'Rạp; Đà Nẵng');
  }
  assert.equal(parseEventFeed(calendar('DTSTART;VALUE=DATE:20261115'), 'ics')[0].start_time, '2026-11-15T00:00:00+07:00');
  assert.deepEqual(parseEventFeed(calendar('DTSTART;TZID=Unknown/Zone:20261115T190000'), 'ics'), []);
  assert.deepEqual(parseEventFeed(calendar('DTSTART:20260230T190000'), 'ics'), []);
  assert.deepEqual(parseEventFeed(calendar('DTSTART:20261115T190000', 'DTEND:20261115T185959'), 'ics'), []);
});

test('lô dữ liệu: rỗng, tất cả lỗi và nhiều hàng lỗi -> hàng cuối vẫn được xử lý', () => {
  assert.deepEqual(parseEventFeed(null, 'json-ld'), []);
  assert.deepEqual(parseEventFeed(jsonFeed(), 'unknown'), []);
  const invalid = Array.from({length: 300}, () => ({...fixture.event, name: null}));
  assert.deepEqual(parseEventFeed(JSON.stringify(invalid), 'json-ld'), []);
  assert.deepEqual(parseEventFeed(JSON.stringify([...invalid, fixture.event]), 'json-ld'), parseEventFeed(jsonFeed(), 'json-ld'));
});

test('robots: quy tắc cấm và ngoại lệ theo độ dài', () => {
  const robots = 'User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /film/*.ics$';
  assert.equal(isAllowedByRobots(robots, '/private/a'), false);
  assert.equal(isAllowedByRobots(robots, '/private/open'), true);
  assert.equal(isAllowedByRobots(robots, '/film/a.ics'), false);
  assert.equal(isAllowedByRobots(robots, '/film/a.ics?q=1'), true);
  assert.equal(isAllowedByRobots(null, '/'), false);
});

test('robots: chỉ parse đường dẫn được phép', () => {
  const robots = 'User-agent: *\nDisallow: /blocked';
  const feed = JSON.stringify({ '@type': 'Event', name: 'Phim', startDate: '2026-11-15T12:00:00Z', url: 'https://example.com/a' });
  const read = path => isAllowedByRobots(robots, path) ? parseEventFeed(feed, 'json-ld') : [];
  assert.deepEqual(read('/blocked'), []);
  assert.equal(read('/open')[0].start_time, '2026-11-15T19:00:00+07:00');
});

test('JSON-LD: sự kiện hợp lệ, thiếu nguồn, loại khác và mảng rỗng', () => {
  const event = { '@type': 'ScreeningEvent', name: 'Chiếu phim', location: { name: 'Rạp' }, startDate: '2026-11-15T19:30:00+07:00', endDate: '2026-11-15T21:00:00+07:00', url: 'https://example.com/film' };
  const rows = parseEventFeed(JSON.stringify({ '@graph': [event, { ...event, url: '' }, { ...event, '@type': 'Place' }] }), 'json-ld');
  assert.deepEqual(rows, [{ title: 'Chiếu phim', venue_name: 'Rạp', start_time: '2026-11-15T19:30:00+07:00', end_time: '2026-11-15T21:00:00+07:00', source_url: 'https://example.com/film' }]);
  assert.deepEqual(parseEventFeed('[]', 'json-ld'), []);
  assert.deepEqual(parseEventFeed('{', 'json-ld'), []);
});

test('RSS và Atom: giữ URL gốc và bỏ sự kiện thiếu giờ', () => {
  const rss = '<rss><item><title>Nhạc &amp; phim</title><location>Rạp</location><startDate>2026-11-15T12:00:00Z</startDate><link>https://example.com/show</link></item><item><title>Thiếu giờ</title><link>https://example.com/x</link></item></rss>';
  assert.equal(parseEventFeed(rss, 'rss')[0].start_time, '2026-11-15T19:00:00+07:00');
  assert.equal(parseEventFeed(rss, 'rss').length, 1);
  const atom = '<feed><entry><title>Phim</title><start>2026-11-15T19:00:00+07:00</start><link href="https://example.com/event"/></entry></feed>';
  assert.equal(parseEventFeed(atom, 'atom')[0].source_url, 'https://example.com/event');
  assert.deepEqual(parseEventFeed('<feed/>', 'atom'), []);
});

test('ICS: giờ UTC, dòng nối và bản ghi lỗi', () => {
  const feed = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Phim\r\n  hay\r\nLOCATION:Rạp\r\nDTSTART:20261115T120000Z\r\nDTEND:20261115T140000Z\r\nURL:https://example.com/film\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Thiếu giờ\r\nURL:https://example.com/x\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const rows = parseEventFeed(feed, 'ics');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Phim hay');
  assert.equal(rows[0].start_time, '2026-11-15T19:00:00+07:00');
  assert.equal(rows[0].end_time, '2026-11-15T21:00:00+07:00');
  assert.deepEqual(parseEventFeed('', 'ics'), []);
});
