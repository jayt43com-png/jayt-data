// Mô-đun nhận diện tên hãng chuẩn từ tiêu đề sản phẩm tiếng Việt

const BIEN_TRAI = '(?<![\\p{L}\\p{N}])';
const BIEN_PHAI = '(?![\\p{L}\\p{N}])';

// Dấu hiệu hàng nhái, rep, chiết, mẫu thử (ngoại trừ "chiết xuất" hợp lệ)
const RE_NHAI_CHIET = new RegExp(
  `${BIEN_TRAI}(?:dupe|rep\\s*1\\s*:\\s*1|replica|super\\s+fake|kiểu\\s+dáng|phong\\s+cách|chiết(?!\\s+xuất${BIEN_PHAI})|mẫu\\s+thử|tester|auth\\s+giá\\s+rẻ)${BIEN_PHAI}`,
  'iu',
);

// Từ chỉ tương thích: tên hãng đứng sau các từ này không phải hãng của món
const RE_TUONG_THICH = new RegExp(
  `${BIEN_TRAI}(?:dành\\s+cho|dùng\\s+cho|tương\\s+thích|phù\\s+hợp|cho|for)${BIEN_PHAI}`,
  'iu',
);

// Món bắt đầu bằng từ chỉ phụ kiện bảo vệ / dây đeo
const RE_PHU_KIEN_DAU = new RegExp(
  `^\\s*(?:ốp|dán|kính\\s+cường\\s+lực|bao\\s+da|dây\\s+đeo|miếng\\s+dán|vỏ|case)${BIEN_PHAI}|${BIEN_TRAI}(?:vỏ\\s+bảo\\s+vệ|ốp\\s+lưng|kính\\s+cường\\s+lực|miếng\\s+dán)${BIEN_PHAI}`,
  'iu',
);

// Món là ốp, dán, vỏ: tên hãng máy chỉ là máy dùng được, không phải hãng làm ra món
const HANG_MAY = new Set(['Apple', 'Samsung', 'Xiaomi', 'OPPO', 'Vivo', 'Realme', 'Huawei']);

// Tên thiết bị Apple đứng đầu tên sản phẩm -> hãng Apple
const RE_MAY_APPLE_DAU = new RegExp(
  `^\\s*(?:iphone|ipad|macbook|airpods)${BIEN_PHAI}`,
  'iu',
);

// Loại trừ "apple watch strap/band..." và phụ kiện Apple Watch
const RE_APPLE_WATCH_PK = new RegExp(
  `^\\s+watch\\s+(?:strap|band|loop|case|cover)${BIEN_PHAI}`,
  'iu',
);
const RE_APPLE_WATCH = new RegExp(`^\\s+watch${BIEN_PHAI}`, 'iu');

