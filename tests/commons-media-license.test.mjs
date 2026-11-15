import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCommonsImages } from '../lib/commons-media-license.mjs';

const fixture = (license, extra = {}) => ({
  url: 'https://upload.wikimedia.org/example.jpg',
  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
  extmetadata: { LicenseShortName: { value: license }, Artist: { value: 'Nguyễn An' } },
  source: 'fixture', observed_at: '2026-11-15T00:00:00Z', ...extra
});

test('giấy phép: CC0 và miền công cộng -> đủ bốn trường', () => {
  for (const license of ['CC0', 'CC0 1.0', 'Public Domain', 'CC BY 4.0', 'CC BY-SA 4.0']) {
    assert.deepEqual(filterCommonsImages([fixture(license)]), [{ image_url: 'https://upload.wikimedia.org/example.jpg', license, artist_clean: 'Nguyễn An', source_url: 'https://commons.wikimedia.org/wiki/File:Example.jpg' }]);
  }
});
test('ghi công: CC BY-SA có HTML -> chữ sạch', () => {
  const item = fixture('CC BY-SA 4.0');
  item.extmetadata.Artist.value = '<a href="/wiki/User:A">Nguyễn &amp; An</a>';
  assert.equal(filterCommonsImages([item])[0].artist_clean, 'Nguyễn & An');
  item.extmetadata.Artist.value = '<!-- note --><style>.hidden{}</style><script>alert(1)</script><b>Nguy&#7877;n</b>&nbsp;An';
  assert.equal(filterCommonsImages([item])[0].artist_clean, 'Nguyễn An');
  item.extmetadata.Artist.value = '<span>Nguyễn</span><br>&#x26; An &#x110000; &#55296;';
  assert.equal(filterCommonsImages([item])[0].artist_clean, 'Nguyễn & An');
  for (const value of ['', '  ', null, 42, '<span></span>', '<script>alert(1)</script>']) {
    item.extmetadata.Artist = { value };
    assert.deepEqual(filterCommonsImages([item]), []);
  }
  assert.deepEqual(filterCommonsImages([fixture('CC BY-SA', { descriptionurl: '' })]), []);
  assert.deepEqual(filterCommonsImages([fixture('CC BY-SA', { url: '' })]), []);
});
test('giấy phép: NC, ND và fair use -> loại', () => {
  assert.deepEqual(filterCommonsImages(['CC BY-NC 4.0', 'CC BY-ND 4.0', 'CC BY-NC-SA 4.0', 'CC BY-SA-ND 4.0', 'Fair use'].map(x => fixture(x))), []);
  const good = fixture('CC0');
  const mixed = [fixture('CC BY-NC 4.0'), good, fixture('Fair use')];
  const original = structuredClone(mixed);
  assert.deepEqual(filterCommonsImages(mixed), filterCommonsImages([good]));
  assert.deepEqual(mixed, original);
});
test('giấy phép: thiếu hoặc sai -> loại', () => {
  assert.deepEqual(filterCommonsImages([fixture(''), fixture('CC BY 4.0 extra'), null]), []);
  assert.deepEqual(filterCommonsImages([fixture(42), fixture({ value: 'CC0' })]), []);
  assert.deepEqual(filterCommonsImages([]), []);
  assert.deepEqual(filterCommonsImages(null), []);
  assert.deepEqual(filterCommonsImages([fixture('CC0', { extmetadata: {} }), fixture('CC0', { extmetadata: null })]), []);
  assert.deepEqual(filterCommonsImages([...Array(1000).fill(null), fixture('CC0')]), filterCommonsImages([fixture('CC0')]));
});
test('danh mục: AI-generated -> loại ngay cả khi giấy phép hợp lệ', () => {
  const tagged = fixture('CC0');
  tagged.extmetadata.Categories = { value: 'Da Nang|AI-generated images' };
  assert.deepEqual(filterCommonsImages([tagged, fixture('CC0', { categories: [{ title: 'Category:AI generated art' }] })]), []);
  assert.equal(filterCommonsImages(Array.from({ length: 30 }, () => tagged)).length, 0);
});
