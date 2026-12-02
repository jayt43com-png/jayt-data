import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CONFIG_URL = new URL('../config/seo-meta-5-pages.json', import.meta.url);
const EXPECTED_ROUTES = ['/', '/mua', '/ma', '/da-nang', '/sach'];
const BASE_URL = 'https://jayt43.com';
const TITLE_MAX_LENGTH = 60;
const DESCRIPTION_MAX_LENGTH = 155;

const EXCLAMATION_PATTERN = /!/;
const NHE_PATTERN = /(?<![\p{L}\p{N}_])nhé(?![\p{L}\p{N}_])/iu;
const BANNED_WORD_PATTERNS = [
  /(?<![\p{L}\p{N}_])hot(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])sốc(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])siêu(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])hoa\s+hồng(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])khủng(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])sập\s+sàn(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])bùng\s+nổ(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])cháy\s+hàng(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])cam\s+kết(?![\p{L}\p{N}_])/iu
];
const VIETNAMESE_DIACRITIC_PATTERN =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;
const PLACEHOLDER_PATTERN = /\{[^}]+\}/;
const DIGIT_PATTERN = /\d/;

function expectedCanonicalFor(route) {
  return route === '/' ? `${BASE_URL}/` : `${BASE_URL}${route}`;
}

function getCustomerTexts(page) {
  if (!page || typeof page !== 'object') {
    return [];
  }
  const og = page.og && typeof page.og === 'object' ? page.og : {};
  return [
    ['title', page.title],
    ['description', page.description],
    ['og.title', og.title],
    ['og.description', og.description]
  ];
}

