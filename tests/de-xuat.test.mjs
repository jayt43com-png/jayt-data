// test/de-xuat.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { idsGhim, ganDeXuat, xepDeXuatLenDau } from '../lib/de-xuat.mjs';

const NOW = '2026-05-01T12:00:00.000Z';

// Tạo nhanh một món hợp lệ trong gói
function taoMon(id, ghiDe = {}) {
  return {
    id,
    title: `Sản phẩm ${id}`,
    platform: 'cellphones',
    priceVnd: 100000,
    goPath: `/go/${id}`,
    source: { checkedAt: '2026-05-01T11:00:00.000Z' },
    status: 'AVAILABLE',
    ...ghiDe,
  };
}

// Hai nhu cầu mẫu từ đề bài
function taoDocMau() {
  return {
    de_xuat: [
      {
        nhu_cau: 'Chuột',
        chon: {
          id: 'cellphones:cellphones.com.vn:3049_13752',
          platform: 'cellphones',
          title: 'Chuột có dây Logitech B100',
          go_path: '/go/snapshot-1deadac6b13985cb4c8d16a7',
          gia_luc_soan: 89000,
        },
        cho_ai: 'Học online, gõ bài ở bàn cố định',
        vi_sao: 'Có dây, cắm cổng USB, không phải lo pin',
        so_voi: [
          {
            id: 'cellphones:cellphones.com.vn:3049_43373',
            platform: 'cellphones',
            title: 'Chuột có dây Gaming Dareu LM130S RGB',
            go_path: '/go/snapshot-5bd4e0e08c6e0fe0d4dabd92',
            gia_luc_soan: 120000,
            khac: 'Cũng có dây, thêm đèn RGB kiểu chơi game',
          },
          {
            id: 'lazada:2290037532',
            platform: 'lazada',
            title: 'Chuột Bluetooth Logitech M240 Silent',
            go_path: '/go/snapshot-387f3dd3855443102f2e34f1',
            gia_luc_soan: 315000,
            khac: 'Không dây, pin ghi 18 tháng, hợp người hay mang đi',
          },
        ],
      },
      {
        nhu_cau: 'Nước giặt',
        chon: {
          id: 'tiktokshop:tiktok.com:1732947354083362413',
          platform: 'tiktokshop',
          title: '[XẢ KHO COMBO 2 TÚI TỔNG 10KG4] Nước Giặt YOMANI 5 Trong 1',
          go_path: '/go/snapshot-2b73ca5579e6d287c8b63e0b',
          gia_luc_soan: 199000,
        },
        cho_ai: 'Phòng trọ ở ghép, giặt thường xuyên',
        vi_sao: 'Hai túi, tổng 10,4kg',
        so_voi: [
          {
            id: 'tiktokshop:tiktok.com:1736514207966660354',
            platform: 'tiktokshop',
            title: '[TÚI SIZE TO 5.4KG] Nước Giặt Xả GiaGia',
            go_path: '/go/snapshot-307abfe157994e1d461bcc52',
            gia_luc_soan: 139000,
            khac: 'Một túi 5,4kg, trả ít tiền hơn cho một lần mua',
          },
        ],
      },
    ],
  };
}

describe('idsGhim', () => {
  it('1. trả danh sách id không trùng theo đúng thứ tự trong doc', () => {
    const doc = taoDocMau();
    // Thêm nhu cầu lặp lại id đã có để kiểm tra lọc trùng
    doc.de_xuat.push({
      nhu_cau: 'Lặp',
      chon: { id: 'lazada:2290037532' },
      so_voi: [
        { id: 'cellphones:cellphones.com.vn:3049_13752' },
        { id: 'shopee:moi' },
      ],
    });

    assert.deepEqual(idsGhim(doc), [
      'cellphones:cellphones.com.vn:3049_13752',
      'cellphones:cellphones.com.vn:3049_43373',
      'lazada:2290037532',
      'tiktokshop:tiktok.com:1732947354083362413',
      'tiktokshop:tiktok.com:1736514207966660354',
      'shopee:moi',
    ]);
  });

  it('2. xử lý doc rỗng, thiếu hoặc sai kiểu', () => {
    assert.deepEqual(idsGhim(null), []);
    assert.deepEqual(idsGhim(undefined), []);
    assert.deepEqual(idsGhim('sai-kieu'), []);
    assert.deepEqual(idsGhim({}), []);
    assert.deepEqual(idsGhim({ de_xuat: 'khong-phai-mang' }), []);
  });
});