// Bảng ~124 hãng quen thuộc với sinh viên & dân văn phòng Việt Nam
// Mỗi phần tử: [tenChuan, mauRegex, phanBietHoaThuong?]
const BANG_HANG_THO = [
  // Điện tử & phụ kiện (40)
  ['Apple', 'Apple'],
  ['Samsung', 'Samsung'],
  ['Xiaomi', 'Xiaomi'],
  ['OPPO', 'OPPO'],
  ['Vivo', 'Vivo'],
  ['Realme', 'Realme'],
  ['Huawei', 'Huawei'],
  ['Anker', 'Anker'],
  ['Baseus', 'Baseus'],
  ['UGREEN', 'U[-\\s]?Green'],
  ['Logitech', 'Logitech'],
  ['JBL', 'JBL'],
  ['Sony', 'Sony'],
  ['ASUS', 'ASUS'],
  ['Acer', 'Acer'],
  ['Dell', 'Dell'],
  ['HP', 'HP', true],
  ['Lenovo', 'Lenovo'],
  ['MSI', 'MSI'],
  ['TP-Link', 'TP[-\\s]?Link'],
  ['Tenda', 'Tenda'],
  ['Kingston', 'Kingston'],
  ['SanDisk', 'SanDisk'],
  ['Seagate', 'Seagate'],
  ['Transcend', 'Transcend'],
  ['Razer', 'Razer'],
  ['Corsair', 'Corsair'],
  ['Keychron', 'Keychron'],
  ['Akko', 'Akko'],
  ['DareU', 'Dare[-\\s]?U'],
  ['Rapoo', 'Rapoo'],
  ['Edifier', 'Edifier'],
  ['Marshall', 'Marshall'],
  ['Bose', 'Bose'],
  ['Sennheiser', 'Sennheiser'],
  ['MiPow', 'MiPow'],
  ['Spigen', 'Spigen'],
  ['Nillkin', 'Nillkin'],
  ['Zagg', 'Zagg'],
  ['Araree', 'Araree'],
  ['Likgus', 'Likgus'],
  ['Zeelot', 'Zeelot'],
  ['Canon', 'Canon'],
  ['LG', 'LG', true],

  // Gia dụng (20)
  ['Lock&Lock', 'Lock\\s*&\\s*Lock|Lock\\s*n\\s*Lock|Lock\\s+and\\s+Lock'],
  ['Sunhouse', 'Sunhouse'],
  ['Elmich', 'Elmich'],
  ['Kangaroo', 'Kangaroo'],
  ['Philips', 'Philips'],
  ['Panasonic', 'Panasonic'],
  ['Tefal', 'Tefal'],
  ['Inochi', 'Inochi'],
  ['Deerma', 'Deerma'],
  ['Sharp', 'Sharp|SHARP', true],
  ['Electrolux', 'Electrolux'],
  ['Toshiba', 'Toshiba'],
  ['Midea', 'Midea'],
  ['Bluestone', 'Bluestone'],
  ['Cuckoo', 'Cuckoo'],
  ['Zojirushi', 'Zojirushi'],
  ['Thermos', 'Thermos'],
  ['Rạng Đông', 'Rạng\\s+Đông'],
  ['Điện Quang', 'Điện\\s+Quang'],
  ['LiOA', 'LiOA'],

  // Mỹ phẩm & chăm sóc cá nhân (30)
  ['Cocoon', 'Cocoon'],
  ['La Roche-Posay', 'La\\s*Roche[-\\s]?Posay'],
  ['CeraVe', 'CeraVe'],
  ['Bioderma', 'Bioderma'],
  ["L'Oréal", "L['’\\s]?Or[eé]al"],
  ['Maybelline', 'Maybelline'],
  ['Romand', 'Rom(?:a|&)nd'],
  ['Innisfree', 'Innisfree'],
  ['Vaseline', 'Vaseline'],
  ['Nivea', 'Nivea'],
  ['Colgate', 'Colgate'],
  ['P/S', 'P\\/S'],
  ['Dove', 'Dove'],
  ['Lifebuoy', 'Lifebuoy'],
  ['Sunsilk', 'Sunsilk'],
  ['TRESemmé', 'TRESemm[eé]'],
  ["Pond's", "Pond['’]?s"],
  ['CloseUp', 'Close[-\\s]?Up'],
  ['Rexona', 'Rexona'],
  ['Garnier', 'Garnier'],
  ['Eucerin', 'Eucerin'],
  ['Cetaphil', 'Cetaphil'],
  ['Senka', 'Senka'],
  ['Anessa', 'Anessa'],
  ['Bioré', 'Bior[eé]'],
  ['Hada Labo', 'Hada\\s*Labo'],
  ['3CE', '3CE'],
  ['Listerine', 'Listerine'],
  ['Sensodyne', 'Sensodyne'],
  ['Oral-B', 'Oral[-\\s]?B'],

  // Thời trang & đồ dùng văn phòng (16)
  ['Coolmate', 'Coolmate'],
  ["Biti's", "Biti['’]?s"],
  ['Adidas', 'Adidas'],
  ['Nike', 'Nike'],
  ['Converse', 'Converse'],
  ['Vans', 'Vans'],
  ['Puma', 'Puma'],
  ['New Balance', 'New\\s+Balance'],
  ['Crocs', 'Crocs'],
  ['Uniqlo', 'Uniqlo'],
  ['Yody', 'Yody'],
  ['Thiên Long', 'Thiên\\s+Long'],
  ['Deli', 'Deli|DELI', true],
  ['Casio', 'Casio'],
  ['Pentel', 'Pentel'],
  ['Muji', 'Muji'],

  // Đồ ăn uống đóng gói (18)
  ['Vinamilk', 'Vinamilk'],
  ['TH true MILK', 'TH[-\\s]+true[-\\s]*MILK'],
  ['Milo', 'Milo'],
  ['Nescafé', 'Nescaf[eé]'],
  ['Trung Nguyên', 'Trung\\s+Nguyên'],
  ['Highlands Coffee', 'Highlands(?:\\s+Coffee)?'],
  ['Phúc Long', 'Phúc\\s+Long'],
  ['Ovaltine', 'Ovaltine'],
  ['Dutch Lady', 'Dutch\\s+Lady'],
  ['Omachi', 'Omachi'],
  ['Hảo Hảo', 'Hảo\\s+Hảo'],
  ['Acecook', 'Acecook'],
  ['Chinsu', 'Chin[-\\s]?su'],
  ['Oreo', 'Oreo'],
  ['Kinh Đô', 'Kinh\\s+Đô'],
  ['Coca-Cola', 'Coca[-\\s]?Cola'],
  ['Pepsi', 'Pepsi'],
  ['Lavie', 'La\\s?Vie'],
];

