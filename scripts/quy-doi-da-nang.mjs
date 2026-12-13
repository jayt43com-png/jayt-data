import fs from 'node:fs';
import path from 'node:path';

export const REPO_INPUT_FILES = [
  'data/danang/cafe_28.json',
  'data/danang/quan_an_60.json',
  'data/danang/cafe_40_argon.json',
];

export const REPO_OUTPUT_FILE = 'data/quy-doi-da-nang.json';

export const EXAMPLE_SAVINGS_VND = [15000, 29000, 50000, 142000, 300000, 1400000];

const MIN_SAMPLES = 3;
const MAX_SAMPLES_PER_UNIT = 5;
const MIN_RATIO = 1;
const MAX_RATIO = 5;
const UI_MIN_SAVING_VND = 20000;

function isPositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function slugify(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  const vnMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (vnMatch) {
    const day = vnMatch[1].padStart(2, '0');
    const month = vnMatch[2].padStart(2, '0');
    return `${vnMatch[3]}-${month}-${day}`;
  }
  return null;
}

function formatNumberVi(value) {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatVnd(value) {
  return `${formatNumberVi(value)}đ`;
}

function formatQuantityVi(quantity) {
  return Number.isInteger(quantity) ? String(quantity) : String(quantity).replace('.', ',');
}

function compareAscii(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isRowVerified(row) {
  if (row.verified === false) return false;
  if (
    typeof row.verification_status === 'string' &&
    row.verification_status.trim().toUpperCase() === 'CHUA_XAC_MINH'
  ) {
    return false;
  }
  if (row.can_xac_minh === false && row.verified !== true) return false;
  return true;
}

function extractPriceVnd(row) {
  const rangePairs = [
    [row.price_per_cup_min_vnd, row.price_per_cup_max_vnd],
    [row.price_per_person_min_vnd, row.price_per_person_max_vnd],
    [row.price_min_vnd, row.price_max_vnd],
  ];

  for (const [minVal, maxVal] of rangePairs) {
    const hasMin = isPositiveNumber(minVal);
    const hasMax = isPositiveNumber(maxVal);
    if (hasMin && hasMax) {
      return (minVal + maxVal) / 2;
    }
    if (hasMin) return minVal;
    if (hasMax) return maxVal;
  }

  if (isPositiveNumber(row.verified_price_vnd)) {
    return row.verified_price_vnd;
  }
  if (isPositiveNumber(row.price_vnd)) {
    return row.price_vnd;
  }
  return null;
}

function getRowId(row, index) {
  if (typeof row.id === 'string' && row.id.trim()) return row.id.trim();
  if (typeof row.venue_id === 'string' && row.venue_id.trim()) return row.venue_id.trim();
  const slug = slugify(row.name);
  return slug || `row-${index + 1}`;
}

function isCafeRow(row) {
  if (row.unit === 'ly cà phê' || row.category === 'cafe') return true;
  if ('price_per_cup_min_vnd' in row || 'price_per_cup_max_vnd' in row) return true;
  if ('price_range_per_cup' in row || 'verified_price_vnd' in row) return true;
  if (typeof row.id === 'string' && row.id.startsWith('dn-cf-')) return true;
  if (!('price_per_person_min_vnd' in row) && !('price_per_person_max_vnd' in row)) {
    const norm = normalizeText(row.name);
    if (/\b(ca phe|coffee|cafe|phe la)\b/.test(norm) && !/(chay|vegetarian)/.test(norm)) {
      return true;
    }
  }
  return false;
}

function hasDishMatching(row, keyword) {
  if (!Array.isArray(row.signature_dishes)) return false;
  return row.signature_dishes.some((dish) => normalizeText(dish?.name).includes(keyword));
}

const UNIT_SPECS = [
  {
    unit: 'ly cà phê',
    match: (row) => isCafeRow(row),
  },
  {
    unit: 'tô mì Quảng',
    match: (row, normName) => !isCafeRow(row) && normName.includes('mi quang'),
  },
  {
    unit: 'bữa trưa',
    match: (row, normName) =>
      !isCafeRow(row) &&
      Array.isArray(row.tags) &&
      row.tags.includes('bua_trua') &&
      !/\b(hai san|com nieu|lau|nuong)\b/.test(normName),
  },
  {
    unit: 'ổ bánh mì',
    match: (row, normName) =>
      !isCafeRow(row) && normName.includes('banh mi') && !normName.includes('banh mi chao'),
  },
  {
    unit: 'tô bún chả cá',
    match: (row, normName) => !isCafeRow(row) && normName.includes('bun cha ca'),
  },
  {
    unit: 'tô bánh canh',
    match: (row, normName) => !isCafeRow(row) && normName.includes('banh canh'),
  },
  {
    unit: 'phần bánh xèo',
    match: (row, normName) => !isCafeRow(row) && normName.includes('banh xeo'),
  },
  {
    unit: 'phần cơm gà',
    match: (row, normName) => !isCafeRow(row) && normName.includes('com ga'),
  },
  {
    unit: 'bữa chay',
    match: (row, normName) =>
      !isCafeRow(row) && (normName.includes('chay') || normName.includes('vegetarian')),
  },
  {
    unit: 'phần bánh tráng cuốn thịt heo',
    match: (row, normName) =>
      !isCafeRow(row) &&
      !normName.includes('banh xeo') &&
      (normName.includes('banh trang') || hasDishMatching(row, 'banh trang cuon thit heo')),
  },
  {
    unit: 'bữa hải sản',
    match: (row, normName) => !isCafeRow(row) && normName.includes('hai san'),
  },
  {
    unit: 'tô bún mắm',
    match: (row, normName) => !isCafeRow(row) && normName.includes('bun mam'),
  },
  {
    unit: 'phần bánh bèo',
    match: (row, normName) => !isCafeRow(row) && normName.includes('banh beo'),
  },
  {
    unit: 'tô cơm hến',
    match: (row, normName) => !isCafeRow(row) && normName.includes('com hen'),
  },
  {
    unit: 'bữa lẩu nướng',
    match: (row, normName) =>
      !isCafeRow(row) &&
      !normName.includes('chay') &&
      (normName.includes('lau') || normName.includes('nuong')),
  },
  {
    unit: 'dĩa cơm tấm',
    match: (row, normName) => !isCafeRow(row) && normName.includes('com tam'),
  },
  {
    unit: 'ly Phê La',
    match: (row, normName) => isCafeRow(row) && normName.includes('phe la'),
  },
  {
    unit: 'vé xem phim',
    match: (row, normName) =>
      row.category === 'cinema' || normName.includes('ve xem phim') || normName.includes('cinema'),
  },
];

function computeMedian(sortedValues) {
  const n = sortedValues.length;
  if (n === 0) return null;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sortedValues[mid];
  return (sortedValues[mid - 1] + sortedValues[mid]) / 2;
}

function roundTo1000(vnd) {
  return Math.round(vnd / 1000) * 1000;
}

function pickRepresentativeSamples(sortedSamples, limit = MAX_SAMPLES_PER_UNIT) {
  const n = sortedSamples.length;
  if (n <= limit) return sortedSamples;
  const picked = [];
  for (let i = 0; i < limit; i += 1) {
    const idx = Math.floor((i * (n - 1)) / (limit - 1));
    picked.push(sortedSamples[idx]);
  }
  return picked;
}

export function chonDonViQuyDoi(savingVnd, units) {
  const exactMin = savingVnd / MAX_RATIO;
  const roundedMin = Math.ceil(exactMin / 1000) * 1000;
  const eligibleRange = {
    exact_min: exactMin,
    rounded_1000_min: roundedMin,
    max: savingVnd,
  };

  if (!isPositiveNumber(savingVnd) || savingVnd < UI_MIN_SAVING_VND) {
    return {
      saving_vnd: savingVnd,
      show_conversion: false,
      selected_unit: null,
      unit_price_vnd: null,
      quantity: null,
      display: null,
      eligible_unit_price_range_vnd: eligibleRange,
      reason: `Không hiện quy đổi: S = ${formatVnd(savingVnd)} nhỏ hơn ngưỡng hiển thị tối thiểu ${formatVnd(UI_MIN_SAVING_VND)}.`,
    };
  }

  const eligible = (Array.isArray(units) ? units : [])
    .filter(
      (item) =>
        item &&
        isPositiveNumber(item.price_vnd) &&
        Number.isInteger(item.n_samples) &&
        item.n_samples >= MIN_SAMPLES &&
        savingVnd >= item.price_vnd * MIN_RATIO &&
        savingVnd <= item.price_vnd * MAX_RATIO,
    )
    .sort(
      (a, b) =>
        b.price_vnd - a.price_vnd ||
        b.n_samples - a.n_samples ||
        compareAscii(a.unit, b.unit),
    );

  if (eligible.length === 0) {
    return {
      saving_vnd: savingVnd,
      show_conversion: false,
      selected_unit: null,
      unit_price_vnd: null,
      quantity: null,
      display: null,
      eligible_unit_price_range_vnd: eligibleRange,
      reason: `Không hiện quy đổi: không có đơn vị nào có giá trong [${formatVnd(roundedMin)}, ${formatVnd(savingVnd)}] thỏa ${MIN_RATIO} <= S / price_vnd <= ${MAX_RATIO}.`,
    };
  }

  const chosen = eligible[0];
  const rawRatio = savingVnd / chosen.price_vnd;
  const quantity = Math.floor((savingVnd * 2) / chosen.price_vnd) / 2;
  const quantityLabel = formatQuantityVi(quantity);

  return {
    saving_vnd: savingVnd,
    show_conversion: true,
    selected_unit: chosen.unit,
    unit_price_vnd: chosen.price_vnd,
    quantity,
    display: `${quantityLabel} ${chosen.unit}`,
    eligible_unit_price_range_vnd: eligibleRange,
    reason: `Chọn đơn vị có giá lớn nhất trong [${formatVnd(roundedMin)}, ${formatVnd(savingVnd)}] là '${chosen.unit}' (${formatVnd(chosen.price_vnd)}); ${formatNumberVi(savingVnd)} / ${formatNumberVi(chosen.price_vnd)} = ${rawRatio.toFixed(2).replace('.', ',')} -> làm tròn xuống nửa đơn vị được ${quantityLabel}.`,
  };
}

export function tinhQuyDoi(rows) {
  const inputRows = Array.isArray(rows) ? rows : [];
  const buckets = new Map();
  for (const spec of UNIT_SPECS) {
    buckets.set(spec.unit, new Map());
  }

  for (let i = 0; i < inputRows.length; i += 1) {
    const row = inputRows[i];
    if (!row || typeof row !== 'object') continue;
    if (!isRowVerified(row)) continue;

    const sourceUrl = typeof row.source_url === 'string' ? row.source_url.trim() : '';
    if (!sourceUrl) continue;

    const priceVnd = extractPriceVnd(row);
    if (!isPositiveNumber(priceVnd)) continue;

    const id = getRowId(row, i);
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : id;
    const observedAt = normalizeDate(row.observed_at ?? row.verified_at);
    const normName = normalizeText(name);

    const sample = {
      id,
      name,
      price_vnd: priceVnd,
      source_url: sourceUrl,
      observed_at: observedAt,
    };

    for (const spec of UNIT_SPECS) {
      if (!spec.match(row, normName)) continue;
      const unitMap = buckets.get(spec.unit);
      const existing = unitMap.get(id);
      if (
        !existing ||
        (observedAt && (!existing.observed_at || observedAt > existing.observed_at))
      ) {
        unitMap.set(id, sample);
      }
    }
  }

  const units = [];
  const khongLam = [];

  for (const spec of UNIT_SPECS) {
    const list = Array.from(buckets.get(spec.unit).values()).sort(
      (a, b) => a.price_vnd - b.price_vnd || compareAscii(a.id, b.id),
    );
    const n = list.length;

    if (n < MIN_SAMPLES) {
      khongLam.push({
        unit: spec.unit,
        n_samples: n,
        min_required_samples: MIN_SAMPLES,
        reason:
          n === 0
            ? `Không có mẫu hợp lệ nào (0/${MIN_SAMPLES} mẫu) có đủ giá số > 0, source_url và trạng thái xác minh.`
            : `Chỉ có ${n}/${MIN_SAMPLES} mẫu hợp lệ (dưới ngưỡng tối thiểu ${MIN_SAMPLES} mẫu để lấy trung vị tin cậy).`,
      });
      continue;
    }

    const prices = list.map((item) => item.price_vnd);
    const medianVnd = computeMedian(prices);
    const roundedMedian = roundTo1000(medianVnd);
    const dates = list
      .map((item) => item.observed_at)
      .filter((d) => typeof d === 'string' && d.length > 0)
      .sort(compareAscii);

    units.push({
      unit: spec.unit,
      price_vnd: roundedMedian,
      n_samples: n,
      min_vnd: prices[0],
      max_vnd: prices[n - 1],
      oldest_observed_at: dates.length > 0 ? dates[0] : null,
      samples: pickRepresentativeSamples(list, MAX_SAMPLES_PER_UNIT),
    });
  }

  units.sort(
    (a, b) =>
      a.price_vnd - b.price_vnd ||
      b.n_samples - a.n_samples ||
      compareAscii(a.unit, b.unit),
  );

  const examples = EXAMPLE_SAVINGS_VND.map((saving) => chonDonViQuyDoi(saving, units));

  return {
    version: '2',
    generated_from: [...REPO_INPUT_FILES],
    units,
    khong_lam: khongLam,
    rule: {
      description:
        'Với số tiền bớt S (VND), lọc các đơn vị hợp lệ trong units có price_vnd > 0, n_samples >= 3, thỏa điều kiện 1 <= S / price_vnd <= 5. Chọn đơn vị có price_vnd lớn nhất (ưu tiên n_samples lớn hơn nếu bằng giá); làm tròn xuống nửa đơn vị gần nhất bằng Math.floor((S * 2) / price_vnd) / 2 (kết quả thuộc tập {1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5}). Nếu không có đơn vị nào thỏa hoặc S < 20.000đ thì không hiện quy đổi.',
      min_ratio: MIN_RATIO,
      max_ratio: MAX_RATIO,
      selection: 'largest_unit_price_vnd',
      rounding: 'floor_to_nearest_half',
      rounding_formula: 'Math.floor((S * 2) / price_vnd) / 2',
      allowed_quantities: [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5],
      min_samples_per_unit: MIN_SAMPLES,
      price_rounding_vnd: 1000,
      max_data_age_days: 30,
      ui_min_saving_vnd_from_spec: UI_MIN_SAVING_VND,
      fallback: 'hide_conversion',
      unit_item_schema_when_populated: {
        unit: "string (chữ hiện cho khách, ví dụ: 'ly cà phê')",
        price_vnd: 'integer (giá trung vị làm tròn tới 1.000đ)',
        n_samples: 'integer (>= 3)',
        min_vnd: 'integer',
        max_vnd: 'integer',
        oldest_observed_at: 'string (YYYY-MM-DD hoặc null)',
        samples: 'array (tối đa 5 mục: { id, name, price_vnd, source_url, observed_at })',
      },
    },
    examples,
  };
}

function resolveCurrentFilePath() {
  let metaPath = decodeURIComponent(import.meta.url.replace(/^file:\/\//, ''));
  if (/^\/[A-Za-z]:\//.test(metaPath)) {
    metaPath = metaPath.slice(1);
  }
  return path.resolve(metaPath);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const argvPath = path.resolve(process.argv[1]).replace(/\\/g, '/').toLowerCase();
  const metaPath = resolveCurrentFilePath().replace(/\\/g, '/').toLowerCase();
  return argvPath === metaPath;
}

function findRepoRoot() {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, REPO_INPUT_FILES[0]))) {
    return cwd;
  }
  const scriptDir = path.dirname(resolveCurrentFilePath());
  return path.resolve(scriptDir, '..');
}

export function runCli(repoRoot = findRepoRoot()) {
  const allRows = [];
  for (const relPath of REPO_INPUT_FILES) {
    const absPath = path.join(repoRoot, relPath);
    const rawText = fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      allRows.push(...parsed);
    }
  }

  const output = tinhQuyDoi(allRows);
  const cafeUnit = output.units.find((item) => item.unit === 'ly cà phê');
  if (!cafeUnit || cafeUnit.n_samples < MIN_SAMPLES) {
    const cafeCount = cafeUnit ? cafeUnit.n_samples : 0;
    console.error(
      `QUY_DOI_ERROR ly_ca_phe_samples=${cafeCount} min_required=${MIN_SAMPLES}`,
    );
    process.exit(1);
  }

  const outPath = path.join(repoRoot, REPO_OUTPUT_FILE);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log(
    `QUY_DOI units=${output.units.length} khong_lam=${output.khong_lam.length} cafe_samples=${cafeUnit.n_samples} cafe_vnd=${cafeUnit.price_vnd} out=${REPO_OUTPUT_FILE}`,
  );
  return output;
}

if (isMainModule()) {
  runCli();
}
