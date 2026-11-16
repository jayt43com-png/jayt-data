const blocks = [
 ['hero', ['deals']],
 ['deals', ['deals']],
 ['ma', ['vouchers-shopee', 'vouchers-tiktokshop', 'vouchers-lazada', 'vouchers-tiki', 'vouchers-cellphones']],
 ['da-nang', ['danang-places', 'danang-events']],
 ['sach', ['books']],
 ['phim', ['danang-cinemas']],
 ['ca-phe', ['danang-coffee']]
];

export function checkBlocks(snapshot, minByBlock = {}) {
 const shelves = Array.isArray(snapshot?.shelves) ? snapshot.shelves : [];
 return blocks.map(([block, ids]) => {
  const count = shelves.reduce((sum, shelf) => sum + (ids.includes(shelf?.id) && Array.isArray(shelf.items) ? shelf.items.length : 0), 0);
  const configured = minByBlock?.[block];
  const min = Number.isInteger(configured) && configured >= 0 ? configured : 1;
  const ok = count > 0 && count >= min;
  return {block, count, min, ok, ...(!ok ? {reason: count === 0 ? 'Không có dữ liệu' : 'Dưới mức tối thiểu'} : {})};
 });
}
