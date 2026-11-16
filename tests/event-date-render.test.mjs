import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {renderSnapshot, loadSnapshot} from '../snapshot-render-demo.js';
import {interfaceErrors} from '../scripts/snapshot-gate.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const HOUR = 3600000;
class Element {
 constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; }
 append(...children) { this.children.push(...children); }
 replaceChildren(...children) { this.children = children; }
}
const descendants = element => [element, ...element.children.flatMap(descendants)];
async function sample(withDates = true) {
 const input = await snapshotSample();
 if (withDates) Object.assign(input.entertainment.events[0], {
  starts_at: new Date(now - HOUR).toISOString(), ends_at: new Date(now + HOUR).toISOString()
 });
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 // Exercise the presentation of the existing isolated fixture without publishing it.
 snapshot.fixtureOnly = false;
 return snapshot;
}
async function withDocument(run) {
 const previous = globalThis.document, target = new Element('div'), status = new Element('p');
 globalThis.document = {createElement: tag => new Element(tag), visibilityState: 'hidden',
  addEventListener() {}, getElementById: id => id === 'shelves' ? target : status};
 try { await run(target); } finally {
  if (previous === undefined) delete globalThis.document;
  else globalThis.document = previous;
 }
}
function eventCards(snapshot, target) {
 const shelf = snapshot.shelves.find(s => s.id === 'danang-events');
 const section = target.children[snapshot.shelves.indexOf(shelf)];
 return section.children.filter(child => child.tag === 'article');
}

test('event_date_label: tải snapshot đã build -> hiển thị đúng nhãn và giữ link affiliate', async t => {
 const snapshot = await sample(), item = snapshot.shelves.find(s => s.id === 'danang-events').items[0];
 assert.equal(item.event_date_label, 'Hôm nay');
 t.mock.method(Date, 'now', () => now);
 t.mock.method(globalThis, 'fetch', async url => {
  assert.equal(url, '/studio-api/snapshot');
  return {ok: true, json: async () => snapshot};
 });
 await withDocument(async target => {
  await loadSnapshot();
  const card = eventCards(snapshot, target)[0], output = descendants(card);
  assert.equal(output.filter(node => node.textContent === 'Hôm nay').length, 1);
  assert.ok(output.some(node => node.tag === 'p' && node.textContent === item.reason));
  assert.deepEqual(output.filter(node => node.tag === 'a').map(node => node.href), [item.goPath, item.source.goPath]);
  assert.ok(output.filter(node => node.tag === 'a').every(node => node.rel === 'sponsored noopener'));
 });
});

test('event_date_label: thiếu ngày -> không bịa nhãn, giữ lý do thiếu affiliate và nhánh rỗng', async () => {
 const snapshot = await sample(false), shelf = snapshot.shelves.find(s => s.id === 'danang-events');
 const item = shelf.items[0];
 assert.equal(Object.hasOwn(item, 'event_date_label'), false);
 item.status = 'NEEDS_AFFILIATE'; item.goPath = null;
 await withDocument(async target => {
  renderSnapshot(snapshot, target, {now});
  const output = descendants(eventCards(snapshot, target)[0]);
  assert.deepEqual(output.filter(node => node.tag === 'p').map(node => node.textContent), [item.reason]);
  assert.ok(output.some(node => node.tag === 'small' && node.textContent === item.statusReason));
  assert.equal(output.filter(node => node.tag === 'a').length, 0);
  shelf.items = [];
  renderSnapshot(snapshot, target, {now});
  const section = target.children[snapshot.shelves.indexOf(shelf)];
  assert.equal(section.children[1].textContent, shelf.emptyReason ?? 'Dữ liệu đã hết hạn; đang chờ nguồn mới');
 });
});

test('event_date_label: dấu tiếng Việt và đúng hạn cuối -> giữ nguyên chữ rồi loại thẻ hết hạn', async () => {
 const snapshot = await sample(), shelf = snapshot.shelves.find(s => s.id === 'danang-events');
 const item = shelf.items[0];
 item.event_date_label = '30/11–2/12';
 await withDocument(async target => {
  renderSnapshot(snapshot, target, {now: Date.parse(item.expiresAt) - 1});
  assert.ok(descendants(eventCards(snapshot, target)[0]).some(node => node.textContent === '30/11–2/12'));
  renderSnapshot(snapshot, target, {now: Date.parse(item.expiresAt)});
  assert.deepEqual(eventCards(snapshot, target), []);
 });
});

test('event_date_label: nhiều thẻ thiếu nhãn -> vẫn hiển thị nhãn thẻ hợp lệ sau cùng', async () => {
 const snapshot = await sample(), shelf = snapshot.shelves.find(s => s.id === 'danang-events');
 const item = shelf.items[0];
 const withoutLabel = {...item}; delete withoutLabel.event_date_label;
 shelf.items = [...Array.from({length: 120}, (_, i) => ({...withoutLabel, id: `TESTONLY-missing-${i}`})), item];
 await withDocument(async target => {
  renderSnapshot(snapshot, target, {now});
  const output = eventCards(snapshot, target);
  assert.equal(output.length, shelf.items.length);
  assert.deepEqual(output.slice(0, -1).flatMap(card => descendants(card).filter(node => node.textContent === item.event_date_label)), []);
  assert.equal(descendants(output.at(-1)).filter(node => node.textContent === item.event_date_label).length, 1);
 });
});

test('event_date_label: trang tham chiếu nối renderer -> qua cổng giao diện hiện có', async () => {
 const [html, js] = await Promise.all(['snapshot-render-demo.html', 'snapshot-render-demo.js'].map(file => readFile(file, 'utf8')));
 assert.match(html, /src="snapshot-render-demo\.js"/);
 assert.deepEqual(interfaceErrors(html, js), []);
});