describe('ganDeXuat', () => {
  it('3. gắn đúng đề xuất mẫu, lấy price_vnd và go_path từ gói hiện tại và tính chenh_vnd', () => {
    const doc = taoDocMau();
    const shelves = [
      {
        id: 'phu-kien',
        items: [
          taoMon('cellphones:cellphones.com.vn:3049_13752', {
            title: 'Chuột có dây Logitech B100',
            platform: 'cellphones',
            priceVnd: 92000,
            goPath: '/go/moi-b100',
          }),
          taoMon('cellphones:cellphones.com.vn:3049_43373', {
            title: 'Chuột có dây Gaming Dareu LM130S RGB',
            platform: 'cellphones',
            priceVnd: 125000,
            goPath: '/go/moi-dareu',
          }),
          taoMon('lazada:2290037532', {
            title: 'Chuột Bluetooth Logitech M240 Silent',
            platform: 'lazada',
            priceVnd: 299000,
            goPath: '/go/moi-m240',
          }),
        ],
      },
      {
        id: 'gia-dung',
        items: [
          taoMon('tiktokshop:tiktok.com:1732947354083362413', {
            title: '[XẢ KHO COMBO 2 TÚI TỔNG 10KG4] Nước Giặt YOMANI 5 Trong 1',
            platform: 'tiktokshop',
            priceVnd: 199000,
            goPath: '/go/moi-yomani',
          }),
          taoMon('tiktokshop:tiktok.com:1736514207966660354', {
            title: '[TÚI SIZE TO 5.4KG] Nước Giặt Xả GiaGia',
            platform: 'tiktokshop',
            priceVnd: 139000,
            goPath: '/go/moi-giagia',
          }),
        ],
      },
    ];

    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });

    const chuot = kq[0].items[0].de_xuat;
    assert.equal(chuot.nhu_cau, 'Chuột');
    assert.equal(chuot.cho_ai, 'Học online, gõ bài ở bàn cố định');
    assert.equal(chuot.vi_sao, 'Có dây, cắm cổng USB, không phải lo pin');
    assert.equal('gia_don_vi' in chuot, false);
    assert.equal('shop' in chuot, false);
    assert.deepEqual(chuot.so_voi, [
      {
        id: 'cellphones:cellphones.com.vn:3049_43373',
        title: 'Chuột có dây Gaming Dareu LM130S RGB',
        price_vnd: 125000,
        go_path: '/go/moi-dareu',
        khac: 'Cũng có dây, thêm đèn RGB kiểu chơi game',
        chenh_vnd: 33000,
      },
      {
        id: 'lazada:2290037532',
        title: 'Chuột Bluetooth Logitech M240 Silent',
        price_vnd: 299000,
        go_path: '/go/moi-m240',
        khac: 'Không dây, pin ghi 18 tháng, hợp người hay mang đi',
        chenh_vnd: 207000,
      },
    ]);

    const nuocGiat = kq[1].items[0].de_xuat;
    assert.equal(nuocGiat.so_voi[0].chenh_vnd, -60000);
    assert.deepEqual(baoCao, {
      tong: 2,
      hien: 2,
      thieu: [],
      bo_mon_so: [],
      theo_san: { cellphones: 1, tiktokshop: 1 },
    });
  });

  it('4. quy đổi đơn vị g đúng số theo đề bài (199000/10400g -> 1910 và 139000/5400g -> 2570)', () => {
    const doc = {
      de_xuat: [
        {
          nhu_cau: 'Nước giặt',
          chon: {
            id: 'yomani',
            gia_luc_soan: 199000,
            luong: { so: 10400, don_vi: 'g' },
          },
          cho_ai: 'Phòng trọ ở ghép',
          vi_sao: 'Hai túi, tổng 10,4kg',
          so_voi: [
            {
              id: 'giagia',
              khac: 'Một túi 5,4kg',
              luong: { so: 5400, don_vi: 'g' },
            },
          ],
        },
      ],
    };
    const shelves = [
      {
        id: 'ke-1',
        items: [
          taoMon('yomani', { platform: 'tiktokshop', priceVnd: 199000 }),
          taoMon('giagia', { platform: 'tiktokshop', priceVnd: 139000 }),
        ],
      },
    ];

    const { shelves: kq } = ganDeXuat({ shelves, doc, now: NOW });
    const dx = kq[0].items[0].de_xuat;

    assert.deepEqual(dx.gia_don_vi, { gia: 1910, nhan: '/100g' });
    assert.deepEqual(dx.so_voi[0].gia_don_vi, { gia: 2570, nhan: '/100g' });
  });

  it('5. quy đổi đơn vị ml (/100ml) và goi (/gói), làm tròn tới 10 đồng', () => {
    const doc = {
      de_xuat: [
        {
          nhu_cau: 'Sữa tắm',
          chon: { id: 'st1', gia_luc_soan: 125000, luong: { so: 750, don_vi: 'ml' } },
          cho_ai: 'Gia đình',
          vi_sao: 'Chai lớn',
          so_voi: [
            { id: 'st2', khac: 'Chai vừa', luong: { so: 500, don_vi: 'ml' } },
          ],
        },
        {
          nhu_cau: 'Khăn giấy',
          chon: { id: 'kg1', gia_luc_soan: 55000, luong: { so: 3, don_vi: 'goi' } },
          cho_ai: 'Bàn làm việc',
          vi_sao: 'Lốc 3 gói',
          so_voi: [
            { id: 'kg2', khac: 'Lốc 5 gói', luong: { so: 5, don_vi: 'goi' } },
          ],
        },
      ],
    };
    const shelves = [
      {
        id: 'ke-1',
        items: [
          taoMon('st1', { priceVnd: 125000 }),
          taoMon('st2', { priceVnd: 90000 }),
          taoMon('kg1', { priceVnd: 55000 }),
          taoMon('kg2', { priceVnd: 99000 }),
        ],
      },
    ];

    const { shelves: kq } = ganDeXuat({ shelves, doc, now: NOW });
    assert.deepEqual(kq[0].items[0].de_xuat.gia_don_vi, { gia: 16670, nhan: '/100ml' });
    assert.deepEqual(kq[0].items[0].de_xuat.so_voi[0].gia_don_vi, { gia: 18000, nhan: '/100ml' });
    assert.deepEqual(kq[0].items[2].de_xuat.gia_don_vi, { gia: 18330, nhan: '/gói' });
    assert.deepEqual(kq[0].items[2].de_xuat.so_voi[0].gia_don_vi, { gia: 19800, nhan: '/gói' });
  });

  it('6. không gắn gia_don_vi khi khác đơn vị hoặc thiếu luong ở một bên', () => {
    const doc = {
      de_xuat: [
        {
          nhu_cau: 'Khác đơn vị hoàn toàn',
          chon: { id: 'a1', gia_luc_soan: 100000, luong: { so: 1000, don_vi: 'g' } },
          cho_ai: 'A',
          vi_sao: 'B',
          so_voi: [
            { id: 'a2', khac: 'ml', luong: { so: 1000, don_vi: 'ml' } },
            { id: 'a3', khac: 'không có lượng' },
          ],
        },
        {
          nhu_cau: 'Một món so khớp đơn vị',
          chon: { id: 'b1', gia_luc_soan: 100000, luong: { so: 1000, don_vi: 'g' } },
          cho_ai: 'A',
          vi_sao: 'B',
          so_voi: [
            { id: 'b2', khac: 'khác đơn vị', luong: { so: 500, don_vi: 'ml' } },
            { id: 'b3', khac: 'cùng g', luong: { so: 500, don_vi: 'g' } },
          ],
        },
      ],
    };
    const shelves = [
      {
        id: 'ke-1',
        items: [
          taoMon('a1'), taoMon('a2'), taoMon('a3'),
          taoMon('b1'), taoMon('b2'), taoMon('b3', { priceVnd: 60000 }),
        ],
      },
    ];

    const { shelves: kq } = ganDeXuat({ shelves, doc, now: NOW });
    const dxA = kq[0].items[0].de_xuat;
    assert.equal('gia_don_vi' in dxA, false);
    assert.equal('gia_don_vi' in dxA.so_voi[0], false);
    assert.equal('gia_don_vi' in dxA.so_voi[1], false);

    const dxB = kq[0].items[3].de_xuat;
    assert.deepEqual(dxB.gia_don_vi, { gia: 10000, nhan: '/100g' });
    assert.equal('gia_don_vi' in dxB.so_voi[0], false);
    assert.deepEqual(dxB.so_voi[1].gia_don_vi, { gia: 12000, nhan: '/100g' });
  });

  it('7. bỏ nhu cầu khi món chọn không có trong gói (khong_co_trong_goi)', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Thiếu món', chon: { id: 'khong-ton-tai' }, so_voi: [{ id: 'so1' }] },
      ],
    };
    const { baoCao } = ganDeXuat({ shelves: [{ id: 'k1', items: [taoMon('so1')] }], doc, now: NOW });
    assert.equal(baoCao.hien, 0);
    assert.deepEqual(baoCao.thieu, [{ nhu_cau: 'Thiếu món', ly_do: 'khong_co_trong_goi', id: 'khong-ton-tai' }]);
  });

  it('8. bỏ nhu cầu khi món chọn hết hàng (het_hang)', () => {
    const doc = {
      de_xuat: [{ nhu_cau: 'Hết hàng', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] }],
    };
    const shelves = [{ id: 'k1', items: [taoMon('c1', { status: 'OUT_OF_STOCK' }), taoMon('s1')] }];
    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal('de_xuat' in kq[0].items[0], false);
    assert.deepEqual(baoCao.thieu, [{ nhu_cau: 'Hết hàng', ly_do: 'het_hang', id: 'c1' }]);
  });

  it('9. bỏ nhu cầu khi món chọn giá sai (gia_sai)', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Giá 0', chon: { id: 'c0' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Giá âm', chon: { id: 'cam' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Giá lẻ', chon: { id: 'cle' }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('c0', { priceVnd: 0 }),
          taoMon('cam', { priceVnd: -5000 }),
          taoMon('cle', { priceVnd: 99999.5 }),
          taoMon('s1'),
        ],
      },
    ];
    const { baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.deepEqual(baoCao.thieu, [
      { nhu_cau: 'Giá 0', ly_do: 'gia_sai', id: 'c0' },
      { nhu_cau: 'Giá âm', ly_do: 'gia_sai', id: 'cam' },
      { nhu_cau: 'Giá lẻ', ly_do: 'gia_sai', id: 'cle' },
    ]);
  });

  it('10. bỏ nhu cầu khi món chọn không có goPath bắt đầu bằng /go/ (khong_link)', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Link ngoài', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Thiếu link', chon: { id: 'c2' }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('c1', { goPath: 'https://example.com/sp' }),
          taoMon('c2', { goPath: '' }),
          taoMon('s1'),
        ],
      },
    ];
    const { baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.deepEqual(baoCao.thieu, [
      { nhu_cau: 'Link ngoài', ly_do: 'khong_link', id: 'c1' },
      { nhu_cau: 'Thiếu link', ly_do: 'khong_link', id: 'c2' },
    ]);
  });

  it('11. kiểm tra giá cũ (quá 24h hoặc tương lai quá 5 phút) và ranh giới hợp lệ', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Quá 24h', chon: { id: 'qua24' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Tương lai quá 5p', chon: { id: 'tuonglai' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Đúng 24h', chon: { id: 'dung24' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Đúng +5p', chon: { id: 'dung5p' }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('qua24', { source: { checkedAt: '2026-04-30T11:59:59.000Z' } }),
          taoMon('tuonglai', { source: { checkedAt: '2026-05-01T12:05:01.000Z' } }),
          taoMon('dung24', { source: { checkedAt: '2026-04-30T12:00:00.000Z' } }),
          taoMon('dung5p', { source: { checkedAt: '2026-05-01T12:05:00.000Z' } }),
          taoMon('s1'),
        ],
      },
    ];
    const { baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(baoCao.hien, 2);
    assert.deepEqual(baoCao.thieu, [
      { nhu_cau: 'Quá 24h', ly_do: 'gia_cu', id: 'qua24' },
      { nhu_cau: 'Tương lai quá 5p', ly_do: 'gia_cu', id: 'tuonglai' },
    ]);
  });

  it('12. bỏ nhu cầu khi tăng giá quá 15% (tang_gia) và giữ khi tăng đúng 15%', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Tăng 15%', chon: { id: 'c1', gia_luc_soan: 100000 }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Tăng quá 15%', chon: { id: 'c2', gia_luc_soan: 100000 }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('c1', { priceVnd: 115000 }),
          taoMon('c2', { priceVnd: 115001 }),
          taoMon('s1'),
        ],
      },
    ];
    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(kq[0].items[0].de_xuat.nhu_cau, 'Tăng 15%');
    assert.equal('de_xuat' in kq[0].items[1], false);
    assert.deepEqual(baoCao.thieu, [{ nhu_cau: 'Tăng quá 15%', ly_do: 'tang_gia', id: 'c2' }]);
  });

  it('13. bỏ riêng các món so hỏng (đủ nhánh lý do) và vẫn giữ nhu cầu nếu còn món so', () => {
    const doc = {
      de_xuat: [
        {
          nhu_cau: 'Lọc món so',
          chon: { id: 'c1', gia_luc_soan: 100000 },
          so_voi: [
            { id: 'so-thieu', khac: '1' },
            { id: 'so-het', khac: '2' },
            { id: 'so-gia', khac: '3' },
            { id: 'so-link', khac: '4' },
            { id: 'so-cu', khac: '5' },
            { id: 'so-ok', khac: 'còn sống' },
          ],
        },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('c1'),
          taoMon('so-het', { status: 'SOLD_OUT' }),
          taoMon('so-gia', { priceVnd: 0 }),
          taoMon('so-link', { goPath: '/sai/link' }),
          taoMon('so-cu', { source: { checkedAt: '2026-04-20T00:00:00.000Z' } }),
          taoMon('so-ok', { priceVnd: 120000 }),
        ],
      },
    ];

    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(baoCao.hien, 1);
    assert.equal(kq[0].items[0].de_xuat.so_voi.length, 1);
    assert.equal(kq[0].items[0].de_xuat.so_voi[0].id, 'so-ok');
    assert.deepEqual(baoCao.bo_mon_so, [
      { nhu_cau: 'Lọc món so', id: 'so-thieu', ly_do: 'khong_co_trong_goi' },
      { nhu_cau: 'Lọc món so', id: 'so-het', ly_do: 'het_hang' },
      { nhu_cau: 'Lọc món so', id: 'so-gia', ly_do: 'gia_sai' },
      { nhu_cau: 'Lọc món so', id: 'so-link', ly_do: 'khong_link' },
      { nhu_cau: 'Lọc món so', id: 'so-cu', ly_do: 'gia_cu' },
    ]);
  });

  it('14. bỏ cả nhu cầu khi không còn món so nào (het_mon_so)', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Hết so', chon: { id: 'c1' }, so_voi: [{ id: 's-het', khac: 'hết' }] },
      ],
    };
    const shelves = [{ id: 'k1', items: [taoMon('c1'), taoMon('s-het', { status: 'UNAVAILABLE' })] }];
    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal('de_xuat' in kq[0].items[0], false);
    assert.deepEqual(baoCao.bo_mon_so, [{ nhu_cau: 'Hết so', id: 's-het', ly_do: 'het_hang' }]);
    assert.deepEqual(baoCao.thieu, [{ nhu_cau: 'Hết so', ly_do: 'het_mon_so', id: 'c1' }]);
  });

  it('15. trùng món chọn giữa hai nhu cầu: giữ nhu cầu đầu, nhu cầu sau báo trung_mon', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Nhu cầu 1', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Nhu cầu 2', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [{ id: 'k1', items: [taoMon('c1'), taoMon('s1')] }];
    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(kq[0].items[0].de_xuat.nhu_cau, 'Nhu cầu 1');
    assert.equal(baoCao.hien, 1);
    assert.deepEqual(baoCao.thieu, [{ nhu_cau: 'Nhu cầu 2', ly_do: 'trung_mon', id: 'c1' }]);
  });

  it('16. món chọn nằm ở hai kệ được gắn ở cả hai kệ, baoCao chỉ đếm 1', () => {
    const doc = {
      de_xuat: [{ nhu_cau: 'Hai kệ', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] }],
    };
    const shelves = [
      { id: 'ke-1', items: [taoMon('c1', { platform: 'lazada' }), taoMon('s1')] },
      { id: 'ke-2', items: [taoMon('c1', { platform: 'lazada' })] },
    ];
    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(kq[0].items[0].de_xuat.nhu_cau, 'Hai kệ');
    assert.equal(kq[1].items[0].de_xuat.nhu_cau, 'Hai kệ');
    assert.equal(baoCao.hien, 1);
    assert.deepEqual(baoCao.theo_san, { lazada: 1 });
  });

  it('17. xóa de_xuat cũ trên gói trước khi gắn lại', () => {
    const doc = {
      de_xuat: [{ nhu_cau: 'Mới', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] }],
    };
    const shelves = [
      {
        id: 'k1',
        items: [
          taoMon('c1', { de_xuat: { nhu_cau: 'Cũ 1' } }),
          taoMon('cu-bo', { de_xuat: { nhu_cau: 'Cũ 2' } }),
          taoMon('s1'),
        ],
      },
    ];
    const { shelves: kq } = ganDeXuat({ shelves, doc, now: NOW });
    assert.equal(kq[0].items[0].de_xuat.nhu_cau, 'Mới');
    assert.equal('de_xuat' in kq[0].items[1], false);
  });

  it('18. lọc khóa shop hợp lệ, bỏ loai sai và không lỗi khi shopOf ném lỗi', () => {
    const doc = {
      de_xuat: [
        { nhu_cau: 'Shop đủ', chon: { id: 'c1' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Shop loại lạ', chon: { id: 'c2' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Shop thiếu tên', chon: { id: 'c3' }, so_voi: [{ id: 's1' }] },
        { nhu_cau: 'Shop ném lỗi', chon: { id: 'c4' }, so_voi: [{ id: 's1' }] },
      ],
    };
    const shelves = [
      {
        id: 'k1',
        items: [taoMon('c1'), taoMon('c2'), taoMon('c3'), taoMon('c4'), taoMon('s1')],
      },
    ];
    const shopOf = (item) => {
      if (item.id === 'c1') {
        return {
          ten: 'CellphoneS Official',
          loai: 'chinh_hang',
          diem: 4.9,
          so_danh_gia: 0,
          so_nam: null,
          nguon: '',
          doc_luc: undefined,
          khoa_la: 'bo-di',
        };
      }
      if (item.id === 'c2') return { ten: 'Tiệm A', loai: 'khong_ro', so_nam: 3 };
      if (item.id === 'c3') return { ten: '   ', loai: 'shop' };
      throw new Error('Lỗi đọc shop');
    };

    const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc, now: NOW, shopOf });
    assert.equal(baoCao.hien, 4);
    assert.deepEqual(kq[0].items[0].de_xuat.shop, {
      ten: 'CellphoneS Official',
      loai: 'chinh_hang',
      diem: 4.9,
      so_danh_gia: 0,
    });
    assert.deepEqual(kq[0].items[1].de_xuat.shop, { ten: 'Tiệm A', so_nam: 3 });
    assert.equal('shop' in kq[0].items[2].de_xuat, false);
    assert.equal('shop' in kq[0].items[3].de_xuat, false);
  });

  it('19. không làm biến đổi dữ liệu đầu vào (so sánh bản sao sâu)', () => {
    const doc = taoDocMau();
    const shelves = [
      {
        id: 'ke-1',
        items: [
          taoMon('cellphones:cellphones.com.vn:3049_13752', {
            priceVnd: 89000,
            de_xuat: { nhu_cau: 'Cũ' },
          }),
          taoMon('cellphones:cellphones.com.vn:3049_43373', { priceVnd: 120000 }),
          taoMon('lazada:2290037532', { platform: 'lazada', priceVnd: 315000 }),
        ],
      },
    ];
    const shelvesBanSao = structuredClone(shelves);
    const docBanSao = structuredClone(doc);

    ganDeXuat({
      shelves,
      doc,
      now: NOW,
      shopOf: () => ({ ten: 'Shop A', loai: 'chuoi' }),
    });

    assert.deepEqual(shelves, shelvesBanSao);
    assert.deepEqual(doc, docBanSao);
  });

  it('20. doc rỗng, thiếu hoặc sai kiểu trả shelves sạch de_xuat và baoCao tong 0', () => {
    const shelves = [{ id: 'k1', items: [taoMon('c1', { de_xuat: { nhu_cau: 'Cũ' } })] }];
    for (const docSai of [null, undefined, {}, { de_xuat: [] }, { de_xuat: 'sai' }, 123]) {
      const { shelves: kq, baoCao } = ganDeXuat({ shelves, doc: docSai, now: NOW });
      assert.equal('de_xuat' in kq[0].items[0], false);
      assert.deepEqual(baoCao, {
        tong: 0,
        hien: 0,
        thieu: [],
        bo_mon_so: [],
        theo_san: {},
      });
    }
  });
});

