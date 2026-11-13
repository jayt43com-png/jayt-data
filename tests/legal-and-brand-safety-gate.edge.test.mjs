import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as safety from '../lib/legal-and-brand-safety-gate.mjs';

const config = {exaggerated: ['cheap'], counterfeit: ['fake'], restricted: ['vape'], brands: {}, officialRetailerDomains: [], officialPriceReferences: []};
const options = {now: 0, config};
const sourceUrl = new URL('../lib/legal-and-brand-safety-gate.mjs', import.meta.url);

async function mutant(before, after) {
 let source = await readFile(sourceUrl, 'utf8');
 assert.ok(source.includes(before), 'mutation target exists');
 source = source.replace(before, after)
  .replace("'../config/brand-safety-rules.json'", JSON.stringify(new URL('../config/brand-safety-rules.json', sourceUrl).href))
  .replace("'./data-window.mjs'", JSON.stringify(new URL('./data-window.mjs', sourceUrl).href));
 return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('cleanSafetyCopy: text and boundary values', () => {
 assert.equal(safety.cleanSafetyCopy('cheap item', config), 'item');
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER, {}, []]) assert.deepEqual(safety.cleanSafetyCopy(value, config), value);
 assert.equal(safety.cleanSafetyCopy('cheaply', config), 'cheaply');
 assert.throws(() => safety.cleanSafetyCopy('item', {}));
});

test('legalAndBrandSafetyGate: valid, invalid and clock boundaries', () => {
 assert.equal(safety.legalAndBrandSafetyGate({title: 'item'}, options).eligible, true);
 for (const row of [null, 0, -1, Number.MAX_SAFE_INTEGER, '', [], 'item']) assert.equal(safety.legalAndBrandSafetyGate(row, options).eligible, false);
 assert.equal(safety.legalAndBrandSafetyGate({title: 'fake'}, options).reason, 'COUNTERFEIT_SIGNAL');
 assert.equal(safety.legalAndBrandSafetyGate({title: 'vape'}, options).reason, 'RESTRICTED_PRODUCT');
 assert.throws(() => safety.legalAndBrandSafetyGate({}, {...options, now: NaN}), /CLOCK_INVALID/);
 assert.equal(safety.legalAndBrandSafetyGate({}, {...options, now: -1}).eligible, true);
 assert.equal(safety.legalAndBrandSafetyGate({}, {...options, now: Number.MAX_SAFE_INTEGER}).eligible, true);
});

test('safetyAudit: timestamps and invalid clocks', () => {
 assert.equal(safety.safetyAudit({now: 0}).checkedAt, '1970-01-01T00:00:00.000Z');
 assert.equal(safety.safetyAudit({now: -1}).checkedAt, '1969-12-31T23:59:59.999Z');
 assert.equal(safety.safetyAudit({now: null}).checked, 0);
 for (const now of [NaN, Number.MAX_SAFE_INTEGER, 'invalid']) assert.throws(() => safety.safetyAudit({now}), RangeError);
 assert.throws(() => safety.safetyAudit(null), TypeError);
});

test('auditSafetyRecord: counts changes and rejects invalid arguments', () => {
 const audit = safety.safetyAudit({now: 0});
 safety.auditSafetyRecord({id: 0, title: 'cheap item'}, audit, options);
 safety.auditSafetyRecord({id: -1, title: 'fake'}, audit, options);
 assert.deepEqual([audit.checked, audit.cleaned, audit.blocked], [2, 1, 1]);
 assert.equal(audit.events[0].id, 0);
 assert.throws(() => safety.auditSafetyRecord({}, null, options), TypeError);
 assert.throws(() => safety.auditSafetyRecord(null, safety.safetyAudit({now: 0}), options), TypeError);
});

test('gateSafetyInput: nested containers, empty and wrong inputs', () => {
 const result = safety.gateSafetyInput({rows: [{id: 0, title: 'item'}, {id: -1, title: 'fake'}, {id: Number.MAX_SAFE_INTEGER, title: 'cheap item'}]}, options);
 assert.deepEqual(result.input.rows.map(row => row.id), [0, Number.MAX_SAFE_INTEGER]);
 assert.equal(result.input.rows[1].title, 'item');
 assert.deepEqual(safety.gateSafetyInput(null, options).input, {});
 for (const value of ['', 0, -1]) assert.equal(safety.gateSafetyInput(value, options).input, value);
 assert.deepEqual(safety.gateSafetyInput([], options).input, []);
 assert.equal(safety.gateSafetyInput('wrong', options).input, 'wrong');
 assert.throws(() => safety.gateSafetyInput({}, {brandPriceReferences: 1}), TypeError);
 assert.throws(() => safety.gateSafetyInput({}, {brandPriceReferences: {}}), TypeError);
});

test('writeSafetyAudit: persistence, append and invalid paths', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'safety-edge-'));
 try {
  const file = join(dir, 'audit.json');
  const first = safety.safetyAudit({now: 0});
  first.checked = 0;
  await safety.writeSafetyAudit(first, file);
  const second = safety.safetyAudit({now: -1});
  second.checked = Number.MAX_SAFE_INTEGER;
  assert.equal((await safety.writeSafetyAudit(second, file)).checked, Number.MAX_SAFE_INTEGER);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).checked, Number.MAX_SAFE_INTEGER);
  second.checked = -1;
  assert.equal((await safety.writeSafetyAudit(second, file, {append: false})).checked, -1);
  await assert.rejects(safety.writeSafetyAudit(null, file, {append: false}), TypeError);
  await assert.rejects(safety.writeSafetyAudit({}, null), TypeError);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('mutation: each exported function is caught by its contract', async () => {
 let m = await mutant("if (typeof value !== 'string') return value;", "if (typeof value !== 'string') return null;");
 assert.throws(() => assert.equal(m.cleanSafetyCopy(0, config), 0), assert.AssertionError);
 m = await mutant("return {eligible: true, reason: null, record, changes};", "return {eligible: false, reason: null, record, changes};");
 assert.throws(() => assert.equal(m.legalAndBrandSafetyGate({}, options).eligible, true), assert.AssertionError);
 m = await mutant('checked: 0, blocked: 0, cleaned: 0', 'checked: 1, blocked: 0, cleaned: 0');
 assert.throws(() => assert.equal(m.safetyAudit({now: 0}).checked, 0), assert.AssertionError);
 m = await mutant('audit.checked++;', 'audit.checked--;');
 assert.throws(() => { const a = m.safetyAudit({now: 0}); m.auditSafetyRecord({}, a, options); assert.equal(a.checked, 1); }, assert.AssertionError);
 m = await mutant('return {input: prune(visited) ?? {}, audit};', 'return {input: {}, audit};');
 assert.throws(() => assert.deepEqual(m.gateSafetyInput({rows: []}, options).input, {rows: []}), assert.AssertionError);
 m = await mutant('return data;\n}', 'return audit;\n}');
 const dir = await mkdtemp(join(tmpdir(), 'safety-mutant-'));
 try {
  const file = join(dir, 'audit.json');
  const a = m.safetyAudit({now: 0}); a.checked = 1;
  await m.writeSafetyAudit(a, file);
  const b = m.safetyAudit({now: 0}); b.checked = 1;
  await assert.rejects(async () => assert.equal((await m.writeSafetyAudit(b, file)).checked, 2), assert.AssertionError);
 } finally { await rm(dir, {recursive: true, force: true}); }
});
