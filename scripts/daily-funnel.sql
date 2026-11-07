-- Local normalized staging only; never execute against the unverified live schema.
-- Aggregate each side BEFORE joining, so multiple clicks cannot multiply money.
WITH clicks AS (
 SELECT merchant, industry, utm_source, utm_medium, utm_campaign, utm_content,
 COUNT(*) AS go_clicks
 FROM click_events WHERE day = :day
 GROUP BY merchant, industry, utm_source, utm_medium, utm_campaign, utm_content
), orders AS (
 SELECT merchant, industry, utm_source, utm_medium, utm_campaign, utm_content,
 SUM(orders) AS orders,
 CASE WHEN COUNT(commission_minor) = COUNT(*) THEN SUM(commission_minor) END AS commission_minor,
 CASE WHEN COUNT(confirmed_orders) = COUNT(*) THEN SUM(confirmed_orders) END AS confirmed_orders,
 CASE WHEN COUNT(confirmed_commission_minor) = COUNT(*)
 THEN SUM(confirmed_commission_minor) END AS confirmed_commission_minor
 FROM accesstrade_daily WHERE day = :day
 GROUP BY merchant, industry, utm_source, utm_medium, utm_campaign, utm_content
), dimensions AS (
 SELECT merchant, industry, utm_source, utm_medium, utm_campaign, utm_content FROM clicks
 UNION
 SELECT merchant, industry, utm_source, utm_medium, utm_campaign, utm_content FROM orders
)
SELECT d.*, c.go_clicks, o.orders, o.commission_minor, o.confirmed_orders,
 o.confirmed_commission_minor
FROM dimensions d
LEFT JOIN clicks c USING (merchant, industry, utm_source, utm_medium, utm_campaign, utm_content)
LEFT JOIN orders o USING (merchant, industry, utm_source, utm_medium, utm_campaign, utm_content)
ORDER BY merchant, industry, utm_source, utm_medium, utm_campaign, utm_content;
