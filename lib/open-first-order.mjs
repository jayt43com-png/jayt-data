export function compareOpenFirst(a, b) {
  if (a.isOpenNow !== b.isOpenNow) return a.isOpenNow ? -1 : 1;
  if (Number.isFinite(a.distanceMeters) !== Number.isFinite(b.distanceMeters)) {
    return Number.isFinite(a.distanceMeters) ? -1 : 1;
  }
  if (Number.isFinite(a.distanceMeters) && Number.isFinite(b.distanceMeters)) {
    const distanceOrder = a.distanceMeters - b.distanceMeters;
    if (distanceOrder !== 0) return distanceOrder;
  }
  return a.name.localeCompare(b.name, 'vi');
}
