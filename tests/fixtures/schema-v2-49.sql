-- Offline schema-only placeholders, never published offers or invented prices.
-- Real rows in the test come from test/fixtures/commerce-sample.json.
INSERT INTO catalog_items (id, platform, updated_at) VALUES
 ('schema-only:shopee', 'Shopee', '2026-11-07T00:00:00Z'),
 ('schema-only:tiktok', 'TikTok Shop', '2026-11-07T00:00:00Z'),
 ('schema-only:lazada', 'Lazada', '2026-11-07T00:00:00Z'),
 ('schema-only:tiki', 'Tiki', '2026-11-07T00:00:00Z'),
 ('schema-only:cellphones', 'CellphoneS', '2026-11-07T00:00:00Z');
