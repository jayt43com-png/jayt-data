import {sourceTime} from './data-window.mjs';

// E5 and E6 have no approved evidence labels.
const TIERS = ['E1', 'E2', 'E3', 'E4', 'E7'];
const LOWEST = TIERS.at(-1);
const HOUR = 3600000;

export function decayEvidenceTier(observation, now) {
 const tier = observation?.evidence_tier;
 const index = TIERS.indexOf(tier);
 if (index === -1) return {tier_after: null, decayed: false, reason: 'invalid_tier'};

 const result = (tier_after, reason) => ({tier_after, decayed: tier_after !== tier, reason});
 const observedAt = observation.observed_at;
 if (observedAt == null || (typeof observedAt === 'string' && !observedAt.trim()))
  return result(LOWEST, 'missing_observed_at');
 const observed = sourceTime(observedAt);
 if (!Number.isFinite(observed)) return result(LOWEST, 'invalid_observed_at');

 const end = now instanceof Date ? now.getTime() : typeof now === 'string' ? sourceTime(now) : now;
 if (!Number.isFinite(end)) return result(LOWEST, 'invalid_now');
 const age = end - observed;
 if (age < 0) return result(LOWEST, 'future_observed_at');
 if (age <= 72 * HOUR) return result(tier, 'fresh');
 if (age > 168 * HOUR) return result(LOWEST, 'over_168_hours');
 return result(TIERS[index + 1] ?? LOWEST, 'over_72_hours');
}
