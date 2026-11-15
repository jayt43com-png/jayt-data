import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotFetch} from '../src/snapshot.js';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const hour = 3600000;
const request = () => new Request('https://jayt.local/studio-api/snapshot');
const events = data => data.shelves.find(s => s.id === 'danang-events').items;
async function prepared(dated = true) {
 const input = await snapshotSample();
 if (dated) Object.assign(input.entertainment.events[0], {
  starts_at: new Date(now - hour).toISOString(), ends_at: new Date(now + hour).toISOString()
 });
 const data = buildSnapshot(input, {now, allowFixtures: true});
 data.fixtureOnly = false;
 return {data, routes: input.links, now};
}

test('API nhãn sự kiện: ngày hợp lệ -> trả nhãn và không phát link fixture', async () => {
 const options = await prepared();
 const response = await snapshotFetch(request(), options);
 assert.equal(response.status, 200);
 const item = events(await response.json())[0];
 assert.equal(item.event_date_label, 'Hôm nay');
 assert.equal(item.goPath, null);
});
test('API nhãn sự kiện: thiếu ngày -> không bịa nhãn', async () => {
 const response = await snapshotFetch(request(), await prepared(false));
 assert.equal(response.status, 200);
 assert.equal(Object.hasOwn(events(await response.json())[0], 'event_date_label'), false);
});
test('API nhãn sự kiện: đúng hạn thẻ -> không trả thẻ hết hạn', async () => {
 const options = await prepared(), item = events(options.data)[0];
 const response = await snapshotFetch(request(), {...options, now: Date.parse(item.expiresAt)});
 assert.equal(response.status, 200);
 assert.ok(events(await response.json()).every(row => row.id !== item.id));
});
test('API nhãn sự kiện: nhiều thẻ thiếu nhãn -> giữ nhãn thẻ sau cùng', async () => {
 const options = await prepared(), shelf = options.data.shelves.find(s => s.id === 'danang-events');
 const item = shelf.items[0], withoutLabel = {...item};
 delete withoutLabel.event_date_label;
 shelf.items = [...Array.from({length: 30}, (_, i) => ({...withoutLabel, id: `TESTONLY-event-${i}`})), item];
 const response = await snapshotFetch(request(), options);
 assert.equal(response.status, 200);
 const rows = events(await response.json());
 assert.equal(rows.find(row => row.id === item.id).event_date_label, 'Hôm nay');
 assert.ok(rows.filter(row => row.id !== item.id).every(row => !Object.hasOwn(row, 'event_date_label')));
});
