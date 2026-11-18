import test from 'node:test';
import assert from 'node:assert/strict';
import { commonsFileFromOsm } from '../lib/commons-venue-image.mjs';
import { filterCommonsImages } from '../lib/commons-media-license.mjs';

const claim = (value, rank = 'normal') => ({ rank, mainsnak: { snaktype: 'value', datavalue: { type: 'string', value } } });
const entity = (...claims) => ({ claims: { P18: claims } });

test('tên tệp: phần tên rỗng trước đuôi -> loại', () => {
  for (const value of ['File:.jpg', 'File:  .png']) assert.equal(commonsFileFromOsm({ wikimedia_commons: value }), null);
  assert.deepEqual(commonsFileFromOsm({ wikimedia_commons: 'File:A.jpg' }), { file: 'File:A.jpg', source: 'osm-tag' });
});

test('OSM: thẻ File hợp lệ được ưu tiên', () => assert.deepEqual(commonsFileFromOsm({ wikimedia_commons: 'File:Da Nang.jpg' }, entity(claim('Other.jpg'))), { file: 'File:Da Nang.jpg', source: 'osm-tag' }));
test('OSM: đường dẫn và tên giả bị từ chối', () => { for (const value of ['https://commons.wikimedia.org/File:A.jpg', 'Category:A', 'File:', 'File:fake', 'File:../A.jpg']) assert.equal(commonsFileFromOsm({ wikimedia_commons: value }), null); });
test('OSM: không đoán ảnh từ tên địa điểm', () => assert.equal(commonsFileFromOsm({ name: 'Da Nang Cinema' }), null));
test('P18: tên tệp được thêm namespace', () => assert.deepEqual(commonsFileFromOsm({}, entity(claim('Đà Nẵng.jpg'))), { file: 'File:Đà Nẵng.jpg', source: 'wikidata-p18' }));
test('P18: preferred được chọn trước normal', () => assert.deepEqual(commonsFileFromOsm({}, entity(claim('Normal.jpg'), claim('Preferred.png', 'preferred'))), { file: 'File:Preferred.png', source: 'wikidata-p18' }));
test('P18: chọn preferred hợp lệ đầu tiên', () => assert.deepEqual(commonsFileFromOsm({}, entity(claim('bad/path.jpg', 'preferred'), claim('First.jpg', 'preferred'), claim('Second.jpg', 'preferred'))), { file: 'File:First.jpg', source: 'wikidata-p18' }));
test('P18: bỏ giá trị lỗi và deprecated', () => assert.equal(commonsFileFromOsm({}, entity(claim('Old.jpg', 'deprecated'), { mainsnak: { snaktype: 'novalue' } }, claim('https://x/A.jpg'))), null));
test('P18: thẻ OSM sai cho phép dùng P18', () => assert.deepEqual(commonsFileFromOsm({ wikimedia_commons: 'Category:Venue' }, entity(claim('Venue.jpg'))), { file: 'File:Venue.jpg', source: 'wikidata-p18' }));
test('thiếu cả hai: trả null kể cả đầu vào rỗng', () => { for (const input of [undefined, null, {}, { claims: { P18: [] } }]) assert.equal(commonsFileFromOsm(null, input), null); });
test('ảnh AI: từ chối tên có dấu hiệu AI', () => assert.equal(commonsFileFromOsm({ wikimedia_commons: 'File:AI-generated venue.jpg' }), null));
test('giấy phép: kết quả có thể dùng cùng bộ lọc Commons', () => { const result = commonsFileFromOsm({ wikimedia_commons: 'File:Venue.jpg' }); assert.equal(result.file, 'File:Venue.jpg'); assert.equal(filterCommonsImages([{ url: 'https://example.org/image', descriptionurl: 'https://example.org/file', extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, Artist: { value: 'Author' } } }]).length, 1); });
