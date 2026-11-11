import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildDailyPicks} from '../lib/daily-picks.mjs';
import {dailyPicksOutbox, reminderOutbox} from '../lib/notification-outbox.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {copyGate, honestyGate} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';
import {generateCopy, copyGateV2} from './copy-engine.mjs';

// Reuse web copy and its evidence, never a separate newsletter wording bank.
export function morningOutbox(input, snapshot, {now = Date.now(), channel} = {}) {
 const hour = new Date(now + 7 * 3600000).getUTCHours();
 if (hour < 6 || hour >= 11 || !snapshot?.copy || !Array.isArray(snapshot.shelves)) return [];
 try {
  if (snapshot.copy.generatedAt !== snapshot.generatedAt) return [];
  const generated = generateCopy(input, {snapshot: structuredClone(snapshot), now: sourceTime(snapshot.generatedAt)});
  const tip = snapshot.copy.tips?.[0];
  if (!tip || JSON.stringify(tip) !== JSON.stringify(generated.tips[0])) return [];
  const publicHero = snapshot.copy.hero;
  if (typeof publicHero === 'string' && (publicHero !== generated.hero || !copyGateV2(publicHero))) return [];
  const hero = typeof publicHero === 'string'
   ? Object.values(generated.blockLeads).find(entry => entry.template === 'lead:morning')
   : publicHero ?? Object.values(snapshot.copy.blockLeads ?? {}).find(entry => entry.template === 'lead:morning');
  if (!Object.values(generated.blockLeads).some(entry => entry.template === 'lead:morning' && JSON.stringify(entry) === JSON.stringify(hero))) return [];
  const options = {snapshot, links: input.links ?? [], now};
  if (!hero || !honestyGate(hero, options) || !honestyGate(tip, options)) return [];
  const item = snapshot.shelves.find(shelf => shelf.id === 'deals')?.items.find(item => item.status === 'AVAILABLE' &&
   Number.isSafeInteger(item.priceVnd) && item.priceVnd > 0 && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(item.goPath));
  if (!item) return [];
  const source = {shelfId: 'deals', itemId: item.id, ...item.source};
  const expiresAt = new Date(Math.min(sourceTime(hero.expiresAt), sourceTime(tip.expiresAt), sourceTime(item.expiresAt))).toISOString();
  const entry = (template, values) => ({id: 'morning:' + template, template, variant: 0, values,
   text: renderCopy(template, 0, values), sources: [source], checkedAt: item.source.checkedAt, expiresAt});
  const title = entry('swipe:title', {title: item.title});
  const price = entry('swipe:price', {price: new Intl.NumberFormat('vi-VN').format(item.priceVnd) + 'đ'});
  if (![title, price].every(entry => honestyGate(entry, options))) return [];
  const lines = [typeof publicHero === 'string' ? publicHero : hero.text, tip.text, title.text + ' · ' + price.text];
  if (!lines.every(line => copyGate(line) && copyGateV2(line, 650) && !/[\u2028\u2029]/u.test(line))) return [];
  const page = {...buildDailyPicks(input, {now}).page, validUntil: expiresAt,
   publication: snapshot.fixtureOnly !== false || input.fixtureOnly === true ? 'HELD_FIXTURE' : 'READY_OFFLINE',
   deal: {id: item.id, kind: 'deal', platform: item.platform, title: item.title, priceVnd: item.priceVnd,
    source: item.source, sourceLabel: item.source.label, observedAt: item.source.checkedAt,
    expiresAt: item.expiresAt, validUntil: expiresAt, reason: price.text,
    href: 'https://jayt43.com' + item.goPath, sourceUrl: 'https://jayt43.com' + item.goPath}};
  // No configured sender still leaves durable pending work for both channels.
  return (channel ? [channel] : ['telegram', 'zalo']).flatMap(channel => dailyPicksOutbox({page, markdown: lines.join('\n')}, {channel, now}));
 } catch { return []; }
}

// Local file or cloud input; files require an explicit output prefix. No sender.
export async function runDailyPicks(inputFile, prefix, {now = Date.now(), channel, snapshot} = {}) {
 const input = typeof inputFile === 'string' ? JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, '')) : inputFile;
 const result = buildDailyPicks(input, {now});
 const outbox = [...morningOutbox(input, snapshot ?? input.snapshot, {channel, now}),
  ...(channel ? reminderOutbox(input, input.subscriptions ?? [], {channel, now, existing: input.existingOutbox ?? []}) : [])];
 if (prefix) {
  await writeFile(prefix + '.json', JSON.stringify(result.page, null, 2) + '\n', 'utf8');
  await writeFile(prefix + '.md', result.markdown, 'utf8');
  await writeFile(prefix + '.outbox.json', JSON.stringify(outbox, null, 2) + '\n', 'utf8');
 }
 return {day: result.page.day, publication: result.page.publication, pending: outbox.length,
  missing: result.diagnostics.missing, rejected: result.diagnostics.rejected.length, sent: 0, databaseWrites: 0, outbox};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const [input, prefix, timestamp, channel, ...extra] = process.argv.slice(2);
  if (!input || !prefix || !timestamp || extra.length) throw Error('ARGUMENTS_INVALID');
  console.log(JSON.stringify(await runDailyPicks(input, prefix, {now: sourceTime(timestamp), channel})));
 } catch {
  console.error('Cách dùng: node scripts/daily-picks.mjs <input.json> <tiền-tố-đầu-ra> <giờ-ISO> [telegram|zalo|webpush]');
  process.exitCode = 1;
 }
}
