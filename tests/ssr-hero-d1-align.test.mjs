import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {enrichSnapshotFromBundle, alignSsrHeroWithD1, pickSsrHeroId} from '../lib/d1-enrich-from-bundle.mjs';

const NOW = Date.parse('2026-12-08T05:00:00Z');
const ev = (sale, list, obs = '2026-12-08T03:00:00Z', url = 'https://shopee.vn/product/1/100') => ({
  listingPrice: list,
  salePrice: sale,
  sourceUrl: url,
  observedAt: obs,
  basis: 'SAME_LISTING_SAME_OBSERVATION'
});

const mkDeal = (id, rank, price, over = {}) => ({
  id,
  rank,
  title: 'Tai nghe Bluetooth ' + id,
  platform: 'shopee',
  status: 'AVAILABLE',
  priceVnd: price,
  image: 'https://down-vn.img.susercontent.com/file/' + id + '.webp',
  expiresAt: '2026-12-09T05:00:00Z',
  source: {label: 'Shopee', checkedAt: '2026-12-08T04:00:00Z', goPath: '/go/snapshot-' + String(rank).padStart(24, '0')},
  goPath: '/go/snapshot-' + String(rank).padStart(24, '0'),
  ...over
});

test('TDD: enrichSnapshotFromBundle gắn discountEvidence + source.url cùng giá và không bao giờ chép ảnh /assets cục bộ sang D1', () => {
  const d1 = {
    shelves: [{
      id: 'deals',
      items: [
        mkDeal('d1', 1, 250000),
        mkDeal('d2', 2, 199000)
      ]
    }]
  };
  const bundleSnap = {
    shelves: [{
      id: 'deals',
      items: [
        mkDeal('d1', 1, 250000, {
          image: '/assets/deals/shopee-d1.webp',
          discountEvidence: ev(250000, 390000),
          source: {label: 'Shopee', checkedAt: '2026-12-08T04:00:00Z', goPath: '/go/snapshot-' + '1'.padStart(24, '0'), url: 'https://shopee.vn/product/1/100'}
        }),
        mkDeal('d2', 2, 199000, {
          image: '/assets/deals/shopee-d2.webp',
          discountEvidence: ev(199000, 320000, '2026-12-05T00:00:00Z') // quá hạn > 48h -> phải chặn
        })
      ]
    }]
  };

  const r = enrichSnapshotFromBundle(d1, bundleSnap, {now: NOW});
  assert.equal(r.items, 1);
  assert.deepEqual(d1.shelves[0].items[0].discountEvidence, ev(250000, 390000));
  assert.equal(d1.shelves[0].items[0].source.url, 'https://shopee.vn/product/1/100');
  assert.equal(d1.shelves[0].items[0].image, 'https://down-vn.img.susercontent.com/file/d1.webp');
  assert.equal(d1.shelves[0].items[1].discountEvidence, undefined, 'bằng chứng quá 48h không được gắn');
});

test('TDD: alignSsrHeroWithD1 đưa đúng món Hero SSR của gói lên deals[0] trên D1 khi cùng id + cùng giá + còn hạn, giữ rank liên tiếp 1..N', () => {
  const d1 = {
    shelves: [{
      id: 'deals',
      items: [
        mkDeal('plain-first', 1, 65000),
        mkDeal('mid', 2, 150000),
        mkDeal('hero-ssr', 3, 299000, {saving_vnd: 120000, price_original: 419000, discountEvidence: ev(299000, 419000)})
      ]
    }]
  };
  const bundleSnap = {
    shelves: [{
      id: 'deals',
      items: [
        mkDeal('plain-first', 1, 65000, {image: '/assets/deals/p1.webp'}),
        mkDeal('hero-ssr', 2, 299000, {image: '/assets/deals/hero.webp', saving_vnd: 120000, price_original: 419000, discountEvidence: ev(299000, 419000)})
      ]
    }]
  };

  assert.equal(pickSsrHeroId(bundleSnap.shelves[0].items, {now: NOW}), 'hero-ssr');
  const res = alignSsrHeroWithD1(d1, bundleSnap, {now: NOW});
  assert.equal(res.aligned, true);
  assert.equal(res.heroId, 'hero-ssr');
  assert.equal(res.fromIndex, 2);
  assert.deepEqual(d1.shelves[0].items.map(x => [x.id, x.rank]), [
    ['hero-ssr', 1],
    ['plain-first', 2],
    ['mid', 3]
  ]);
  assert.equal(d1.shelves[0].items[0].image, 'https://down-vn.img.susercontent.com/file/hero-ssr.webp');
});

