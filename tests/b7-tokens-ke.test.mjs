import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TOKENS_PATH = path.join(ROOT_DIR, 'B7', 'tokens.json');
const KE_PATH = path.join(ROOT_DIR, 'B7', 'ke.json');

const HEX6_UPPER_RE = /^#[0-9A-F]{6}$/;
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function parseHexColor(hex) {
  if (typeof hex !== 'string') return null;
  const match = hex.trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  const value = match[1];
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}

function channelToLinear(channel) {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb) {
  if (!rgb || typeof rgb.r !== 'number' || typeof rgb.g !== 'number' || typeof rgb.b !== 'number') {
    return null;
  }
  return (
    0.2126 * channelToLinear(rgb.r) +
    0.7152 * channelToLinear(rgb.g) +
    0.0722 * channelToLinear(rgb.b)
  );
}

function contrastRatioHex(fgHex, bgHex) {
  const fg = parseHexColor(fgHex);
  const bg = parseHexColor(bgHex);
  if (!fg || !bg) return null;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function validateThemePairs(themeName, theme, contrastCfg) {
  const errors = [];
  if (!theme || typeof theme !== 'object') {
    return { ok: false, errors: [`Thieu doi tuong theme: ${themeName}`] };
  }
  const minText = Number(contrastCfg?.minNormalTextRatio) || 4.5;
  const minUi = Number(contrastCfg?.minUiComponentRatio) || 3.0;

  const textPairs = [
    ['textPrimary', 'bg'],
    ['textPrimary', 'surface'],
    ['textPrimary', 'surfaceSubtle'],
    ['textSecondary', 'bg'],
    ['textSecondary', 'surface'],
    ['textSecondary', 'surfaceSubtle'],
    ['textMuted', 'bg'],
    ['textMuted', 'surface'],
    ['textMuted', 'surfaceSubtle'],
    ['finalPriceText', 'finalPriceBg'],
    ['ctaText', 'ctaBg'],
    ['ctaText', 'ctaHoverBg'],
    ['buttonSecondaryText', 'buttonSecondaryBg'],
    ['badgeDealText', 'badgeDealBg'],
    ['badgeNeutralText', 'badgeNeutralBg']
  ];

  if (themeName === 'light') {
    textPairs.push(['finalPriceText', 'bg'], ['finalPriceText', 'surface']);
  }

  for (const [fgKey, bgKey] of textPairs) {
    const ratio = contrastRatioHex(theme[fgKey], theme[bgKey]);
    if (ratio === null) {
      errors.push(`${themeName}: mau khong hop le cho cap chu ${fgKey}/${bgKey}`);
    } else if (ratio < minText) {
      errors.push(
        `${themeName}: cap chu ${fgKey}(${theme[fgKey]}) tren ${bgKey}(${theme[bgKey]}) = ${ratio.toFixed(2)}:1 < ${minText}:1`
      );
    }
  }

  const buttonPairs = [
    ['ctaBg', 'bg'],
    ['ctaBg', 'surface'],
    ['ctaHoverBg', 'bg'],
    ['ctaHoverBg', 'surface'],
    ['buttonSecondaryBorder', 'bg'],
    ['buttonSecondaryBorder', 'surface'],
    ['buttonSecondaryBorder', 'buttonSecondaryBg'],
    ['borderInteractive', 'bg'],
    ['borderInteractive', 'surface']
  ];

  if (themeName === 'dark') {
    buttonPairs.push(
      ['ctaHoverBorder', 'bg'],
      ['ctaHoverBorder', 'surface'],
      ['ctaHoverBorder', 'ctaHoverBg'],
      ['finalPriceBg', 'bg'],
      ['finalPriceBg', 'surface']
    );
  }

  for (const [fgKey, bgKey] of buttonPairs) {
    const ratio = contrastRatioHex(theme[fgKey], theme[bgKey]);
    if (ratio === null) {
      errors.push(`${themeName}: mau khong hop le cho cap nut ${fgKey}/${bgKey}`);
    } else if (ratio < minUi) {
      errors.push(
        `${themeName}: cap nut ${fgKey}(${theme[fgKey]}) tren ${bgKey}(${theme[bgKey]}) = ${ratio.toFixed(2)}:1 < ${minUi}:1`
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

function validateKeConfig(ke) {
  const errors = [];
  if (!ke || typeof ke !== 'object') {
    return { ok: false, errors: ['ke.json rong hoac khong phai object'] };
  }
  if (typeof ke.selector_khoi_cap_1 !== 'string' || !ke.selector_khoi_cap_1.trim()) {
    errors.push('Thieu selector_khoi_cap_1');
  }
  if (!Array.isArray(ke.trang) || ke.trang.length === 0) {
    errors.push('Danh sach trang rong');
    return { ok: false, errors };
  }
  for (const page of ke.trang) {
    if (!page || typeof page !== 'object') {
      errors.push('Phan tu trang khong hop le');
      continue;
    }
    if (typeof page.id !== 'string' || !page.id.trim()) {
      errors.push('Trang thieu id');
    }
    if (typeof page.path !== 'string' || !page.path.startsWith('/')) {
      errors.push(`Trang ${page.id || 'khong_id'} co path khong hop le`);
    }
    if (!Number.isInteger(page.so_khoi_toi_da) || page.so_khoi_toi_da <= 0) {
      errors.push(`Trang ${page.id || 'khong_id'} co so_khoi_toi_da khong hop le`);
    }
    if (!Array.isArray(page.khoi_cho_phep) || page.khoi_cho_phep.length === 0) {
      errors.push(`Trang ${page.id || 'khong_id'} thieu khoi_cho_phep`);
    } else if (page.khoi_cho_phep.length > page.so_khoi_toi_da) {
      errors.push(`Trang ${page.id} co ${page.khoi_cho_phep.length} khoi > toi da ${page.so_khoi_toi_da}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

const tokens = readJsonFile(TOKENS_PATH);
const ke = readJsonFile(KE_PATH);

test('1. B7/tokens.json hop le JSON va du cac nhom cau hinh cot loi B7', () => {
  assert.equal(typeof tokens, 'object');
  assert.ok(tokens.colors && typeof tokens.colors === 'object');
  assert.ok(tokens.themes && tokens.themes.light && tokens.themes.dark);
  assert.ok(tokens.typography && typeof tokens.typography === 'object');
  assert.ok(tokens.contrast && typeof tokens.contrast === 'object');
  assert.ok(tokens.touchTarget && typeof tokens.touchTarget === 'object');
  assert.ok(Array.isArray(tokens.spacingPx) && tokens.spacingPx.length > 0);
  assert.ok(tokens.radiusPx && typeof tokens.radiusPx === 'object');
  assert.ok(tokens.budgets && typeof tokens.budgets === 'object');
});

test('2. B7/ke.json hop le JSON va du 8 trang theo dac ta B7', () => {
  const result = validateKeConfig(ke);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(ke.selector_khoi_cap_1, 'main > section[data-jayt-shelf]');
  assert.equal(ke.trang.length, 8);

  const expectedIds = [
    'trang_chu',
    'mua',
    'ma',
    'chi_tiet_mon',
    'da_nang',
    'the_quan',
    'seo_ma_shopee',
    'su_kien_12_12'
  ];
  assert.deepEqual(
    ke.trang.map((p) => p.id),
    expectedIds
  );
});

test('3. Giu cam dat #C2410C lam mau deal duy nhat va khong co mau la ngoai bo token', () => {
  assert.equal(tokens.colors.accent, '#C2410C');
  assert.equal(tokens.colors.accentHover, '#9A3412');
  assert.equal(tokens.themes.light.accent, '#C2410C');
  assert.equal(tokens.themes.dark.accent, '#C2410C');
  assert.equal(tokens.themes.light.ctaBg, '#C2410C');
  assert.equal(tokens.themes.dark.ctaBg, '#C2410C');
  assert.equal(tokens.themes.light.badgeDealBg, '#C2410C');
  assert.equal(tokens.themes.dark.badgeDealBg, '#C2410C');

  for (const neutralHex of tokens.colors.allowedNeutralHex) {
    const rgb = parseHexColor(neutralHex);
    assert.ok(rgb, `Mau trung tinh khong hop le: ${neutralHex}`);
    const spread = Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b);
    assert.ok(
      spread <= 15,
      `Mau ${neutralHex} co do lech kenh ${spread} > 15, khong phai trung tinh`
    );
  }

  const allowedSet = new Set([
    tokens.colors.accent,
    tokens.colors.accentHover,
    ...tokens.colors.allowedNeutralHex
  ]);

  for (const [themeName, themeObj] of Object.entries(tokens.themes)) {
    for (const [tokenKey, hex] of Object.entries(themeObj)) {
      assert.ok(
        allowedSet.has(hex),
        `themes.${themeName}.${tokenKey}=${hex} khong nam trong bang mau duoc phep`
      );
    }
  }
});

test('4. Tat ca ma mau trong B7/tokens.json dung dinh dang #RRGGBB in hoa', () => {
  assert.match(tokens.colors.accent, HEX6_UPPER_RE);
  assert.match(tokens.colors.accentHover, HEX6_UPPER_RE);
  for (const hex of tokens.colors.allowedNeutralHex) {
    assert.match(hex, HEX6_UPPER_RE, `allowedNeutralHex sai dinh dang: ${hex}`);
  }
  for (const [themeName, themeObj] of Object.entries(tokens.themes)) {
    for (const [tokenKey, hex] of Object.entries(themeObj)) {
      assert.match(hex, HEX6_UPPER_RE, `themes.${themeName}.${tokenKey} sai dinh dang: ${hex}`);
    }
  }
});

test('5. Do ty le tuong phan WCAG 2.1 that cua #FFFFFF tren #C2410C', () => {
  const ratio = contrastRatioHex('#FFFFFF', '#C2410C');
  assert.notEqual(ratio, null);
  assert.ok(
    ratio >= 5.15 && ratio <= 5.21,
    `Ky vong #FFFFFF tren #C2410C xap xi 5.18:1, do duoc ${ratio.toFixed(4)}:1`
  );
  assert.ok(ratio >= 4.5, `Tuong phan ${ratio.toFixed(2)}:1 < 4.5:1`);
  assert.ok(ratio >= 3.0, `Tuong phan ${ratio.toFixed(2)}:1 < 3.0:1`);
});

test('6. Ham tinh tuong phan WCAG 2.1 dung tren cac moc chuan va an toan voi du lieu sai', () => {
  assert.equal(Math.round(contrastRatioHex('#000000', '#FFFFFF')), 21);
  assert.equal(contrastRatioHex('#FFFFFF', '#FFFFFF'), 1);

  const terracottaOnBlack = contrastRatioHex('#C2410C', '#000000');
  assert.ok(terracottaOnBlack >= 4.0 && terracottaOnBlack < 4.5);
  assert.ok(terracottaOnBlack >= 3.0);

  assert.equal(contrastRatioHex(null, '#FFFFFF'), null);
  assert.equal(contrastRatioHex('#FFFFFF', undefined), null);
  assert.equal(contrastRatioHex('#XYZ', '#000000'), null);
});

test('7. Nen sang Apple: moi cap chu/nen dat >= 4.5:1', () => {
  assert.equal(tokens.themes.light.bg, '#FFFFFF');
  assert.equal(tokens.themes.light.surface, '#F5F5F7');

  const pairs = [
    ['textPrimary', 'bg'],
    ['textPrimary', 'surface'],
    ['textPrimary', 'surfaceSubtle'],
    ['textSecondary', 'bg'],
    ['textSecondary', 'surface'],
    ['textSecondary', 'surfaceSubtle'],
    ['textMuted', 'bg'],
    ['textMuted', 'surface'],
    ['textMuted', 'surfaceSubtle'],
    ['finalPriceText', 'bg'],
    ['finalPriceText', 'surface'],
    ['finalPriceText', 'finalPriceBg'],
    ['ctaText', 'ctaBg'],
    ['ctaText', 'ctaHoverBg'],
    ['buttonSecondaryText', 'buttonSecondaryBg'],
    ['badgeDealText', 'badgeDealBg'],
    ['badgeNeutralText', 'badgeNeutralBg']
  ];

  for (const [fgKey, bgKey] of pairs) {
    const ratio = contrastRatioHex(tokens.themes.light[fgKey], tokens.themes.light[bgKey]);
    assert.ok(
      ratio >= 4.5,
      `light ${fgKey}(${tokens.themes.light[fgKey]}) tren ${bgKey}(${tokens.themes.light[bgKey]}) = ${ratio?.toFixed(2)}:1 < 4.5:1`
    );
  }
});

test('8. Nen toi: moi cap chu/nen dat >= 4.5:1', () => {
  const pairs = [
    ['textPrimary', 'bg'],
    ['textPrimary', 'surface'],
    ['textPrimary', 'surfaceSubtle'],
    ['textSecondary', 'bg'],
    ['textSecondary', 'surface'],
    ['textSecondary', 'surfaceSubtle'],
    ['textMuted', 'bg'],
    ['textMuted', 'surface'],
    ['textMuted', 'surfaceSubtle'],
    ['finalPriceText', 'finalPriceBg'],
    ['ctaText', 'ctaBg'],
    ['ctaText', 'ctaHoverBg'],
    ['buttonSecondaryText', 'buttonSecondaryBg'],
    ['badgeDealText', 'badgeDealBg'],
    ['badgeNeutralText', 'badgeNeutralBg']
  ];

  for (const [fgKey, bgKey] of pairs) {
    const ratio = contrastRatioHex(tokens.themes.dark[fgKey], tokens.themes.dark[bgKey]);
    assert.ok(
      ratio >= 4.5,
      `dark ${fgKey}(${tokens.themes.dark[fgKey]}) tren ${bgKey}(${tokens.themes.dark[bgKey]}) = ${ratio?.toFixed(2)}:1 < 4.5:1`
    );
  }
});

test('9. Nen sang Apple: moi nut va vien tuong tac dat >= 3:1', () => {
  const pairs = [
    ['ctaBg', 'bg'],
    ['ctaBg', 'surface'],
    ['ctaHoverBg', 'bg'],
    ['ctaHoverBg', 'surface'],
    ['buttonSecondaryBorder', 'bg'],
    ['buttonSecondaryBorder', 'surface'],
    ['buttonSecondaryBorder', 'buttonSecondaryBg'],
    ['borderInteractive', 'bg'],
    ['borderInteractive', 'surface']
  ];

  for (const [fgKey, bgKey] of pairs) {
    const ratio = contrastRatioHex(tokens.themes.light[fgKey], tokens.themes.light[bgKey]);
    assert.ok(
      ratio >= 3.0,
      `light nut ${fgKey}(${tokens.themes.light[fgKey]}) tren ${bgKey}(${tokens.themes.light[bgKey]}) = ${ratio?.toFixed(2)}:1 < 3.0:1`
    );
  }
});

test('10. Nen toi: moi nut va vien tuong tac dat >= 3:1', () => {
  const pairs = [
    ['ctaBg', 'bg'],
    ['ctaBg', 'surface'],
    ['ctaHoverBg', 'bg'],
    ['ctaHoverBg', 'surface'],
    ['ctaHoverBorder', 'bg'],
    ['ctaHoverBorder', 'surface'],
    ['ctaHoverBorder', 'ctaHoverBg'],
    ['finalPriceBg', 'bg'],
    ['finalPriceBg', 'surface'],
    ['buttonSecondaryBorder', 'bg'],
    ['buttonSecondaryBorder', 'surface'],
    ['buttonSecondaryBorder', 'buttonSecondaryBg'],
    ['borderInteractive', 'bg'],
    ['borderInteractive', 'surface']
  ];

  for (const [fgKey, bgKey] of pairs) {
    const ratio = contrastRatioHex(tokens.themes.dark[fgKey], tokens.themes.dark[bgKey]);
    assert.ok(
      ratio >= 3.0,
      `dark nut ${fgKey}(${tokens.themes.dark[fgKey]}) tren ${bgKey}(${tokens.themes.dark[bgKey]}) = ${ratio?.toFixed(2)}:1 < 3.0:1`
    );
  }
});

test('11. Kiem tra co chu, vung cham 44x44, nguong tuong phan va ngan sach tai B7', () => {
  assert.ok(tokens.typography.minFontSizePx >= 12);
  assert.ok(tokens.typography.finalPriceMinPx >= 18);
  assert.ok(tokens.typography.whiteOnAccentMinPx >= 14);
  assert.ok(tokens.typography.whiteOnAccentMinWeight >= 700);
  assert.equal(tokens.typography.fontDisplay, 'swap');
  assert.ok(tokens.typography.maxPreloadFontFiles <= 1);

  assert.equal(tokens.contrast.minNormalTextRatio, 4.5);
  assert.equal(tokens.contrast.minUiComponentRatio, 3.0);

  assert.ok(tokens.touchTarget.minWidthPx >= 44);
  assert.ok(tokens.touchTarget.minHeightPx >= 44);

  assert.ok(tokens.budgets.homeJsGzipMaxKb <= 120);
  assert.ok(tokens.budgets.homeCssGzipMaxKb <= 30);
  assert.ok(tokens.budgets.aboveFoldImagesMaxKb <= 200);

  assert.deepEqual(tokens.colors.allowedAccentUsageSelectors, [
    '[data-jayt-cta]',
    '[data-jayt-final-price]',
    "[data-jayt-badge='dang-chot-nhat']"
  ]);
});

test('12. Kiem tra so khoi toi da va tinh duy nhat id/path/khoi tren 8 trang B7/ke.json', () => {
  const expectedMaxShelves = {
    trang_chu: 5,
    mua: 3,
    ma: 3,
    chi_tiet_mon: 4,
    da_nang: 4,
    the_quan: 3,
    seo_ma_shopee: 3,
    su_kien_12_12: 4
  };

  const seenIds = new Set();
  const seenPaths = new Set();

  for (const page of ke.trang) {
    assert.equal(seenIds.has(page.id), false, `Trung id trang: ${page.id}`);
    seenIds.add(page.id);

    assert.equal(seenPaths.has(page.path), false, `Trung path trang: ${page.path}`);
    seenPaths.add(page.path);

    assert.equal(page.so_khoi_toi_da, expectedMaxShelves[page.id]);
    assert.equal(page.khoi_cho_phep.length, page.so_khoi_toi_da);

    const shelfSet = new Set(page.khoi_cho_phep);
    assert.equal(shelfSet.size, page.khoi_cho_phep.length, `Trung ten khoi trong ${page.id}`);
    for (const shelf of page.khoi_cho_phep) {
      assert.match(shelf, KEBAB_RE, `Ten khoi khong phai kebab-case: ${shelf}`);
    }
  }
});

test('13. Giu luat khong them ke cho /ma (tab uu dai) va /da-nang (events=0)', () => {
  const maPage = ke.trang.find((p) => p.id === 'ma');
  assert.ok(maPage);
  assert.equal(maPage.so_khoi_toi_da, 3);
  assert.ok(maPage.khoi_cho_phep.includes('danh-sach-ve-ma-co-tab'));

  const daNangPage = ke.trang.find((p) => p.id === 'da_nang');
  assert.ok(daNangPage);
  assert.equal(daNangPage.so_khoi_toi_da, 4);
  assert.ok(daNangPage.khoi_cho_phep.includes('ke-su-kien-hoac-trang-thai-trong'));
  assert.equal(typeof daNangPage.luu_y_du_lieu, 'string');
  assert.ok(daNangPage.luu_y_du_lieu.includes('events=0'));
});

test('14. Bo kiem tra xu ly an toan khi du lieu thieu (null/undefined/mang rong) va xac thuc du 2 theme', () => {
  assert.equal(validateThemePairs('light', tokens.themes.light, tokens.contrast).ok, true);
  assert.equal(validateThemePairs('dark', tokens.themes.dark, tokens.contrast).ok, true);

  const nullThemeRes = validateThemePairs('light', null, tokens.contrast);
  assert.equal(nullThemeRes.ok, false);
  assert.ok(nullThemeRes.errors.length > 0);

  const emptyKeRes = validateKeConfig({ selector_khoi_cap_1: 'main > section', trang: [] });
  assert.equal(emptyKeRes.ok, false);
  assert.ok(emptyKeRes.errors.length > 0);

  const undefKeRes = validateKeConfig(undefined);
  assert.equal(undefKeRes.ok, false);
  assert.ok(undefKeRes.errors.length > 0);
});