function validateSeoConfig(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object') {
    return { ok: false, errors: ['Cấu hình SEO thiếu hoặc không phải đối tượng'] };
  }
  if (!Array.isArray(cfg.pages) || cfg.pages.length === 0) {
    return { ok: false, errors: ['Danh sách pages bị thiếu hoặc rỗng'] };
  }

  const seenRoutes = new Set();
  for (const page of cfg.pages) {
    if (!page || typeof page !== 'object') {
      errors.push('Phần tử trang không hợp lệ');
      continue;
    }

    const route = typeof page.route === 'string' ? page.route : '';
    if (!route) {
      errors.push('Thiếu route');
    } else {
      seenRoutes.add(route);
    }

    if (typeof page.title !== 'string' || page.title.trim().length === 0) {
      errors.push(`${route}: thiếu title`);
    } else if (page.title.length > TITLE_MAX_LENGTH) {
      errors.push(`${route}: title vượt ${TITLE_MAX_LENGTH} ký tự (${page.title.length})`);
    }

    if (typeof page.description !== 'string' || page.description.trim().length === 0) {
      errors.push(`${route}: thiếu description`);
    } else if (page.description.length > DESCRIPTION_MAX_LENGTH) {
      errors.push(
        `${route}: description vượt ${DESCRIPTION_MAX_LENGTH} ký tự (${page.description.length})`
      );
    }

    const expectedCanonical = route ? expectedCanonicalFor(route) : '';
    if (typeof page.canonical !== 'string' || page.canonical !== expectedCanonical) {
      errors.push(`${route}: canonical sai (${page.canonical})`);
    }

    const og = page.og;
    if (!og || typeof og !== 'object') {
      errors.push(`${route}: thiếu khối og`);
    } else {
      if (typeof og.title !== 'string' || og.title.trim().length === 0) {
        errors.push(`${route}: thiếu og.title`);
      } else if (og.title.length > TITLE_MAX_LENGTH) {
        errors.push(`${route}: og.title vượt ${TITLE_MAX_LENGTH} ký tự`);
      }

      if (typeof og.description !== 'string' || og.description.trim().length === 0) {
        errors.push(`${route}: thiếu og.description`);
      } else if (og.description.length > DESCRIPTION_MAX_LENGTH) {
        errors.push(`${route}: og.description vượt ${DESCRIPTION_MAX_LENGTH} ký tự`);
      }

      if (og.url !== page.canonical) {
        errors.push(`${route}: og.url không khớp canonical`);
      }
    }

    for (const [field, value] of getCustomerTexts(page)) {
      if (typeof value !== 'string') {
        continue;
      }
      if (EXCLAMATION_PATTERN.test(value)) {
        errors.push(`${route}.${field}: chứa dấu chấm than`);
      }
      if (NHE_PATTERN.test(value)) {
        errors.push(`${route}.${field}: chứa từ "nhé"`);
      }
      for (const pattern of BANNED_WORD_PATTERNS) {
        if (pattern.test(value)) {
          errors.push(`${route}.${field}: chứa từ cấm ${pattern}`);
        }
      }
      if (PLACEHOLDER_PATTERN.test(value)) {
        errors.push(`${route}.${field}: còn biến mẫu chưa thay`);
      }
      if (DIGIT_PATTERN.test(value)) {
        errors.push(`${route}.${field}: chứa chữ số tĩnh dễ bịa số`);
      }
    }
  }

  for (const requiredRoute of EXPECTED_ROUTES) {
    if (!seenRoutes.has(requiredRoute)) {
      errors.push(`Thiếu route bắt buộc: ${requiredRoute}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

const config = JSON.parse(readFileSync(CONFIG_URL, 'utf8'));
const pagesByRoute = new Map(
  Array.isArray(config?.pages) ? config.pages.map((p) => [p?.route, p]) : []
);

test('01. đọc và parse được config/seo-meta-5-pages.json hợp lệ', () => {
  assert.equal(typeof config, 'object');
  assert.notEqual(config, null);
  assert.equal(config.baseUrl, BASE_URL);
  assert.ok(Array.isArray(config.pages));
  assert.equal(config.pages.length, 5);
  assert.deepEqual(validateSeoConfig(config), { ok: true, errors: [] });
});

test('02. khai báo đủ đúng 5 route /, /mua, /ma, /da-nang, /sach và không trùng lặp', () => {
  const routes = config.pages.map((p) => p.route);
  assert.deepEqual(routes, EXPECTED_ROUTES);
  assert.equal(new Set(routes).size, EXPECTED_ROUTES.length);
});

test('03. mọi trang đều có title khác rỗng và độ dài <= 60 ký tự', () => {
  for (const page of config.pages) {
    assert.equal(typeof page.title, 'string', `${page.route}: title phải là chuỗi`);
    assert.ok(page.title.trim().length > 0, `${page.route}: title không được rỗng`);
    assert.equal(page.title, page.title.trim(), `${page.route}: title thừa khoảng trắng đầu/cuối`);
    assert.ok(
      page.title.length <= TITLE_MAX_LENGTH,
      `${page.route}: title dài ${page.title.length} > ${TITLE_MAX_LENGTH}`
    );
  }
});

test('04. mọi trang đều có meta description khác rỗng và độ dài <= 155 ký tự', () => {
  for (const page of config.pages) {
    assert.equal(typeof page.description, 'string', `${page.route}: description phải là chuỗi`);
    assert.ok(page.description.trim().length > 0, `${page.route}: description không được rỗng`);
    assert.equal(
      page.description,
      page.description.trim(),
      `${page.route}: description thừa khoảng trắng đầu/cuối`
    );
    assert.ok(
      page.description.length <= DESCRIPTION_MAX_LENGTH,
      `${page.route}: description dài ${page.description.length} > ${DESCRIPTION_MAX_LENGTH}`
    );
  }
});

test('05. canonical của 5 trang dùng đúng tiền tố https://jayt43.com và khớp route', () => {
  for (const page of config.pages) {
    const expected = expectedCanonicalFor(page.route);
    assert.equal(page.canonical, expected);
    assert.ok(page.canonical.startsWith(BASE_URL));
    const parsed = new URL(page.canonical);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.hostname, 'jayt43.com');
    assert.equal(parsed.pathname, page.route);
    assert.equal(parsed.search, '');
    assert.equal(parsed.hash, '');
  }
});

test('06. mọi trang đều có đủ OG title, OG description và OG url khớp canonical', () => {
  for (const page of config.pages) {
    assert.equal(typeof page.og, 'object');
    assert.notEqual(page.og, null);
    assert.equal(page.og.type, 'website');
    assert.equal(page.og.locale, 'vi_VN');
    assert.equal(page.og.siteName, 'JayT');
    assert.equal(page.og.url, page.canonical);
    assert.ok(page.og.title.trim().length > 0 && page.og.title.length <= TITLE_MAX_LENGTH);
    assert.ok(
      page.og.description.trim().length > 0 && page.og.description.length <= DESCRIPTION_MAX_LENGTH
    );
  }
});

test('07. không trang nào chứa dấu chấm than trong title, description hoặc OG', () => {
  for (const page of config.pages) {
    for (const [field, value] of getCustomerTexts(page)) {
      assert.doesNotMatch(
        value,
        EXCLAMATION_PATTERN,
        `${page.route}.${field} không được chứa dấu chấm than`
      );
    }
  }
});

test('08. không trang nào chứa từ "nhé" trong title, description hoặc OG', () => {
  for (const page of config.pages) {
    for (const [field, value] of getCustomerTexts(page)) {
      assert.doesNotMatch(value, NHE_PATTERN, `${page.route}.${field} không được chứa từ "nhé"`);
    }
  }
});

test('09. không trang nào chứa từ cấm (hot, sốc, siêu, hoa hồng, khủng, sập sàn...)', () => {
  for (const page of config.pages) {
    for (const [field, value] of getCustomerTexts(page)) {
      for (const pattern of BANNED_WORD_PATTERNS) {
        assert.doesNotMatch(
          value,
          pattern,
          `${page.route}.${field} dính từ cấm ${pattern}`
        );
      }
    }
  }
});

test('10. không bịa số và không còn biến mẫu chưa thay trong nội dung SEO tĩnh', () => {
  for (const page of config.pages) {
    for (const [field, value] of getCustomerTexts(page)) {
      assert.doesNotMatch(value, PLACEHOLDER_PATTERN, `${page.route}.${field} còn biến mẫu`);
      assert.doesNotMatch(value, DIGIT_PATTERN, `${page.route}.${field} không nên gán cứng số`);
    }
  }
});

test('11. title, description, canonical và OG giữa 5 trang đều duy nhất', () => {
  assert.equal(new Set(config.pages.map((p) => p.title)).size, 5);
  assert.equal(new Set(config.pages.map((p) => p.description)).size, 5);
  assert.equal(new Set(config.pages.map((p) => p.canonical)).size, 5);
  assert.equal(new Set(config.pages.map((p) => p.og.title)).size, 5);
  assert.equal(new Set(config.pages.map((p) => p.og.description)).size, 5);
});

test('12. toàn bộ chữ khách thấy là tiếng Việt có dấu và không thừa khoảng trắng kép', () => {
  for (const page of config.pages) {
    for (const [field, value] of getCustomerTexts(page)) {
      assert.match(
        value,
        VIETNAMESE_DIACRITIC_PATTERN,
        `${page.route}.${field} phải là tiếng Việt có dấu`
      );
      assert.doesNotMatch(value, /\s{2,}/, `${page.route}.${field} có khoảng trắng kép`);
    }
  }
});

test('13. kiểm tra riêng trang chủ /: canonical và ngữ cảnh JayT Đà Nẵng', () => {
  const home = pagesByRoute.get('/');
  assert.ok(home);
  assert.equal(home.canonical, 'https://jayt43.com/');
  assert.match(home.title, /JayT/);
  assert.match(home.title, /Đà Nẵng/);
  assert.match(home.description, /giá thật/i);
});

test('14. kiểm tra riêng trang /mua và /ma: canonical và ngữ cảnh mua sắm, mã giảm', () => {
  const mua = pagesByRoute.get('/mua');
  const ma = pagesByRoute.get('/ma');
  assert.ok(mua);
  assert.ok(ma);
  assert.equal(mua.canonical, 'https://jayt43.com/mua');
  assert.match(mua.title, /giá thật/i);
  assert.equal(ma.canonical, 'https://jayt43.com/ma');
  assert.match(ma.title, /mã giảm giá/i);
  assert.match(ma.description, /đơn tối thiểu/i);
});

test('15. kiểm tra riêng trang /da-nang và /sach: canonical và ngữ cảnh địa phương, sách', () => {
  const daNang = pagesByRoute.get('/da-nang');
  const sach = pagesByRoute.get('/sach');
  assert.ok(daNang);
  assert.ok(sach);
  assert.equal(daNang.canonical, 'https://jayt43.com/da-nang');
  assert.match(daNang.title, /Đà Nẵng/);
  assert.match(daNang.description, /giờ mở cửa/i);
  assert.equal(sach.canonical, 'https://jayt43.com/sach');
  assert.match(sach.title, /sách/i);
  assert.match(sach.description, /sách/i);
});

test('16. hàm kiểm định xử lý an toàn khi dữ liệu thiếu (null, undefined, mảng rỗng)', () => {
  assert.equal(validateSeoConfig(null).ok, false);
  assert.equal(validateSeoConfig(undefined).ok, false);
  assert.equal(validateSeoConfig({}).ok, false);
  assert.equal(validateSeoConfig({ pages: [] }).ok, false);
});

test('17. hàm kiểm định bắt được lỗi vượt độ dài title/description và sai canonical', () => {
  const badTitle = structuredClone(config);
  badTitle.pages[0].title = 'A'.repeat(TITLE_MAX_LENGTH + 1);
  assert.equal(validateSeoConfig(badTitle).ok, false);

  const badDesc = structuredClone(config);
  badDesc.pages[0].description = 'B'.repeat(DESCRIPTION_MAX_LENGTH + 1);
  assert.equal(validateSeoConfig(badDesc).ok, false);

  const badCanonical = structuredClone(config);
  badCanonical.pages[1].canonical = 'http://jayt43.com/mua';
  assert.equal(validateSeoConfig(badCanonical).ok, false);
});

test('18. hàm kiểm định bắt được dấu chấm than, từ "nhé" và các từ cấm tiếng Việt có dấu', () => {
  const forbiddenSamples = [
    'JayT Đà Nẵng so giá thật!',
    'JayT Đà Nẵng so giá thật nhé',
    'JayT Đà Nẵng deal hot hôm nay',
    'JayT Đà Nẵng giảm sốc hôm nay',
    'JayT Đà Nẵng siêu tiết kiệm',
    'JayT Đà Nẵng nhận hoa hồng'
  ];

  for (const sample of forbiddenSamples) {
    const mutated = structuredClone(config);
    mutated.pages[0].title = sample;
    const result = validateSeoConfig(mutated);
    assert.equal(result.ok, false, `Phải chặn mẫu vi phạm: ${sample}`);
    assert.ok(result.errors.length >= 1);
  }
});
