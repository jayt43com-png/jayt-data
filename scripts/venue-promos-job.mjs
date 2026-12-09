#!/usr/bin/env node
// B8 Da Nang — Job thu thap khuyen mai quan / chuoi F&B Da Nang tu nguon cong khai.
// Dau ra: state/out/venue-promos.json (>= 10 uu dai con han, >= 5 chuoi).
// 0 uu dai hoac thieu nguong => exit non-zero (LOI). Khong dung chu cam, khong bia du lieu.

import { readFile, writeFile, mkdir, rename, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchGoldenGatePromos, checkGoldenGatePromos } from '../lib/golden-gate-promos.mjs';
import {
  collectVenuePromos,
  extractDateWindowFromText,
  parse2lyOffers,
  parseDominosPromos,
  parsePizzaHutHomePromos,
  parseLotteriaPromoPages,
  parseIsoDate,
  parsePasgoDaNangPromo,
  parsePhucLongDetail,
  parseWordPressPromos,
  preservePromoGoPaths,
  selectActiveVenuePromos,
  stripHtml,
  vnToday,
} from '../lib/venue-promos.mjs';

export const USER_AGENT = 'JayTDataBot/1.0 (+https://jayt43.com)';
const DEFAULT_TIMEOUT_MS = 12000;
const DEFAULT_OUT = 'state/out/venue-promos.json';
const DEFAULT_FIXTURE = 'tests/fixtures/venue-promos-fixture.json';

