import {readdir, readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

async function filesIn(directory, pattern) {
 let entries;
 try { entries = await readdir(directory, {withFileTypes: true}); }
 catch (error) {
  if (error.code === 'ENOENT') return [];
  throw error;
 }
 return entries.filter(entry => entry.isFile() && pattern.test(entry.name))
  .map(entry => entry.name).sort();
}

// Filename references are a coverage inventory, not proof that assertions run.
export async function libTestCoverage(root = process.cwd()) {
 const libraries = await filesIn(join(root, 'lib'), /\.mjs$/);
 const tests = await filesIn(join(root, 'tests'), /\.test\.(?:mjs|cjs)$/);
 const sources = await Promise.all(tests.map(async file => ({file,
  source: await readFile(join(root, 'tests', file), 'utf8')})));
 const files = libraries.map(file => {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reference = new RegExp(`(?<![\\p{L}\\p{N}_.$-])${escaped}(?![\\p{L}\\p{N}_.$-])`, 'u');
  const matched = sources.filter(({source}) => reference.test(source)).map(({file}) => file);
  return {file, testCount: matched.length, tests: matched};
 });
 const uncovered = files.filter(({testCount}) => testCount === 0).map(({file}) => file);
 const total = files.length, covered = total - uncovered.length;
 // This lane forbids git/history reads; use the specified filename fallback.
 return {total, covered, uncovered, percentage: total === 0 ? 0 : covered / total * 100,
  sort: 'name', files};
}

export function formatLibTestCoverage(report) {
 return [`Tổng tệp lib: ${report.total}`, `Có test: ${report.covered}`,
  `Không có test: ${report.uncovered.length}`, `Tỷ lệ: ${report.percentage.toFixed(2)}%`,
  'Tệp chưa có test (sắp theo tên; không đọc lịch sử git):',
  ...report.uncovered.map(file => `lib/${file}`)].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try { console.log(formatLibTestCoverage(await libTestCoverage(process.argv[2]))); }
 catch (error) { console.error(`Không đọc được thống kê: ${error.message}`); process.exitCode = 1; }
}
