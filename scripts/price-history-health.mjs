// Price-history health (13/11 root-cause work): how many days of REAL points each item has, which days no job wrote, and when price_min_30d becomes possible.
// Local files only (state/price-history/*.jsonl), no D1, no network. Exit code 2 and a NEEDS line when any of the last `watchDays` Vietnamese days has no points.
import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

const DAY = 86400000, OFFSET = 7 * 3600000, NEED_DAYS = 7;
const vnDay = at => new Date(at + OFFSET).toISOString().slice(0, 10);
export function summarizeHistory(points, {now = Date.now(), watchDays = 3, needDays = NEED_DAYS} = {}) {
 const perItem = new Map(), perDay = new Map();
 for (const p of points) {
  const at = Date.parse(p?.observed_at);
  if (!Number.isFinite(at) || at > now || p.fixtureOnly === true || !p.item_id) continue;
  const key = (p.platform ?? '') + ':' + p.item_id, day = vnDay(at);
  if (!perItem.has(key)) perItem.set(key, new Set());
  perItem.get(key).add(day);
  perDay.set(day, (perDay.get(day) ?? 0) + 1);
 }
 const distribution = {};
 for (const days of perItem.values()) { const k = days.size >= needDays ? `>=${needDays}` : String(days.size); distribution[k] = (distribution[k] ?? 0) + 1; }
 const today = vnDay(now), missingDays = [];
 for (let i = 1; i <= watchDays; i++) { const d = vnDay(now - i * DAY); if (!perDay.has(d)) missingDays.push(d); }
 const firstDay = [...perDay.keys()].sort()[0] ?? null;
 // An item with n distinct days reaches the threshold after (needDays - n) more days of daily points.
 const closest = [...perItem.values()].map(days => days.size).filter(n => n < needDays);
 const nextEligible = closest.length ? vnDay(now + (needDays - Math.max(...closest)) * DAY) : null;
 return {items: perItem.size, points: [...perDay.values()].reduce((a, b) => a + b, 0), first_day: firstDay, today,
  distinct_days_distribution: distribution, items_ready: distribution[`>=${needDays}`] ?? 0, missing_days: missingDays,
  per_day_points: Object.fromEntries([...perDay].sort()), earliest_next_ready_day: nextEligible, ok: missingDays.length === 0};
}
export async function runPriceHistoryHealth({directory = 'state/price-history', outFile = 'state/out/price-history-health.json', now = Date.now(), watchDays = 3} = {}) {
 const points = [];
 let files = []; try { files = (await readdir(directory)).filter(name => name.endsWith('.jsonl') && !name.includes('.fixture')); } catch { /* no history */ }
 for (const name of files) for (const line of (await readFile(join(directory, name), 'utf8')).split(/\r?\n/)) {
  if (!line.trim()) continue; try { points.push(JSON.parse(line)); } catch { /* skip a torn line */ }
 }
 const report = {schema: 'jayt-price-history-health-v1', as_of: new Date(now).toISOString(), ...summarizeHistory(points, {now, watchDays})};
 await mkdir(dirname(outFile), {recursive: true});
 await writeFile(outFile, JSON.stringify(report, null, 1) + '\n');
 return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const report = await runPriceHistoryHealth();
 console.log(JSON.stringify({items: report.items, items_ready: report.items_ready, missing_days: report.missing_days, distribution: report.distinct_days_distribution, earliest_next_ready_day: report.earliest_next_ready_day}));
 if (!report.ok) { console.error('PRICE_HISTORY_DAY_MISSING:' + report.missing_days.join(',')); process.exitCode = 2; }
}