describe('xepDeXuatLenDau', () => {
  it('21. đưa món có de_xuat lên đầu xen kẽ theo thứ tự platform xuất hiện và giữ phần còn lại', () => {
    const items = [
      taoMon('thuong-1', { platform: 'shopee' }),
      taoMon('cp-1', { platform: 'cellphones', de_xuat: { nhu_cau: '1' } }),
      taoMon('cp-2', { platform: 'cellphones', de_xuat: { nhu_cau: '2' } }),
      taoMon('laz-1', { platform: 'lazada', de_xuat: { nhu_cau: '3' } }),
      taoMon('thuong-2', { platform: 'tiktokshop' }),
      taoMon('tt-1', { platform: 'tiktokshop', de_xuat: { nhu_cau: '4' } }),
      taoMon('tt-2', { platform: 'tiktokshop', de_xuat: { nhu_cau: '5' } }),
      taoMon('tt-3', { platform: 'tiktokshop', de_xuat: { nhu_cau: '6' } }),
    ];
    const banSao = structuredClone(items);

    const kq = xepDeXuatLenDau(items);
    assert.deepEqual(
      kq.map((m) => m.id),
      ['cp-1', 'laz-1', 'tt-1', 'cp-2', 'tt-2', 'tt-3', 'thuong-1', 'thuong-2'],
    );
    assert.deepEqual(items, banSao);
  });
});

it('quy đổi theo chiếc', () => {
  const mon = (id, gia) => ({ id, title: id, platform: 'tiki', status: 'AVAILABLE', priceVnd: gia, goPath: '/go/' + id, source: { checkedAt: '2026-12-16T09:00:00Z' } });
  const { shelves } = ganDeXuat({ shelves: [{ id: 'k', items: [mon('a', 36000), mon('b', 200000)] }], now: '2026-12-16T09:30:00Z', doc: { de_xuat: [{ nhu_cau: 'Bút bi', cho_ai: 'x', vi_sao: 'y', chon: { id: 'a', gia_luc_soan: 36000, luong: { so: 12, don_vi: 'chiec' } }, so_voi: [{ id: 'b', khac: 'z', luong: { so: 50, don_vi: 'chiec' } }] }] } });
  assert.deepEqual(shelves[0].items[0].de_xuat.gia_don_vi, { gia: 3000, nhan: '/chiếc' });
  assert.deepEqual(shelves[0].items[0].de_xuat.so_voi[0].gia_don_vi, { gia: 4000, nhan: '/chiếc' });
});
