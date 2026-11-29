import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

export async function loadTools(env = process.env) {
 const require = createRequire(import.meta.url);
 try {
  const {chromium} = require(env.JAYT_PLAYWRIGHT_MODULE || 'playwright');
  const axePath = env.JAYT_AXE_PATH || require.resolve('axe-core/axe.min.js');
  return {chromium, axeSource: await readFile(axePath, 'utf8')};
 } catch {
  throw Error('NEEDS_DATA: cần Playwright, Chromium và axe-core có sẵn trên máy kiểm; xem qa/README.md');
 }
}

export function validateConfig(config) {
 const positive = [config.viewport?.width, config.viewport?.height, config.network?.latencyMs,
  config.network?.downloadKbps, config.network?.uploadKbps, config.cpuSlowdown,
  config.navigationTimeoutMs, config.observeMs, config.thresholds?.cls,
  config.thresholds?.lcpMs, config.thresholds?.touchPx];
 if (positive.some(value => !Number.isFinite(value) || value <= 0)
  || !Array.isArray(config.pages) || !config.pages.length
  || !Array.isArray(config.axeTags) || !config.axeTags.length
  || !['critical', 'serious'].every(impact => config.blockImpacts?.includes(impact))) {
  throw Error('INVALID_GATE_CONFIG');
 }
}

export function pageUrls(baseUrl, pages) {
 const base = new URL(baseUrl);
 if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw Error('INVALID_PREVIEW_URL');
 return pages.map(path => {
  const url = new URL(path, base);
  if (url.origin !== base.origin) throw Error('PAGE_OUTSIDE_PREVIEW');
  return url.href;
 });
}

// Runs before any application script. CLS uses the maximum session window,
// excludes recent user input, and includes buffered entries through the sample.
export function observeVitals() {
 const state = {lcpMs: null, lcpElement: null, cls: 0, shifts: [], supported: []};
 let sessionStart = 0, previous = 0, sessionValue = 0;
 const selector = node => node?.id ? '#' + CSS.escape(node.id) : node?.tagName?.toLowerCase() || null;
 for (const type of ['largest-contentful-paint', 'layout-shift']) {
  if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
  const observer = new PerformanceObserver(list => {
   for (const entry of list.getEntries()) {
    if (type === 'largest-contentful-paint') {
     state.lcpMs = entry.startTime;
     state.lcpElement = selector(entry.element);
    } else if (!entry.hadRecentInput) {
     if (!sessionStart || entry.startTime - previous > 1000 || entry.startTime - sessionStart > 5000) {
      sessionStart = entry.startTime;
      sessionValue = 0;
     }
     previous = entry.startTime;
     sessionValue += entry.value;
     state.cls = Math.max(state.cls, sessionValue);
     state.shifts.push({value: entry.value, at: entry.startTime,
      targets: (entry.sources || []).map(source => selector(source.node))});
    }
   }
  });
  observer.observe({type, buffered: true});
  state.supported.push(type);
 }
 window.__jaytVitals = state;
}

// The project requires 44px, stricter than the WCAG 2.2 AA 24px minimum.
// Focusability alone (tabindex) does not make an element a touch action.
export function smallTargets(touchPx) {
 const selector = element => {
  if (element.id) return '#' + CSS.escape(element.id);
  const parts = [];
  for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
   const index = [...(node.parentElement?.children || [node])].indexOf(node) + 1;
   parts.unshift(node.tagName.toLowerCase() + ':nth-child(' + index + ')');
  }
  return parts.join(' > ');
 };
 return [...document.querySelectorAll('a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="link"]')]
  .filter(element => !element.disabled && !element.closest('[inert]') && element.getAttribute('aria-disabled') !== 'true')
  .flatMap(element => {
   const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
   if (!rect.width || !rect.height || style.visibility === 'hidden' || style.display === 'none') return [];
   if (rect.width >= touchPx && rect.height >= touchPx) return [];
   return [{id: 'jayt-touch-44', impact: 'serious', target: selector(element),
    html: element.outerHTML.slice(0, 240), width: rect.width, height: rect.height,
    message: `Vùng chạm ${rect.width.toFixed(1)}×${rect.height.toFixed(1)}px; cần ${touchPx}×${touchPx}px.`}];
  });
}

