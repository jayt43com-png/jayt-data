const valid = point => point != null && typeof point.lat === 'number' && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && typeof point.lon === 'number' && Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;

export function distanceLabel(from, to) {
  if (!valid(from) || !valid(to)) return null;
  const rad = Math.PI / 180;
  const dLat = (to.lat - from.lat) * rad;
  const dLon = (to.lon - from.lon) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(dLon / 2) ** 2;
  const distance = 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
  const meters = Math.round(distance / 10) * 10;
  const label = distance < 1000
    ? `Cách bạn ${meters} m`
    : `Cách bạn ${(distance / 1000).toFixed(1).replace('.', ',')} km`;
  return { meters, label };
}
