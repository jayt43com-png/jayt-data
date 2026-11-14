// Shelf order breaks ties; hero is independent of the regular shelves.
export function dedupeAcrossShelves(shelves, priorityOrder = []) {
 const priority = new Map(priorityOrder.map((id, index) => [id, index]));
 const order = shelves.map((shelf, index) => ({shelf, index})).filter(({shelf}) => shelf.id !== 'hero')
  .sort((a, b) => (priority.get(a.shelf.id) ?? priority.size) - (priority.get(b.shelf.id) ?? priority.size) || a.index - b.index);
 const owners = new Map(), newest = new Map();
 const key = item => item.item_id ?? item.itemId ?? item.id;
 const observed = item => Date.parse(item.observed_at ?? item.observedAt ?? item.source?.checkedAt) || 0;
 for (const {shelf, index} of order) for (const item of shelf.items) {
  const id = key(item);
  if (id == null || id === '') continue;
  if (!owners.has(id)) owners.set(id, index);
  const previous = newest.get(id);
  if (!previous || observed(item) > observed(previous)) newest.set(id, item);
 }
 let removed = 0;
 const seen = new Set();
 const result = shelves.map((shelf, index) => {
  if (shelf.id === 'hero') return {...shelf, items: [...shelf.items]};
  const items = [];
  for (const item of shelf.items) {
   const id = key(item);
   if (id != null && id !== '' && (owners.get(id) !== index || seen.has(id))) { removed++; continue; }
   if (id != null && id !== '') seen.add(id);
   items.push(id != null && id !== '' ? {...newest.get(id), rank: items.length + 1} : {...item, rank: items.length + 1});
  }
  return {...shelf, items};
 });
 return {shelves: result, removed};
}