export function assessPage(sample, config, allowMinor = false) {
 const issues = [...(sample.issues || [])];
 if (!Number.isFinite(sample.vitals?.lcpMs)) issues.push({id: 'lcp-missing', impact: 'serious', message: 'Không thu được LCP.'});
 else if (sample.vitals.lcpMs >= config.thresholds.lcpMs) issues.push({id: 'lcp-budget', impact: 'serious',
  target: sample.vitals.lcpElement, message: `LCP ${sample.vitals.lcpMs}ms; cần < ${config.thresholds.lcpMs}ms.`});
 if (!Number.isFinite(sample.vitals?.cls)) issues.push({id: 'cls-missing', impact: 'serious', message: 'Không thu được CLS.'});
 else if (sample.vitals.cls >= config.thresholds.cls) issues.push({id: 'cls-budget', impact: 'serious',
  targets: sample.vitals.shifts, message: `CLS ${sample.vitals.cls}; cần < ${config.thresholds.cls}.`});
 const blocking = issues.filter(issue => !allowMinor || !['minor', 'moderate'].includes(issue.impact)
  || config.blockImpacts.includes(issue.impact));
 return {...sample, issues, status: blocking.length ? 'FAIL' : issues.length ? 'WARN' : 'PASS', blocking: blocking.length};
}

export function staleCopyIssues() {
 const text = document.body?.innerText;
 if (typeof text !== 'string') throw Error('NG02_TEXT_UNAVAILABLE');
 const warning = /(?<![\p{L}\p{N}_])(?:giá\s+ở\s+kệ\s+này\s+đã\s+cũ|gia\s+o\s+ke\s+nay\s+da\s+cu)(?![\p{L}\p{N}_])/iu;
 return warning.test(text.normalize('NFC'))
  ? [{id: 'NG-02', impact: 'serious', target: 'body', message: 'Cảnh báo giá cũ còn hiển thị.'}] : [];
}

// BS-02: compare visible text typography with the homepage at the same viewport.
// No font is prescribed here; the shopper's rendered homepage is the reference.
export async function measureTypography() {
 await document.fonts.ready;
 const fontFamily = document.body && getComputedStyle(document.body).fontFamily;
 if (typeof fontFamily !== 'string' || !fontFamily.trim()) throw Error('BS02_TYPOGRAPHY_UNAVAILABLE');
 const textFonts = [], seen = new Set();
 const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
 for (let node; (node = walker.nextNode());) {
  const element = node.parentElement;
  if (!node.textContent.trim() || element.closest('script,style,noscript,template')) continue;
  const style = getComputedStyle(element), range = document.createRange();
  if (['hidden', 'collapse'].includes(style.visibility)) continue;
  range.selectNodeContents(node);
  if (![...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) continue;
  if (typeof style.fontFamily !== 'string' || !style.fontFamily.trim()) throw Error('BS02_TYPOGRAPHY_UNAVAILABLE');
  const role = element.closest('h1,h2,h3,h4,h5,h6,a,button,label,select,textarea')?.tagName.toLowerCase() || 'text';
  const key = JSON.stringify([role, style.fontFamily]);
  if (seen.has(key)) continue;
  seen.add(key);
  textFonts.push({role, target: element.id ? '#' + CSS.escape(element.id) : element.tagName.toLowerCase(),
   fontFamily: style.fontFamily});
 }
 if (!textFonts.length) throw Error('BS02_TYPOGRAPHY_UNAVAILABLE');
 return {fontFamily, textFonts};
}

export function typographyIssues(sample, reference) {
 const font = value => typeof value?.typography?.fontFamily === 'string' ? value.typography.fontFamily.trim() : '';
 const actual = font(sample), expected = font(reference);
 const measured = value => Array.isArray(value?.typography?.textFonts) && value.typography.textFonts.length > 0
  && value.typography.textFonts.every(text => typeof text.role === 'string' && text.role
   && typeof text.fontFamily === 'string' && text.fontFamily.trim());
 if (!actual || !expected || !measured(sample) || !measured(reference)) return [{id: 'BS-02', impact: 'serious', target: 'body',
  message: 'Thiếu số đo phông chữ của trang hoặc trang chủ.'}];
 const issues = actual === expected ? [] : [{id: 'BS-02', impact: 'serious', target: 'body', actual, expected,
  message: 'Phông chữ nền khác trang chủ ở cùng khổ màn hình.'}];
 if (issues.length) return issues;
 for (const text of sample.typography.textFonts) {
  let standards = reference.typography.textFonts.filter(value => value.role === text.role);
  if (!standards.length) standards = reference.typography.textFonts.filter(value => value.role === 'text');
  const fonts = standards.length ? standards.map(value => value.fontFamily.trim()) : [expected];
  if (!fonts.includes(text.fontFamily.trim())) issues.push({id: 'BS-02', impact: 'serious', target: text.target,
   actual: text.fontFamily, expected: fonts.join(' | '), message: 'Phông chữ hiển thị khác nhóm chữ tương ứng trên trang chủ.'});
 }
 return issues;
}

export async function auditPage(browser, url, config, axeSource) {
 const context = await browser.newContext({viewport: config.viewport, isMobile: config.viewport.width === 375, hasTouch: true,
  deviceScaleFactor: 1, serviceWorkers: 'block'});
 try {
  const page = await context.newPage();
  const consoleIssues = [];
  page.on('console', message => {
   if (['error', 'warning'].includes(message.type())) consoleIssues.push({id: 'console-' + message.type(),
    impact: 'serious', message: message.text()});
  });
  page.on('pageerror', error => consoleIssues.push({id: 'page-error', impact: 'serious', message: error.message}));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: config.network.latencyMs,
   downloadThroughput: config.network.downloadKbps * 1000 / 8,
   uploadThroughput: config.network.uploadKbps * 1000 / 8, connectionType: 'cellular4g'});
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: config.cpuSlowdown});
  await page.addInitScript(observeVitals);
  const response = await page.goto(url, {waitUntil: 'load', timeout: config.navigationTimeoutMs});
  if (!response?.ok()) throw Error('HTTP_' + (response?.status() || 'NO_RESPONSE'));
  if (new URL(page.url()).origin !== new URL(url).origin) throw Error('REDIRECT_OUTSIDE_PREVIEW');
  await page.waitForTimeout(config.observeMs);
  // Read performance before axe changes the DOM or consumes CPU.
  const vitals = await page.evaluate(() => window.__jaytVitals);
  if (!['largest-contentful-paint', 'layout-shift'].every(type => vitals?.supported.includes(type))) {
   throw Error('PERFORMANCE_OBSERVER_UNSUPPORTED');
  }
  const typography = await page.evaluate(measureTypography);
  const copyIssues = await page.evaluate(staleCopyIssues);
  await page.evaluate(axeSource);
  const axe = await page.evaluate(async tags => window.axe.run(document, {
   runOnly: {type: 'tag', values: tags}, resultTypes: ['violations', 'incomplete']
  }), config.axeTags);
  const issues = axe.violations.flatMap(rule => rule.nodes.map(node => ({id: rule.id, impact: rule.impact,
   target: node.target, html: node.html, message: node.failureSummary, help: rule.helpUrl})));
  issues.push(...await page.evaluate(smallTargets, config.thresholds.touchPx));
  issues.push(...copyIssues, ...consoleIssues);
  return {url, finalUrl: page.url(), vitals, typography, issues,
   manualReview: axe.incomplete.map(rule => ({id: rule.id, targets: rule.nodes.map(node => node.target), help: rule.helpUrl}))};
 } finally {
  await context.close();
 }
}

