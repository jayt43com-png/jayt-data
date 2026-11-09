import {readdir, readFile, writeFile, mkdir, copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {secretFindings} from './deploy-check.mjs';

// V2-273: build the static OPC dashboard from run artifacts. Everything that
// reaches data.json is copied through an allowlist; unknown fields never leak.
const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const STATIC = ['index.html', 'status.html', 'app.js', 'style.css', '_headers'];
const num = value => Number.isFinite(value) ? value : null;
const text = (value, max = 80) => typeof value === 'string' ? value.replace(/[\u0000-\u001f<>]/g, ' ').slice(0, max) : null;
const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export function assertClean(json) {
 if (EMAIL.test(json) || secretFindings(json)) throw Error('DASHBOARD_SENSITIVE_DATA');
}

async function walk(dir, found = []) {
 for (const entry of await readdir(dir, {withFileTypes: true}).catch(() => [])) {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) await walk(path, found); else if (entry.name.endsWith('.json')) found.push(path);
 }
 return found;
}

async function load(dir, name, accept = () => true) {
 for (const path of (await walk(dir)).filter(file => file.endsWith(name)).sort()) {
  if (/cloud-fixtures/.test(path)) continue;
  try { const value = JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, '')); if (accept(value)) return value; } catch { /* skip unreadable */ }
 }
 return null;
}

export function buildDashboardData({status, snapshot, ranking, report, gates, now = Date.now(), fixtureOnly = false}) {
 const jobs = Object.entries(status?.jobs ?? {}).map(([job, value]) => ({job: text(job, 40), status: text(value?.status, 30),
  failures: num(value?.consecutiveFailures)}));
 if (status?.shield?.flag === 'SHIELD_FALLBACK_ACTIVE') jobs.push({job: 'peak-sale-shield', status: 'SHIELD_FALLBACK_ACTIVE', failures: 0});
 const shelves = (snapshot?.shelves ?? []).map(shelf => ({id: text(shelf.id, 40), title: text(shelf.title, 60), status: text(shelf.status, 10),
  count: Array.isArray(shelf.items) ? shelf.items.length : 0}));
 const byPlatform = {};
 const checked = [];
 for (const shelf of snapshot?.shelves ?? []) for (const item of shelf.items ?? []) {
  const platform = text(item.platform, 30)?.toLowerCase();
  if (platform) byPlatform[platform] = (byPlatform[platform] ?? 0) + 1;
  const time = iso(item.source?.checkedAt); if (time) checked.push(time);
 }
 checked.sort();
 const evidence = Object.fromEntries(PLATFORMS.map(platform => [platform, num(ranking?.metrics?.byPlatform?.[platform]?.eligible)]));
 const money = group => group ? {orders: num(group.orders), commission_vnd: num(group.commission_minor) === null ? null : group.commission_minor / 100} : null;
 return {
  schema: 'jayt-ops-dashboard-v1', generatedAt: new Date(now).toISOString(), fixtureOnly,
  runs: {status: text(status?.status, 20), jobs},
  shelves, byPlatform,
  freshness: {snapshotGeneratedAt: iso(snapshot?.generatedAt), oldestCheck: checked[0] ?? null, newestCheck: checked.at(-1) ?? null},
  evidence: {basis: 'Món đủ điều kiện xếp hạng theo bộ chọn deal', byPlatform: evidence, status: text(ranking?.status, 20)},
  go: {day: text(report?.day, 10), clicks: num(report?.go?.clicks)},
  orders: report ? {day: text(report.day, 10), fixtureOnly: report.fixtureOnly === true, status: text(report.status, 20),
   pending: money(report.totals?.pending), approved: money(report.totals?.approved), cancelled: money(report.totals?.cancelled)} : null,
  gates: ['g3', 'g4', 'g5', 'g6', 'g7', 'g8'].map(id => ({id: id.toUpperCase(), status: text(gates?.[id], 20) ?? 'NO_SOURCE'}))
 };
}

async function collectGates(stateDir) {
 const gates = {};
 for (const path of (await walk(stateDir)).filter(file => /V2-\d+\.status\.json$/.test(file))) {
  try {
   const value = JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, ''));
   for (const key of Object.keys(value)) if (/^g[3-8]$/i.test(key) && typeof value[key] === 'string') gates[key.toLowerCase()] = value[key];
  } catch { /* skip */ }
 }
 return gates;
}

export async function buildDashboard({inputDir, stateDir = inputDir, outDir, staticDir = 'dashboard', now = Date.now(), fixtureOnly = false}) {
 const data = buildDashboardData({
  status: await load(inputDir, 'status.json', value => value?.jobs && typeof value.jobs === 'object'),
  snapshot: await load(inputDir, 'site-snapshot.json', value => value?.schema === 'site-snapshot-v1'),
  ranking: await load(inputDir, 'deal-ranking.json', value => value?.metrics) ?? await load(inputDir, 'deal-selector.json', value => value?.metrics),
  report: await load(inputDir, 'daily-report.json', value => value?.schema === 'jayt-daily-report-v1'),
  gates: await collectGates(stateDir), now, fixtureOnly});
 const json = JSON.stringify(data, null, 1) + '\n';
 assertClean(json);
 await mkdir(outDir, {recursive: true});
 for (const file of STATIC) await copyFile(join(staticDir, file), join(outDir, file));
 await writeFile(join(outDir, 'data.json'), json);
 const failed = data.runs.jobs.filter(job => job.status === 'HELD').length;
 const line = (fixtureOnly ? 'MẪU · ' : '') + 'JayT ' + (data.runs.status === 'READY' ? 'ỔN' : data.runs.status ? 'CẦN XEM' : 'CHƯA CÓ DỮ LIỆU')
  + ' · ' + failed + ' job lỗi · cập nhật ' + data.generatedAt.slice(11, 16) + ' UTC';
 await writeFile(join(outDir, 'status.txt'), line + '\n');
 return {data, line};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), flag = name => args[args.indexOf(name) + 1];
  const fixtures = args.includes('--fixtures');
  const result = await buildDashboard({inputDir: fixtures ? 'fixtures/dashboard' : flag('--input') ?? 'state/ops/dl',
   stateDir: fixtures ? 'fixtures/dashboard' : 'state', outDir: flag('--out') ?? 'state/ops/site', fixtureOnly: fixtures});
  console.log('Dashboard built:', result.line);
 } catch (error) {
  console.error('Dashboard build FAIL:', /^[A-Z_]+$/.test(error?.message || '') ? error.message : 'UNEXPECTED');
  process.exitCode = 1;
 }
}
