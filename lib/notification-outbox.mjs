import {createHash} from 'node:crypto';
import {dailyOfferList, eligibleDailyOffers, money, vietnamDay} from './daily-picks.mjs';
import {sourceTime} from './data-window.mjs';

export const NOTIFICATION_CHANNELS = Object.freeze(['telegram', 'zalo', 'webpush']);
const digest = value => createHash('sha256').update(value).digest('hex');
const channelValid = channel => NOTIFICATION_CHANNELS.includes(channel);

// Routing addresses/tokens stay outside this module and its table. The input
// anonymous key is random device state, never an email, phone, account or IP.
// Persist only a day-scoped digest, so outbox rows cannot join days by recipient.
export function recipientDayKey(anonymousKey, day) {
 if (!/^[a-f0-9]{64}$/.test(anonymousKey ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('ANONYMOUS_KEY_INVALID');
 return digest(day + ':' + anonymousKey);
}

function envelope(type, content, channel, now, recipient = null, expiresAt) {
 const day = vietnamDay(now);
 return {id: digest([type, day, recipient ?? 'broadcast', type === 'daily_picks' ? channel : ''].join(':')),
  type, content, channel, status: 'pending', day, recipient_day_key: recipient,
  created_at: new Date(now).toISOString(), expires_at: expiresAt};
}

export function dailyPicksOutbox(result, {channel, now = Date.now()} = {}) {
 if (!channelValid(channel)) throw Error('CHANNEL_NOT_CONFIGURED');
 const page = result.page;
 if (page.publication !== 'READY_OFFLINE' || page.day !== vietnamDay(now) || sourceTime(page.generatedAt) > now || sourceTime(page.validUntil) <= now ||
     !page.deal && !page.coupons.length && !page.danang) return [];
 return [envelope('daily_picks', {schema: 'jayt-daily-message-v1', page, markdown: result.markdown}, channel, now, null, page.validUntil)];
}

export function dailyPicksInsert(result) {
 const page = result.page;
 if (page.publication !== 'READY_OFFLINE') throw Error('DAILY_PUBLICATION_HELD');
 return {sql: `INSERT INTO daily_picks (day, payload_json, markdown, created_at, valid_until)
  VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET payload_json = excluded.payload_json,
  markdown = excluded.markdown, created_at = excluded.created_at, valid_until = excluded.valid_until
  WHERE julianday(excluded.created_at) >= julianday(daily_picks.created_at)`,
 params: [page.day, JSON.stringify(page), result.markdown, page.generatedAt, page.validUntil]};
}

// Subscriptions are explicit opt-ins supplied by the caller. A save alone does
// not subscribe. Compare only the same item, variant and seller captured earlier;
// matching a cheaper variant must never trigger a price-drop notification.
export function reminderOutbox(snapshot, subscriptions, {channel, existing = [], now = Date.now()} = {}) {
 if (!channelValid(channel) || !Array.isArray(subscriptions) || !Array.isArray(existing)) throw Error('REMINDER_INPUT_INVALID');
 const eligible = eligibleDailyOffers(snapshot, {now}), day = vietnamDay(now);
 const occupied = new Set(existing.filter(row => row.day === day && row.type === 'saved_reminder').map(row => row.recipient_day_key));
 const grouped = new Map();
 for (const sub of subscriptions) {
  if (sub?.remind !== true || !['price_drop', 'expiring'].includes(sub.event)) continue;
  let key;
  try { key = recipientDayKey(sub.anonymous_key, day); } catch { continue; }
  if (occupied.has(key)) continue;
  const kind = sub.event === 'price_drop' ? 'deal' : sub.kind;
  if (!['deal', 'coupon'].includes(kind)) continue;
  const item = eligible[kind === 'deal' ? 'deals' : 'coupons'].find(row => row.id === sub.item_id && row.platform === sub.platform);
  if (!item || item.fixtureOnly) continue;
  let reason;
  if (sub.event === 'price_drop') {
   const raw = [...dailyOfferList(snapshot.deals), ...dailyOfferList(snapshot.liveDeals), ...dailyOfferList(snapshot.catalog?.items)]
    .find(row => String(row.id) === sub.item_id && (row.platform ?? row.merchant) === sub.platform);
   if (!raw || typeof sub.variant_key !== 'string' || !sub.variant_key || typeof sub.seller_key !== 'string' || !sub.seller_key ||
       raw.variant_key !== sub.variant_key || raw.seller_key !== sub.seller_key ||
       !Number.isSafeInteger(sub.saved_price_vnd) || sub.saved_price_vnd <= item.priceVnd ||
       !(sourceTime(sub.saved_at) < sourceTime(item.observedAt))) continue;
   reason = `Món bạn lưu vừa giảm ${money(sub.saved_price_vnd - item.priceVnd)}, còn ${money(item.priceVnd)}.`;
  } else {
   const expiry = sourceTime(item.expiresAt);
   // Only the true, known expiry can trigger this, never a freshness cutoff.
   if (!(expiry > now && expiry - now <= 24 * 3600000)) continue;
   reason = `${kind === 'coupon' ? 'Mã' : 'Món'} bạn lưu hết hạn lúc ${new Date(expiry).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh'})}.`;
  }
  const content = {schema: 'jayt-saved-reminder-v1', item: {id: item.id, kind: item.kind, platform: item.platform,
   title: item.title, ...(item.code ? {code: item.code, terms: item.terms} : {}),
   href: item.href, sourceUrl: item.href, observedAt: item.observedAt, reason}};
  // One message per customer/day, even across multiple subscriptions/channels.
  // Expiry is prioritized; stable sorting makes retries select the same message.
  const candidate = {content, event: sub.event, until: item.validUntil, id: item.id};
  const prior = grouped.get(key);
  if (!prior || (sub.event === 'expiring' ? 0 : 1) < (prior.event === 'expiring' ? 0 : 1) ||
      sub.event === prior.event && item.id < prior.id) grouped.set(key, candidate);
 }
 return [...grouped].map(([key, item]) => envelope('saved_reminder', item.content, channel, now, key, item.until));
}

// Reviewable SQL/bind plan only; no database client or network is invoked here.
// The unique index is the final concurrency guard, including failed deliveries.
export function outboxInsert(row) {
 if (!row || !channelValid(row.channel) || row.status !== 'pending' || !['daily_picks', 'saved_reminder'].includes(row.type)) throw Error('OUTBOX_ROW_INVALID');
 return {sql: `INSERT INTO notification_outbox
  (id, type, content_json, channel, status, day, recipient_day_key, created_at, expires_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
 params: [row.id, row.type, JSON.stringify(row.content), row.channel, row.status, row.day, row.recipient_day_key, row.created_at, row.expires_at]};
}

export function createChannelAdapter(channel) {
 if (!channelValid(channel)) throw Error('CHANNEL_NOT_CONFIGURED');
 return Object.freeze({channel, enabled: false,
  async send(row, {now = Date.now()} = {}) {
   if (!row || row.channel !== channel || row.status !== 'pending') throw Error('OUTBOX_DELIVERY_INVALID');
   return {id: row.id, status: 'pending', sent: false,
    reason: sourceTime(row.expires_at) > now ? 'CHANNEL_STUB' : 'EXPIRED'};
  }});
}
