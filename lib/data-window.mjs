// Explicit source dates only. Civil coupon/menu timestamps are Vietnamese time.
export function sourceTime(value) {
 if (typeof value !== 'string') return NaN;
 const civil = value.match(/^(\d{4})\/(\d{2})\/(\d{2})(?: (\d{2}):(\d{2}))?$/);
 const normalized = civil ? `${civil[1]}-${civil[2]}-${civil[3]}T${civil[4] ?? '00'}:${civil[5] ?? '00'}:00+07:00` : value;
 const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/);
 if (!match) return NaN;
 const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
 const calendar = new Date(Date.UTC(year, month - 1, day));
 if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() + 1 !== month || calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return NaN;
 if (match[7] !== 'Z' && (Number(match[7].slice(1, 3)) > 14 || Number(match[7].slice(4)) > 59 || Number(match[7].slice(1, 3)) === 14 && Number(match[7].slice(4)) !== 0)) return NaN;
 return Date.parse(normalized);
}

export function freshWindow(observedAt, expiresAt, now, ttl) {
 const observed = sourceTime(observedAt), expires = sourceTime(expiresAt);
 return Number.isFinite(now) && observed <= now && now - observed < ttl && expires > now && expires > observed;
}
