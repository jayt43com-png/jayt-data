-- MIGRATION 14/11 (Chairman approved via Tong Dieu Hanh): publish_deal_feed for rotating crawls. ONE block changed (DEAL_SELECTED_ROWS_BELOW_HALF -> absolute floor).
-- wrangler d1 execute jayt-data --remote --file docs/migration-deal-feed-trigger-rotation.sql   (DROP + CREATE in one file: one request, no gap)
-- Rollback: docs/rollback-deal-feed-trigger.sql
DROP TRIGGER IF EXISTS publish_deal_feed;
CREATE TRIGGER IF NOT EXISTS publish_deal_feed AFTER INSERT ON deal_feed_runs BEGIN
 SELECT CASE WHEN NEW.total_rows < NEW.baseline_rows THEN RAISE(ABORT, 'DEAL_BELOW_BASELINE') END;
 -- Comparing only to the single last run per domain lets a creeping decline
 -- pass every time; MAX of the last 7 runs for this domain catches that. The
 -- first run per domain instead needs a minimum absolute size.
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain)
  AND NEW.selected_rows < NEW.min_first_run THEN RAISE(ABORT, 'DEAL_FIRST_RUN_TOO_SMALL') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain)
  AND NEW.total_rows * 2 < (SELECT MAX(total_rows) FROM
   (SELECT total_rows FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain ORDER BY rowid DESC LIMIT 7))
  THEN RAISE(ABORT, 'DEAL_ROWS_BELOW_HALF') END;
 SELECT CASE WHEN NEW.selected_rows < 10 AND EXISTS (SELECT 1 FROM deal_feed_runs WHERE run_id != NEW.run_id AND domain = NEW.domain AND selected_rows >= 20)
  THEN RAISE(ABORT, 'DEAL_SELECTED_ROWS_BELOW_FLOOR') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM deal_feed_stage WHERE run_id = NEW.run_id) != NEW.batches
  OR (SELECT COUNT(*) FROM deal_feed_candidates WHERE run_id = NEW.run_id) != NEW.selected_rows
  THEN RAISE(ABORT, 'DEAL_STAGE_INCOMPLETE') END;

 INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id)
 SELECT c.domain, c.product_id, c.price_vnd, c.discount_rate, NEW.observed_at, NEW.run_id
 FROM deal_feed_candidates c WHERE c.run_id = NEW.run_id
 AND NOT EXISTS (SELECT 1 FROM deal_feed d WHERE d.domain = c.domain AND d.product_id = c.product_id
  AND d.price_vnd = c.price_vnd AND d.discount_rate = c.discount_rate);

 INSERT INTO deal_feed (domain, product_id, merchant, name, category, price_vnd, listing_price_vnd, discount_rate,
  campaign, promotion, image, affiliate_url, source_updated_at, observed_at, run_id)
 SELECT json_extract(j.value, '$.domain'), json_extract(j.value, '$.product_id'), json_extract(j.value, '$.merchant'),
  json_extract(j.value, '$.name'), json_extract(j.value, '$.category'), json_extract(j.value, '$.price_vnd'),
  json_extract(j.value, '$.listing_price_vnd'), json_extract(j.value, '$.discount_rate'), json_extract(j.value, '$.campaign'),
  json_extract(j.value, '$.promotion'), json_extract(j.value, '$.image'), json_extract(j.value, '$.affiliate_url'),
  json_extract(j.value, '$.source_updated_at'), NEW.observed_at, NEW.run_id
 FROM deal_feed_stage s, json_each(s.payload) j WHERE s.run_id = NEW.run_id
 ON CONFLICT (domain, product_id) DO UPDATE SET merchant = excluded.merchant, name = excluded.name,
  category = excluded.category, price_vnd = excluded.price_vnd, listing_price_vnd = excluded.listing_price_vnd,
  discount_rate = excluded.discount_rate, campaign = excluded.campaign, promotion = excluded.promotion,
  image = excluded.image, affiliate_url = excluded.affiliate_url, source_updated_at = excluded.source_updated_at,
  observed_at = excluded.observed_at, run_id = excluded.run_id;

 -- Clear this run's own stage, and any orphaned stage rows left behind by a
 -- run that staged batches but never reached this final INSERT.
 DELETE FROM deal_feed_stage WHERE run_id = NEW.run_id OR run_id NOT IN (SELECT run_id FROM deal_feed_runs);
END;