async function fetchPublic(url, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const res = await fetchImpl(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function atomicWriteJson(filePath, data) {
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await rename(tmp, filePath);
}

async function readJsonSafe(filePath) {
  try {
    return JSON.parse((await readFile(filePath, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function extractEarliestStartFromGuide(html, todayVn) {
  const plain = stripHtml(html);
  const win = extractDateWindowFromText(plain);
  if (win.starts_at && win.starts_at <= todayVn) return win.starts_at;
  const all = [...new Set(plain.match(/\b\d{1,2}\/\d{1,2}\/202[567]\b/g) || [])]
    .map(parseIsoDate)
    .filter((d) => d && d <= todayVn)
    .sort();
  return all.length ? all[all.length - 1] : null;
}

export async function fetchAllPublicSources({ fetchImpl = fetch, now = Date.now(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const todayVn = vnToday(now);
  const rawItems = [];
  const sourceReports = [];

  const recordSource = (id, url, status, count, note = null) => {
    sourceReports.push({
      source_id: id,
      url,
      http_status: status,
      candidates: count,
      ...(note ? { note } : {}),
    });
  };

  // 1. Official Phuc Long (phuclong.com.vn/khuyen-mai)
  try {
    const listUrl = 'https://phuclong.com.vn/khuyen-mai';
    const listRes = await fetchPublic(listUrl, { fetchImpl, timeoutMs });
    let count = 0;
    if (listRes.ok) {
      const slugs = [...new Set([...listRes.text.matchAll(/href="(\/khuyen-mai\/[^"]+)"/g)].map((m) => m[1]))].slice(0, 10);
      for (const rel of slugs) {
        const detailUrl = `https://phuclong.com.vn${rel}`;
        try {
          const dRes = await fetchPublic(detailUrl, { fetchImpl, timeoutMs });
          if (!dRes.ok) continue;
          const parsed = parsePhucLongDetail(dRes.text, { pageUrl: detailUrl, now });
          if (parsed) {
            rawItems.push(parsed);
            count++;
          }
        } catch {
          // skip individual article timeout
        }
      }
    }
    recordSource('phuc-long-official', listUrl, listRes.status, count);
  } catch (err) {
    recordSource('phuc-long-official', 'https://phuclong.com.vn/khuyen-mai', 0, 0, err.message);
  }

  // 2. Official Domino's Pizza (dominos.vn/khuyen-mai)
  try {
    const url = 'https://dominos.vn/khuyen-mai';
    const res = await fetchPublic(url, { fetchImpl, timeoutMs });
    const parsed = res.ok ? parseDominosPromos(res.text, { pageUrl: url, now }) : [];
    rawItems.push(...parsed);
    recordSource('dominos-official', url, res.status, parsed.length);
  } catch (err) {
    recordSource('dominos-official', 'https://dominos.vn/khuyen-mai', 0, 0, err.message);
  }

  // 2b. Official Pizza Hut homepage promo sections (no announced end date → daily recheck label)
  try {
    const url = 'https://pizzahut.vn/';
    const res = await fetchPublic(url, { fetchImpl, timeoutMs });
    const parsed = res.ok ? parsePizzaHutHomePromos(res.text, { pageUrl: url, now }) : [];
    rawItems.push(...parsed);
    recordSource('pizza-hut-official', url, res.status, parsed.length, parsed.length ? 'recheck_daily' : null);
  } catch (err) {
    recordSource('pizza-hut-official', 'https://pizzahut.vn/', 0, 0, err.message);
  }

  // 3. Public drink-chain promo tracker (2ly.vn: Highlands, Katinat, Phuc Long, Phe La, The Coffee House, Cong Ca Phe)
  const guideStartByChain = {};
  for (const [key, guideUrl] of [
    ['highlands-jcb', 'https://2ly.vn/huong-dan/highlands-giam-50-the-jcb-vietcombank'],
    ['highlands-momo', 'https://2ly.vn/huong-dan/highlands-mua-1-tang-1'],
    ['katinat', 'https://2ly.vn/huong-dan/ma-giam-gia-katinat'],
  ]) {
    try {
      const gRes = await fetchPublic(guideUrl, { fetchImpl, timeoutMs });
      if (gRes.ok) {
        const dt = extractEarliestStartFromGuide(gRes.text, todayVn);
        if (dt) guideStartByChain[key] = dt;
      }
    } catch {
      // guide is optional fallback for start date
    }
  }

  for (const [chainId, slug] of [
    ['highlands', '/highlands-coffee'],
    ['katinat', '/katinat'],
    ['phuc-long', '/phuc-long'],
    ['phe-la', '/phe-la'],
    ['the-coffee-house', '/the-coffee-house'],
    ['cong-ca-phe', '/cong-ca-phe'],
  ]) {
    const url = `https://2ly.vn${slug}`;
    try {
      const res = await fetchPublic(url, { fetchImpl, timeoutMs });
      let parsed = [];
      if (res.ok) {
        const defaultStart = chainId === 'katinat' ? guideStartByChain.katinat : null;
        parsed = parse2lyOffers(res.text, { pageUrl: url, chainId, defaultStartsAt: defaultStart, now }).map((o) => {
          if (!o.starts_at && chainId === 'highlands') {
            if (/jcb|vietcombank/i.test(o.title + ' ' + o.conditions) && guideStartByChain['highlands-jcb']) {
              return { ...o, starts_at: guideStartByChain['highlands-jcb'] };
            }
            if (/momo/i.test(o.title + ' ' + o.conditions) && guideStartByChain['highlands-momo']) {
              return { ...o, starts_at: guideStartByChain['highlands-momo'] };
            }
          }
          return o;
        });
        rawItems.push(...parsed);
      }
      recordSource(`2ly-${chainId}`, url, res.status, parsed.length);
    } catch (err) {
      recordSource(`2ly-${chainId}`, url, 0, 0, err.message);
    }
  }

  // 4. Official WordPress promo monitors (Phe La, Katinat, Trung Nguyen E-Coffee, Gong Cha)
  for (const [chainId, chainName, sourceHost, apiUrl] of [
    ['phe-la', 'Phê La', 'phela.vn', 'https://phela.vn/wp-json/wp/v2/posts?per_page=10'],
    ['katinat', 'Katinat', 'katinat.vn', 'https://katinat.vn/wp-json/wp/v2/posts?per_page=10'],
    ['trung-nguyen', 'Trung Nguyên E-Coffee', 'trungnguyenecoffee.com', 'https://trungnguyenecoffee.com/wp-json/wp/v2/posts?per_page=10'],
    ['gong-cha', 'Gong Cha', 'gongcha.com.vn', 'https://gongcha.com.vn/wp-json/wp/v2/posts?per_page=10'],
  ]) {
    try {
      const res = await fetchPublic(apiUrl, { fetchImpl, timeoutMs });
      let parsed = [];
      if (res.ok) {
        try {
          const posts = JSON.parse(res.text);
          parsed = parseWordPressPromos(posts, { chainId, chainName, sourceHost, now });
          rawItems.push(...parsed);
        } catch {
          // non-JSON response
        }
      }
      recordSource(`${chainId}-wp`, apiUrl, res.status, parsed.length);
    } catch (err) {
      recordSource(`${chainId}-wp`, apiUrl, 0, 0, err.message);
    }
  }

  // 5. Public Da Nang restaurant promos (pasgo.vn/da-nang)
  try {
    const listUrl = 'https://pasgo.vn/da-nang';
    const listRes = await fetchPublic(listUrl, { fetchImpl, timeoutMs });
    let count = 0;
    if (listRes.ok) {
      const venueUrls = [...new Set([...listRes.text.matchAll(/href="(https:\/\/pasgo\.vn\/nha-hang\/[^"]+)"/gi)].map((m) => m[1]))].slice(0, 12);
      for (const vUrl of venueUrls) {
        try {
          const vRes = await fetchPublic(vUrl, { fetchImpl, timeoutMs });
          if (!vRes.ok) continue;
          const parsed = parsePasgoDaNangPromo(vRes.text, { pageUrl: vUrl, now });
          if (parsed) {
            rawItems.push(parsed);
            count++;
          }
        } catch {
          // skip individual page timeout
        }
      }
    }
    recordSource('pasgo-da-nang', listUrl, listRes.status, count);
  } catch (err) {
    recordSource('pasgo-da-nang', 'https://pasgo.vn/da-nang', 0, 0, err.message);
  }

  const goldenGate = await fetchGoldenGatePromos({fetchImpl, now, timeoutMs});
  rawItems.push(...goldenGate.rawItems);
  sourceReports.push(...goldenGate.sourceReports);
  return { rawItems, sourceReports, goldenGateFailed: goldenGate.failed };
}

export function venuePromosExitCode(result) { return result.failed ? 1 : 0; }

export async function runVenuePromosJob({
  root = '.',
  outFile = DEFAULT_OUT,
  fixtureFile = null,
  fetchImpl = fetch,
  now = Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  writeOutput = true,
} = {}) {
  const resolvedOut = resolve(root, outFile);
  let rawItems = [];
  let sourceReports = [];
  let fixtureOnly = false;
  let goldenGateFailed = false;

  if (fixtureFile) {
    fixtureOnly = true;
    const fx = await readJsonSafe(resolve(root, fixtureFile));
    if (!fx || !Array.isArray(fx.items)) {
      throw new Error(`VENUE_PROMOS_FIXTURE_INVALID: ${fixtureFile}`);
    }
    rawItems = fx.items;
    sourceReports = [{ source_id: 'fixture', url: fixtureFile, http_status: 200, candidates: rawItems.length }];
  } else {
    const fetched = await fetchAllPublicSources({ fetchImpl, now, timeoutMs });
    rawItems = fetched.rawItems;
    sourceReports = fetched.sourceReports;
    goldenGateFailed = fetched.goldenGateFailed;
    // Browser-rendered official pages (qa/fnb-promos-harvest.cjs) → state/inbox/fnb-promos/lotteria-<day>.json, fresh ≤ 36 h.
    const inboxDir = resolve(root, 'state/inbox/fnb-promos');
    let lotteriaPages = null;
    let lotteriaFile = null;
    try {
      const names = (await readdir(inboxDir)).filter((n) => /^lotteria-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
      if (names.length) {
        lotteriaFile = names[names.length - 1];
        const doc = await readJsonSafe(resolve(inboxDir, lotteriaFile));
        const age = doc ? now - Date.parse(doc.generated_at || '') : Infinity;
        if (doc && Array.isArray(doc.pages) && age >= 0 && age <= 36 * 3600 * 1000) lotteriaPages = doc.pages;
      }
    } catch {
      // inbox optional
    }
    const lotteriaRaw = parseLotteriaPromoPages(lotteriaPages || [], { now });
    rawItems.push(...lotteriaRaw);
    sourceReports.push({
      source_id: 'lotteria-official',
      url: 'https://www.lotteria.vn/promotion',
      http_status: lotteriaPages ? 200 : 0,
      candidates: lotteriaRaw.length,
      ...(lotteriaPages ? {} : { note: lotteriaFile ? `stale_or_invalid:${lotteriaFile}` : 'no_harvest_file' }),
    });
  }

  let report = collectVenuePromos(rawItems, { now, sourceReports });
  if (fixtureOnly) report = { ...report, fixtureOnly: true };
  if (goldenGateFailed) report = {...report, escalation: 'LEO_THANG', golden_gate_reason: 'GOLDEN_GATE_SOURCE_HELD',
    ...(report.status === 'READY' ? {status: 'HELD', reason: 'GOLDEN_GATE_SOURCE_HELD'} : {})};

  // Circuit breaker: on live failure (0 active items), keep still-unexpired previous items on disk with HELD status
  // while still marking this run as an error so feed-jobs/alerts fail loudly.
  let runFailed = report.status !== 'READY';
  if (!fixtureOnly && (report.summary.active_count === 0 || goldenGateFailed)) {
    const prev = await readJsonSafe(resolvedOut);
    const retained = prev ? selectActiveVenuePromos(prev, { now }) : [];
    if (retained.length > 0) {
      const merged = collectVenuePromos([...report.items, ...retained], {now});
      const items = merged.items;
      report = {
        ...report,
        status: 'HELD',
        reason: goldenGateFailed && report.summary.active_count > 0 ? 'GOLDEN_GATE_SOURCE_HELD' : 'ZERO_LIVE_PROMOS_RETAINED_PREVIOUS',
        retained_previous: true,
        items,
        summary: {
          ...report.summary,
          active_count: items.length,
          chain_count: new Set(items.map((x) => x.chain_id)).size,
          chains: [...new Set(items.map((x) => x.chain_id))].sort(),
          by_type: merged.summary.by_type,
        },
      };
    }
  }

  if (writeOutput) {
    // at-campaigns-promos-job owns approved_fnb_campaigns inside the same file (AccessTrade deeplinks);
    // keep it across venue refreshes so a rerun here never drops the affiliate block.
    if (!fixtureOnly) {
      const prevDoc = await readJsonSafe(resolvedOut);
      if (prevDoc && Array.isArray(prevDoc.items) && prevDoc.items.length) {
        report = { ...report, items: preservePromoGoPaths(report.items, prevDoc.items) };
      }
      if (prevDoc && Array.isArray(prevDoc.approved_fnb_campaigns) && !report.approved_fnb_campaigns) {
        report = { ...report, approved_fnb_campaigns: prevDoc.approved_fnb_campaigns };
      }
    }
    await atomicWriteJson(resolvedOut, report);
  }

  return { report, failed: runFailed, outFile: resolvedOut };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const useFixture = args.includes('--fixture') || args.includes('--fixtures');
  const outIdx = args.indexOf('--out');
  const outFile = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : (useFixture ? 'state/cloud-fixtures/venue-promos.json' : DEFAULT_OUT);
  const nowArgIdx = args.indexOf('--now');
  const now = nowArgIdx >= 0 && args[nowArgIdx + 1] ? Date.parse(args[nowArgIdx + 1]) : (useFixture ? Date.parse('2026-12-02T09:00:00+07:00') : Date.now());

  try {
    if (args.includes('--check-golden-gate')) {
      const result = checkGoldenGatePromos(await readJsonSafe(resolve(outFile)), {now});
      console.log(JSON.stringify({status: result.failed ? 'HELD' : 'READY', ...result}));
      if (result.failed) console.error('LEO_THANG GOLDEN_GATE_BELOW_MIN_ACTIVE');
      process.exitCode = venuePromosExitCode(result);
    } else {
    const { report, failed } = await runVenuePromosJob({
      outFile,
      fixtureFile: useFixture ? DEFAULT_FIXTURE : null,
      now,
    });
    console.log(
      JSON.stringify({
        status: report.status,
        reason: report.reason ?? null,
        as_of_vn: report.as_of_vn,
        active_count: report.summary.active_count,
        chain_count: report.summary.chain_count,
        chains: report.summary.chains,
        by_type: report.summary.by_type,
        conditions_complete_pct: report.summary.conditions_complete_pct,
        dropped: report.summary.dropped,
        outFile,
      })
    );
    if (failed) console.error('LEO_THANG ' + (report.golden_gate_reason || report.reason || 'VENUE_PROMOS_HELD'));
    process.exitCode = venuePromosExitCode({failed});
    }
  } catch (err) {
    console.error('LEO_THANG VENUE_PROMOS_JOB_FAILED:', err.message);
    process.exitCode = 1;
  }
}