test('TDD: alignSsrHeroWithD1 từ chối đôn món khi đổi giá, hết hạn, không AVAILABLE hoặc giá treo list_over_history', () => {
  const bundleSnap = {
    shelves: [{
      id: 'deals',
      items: [
        mkDeal('hero-ssr', 1, 299000, {image: '/assets/deals/hero.webp', saving_vnd: 120000, price_original: 419000, discountEvidence: ev(299000, 419000)})
      ]
    }]
  };

  // Đổi giá trên D1 -> không đôn
  const d1PriceChanged = {shelves: [{id: 'deals', items: [mkDeal('first', 1, 120000), mkDeal('hero-ssr', 2, 319000)]}]};
  assert.equal(alignSsrHeroWithD1(d1PriceChanged, bundleSnap, {now: NOW}).aligned, false);
  assert.equal(d1PriceChanged.shelves[0].items[0].id, 'first');

  // Hết hạn trên D1 -> không đôn
  const d1Expired = {shelves: [{id: 'deals', items: [mkDeal('first', 1, 120000), mkDeal('hero-ssr', 2, 299000, {expiresAt: '2026-12-08T04:00:00Z'})]}]};
  assert.equal(alignSsrHeroWithD1(d1Expired, bundleSnap, {now: NOW}).aligned, false);

  // Không AVAILABLE -> không đôn
  const d1Held = {shelves: [{id: 'deals', items: [mkDeal('first', 1, 120000), mkDeal('hero-ssr', 2, 299000, {status: 'NEEDS_AFFILIATE'})]}]};
  assert.equal(alignSsrHeroWithD1(d1Held, bundleSnap, {now: NOW}).aligned, false);

  // list_over_history === true -> không gắn discountEvidence và không đôn
  const d1OverHist = {shelves: [{id: 'deals', items: [mkDeal('first', 1, 120000), mkDeal('hero-ssr', 2, 299000, {list_over_history: true})]}]};
  enrichSnapshotFromBundle(d1OverHist, bundleSnap, {now: NOW});
  assert.equal(d1OverHist.shelves[0].items[1].discountEvidence, undefined);
  assert.equal(alignSsrHeroWithD1(d1OverHist, bundleSnap, {now: NOW}).aligned, false);
});

test('E2E: publish-d1-enrich --dry-run --d1-file báo cáo heroAlign thật và giữ tổng byte dưới trần cứng', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jayt-ssr-hero-'));
  try {
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const freshEv = ev(299000, 419000, nowIso);
    const d1Payload = {
      generatedAt: nowIso,
      snapshot: {
        generatedAt: nowIso,
        shelves: [{
          id: 'deals',
          items: [
            mkDeal('plain-first', 1, 65000, {expiresAt: expIso}),
            mkDeal('hero-ssr', 2, 299000, {expiresAt: expIso})
          ]
        }]
      },
      routes: []
    };
    const bundlePayload = {
      generatedAt: nowIso,
      snapshot: {
        generatedAt: nowIso,
        shelves: [{
          id: 'deals',
          items: [
            mkDeal('plain-first', 1, 65000, {image: '/assets/deals/p1.webp', expiresAt: expIso}),
            mkDeal('hero-ssr', 2, 299000, {image: '/assets/deals/hero.webp', expiresAt: expIso, saving_vnd: 120000, price_original: 419000, discountEvidence: freshEv})
          ]
        }]
      },
      routes: []
    };
    const bPath = join(dir, 'bundle.json');
    const dPath = join(dir, 'd1.json');
    await writeFile(bPath, JSON.stringify(bundlePayload), 'utf8');
    await writeFile(dPath, JSON.stringify(d1Payload), 'utf8');
    const stdout = execFileSync(process.execPath, ['scripts/publish-d1-enrich.mjs', bPath, '--dry-run', '--d1-file', dPath], {encoding: 'utf8'});
    const out = JSON.parse(stdout.trim());
    assert.equal(out.status, 'DRY_RUN');
    assert.equal(out.heroAlign.aligned, true);
    assert.equal(out.heroAlign.heroId, 'hero-ssr');
    assert.equal(out.heroAlign.fromIndex, 1);
    assert.ok(out.bytes < 8.5 * 1024 * 1024);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