const BANG_HANG = BANG_HANG_THO.map(([ten, mau, phanBietHoa]) => ({
  ten,
  re: new RegExp(`${BIEN_TRAI}(?:${mau})${BIEN_PHAI}`, phanBietHoa ? 'gu' : 'giu'),
}));

/**
 * Nhận diện tên hãng chuẩn từ tên sản phẩm. Trả về chuỗi hãng hoặc null.
 * @param {string} ten
 */
export function tenHang(ten) {
  if (typeof ten !== 'string') return null;
  const chuoi = ten.normalize('NFC');
  if (!chuoi.trim()) return null;

  // Từ chối ngay nếu có dấu hiệu hàng nhái hoặc hàng chiết
  if (RE_NHAI_CHIET.test(chuoi)) return null;

  const laPhuKienDau = RE_PHU_KIEN_DAU.test(chuoi);

  // Chỉ xét phần trước cụm từ chỉ tương thích
  const khopTuongThich = RE_TUONG_THICH.exec(chuoi);
  const vungTim = khopTuongThich ? chuoi.slice(0, khopTuongThich.index) : chuoi;
  if (!vungTim.trim()) return null;

  let ketQua = null;
  let viTriSomNhat = Infinity;
  let doDaiTotNhat = 0;

  // Thiết bị Apple đứng đầu tên sản phẩm (không áp dụng cho phụ kiện ốp/dán/dây đeo...)
  if (!laPhuKienDau) {
    const khopAppleDau = RE_MAY_APPLE_DAU.exec(vungTim);
    if (khopAppleDau) {
      ketQua = 'Apple';
      viTriSomNhat = vungTim.search(/\S/);
      doDaiTotNhat = khopAppleDau[0].trim().length;
    }
  }

  for (const { ten: tenChuan, re } of BANG_HANG) {
    if (laPhuKienDau && HANG_MAY.has(tenChuan)) continue;
    for (const m of vungTim.matchAll(re)) {
      const idx = m.index;
      const doDai = m[0].length;
      if (idx > viTriSomNhat) break;

      if (tenChuan === 'Apple') {
        const phanSau = chuoi.slice(idx + doDai);
        if (RE_APPLE_WATCH_PK.test(phanSau)) continue;
        if (laPhuKienDau && RE_APPLE_WATCH.test(phanSau)) continue;
      }

      if (idx < viTriSomNhat || (idx === viTriSomNhat && doDai > doDaiTotNhat)) {
        ketQua = tenChuan;
        viTriSomNhat = idx;
        doDaiTotNhat = doDai;
      }
      break;
    }
  }

  return ketQua;
}

/**
 * Trả bản sao món đã gắn `brand` từ `name ?? title`.
 * Không nhận ra: xóa `brand` cũ nếu rỗng, giữ nguyên nếu `brand` sẵn có hợp lệ.
 * @param {object} mon
 */
export function ganHang(mon) {
  if (!mon || typeof mon !== 'object') return mon;

  const hang = tenHang(mon.name ?? mon.title ?? '');
  if (hang) {
    return { ...mon, brand: hang };
  }

  if (typeof mon.brand === 'string' && mon.brand.trim() !== '') {
    return { ...mon };
  }

  const { brand: _bo, ...banSao } = mon;
  return banSao;
}
