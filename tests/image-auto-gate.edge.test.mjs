import test from 'node:test';
import assert from 'node:assert/strict';
import {AUTO_OWNER, gateAutoImages} from '../lib/image-auto-gate.mjs';

const now = Date.parse('2026-11-09T01:00:00Z');
function sample() {
 const item = {id: 'cafe:1', kind: 'cafe'};
 const candidate = {url: 'https://upload.wikimedia.org/photo.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo',
  observedAt: new Date(now).toISOString(), aiGenerated: false, provider: 'commons', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  creator: 'Nguyễn An', title: 'Quán cà phê', subjectId: item.id, mediaType: 'photograph', allowedHosts: ['upload.wikimedia.org']};
 const image = {id: 'image:1', owner: AUTO_OWNER, itemId: item.id, kind: item.kind, candidate, imageUrl: candidate.url, url: candidate.url,
  aiGenerated: false, fixtureOnly: false, publication: 'READY', attributionDisplay: 'info-icon',
  quality: {httpStatus: 200, width: 300, height: 300, contentHash: 'a'.repeat(64), measurement: 'LOCAL_PIXELS', topBandRatio: 0, whiteRatio: 0}};
 return {input: {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [item]}, registry: {schema: 'jayt-image-registry-v1', images: [image]}};
}
function gate(s) { return gateAutoImages(s.registry, s.input, {now}); }
function held(s, reason) { const result = gate(s); assert.equal(result.status, 'HELD'); assert.equal(result.failures[0].reason, reason); }

test('ảnh hợp lệ: đủ nguồn và kích thước tối thiểu -> PASS', () => {
 const result = gate(sample());
 assert.deepEqual(result, {status: 'PASS', checked: 1, publication: 'READY', failures: []});
});
test('nguồn ảnh: thiếu thời gian hoặc ở tương lai -> HELD', () => {
 for (const observedAt of [undefined, new Date(now + 1).toISOString()]) {
  const s = sample(); s.registry.images[0].candidate.observedAt = observedAt; held(s, 'IMAGE_PROVENANCE_INVALID');
 }
});
test('nguồn ảnh: đúng 30 ngày được nhận, quá một mili giây bị giữ', () => {
 const s = sample(); const candidate = s.registry.images[0].candidate;
 candidate.observedAt = new Date(now - 30 * 86400000).toISOString(); assert.equal(gate(s).status, 'PASS');
 candidate.observedAt = new Date(now - 30 * 86400000 - 1).toISOString(); held(s, 'IMAGE_PROVENANCE_INVALID');
});
test('quyền ảnh: thiếu tác giả hoặc sai đối tượng -> HELD', () => {
 for (const change of [{creator: ''}, {subjectId: 'cafe:2'}, {mediaType: 'illustration'}]) {
  const s = sample(); Object.assign(s.registry.images[0].candidate, change); held(s, 'IMAGE_CC_RIGHTS_OR_SUBJECT_REQUIRED');
 }
});
test('chất lượng: sát ngưỡng được nhận, đúng ngưỡng trắng hoặc dải trên bị giữ', () => {
 const s = sample(); const q = s.registry.images[0].quality;
 q.whiteRatio = 0.979; q.topBandRatio = 0.034; assert.equal(gate(s).status, 'PASS');
 q.whiteRatio = 0.98; held(s, 'IMAGE_QUALITY_OR_ATTRIBUTION_INVALID');
 q.whiteRatio = 0.979; q.topBandRatio = 0.035; held(s, 'IMAGE_QUALITY_OR_ATTRIBUTION_INVALID');
 q.topBandRatio = 0.034; q.width = 299; held(s, 'IMAGE_QUALITY_OR_ATTRIBUTION_INVALID');
});
test('bản ghi: thiếu hoặc trùng ảnh tự động -> HELD', () => {
 const s = sample(); const image = s.registry.images[0];
 s.registry.images = []; held(s, 'IMAGE_RECORD_MISSING_OR_DUPLICATE');
 s.registry.images = [image, structuredClone(image)]; held(s, 'IMAGE_RECORD_MISSING_OR_DUPLICATE');
});
test('đầu vào: rỗng, trùng khóa hoặc vượt 2000 mục -> HELD', () => {
 const s = sample(); const item = s.input.items[0];
 for (const items of [[], [item, {...item}], Array.from({length: 2001}, (_, i) => ({id: `cafe:${i}`, kind: 'cafe'}))]) {
  s.input.items = items; held(s, 'IMAGE_HARVEST_SCHEMA_INVALID');
 }
});
test('tải đầy: 2000 mục thiếu ảnh -> giữ từng mục và vẫn xử lý mục cuối', () => {
 const s = sample(); s.input.items = Array.from({length: 2000}, (_, i) => ({id: `cafe:${i}`, kind: 'cafe'})); s.registry.images = [];
 const result = gate(s); assert.equal(result.status, 'HELD'); assert.equal(result.checked, s.input.items.length);
 assert.equal(result.failures.length, s.input.items.length); assert.deepEqual(result.failures.at(-1), {id: 'cafe:1999', reason: 'IMAGE_RECORD_MISSING_OR_DUPLICATE'});
});