export async function runGate({baseUrl, config, allowMinor = false, tools, audit = auditPage}) {
 validateConfig(config);
 const urls = pageUrls(baseUrl, config.pages);
 const browser = await tools.chromium.launch({headless: true});
 try {
  const pages = [];
  const viewports = [config.viewport, {width: 1280, height: 800}]
   .filter((viewport, index, all) => all.findIndex(value => value.width === viewport.width) === index);
  for (const viewport of viewports) for (const url of urls) {
   const profile = {...config, viewport};
   try {
    pages.push({...assessPage(await audit(browser, url, profile, tools.axeSource), profile, allowMinor), viewport});
   } catch (error) {
    pages.push({url, viewport, status: 'FAIL', blocking: 1, issues: [{id: 'audit-error', impact: 'critical', message: error.message}]});
   }
  }
  for (let index = 0; index < pages.length; index++) {
   const sample = pages[index];
   const reference = pages.find(page => page.url === new URL('/', baseUrl).href
    && page.viewport.width === sample.viewport.width && page.viewport.height === sample.viewport.height);
   const issues = typographyIssues(sample, reference);
   if (issues.length) pages[index] = {...sample, issues: [...sample.issues, ...issues],
    status: 'FAIL', blocking: sample.blocking + issues.length};
  }
  return {status: pages.some(page => page.status === 'FAIL') ? 'FAIL' : pages.some(page => page.status === 'WARN') ? 'WARN' : 'PASS',
   profile: config, allowMinor, pages};
 } finally {
  await browser.close();
 }
}

export function printReport(report, log = console.log) {
 for (const page of report.pages) {
  log(`${page.status} ${page.url} | viewport=${page.viewport?.width ?? '?'} | LCP=${page.vitals?.lcpMs ?? 'không đo được'}ms CLS=${page.vitals?.cls ?? 'không đo được'} | font=${JSON.stringify(page.typography?.fontFamily ?? null)}`);
  for (const issue of page.issues) log(JSON.stringify(issue));
  for (const review of page.manualReview || []) log('CẦN KIỂM THỦ CÔNG ' + JSON.stringify(review));
 }
 log('STUDIO_GATE ' + report.status);
}

export const defaultConfigPath = resolve(import.meta.dirname, '../config/studio-gate.json');
