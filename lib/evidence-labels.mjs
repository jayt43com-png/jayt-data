// Customer-facing wording for evidence tiers (Chairman approved the E1-E7 policy 17/11; wording per jayt-giong: plain, factual, no "hoa hồng", no invented list price).
// A weaker tier never gets reduction wording: only tiers that PROVE a lower price return text. No evidence -> null (the card shows facts, never "giảm").
const vnd = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const TEXT = Object.freeze({
 E1: ({saving, days}) => `Rẻ hơn giá thường ${vnd(saving)} (JayT theo dõi ${days} ngày)`,
 E2: ({days}) => `Thấp nhất ${days} ngày qua (JayT theo dõi)`,
 E3: ({saving}) => `Vừa giảm ${vnd(saving)} so với lần JayT ghi trước`,
 E4: ({saving}) => `Mã giảm ${vnd(saving)}, xem điều kiện đơn tại sàn`,
 E7: ({saving}) => `Rẻ hơn ${vnd(saving)} so với giá niêm yết của sàn`,
});
export const BANNED = /hoa hồng|siêu sốc|giá sốc|rẻ nhất mọi thời đại|\bAI\b/i;

export function evidenceText(evidence) {
 const tier = evidence?.tier, build = TEXT[tier];
 if (!build) return null;
 const saving = evidence.saving_vnd, days = evidence.price_history_days;
 // E2 with no saving is a flat price (equal to its own minimum): that is not a deal, no wording.
 if (['E1', 'E2', 'E3', 'E4', 'E7'].includes(tier) && !(Number.isSafeInteger(saving) && saving > 0)) return null;
 if (['E1', 'E2'].includes(tier) && !(Number.isSafeInteger(days) && days >= 7)) return null;
 const out = build({saving, days});
 return BANNED.test(out) ? null : out;
}
