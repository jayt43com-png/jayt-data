import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {assessPage, auditPage, smallTargets, staleCopyIssues, measureTypography, typographyIssues, observeVitals, pageUrls, runGate, printReport, validateConfig} from '../qa/studio-gate.mjs';
import {main} from '../qa/smoke.mjs';
import {lintWorkflow} from '../scripts/lint-workflows.mjs';

const config = JSON.parse(await readFile(new URL('../config/studio-gate.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(await readFile(new URL('../fixtures/studio-gate.sample.json', import.meta.url), 'utf8'));
const measuredFont = fontFamily => ({fontFamily, textFonts: [{role: 'text', target: 'p', fontFamily}]});
const pass = {...fixture.pages[0], typography: measuredFont('"Fixture Sans", sans-serif')};

test('BS-02: số đo cùng phông -> không có lỗi bản sắc', () => {
 assert.deepEqual(typographyIssues(pass, structuredClone(pass)), []);
});

test('BS-02: thiếu phông trang hoặc trang chủ -> lỗi serious, không điền mặc định', () => {
 for (const typography of [undefined, null, {}, {fontFamily: ''}, {fontFamily: '   '}, {fontFamily: 12}]) {
  for (const [sample, reference] of [[{typography}, pass], [pass, {typography}]]) {
   const issues = typographyIssues(sample, reference);
   assert.equal(issues.length, 1);
   assert.equal(issues[0].id, 'BS-02');
   assert.equal(issues[0].impact, 'serious');
   assert.equal(assessPage({...pass, issues}, config, true).status, 'FAIL');
  }
 }
 assert.equal(typographyIssues(pass, undefined).length, 1);
});

test('BS-02: lệch phông -> báo đúng phông thực tế và phông trang chủ', () => {
 const issues = typographyIssues({typography: measuredFont('serif')}, pass);
 assert.equal(issues.length, 1);
 assert.equal(issues[0].actual, 'serif');
 assert.equal(issues[0].expected, pass.typography.fontFamily);
 assert.equal(issues[0].target, 'body');
});

test('BS-02: khoảng trắng ngoài và dấu tiếng Việt -> so đúng giá trị đo', () => {
 const reference = {typography: measuredFont('"Phông chữ thử", sans-serif')};
 assert.deepEqual(typographyIssues({typography: measuredFont('  "Phông chữ thử", sans-serif  ')}, reference), []);
 assert.equal(typographyIssues({typography: measuredFont('"Phông chữ khác", sans-serif')}, reference).length, 1);
});

const renderedTypography = async (texts, fontFamily = pass.typography.fontFamily) => {
 let ready = false;
 const body = {fontFamily};
 const nodes = texts.map(text => ({textContent: text.text ?? 'Chữ hiển thị', parentElement: {
  tagName: text.tagName ?? 'SPAN', id: text.id, fontFamily: text.fontFamily ?? fontFamily,
  visibility: text.visibility ?? 'visible', hidden: text.hidden,
  closest: selector => selector.includes('script') ? (text.script ? {} : null)
   : text.role ? {tagName: text.role.toUpperCase()} : null
 }}));
 return runInNewContext('(' + measureTypography.toString() + ')()', {
  document: {body, fonts: {ready: Promise.resolve().then(() => { ready = true; })},
   createTreeWalker: () => { let index = 0; return {nextNode: () => nodes[index++]}; },
   createRange: () => { let node; return {selectNodeContents: value => { node = value; },
    getClientRects: () => node.parentElement.hidden ? [] : [{width: 100, height: 20}]}; }
  }, NodeFilter: {SHOW_TEXT: 4}, CSS: {escape: value => value},
  getComputedStyle: element => { assert.equal(ready, true); return element; }
 });
};

test('BS-02: chờ phông tải xong -> đo chữ hiển thị, bỏ chữ ẩn và script', async () => {
 const typography = await renderedTypography([
  {id: 'title', role: 'h1', fontFamily: 'serif'}, {}, {},
  {fontFamily: 'monospace', hidden: true}, {fontFamily: 'monospace', visibility: 'hidden'},
  {fontFamily: 'monospace', script: true}, {fontFamily: 'monospace', text: '  '}
 ]);
 assert.equal(typography.fontFamily, pass.typography.fontFamily);
 assert.deepEqual(Array.from(typography.textFonts, value => ({...value})), [
  {role: 'h1', target: '#title', fontFamily: 'serif'},
  {role: 'text', target: 'span', fontFamily: pass.typography.fontFamily}
 ]);
});

test('BS-02: body giống nhau nhưng toàn bộ chữ bị ghi đè phông -> FAIL đúng phần tử', async () => {
 const reference = {typography: await renderedTypography([{id: 'title', role: 'h1'}, {id: 'copy'}])};
 const sample = {typography: await renderedTypography([
  {id: 'title', role: 'h1', fontFamily: 'serif'}, {id: 'copy', fontFamily: 'serif'}
 ])};
 assert.equal(sample.typography.fontFamily, reference.typography.fontFamily);
 const issues = typographyIssues(sample, reference);
 assert.deepEqual(issues.map(issue => issue.target), ['#title', '#copy']);
 assert.ok(issues.every(issue => issue.actual === 'serif' && issue.expected === pass.typography.fontFamily));
 assert.equal(assessPage({...pass, issues}, config, true).status, 'FAIL');
 const report = await typographyGate(url => new URL(url).pathname === '/' ? reference : sample);
 assert.equal(report.status, 'FAIL');
 assert.equal(report.pages.filter(page => page.status === 'FAIL').length, (config.pages.length - 1) * 2);
});

test('BS-02: so đúng nhóm chữ, bắt cả ghi đè một phần và chặn khi thiếu chữ đo', async () => {
 const reference = {typography: await renderedTypography([{role: 'h1', fontFamily: 'serif'}, {}])};
 assert.deepEqual(typographyIssues({typography: await renderedTypography([
  {role: 'h1', fontFamily: 'serif'}, {}
 ])}, reference), []);
 const issues = typographyIssues({typography: await renderedTypography([
  {role: 'h1', fontFamily: 'serif'}, {}, {id: 'override', fontFamily: 'serif'}
 ])}, reference);
 assert.deepEqual(issues.map(issue => issue.target), ['#override']);
 for (const texts of [[], [{hidden: true}], [{fontFamily: '  '}]])
  await assert.rejects(() => renderedTypography(texts), /BS02_TYPOGRAPHY_UNAVAILABLE/);
 for (const textFonts of [undefined, [], [{role: 'text', fontFamily: ''}]]) {
  const sample = {typography: {...pass.typography, textFonts}};
  assert.equal(typographyIssues(sample, pass).length, 1);
  assert.equal(typographyIssues(pass, sample).length, 1);
 }
});

test('BS-02: body hoặc computed style thiếu -> lỗi đo thay vì đạt', async () => {
 for (const body of [undefined, {}]) for (const fontFamily of [undefined, '', '  ', 0]) {
  await assert.rejects(() => runInNewContext('(' + measureTypography.toString() + ')()', {
   document: {body, fonts: {ready: Promise.resolve()}}, getComputedStyle: () => ({fontFamily})
  }), /BS02_TYPOGRAPHY_UNAVAILABLE/);
 }
});

const typographyGate = (audit, pages = config.pages, gate = runGate) => gate({
 baseUrl: 'https://preview.example', config: {...config, pages}, allowMinor: true,
 tools: {chromium: {launch: async () => ({close: async () => {}})}},
 audit: async (_browser, url, profile) => ({...pass, url, ...await audit(url, profile)})
});

test('BS-02: phông thay đổi theo khổ nhưng cùng trang chủ -> hai khổ đều đạt', async () => {
 const report = await typographyGate((_url, profile) => ({typography:
  measuredFont(profile.viewport.width === 375 ? 'sans-serif' : 'serif')
 }), [...config.pages].reverse());
 assert.equal(report.status, 'PASS');
 assert.ok(report.pages.every(page => page.status === 'PASS'));
 const lines = [];
 printReport(report, line => lines.push(line));
 assert.ok(lines.some(line => line.includes('viewport=375') && line.includes('font="sans-serif"')));
 assert.ok(lines.some(line => line.includes('viewport=1280') && line.includes('font="serif"')));
});

test('BS-02: chỉ trang con ở desktop lệch -> chặn đúng lượt, giữ lỗi đang có', async () => {
 const report = await typographyGate((url, profile) => new URL(url).pathname !== '/' && profile.viewport.width === 1280
  ? {typography: measuredFont('serif'), issues: [{id: 'fixture-warning', impact: 'minor'}]} : {});
 assert.equal(report.status, 'FAIL');
 const failed = report.pages.filter(page => page.status === 'FAIL');
 assert.equal(failed.length, 1);
 assert.equal(failed[0].viewport.width, 1280);
 assert.deepEqual(failed[0].issues.map(issue => issue.id), ['fixture-warning', 'BS-02']);
 assert.equal(failed[0].blocking, 1);
});

test('BS-02: trang chủ không đo được hoặc không nằm trong danh sách -> chặn mọi trang', async () => {
 for (const paths of [config.pages, ['/deal/'], ['/?tab=deal', '/deal/']]) {
  const report = await typographyGate(url => new URL(url).pathname === '/' ? {typography: undefined} : {}, paths);
  assert.equal(report.status, 'FAIL');
  assert.ok(report.pages.every(page => page.issues.some(issue => issue.id === 'BS-02')));
 }
});

test('BS-02: 1000 trang con đều lệch -> không bỏ trang hoặc khổ đo', async () => {
 const paths = ['/', ...Array.from({length: 1000}, (_, index) => '/fixture-' + index)];
 const report = await typographyGate(url => new URL(url).pathname === '/' ? {} : {typography: measuredFont('serif')}, paths);
 assert.equal(report.pages.length, paths.length * 2);
 assert.equal(report.pages.filter(page => page.status === 'FAIL').length, (paths.length - 1) * 2);
});

test('BS-02: bỏ điều kiện so phông -> phép thử bắt được lỗi', () => {
 const source = typographyIssues.toString();
 const mutant = source.replace('actual === expected', 'true');
 assert.notEqual(mutant, source);
 const issues = runInNewContext('(' + mutant + ')', {})({typography: {...pass.typography, fontFamily: 'serif'}}, pass);
 assert.throws(() => assert.equal(issues.length, 1), assert.AssertionError);
});

test('policy enforces strict budgets including their exact boundaries', () => {
 validateConfig(config);
 assert.equal(config.viewport.width, 375);
 assert.equal(config.thresholds.touchPx, 44);
 for (const [key, limit] of [['lcpMs', 2500], ['cls', 0.1]]) {
  assert.equal(assessPage({...pass, vitals: {...pass.vitals, [key]: limit}}, config, true).status, 'FAIL');
 }
 assert.equal(assessPage(pass, config).status, 'PASS');
 assert.equal(assessPage(fixture.pages[1], config, true).status, 'FAIL');
 assert.throws(() => validateConfig({...config, observeMs: 0}), /INVALID_GATE_CONFIG/);
 assert.throws(() => validateConfig({...config, blockImpacts: []}), /INVALID_GATE_CONFIG/);
});

test('allow-minor cannot waive critical, serious, unknown, or missing metrics', () => {
 for (const impact of ['critical', 'serious', null, 'unknown']) {
  assert.equal(assessPage({...pass, issues: [{id: 'test', impact}]}, config, true).status, 'FAIL');
 }
 for (const impact of ['minor', 'moderate']) {
  const sample = {...pass, issues: [{id: 'test', impact}]};
  assert.equal(assessPage(sample, config).status, 'FAIL');
  assert.equal(assessPage(sample, config, true).status, 'WARN');
 }
 for (const vitals of [null, {lcpMs: NaN, cls: null}]) {
  assert.equal(assessPage({...pass, vitals}, config, true).status, 'FAIL');
 }
});

test('preview URL contract rejects missing URLs, credentials and external page lists', async () => {
 assert.deepEqual(pageUrls('https://preview.example', ['/']), ['https://preview.example/']);
 for (const url of ['file:///tmp/index.html', 'https://user:secret@preview.example']) {
  assert.throws(() => pageUrls(url, ['/']), /INVALID_PREVIEW_URL/);
 }
 assert.throws(() => pageUrls('https://preview.example', ['https://elsewhere.example/']), /PAGE_OUTSIDE_PREVIEW/);
 await assert.rejects(() => main([], {}), /NEEDS_DATA/);
 await assert.rejects(() => main(['--fake'], {}), /Cách chạy/);
});

test('each page reports separately, continues after errors, closes browser and cannot false-pass', async () => {
 let closed = false, calls = 0;
 const report = await runGate({baseUrl: 'https://preview.example', config,
  tools: {chromium: {launch: async () => ({close: async () => { closed = true; }})}},
  audit: async (_browser, url) => {
   if (++calls === 1) throw Error('HTTP_404');
   return {...fixture.pages[1], url};
  }});
 assert.equal(calls, config.pages.length * 2);
 assert.deepEqual(report.pages.map(page => page.viewport.width), [375, 375, 1280, 1280]);
 assert.equal(closed, true);
 assert.equal(report.status, 'FAIL');
 const lines = [];
 printReport(report, line => lines.push(line));
 assert.ok(lines.some(line => line.includes('HTTP_404')));
 assert.ok(lines.some(line => line.includes('#status')));
 assert.ok(lines.some(line => line.includes('lcp-budget')));
 assert.ok(lines.some(line => line.includes('cls-budget')));
 assert.ok(lines.some(line => line.includes('viewport=1280')));
 assert.equal(lines.at(-1), 'STUDIO_GATE FAIL');
});

test('browser adapter applies cold 4G and CPU before navigation, measures before axe, closes context', async () => {
 const events = [];
 const page = {
  on: (name, callback) => {
   events.push(['listen', name]);
   if (name === 'console') {
    callback({type: () => 'log', text: () => 'fixture log'});
    for (const type of ['error', 'warning']) callback({type: () => type, text: () => 'fixture ' + type});
   }
   if (name === 'pageerror') callback(Error('fixture exception'));
  },
  addInitScript: async () => events.push(['observer']),
  goto: async () => { events.push(['navigate']); return {ok: () => true}; },
  url: () => pass.url,
  waitForTimeout: async ms => events.push(['observe', ms]),
  evaluate: async (fn) => {
   if (typeof fn === 'string') { events.push(['axe']); return; }
   if (fn.name === 'smallTargets') return [];
   if (fn.name === 'staleCopyIssues') return [{id: 'NG-02', impact: 'serious'}];
   if (fn.name === 'measureTypography') { events.push(['typography']); return pass.typography; }
   if (fn.toString().includes('window.axe.run')) return {violations: [], incomplete: []};
   events.push(['vitals']);
   return {...pass.vitals, supported: ['largest-contentful-paint', 'layout-shift']};
  }
 };
 const browser = {newContext: async options => {
  events.push(['context', options]);
  return {newPage: async () => page, newCDPSession: async () => ({send: async (...args) => events.push(args)}),
   close: async () => events.push(['close'])};
 }};
 const sample = await auditPage(browser, pass.url, config, '/* fixture axe source */');
 assert.deepEqual(sample.issues.map(issue => issue.id), ['NG-02', 'console-error', 'console-warning', 'page-error']);
 assert.equal(assessPage(sample, config, true).status, 'FAIL');
 const index = name => events.findIndex(event => event[0] === name);
 assert.ok(index('Network.setCacheDisabled') < index('navigate'));
 assert.ok(index('Network.emulateNetworkConditions') < index('navigate'));
 assert.ok(index('Emulation.setCPUThrottlingRate') < index('navigate'));
 assert.ok(index('observer') < index('navigate'));
 assert.ok(index('listen') < index('navigate'));
 assert.ok(index('vitals') < index('axe'));
 assert.ok(index('typography') < index('axe'));
 assert.deepEqual(sample.typography, pass.typography);
 assert.equal(events[index('Network.emulateNetworkConditions')][1].downloadThroughput, 200000);
 assert.equal(events.at(-1)[0], 'close');
});

test('CI and deploy-preview contracts use the smoke gate without installing dependencies', async () => {
 const ci = await readFile('.github/workflows/ci-v2-272.yml', 'utf8');
 const deploy = await readFile('.github/workflows/deploy-preview.yml', 'utf8');
 assert.deepEqual(lintWorkflow('ci-v2-272.yml', ci), []);
 assert.deepEqual(lintWorkflow('deploy-preview.yml', deploy), []);
 assert.match(ci, /node --test tests\/studio-gate.test.mjs/);
 assert.match(deploy, /deployment_status:/);
 assert.match(deploy, /workflow_call:/);
 assert.match(deploy, /node qa\/smoke.mjs/);
 assert.doesNotMatch(deploy, /continue-on-error|npm install|npx/);
 assert.equal(fixture.fixtureOnly, true);
});

test('vitals use the largest CLS session, ignore user input and retain latest LCP', () => {
 const callbacks = {}, window = {};
 class Observer {
  static supportedEntryTypes = ['largest-contentful-paint', 'layout-shift'];
  constructor(callback) { this.callback = callback; }
  observe({type, buffered}) { assert.equal(buffered, true); callbacks[type] = this.callback; }
 }
 runInNewContext('(' + observeVitals.toString() + ')()', {
  PerformanceObserver: Observer, window, CSS: {escape: text => text}
 });
 const deliver = (type, entries) => callbacks[type]({getEntries: () => entries});
 deliver('largest-contentful-paint', [{startTime: 800}, {startTime: 1700, element: {id: 'hero'}}]);
 deliver('layout-shift', [
  {startTime: 100, value: 0.03}, {startTime: 600, value: 0.04},
  {startTime: 700, value: 0.9, hadRecentInput: true},
  {startTime: 2100, value: 0.05}, {startTime: 2600, value: 0.01}
 ]);
 assert.equal(window.__jaytVitals.cls, 0.07);
 assert.equal(window.__jaytVitals.shifts.length, 4);
 assert.equal(window.__jaytVitals.lcpMs, 1700);
 assert.equal(window.__jaytVitals.lcpElement, '#hero');
});

test('touch gate ignores focus-only headings but still blocks small touch actions', () => {
 const element = (id, selectors, attributes = {}, width = 44, height = 30) => ({
  id, selectors, outerHTML: '<' + id + '>',
  getAttribute: name => attributes[name] ?? null,
  closest: () => null,
  getBoundingClientRect: () => ({width, height})
 });
 const elements = [
  element('heading', ['[tabindex]'], {tabindex: '-1'}),
  element('focus-region', ['[tabindex]'], {tabindex: '0'}),
  element('button', ['button', '[tabindex]'], {tabindex: '-1'}),
  element('link', ['a[href]', '[tabindex]'], {tabindex: '-1'}),
  element('custom-button', ['[role="button"]']),
  element('custom-link', ['[role="link"]']),
  element('input', ['input:not([type="hidden"])']),
  element('select', ['select']),
  element('textarea', ['textarea']),
  element('large-button', ['button'], {}, 44, 44)
 ];
 const issues = runInNewContext('(' + smallTargets.toString() + ')(44)', {
  document: {querySelectorAll: selector => elements.filter(element =>
   element.selectors.some(value => selector.split(',').includes(value)))},
  CSS: {escape: value => value},
  getComputedStyle: () => ({visibility: 'visible', display: 'block'})
 });
 assert.deepEqual(Array.from(issues, issue => issue.target), [
  '#button', '#link', '#custom-button', '#custom-link', '#input', '#select', '#textarea'
 ]);
 assert.equal(assessPage({...pass, issues: []}, config).status, 'PASS');
 assert.equal(assessPage({...pass, issues: Array.from(issues)}, config, true).status, 'FAIL');
});

const renderedIssues = text => Array.from(runInNewContext('(' + staleCopyIssues.toString() + ')()', {
 document: {body: {innerText: text}}
}));

test('NG-02 preview: câu cũ đã render -> lỗi serious không được allow-minor bỏ qua', () => {
 const issues = renderedIssues('Giá ở kệ này đã cũ');
 assert.equal(issues.length, 1);
 assert.equal(issues[0].id, 'NG-02');
 assert.equal(assessPage({...pass, issues}, config, true).status, 'FAIL');
 for (const text of ['Xem lựa chọn ở kệ khác.', '', 'Món hôm nay đã hết hạn.', 'Bạn đã xem hết món.'])
  assert.equal(renderedIssues(text).length, 0, text);
});

test('NG-02 preview: thiếu văn bản -> lỗi đo, không coi là sạch', () => {
 for (const text of [undefined, null, 0]) assert.throws(() => renderedIssues(text), /NG02_TEXT_UNAVAILABLE/);
 assert.throws(() => runInNewContext('(' + staleCopyIssues.toString() + ')()', {document: {}}), /NG02_TEXT_UNAVAILABLE/);
});

test('NG-02 preview: dấu ghép, chữ hoa, khoảng trắng, ranh giới từ -> bắt đúng câu', () => {
 const warning = 'Giá ở kệ này đã cũ';
 for (const text of [warning.normalize('NFD'), warning.toUpperCase(), warning.replaceAll(' ', '\u00a0\n'), 'Gia o ke nay da cu.'])
  assert.equal(renderedIssues(text).length, 1, text);
 for (const text of ['x' + warning, warning + 'z', 'Sách cũ giá 60.000đ.'])
  assert.equal(renderedIssues(text).length, 0, text);
});

test('NG-02 preview: 1000 câu lỗi và bỏ điều kiện chặn -> vẫn bắt được lỗi', () => {
 assert.equal(renderedIssues(Array(1000).fill('Giá ở kệ này đã cũ').join('\n')).length, 1);
 const source = staleCopyIssues.toString();
 const mutant = source.replace("warning.test(text.normalize('NFC'))", 'false');
 assert.notEqual(mutant, source);
 const issues = runInNewContext('(' + mutant + ')()', {document: {body: {innerText: 'Giá ở kệ này đã cũ'}}});
 assert.throws(() => assert.equal(issues.length, 1), assert.AssertionError);
});

test('NG-02 preview: chỉ desktop có lỗi và mọi trang đều lỗi -> cổng không bỏ lượt đo', async () => {
 for (const allBad of [false, true]) {
  const seen = [];
  const report = await runGate({baseUrl: 'https://preview.example', config, allowMinor: true,
   tools: {chromium: {launch: async () => ({close: async () => {}})}},
   audit: async (_browser, url, profile) => {
    seen.push([url, profile.viewport.width]);
    return {...pass, url, issues: renderedIssues(allBad || profile.viewport.width === 1280 ? 'Giá ở kệ này đã cũ' : '')};
   }});
  assert.equal(report.status, 'FAIL');
  assert.equal(report.pages.filter(page => page.status === 'FAIL').length, config.pages.length * (allBad ? 2 : 1));
  for (const path of config.pages) for (const width of [375, 1280])
   assert.ok(seen.some(([url, measured]) => url === new URL(path, 'https://preview.example').href && measured === width));
 }
});

test('console preview: sạch, log, warning, error, exception và 1000 lỗi -> đánh giá đúng', async () => {
 for (const [kind, count, expected] of [['log', 1, 0], ['error', 0, 0], ['warning', 1, 1],
  ['error', 1, 1], ['pageerror', 1, 1], ['error', 1000, 1000]]) {
  const listeners = {};
  let closed = false;
  const page = {
   on: (event, listener) => { listeners[event] = listener; },
   addInitScript: async () => {},
   goto: async () => {
    for (let index = 0; index < count; index++) {
     if (kind === 'pageerror') listeners.pageerror(Error('fixture exception'));
     else listeners.console({type: () => kind, text: () => 'fixture console'});
    }
    return {ok: () => true};
   },
   url: () => pass.url,
   waitForTimeout: async () => {},
   evaluate: async fn => {
    if (typeof fn === 'string') return;
    if (['smallTargets', 'staleCopyIssues'].includes(fn.name)) return [];
    if (fn.name === 'measureTypography') return pass.typography;
    if (fn.toString().includes('window.axe.run')) return {violations: [], incomplete: []};
    return {...pass.vitals, supported: ['largest-contentful-paint', 'layout-shift']};
   }
  };
  const browser = {newContext: async options => {
   assert.equal(options.viewport.width, 1280);
   assert.equal(options.isMobile, false);
   return {newPage: async () => page, newCDPSession: async () => ({send: async () => {}}),
    close: async () => { closed = true; }};
  }};
  const sample = await auditPage(browser, pass.url, {...config, viewport: {width: 1280, height: 800}}, 'fixture axe');
  assert.equal(closed, true);
  assert.equal(sample.issues.length, expected, kind);
  assert.equal(assessPage(sample, config, true).status, expected ? 'FAIL' : 'PASS', kind);
 }
});
